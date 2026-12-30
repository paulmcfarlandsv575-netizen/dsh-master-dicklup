import { money, tokens, type UsageSummary } from './cost.ts';
import { bjtStamp } from './time.ts';
export const TERMINAL_TASK_STATES = new Set(['完成', '取消']);
export const ROSTER_BUDGET_CHARS = 6000;
export const FULL_BUDGET_CHARS = 24000;
export const DEFAULT_ROSTER_LIMIT = 50;
export const MAX_ROSTER_LIMIT = 100;
export type RosterLive = 'running' | 'idle' | 'cold';
export type RosterView = 'compact' | 'full' | 'member';
export interface RosterSession {
    id: string;
    role: string;
    title?: string | null;
    cwd?: string | null;
    status: string;
    closed_at?: string | null;
    created_at?: string | null;
    [k: string]: unknown;
}
export interface RosterTask {
    id: string;
    title?: string | null;
    state: string;
    gate?: string | null;
    owner?: string | null;
    updated_at?: string | null;
    kind?: string | null;
    [k: string]: unknown;
}
export interface RosterModelView {
    model?: string;
    modelLive?: boolean;
}
export interface RosterReportView {
    at: string;
    atMs?: number;
    line: string;
    state?: string | null;
    task?: string | null;
}
export interface RosterTaskView {
    id: string;
    state: string;
    gate: string | null;
    title: string;
    ownership: 'normal';
}
export interface UsageBrief {
    state: 'priced' | 'tokens_only' | 'unknown';
    calls?: number;
    tokens?: number;
    amount?: number | null;
    currency?: string;
    unpriced?: string[];
    reason?: string;
}
export interface RosterSessionView {
    id: string;
    role: string;
    title?: string;
    cwd?: string;
    status: 'active' | 'closed';
    live: RosterLive | null;
    model?: string;
    modelLive?: boolean;
    tasks: RosterTaskView[];
    usage?: Omit<UsageSummary, 'byModel'> & {
        byModel?: UsageSummary['byModel'];
    };
    usageBrief?: UsageBrief;
    lastReport?: RosterReportView;
}
export interface RosterOrphanView {
    id: string;
    title: string;
    state: string;
    gate: string | null;
    owner: string;
    orbit: 'orphaned';
    ownerClosedAt: string | null;
    options: string[];
}
export interface RosterBudgetItem {
    task: string;
    tokens?: number;
    amount?: number;
    currency?: string;
    observedTokens: number;
    observedAmount: number | null;
    state: 'ok' | 'near' | 'over' | 'indeterminate' | 'unavailable' | 'unknown';
    summary?: string;
    note?: string;
}
export interface RosterBudgetInput {
    active?: RosterBudgetItem[];
    alerts?: Array<{
        task: string;
        state?: string;
        summary?: string;
        text?: string;
    }>;
    note?: string;
}
export interface SpentView extends Omit<UsageSummary, 'byModel'> {
    byModel?: UsageSummary['byModel'];
    currency: string;
    partial?: boolean;
    scope?: 'roster_session_cumulative';
    note?: string;
}
export interface RosterCounts {
    members: {
        active: number;
        closed: number;
        total: number;
    };
    inFlightTasks: number;
    orphanedTasks: number;
}
export interface RosterOmitted {
    members: number;
    reason?: string;
}
export interface RosterModel {
    view: RosterView;
    generatedAt: string;
    counts?: RosterCounts;
    sessions?: RosterSessionView[];
    member?: RosterSessionView;
    history?: {
        closedCount: number;
        closedWithOpenTasks: number;
        latestClosed: {
            id: string;
            closedAt: string | null;
        } | null;
        note: string;
    };
    attention?: {
        orphanedTasks: RosterOrphanView[];
        openAsks?: number;
        budgetAlerts?: Array<{
            task: string;
            state: string;
            summary: string;
        }>;
    };
    budget?: {
        active: RosterBudgetItem[];
        note?: string;
    };
    spent?: SpentView;
    usage?: {
        supported: false;
        state: 'unknown';
        reason: string;
    };
    truncated?: boolean;
    omitted?: RosterOmitted;
    omittedMemberIds?: string[];
    notice?: string;
}
export interface RosterInput {
    now: number;
    generatedAt?: string;
    currency?: string;
    sessions: RosterSession[];
    tasks: RosterTask[];
    live?: Record<string, RosterLive | undefined>;
    models?: Record<string, RosterModelView | undefined>;
    usage?: Record<string, UsageSummary | null | undefined> | null;
    lastReports?: Record<string, RosterReportView | undefined>;
    asks?: number | {
        open?: number;
        openAsks?: number;
    };
    budget?: RosterBudgetInput;
    view?: RosterView;
    member?: string;
    limit?: number;
    format?: 'json' | 'text';
}
export class RosterError extends Error {
}
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, Math.max(0, n - 1))}…` : s);
const totalTokens = (u: {
    inputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    outputTokens: number;
}) => u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens + u.outputTokens;
export function briefUsage(summary: UsageSummary | null | undefined, supported: boolean, currency = '¥'): UsageBrief {
    if (!supported)
        return { state: 'unknown', reason: '宿主未提供用量' };
    if (!summary || !summary.calls)
        return { state: 'unknown', reason: '暂无用量数据' };
    const unpriced = summary.unpriced ?? [];
    const tok = totalTokens(summary);
    if (!unpriced.length && summary.cost !== undefined) {
        return { state: 'priced', calls: summary.calls, tokens: tok, amount: summary.cost, currency };
    }
    return {
        state: 'tokens_only', calls: summary.calls, tokens: tok, amount: null, currency, unpriced,
        reason: unpriced.length ? '未配置单价（费用未知）' : '费用未知',
    };
}
export function classifyTask(task: RosterTask, sessionById: Map<string, RosterSession>): {
    ownership: 'normal';
} | {
    ownership: 'orphaned';
    ownerClosedAt: string | null;
} | {
    ownership: 'closed_terminal';
} {
    if (TERMINAL_TASK_STATES.has(task.state))
        return { ownership: 'closed_terminal' };
    const s = task.owner ? sessionById.get(task.owner) : undefined;
    if (!s || s.role !== 'exec')
        return { ownership: 'normal' };
    if (s.status !== 'closed')
        return { ownership: 'normal' };
    return { ownership: 'orphaned', ownerClosedAt: s.closed_at ?? null };
}
function legacyUsage(summary: UsageSummary, withByModel: boolean): Omit<UsageSummary, 'byModel'> & {
    byModel?: UsageSummary['byModel'];
} {
    const { byModel, ...rest } = summary;
    return withByModel ? { ...rest, byModel } : rest;
}
export function resolveRosterMember(sessions: RosterSession[], query: string): RosterSession | undefined {
    const q = query.trim();
    if (!q)
        return undefined;
    const exact = sessions.find(s => s.id === q);
    if (exact)
        return exact;
    const pre = sessions.find(s => s.role === 'exec' && s.id === `exec-${q}`);
    if (pre)
        return pre;
    const suffix = sessions.filter(s => s.role === 'exec' && (s.id.endsWith(`.${q}`) || s.id.endsWith(`-${q}`)));
    if (suffix.length === 1)
        return suffix[0];
    return undefined;
}
function liveLabel(live: RosterLive | null): string {
    if (live === 'running')
        return '在线·忙';
    if (live === 'idle')
        return '在线·闲';
    return '离线/冷';
}
function liveMark(live: RosterLive | null): string {
    if (live === 'running')
        return '●';
    if (live === 'idle')
        return '◐';
    return '○';
}
function latestMs(row: RosterSessionView, tasksById: Map<string, RosterTask>, report: RosterReportView | undefined): number {
    let m = report?.atMs ?? (report ? Date.parse(report.at) || 0 : 0);
    for (const t of row.tasks) {
        const raw = tasksById.get(t.id)?.updated_at;
        const v = raw ? Date.parse(raw) : 0;
        if (Number.isFinite(v) && v > m)
            m = v;
    }
    return Number.isFinite(m) ? m : 0;
}
function briefText(b: UsageBrief | undefined): string {
    if (!b)
        return '';
    if (b.state === 'priced')
        return `${b.calls} 次调用 ${tokens(b.tokens ?? 0)} tokens 约 ${money(b.amount ?? 0, b.currency ?? '¥')}`;
    if (b.state === 'tokens_only')
        return `${b.calls} 次调用 ${tokens(b.tokens ?? 0)} tokens · 费用未知（未配单价：${(b.unpriced ?? []).join('、')}）`;
    return `费用未知（${b.reason ?? '原因未知'}）`;
}
export function renderRosterText(model: RosterModel): {
    format: 'text';
    text: string;
    view: RosterView;
    generatedAt: string;
    counts?: RosterCounts;
    truncated?: boolean;
    omitted?: RosterOmitted;
    notice?: string;
} {
    const lines: string[] = [];
    const c = model.counts;
    if (model.view === 'member' && model.member) {
        const m = model.member;
        lines.push(`花名册成员 ${m.id} · ${m.status === 'closed' ? '已关闭' : liveLabel(m.live)} · ${m.model ?? '模型未知'}`);
        if (m.tasks.length)
            for (const t of m.tasks)
                lines.push(`  · ${t.id}/${t.gate ?? '-'} ${t.state} ${t.title}`);
        else
            lines.push('  · 无在途任务');
        if (m.usageBrief)
            lines.push(`  · 用量：${briefText(m.usageBrief)}（会话累计，含该成员全部任务）`);
        const by = m.usage?.byModel ?? [];
        for (const r of by)
            lines.push(`    - ${r.model}: ${r.calls} 次调用 ${tokens(totalTokens(r))} tokens${r.cost !== undefined ? ` 约 ${money(r.cost)}` : ' 未配单价'}`);
        if (m.lastReport)
            lines.push(`  └ 最近回报 ${m.lastReport.at} ${m.lastReport.line}`);
    }
    else {
        lines.push(`花名册 ${model.generatedAt}${c ? ` · 活跃 ${c.members.active} / 已关闭 ${c.members.closed} / 共 ${c.members.total} · 在途 ${c.inFlightTasks} · 孤儿 ${c.orphanedTasks}` : ''}`);
        for (const o of model.attention?.orphanedTasks ?? []) {
            lines.push(`⚠ 孤儿任务 ${o.id}「${clip(o.title, 40)}」原负责人 ${o.owner} 已关闭（${o.ownerClosedAt ? displayTime(o.ownerClosedAt) : '时间未知'}）· 可 dlp_reassign 转交`);
        }
        for (const row of model.sessions ?? []) {
            if (row.role === 'master') {
                lines.push(`${liveMark(row.live)} ${row.id}  [${row.role} · ${liveLabel(row.live)}]`);
                continue;
            }
            const taskText = row.tasks.length
                ? row.tasks.map(t => `${t.id}/${t.gate ?? '-'} ${t.state}「${clip(t.title, 24)}」`).join('；')
                : '无在途任务';
            lines.push(`${liveMark(row.live)} ${row.id}  [${row.status === 'closed' ? '已关闭' : liveLabel(row.live)}]  ${row.model ?? '模型未知'} · ${taskText} · ${briefText(row.usageBrief)}`);
            if (row.lastReport)
                lines.push(`  └ 最近回报 ${row.lastReport.at} ${row.lastReport.line}`);
        }
        if (model.view === 'compact') {
            const h = model.history;
            if (h)
                lines.push(`已关闭 ${h.closedCount} 人（${h.closedWithOpenTasks} 人有未了结任务）；明细用 member:'<id>' 或 view:'full'`);
        }
        else if (model.sessions?.some(s => s.status === 'closed')) {
            lines.push(`已关闭 ${model.sessions.filter(s => s.status === 'closed').length} 人（明细见上）`);
        }
        if (model.usage && !model.spent)
            lines.push(`合计：${model.usage.reason}`);
        if (model.spent) {
            const sp = model.spent;
            const un = sp.unpriced ?? [];
            const tok = tokens(totalTokens(sp));
            let mny: string;
            if (sp.cost !== undefined && !un.length)
                mny = `约 ${money(sp.cost, sp.currency)}`;
            else if (sp.cost !== undefined) {
                const unCalls = (sp.byModel ?? []).filter(r => r.cost === undefined).reduce((a, r) => a + r.calls, 0);
                mny = `已配价部分约 ${money(sp.cost, sp.currency)}；另有 ${sp.byModel ? `${unCalls} 次调用` : '部分调用'}没配单价（${un.join('、')}），只计 token（不是总花费）`;
            }
            else
                mny = `没配单价（${un.join('、')}），只计 token`;
            lines.push(`合计（全部花名册会话累计，含已关闭）：${sp.calls} 次调用 ${tok} tokens · ${mny}`);
        }
        if (model.budget?.active?.length) {
            for (const b of model.budget.active)
                lines.push(`预算 ${b.task}：${b.summary ?? b.state}${b.note ? `（${b.note}）` : ''}`);
        }
    }
    if (model.notice)
        lines.push(`⚠ ${model.notice}`);
    if (model.truncated)
        lines.push(`（已裁剪：省略成员 ${model.omitted?.members ?? 0} 个${model.omitted?.reason ? `；${model.omitted.reason}` : ''}）`);
    const out: {
        format: 'text';
        text: string;
        view: RosterView;
        generatedAt: string;
        counts?: RosterCounts;
        truncated?: boolean;
        omitted?: RosterOmitted;
        notice?: string;
    } = { format: 'text', text: lines.join('\n'), view: model.view, generatedAt: model.generatedAt };
    if (c)
        out.counts = c;
    if (model.truncated)
        out.truncated = true;
    if (model.omitted)
        out.omitted = model.omitted;
    if (model.notice)
        out.notice = model.notice;
    return out;
}
function displayTime(at: string): string {
    const ms = Date.parse(at);
    if (Number.isFinite(ms))
        return bjtStamp(ms).replace(/^\d{4}-/, '');
    return at;
}
function buildSpent(allSummaries: UsageSummary[], currency: string, withByModel: boolean): SpentView {
    const total = { calls: 0, inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, cost: undefined as number | undefined, unpriced: new Set<string>(), byModelMap: new Map<string, UsageSummary['byModel'][number]>() };
    for (const s of allSummaries) {
        total.calls += s.calls;
        total.inputTokens += s.inputTokens;
        total.cacheReadTokens += s.cacheReadTokens;
        total.cacheWriteTokens += s.cacheWriteTokens;
        total.outputTokens += s.outputTokens;
        if (s.cost !== undefined)
            total.cost = Math.round(((total.cost ?? 0) + s.cost) * 1e4) / 1e4;
        for (const m of s.unpriced ?? [])
            total.unpriced.add(m);
        for (const r of s.byModel ?? []) {
            const cur = total.byModelMap.get(r.model);
            if (cur) {
                cur.calls += r.calls;
                cur.inputTokens += r.inputTokens;
                cur.cacheReadTokens += r.cacheReadTokens;
                cur.cacheWriteTokens += r.cacheWriteTokens;
                cur.outputTokens += r.outputTokens;
                if (cur.cost !== undefined && r.cost !== undefined)
                    cur.cost = Math.round((cur.cost + r.cost) * 1e4) / 1e4;
            }
            else
                total.byModelMap.set(r.model, { ...r });
        }
    }
    const unpriced = [...total.unpriced];
    const byModel = [...total.byModelMap.values()];
    const out: SpentView = {
        calls: total.calls, inputTokens: total.inputTokens, cacheReadTokens: total.cacheReadTokens, cacheWriteTokens: total.cacheWriteTokens, outputTokens: total.outputTokens,
        ...(total.cost !== undefined ? { cost: total.cost } : {}),
        ...(unpriced.length ? { unpriced } : {}),
        currency, partial: unpriced.length > 0, scope: 'roster_session_cumulative',
        note: unpriced.length
            ? '合计只含已配价部分；没配单价的模型（unpriced）只计 token、不计入 cost（不是总花费）'
            : '没配单价的模型只计 token、不计入 cost；cost 仅含已配价模型',
    };
    if (withByModel)
        out.byModel = byModel;
    return out;
}
function cloneModel(m: RosterModel): RosterModel {
    return JSON.parse(JSON.stringify(m)) as RosterModel;
}
export function buildRosterModel(input: RosterInput): RosterModel {
    const now = input.now;
    const generatedAt = input.generatedAt ?? bjtStamp(now).slice(5);
    const currency = input.currency ?? '¥';
    const sessions = input.sessions ?? [];
    const tasks = input.tasks ?? [];
    const live = input.live ?? {};
    const models = input.models ?? {};
    const reports = input.lastReports ?? {};
    const usageSupported = input.usage !== null && input.usage !== undefined;
    const usageMap = input.usage ?? {};
    const sessionById = new Map(sessions.map(s => [s.id, s]));
    const tasksById = new Map(tasks.map(t => [t.id, t]));
    const terminal = (s: string) => TERMINAL_TASK_STATES.has(s);
    const normalByOwner = new Map<string, RosterTask[]>();
    const orphans: RosterOrphanView[] = [];
    let inFlightTasks = 0;
    for (const t of tasks) {
        const cls = classifyTask(t, sessionById);
        if (cls.ownership === 'normal') {
            if (!terminal(t.state) && t.owner) {
                const arr = normalByOwner.get(t.owner) ?? [];
                arr.push(t);
                normalByOwner.set(t.owner, arr);
                const owner = sessionById.get(t.owner);
                if (owner && owner.status === 'active' && owner.role === 'exec')
                    inFlightTasks += 1;
            }
        }
        else if (cls.ownership === 'orphaned') {
            const owner = t.owner as string;
            orphans.push({
                id: t.id, title: t.title ?? '', state: t.state, gate: t.gate ?? null, owner, orbit: 'orphaned', ownerClosedAt: cls.ownerClosedAt,
                options: ['dlp_reassign 转给 active 成员', '保持孤儿存档'],
            });
        }
    }
    orphans.sort((a, b) => a.id.localeCompare(b.id));
    const orphanOwners = new Set(orphans.map(o => o.owner));
    const active = sessions.filter(s => s.status === 'active');
    const closed = sessions.filter(s => s.status !== 'active');
    const master = active.find(s => s.role === 'master');
    const activeExec = active.filter(s => s.role === 'exec');
    const closedExec = closed.filter(s => s.role === 'exec');
    const counts: RosterCounts = {
        members: { active: active.length, closed: closed.length, total: sessions.length },
        inFlightTasks, orphanedTasks: orphans.length,
    };
    const history = {
        closedCount: closed.length,
        closedWithOpenTasks: closedExec.filter(s => orphanOwners.has(s.id)).length,
        latestClosed: closed.length ? (() => {
            const sorted = [...closed].sort((a, b) => String(b.closed_at ?? '').localeCompare(String(a.closed_at ?? '')));
            const s = sorted[0]!;
            return { id: s.id, closedAt: s.closed_at ? bjtStamp(Date.parse(s.closed_at)).slice(5) : null };
        })() : null,
        note: "已关闭成员的历史明细不默认列出：用 member:'<id>' 或 view:'full'。",
    };
    const attention: NonNullable<RosterModel['attention']> = { orphanedTasks: orphans };
    if (input.asks !== undefined)
        attention.openAsks = typeof input.asks === 'number' ? input.asks : (input.asks.openAsks ?? input.asks.open ?? 0);
    const budgetActive: RosterBudgetItem[] = (input.budget?.active ?? []).map(b => ({ ...b }));
    attention.budgetAlerts = budgetActive.filter(b => b.state === 'near' || b.state === 'over' || b.state === 'indeterminate').map(b => ({
        task: b.task, state: b.state, summary: b.summary ?? `${b.state}（tokens ${b.observedTokens}${b.amount !== undefined && b.amount !== null ? `，${b.observedAmount !== null ? `amount ${b.observedAmount}` : 'amount 不可测'}` : ''}）`,
    }));
    const budget: RosterModel['budget'] | undefined = input.budget ? { active: budgetActive, ...(input.budget.note ? { note: input.budget.note } : {}) } : undefined;
    const makeRow = (s: RosterSession, withByModel: boolean, forMember: boolean): RosterSessionView => {
        const isMaster = s.role === 'master';
        const mv = models[s.id] ?? {};
        const rpt = reports[s.id];
        const liveVal: RosterLive | null = live[s.id] ?? (forMember ? null : 'cold');
        const rowTasks: RosterTaskView[] = isMaster || s.status !== 'active' ? [] : (normalByOwner.get(s.id) ?? [])
            .slice().sort((a, b) => String(a.gate ?? '').localeCompare(String(b.gate ?? '')) || a.id.localeCompare(b.id))
            .map(t => ({ id: t.id, state: t.state, gate: t.gate ?? null, title: clip(t.title ?? '', 60), ownership: 'normal' as const }));
        const row: RosterSessionView = {
            id: s.id, role: s.role, title: s.title ?? '', cwd: s.cwd ?? '', status: s.status === 'active' ? 'active' : 'closed', live: liveVal, tasks: rowTasks,
        };
        if (mv.model !== undefined)
            row.model = mv.model;
        if (mv.modelLive !== undefined)
            row.modelLive = mv.modelLive;
        if (!isMaster && s.role === 'exec') {
            const sum = usageMap[s.id];
            if (sum && sum.calls > 0) {
                row.usage = legacyUsage(sum, withByModel);
                row.usageBrief = briefUsage(sum, true, currency);
            }
            else {
                row.usageBrief = briefUsage(null, usageSupported, currency);
            }
        }
        if (!isMaster && rpt)
            row.lastReport = { at: displayTime(rpt.at), ...(rpt.atMs !== undefined ? { atMs: rpt.atMs } : {}), line: rpt.line, ...(rpt.state !== undefined && rpt.state !== null ? { state: rpt.state } : {}), ...(rpt.task !== undefined && rpt.task !== null ? { task: rpt.task } : {}) };
        return row;
    };
    if (input.view === 'member' || input.member !== undefined) {
        if (input.member === undefined || input.member === '')
            throw new RosterError('member 查询不能为空');
        const s = resolveRosterMember(sessions, input.member);
        if (!s)
            throw new RosterError(`成员 ${input.member} 不在花名册`);
        const row = makeRow(s, true, true);
        const spent = usageSupported ? buildSpent(sessions.map(x => usageMap[x.id]).filter((x): x is UsageSummary => !!x), currency, true) : undefined;
        const out: RosterModel = { view: 'member', generatedAt, member: row };
        if (spent)
            out.spent = spent;
        if (budget)
            out.budget = budget;
        return out;
    }
    const isFull = input.view === 'full';
    const sortKey = new Map<string, {
        has: number;
        recency: number;
    }>();
    for (const s of sessions)
        sortKey.set(s.id, { has: 0, recency: 0 });
    const sets = isFull
        ? [...activeExec, ...closedExec.slice().sort((a, b) => String(b.closed_at ?? '').localeCompare(String(a.closed_at ?? '')))]
        : activeExec.slice();
    for (const s of sets) {
        const row = makeRow(s, false, false);
        sortKey.set(s.id, { has: row.tasks.length ? 1 : 0, recency: latestMs(row, tasksById, reports[s.id]) });
    }
    const execSorted = sets.slice().sort((a, b) => {
        if (isFull) {
            const ac = a.status === 'active' ? 1 : 0;
            const bc = b.status === 'active' ? 1 : 0;
            if (ac !== bc)
                return bc - ac;
        }
        const ka = sortKey.get(a.id)!;
        const kb = sortKey.get(b.id)!;
        if (ka.has !== kb.has)
            return kb.has - ka.has;
        if (ka.recency !== kb.recency)
            return kb.recency - ka.recency;
        return a.id.localeCompare(b.id);
    });
    const limit = input.limit ?? DEFAULT_ROSTER_LIMIT;
    let shownExec = isFull ? execSorted : execSorted.slice(0, Math.max(0, limit));
    const preOmitted = isFull ? [] : execSorted.slice(shownExec.length).map(s => s.id);
    const makeSessions = (withByModel: boolean): RosterSessionView[] => {
        const rows = shownExec.map(s => makeRow(s, withByModel && isFull, false));
        if (!isFull) {
        }
        if (master)
            rows.push(makeRow(master, false, false));
        return rows;
    };
    const allSummaries = usageSupported ? sessions.map(s => usageMap[s.id]).filter((x): x is UsageSummary => !!x) : [];
    const model: RosterModel = {
        view: isFull ? 'full' : 'compact', generatedAt, counts,
        sessions: makeSessions(isFull),
    };
    model.history = history;
    model.attention = attention;
    if (budget)
        model.budget = budget;
    if (usageSupported)
        model.spent = buildSpent(allSummaries, currency, isFull);
    else
        model.usage = { supported: false, state: 'unknown', reason: '宿主未提供用量' };
    let omitted = preOmitted.length;
    let omittedIds: string[] = preOmitted.slice(0, 20);
    let truncated = preOmitted.length > 0;
    const reasons: string[] = [];
    if (preOmitted.length)
        reasons.push(`limit=${limit}，只列前 ${shownExec.length} 个活跃成员`);
    const budgetChars = isFull ? FULL_BUDGET_CHARS : ROSTER_BUDGET_CHARS;
    const applyOmitted = (m: RosterModel, reason?: string) => {
        m.truncated = true;
        m.omittedMemberIds = omittedIds.slice(0, 20);
        m.omitted = { members: omitted, ...(reason ? { reason } : {}) };
        m.notice = [...reasons, ...(reason ? [reason] : [])].join('；') || undefined;
        if (!m.notice)
            delete m.notice;
    };
    const fits = (m: RosterModel): boolean => {
        const probe: RosterModel = { ...m };
        if (truncated) {
            probe.truncated = true;
            probe.omitted = { members: omitted, ...(reasons.length ? { reason: reasons.join('；') } : {}) };
            if (omittedIds.length)
                probe.omittedMemberIds = omittedIds.slice(0, 20);
            probe.notice = `已裁剪：省略成员 ${omitted} 个${reasons.length ? `（${reasons.join('；')}）` : ''}；用 member:'<id>' 或 view:'full' 查明细`;
        }
        const j = JSON.stringify(probe).length;
        const t = JSON.stringify(renderRosterText(probe)).length;
        return j <= budgetChars && t <= budgetChars;
    };
    if (!fits(model)) {
        let l1 = false;
        for (const r of model.sessions ?? []) {
            if (r.lastReport && r.lastReport.line.length > 60) {
                r.lastReport.line = clip(r.lastReport.line, 60);
                l1 = true;
            }
            if (r.title && r.title.length > 30) {
                r.title = clip(r.title, 30);
                l1 = true;
            }
        }
        if (l1) {
            truncated = true;
            reasons.push('最近回报行截短');
        }
    }
    const dropableRows = (): RosterSessionView[] => (model.sessions ?? []).filter(r => r.role === 'exec' && r.tasks.length === 0 && r.live !== 'running');
    if (!fits(model)) {
        const cand = [...dropableRows()].sort((a, b) => {
            const ac = a.status === 'closed' ? 0 : 1;
            const bc = b.status === 'closed' ? 0 : 1;
            if (ac !== bc)
                return ac - bc;
            return sortKey.get(a.id)?.recency! - sortKey.get(b.id)?.recency! || a.id.localeCompare(b.id);
        });
        let droppedL2 = 0;
        for (const row of cand) {
            if (fits(model))
                break;
            const idx = model.sessions!.indexOf(row);
            if (idx >= 0) {
                model.sessions!.splice(idx, 1);
                omitted += 1;
                if (omittedIds.length < 20)
                    omittedIds.push(row.id);
                truncated = true;
                droppedL2 += 1;
            }
        }
        if (droppedL2)
            reasons.push('超出字符预算：裁掉无在途且非忙碌成员');
    }
    if (!fits(model)) {
        if (model.budget) {
            const keep = model.budget.active.filter(b => b.state !== 'ok');
            if (keep.length !== model.budget.active.length) {
                model.budget.active = keep;
                reasons.push('预算 active 压缩为仅异常项');
            }
        }
        for (const r of model.sessions ?? [])
            if (r.usage?.byModel) {
                delete r.usage.byModel;
                reasons.push('usage.byModel 已压缩');
            }
        if (model.spent?.byModel) {
            delete model.spent.byModel;
            reasons.push('spent.byModel 已压缩');
        }
        truncated = true;
    }
    if (!fits(model)) {
        for (;;) {
            if (fits(model))
                break;
            const rows = model.sessions ?? [];
            const idx = [...rows.keys()].reverse().find(i => rows[i]?.role === 'exec');
            if (idx === undefined)
                break;
            const [row] = rows.splice(idx, 1);
            if (!row)
                break;
            omitted += 1;
            if (omittedIds.length < 20)
                omittedIds.push(row.id);
            truncated = true;
        }
        reasons.push('极端保底：只保留前几个有在途任务的成员；用 member 或 view:full 查明细');
    }
    if (!fits(model)) {
        if (model.budget)
            model.budget.active = [];
        if (model.spent)
            delete model.spent.note;
        truncated = true;
    }
    if (truncated) {
        model.truncated = true;
        model.omitted = { members: omitted, ...(reasons.length ? { reason: reasons.join('；') } : {}) };
        if (omittedIds.length)
            model.omittedMemberIds = omittedIds.slice(0, 20);
        model.notice = `已裁剪：省略成员 ${omitted} 个${reasons.length ? `（${reasons.join('；')}）` : ''}；用 member:'<id>' 或 view:'full' 查明细`;
    }
    return JSON.parse(JSON.stringify(model)) as RosterModel;
}
