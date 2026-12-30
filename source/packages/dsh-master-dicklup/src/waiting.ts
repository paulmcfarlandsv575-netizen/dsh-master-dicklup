export type WaitKind = 'approval' | 'question';
export interface Waiting {
    key: string;
    session: string;
    kind: WaitKind;
    label: string;
    since: number;
    ref?: string;
    callId?: string;
    backfilled?: boolean;
}
export class WaitingTracker {
    private readonly map = new Map<string, Waiting>();
    private seq = 0;
    constructor(private readonly clock: () => number) { }
    start(session: string | undefined, kind: WaitKind, label: string | undefined, extra: {
        since?: number;
        ref?: string;
        callId?: string;
        backfilled?: boolean;
    } = {}): string {
        const sid = session ?? '?';
        if (extra.ref) {
            const dup = [...this.map.values()].find(w => w.session === sid && w.ref === extra.ref);
            if (dup)
                return dup.key;
        }
        if (extra.ref && extra.backfilled) {
            const text = (label ?? '').replace(/\s+/g, ' ').slice(0, 80);
            const live = [...this.map.values()].find(w => w.session === sid && w.kind === kind && !w.ref && w.label === text);
            if (live) {
                live.ref = extra.ref;
                if (extra.callId)
                    live.callId = extra.callId;
                return live.key;
            }
        }
        const key = `${kind}:${sid}:${++this.seq}`;
        this.map.set(key, { key, session: sid, kind, label: (label ?? '').replace(/\s+/g, ' ').slice(0, 80), since: extra.since ?? this.clock(), ...(extra.ref ? { ref: extra.ref } : {}), ...(extra.callId ? { callId: extra.callId } : {}), ...(extra.backfilled ? { backfilled: true } : {}) });
        return key;
    }
    end(key: string): void { this.map.delete(key); }
    settle(session: string, ref: string): void {
        for (const w of [...this.map.values()])
            if (w.session === session && (w.ref === ref || w.callId === ref))
                this.map.delete(w.key);
    }
    list(): Waiting[] { return [...this.map.values()].sort((a, b) => a.since - b.since); }
}
export function track<T>(t: WaitingTracker, session: string | undefined, kind: WaitKind, label: string | undefined, next: () => Promise<T>, extra: {
    ref?: string;
    callId?: string;
} = {}): Promise<T> {
    const k = t.start(session, kind, label, extra);
    return next().finally(() => t.end(k));
}
export interface PendingInRecord {
    kind: WaitKind;
    ref: string;
    callId?: string;
    label: string;
    since: number;
}
export function pendingFromRecord(events: Array<{
    type: string;
    time?: unknown;
    data?: any;
}>): PendingInRecord[] {
    const open = new Map<string, PendingInRecord>();
    const at = (e: {
        time?: unknown;
    }) => typeof e.time === 'number' ? e.time : Date.parse(String(e.time ?? '')) || 0;
    for (const e of events) {
        const d = e.data ?? {};
        if (e.type === 'approval/asked' && d.id)
            open.set(`a:${d.id}`, { kind: 'approval', ref: String(d.id), ...(d.callId ? { callId: String(d.callId) } : {}), label: String(d.toolName ?? ''), since: at(e) });
        else if (e.type === 'approval/decided' && d.id)
            open.delete(`a:${d.id}`);
        else if (e.type === 'tool/call' && d.name === 'ask_user_question' && d.callId) {
            let q = '';
            try {
                q = String(JSON.parse(d.arguments ?? '{}')?.questions?.[0]?.question ?? '');
            }
            catch { }
            open.set(`q:${d.callId}`, { kind: 'question', ref: String(d.callId), callId: String(d.callId), label: q, since: at(e) });
        }
        else if (e.type === 'tool/result') {
            const cid = d.message?.toolCallId ?? d.callId;
            if (cid)
                for (const [k, v] of open)
                    if (v.callId === cid)
                        open.delete(k);
        }
        else if (e.type === 'turn/end')
            open.clear();
    }
    return [...open.values()];
}
export function waitTitle(session: string, rosterTitle?: string | null, hostTitle?: string | null): string {
    const t = (rosterTitle ?? '').trim() || (hostTitle ?? '').trim();
    if (t)
        return t.length > 40 ? t.slice(0, 40) + '…' : t;
    return `新会话（未命名 · ${session.replace(/^session-/, '').slice(0, 8)}）`;
}
