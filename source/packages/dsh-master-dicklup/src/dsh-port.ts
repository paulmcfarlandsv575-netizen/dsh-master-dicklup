import fs from 'node:fs';
import type { DeliveryPort, DeliverInput } from './delivery.ts';
import { SOURCE_KIND } from './delivery.ts';
import type { SessionPort, LiveStatus, AllowedRoute, ModelChoice, AllowedModels, CatalogModel, ModelProbe } from './core.ts';
import { routeKey } from './core.ts';
import type { PanelPort, ContentPart, TurnText } from './panel-service.ts';
import type { Role } from './store.ts';
type Ctx = any;
type Agent = any;
export const PRESET_IDS = { master: 'dsh-master-dicklup-master', exec: 'dsh-master-dicklup-exec' } as const;
export interface PortOptions {
    sessionModel?: {
        provider: string;
        model: string;
    } | undefined;
    permissionPreset: string;
    memberModels?: Array<{
        provider: string;
        model: string;
        note?: string;
        price?: Price;
    }> | undefined;
    pricing?: PricingConfig | undefined;
}
export class ModelUnsupportedError extends Error {
}
const pickRoute = (v: any): AllowedRoute | undefined => v && typeof v.provider === 'string' && typeof v.model === 'string' ? { provider: v.provider, model: v.model } : undefined;
const validRoutes = (list: unknown): AllowedRoute[] => (Array.isArray(list) ? list : [])
    .filter((r: any) => typeof r?.provider === 'string' && typeof r?.model === 'string' && r.provider !== '' && r.model !== '');
const SUBAGENT_MODEL_SELECTION_NS = 'subagent-model-selection-settings';
import { pendingFromRecord, type PendingInRecord } from './waiting.ts';
import { addUsage, emptyUsage, validPrice, type Price, type PricingConfig, type Usage } from './cost.ts';
function deepFreeze<T>(o: T): T {
    if (o && typeof o === 'object') {
        Object.freeze(o);
        for (const v of Object.values(o))
            deepFreeze(v);
    }
    return o;
}
async function readEvents(ctx: Ctx, sessionId: string, each: (e: any) => void): Promise<void> {
    await readEventsFrom(ctx, sessionId, 0, each);
}
async function readEventsFrom(ctx: Ctx, sessionId: string, start: number, each: (e: any) => void): Promise<number> {
    await ctx.sessionPersistence.flush();
    const handle = await ctx.sessionPersistence.open(sessionId, 'read');
    let offset = start;
    try {
        for (;;) {
            const { events } = await handle.read(offset, 512);
            if (!events.length)
                break;
            for (const e of events)
                each(e);
            offset += events.length;
        }
    }
    finally {
        if (typeof handle[Symbol.asyncDispose] === 'function')
            await handle[Symbol.asyncDispose]();
        else
            await handle.close?.();
    }
    return offset;
}
export interface UsageByTurnSnapshot {
    byTurn: Map<number, Map<string, Usage>>;
    unknownTurn?: Map<string, Usage>;
    partialRead?: boolean;
}
interface UsageCacheEntry {
    offset: number;
    byModel: Map<string, Usage>;
    byTurn: Map<number, Map<string, Usage>>;
    unknownTurn: Map<string, Usage>;
    currentTurn: number | null;
    lastReadFailed: boolean;
    busy?: Promise<void>;
}
function mergeUsageMaps(target: Map<string, Usage>, delta: Map<string, Usage>): void {
    for (const [model, add] of delta) {
        let u = target.get(model);
        if (!u) {
            u = emptyUsage();
            target.set(model, u);
        }
        u.calls += add.calls;
        u.inputTokens += add.inputTokens;
        u.cacheReadTokens += add.cacheReadTokens;
        u.cacheWriteTokens += add.cacheWriteTokens;
        u.outputTokens += add.outputTokens;
    }
}
export class DshPorts implements DeliveryPort, SessionPort, PanelPort {
    private readonly seen = new WeakMap<object, {
        ids: Set<string>;
        loaded?: Promise<void>;
    }>();
    private readonly usageCache = new Map<string, UsageCacheEntry>();
    constructor(private readonly ctx: Ctx, private readonly opts: PortOptions, private readonly faultFile?: string) {
        ctx.on('session/event', (session: any, event: any) => {
            if (event?.type !== 'user/message' || event.data?.source?.kind !== SOURCE_KIND)
                return;
            this.seen.get(session)?.ids.add(event.data.id);
        });
    }
    private async history(agent: Agent): Promise<Set<string>> {
        let state = this.seen.get(agent.session);
        if (!state) {
            state = { ids: new Set() };
            this.seen.set(agent.session, state);
        }
        const s = state;
        s.loaded ??= readEvents(this.ctx, agent.id, e => {
            if (e.type === 'user/message' && e.data?.source?.kind === SOURCE_KIND)
                s.ids.add(e.data.id);
        }).catch(err => { s.loaded = undefined; throw err; });
        await s.loaded;
        return s.ids;
    }
    private async resolve(id: string): Promise<Agent> {
        const r = await this.ctx.sessionController.resolveAgent(id);
        if ('error' in r)
            throw new Error(`resolveAgent(${id}): ${r.error?.code ?? JSON.stringify(r.error)}`);
        return r.agent;
    }
    async deliver(input: DeliverInput): Promise<'delivered' | 'already'> {
        if (this.faultFile && fs.existsSync(this.faultFile))
            throw new Error(`fault injection: ${this.faultFile} 存在`);
        const agent = await this.resolve(input.to);
        const ids = await this.history(agent);
        if (this.ctx.agents.get(input.to) !== agent)
            throw new Error('投递目标在等待期间被销毁');
        const pending = [...(agent.inbox?.nextTurn ?? []), ...(agent.inbox?.nextStep ?? [])].some((m: any) => m.id === input.messageId);
        if (ids.has(input.messageId) || pending)
            return 'already';
        const source = input.mode === 'inject' ? { kind: SOURCE_KIND, form: 'notice', summary: input.summary.slice(0, 120) } : { kind: SOURCE_KIND, form: 'relay' };
        const message = deepFreeze(structuredClone({ id: input.messageId, role: 'user', content: [{ type: 'text', text: input.text }], source }));
        if (input.mode === 'inject') {
            agent.inject(message);
            ids.add(input.messageId);
        }
        else if (input.mode === 'steer')
            agent.steer(message);
        else
            agent.followup(message);
        await this.ctx.sessionPersistence.flush();
        return 'delivered';
    }
    async ensureSession(input: {
        id: string;
        cwd: string;
        title: string;
        role: Role;
        preset?: string | undefined;
        model?: AllowedRoute | undefined;
    }): Promise<void> {
        let r = await this.ctx.sessionController.resolveAgent(input.id);
        if ('error' in r) {
            if (r.error?.code !== 'session/not-found')
                throw new Error(`resolveAgent(${input.id}): ${r.error?.code}`);
            const ws = await this.ctx.workspaceRegistry.create(input.cwd);
            await this.ctx.sessionController.create({ sessionId: input.id, workspaceId: ws.id, agentPreset: input.role === 'exec' ? PRESET_IDS.exec : PRESET_IDS.master });
            r = await this.ctx.sessionController.resolveAgent(input.id);
            if ('error' in r)
                throw new Error(`创建后仍找不到会话 ${input.id}: ${r.error?.code}`);
            await this.ctx.sessionController.rename({ sessionId: input.id, title: input.title });
            this.ctx.permissionPresets?.set(r.agent.session, input.preset ?? this.opts.permissionPreset);
            if (this.opts.sessionModel && !input.model) {
                if (typeof r.agent.model?.select === 'function') {
                    r.agent.model.select({ ...this.opts.sessionModel });
                    await this.ctx.sessionPersistence?.flush?.();
                }
                else
                    await this.ctx.sessionController.selectModel({ sessionId: input.id, ...this.opts.sessionModel });
            }
        }
        else
            this.ctx.permissionPresets?.set(r.agent.session, input.preset ?? this.opts.permissionPreset);
        if (input.model)
            await this.selectOn(r.agent, input.model);
    }
    private async selectOn(agent: Agent, route: AllowedRoute): Promise<void> {
        if (typeof agent?.model?.select !== 'function')
            throw new ModelUnsupportedError('这个 DSH 版本不支持只给一个会话选模型（没有 agent.model，DSH 0.2.1）。请升级到 DSH 0.2.2 或更新的版本');
        agent.model.select({ provider: route.provider, model: route.model });
        await this.ctx.sessionPersistence?.flush?.();
    }
    async modelSupported(probeSessionId: string): Promise<boolean> {
        try {
            const r = await this.ctx.sessionController.resolveAgent(probeSessionId);
            return !('error' in r) && typeof r.agent?.model?.select === 'function';
        }
        catch {
            return false;
        }
    }
    async catalogModels(): Promise<CatalogModel[]> {
        const controller = this.ctx.get?.('modelController') ?? this.ctx.modelController;
        let catalog: any;
        if (typeof controller?.catalog === 'function')
            catalog = await controller.catalog();
        else if (typeof this.ctx.sessionController?.modelCatalog === 'function')
            catalog = await this.ctx.sessionController.modelCatalog();
        else
            throw new Error('当前 DSH 版本未提供 modelController.catalog() 模型目录接口');
        if (!catalog || !Array.isArray(catalog.groups))
            throw new Error('DSH 模型目录返回格式异常：缺少 groups 数组');
        const routable = new Set<string>(Array.isArray(catalog.routableProviders) ? catalog.routableProviders : catalog.groups.map((g: any) => g.id));
        const out: CatalogModel[] = [];
        for (const g of catalog.groups) {
            if (!routable.has(g.id))
                continue;
            for (const m of g.models ?? []) {
                if (typeof m?.id !== 'string')
                    continue;
                out.push({ provider: String(g.id), model: m.id, ...(typeof m.name === 'string' && m.name ? { name: m.name } : {}), ...(typeof g.name === 'string' && g.name ? { providerName: g.name } : {}) });
            }
        }
        return out;
    }
    async selectModel(id: string, route: AllowedRoute): Promise<{
        from?: AllowedRoute;
    }> {
        const agent = await this.resolve(id);
        const from = this.modelOfAgent(agent);
        await this.selectOn(agent, route);
        return from ? { from } : {};
    }
    async probeModel(route: AllowedRoute, timeoutMs = 20000): Promise<ModelProbe> {
        const llm = this.ctx.get?.('llm') ?? this.ctx.llm;
        if (!llm || typeof llm.stream !== 'function')
            return { ok: true, skipped: true };
        const started = Date.now();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        const failed = (f: any, fallback: string): ModelProbe => ({
            ok: false,
            latencyMs: Date.now() - started,
            failure: {
                message: String(f?.message ?? fallback).slice(0, 200),
                ...(typeof f?.code === 'string' && f.code ? { code: f.code } : {}),
                ...(typeof f?.status === 'number' ? { status: f.status } : {}),
            },
        });
        try {
            const stream = llm.stream({
                provider: route.provider,
                model: route.model,
                maxTokens: 8,
                signal: controller.signal,
                messages: [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }],
            });
            for await (const chunk of stream) {
                if (chunk?.type !== 'finish')
                    continue;
                if (chunk.reason?.kind === 'error')
                    return failed(chunk.reason.failure, '适配器失败');
                if (chunk.reason?.kind === 'aborted')
                    return failed(chunk.reason.failure, '探活超时或被取消');
                return { ok: true, latencyMs: Date.now() - started };
            }
            return { ok: true, latencyMs: Date.now() - started };
        }
        catch (e: any) {
            return failed(e?.failure ?? e, '探活请求失败');
        }
        finally {
            clearTimeout(timer);
        }
    }
    currentModel(id: string): AllowedRoute | undefined {
        return this.modelOfAgent(this.ctx.agents.get(id));
    }
    private modelOfAgent(agent: Agent): AllowedRoute | undefined {
        try {
            return pickRoute(agent?.model?.current?.());
        }
        catch {
            return undefined;
        }
    }
    async allowedModels(): Promise<AllowedModels> {
        const cfg = validRoutes(this.opts.memberModels);
        const source: AllowedModels['source'] = cfg.length ? 'config' : 'host';
        const routes: Array<AllowedRoute & {
            note?: string;
        }> = cfg.length ? (cfg as Array<AllowedRoute & {
            note?: string;
        }>) : this.hostRoutes();
        if (!routes.length)
            return { source: 'none', models: [] };
        let catalog: CatalogModel[] | undefined;
        try {
            catalog = await this.catalogModels();
        }
        catch {
            catalog = undefined;
        }
        const models: ModelChoice[] = routes.map(r => {
            const hit = catalog?.find(c => c.provider === r.provider && c.model === r.model);
            return { provider: r.provider, model: r.model, ...(hit?.name ? { name: hit.name } : {}),
                ...(typeof r.note === 'string' && r.note ? { note: r.note } : {}), ...(catalog ? { available: Boolean(hit) } : {}) };
        });
        return { source, models };
    }
    private hostRoutes(): AllowedRoute[] {
        const fromValue = (v: any): AllowedRoute[] => v?.enabled ? validRoutes(v.allowedModels).map(r => ({ provider: r.provider, model: r.model })) : [];
        try {
            const svc = this.ctx.get?.('subagentModelSelection');
            if (svc && typeof svc.current === 'function')
                return fromValue(svc.current());
        }
        catch { }
        try {
            const rows = this.ctx.get?.('settings')?.describe?.() ?? [];
            return fromValue(rows.find((r: any) => r?.ns === SUBAGENT_MODEL_SELECTION_NS)?.value);
        }
        catch {
            return [];
        }
    }
    status(id: string): LiveStatus {
        const a = this.ctx.agents.get(id);
        if (!a)
            return 'cold';
        return a.status === 'running' ? 'running' : 'idle';
    }
    async promptUser(sessionId: string, requestId: string, content: ContentPart[]): Promise<void> {
        await this.ctx.sessionController.prompt({ requestId, sessionId, mode: 'queue', content }, AbortSignal.timeout(30000));
    }
    async pendingWaits(sessionId: string): Promise<PendingInRecord[]> {
        const evs: Array<{
            type: string;
            time?: unknown;
            data?: any;
        }> = [];
        await readEvents(this.ctx, sessionId, e => { if (/^(approval\/|tool\/(call|result)$|turn\/end$)/.test(String(e?.type)))
            evs.push({ type: e.type, time: e.time, data: e.data }); });
        return pendingFromRecord(evs);
    }
    async turnText(sessionId: string, turn: number): Promise<TurnText | undefined> {
        let cur: TurnText | undefined;
        let done = false;
        const textOf = (c: any[]) => (c ?? []).map((x: any) => x?.text ?? '').join('').trim();
        await readEvents(this.ctx, sessionId, e => {
            if (done)
                return;
            if (e.type === 'turn/start') {
                if (cur) {
                    done = true;
                    return;
                }
                if (Number(e.data?.turn) === turn)
                    cur = { turn, seqStart: Number(e.seq), seqEnd: null, ended: false, parts: [] };
                return;
            }
            if (!cur)
                return;
            if (e.type === 'turn/end') {
                cur.seqEnd = Number(e.seq);
                cur.ended = true;
                done = true;
                return;
            }
            if (e.type === 'user/message') {
                const k = e.data?.source?.kind;
                const t = textOf(e.data?.content);
                if (t && k === 'user')
                    cur.parts.push({ role: 'user', text: t, seq: Number(e.seq) });
                else if (t && k === 'dsh-master-dicklup' && e.data?.source?.form === 'relay')
                    cur.parts.push({ role: 'relay', text: t, seq: Number(e.seq) });
            }
            else if (e.type === 'assistant/message') {
                const t = textOf(e.data?.message?.content);
                if (t)
                    cur.parts.push({ role: 'assistant', text: t, seq: Number(e.seq) });
            }
        });
        return cur;
    }
    private async advanceUsage(id: string): Promise<UsageCacheEntry> {
        let c = this.usageCache.get(id);
        if (!c) {
            c = { offset: 0, byModel: new Map(), byTurn: new Map(), unknownTurn: new Map(), currentTurn: null, lastReadFailed: false };
            this.usageCache.set(id, c);
        }
        const cur = c;
        if (cur.busy) {
            await cur.busy;
            return cur;
        }
        cur.busy = (async () => {
            let currentTurn = cur.currentTurn;
            const deltaByModel = new Map<string, Usage>();
            const deltaByTurn = new Map<number, Map<string, Usage>>();
            const deltaUnknown = new Map<string, Usage>();
            const bump = (m: Map<string, Usage>, key: string, raw: unknown) => {
                let u = m.get(key);
                if (!u) {
                    u = emptyUsage();
                    m.set(key, u);
                }
                addUsage(u, raw);
            };
            try {
                const offset = await readEventsFrom(this.ctx, id, cur.offset, e => {
                    if (e?.type === 'turn/start') {
                        const raw = e.data?.turn;
                        const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
                        currentTurn = Number.isFinite(n) ? n : null;
                        return;
                    }
                    if (e?.type === 'turn/end') {
                        currentTurn = null;
                        return;
                    }
                    if (e?.type !== 'assistant/message' || !e.data?.usage)
                        return;
                    const src = pickRoute(e.data?.message?.source);
                    const key = src ? routeKey(src) : '?';
                    bump(deltaByModel, key, e.data.usage);
                    if (currentTurn === null)
                        bump(deltaUnknown, key, e.data.usage);
                    else {
                        let turnMap = deltaByTurn.get(currentTurn);
                        if (!turnMap) {
                            turnMap = new Map();
                            deltaByTurn.set(currentTurn, turnMap);
                        }
                        bump(turnMap, key, e.data.usage);
                    }
                });
                mergeUsageMaps(cur.byModel, deltaByModel);
                for (const [turn, models] of deltaByTurn) {
                    let existing = cur.byTurn.get(turn);
                    if (!existing) {
                        existing = new Map();
                        cur.byTurn.set(turn, existing);
                    }
                    mergeUsageMaps(existing, models);
                }
                mergeUsageMaps(cur.unknownTurn, deltaUnknown);
                cur.offset = offset;
                cur.currentTurn = currentTurn;
                cur.lastReadFailed = false;
            }
            catch {
                cur.lastReadFailed = true;
            }
        })();
        try {
            await cur.busy;
        }
        finally {
            cur.busy = undefined;
        }
        return cur;
    }
    async usage(id: string): Promise<Map<string, Usage>> {
        return (await this.advanceUsage(id)).byModel;
    }
    async usageByTurn(id: string): Promise<UsageByTurnSnapshot> {
        const cur = await this.advanceUsage(id);
        return { byTurn: cur.byTurn, unknownTurn: cur.unknownTurn, ...(cur.lastReadFailed ? { partialRead: true } : {}) };
    }
    priceOf(r: AllowedRoute): Price | undefined {
        const m = (this.opts.memberModels ?? []).find(x => x?.provider === r.provider && x?.model === r.model);
        return validPrice(m?.price) ?? validPrice(this.opts.pricing?.models?.[routeKey(r)]);
    }
    currency(): string {
        const c = this.opts.pricing?.currency;
        return typeof c === 'string' && c.trim() ? c.trim() : '¥';
    }
    async lastAssistantText(id: string): Promise<string | undefined> {
        let last: string | undefined;
        try {
            await readEvents(this.ctx, id, e => {
                if (e.type !== 'assistant/message')
                    return;
                const t = (e.data?.message?.content ?? []).map((c: any) => c?.text ?? '').join('').trim();
                if (t)
                    last = t;
            });
        }
        catch { }
        return last;
    }
}
