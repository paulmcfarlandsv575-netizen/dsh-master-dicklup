import { emptyUsage, money, summarizeUsage, tokens as fmtTokens, type Price, type Usage, type UsageSummary, } from './cost.ts';
import { LAYER_LABEL } from './mentions.ts';
import { bjtIso } from './time.ts';
export interface TurnAttribRow {
    task: string;
    layer: number;
    reason?: string;
}
export interface TurnAttribLike {
    primary?: TurnAttribRow | null;
    also?: Array<TurnAttribRow | string> | null;
    maybe?: Array<TurnAttribRow | string> | null;
}
export type UsageByModel = Map<string, Usage> | Record<string, Usage>;
export interface TaskTurnUsage {
    session: string;
    turn: number;
    atMs?: number | null;
    usage: UsageByModel;
}
export interface StageWindow {
    gate: string;
    fromMs: number;
    toMs: number;
}
export interface TaskUsageInput {
    task: string;
    turns?: TaskTurnUsage[] | null;
    attrib?: Map<string, TurnAttribLike> | Record<string, TurnAttribLike | undefined> | null;
    stages?: StageWindow[];
    priceOf: (modelKey: string) => Price | undefined;
    currency?: string;
    nowMs?: number;
}
export interface TaskUsageObserved extends Usage {
    tokens: number;
    amount: number | null;
    currency: string;
}
export interface TaskUsageByModel {
    model: string;
    calls: number;
    inputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    outputTokens: number;
    tokens: number;
    amount: number | null;
    priced: boolean;
}
export interface TaskUsageTurnRow {
    session: string;
    turn: number;
    at: string | null;
    gate: string | null;
    layer: number;
    why: string;
    usage: {
        calls: number;
        inputTokens: number;
        cacheReadTokens: number;
        cacheWriteTokens: number;
        outputTokens: number;
        tokens: number;
    };
    priceState: 'priced' | 'partial' | 'tokens_only';
}
export interface TaskUsageStageRow {
    gate: string | null;
    turns: number;
    tokens: number;
    amount: number | null;
    state: 'priced' | 'partial' | 'tokens_only' | 'unknown' | 'unavailable';
    known: boolean;
    note?: string;
}
export type TaskUsageState = 'priced' | 'partial' | 'tokens_only' | 'unknown' | 'unavailable';
export interface TaskUsageView {
    task: string;
    generatedAt: string;
    source: 'host_usage_turn';
    attribution: 'available' | 'unavailable';
    precision: 'heuristic_turn_primary_strict';
    state: TaskUsageState;
    observed: TaskUsageObserved;
    unpricedModels: string[];
    reason: string | null;
    byModel: TaskUsageByModel[];
    turns: TaskUsageTurnRow[];
    excluded: {
        ambiguousTurns: number;
        ambiguousTokens: number;
        unattributedSessionTurns: number;
        noAttribTurns: number;
    };
    coverage: {
        attributedTurns: number;
        attributedCalls: number;
        sessionTotalTokens: number;
        attributedTokens: number;
        note: string;
    };
    stages: TaskUsageStageRow[];
    limits: string[];
}
const taskOf = (x: TurnAttribRow | string): string => (typeof x === 'string' ? x : x.task);
const totalTokens = (u: Usage): number => u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens + u.outputTokens;
const round4 = (v: number) => Math.round(v * 1e4) / 1e4;
function entriesOf(usage: UsageByModel): Array<[
    string,
    Usage
]> {
    return usage instanceof Map ? [...usage.entries()] : Object.entries(usage);
}
function lookupAttrib(map: TaskUsageInput['attrib'], key: string): TurnAttribLike | undefined {
    if (!map)
        return undefined;
    if (map instanceof Map)
        return map.get(key);
    return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}
function addInto(m: Map<string, Usage>, model: string, u: Usage): void {
    const cur = m.get(model) ?? emptyUsage();
    cur.calls += u.calls;
    cur.inputTokens += u.inputTokens;
    cur.cacheReadTokens += u.cacheReadTokens;
    cur.cacheWriteTokens += u.cacheWriteTokens;
    cur.outputTokens += u.outputTokens;
    m.set(model, cur);
}
function normalizeTurnUsage(raw: UsageByModel): Map<string, Usage> {
    const m = new Map<string, Usage>();
    for (const [model, u] of entriesOf(raw)) {
        if (!u)
            continue;
        const copy = emptyUsage();
        copy.calls = u.calls || 0;
        copy.inputTokens = u.inputTokens || 0;
        copy.cacheReadTokens = u.cacheReadTokens || 0;
        copy.cacheWriteTokens = u.cacheWriteTokens || 0;
        copy.outputTokens = u.outputTokens || 0;
        if (copy.calls || totalTokens(copy) > 0)
            addInto(m, model || '?', copy);
    }
    return m;
}
const WHY = (row: TurnAttribRow | undefined, layer: number) => row?.reason || LAYER_LABEL[layer] || `归因层 ${layer}`;
const LIMITS = [
    '归因按 turn_attrib 启发式（提及/工具参数），不是财务账单；只含唯一硬归因主任务且无其他硬/文本提及的轮',
    '系统注入/巡检/提醒轮无任务归因，不进任何任务',
    'host usage 为 assistant/message 自带 usage；缺 usage 的调用看不到',
    '实时派生：宿主事件被清理或端口不支持时覆盖会变/变不可用，不冻结',
];
const COVERAGE_NOTE = '只覆盖可唯一归因的轮；不含混合轮/无归因轮/系统提醒轮';
export function computeTaskUsage(input: TaskUsageInput): TaskUsageView {
    const { task } = input;
    const currency = input.currency ?? '¥';
    const generatedAt = bjtIso(input.nowMs ?? Date.now());
    const turnsIn = input.turns ?? null;
    const rawTurns = turnsIn ? turnsIn.filter(t => t && typeof t.session === 'string' && Number.isFinite(Number(t.turn))) : [];
    const normalized = rawTurns.map(t => ({ ...t, turn: Number(t.turn), usageMap: normalizeTurnUsage(t.usage) }));
    const usable = turnsIn !== null && normalized.some(t => {
        const s = summarizeUsage(t.usageMap, () => undefined);
        return s.calls > 0;
    });
    if (!usable) {
        const reason = turnsIn === null
            ? '宿主不提供按轮用量（usageByTurn 不可用），无法按任务归因；不使用会话累计分摊'
            : '宿主按轮用量为空（没有可归因的调用）；不使用会话累计分摊';
        const zero = emptyUsage();
        return {
            task, generatedAt, source: 'host_usage_turn', attribution: 'unavailable', precision: 'heuristic_turn_primary_strict',
            state: 'unavailable',
            observed: { ...zero, tokens: 0, amount: null, currency },
            unpricedModels: [], reason, byModel: [], turns: [],
            excluded: { ambiguousTurns: 0, ambiguousTokens: 0, unattributedSessionTurns: 0, noAttribTurns: 0 },
            coverage: { attributedTurns: 0, attributedCalls: 0, sessionTotalTokens: 0, attributedTokens: 0, note: COVERAGE_NOTE },
            stages: [], limits: [...LIMITS],
        };
    }
    let ambiguousTurns = 0, ambiguousTokens = 0, unattributedSessionTurns = 0, noAttribTurns = 0;
    let sessionTotalTokens = 0;
    const clean: Array<{
        session: string;
        turn: number;
        atMs: number | null;
        usage: Map<string, Usage>;
        layer: number;
        why: string;
    }> = [];
    const ordered = normalized.slice().sort((a, b) => {
        const am = typeof a.atMs === 'number' && Number.isFinite(a.atMs) ? a.atMs : Number.POSITIVE_INFINITY;
        const bm = typeof b.atMs === 'number' && Number.isFinite(b.atMs) ? b.atMs : Number.POSITIVE_INFINITY;
        return am - bm || a.session.localeCompare(b.session) || a.turn - b.turn;
    });
    for (const t of ordered) {
        const tok = totalTokens(t.usageMap instanceof Map ? summarizeUsage(t.usageMap, () => undefined) : emptyUsage());
        sessionTotalTokens += tok;
        const key = `${t.session}\u0000${t.turn}`;
        const entry = lookupAttrib(input.attrib, key);
        if (!entry) {
            noAttribTurns += 1;
            continue;
        }
        const primary = entry.primary ?? undefined;
        const also = entry.also ?? [];
        const maybe = entry.maybe ?? [];
        if (!primary) {
            unattributedSessionTurns += 1;
            continue;
        }
        if (primary.task !== task)
            continue;
        if (also.length > 0 || maybe.length > 0) {
            ambiguousTurns += 1;
            ambiguousTokens += tok;
            continue;
        }
        clean.push({
            session: t.session, turn: t.turn, atMs: typeof t.atMs === 'number' && Number.isFinite(t.atMs) ? t.atMs : null,
            usage: t.usageMap, layer: primary.layer, why: WHY(primary, primary.layer),
        });
    }
    const merged = new Map<string, Usage>();
    for (const t of clean)
        for (const [model, u] of t.usage)
            addInto(merged, model, u);
    const summary = summarizeUsage(merged, input.priceOf);
    const totalTok = totalTokens(summary);
    const calls = summary.calls;
    const unpriced = summary.unpriced ?? [];
    const pricedModels = summary.byModel.filter(r => r.cost !== undefined);
    let state: TaskUsageState;
    if (calls === 0)
        state = 'unknown';
    else if (unpriced.length === 0 && summary.cost !== undefined)
        state = 'priced';
    else if (pricedModels.length > 0)
        state = 'partial';
    else
        state = 'tokens_only';
    const reason = state === 'unknown' ? '没有唯一归因到本任务的轮次用量'
        : state === 'partial' ? `部分模型未配置单价：${unpriced.join('、')}；只计 token，金额不可用`
            : state === 'tokens_only' ? `未配置单价：${unpriced.join('、')}；只计 token`
                : null;
    const amount = state === 'priced' ? round4(summary.cost ?? 0) : null;
    const observed: TaskUsageObserved = {
        calls, inputTokens: summary.inputTokens, cacheReadTokens: summary.cacheReadTokens, cacheWriteTokens: summary.cacheWriteTokens,
        outputTokens: summary.outputTokens, tokens: totalTok, amount, currency,
    };
    const byModel: TaskUsageByModel[] = summary.byModel.map(r => ({
        model: r.model, calls: r.calls, inputTokens: r.inputTokens, cacheReadTokens: r.cacheReadTokens, cacheWriteTokens: r.cacheWriteTokens,
        outputTokens: r.outputTokens, tokens: totalTokens(r), amount: r.cost !== undefined && state === 'priced' ? round4(r.cost) : null,
        priced: r.cost !== undefined,
    }));
    const windows = input.stages ?? [];
    const gateOrder: string[] = [];
    for (const w of windows)
        if (!gateOrder.includes(w.gate))
            gateOrder.push(w.gate);
    const gateOf = (atMs: number | null): string | null => {
        if (atMs === null)
            return null;
        const hit = new Set<string>();
        for (const w of windows)
            if (atMs > w.fromMs && atMs < w.toMs)
                hit.add(w.gate);
        return hit.size === 1 ? [...hit][0]! : null;
    };
    const turns: TaskUsageTurnRow[] = clean.map(t => {
        const turnSummary = summarizeUsage(t.usage, input.priceOf);
        const un = turnSummary.unpriced ?? [];
        const ps: TaskUsageTurnRow['priceState'] = turnSummary.cost === undefined ? 'tokens_only'
            : un.length === 0 ? 'priced' : 'partial';
        return {
            session: t.session, turn: t.turn, at: t.atMs === null ? null : bjtIso(t.atMs), gate: gateOf(t.atMs), layer: t.layer, why: t.why,
            usage: { calls: turnSummary.calls, inputTokens: turnSummary.inputTokens, cacheReadTokens: turnSummary.cacheReadTokens,
                cacheWriteTokens: turnSummary.cacheWriteTokens, outputTokens: turnSummary.outputTokens, tokens: totalTokens(turnSummary) },
            priceState: ps,
        };
    });
    let stages: TaskUsageStageRow[] = [];
    if (windows.length) {
        const group = (gate: string | null): TaskUsageStageRow => {
            const rows = clean.filter(t => gateOf(t.atMs) === gate);
            if (!rows.length) {
                return gate === null
                    ? { gate: null, turns: 0, tokens: 0, amount: null, state: 'unavailable', known: false, note: '轮时间落在阶段边界上/窗口外，未归阶段' }
                    : { gate, turns: 0, tokens: 0, amount: null, state: 'unavailable', known: true, note: '没有唯一归因到该阶段的轮次' };
            }
            const m = new Map<string, Usage>();
            for (const t of rows)
                for (const [model, u] of t.usage)
                    addInto(m, model, u);
            const s = summarizeUsage(m, input.priceOf);
            const st: TaskUsageStageRow['state'] = s.cost !== undefined && !(s.unpriced ?? []).length ? 'priced'
                : s.cost !== undefined ? 'partial' : 'tokens_only';
            return {
                gate, turns: rows.length, tokens: totalTokens(s), amount: st === 'priced' ? round4(s.cost ?? 0) : null,
                state: st, known: gate !== null,
            };
        };
        stages = [...gateOrder.map(g => group(g))];
        const unassigned = clean.filter(t => gateOf(t.atMs) === null).length;
        if (unassigned > 0 || gateOrder.length === 0)
            stages.push(group(null));
    }
    return {
        task, generatedAt, source: 'host_usage_turn', attribution: 'available', precision: 'heuristic_turn_primary_strict',
        state, observed, unpricedModels: unpriced, reason, byModel, turns,
        excluded: { ambiguousTurns, ambiguousTokens, unattributedSessionTurns, noAttribTurns },
        coverage: { attributedTurns: clean.length, attributedCalls: calls, sessionTotalTokens, attributedTokens: totalTok, note: COVERAGE_NOTE },
        stages, limits: [...LIMITS],
    };
}
export type BudgetLevel = 'ok' | 'near' | 'over' | 'indeterminate' | 'unavailable';
export type BudgetDim = 'tokens' | 'amount';
export interface BudgetPolicy {
    rev: number;
    tokens?: number;
    amount?: number;
    currency?: string;
    note?: string;
    setAt?: string;
    by?: string;
}
export interface BudgetFired {
    rev: number;
    levels: {
        tokens?: Array<'near' | 'over'>;
        amount?: Array<'near' | 'over' | 'indeterminate'>;
    };
}
export interface BudgetAlert {
    key: string;
    dimension: BudgetDim;
    level: 'near' | 'over' | 'indeterminate';
    text: string;
}
export interface BudgetDimEval {
    limit: number;
    used: number | null;
    ratio: number | null;
    level: BudgetLevel;
    reason?: string;
}
export interface BudgetEvaluation {
    task: string;
    rev: number;
    overall: BudgetLevel;
    tokens?: BudgetDimEval;
    amount?: BudgetDimEval & {
        currency?: string;
    };
    alerts: BudgetAlert[];
    fired: BudgetFired;
}
export interface EvaluateBudgetsInput {
    task: string;
    usage: TaskUsageView;
    policy: BudgetPolicy;
    fired?: BudgetFired | null;
}
export function mergeFired(prev: BudgetFired | null | undefined, rev: number, alerts: BudgetAlert[]): BudgetFired {
    const levels: BudgetFired['levels'] = {};
    if (prev && prev.rev === rev) {
        if (prev.levels.tokens?.length)
            levels.tokens = [...prev.levels.tokens];
        if (prev.levels.amount?.length)
            levels.amount = [...prev.levels.amount];
    }
    for (const a of alerts) {
        if (a.dimension === 'tokens') {
            const l = (levels.tokens ??= []);
            const v = a.level as 'near' | 'over';
            if (!l.includes(v))
                l.push(v);
        }
        else {
            const l = (levels.amount ??= []);
            const v = a.level as 'near' | 'over' | 'indeterminate';
            if (!l.includes(v))
                l.push(v);
        }
    }
    return { rev, levels };
}
function dimLevel(ratio: number): 'ok' | 'near' | 'over' {
    const EPS = 1e-9;
    return ratio >= 1 - EPS ? 'over' : ratio >= 0.8 - EPS ? 'near' : 'ok';
}
export function evaluateBudgets(input: EvaluateBudgetsInput): BudgetEvaluation {
    const { task, usage, policy } = input;
    const currency = policy.currency ?? usage.observed.currency ?? '¥';
    const firedPrev = input.fired && input.fired.rev === policy.rev ? input.fired : null;
    const priorTokens = firedPrev?.levels.tokens ?? [];
    const priorAmount = firedPrev?.levels.amount ?? [];
    const alerts: BudgetAlert[] = [];
    let tokensEval: BudgetDimEval | undefined;
    let amountEval: BudgetEvaluation['amount'];
    const attributionUnavailable = usage.attribution === 'unavailable';
    if (typeof policy.tokens === 'number' && Number.isFinite(policy.tokens) && policy.tokens > 0) {
        if (attributionUnavailable) {
            tokensEval = { limit: policy.tokens, used: null, ratio: null, level: 'unavailable', reason: usage.reason ?? '按轮用量不可用' };
        }
        else {
            const used = usage.observed.tokens;
            const ratio = used / policy.tokens;
            const level = dimLevel(ratio);
            tokensEval = { limit: policy.tokens, used, ratio, level };
            const alreadyOver = priorTokens.includes('over');
            const pct = Math.round(ratio * 100);
            if (level === 'over' && !alreadyOver) {
                alerts.push({
                    key: `budget:${task}:${policy.rev}:tokens:over`, dimension: 'tokens', level: 'over',
                    text: `【预算提醒·超阈】${task} 归因用量 ${fmtTokens(used)} token / 预算 ${fmtTokens(policy.tokens)} token（${pct}%，heuristic_turn_primary_strict，覆盖 ${usage.coverage.attributedTurns} 轮/${usage.coverage.attributedCalls} 次调用，另有 ${usage.excluded.ambiguousTurns} 个混合轮未计入）；仅提醒，不会停成员。看细账：dlp_tasks{task:'${task}'}。`,
                });
            }
            else if (level === 'near' && !alreadyOver && !priorTokens.includes('near')) {
                alerts.push({
                    key: `budget:${task}:${policy.rev}:tokens:near`, dimension: 'tokens', level: 'near',
                    text: `【预算提醒·接近】${task} 归因用量已用 ${fmtTokens(used)} token / 预算 ${fmtTokens(policy.tokens)} token（${pct}%，覆盖 ${usage.coverage.attributedTurns} 轮/${usage.coverage.attributedCalls} 次调用，另有 ${usage.excluded.ambiguousTurns} 个混合轮未计入）；仅提醒，不会停成员。看细账：dlp_tasks{task:'${task}'}。`,
                });
            }
        }
    }
    if (typeof policy.amount === 'number' && Number.isFinite(policy.amount) && policy.amount > 0) {
        const limit = policy.amount;
        if (attributionUnavailable) {
            amountEval = { limit, used: null, ratio: null, level: 'indeterminate', currency, reason: usage.reason ?? '按轮用量不可用，无法测金额' };
        }
        else if (usage.state === 'priced' && typeof usage.observed.amount === 'number') {
            const used = usage.observed.amount;
            const ratio = used / limit;
            const level = dimLevel(ratio);
            amountEval = { limit, used, ratio, level, currency };
            const pct = Math.round(ratio * 100);
            const alreadyOver = priorAmount.includes('over');
            if (level === 'over' && !alreadyOver) {
                alerts.push({
                    key: `budget:${task}:${policy.rev}:amount:over`, dimension: 'amount', level: 'over',
                    text: `【预算提醒·超阈】${task} 归因用量已达 ${money(used, currency)} / 预算 ${money(limit, currency)}（${pct}%，priced 单价）；范围：仅唯一归因轮（覆盖 ${usage.coverage.attributedTurns} 轮/${usage.coverage.attributedCalls} 次调用，另有 ${usage.excluded.ambiguousTurns} 个混合轮未计入）。仅提醒，不会停成员。看细账：dlp_tasks{task:'${task}'}。`,
                });
            }
            else if (level === 'near' && !alreadyOver && !priorAmount.includes('near')) {
                alerts.push({
                    key: `budget:${task}:${policy.rev}:amount:near`, dimension: 'amount', level: 'near',
                    text: `【预算提醒·接近】${task} 归因用量已用 ${money(used, currency)} / 预算 ${money(limit, currency)}（${pct}%，priced 单价）；范围：仅唯一归因轮（覆盖 ${usage.coverage.attributedTurns} 轮/${usage.coverage.attributedCalls} 次调用）。仅提醒，不会停成员。看细账：dlp_tasks{task:'${task}'}。`,
                });
            }
        }
        else {
            const reason = usage.state === 'partial' || usage.state === 'tokens_only'
                ? `contributing 模型 ${usage.unpricedModels.join('、')} 未配置单价`
                : usage.reason ?? '归因状态未知，无法测金额';
            amountEval = { limit, used: null, ratio: null, level: 'indeterminate', currency, reason };
            const alreadyBlocked = priorAmount.includes('over') || priorAmount.includes('near') || priorAmount.includes('indeterminate');
            if (!alreadyBlocked) {
                alerts.push({
                    key: `budget:${task}:${policy.rev}:amount:indeterminate`, dimension: 'amount', level: 'indeterminate',
                    text: `【预算提醒·金额不可测】${task} 金额预算无法测量：${reason}。只按 token 提醒/请补单价；本提醒只发一次，不会停成员。看细账：dlp_tasks{task:'${task}'}。`,
                });
            }
        }
    }
    const levels: BudgetLevel[] = [tokensEval?.level, amountEval?.level].filter(Boolean) as BudgetLevel[];
    let overall: BudgetLevel = 'ok';
    if (levels.includes('over'))
        overall = 'over';
    else if (levels.includes('near'))
        overall = 'near';
    else if (attributionUnavailable)
        overall = 'unavailable';
    else if (levels.includes('indeterminate'))
        overall = 'indeterminate';
    const fired: BudgetFired = alerts.length
        ? mergeFired(firedPrev, policy.rev, alerts)
        : firedPrev ? { rev: policy.rev, levels: {
                ...(firedPrev.levels.tokens?.length ? { tokens: [...firedPrev.levels.tokens] } : {}),
                ...(firedPrev.levels.amount?.length ? { amount: [...firedPrev.levels.amount] } : {}),
            } } : { rev: policy.rev, levels: {} };
    return {
        task, rev: policy.rev, overall,
        ...(tokensEval ? { tokens: tokensEval } : {}),
        ...(amountEval ? { amount: amountEval } : {}),
        alerts, fired,
    };
}
