import type { Store } from './store.ts';
import type { EnqueueResult, EnqueueInput } from './delivery.ts';
import { ROADMAP_CATEGORIES, ROADMAP_DISABLED_TEXT, ROADMAP_PRIORITIES, ROADMAP_STATES, type RoadmapEventRow, type RoadmapItemRow, type RoadmapPriority, type RoadmapState } from './roadmap-schema.ts';
import type { Clock } from './time.ts';
import { bjtIso } from './time.ts';
const GLOBAL_MUTE_KEY = 'roadmap:muted';
const PRIORITY_RANK: Record<string, number> = { P0: 0, P1: 1, P2: 2 };
const STATE_RANK: Record<string, number> = { blocked: 0, waiting: 1, paused: 2, in_progress: 3, open: 4, done: 5, dropped: 6 };
const ACTIVE_OPEN: RoadmapState[] = ['open'];
const TERMINAL: RoadmapState[] = ['done', 'dropped'];
const ATTENTION_STATES: RoadmapState[] = ['waiting', 'paused', 'blocked'];
export interface RoadmapDeps {
    store: Store;
    enabled?: boolean;
    clock: Clock;
    masterId: () => string;
    roleOf: (session: string) => string | undefined;
    status: (session: string) => 'running' | 'idle' | 'cold';
    isPaused: () => boolean;
    isDraining?: () => boolean;
    hasOpenAsks: () => boolean;
    enqueue: (input: EnqueueInput) => EnqueueResult;
}
export interface RoadmapItemView {
    id: string;
    title: string;
    category: string;
    state: RoadmapState;
    priority: RoadmapPriority;
    source: string;
    progressNote: string;
    nextAction: string;
    waitingOn: string;
    linkedTask: string | null;
    linkedGate: string | null;
    linkedSession: string | null;
    evidence: unknown[];
    orderKey: number;
    snoozeUntilMs: number | null;
    muted: boolean;
    muteUntilMs: number | null;
    revision: number;
    createdAt: string;
    updatedAt: string;
    createdBy: string;
    updatedBy: string;
    closedAt: string | null;
    closeReason: string | null;
}
interface Refusal {
    error: string;
    message: string;
    enabled?: boolean;
}
function parseEvidence(raw: string): unknown[] { try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v : [];
}
catch {
    return [];
} }
function asString(x: unknown): string | undefined { return typeof x === 'string' ? x.trim() : undefined; }
function clip(s: string, n: number): string { return s.length > n ? `${s.slice(0, n)}…` : s; }
export function parseUntil(raw: unknown, now: number): number | undefined {
    if (typeof raw === 'number' && Number.isFinite(raw))
        return raw > now ? raw : undefined;
    const s = asString(raw);
    if (!s)
        return undefined;
    const rel = s.match(/^(\d+(?:\.\d+)?)(m|h|d)$/i);
    if (rel) {
        const n = Number(rel[1]), unit = rel[2]!.toLowerCase();
        return now + Math.round(n * (unit === 'm' ? 60000 : unit === 'h' ? 3600000 : 86400000));
    }
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/);
    if (m) {
        const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+08:00`);
        return Number.isFinite(t) && t > now ? t : undefined;
    }
    const t = Date.parse(s);
    return Number.isFinite(t) && t > now ? t : undefined;
}
export class Roadmap {
    private idleTimer: (() => void) | undefined;
    private idleToken = 0;
    constructor(private readonly deps: RoadmapDeps) { }
    private get enabled(): boolean { return this.deps.enabled !== false; }
    disabledResult(): Refusal {
        return { enabled: false, error: 'roadmap_disabled', message: ROADMAP_DISABLED_TEXT };
    }
    private row(id: string): RoadmapItemRow | undefined {
        return this.deps.store.db.prepare('SELECT * FROM roadmap_items WHERE id = ?').get(id) as unknown as RoadmapItemRow | undefined;
    }
    private allRows(): RoadmapItemRow[] {
        return this.deps.store.db.prepare('SELECT * FROM roadmap_items ORDER BY order_key, id').all() as unknown as RoadmapItemRow[];
    }
    private view(r: RoadmapItemRow): RoadmapItemView {
        return {
            id: r.id, title: r.title, category: r.category, state: r.state, priority: r.priority, source: r.source,
            progressNote: r.progress_note, nextAction: r.next_action, waitingOn: r.waiting_on,
            linkedTask: r.linked_task, linkedGate: r.linked_gate, linkedSession: r.linked_session,
            evidence: parseEvidence(r.evidence_json), orderKey: r.order_key,
            snoozeUntilMs: r.snooze_until_ms, muted: !!r.muted, muteUntilMs: r.mute_until_ms,
            revision: r.revision, createdAt: r.created_at, updatedAt: r.updated_at, createdBy: r.created_by, updatedBy: r.updated_by,
            closedAt: r.closed_at, closeReason: r.close_reason,
        };
    }
    private brief(v: RoadmapItemView) {
        return { id: v.id, title: v.title, state: v.state, priority: v.priority, nextAction: v.nextAction, waitingOn: v.waitingOn,
            linkedTask: v.linkedTask, linkedGate: v.linkedGate, revision: v.revision, updatedAt: v.updatedAt };
    }
    private globalMute(): {
        muted: boolean;
        untilMs: number | null;
        reason?: string;
    } {
        const raw = this.deps.store.getMeta(GLOBAL_MUTE_KEY);
        if (!raw)
            return { muted: false, untilMs: null };
        try {
            const o = JSON.parse(raw) as {
                muted?: boolean;
                until_ms?: number | null;
                untilMs?: number | null;
                reason?: string;
            };
            return { muted: o.muted === true, untilMs: typeof o.until_ms === 'number' ? o.until_ms : typeof o.untilMs === 'number' ? o.untilMs : null, ...(o.reason ? { reason: o.reason } : {}) };
        }
        catch {
            return { muted: false, untilMs: null };
        }
    }
    private globalMutedNow(now: number): boolean { const g = this.globalMute(); return g.muted && (g.untilMs === null || g.untilMs > now); }
    private itemMutedNow(r: RoadmapItemRow, now: number): boolean { return !!r.muted && (r.mute_until_ms === null || r.mute_until_ms > now); }
    private snoozedNow(r: RoadmapItemRow, now: number): boolean { return r.snooze_until_ms !== null && r.snooze_until_ms > now; }
    private counts(): Record<RoadmapState, number> & {
        total: number;
    } {
        const c: Record<RoadmapState, number> & {
            total: number;
        } = { total: 0, open: 0, in_progress: 0, waiting: 0, paused: 0, blocked: 0, done: 0, dropped: 0 };
        for (const r of this.allRows()) {
            c[r.state] = (c[r.state] ?? 0) + 1;
            c.total++;
        }
        return c;
    }
    private sortKey(a: {
        priority: string;
        order_key?: number;
        orderKey?: number;
        id: string;
    }, b: {
        priority: string;
        order_key?: number;
        orderKey?: number;
        id: string;
    }): number {
        return (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9)
            || ((a.order_key ?? a.orderKey ?? 0) - (b.order_key ?? b.orderKey ?? 0)) || a.id.localeCompare(b.id);
    }
    private nudgedAtRevision(id: string, revision: number): boolean {
        return !!this.deps.store.db.prepare('SELECT 1 AS x FROM roadmap_events WHERE kind = ? AND dedupe_key = ? LIMIT 1').get('nudged', `${id}:${revision}`);
    }
    private heldReasons(r: RoadmapItemRow, now: number): string[] {
        const out: string[] = [];
        if (this.nudgedAtRevision(r.id, r.revision))
            out.push('nudged');
        if (this.itemMutedNow(r, now))
            out.push('item_muted');
        if (this.snoozedNow(r, now))
            out.push('snoozed');
        if (this.globalMutedNow(now))
            out.push('global_muted');
        return out;
    }
    private heldAndHints(rows: RoadmapItemRow[], now: number): {
        held: Array<{
            id: string;
            reasons: string[];
        }>;
        hints: string[];
    } {
        const held: Array<{
            id: string;
            reasons: string[];
        }> = [];
        const hints: string[] = [];
        for (const r of rows.filter(x => x.state === 'open')) {
            const reasons = this.heldReasons(r, now);
            if (!reasons.length)
                continue;
            held.push({ id: r.id, reasons });
            const desc: string[] = [];
            if (reasons.includes('nudged'))
                desc.push(`本轮 $rev${r.revision} 已提醒过（更新后产生新 rev 才会再提醒）`);
            if (reasons.includes('snoozed'))
                desc.push(`改期到 ${bjtIso(r.snooze_until_ms!)}${r.snooze_until_ms! > now ? '' : '（已到期）'}`);
            if (reasons.includes('item_muted'))
                desc.push(r.mute_until_ms ? `单项静音到 ${bjtIso(r.mute_until_ms)}` : '单项静音（无到期时间）');
            if (reasons.includes('global_muted'))
                desc.push('全局静音中');
            hints.push(`${r.id} 被挂起：${desc.join('；')}。`);
        }
        return { held, hints };
    }
    list(args: Record<string, unknown>): unknown {
        if (!this.enabled)
            return this.disabledResult();
        const now = this.deps.clock();
        const filter = { state: asString(args.state), priority: asString(args.priority), task: asString(args.task), category: asString(args.category) };
        const includeClosed = args.includeClosed === true;
        const format = args.format === 'text' ? 'text' : 'json';
        const limitRaw = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.trunc(args.limit) : 30;
        const limit = Math.max(1, Math.min(50, limitRaw));
        if (filter.state && !(ROADMAP_STATES as readonly string[]).includes(filter.state))
            return { error: 'bad_filter', message: `未知 state：${filter.state}；可用 ${ROADMAP_STATES.join(' / ')}` };
        if (filter.priority && !(ROADMAP_PRIORITIES as readonly string[]).includes(filter.priority))
            return { error: 'bad_filter', message: `未知 priority：${filter.priority}` };
        let rows = this.allRows();
        if (!includeClosed && !(filter.state && TERMINAL.includes(filter.state as RoadmapState)))
            rows = rows.filter(r => !TERMINAL.includes(r.state));
        if (filter.state)
            rows = rows.filter(r => r.state === filter.state);
        if (filter.priority)
            rows = rows.filter(r => r.priority === filter.priority);
        if (filter.category)
            rows = rows.filter(r => r.category === filter.category);
        if (filter.task)
            rows = rows.filter(r => r.linked_task === filter.task);
        rows.sort((a, b) => this.sortKey(a, b));
        const total = rows.length;
        const views = rows.slice(0, limit).map(r => this.view(r));
        const { held, hints } = this.heldAndHints(rows.filter(r => r.state !== 'done' && r.state !== 'dropped'), now);
        const counts = this.counts();
        if (format === 'text') {
            const lines = views.map(v => `${v.id} [${v.priority}] ${v.state} ${v.title} — 下一步：${v.nextAction}${v.waitingOn ? `（等：${v.waitingOn}）` : ''}${v.linkedTask ? ` [${v.linkedTask}${v.linkedGate ? '·' + v.linkedGate : ''}]` : ''} (rev ${v.revision})`);
            const out = [`路线图：未完成 ${counts.total - counts.done - counts.dropped} 项（open ${counts.open} / in_progress ${counts.in_progress} / waiting ${counts.waiting} / paused ${counts.paused} / blocked ${counts.blocked}）；本页 ${views.length}/${total}${total > views.length ? '（已截断）' : ''}`, ...lines, ...hints];
            return { text: out.join('\n'), format: 'text', truncated: total > views.length, total, counts, held, hints };
        }
        return { format, counts, items: views.map(v => this.brief(v)), held, hints, truncated: total > views.length, total };
    }
    get(args: Record<string, unknown>): unknown {
        if (!this.enabled)
            return this.disabledResult();
        const id = asString(args.id);
        if (!id)
            return { error: 'missing_id', message: '需要 id，例如 RM-006' };
        const r = this.row(id);
        if (!r)
            return { error: 'item_not_found', message: `找不到路线图项 ${id}` };
        const now = this.deps.clock();
        const { held, hints } = this.heldAndHints([r], now);
        let linkedTaskSummary: unknown = null;
        if (r.linked_task) {
            const t = this.deps.store.db.prepare('SELECT id, title, state, gate, owner FROM tasks WHERE id = ?').get(r.linked_task) as {
                id: string;
                title?: string;
                state?: string;
                gate?: string | null;
                owner?: string | null;
            } | undefined;
            if (t)
                linkedTaskSummary = { id: t.id, title: t.title ?? '', state: t.state ?? '', gate: t.gate ?? null, owner: t.owner ?? null };
        }
        return { item: this.view(r), held, hints, linkedTaskSummary };
    }
    next(args: Record<string, unknown>): unknown {
        if (!this.enabled)
            return this.disabledResult();
        const now = this.deps.clock();
        const format = args.format === 'text' ? 'text' : 'json';
        const rows = this.allRows().sort((a, b) => this.sortKey(a, b));
        const counts = this.counts();
        const open = rows.filter(r => r.state === 'open');
        const eligible = open.filter(r => this.heldReasons(r, now).length === 0);
        const topRow = open[0];
        const candRow = eligible[0];
        const heldIds = new Set(open.filter(r => this.heldReasons(r, now).length > 0).map(r => r.id));
        const attention = rows.filter(r => ATTENTION_STATES.includes(r.state) || heldIds.has(r.id)).slice(0, 10).map(r => ({ id: r.id, title: r.title, state: r.state, priority: r.priority, waitingOn: r.waiting_on, revision: r.revision, ...(heldIds.has(r.id) ? { held: this.heldReasons(r, now) } : {}) }));
        const { held, hints } = this.heldAndHints(open, now);
        const waiting = counts.waiting - counts.done;
        const result = {
            counts,
            top: topRow ? this.view(topRow) : null,
            nudgeCandidate: candRow ? this.view(candRow) : null,
            attention,
            held, hints,
            topHeldButCandidateFollows: !!topRow && !!candRow && topRow.id !== candRow.id,
            ...(open.length === 0 ? { note: '没有可做的 open 项；可查看 waiting / paused / blocked 或 includeClosed=true 看已完成。' } : {}),
        };
        if (format === 'text') {
            const lines: string[] = [];
            const unfinished = counts.total - counts.done - counts.dropped;
            lines.push(`路线图：未完成 ${unfinished} 项（open ${counts.open} / in_progress ${counts.in_progress} / waiting ${counts.waiting} / paused ${counts.paused} / blocked ${counts.blocked}）`);
            if (result.top)
                lines.push(`下一项：${result.top.id} [${result.top.priority}] ${result.top.title}。下一步：${result.top.nextAction}。状态：${result.top.state}${result.top.waitingOn ? `；等：${result.top.waitingOn}` : ''}${result.top.linkedTask ? `；关联：${result.top.linkedTask}${result.top.linkedGate ? '·' + result.top.linkedGate : ''}` : ''}`);
            else
                lines.push('没有 open 项。');
            if (result.nudgeCandidate && result.nudgeCandidate.id !== result.top?.id)
                lines.push(`可提醒候选（top 正被挂起）：${result.nudgeCandidate.id} [${result.nudgeCandidate.priority}] ${result.nudgeCandidate.title}。下一步：${result.nudgeCandidate.nextAction}。`);
            for (const a of attention)
                if (a.state !== 'open')
                    lines.push(`需关注：${a.id}（${a.state}${a.waitingOn ? `，等 ${a.waitingOn}` : ''}）`);
            lines.push(...hints);
            return { text: lines.join('\n'), format: 'text', counts, held, hints };
        }
        return { format, ...result };
    }
    history(args: Record<string, unknown>): unknown {
        if (!this.enabled)
            return this.disabledResult();
        const id = asString(args.id);
        if (!id)
            return { error: 'missing_id', message: '需要 id，例如 RM-006' };
        if (!this.row(id))
            return { error: 'item_not_found', message: `找不到路线图项 ${id}` };
        const limitRaw = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.trunc(args.limit) : 30;
        const limit = Math.max(1, Math.min(50, limitRaw));
        const rows = this.deps.store.db.prepare('SELECT * FROM roadmap_events WHERE item_id = ? ORDER BY id DESC LIMIT ?').all(id, limit + 1) as unknown as RoadmapEventRow[];
        const truncated = rows.length > limit;
        const events = rows.slice(0, limit).map(e => ({
            id: e.id, at: e.at, actorSession: e.actor_session, kind: e.kind, revision: e.revision,
            data: (() => { try {
                return JSON.parse(e.data_json) as unknown;
            }
            catch {
                return e.data_json;
            } })(),
            dedupeKey: e.dedupe_key,
        }));
        return { itemId: id, events, truncated };
    }
    private writeDenied(caller: string): Refusal | undefined {
        if (!this.enabled)
            return this.disabledResult();
        const m = this.deps.masterId();
        if (caller !== m)
            return { error: 'not_master', message: `只有当前总管可以更新路线图（调用者 ${caller} 不是 ${m}）` };
        if (this.deps.roleOf(caller) !== 'master')
            return { error: 'not_master', message: '当前会话不是活动总管角色（可能正在交接或已退任），不能更新路线图' };
        if (this.deps.isDraining?.())
            return { error: 'handover_draining', message: '总管交接中（draining），写操作已冻结；请等交接完成/取消后再更新路线图' };
        if (this.deps.isPaused())
            return { error: 'paused', message: '项目总管已暂停，路线图不可更新（恢复后重试）' };
        return undefined;
    }
    private nextId(): string {
        const nums = this.allRows().map(r => Number(/^RM-(\d+)$/.exec(r.id)?.[1] ?? 0));
        return `RM-${String(Math.max(0, ...nums) + 1).padStart(3, '0')}`;
    }
    private intArg(v: unknown, name: string): number | Refusal {
        if (typeof v !== 'number' || !Number.isInteger(v) || v < 1)
            return { error: 'bad_revision', message: `${name} 必须是正整数` };
        return v;
    }
    private event(item: string | null, at: string, actor: string, kind: string, revision: number, data: unknown, dedupe: string | null = null): number {
        const r = this.deps.store.db.prepare('INSERT INTO roadmap_events(item_id, at, actor_session, kind, revision, data_json, dedupe_key) VALUES(?,?,?,?,?,?,?)')
            .run(item, at, actor, kind, revision, JSON.stringify(data ?? {}), dedupe);
        return Number(r.lastInsertRowid);
    }
    create(args: Record<string, unknown>, caller: string): unknown {
        const denied = this.writeDenied(caller);
        if (denied)
            return denied;
        const now = this.deps.clock(), at = bjtIso(now);
        const title = asString(args.title), source = asString(args.source), nextAction = asString(args.nextAction);
        const priority = asString(args.priority);
        if (!title || !source || !nextAction || !priority)
            return { error: 'missing_field', message: 'create 必填 title、source、priority、nextAction' };
        if (!(ROADMAP_PRIORITIES as readonly string[]).includes(priority))
            return { error: 'bad_priority', message: 'priority 只能是 P0 / P1 / P2' };
        const category = asString(args.category) ?? 'feature';
        if (!(ROADMAP_CATEGORIES as readonly string[]).includes(category))
            return { error: 'bad_category', message: `category 只能是 ${ROADMAP_CATEGORIES.join('/')}` };
        const state = (asString(args.state) ?? 'open') as RoadmapState;
        if (!(ROADMAP_STATES as readonly string[]).includes(state))
            return { error: 'bad_state', message: `未知 state：${state}` };
        if (TERMINAL.includes(state))
            return { error: 'bad_state', message: 'create 只能建非终态（done/dropped 通过 update 关闭）' };
        const waitingOn = asString(args.waitingOn) ?? '';
        const progressNote = asString(args.progressNote) ?? '';
        if (ATTENTION_STATES.includes(state) && !waitingOn && !progressNote)
            return { error: 'missing_context', message: 'waiting/paused/blocked 必须写 waitingOn 或 progressNote' };
        const evidence = Array.isArray(args.evidence) ? args.evidence : [];
        if (evidence.some(x => typeof x !== 'string'))
            return { error: 'bad_evidence', message: 'evidence 只能是字符串数组（路径或证据摘要）' };
        const orderKey = typeof args.orderKey === 'number' && Number.isInteger(args.orderKey) ? args.orderKey : (Math.max(0, ...this.allRows().map(r => r.order_key)) + 1);
        const linkedTask = asString(args.linkedTask) ?? null;
        const linkedGate = asString(args.linkedGate) ?? null;
        const linkedSession = asString(args.linkedSession) ?? null;
        const id = this.nextId();
        return this.deps.store.tx(() => {
            this.deps.store.db.prepare(`INSERT INTO roadmap_items(id,title,category,state,priority,source,progress_note,next_action,waiting_on,linked_task,linked_gate,linked_session,evidence_json,order_key,revision,created_at,updated_at,created_by,updated_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?,?)`)
                .run(id, title, category, state, priority, source, progressNote, nextAction, waitingOn, linkedTask, linkedGate, linkedSession, JSON.stringify(evidence), orderKey, at, at, caller, caller);
            const eventId = this.event(id, at, caller, 'created', 1, { title, state, priority, category, source, nextAction, orderKey });
            const item = this.view(this.row(id)!);
            return { status: 'created', item, revision: 1, eventId, next: this.next({ format: 'json' }) };
        });
    }
    update(args: Record<string, unknown>, caller: string): unknown {
        const denied = this.writeDenied(caller);
        if (denied)
            return denied;
        const id = asString(args.id);
        if (!id)
            return { error: 'missing_id', message: 'update 需要 id' };
        const expected = this.intArg(args.expectedRevision, 'expectedRevision');
        if (typeof expected !== 'number')
            return expected;
        const now = this.deps.clock(), at = bjtIso(now);
        const cur = this.row(id);
        if (!cur)
            return { error: 'item_not_found', message: `找不到路线图项 ${id}` };
        if (cur.revision !== expected)
            return { stale_revision: true, error: 'stale_revision', message: `stale_revision：${id} 当前 rev ${cur.revision}，你给的是 ${expected}；先 dlp_roadmap get 读最新再改`, item: this.view(cur), revision: cur.revision };
        const next = { ...cur };
        const changed: string[] = [];
        const set = <K extends keyof RoadmapItemRow>(k: K, v: RoadmapItemRow[K], keyName: string) => { if (next[k] !== v) {
            (next as Record<string, unknown>)[k as string] = v;
            changed.push(keyName);
        } };
        if (args.title !== undefined) {
            const v = asString(args.title);
            if (!v)
                return { error: 'bad_field', message: 'title 不能为空' };
            set('title', v, 'title');
        }
        if (args.source !== undefined) {
            const v = asString(args.source);
            if (!v)
                return { error: 'bad_field', message: 'source 不能为空' };
            set('source', v, 'source');
        }
        if (args.priority !== undefined) {
            const v = asString(args.priority) as RoadmapPriority;
            if (!ROADMAP_PRIORITIES.includes(v))
                return { error: 'bad_priority', message: 'priority 只能是 P0/P1/P2' };
            set('priority', v, 'priority');
        }
        if (args.category !== undefined) {
            const v = asString(args.category)!;
            if (!(ROADMAP_CATEGORIES as readonly string[]).includes(v))
                return { error: 'bad_category', message: '未知 category' };
            set('category', v as RoadmapItemRow['category'], 'category');
        }
        if (args.nextAction !== undefined) {
            const v = asString(args.nextAction);
            if (!v)
                return { error: 'bad_field', message: 'nextAction 不能为空' };
            set('next_action', v, 'nextAction');
        }
        if (args.progressNote !== undefined)
            set('progress_note', asString(args.progressNote) ?? '', 'progressNote');
        if (args.waitingOn !== undefined)
            set('waiting_on', asString(args.waitingOn) ?? '', 'waitingOn');
        if (args.linkedTask !== undefined)
            set('linked_task', args.linkedTask === null ? null : (asString(args.linkedTask) ?? null), 'linkedTask');
        if (args.linkedGate !== undefined)
            set('linked_gate', args.linkedGate === null ? null : (asString(args.linkedGate) ?? null), 'linkedGate');
        if (args.linkedSession !== undefined)
            set('linked_session', args.linkedSession === null ? null : (asString(args.linkedSession) ?? null), 'linkedSession');
        if (args.orderKey !== undefined) {
            if (typeof args.orderKey !== 'number' || !Number.isInteger(args.orderKey))
                return { error: 'bad_field', message: 'orderKey 必须是整数' };
            set('order_key', args.orderKey, 'orderKey');
        }
        if (args.closeReason !== undefined)
            set('close_reason', asString(args.closeReason) ?? null, 'closeReason');
        if (args.evidence !== undefined) {
            if (!Array.isArray(args.evidence) || args.evidence.some(x => typeof x !== 'string'))
                return { error: 'bad_evidence', message: 'evidence 只能是字符串数组（路径或证据摘要）' };
            set('evidence_json', JSON.stringify(args.evidence), 'evidence');
        }
        if (args.state !== undefined) {
            const v = asString(args.state) as RoadmapState;
            if (!ROADMAP_STATES.includes(v))
                return { error: 'bad_state', message: `未知 state：${v}` };
            set('state', v, 'state');
        }
        const wasTerminal = TERMINAL.includes(cur.state), isTerminal = TERMINAL.includes(next.state);
        if (isTerminal) {
            if (!next.close_reason?.trim())
                return { error: 'missing_close_reason', message: '进入 done/dropped 必须写 closeReason' };
            if (!wasTerminal || !next.closed_at) {
                next.closed_at = at;
                changed.push('closedAt');
            }
            if (next.snooze_until_ms !== null) {
                next.snooze_until_ms = null;
                changed.push('snoozeUntilMs');
            }
            if (next.muted) {
                next.muted = 0;
                next.mute_until_ms = null;
                changed.push('muted', 'muteUntilMs');
            }
        }
        else {
            if (next.closed_at !== null) {
                next.closed_at = null;
                changed.push('closedAt');
            }
            if (next.close_reason !== null) {
                next.close_reason = null;
                changed.push('closeReason');
            }
            if (ATTENTION_STATES.includes(next.state) && !next.waiting_on.trim() && !next.progress_note.trim())
                return { error: 'missing_context', message: 'waiting/paused/blocked 必须写 waitingOn 或 progressNote' };
        }
        if (!changed.length)
            return { status: 'no_change', item: this.view(cur), revision: cur.revision, changed: [] };
        const before: Record<string, unknown> = {}, after: Record<string, unknown> = {};
        const colToKey: Record<string, string> = { title: 'title', source: 'source', priority: 'priority', category: 'category', next_action: 'nextAction', progress_note: 'progressNote', waiting_on: 'waitingOn', linked_task: 'linkedTask', linked_gate: 'linkedGate', linked_session: 'linkedSession', order_key: 'orderKey', evidence_json: 'evidence', state: 'state', closed_at: 'closedAt', close_reason: 'closeReason', snooze_until_ms: 'snoozeUntilMs', muted: 'muted', mute_until_ms: 'muteUntilMs' };
        const curRec = cur as unknown as Record<string, unknown>;
        const nextRec = next as unknown as Record<string, unknown>;
        for (const c of changed) {
            for (const [col, key] of Object.entries(colToKey))
                if (key === c && col in cur) {
                    before[key] = curRec[col];
                    after[key] = nextRec[col];
                }
        }
        const kind = !wasTerminal && isTerminal ? 'state_changed' : wasTerminal && !isTerminal ? 'reopened' : next.state !== cur.state ? 'state_changed' : next.priority !== cur.priority ? 'priority_changed' : (next.linked_task !== cur.linked_task || next.linked_gate !== cur.linked_gate || next.linked_session !== cur.linked_session) ? 'linked' : 'updated';
        return this.deps.store.tx(() => {
            this.deps.store.db.prepare(`UPDATE roadmap_items SET title=?, category=?, state=?, priority=?, source=?, progress_note=?, next_action=?, waiting_on=?, linked_task=?, linked_gate=?, linked_session=?, evidence_json=?, order_key=?, snooze_until_ms=?, muted=?, mute_until_ms=?, revision=?, updated_at=?, updated_by=?, closed_at=?, close_reason=? WHERE id=? AND revision=?`)
                .run(next.title, next.category, next.state, next.priority, next.source, next.progress_note, next.next_action, next.waiting_on, next.linked_task, next.linked_gate, next.linked_session, next.evidence_json, next.order_key, next.snooze_until_ms, next.muted, next.mute_until_ms, cur.revision + 1, at, caller, next.closed_at, next.close_reason, id, cur.revision);
            const eventId = this.event(id, at, caller, kind, cur.revision + 1, { changed, before, after });
            return { status: 'updated', item: this.view(this.row(id)!), revision: cur.revision + 1, eventId, changed, next: this.next({ format: 'json' }) };
        });
    }
    snooze(args: Record<string, unknown>, caller: string): unknown {
        const denied = this.writeDenied(caller);
        if (denied)
            return denied;
        const id = asString(args.id);
        if (!id)
            return { error: 'missing_id', message: 'snooze 需要 id' };
        const expected = this.intArg(args.expectedRevision, 'expectedRevision');
        if (typeof expected !== 'number')
            return expected;
        const now = this.deps.clock();
        const untilMs = parseUntil(args.until, now);
        if (untilMs === undefined)
            return { error: 'bad_until', message: 'until 必填且必须晚于现在：支持「YYYY-MM-DD HH:mm」（北京时间）或相对 2h / 2d' };
        const at = bjtIso(now);
        const cur = this.row(id);
        if (!cur)
            return { error: 'item_not_found', message: `找不到路线图项 ${id}` };
        if (cur.revision !== expected)
            return { stale_revision: true, error: 'stale_revision', message: `stale_revision：${id} 当前 rev ${cur.revision}，你给的是 ${expected}`, item: this.view(cur), revision: cur.revision };
        if (TERMINAL.includes(cur.state))
            return { error: 'item_closed', message: `${id} 已关闭（${cur.state}），不能改期` };
        const reason = asString(args.reason) ?? '';
        return this.deps.store.tx(() => {
            this.deps.store.db.prepare('UPDATE roadmap_items SET snooze_until_ms=?, revision=?, updated_at=?, updated_by=? WHERE id=? AND revision=?').run(untilMs, cur.revision + 1, at, caller, id, cur.revision);
            const eventId = this.event(id, at, caller, 'snoozed', cur.revision + 1, { untilMs, reason, before: cur.snooze_until_ms });
            return { status: 'snoozed', item: this.view(this.row(id)!), revision: cur.revision + 1, eventId, untilMs };
        });
    }
    mute(args: Record<string, unknown>, caller: string): unknown {
        const denied = this.writeDenied(caller);
        if (denied)
            return denied;
        const now = this.deps.clock(), at = bjtIso(now);
        const id = asString(args.id);
        if (!id) {
            const rawUntil = args.until;
            let untilMs: number | null = null;
            if (rawUntil !== undefined && rawUntil !== null && rawUntil !== '') {
                const u = parseUntil(rawUntil, now);
                if (u === undefined)
                    return { error: 'bad_until', message: 'until 必须是未来时间（YYYY-MM-DD HH:mm 或 2h / 2d）' };
                untilMs = u;
            }
            const reason = asString(args.reason) ?? '';
            return this.deps.store.tx(() => {
                this.deps.store.setMeta(GLOBAL_MUTE_KEY, JSON.stringify({ muted: true, until_ms: untilMs, reason, at, by: caller }));
                const eventId = this.event(null, at, caller, 'global_muted', 0, { untilMs, reason });
                return { status: 'global_muted', muted: true, untilMs, eventId, message: untilMs ? `全局静音到 ${bjtIso(untilMs)}` : '全局静音（无到期时间）' };
            });
        }
        const expected = this.intArg(args.expectedRevision, 'expectedRevision');
        if (typeof expected !== 'number')
            return expected;
        const cur = this.row(id);
        if (!cur)
            return { error: 'item_not_found', message: `找不到路线图项 ${id}` };
        if (cur.revision !== expected)
            return { stale_revision: true, error: 'stale_revision', message: `stale_revision：${id} 当前 rev ${cur.revision}，你给的是 ${expected}`, item: this.view(cur), revision: cur.revision };
        if (TERMINAL.includes(cur.state))
            return { error: 'item_closed', message: `${id} 已关闭（${cur.state}），不能静音` };
        let untilMs: number | null = null;
        if (args.until !== undefined && args.until !== null && args.until !== '') {
            const u = parseUntil(args.until, now);
            if (u === undefined)
                return { error: 'bad_until', message: 'until 必须是未来时间（YYYY-MM-DD HH:mm 或 2h / 2d）' };
            untilMs = u;
        }
        const reason = asString(args.reason) ?? '';
        return this.deps.store.tx(() => {
            this.deps.store.db.prepare('UPDATE roadmap_items SET muted=1, mute_until_ms=?, revision=?, updated_at=?, updated_by=? WHERE id=? AND revision=?').run(untilMs, cur.revision + 1, at, caller, id, cur.revision);
            const eventId = this.event(id, at, caller, 'muted', cur.revision + 1, { untilMs, reason });
            return { status: 'muted', item: this.view(this.row(id)!), revision: cur.revision + 1, eventId, untilMs };
        });
    }
    unmute(args: Record<string, unknown>, caller: string): unknown {
        const denied = this.writeDenied(caller);
        if (denied)
            return denied;
        const now = this.deps.clock(), at = bjtIso(now);
        const id = asString(args.id);
        if (!id) {
            return this.deps.store.tx(() => {
                this.deps.store.setMeta(GLOBAL_MUTE_KEY, JSON.stringify({ muted: false, until_ms: null, at, by: caller }));
                const eventId = this.event(null, at, caller, 'global_unmuted', 0, {});
                return { status: 'global_unmuted', muted: false, eventId };
            });
        }
        const expected = this.intArg(args.expectedRevision, 'expectedRevision');
        if (typeof expected !== 'number')
            return expected;
        const cur = this.row(id);
        if (!cur)
            return { error: 'item_not_found', message: `找不到路线图项 ${id}` };
        if (cur.revision !== expected)
            return { stale_revision: true, error: 'stale_revision', message: `stale_revision：${id} 当前 rev ${cur.revision}，你给的是 ${expected}`, item: this.view(cur), revision: cur.revision };
        if (!cur.muted)
            return { status: 'no_change', item: this.view(cur), revision: cur.revision, changed: [] };
        return this.deps.store.tx(() => {
            this.deps.store.db.prepare('UPDATE roadmap_items SET muted=0, mute_until_ms=NULL, revision=?, updated_at=?, updated_by=? WHERE id=? AND revision=?').run(cur.revision + 1, at, caller, id, cur.revision);
            const eventId = this.event(id, at, caller, 'unmuted', cur.revision + 1, {});
            return { status: 'unmuted', item: this.view(this.row(id)!), revision: cur.revision + 1, eventId };
        });
    }
    private conditions(channel: string): boolean {
        if (!this.enabled)
            return false;
        const m = this.deps.masterId();
        if (this.deps.roleOf(m) !== 'master')
            return false;
        if (this.deps.isDraining?.())
            return false;
        if (this.deps.isPaused())
            return false;
        if (this.deps.hasOpenAsks())
            return false;
        if (channel === 'idle' || channel === 'schedule') {
            if (this.deps.status(m) !== 'idle')
                return false;
        }
        return true;
    }
    private hintOf(top: RoadmapItemView, cand: RoadmapItemView, counts: Record<string, number>): string {
        const unfinished = (counts.total ?? 0) - (counts.done ?? 0) - (counts.dropped ?? 0);
        const head = top.id !== cand.id ? `（当前最高项 ${top.id} 被挂起；可提醒下一项）` : '';
        const s = `路线图下一步${head}：${cand.id} [${cand.priority}] ${cand.title}。下一步：${cand.nextAction}。来源：${cand.source}；状态：${cand.state}；未完成 ${unfinished} 项（open ${counts.open ?? 0} / waiting ${counts.waiting ?? 0} / paused ${counts.paused ?? 0}）。查看：dlp_roadmap next；改期/静音：dlp_roadmap_update。`;
        return clip(s, 600);
    }
    private candidate(): {
        cand: RoadmapItemView;
        top: RoadmapItemView | null;
        counts: Record<string, number>;
        text: string;
    } | null {
        const now = this.deps.clock();
        const rows = this.allRows().sort((a, b) => this.sortKey(a, b));
        const open = rows.filter(r => r.state === 'open');
        const candRow = open.find(r => this.heldReasons(r, now).length === 0);
        if (!candRow)
            return null;
        const topRow = open[0] ?? null;
        const counts = this.counts();
        const cand = this.view(candRow);
        const text = this.hintOf(topRow ? this.view(topRow) : cand, cand, counts);
        return { cand, top: topRow ? this.view(topRow) : null, counts, text };
    }
    nudgeHint(): string | null {
        if (!this.conditions('task_close'))
            return null;
        const c = this.candidate();
        return c ? c.text : null;
    }
    notifyMessage(channel: 'idle' | 'schedule', via: 'message' | 'followup'): {
        status: string;
        reason?: string;
        key?: string;
        itemId?: string;
        text?: string;
    } {
        if (!this.enabled)
            return { status: 'skipped', reason: 'roadmap_disabled' };
        const c = this.candidate();
        if (!c)
            return { status: 'skipped', reason: 'no_candidate' };
        if (!this.conditions(channel))
            return { status: 'skipped', reason: 'conditions_not_met' };
        const master = this.deps.masterId();
        const key = `roadmap:${c.cand.id}:rev:${c.cand.revision}`;
        try {
            return this.deps.store.tx(() => {
                const r = this.deps.enqueue({ key, from: master, to: master, mode: 'followup', text: c.text, summary: '路线图下一步提醒', label: '路线图' });
                if (r.status !== 'queued')
                    return { status: 'duplicate', key, itemId: c.cand.id, reason: 'message_duplicate' };
                this.event(c.cand.id, bjtIso(this.deps.clock()), master, 'nudged', c.cand.revision, { messageKey: key, channel, via }, `${c.cand.id}:${c.cand.revision}`);
                return { status: 'queued', key, itemId: c.cand.id, text: c.text };
            });
        }
        catch (e) {
            return { status: 'error', reason: e instanceof Error ? e.message : String(e) };
        }
    }
    markToolReturn(now: number, channel: 'task_close' = 'task_close', via: 'tool_return' | 'message' | 'followup' = 'tool_return'): string | null {
        if (!this.enabled)
            return null;
        if (!this.conditions('task_close'))
            return null;
        const c = this.candidate();
        if (!c)
            return null;
        const master = this.deps.masterId();
        try {
            this.deps.store.tx(() => {
                if (!this.nudgedAtRevision(c.cand.id, c.cand.revision)) {
                    this.event(c.cand.id, bjtIso(now), master, 'nudged', c.cand.revision, { channel, via }, `${c.cand.id}:${c.cand.revision}`);
                }
            });
        }
        catch {
            return null;
        }
        return c.text;
    }
    scheduleTick(): {
        status: string;
    } {
        return this.notifyMessage('schedule', 'followup');
    }
    armIdle(master: string, delayMs: number): void {
        this.cancelIdle();
        if (!this.enabled)
            return;
        const token = ++this.idleToken;
        const timer = setTimeout(() => {
            if (token !== this.idleToken)
                return;
            this.idleTimer = undefined;
            if (this.deps.masterId() !== master)
                return;
            this.notifyMessage('idle', 'followup');
        }, Math.max(0, delayMs));
        timer.unref?.();
        this.idleTimer = () => clearTimeout(timer);
    }
    cancelIdle(): void { this.idleToken++; if (this.idleTimer) {
        this.idleTimer();
        this.idleTimer = undefined;
    } }
    handoverSnapshot(now: number, maxBytes = 16384): Record<string, unknown> {
        if (!this.enabled) {
            const counts = this.counts();
            return {
                schema: 1, enabled: false, capturedAt: new Date(now).toISOString(), counts,
                active: [], held: [], top: null, attention: [], truncated: false, activeTotal: 0,
                note: ROADMAP_DISABLED_TEXT,
            };
        }
        const rows = this.allRows().sort((a, b) => this.sortKey(a, b));
        const counts = this.counts();
        const activeRows = rows.filter(r => r.state !== 'done' && r.state !== 'dropped');
        const active = activeRows.map(r => this.view(r));
        const topView = active.find(v => v.state === 'open') ?? null;
        const held = activeRows.filter(r => r.state === 'open' && this.heldReasons(r, now).length > 0).map(r => ({ id: r.id, reasons: this.heldReasons(r, now), muted: !!r.muted, muteUntilMs: r.mute_until_ms, snoozeUntilMs: r.snooze_until_ms }));
        const heldIds = new Set(held.map(h => h.id));
        const activeBrief = active.map(v => ({ id: v.id, title: v.title, state: v.state, priority: v.priority, category: v.category, progressNote: v.progressNote, nextAction: v.nextAction, waitingOn: v.waitingOn, linkedTask: v.linkedTask, linkedGate: v.linkedGate, revision: v.revision, evidence: v.evidence }));
        const full = {
            schema: 1, capturedAt: new Date(now).toISOString(), counts,
            active: activeBrief.slice(0, 20),
            held: held.slice(0, 20),
            top: topView ? activeBrief.find(v => v.id === topView.id) : null,
            attention: active.filter(v => !!ATTENTION_STATES.includes(v.state) || held.some(h => h.id === v.id)).slice(0, 10).map(v => ({ id: v.id, title: v.title, state: v.state, waitingOn: v.waitingOn, revision: v.revision })),
            truncated: false, activeTotal: active.length,
        };
        while (Buffer.byteLength(JSON.stringify(full), 'utf8') > maxBytes && (full.active.length || full.attention.length || full.held.length)) {
            full.truncated = true;
            if (full.attention.length > 5)
                full.attention.pop();
            else if (full.active.length > 10)
                full.active.pop();
            else if (full.held.length > 10)
                full.held.pop();
            else if (full.active.length > 1)
                full.active.pop();
            else if (full.attention.length > 1)
                full.attention.pop();
            else if (full.held.length > 0)
                full.held.pop();
            else
                break;
        }
        return full;
    }
    handoverSummary(): string {
        if (!this.enabled)
            return ROADMAP_DISABLED_TEXT;
        const rows = this.allRows().sort((a, b) => this.sortKey(a, b));
        const counts = this.counts();
        const unfinished = counts.total - (counts.done ?? 0) - (counts.dropped ?? 0);
        const active = rows.filter(r => r.state !== 'done' && r.state !== 'dropped');
        const next = active.find(r => r.state === 'open');
        const attention = rows.filter(r => ATTENTION_STATES.includes(r.state)).slice(0, 3);
        const out = [`未完成 ${unfinished} 项（open ${counts.open ?? 0} / in_progress ${counts.in_progress ?? 0} / waiting ${counts.waiting ?? 0} / paused ${counts.paused ?? 0} / blocked ${counts.blocked ?? 0}）`];
        out.push(next ? `下一项：${next.id} [${next.priority}] ${next.title}${next.next_action ? `（下一步：${next.next_action}）` : ''}` : '下一项：暂无 open 项');
        if (attention.length)
            out.push(`等待/暂停需关注：${attention.map(r => `${r.id}（${r.state}${r.waiting_on ? `：${r.waiting_on}` : ''}）`).join('；')}`);
        out.push('查看全量：dlp_roadmap next（已交接的只读历史见 roadmap 快照）。');
        return out.join('\n');
    }
}
