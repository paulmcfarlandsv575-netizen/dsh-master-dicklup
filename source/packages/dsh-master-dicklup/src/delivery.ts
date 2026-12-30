import type { Store, DeliveryMode, DeliveryRow } from './store.ts';
import { bjtIso, bjtStamp, type Clock } from './time.ts';
export const SOURCE_KIND = 'dsh-master-dicklup';
export interface DeliverInput {
    to: string;
    messageId: string;
    text: string;
    mode: DeliveryMode;
    summary: string;
}
export interface DeliveryPort {
    deliver(input: DeliverInput): Promise<'delivered' | 'already'>;
}
export interface DeliveryOptions {
    ratePerMinute: number;
    maxBytes: number;
    maxAttempts: number;
    backoffMs: number;
}
export const DEFAULT_DELIVERY_OPTIONS: DeliveryOptions = { ratePerMinute: 6, maxBytes: 16 * 1024, maxAttempts: 3, backoffMs: 2000 };
export class DeliveryError extends Error {
    constructor(readonly code: 'too_large' | 'rate_limited' | 'empty', message: string) { super(message); }
}
export interface EnqueueInput {
    key: string;
    from: string;
    to: string;
    task?: string | null;
    mode: DeliveryMode;
    text: string;
    summary?: string;
    label?: string;
    essential?: boolean;
}
export type EnqueueResult = {
    status: 'queued';
    key: string;
} | {
    status: 'duplicate';
    key: string;
};
export const messageIdOf = (key: string) => `${SOURCE_KIND}:${key}`;
export function headerOf(input: {
    from: string;
    to: string;
    task?: string | null;
    label?: string;
    key: string;
}, ms: number): string {
    const parts = [`dsh-master-dicklup 消息`, `来自 ${input.from}`, `发给 ${input.to}`];
    if (input.task)
        parts.push(input.task);
    if (input.label)
        parts.push(input.label);
    parts.push(bjtStamp(ms));
    return `[${parts.join(' · ')}]（消息键 ${input.key}）`;
}
export class Delivery {
    private pumping: Promise<void> | undefined;
    private again = false;
    private paused = false;
    private activeAttempts = 0;
    private drainWaiters: Array<() => void> = [];
    readonly opts: DeliveryOptions;
    constructor(private readonly store: Store, private readonly port: DeliveryPort, private readonly clock: Clock, opts: Partial<DeliveryOptions> = {}) {
        this.opts = { ...DEFAULT_DELIVERY_OPTIONS, ...opts };
    }
    enqueue(input: EnqueueInput): EnqueueResult {
        if (!input.text.trim())
            throw new DeliveryError('empty', '消息正文为空');
        const now = this.clock();
        let to = input.to;
        if (this.store.getSession(input.to)?.role === 'retired') {
            const active = this.store.activeMaster();
            if (active)
                to = active.id;
        }
        const full = `${headerOf({ ...input, to }, now)}\n${input.text}`;
        const bytes = Buffer.byteLength(full, 'utf8');
        if (bytes > this.opts.maxBytes)
            throw new DeliveryError('too_large', `消息 ${bytes} 字节，超过上限 ${this.opts.maxBytes}；长内容写进文件，消息里只放路径`);
        return this.store.tx(() => {
            if (this.store.getMessage(input.key))
                return { status: 'duplicate' as const, key: input.key };
            const answerExempt = input.essential === true && /^answer(?:-note)?:\d+$/.test(input.key);
            if (!answerExempt) {
                const recent = this.store.countMessages(input.from, input.to, now - 60000);
                if (recent >= this.opts.ratePerMinute) {
                    throw new DeliveryError('rate_limited', `${input.from} → ${input.to} 一分钟内已发 ${recent} 条，达到上限 ${this.opts.ratePerMinute}；稍后再发或合并成一条`);
                }
            }
            const at = bjtIso(now);
            this.store.insertMessage({ at, at_ms: now, key: input.key, from_id: input.from, to_id: to, task: input.task ?? null, mode: input.mode, text: full });
            this.store.insertDelivery({ key: input.key, to_id: to, from_id: input.from, mode: input.mode, text: full, summary: input.summary ?? firstLine(input.text),
                state: 'pending', attempts: 0, next_at_ms: now, last_error: null, created_at: at, updated_at: at });
            if (to !== input.to)
                this.store.db.prepare('UPDATE deliveries SET rerouted_from = ?, rerouted_at = ? WHERE key = ?').run(input.to, at, input.key);
            this.store.addEvent({ at, task: input.task ?? null, session: to, type: 'message/queued', data: { key: input.key, from: input.from, to, originalTo: input.to, mode: input.mode, ...(to !== input.to ? { reroutedFrom: input.to, at } : {}) } });
            return { status: 'queued' as const, key: input.key };
        });
    }
    pauseForHandover(): void { this.paused = true; }
    resumeAfterHandover(): void { this.paused = false; void this.pump(); }
    inFlight(): number { return this.activeAttempts; }
    isPaused(): boolean { return this.paused; }
    waitForDrain(): Promise<{
        inFlight: number;
        paused: boolean;
    }> {
        if (this.activeAttempts === 0)
            return Promise.resolve({ inFlight: 0, paused: this.paused });
        return new Promise(resolve => this.drainWaiters.push(() => resolve({ inFlight: this.activeAttempts, paused: this.paused })));
    }
    pump(): Promise<void> {
        if (this.pumping) {
            this.again = true;
            return this.pumping;
        }
        this.pumping = (async () => {
            try {
                do {
                    this.again = false;
                    await this.pumpOnce();
                } while (this.again);
            }
            finally {
                this.pumping = undefined;
            }
        })();
        return this.pumping;
    }
    private async pumpOnce(): Promise<void> {
        for (const d of this.store.dueDeliveries(this.clock())) {
            if (this.paused)
                break;
            await this.attempt(d);
        }
    }
    private async attempt(d: DeliveryRow): Promise<void> {
        if (this.paused)
            return;
        const attempts = d.attempts + 1;
        const hold = this.store.deliveryHold(d.key);
        if (hold) {
            const at = bjtIso(this.clock());
            const exists = this.store.db.prepare(`SELECT 1 FROM events WHERE type = 'message/archived' AND json_extract(data, '$.key') = ? LIMIT 1`).get(d.key);
            if (!exists)
                this.store.addEvent({ at, session: d.to_id, type: 'message/archived', data: { key: d.key, reason: hold.reason, heldAt: hold.held_at, from: d.from_id, to: d.to_id } });
            return;
        }
        this.activeAttempts++;
        try {
            const result = await this.port.deliver({ to: d.to_id, messageId: messageIdOf(d.key), text: d.text, mode: d.mode, summary: d.summary });
            const now = this.clock();
            const at = bjtIso(now);
            this.store.tx(() => {
                this.store.markDelivery(d.key, { state: 'delivered', attempts, next_at_ms: now, last_error: null }, at);
                this.store.addEvent({ at, session: d.to_id, type: 'message/delivered', data: { key: d.key, attempts, already: result === 'already' } });
            });
        }
        catch (error) {
            const now = this.clock();
            const at = bjtIso(now);
            const message = error instanceof Error ? error.message : String(error);
            const failed = attempts >= this.opts.maxAttempts;
            this.store.tx(() => {
                this.store.markDelivery(d.key, { state: failed ? 'error' : 'pending', attempts, next_at_ms: now + this.opts.backoffMs * 2 ** (attempts - 1), last_error: message }, at);
                this.store.addEvent({ at, session: d.to_id, type: failed ? 'message/error' : 'message/retry', data: { key: d.key, attempts, error: message } });
            });
        }
        finally {
            this.activeAttempts--;
            if (this.activeAttempts === 0) {
                const ws = this.drainWaiters.splice(0);
                for (const w of ws)
                    w();
            }
        }
    }
}
function firstLine(text: string): string {
    return (text.split('\n').find(l => l.trim()) ?? '').slice(0, 80);
}
