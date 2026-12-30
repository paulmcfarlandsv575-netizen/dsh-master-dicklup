export interface Price {
    input: number;
    output: number;
    cacheRead?: number;
    cacheWrite?: number;
}
export interface PricingConfig {
    currency?: string;
    models?: Record<string, Price>;
}
export interface Usage {
    calls: number;
    inputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    outputTokens: number;
}
export const emptyUsage = (): Usage => ({ calls: 0, inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 });
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
export function addUsage(to: Usage, raw: unknown): void {
    const u = (raw ?? {}) as Record<string, unknown>;
    to.calls += 1;
    to.inputTokens += num(u.inputTokens);
    to.cacheReadTokens += num(u.cacheReadTokens);
    to.cacheWriteTokens += num(u.cacheWriteTokens);
    to.outputTokens += num(u.outputTokens);
}
export function validPrice(p: unknown): Price | undefined {
    if (!p || typeof p !== 'object')
        return undefined;
    const o = p as Record<string, unknown>;
    const ok = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
    if (!ok(o.input) || !ok(o.output))
        return undefined;
    if (o.cacheRead !== undefined && !ok(o.cacheRead))
        return undefined;
    if (o.cacheWrite !== undefined && !ok(o.cacheWrite))
        return undefined;
    return { input: o.input as number, output: o.output as number, ...(o.cacheRead !== undefined ? { cacheRead: o.cacheRead as number } : {}), ...(o.cacheWrite !== undefined ? { cacheWrite: o.cacheWrite as number } : {}) };
}
export function costOf(u: Usage, p: Price): number {
    const v = (u.inputTokens * p.input + u.cacheReadTokens * (p.cacheRead ?? p.input) + u.cacheWriteTokens * (p.cacheWrite ?? p.input) + u.outputTokens * p.output) / 1e6;
    return Math.round(v * 1e4) / 1e4;
}
export const TYPICAL_CALL: Usage = { calls: 1, inputTokens: 20000, cacheReadTokens: 130000, cacheWriteTokens: 0, outputTokens: 2000 };
export const perCallEstimate = (p: Price) => costOf(TYPICAL_CALL, p);
export function money(v: number, currency = '¥'): string {
    if (v > 0 && v < 0.01)
        return `<${currency}0.01`;
    return `${currency}${v.toFixed(2)}`;
}
export function tokens(n: number): string {
    return n >= 10000 ? `${(n / 10000).toFixed(n >= 1000000 ? 0 : 1)} 万` : n.toLocaleString('en-US');
}
export interface UsageSummary extends Usage {
    cost?: number;
    unpriced?: string[];
    byModel: Array<Usage & {
        model: string;
        cost?: number;
    }>;
}
export function summarizeUsage(byModel: Map<string, Usage> | Array<[
    string,
    Usage
]>, priceOf: (model: string) => Price | undefined): UsageSummary {
    const total = emptyUsage();
    let cost = 0;
    let priced = false;
    const unpriced: string[] = [];
    const rows: UsageSummary['byModel'] = [];
    for (const [model, u] of byModel) {
        if (!u.calls)
            continue;
        total.calls += u.calls;
        total.inputTokens += u.inputTokens;
        total.cacheReadTokens += u.cacheReadTokens;
        total.cacheWriteTokens += u.cacheWriteTokens;
        total.outputTokens += u.outputTokens;
        const p = model === '?' ? undefined : priceOf(model);
        if (p) {
            const c = costOf(u, p);
            cost += c;
            priced = true;
            rows.push({ model, ...u, cost: c });
        }
        else {
            unpriced.push(model);
            rows.push({ model, ...u });
        }
    }
    return { ...total, ...(priced ? { cost: Math.round(cost * 1e4) / 1e4 } : {}), ...(unpriced.length ? { unpriced } : {}), byModel: rows };
}
export function mergeUsage(list: Array<Map<string, Usage>>): Map<string, Usage> {
    const m = new Map<string, Usage>();
    for (const by of list)
        for (const [k, u] of by) {
            const cur = m.get(k) ?? emptyUsage();
            cur.calls += u.calls;
            cur.inputTokens += u.inputTokens;
            cur.cacheReadTokens += u.cacheReadTokens;
            cur.cacheWriteTokens += u.cacheWriteTokens;
            cur.outputTokens += u.outputTokens;
            m.set(k, cur);
        }
    return m;
}
export function usageText(u: UsageSummary, currency = '¥'): string {
    const parts = [`${u.calls} 次调用`, `输入 ${tokens(u.inputTokens)}`, `缓存读 ${tokens(u.cacheReadTokens)}`];
    if (u.cacheWriteTokens)
        parts.push(`缓存写 ${tokens(u.cacheWriteTokens)}`);
    parts.push(`输出 ${tokens(u.outputTokens)}`);
    const un = u.unpriced ?? [];
    const unCalls = u.byModel.filter(r => r.cost === undefined).reduce((a, r) => a + r.calls, 0);
    if (u.cost !== undefined && !un.length)
        parts.push(`约 ${money(u.cost, currency)}`);
    else if (u.cost !== undefined)
        parts.push(`已配价部分约 ${money(u.cost, currency)}，另有 ${unCalls} 次调用没配单价（${un.join('、')}），只计 token`);
    else
        parts.push(`没配单价，只计 token（${un.join('、')}）`);
    return parts.join(' · ');
}
