import type { TaskRow } from './store.ts';
import { TERMINAL_TASK_STATES } from './core.ts';
export const PANEL_LIMITS = {
    actionBytes: 64 * 1024,
    archiveAfterMs: 7 * 24 * 3600000,
};
export function checkPost(req: Request): string | undefined {
    const origin = req.headers.get('origin');
    if (origin !== null) {
        const host = req.headers.get('host');
        let originHost: string | undefined;
        try {
            const u = new URL(origin);
            if (u.protocol === 'http:' || u.protocol === 'https:')
                originHost = u.host;
        }
        catch { }
        if (!host || originHost === undefined || originHost !== host.toLowerCase())
            return 'origin 不是本服务';
    }
    if (req.headers.get('x-dsh-master-dicklup') !== '1')
        return '缺少 x-dsh-master-dicklup 请求头';
    const ct = (req.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (ct !== 'application/json')
        return 'content-type 必须是 application/json';
    return undefined;
}
export async function readLimited(req: Request, limit: number, drainLimit = limit * 3): Promise<Buffer | 'too_large'> {
    if (!req.body)
        return Buffer.alloc(0);
    const reader = req.body.getReader();
    const parts: Buffer[] = [];
    let n = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done)
            break;
        n += value.byteLength;
        if (n > drainLimit) {
            await reader.cancel().catch(() => { });
            return 'too_large';
        }
        if (n <= limit)
            parts.push(Buffer.from(value));
    }
    return n > limit ? 'too_large' : Buffer.concat(parts);
}
export async function drain(req: Request, limit = 1024 * 1024): Promise<void> { await readLimited(req, 0, limit).catch(() => { }); }
export type PanelView = 'active' | 'archived' | 'all' | 'hidden';
export interface ViewMarks {
    hidden: Set<string>;
    archived: Set<string>;
    restored: Set<string>;
}
export interface ViewMarkSnapshot {
    hide: string | null;
    archive: string | null;
    restore: string | null;
}
const ms = (iso: string) => Date.parse(iso) || 0;
export function filterTasks(tasks: TaskRow[], view: PanelView, now: number, range: {
    from?: string;
    to?: string;
} = {}, openAsk: Set<string> = new Set(), focus: Set<string> = new Set(), marks: ViewMarks = { hidden: new Set(), archived: new Set(), restored: new Set() }): TaskRow[] {
    const day = (iso: string) => iso.slice(0, 10);
    return tasks.filter(t => {
        const { archived: isArch, hidden: isHidden } = viewState(t, now, openAsk, focus, marks);
        if (view === 'active' && (isArch || isHidden))
            return false;
        if (view === 'archived' && !isArch)
            return false;
        if (view === 'hidden' && !isHidden)
            return false;
        if (range.from && day(t.created_at) < range.from)
            return false;
        if (range.to && day(t.created_at) > range.to)
            return false;
        return true;
    });
}
export function viewState(t: TaskRow, now: number, openAsk: Set<string>, focus: Set<string>, marks: ViewMarks): {
    archived: boolean;
    hidden: boolean;
} {
    const ended = TERMINAL_TASK_STATES.has(t.state);
    const old = ended && !openAsk.has(t.id) && !focus.has(t.id) && now - ms(t.updated_at) > PANEL_LIMITS.archiveAfterMs;
    const archived = marks.archived.has(t.id) || (old && !marks.restored.has(t.id));
    return { archived, hidden: !archived && marks.hidden.has(t.id) };
}
export type PanelAction = {
    action: 'answer';
    ask: number;
    answer: string;
} | {
    action: 'done';
    task: string;
    note?: string;
} | {
    action: 'cancel';
    task: string;
    note?: string;
} | {
    action: 'confirm_tag';
    session: string;
    turn: number;
    task: string;
} | {
    action: 'pause';
    reason?: string;
} | {
    action: 'resume';
} | {
    action: 'focus';
    task: string;
    on: boolean;
} | {
    action: 'hide' | 'unhide' | 'archive' | 'restore';
    task: string;
} | {
    action: 'setmarks';
    task: string;
    marks: ViewMarkSnapshot;
} | {
    action: 'alias';
    task: string;
    alias: string;
} | {
    action: 'set-model';
    session: string;
    model: string;
} | {
    action: 'handover_confirm';
    offerId: string;
    expectedEpoch: number;
    successorSession: string;
    confirm: true;
} | {
    action: 'handover_cancel';
    offerId: string;
    reason?: string;
} | {
    action: 'handover_replay';
    offerId?: string;
};
const TASK_ID = /^(T\d{3,}|L\d{4}-\d+)$/;
const SESSION_ID = /^[A-Za-z0-9_.:-]{1,80}$/;
export function validateAction(body: unknown): PanelAction | {
    error: string;
} {
    if (!body || typeof body !== 'object' || Array.isArray(body))
        return { error: '请求体必须是对象' };
    const b = body as Record<string, unknown>;
    const s = (k: string, max: number, required = true): string | undefined | {
        error: string;
    } => {
        const v = b[k];
        if (v === undefined || v === null || v === '')
            return required ? { error: `缺少 ${k}` } : undefined;
        if (typeof v !== 'string')
            return { error: `${k} 必须是字符串` };
        if (v.length > max)
            return { error: `${k} 太长` };
        return v.trim();
    };
    const isErr = (v: unknown): v is {
        error: string;
    } => typeof v === 'object' && v !== null && 'error' in v;
    switch (b.action) {
        case 'answer': {
            if (typeof b.ask !== 'number' || !Number.isInteger(b.ask) || b.ask <= 0)
                return { error: 'ask 必须是正整数' };
            const answer = s('answer', 2000);
            if (isErr(answer))
                return answer;
            return { action: 'answer', ask: b.ask, answer: answer! };
        }
        case 'done':
        case 'cancel': {
            const task = s('task', 20);
            if (isErr(task))
                return task;
            if (!TASK_ID.test(task!))
                return { error: 'task 格式不对' };
            const note = s('note', 500, false);
            if (isErr(note))
                return note;
            return { action: b.action, task: task!, ...(note ? { note } : {}) };
        }
        case 'confirm_tag': {
            const session = s('session', 80);
            if (isErr(session))
                return session;
            if (!SESSION_ID.test(session!))
                return { error: 'session 格式不对' };
            if (typeof b.turn !== 'number' || !Number.isInteger(b.turn) || b.turn <= 0)
                return { error: 'turn 必须是正整数' };
            const task = s('task', 20);
            if (isErr(task))
                return task;
            if (!TASK_ID.test(task!))
                return { error: 'task 格式不对' };
            return { action: 'confirm_tag', session: session!, turn: b.turn, task: task! };
        }
        case 'pause': {
            const reason = s('reason', 500, false);
            if (isErr(reason))
                return reason;
            return { action: 'pause', ...(reason ? { reason } : {}) };
        }
        case 'resume': return { action: 'resume' };
        case 'focus': {
            const task = s('task', 20);
            if (isErr(task))
                return task;
            if (!TASK_ID.test(task!))
                return { error: 'task 格式不对' };
            if (typeof b.on !== 'boolean')
                return { error: 'on 必须是 true / false' };
            return { action: 'focus', task: task!, on: b.on };
        }
        case 'hide':
        case 'unhide':
        case 'archive':
        case 'restore': {
            const task = s('task', 20);
            if (isErr(task))
                return task;
            if (!TASK_ID.test(task!))
                return { error: 'task 格式不对' };
            return { action: b.action, task: task! };
        }
        case 'setmarks': {
            const task = s('task', 20);
            if (isErr(task))
                return task;
            if (!TASK_ID.test(task!))
                return { error: 'task 格式不对' };
            const m = b.marks as Record<string, unknown> | undefined;
            if (!m || typeof m !== 'object')
                return { error: 'marks 必须是对象' };
            const ok = (v: unknown) => v === null || (typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+08:00$/.test(v));
            if (!ok(m.hide) || !ok(m.archive) || !ok(m.restore))
                return { error: 'marks 里的值要么是 null，要么是北京时间 ISO' };
            return { action: 'setmarks', task: task!, marks: { hide: m.hide as string | null, archive: m.archive as string | null, restore: m.restore as string | null } };
        }
        case 'alias': {
            const task = s('task', 20);
            if (isErr(task))
                return task;
            if (!TASK_ID.test(task!))
                return { error: 'task 格式不对' };
            if (typeof b.alias !== 'string')
                return { error: 'alias 必须是字符串（空 = 恢复原标题）' };
            if (b.alias.length > 200)
                return { error: 'alias 太长' };
            return { action: 'alias', task: task!, alias: b.alias };
        }
        case 'set-model': {
            const session = s('session', 80);
            if (isErr(session))
                return session;
            if (!SESSION_ID.test(session!))
                return { error: 'session 格式不对' };
            const model = s('model', 200);
            if (isErr(model))
                return model;
            if (!/^[^/\s]+\/\S+$/.test(model!))
                return { error: 'model 要写成 provider/model' };
            return { action: 'set-model', session: session!, model: model! };
        }
        case 'handover_confirm':
        case 'handover-confirm': {
            const pick = (camel: string, snake: string, max: number): string | {
                error: string;
            } => {
                const v = b[camel] !== undefined ? b[camel] : b[snake], key = b[camel] !== undefined ? camel : snake;
                if (typeof v !== 'string' || !v.trim())
                    return { error: `缺少 ${camel}` };
                if (v.length > max)
                    return { error: `${key} 太长` };
                return v.trim();
            };
            const offerId = pick('offerId', 'offer_id', 80);
            if (isErr(offerId))
                return offerId;
            const successorSession = pick('successorSession', 'successor_session', 80);
            if (isErr(successorSession))
                return successorSession;
            if (!SESSION_ID.test(successorSession))
                return { error: 'successorSession 格式不对' };
            const rawEpoch = b.expectedEpoch ?? b.expected_epoch;
            if (typeof rawEpoch !== 'number' || !Number.isInteger(rawEpoch) || rawEpoch <= 0)
                return { error: 'expectedEpoch 必须是正整数' };
            if (b.confirm !== true)
                return { error: '需要用户明确确认 confirm:true' };
            return { action: 'handover_confirm', offerId, expectedEpoch: rawEpoch, successorSession, confirm: true };
        }
        case 'handover_cancel':
        case 'handover-cancel': {
            const raw = b.offerId !== undefined ? b.offerId : b.offer_id;
            if (typeof raw !== 'string' || !raw.trim())
                return { error: '缺少 offerId' };
            if (raw.length > 80)
                return { error: 'offerId 太长' };
            const offerId = raw.trim();
            const reason = s('reason', 500, false);
            if (isErr(reason))
                return reason;
            return { action: 'handover_cancel', offerId, ...(reason ? { reason } : {}) };
        }
        case 'handover_replay':
        case 'handover-replay': {
            const raw = b.offerId !== undefined ? b.offerId : b.offer_id;
            if (raw !== undefined && raw !== null && raw !== '') {
                if (typeof raw !== 'string' || !raw.trim())
                    return { error: 'offerId 必须是字符串' };
                if (raw.length > 80)
                    return { error: 'offerId 太长' };
                return { action: 'handover_replay', offerId: raw.trim() };
            }
            return { action: 'handover_replay' };
        }
        default: return { error: `不支持的动作：${String(b.action)}` };
    }
}
