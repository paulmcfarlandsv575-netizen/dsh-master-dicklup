import path from 'node:path';
import type { Store, TaskRow } from './store.ts';
import { Core, ToolInputError, TERMINAL_TASK_STATES, routeKey, type CatalogModel } from './core.ts';
import { filterTasks, viewState, type PanelAction, type PanelView, type ViewMarks } from './panel-api.ts';
import type { Attribution } from './attrib.ts';
import { findPaths } from './paths.ts';
import { bjtIso, bjtStamp, type Clock } from './time.ts';
import type { Doing } from './status-bar.ts';
import { summarizeUsage, mergeUsage, type Usage, type UsageSummary } from './cost.ts';
import type { LivenessJudgement } from './liveness.ts';
export interface ContentPart {
    type: 'text';
    text: string;
}
export interface TurnText {
    turn: number;
    seqStart: number;
    seqEnd: number | null;
    ended: boolean;
    parts: Array<{
        role: 'user' | 'assistant' | 'relay';
        text: string;
        seq: number;
    }>;
}
export interface PanelPort {
    promptUser(sessionId: string, requestId: string, content: ContentPart[]): Promise<void>;
    turnText(sessionId: string, turn: number): Promise<TurnText | undefined>;
}
export class PanelError extends Error {
    constructor(readonly code: string, message: string) { super(message); }
}
export function gateKey(g: unknown): string | undefined {
    if (typeof g !== 'string' || !g.trim())
        return undefined;
    return g.trim().match(/^G\d+[a-z]?/i)?.[0].toUpperCase().replace(/^G(\d+)([A-Z]?)$/, (_m, n, x) => `G${n}${x.toLowerCase()}`) ?? g.trim();
}
const HIDDEN_EVENTS = new Set(['message/queued', 'message/delivered', 'message/retry', 'view/changed']);
export const ASK_OVERDUE_MS = 2 * 3600000;
export class PanelService {
    constructor(private readonly store: Store, private readonly core: Core, private readonly attrib: Attribution, private readonly port: PanelPort, private readonly clock: Clock, private readonly liveness?: (sessionId: string) => LivenessJudgement) { }
    state(q: {
        view?: string;
        from?: string;
        to?: string;
    }) {
        const view: PanelView = q.view === 'archived' ? 'archived' : q.view === 'all' ? 'all' : q.view === 'hidden' ? 'hidden' : 'active';
        const date = (v?: string) => v && /^\d{4}-\d\d-\d\d$/.test(v) ? v : undefined;
        const now = this.clock();
        const buckets = this.store.askBuckets();
        const asks = buckets.active;
        const focus = this.store.focusMap();
        const marks = this.viewMarks(asks);
        const all = this.store.listTasks();
        const tasks = filterTasks(all, view, now, { from: date(q.from), to: date(q.to) }, new Set(asks.map(a => a.task)), new Set(focus.keys()), marks);
        const openAsk = new Set(asks.map(a => a.task));
        const focusSet = new Set(focus.keys());
        return {
            now: bjtStamp(now), view,
            tasks: tasks.map(t => ({ ...this.taskCard(t, asks), hidden: viewState(t, now, openAsk, focusSet, marks).hidden, archivedManual: marks.archived.has(t.id) })),
            hiddenCount: all.filter(t => viewState(t, now, openAsk, focusSet, marks).hidden).length,
            asks: asks.map(a => ({ id: a.id, code: a.code, task: a.task, question: a.question, options: JSON.parse(a.options), at: bjtStamp(Date.parse(a.created_at)) })),
            heldAsks: buckets.held.map(a => ({ id: a.id, code: a.code, task: a.task, question: a.question, options: JSON.parse(a.options), at: bjtStamp(Date.parse(a.created_at)), reason: a.reason, taskState: a.taskState })),
            answeredPending: buckets.answered.map(a => ({ id: a.id, code: a.code, task: a.task, question: a.question, answer: a.answer, at: bjtStamp(Date.parse(a.created_at)), answeredAt: a.answered_at ? bjtStamp(Date.parse(a.answered_at)) : null })),
            digest: this.digestList(),
            docsRoot: this.core.mem ? this.core.mem.docs.abs('') : null,
            toUser: this.store.toUserMessages(20).map(m => ({ key: m.key, task: m.task, at: bjtStamp(m.at_ms), text: m.text.slice(0, 120) })),
        };
    }
    statusBar(x: {
        doing?: Doing | undefined;
        waitingCount: number;
        nextSchedule?: string | null | undefined;
    }) {
        const tasks = this.store.listTasks();
        const open = tasks.filter(t => !TERMINAL_TASK_STATES.has(t.state));
        const buckets = this.store.askBuckets();
        const asks = buckets.active;
        const now = this.clock();
        const askTaskIds = new Set(asks.map(a => a.task));
        const openNoAsk = open.filter(t => !askTaskIds.has(t.id));
        const digestCount = this.digestList().length;
        const at = (iso: string | null | undefined) => { const ms = iso ? Date.parse(iso) : NaN; return Number.isFinite(ms) ? bjtStamp(ms) : null; };
        return {
            master: { id: this.core.masterId, live: this.core.port.status(this.core.masterId), doing: x.doing?.label ?? null, doingAt: x.doing ? bjtStamp(x.doing.atMs) : null },
            nextSchedule: at(x.nextSchedule),
            nextReminder: (() => { const r = this.store.reminders('pending')[0]; return r ? { at: bjtStamp(r.at_ms), text: r.text } : null; })(),
            counts: { asks: asks.length, waiting: x.waitingCount,
                blocked: open.filter(t => t.state === '受阻').length,
                awaitReview: openNoAsk.filter(t => t.state === '待验收').length,
                masterHandling: openNoAsk.filter(t => t.state === '受阻' || t.state === '失败').length,
                heldAsks: buckets.held.length, answered: buckets.answered.length, quiet: digestCount,
                asksOverdue: asks.filter(q => now - Date.parse(q.created_at) > ASK_OVERDUE_MS).length,
                asksOldestMin: asks.length ? Math.round((now - Math.min(...asks.map(q => Date.parse(q.created_at)))) / 60000) : null },
            members: this.store.listSessions().filter(s => s.role === 'exec' && s.status === 'active').map(s => ({
                id: s.id, title: s.title, live: this.core.port.status(s.id),
                tasks: open.filter(t => t.owner === s.id).map(t => ({ id: t.id, state: t.state, gate: t.gate })),
                liveness: (() => { try {
                    return this.liveness ? this.liveness(s.id) : null;
                }
                catch {
                    return null;
                } })(),
            })),
        };
    }
    private digestList(): Array<{
        at: string;
        kind: string;
        key: string;
        text: string;
    }> {
        const open = new Map<string, {
            atMs: number;
            kind: string;
            key: string;
            text: string;
        }>();
        const rows = this.store.db.prepare(`SELECT data FROM events WHERE type IN ('digest/add','digest/clear') ORDER BY seq`).all() as Array<{
            data: string;
        }>;
        for (const r of rows) {
            try {
                const d = JSON.parse(r.data) as {
                    key?: string;
                    kind?: string;
                    text?: string;
                    atMs?: number;
                };
                if (!d.key)
                    continue;
                if (d.text !== undefined)
                    open.set(d.key, { atMs: Number(d.atMs ?? 0), kind: String(d.kind ?? 'info'), key: d.key, text: String(d.text) });
                else
                    open.delete(d.key);
            }
            catch { }
        }
        return [...open.values()].sort((a, b) => a.atMs - b.atMs).slice(-30).map(x => ({ at: bjtStamp(x.atMs), kind: x.kind, key: x.key, text: x.text }));
    }
    private viewMarks(asks: ReturnType<Store['openAsks']>): ViewMarks {
        const hidden = new Set<string>();
        for (const [task, at] of this.store.markMap('hide:')) {
            const since = Date.parse(at);
            const ev = this.store.events({ task }).filter(e => e.type === 'task/report' || e.type === 'task/late-report' || e.type === 'ask/open').at(-1);
            const newer = (ev && Date.parse(ev.at) > since) || asks.some(a => a.task === task && Date.parse(a.created_at) > since);
            if (!newer)
                hidden.add(task);
        }
        return { hidden, archived: new Set(this.store.markMap('archive:').keys()), restored: new Set(this.store.markMap('restore:').keys()) };
    }
    talkTo(task: string): string {
        const t = this.store.getTask(task);
        const owner = t?.owner;
        if (!this.core.directEnabled || !owner || owner === this.core.masterId || this.core.roleOf(owner) !== 'exec' || TERMINAL_TASK_STATES.has(t!.state))
            return this.core.masterId;
        return owner;
    }
    private taskCard(t: TaskRow, asks: ReturnType<Store['openAsks']>) {
        const last = this.store.events({ task: t.id, limit: 1 })[0];
        const focusAt = this.store.getMeta(`focus:${t.id}`);
        return { id: t.id, kind: t.kind, title: t.title, owner: t.owner, talkTo: this.talkTo(t.id), focus: !!focusAt, focusAt: focusAt ? bjtStamp(Date.parse(focusAt)) : null, state: t.state, gate: t.gate, closed: TERMINAL_TASK_STATES.has(t.state),
            created: bjtStamp(Date.parse(t.created_at)), updated: bjtStamp(Date.parse(t.updated_at)), openAsks: asks.filter(a => a.task === t.id).length,
            last: last ? { type: last.type, at: bjtStamp(Date.parse(last.at)) } : null,
            alias: this.core.aliasOf(t.id),
            lastLine: (() => { const r = this.store.events({ task: t.id, type: 'task/report' }).at(-1); try {
                return r ? String(JSON.parse(r.data).line ?? '') : null;
            }
            catch {
                return null;
            } })() };
    }
    thread(task: string | null) {
        if (task !== null && !this.store.getTask(task))
            throw new PanelError('not_found', `没有任务 ${task}`);
        const items: Array<{
            kind: string;
            at: string;
            atMs: number;
            [k: string]: unknown;
        }> = [];
        const evs = task !== null ? this.store.events({ task }) : [];
        const msgNo = new Map<string, number>();
        const askNo = new Map<number, number>();
        for (const e of evs) {
            if (e.type === 'message/queued') {
                const k = JSON.parse(e.data).key;
                if (typeof k === 'string' && !msgNo.has(k))
                    msgNo.set(k, e.seq);
            }
            if (e.type === 'ask/open') {
                const id = Number(JSON.parse(e.data).id);
                if (id && !askNo.has(id))
                    askNo.set(id, e.seq);
            }
        }
        for (const m of this.store.messagesFor(task))
            items.push({ kind: 'message', no: msgNo.get(m.key) ?? null, at: bjtStamp(m.at_ms), atMs: m.at_ms, from: m.from_id, to: m.to_id, mode: m.mode, text: m.text });
        if (task !== null) {
            for (const e of evs)
                if (!HIDDEN_EVENTS.has(e.type) && e.type !== 'ask/open') {
                    const t = Date.parse(e.at);
                    items.push({ kind: 'event', no: e.seq, at: bjtStamp(t), atMs: t, type: e.type, session: e.session, data: JSON.parse(e.data) });
                }
            for (const a of this.store.asksFor(task)) {
                const t = Date.parse(a.created_at);
                items.push({ kind: 'ask', no: askNo.get(a.id) ?? null, at: bjtStamp(t), atMs: t, id: a.id, code: a.code, question: a.question, options: JSON.parse(a.options), state: a.state, answer: a.answer });
            }
            for (const x of this.attrib.turnsForTask(task))
                items.push({ kind: 'turn', at: x.at, atMs: x.atMs, session: x.session, turn: x.turn, role: x.role, layer: x.layer, why: x.why, excerpt: x.excerpt });
        }
        items.sort((x, y) => x.atMs - y.atMs);
        const t = task ? this.store.getTask(task) : undefined;
        if (!t)
            return { task: null, items };
        const sp = this.core.spec(t.id);
        const cl = this.core.claimOf(t.id);
        const root = this.core.opts.projectRoot;
        const claims = cl && root ? { paths: cl.paths.map(p => path.relative(root, p) || p), active: this.core.activeClaims().some(c => c.task === t.id), reason: cl.reason ?? null } : null;
        let assurance: {
            finalAssurance?: unknown;
            rejections?: unknown[];
        } = {};
        try {
            assurance = this.core.ledger.taskAssurance(t.id);
        }
        catch {
            assurance = {};
        }
        return { task: { ...this.taskCard(t, this.store.openAsks()), claims, gates: this.gatesOf(t.id, t.gate), ...assurance,
                reminders: this.store.reminders('pending').filter(r => r.task === t.id).map(r => ({ id: r.id, at: bjtStamp(r.at_ms), text: r.text })), specPath: sp && this.core.mem ? this.core.mem.docs.abs(sp.file) : null, output: sp?.output ?? null, products: this.productsOf(t.id, sp?.output) }, items };
    }
    private productsOf(task: string, output?: string): string[] {
        const seen = new Set<string>();
        for (const e of [...this.store.events({ task })].reverse()) {
            if (e.type !== 'task/report' && e.type !== 'task/late-report')
                continue;
            const d = JSON.parse(e.data);
            for (const p of findPaths(`${d.line ?? ''}\n${d.body ?? ''}`, 20))
                seen.add(p);
        }
        const list = [...seen].slice(0, 12);
        if (output && !list.includes(output))
            list.push(output);
        return list;
    }
    private readonly turnCache = new Map<string, TurnText>();
    async turnFull(session: string, turn: number) {
        if (!this.store.getSession(session))
            throw new PanelError('not_found', `会话 ${session} 不在花名册里`);
        if (!Number.isInteger(turn) || turn < 1)
            throw new PanelError('bad_turn', 'turn 必须是正整数');
        const key = `${session}\u0000${turn}`;
        const hit = this.turnCache.get(key);
        if (hit)
            return hit;
        const t = await this.port.turnText(session, turn);
        if (!t)
            throw new PanelError('not_found', `${session} 的会话记录里没有第 ${turn} 轮`);
        if (t.ended) {
            this.turnCache.set(key, t);
            if (this.turnCache.size > 200)
                this.turnCache.delete(this.turnCache.keys().next().value!);
        }
        return t;
    }
    private gatesOf(task: string, current: string | null): Array<{
        gate: string;
        state: 'passed' | 'rejected' | 'current' | 'seen';
    }> {
        const defs = this.store.gatesFor(task);
        if (defs.length) {
            const st = new Map<string, 'passed' | 'rejected' | 'seen'>();
            for (const e of this.store.events({ task })) {
                const d = JSON.parse(e.data);
                const g = typeof d.gate === 'string' ? d.gate : undefined;
                if (!g || !defs.some(x => x.gate === g))
                    continue;
                if (e.type === 'task/dispatched' || e.type === 'task/report') {
                    if (!st.has(g))
                        st.set(g, 'seen');
                }
                if (e.type === 'task/reviewed')
                    st.set(g, d.verdict === '通过' ? 'passed' : 'rejected');
            }
            return defs.map(x => ({ gate: x.gate, state: x.gate === current && st.get(x.gate) !== 'passed' && st.get(x.gate) !== 'rejected' ? 'current' : (st.get(x.gate) ?? 'seen') }));
        }
        const order: string[] = [];
        const st = new Map<string, 'passed' | 'rejected' | 'seen'>();
        const seen = (g: unknown) => { const k = gateKey(g); if (k && !order.includes(k)) {
            order.push(k);
            st.set(k, 'seen');
        } return k; };
        for (const e of this.store.events({ task })) {
            const d = JSON.parse(e.data);
            if (e.type === 'task/dispatched' || e.type === 'task/report')
                seen(d.gate);
            if (e.type === 'task/reviewed') {
                const k = seen(d.gate);
                if (k)
                    st.set(k, d.verdict === '通过' ? 'passed' : 'rejected');
            }
        }
        const cur = seen(current);
        return order.map(g => ({ gate: g, state: g === cur && st.get(g) !== 'passed' && st.get(g) !== 'rejected' ? 'current' : st.get(g)! }));
    }
    gateIndex(): Record<string, {
        title: string;
        spec: string | null;
        gates: Record<string, {
            title: string;
            produces: string;
            status: string;
            outputs: string[];
        }>;
    }> {
        const out: ReturnType<PanelService['gateIndex']> = {};
        const label: Record<string, string> = { passed: '已验收', rejected: '打回', current: '进行中', seen: '未验收' };
        for (const t of this.store.listTasks()) {
            const defs = this.store.gatesFor(t.id);
            if (!defs.length)
                continue;
            const states = new Map(this.gatesOf(t.id, t.gate).map(g => [g.gate, g.state]));
            const reportPaths = new Map<string, string[]>();
            for (const e of this.store.events({ task: t.id, type: 'task/report' })) {
                const d = JSON.parse(e.data);
                if (typeof d.gate !== 'string')
                    continue;
                reportPaths.set(d.gate, [...(reportPaths.get(d.gate) ?? []), ...findPaths(`${d.line ?? ''}\n${d.body ?? ''}`, 20)]);
            }
            const sp = this.core.spec(t.id);
            out[t.id] = { title: t.title, spec: sp && this.core.mem ? this.core.mem.docs.abs(sp.file) : null, gates: Object.fromEntries(defs.map(g => [g.gate, { title: g.title, produces: g.produces, status: label[states.get(g.gate) ?? 'seen']!,
                        outputs: [...new Set([...findPaths(g.produces, 6), ...(reportPaths.get(g.gate) ?? [])])].slice(0, 6) }])) };
        }
        return out;
    }
    askIndex(): Record<string, {
        task: string;
        question: string;
        state: string;
        answer: string | null;
        at: string;
    }> {
        const rows = this.store.db.prepare('SELECT * FROM asks WHERE code IS NOT NULL ORDER BY id').all() as any[];
        return Object.fromEntries(rows.map(a => [a.code, { task: a.task, question: a.question, state: a.state, answer: a.answer, at: bjtStamp(Date.parse(a.created_at)) }]));
    }
    unenrolled(): Array<{
        session: string;
        at: string;
        preset: string | null;
    }> {
        const seen = new Map<string, {
            session: string;
            at: string;
            preset: string | null;
        }>();
        for (const e of this.store.events({ type: 'session/unenrolled' }))
            if (e.session && !this.store.getSession(e.session))
                seen.set(e.session, { session: e.session, at: bjtStamp(Date.parse(e.at)), preset: JSON.parse(e.data).preset ?? null });
        return [...seen.values()];
    }
    sessionsView() {
        const tasks = this.store.listTasks();
        return this.store.listSessions().map(s => {
            const report = this.store.events({ session: s.id, type: 'task/report', limit: 1 })[0];
            const rd = report ? JSON.parse(report.data) : null;
            const closedEv = s.status === 'closed' ? this.store.events({ session: s.id, type: 'session/closed', limit: 1 })[0] : undefined;
            const by = closedEv ? JSON.parse(closedEv.data).by : undefined;
            return { id: s.id, role: s.role, title: s.title, purpose: this.store.getMeta(`purpose:${s.id}`) ?? null, cwd: s.cwd, status: s.status, live: this.core.port.status(s.id), ...this.core.modelView(s.id),
                closedBy: closedEv ? (by === 'user' ? '你关的' : by === this.core.masterId ? '总管关的' : `${by ?? '?'} 关的`) : null, closedAt: closedEv ? bjtStamp(Date.parse(closedEv.at)) : null,
                open: tasks.filter(t => t.owner === s.id && !TERMINAL_TASK_STATES.has(t.state)).map(t => ({ id: t.id, state: t.state, title: t.title })),
                lastReport: report ? { at: bjtStamp(Date.parse(report.at)), line: rd.line, state: rd.state ?? null, task: report.task } : null };
        });
    }
    async modelsView() {
        const supported = await this.core.port.modelSupported(this.core.masterId);
        const allowed = await this.core.port.allowedModels();
        const keys = new Set(allowed.models.map(routeKey));
        let catalog: CatalogModel[] = [];
        let error: string | undefined;
        try {
            catalog = await this.core.port.catalogModels();
        }
        catch (e) {
            error = String((e as Error)?.message ?? e);
        }
        const models = catalog.map(c => ({ key: routeKey(c), label: `${c.name ?? c.model}${c.providerName ? ` · ${c.providerName}` : ` · ${c.provider}`}`, allowed: keys.has(routeKey(c)) }))
            .sort((a, b) => Number(b.allowed) - Number(a.allowed));
        return { supported, source: allowed.source, models, allowed: allowed.models, ...(error ? { error } : {}) };
    }
    async usageView() {
        const currency = this.core.port.currency?.() ?? '¥';
        const sessions: Record<string, UsageSummary> = {};
        const all: Array<Map<string, Usage>> = [];
        for (const s of this.store.listSessions()) {
            const u = await this.core.usageOf(s.id);
            if (!u)
                return { supported: false };
            all.push(u.by);
            if (u.summary.calls)
                sessions[s.id] = u.summary;
        }
        return { supported: true, currency, sessions, total: summarizeUsage(mergeUsage(all), k => this.core.priceByKey(k)) };
    }
    async act(a: PanelAction): Promise<Record<string, unknown>> {
        const now = this.clock();
        switch (a.action) {
            case 'answer': {
                const ask = this.store.getAsk(a.ask);
                if (!ask)
                    throw new PanelError('not_found', `没有 #${a.ask}`);
                const label = ask.code ?? `#${a.ask}`;
                const at = bjtIso(now);
                const buckets = this.store.askBuckets();
                const held = buckets.held.find(q => q.id === a.ask);
                const active = buckets.active.some(q => q.id === a.ask);
                if (!active && !held) {
                    if (ask.state !== 'open' || buckets.answered.some(q => q.id === a.ask))
                        throw new PanelError('closed', `#${a.ask} 已经回答过了（已答待结案）`);
                    const phase = this.store.getAskLifecycle(a.ask)?.phase;
                    const why = phase === 'settled' ? '已经结案了' : phase === 'voided' ? '已作废' : phase === 'superseded' ? '已被替代' : '已不在有效作用域（遗留待处置，请先显式处理）';
                    throw new PanelError('closed', `#${a.ask} ${why}`);
                }
                if (held) {
                    if (!this.store.answerAsk(a.ask, a.answer, at))
                        throw new PanelError('closed', `#${a.ask} 已经回答过了`);
                    this.store.reconcileTaskAsks(ask.task, at);
                    this.store.addEvent({ at, task: ask.task, type: 'ask/answered', data: { id: a.ask, answer: a.answer, to: this.core.masterId, via: 'panel', held: true, reason: held.reason } });
                    const requestId = `panel-${now}-${Math.random().toString(36).slice(2, 8)}`;
                    const why = held.reason === 'task-terminal' ? '任务已结案，不会因此重开' : '已超出原作用域，不会因此重开；原问题已计入遗留待处置';
                    await this.port.promptUser(this.core.masterId, requestId, [{ type: 'text', text: `【来自看板｜遗留问题答复｜${why} ${label}（@${ask.task}）】\n问题：${ask.question}\n回答：${a.answer}` }]);
                    this.record(requestId, ask.task, `遗留问题答复 #${a.ask}（${label}）：${a.answer}`, now);
                    return { ok: true, requestId, to: this.core.masterId, held: true };
                }
                const member = this.talkTo(ask.task);
                if (member !== this.core.masterId) {
                    this.store.tx(() => {
                        if (!this.store.answerAsk(a.ask, a.answer, at))
                            throw new PanelError('closed', `#${a.ask} 已经回答过了`);
                        this.store.addEvent({ at, task: ask.task, type: 'ask/answered', data: { id: a.ask, answer: a.answer, to: member } });
                        this.core.systemNotify({ key: `answer:${a.ask}`, to: member, task: ask.task, mode: 'followup', label: '回答等你定', essential: true,
                            text: `用户在看板回答了等你定 ${label}（@${ask.task}）。\n问题：${ask.question}\n回答：${a.answer}\n按这个答案继续；要总管知道的照常用 dlp_report 回报。` });
                        this.core.systemNotify({ key: `answer-note:${a.ask}`, to: this.core.masterId, task: ask.task, mode: 'followup', label: '回答等你定', essential: true,
                            text: `用户在看板回答了等你定 ${label}（@${ask.task}）：${a.answer}。已直接转给 ${member}，不用你转。` });
                    });
                    this.core.markUserOpened(member);
                    return { ok: true, to: member };
                }
                if (!this.store.answerAsk(a.ask, a.answer, at))
                    throw new PanelError('closed', `#${a.ask} 已经回答过了`);
                this.store.addEvent({ at: bjtIso(now), task: ask.task, type: 'ask/answered', data: { id: a.ask, answer: a.answer, to: this.core.masterId } });
                const requestId = `panel-${now}-${Math.random().toString(36).slice(2, 8)}`;
                await this.port.promptUser(this.core.masterId, requestId, [{ type: 'text', text: `【来自看板｜回答等你定 ${ask.code ?? `#${a.ask}`}（@${ask.task}）】\n问题：${ask.question}\n回答：${a.answer}` }]);
                this.record(requestId, ask.task, `回答 #${a.ask}：${a.answer}`, now);
                return { ok: true, requestId, to: this.core.masterId };
            }
            case 'done':
            case 'cancel': {
                try {
                    return { ok: true, ...this.core.userCloseTask(a.task, a.action === 'done' ? '完成' : '取消', a.note) };
                }
                catch (e) {
                    if (e instanceof ToolInputError)
                        throw new PanelError('bad_state', e.message);
                    throw e;
                }
            }
            case 'confirm_tag': {
                try {
                    return { ok: true, ...this.attrib.confirm(a.session, a.turn, a.task) };
                }
                catch (e) {
                    if (e instanceof ToolInputError)
                        throw new PanelError('bad_state', e.message);
                    throw e;
                }
            }
            case 'set-model': {
                try {
                    return { ok: true, ...await this.core.setModelByUser(a.session, a.model) };
                }
                catch (e) {
                    if (e instanceof ToolInputError)
                        throw new PanelError('bad_state', e.message);
                    throw e;
                }
            }
            case 'focus': {
                if (!this.store.getTask(a.task))
                    throw new PanelError('not_found', `没有任务 ${a.task}`);
                this.store.setFocus(a.task, a.on ? bjtIso(now) : null);
                return { ok: true, task: a.task, focus: a.on };
            }
            case 'hide':
            case 'unhide':
            case 'archive':
            case 'restore':
            case 'setmarks': {
                const t = this.store.getTask(a.task);
                if (!t)
                    throw new PanelError('not_found', `没有任务 ${a.task}`);
                const at = bjtIso(now);
                const meta = (k: string) => this.store.getMeta(`${k}:${a.task}`) || null;
                const before = { hide: meta('hide'), archive: meta('archive'), restore: meta('restore') };
                const canArchive = () => {
                    if (!TERMINAL_TASK_STATES.has(t.state))
                        throw new PanelError('bad_state', `${a.task} 还没结束（${t.state}），只能归档已结束的任务；不想看到可以先收起`);
                    if (this.store.openAsks().some(q => q.task === a.task))
                        throw new PanelError('bad_state', `${a.task} 还挂着等你定，答了再归档`);
                };
                if (a.action === 'setmarks') {
                    if (a.marks.archive && !before.archive)
                        canArchive();
                    for (const k of ['hide', 'archive', 'restore'] as const)
                        this.store.setMark(`${k}:`, a.task, a.marks[k]);
                    this.store.addEvent({ at, task: a.task, type: 'view/changed', data: { action: 'setmarks', marks: a.marks } });
                    return { ok: true, task: a.task, action: 'setmarks', undo: { action: 'setmarks', task: a.task, marks: before } };
                }
                if (a.action === 'hide')
                    this.store.setMark('hide:', a.task, at);
                if (a.action === 'unhide')
                    this.store.setMark('hide:', a.task, null);
                if (a.action === 'archive') {
                    canArchive();
                    this.store.setMark('archive:', a.task, at);
                }
                if (a.action === 'restore') {
                    this.store.setMark('archive:', a.task, null);
                    this.store.setMark('restore:', a.task, at);
                }
                this.store.addEvent({ at, task: a.task, type: 'view/changed', data: { action: a.action } });
                return { ok: true, task: a.task, action: a.action, undo: { action: 'setmarks', task: a.task, marks: before } };
            }
            case 'alias': {
                try {
                    const r = this.core.setAlias(a.task, a.alias);
                    return { ok: true, task: a.task, alias: r.alias, undo: { action: 'alias', task: a.task, alias: r.old ?? '' } };
                }
                catch (e) {
                    if (e instanceof ToolInputError)
                        throw new PanelError('bad_input', e.message);
                    throw e;
                }
            }
            case 'pause':
            case 'resume': throw new PanelError('bad_state', '暂停 / 恢复要经入口处理');
            case 'handover_confirm':
            case 'handover_cancel':
            case 'handover_replay':
                throw new PanelError('bad_state', '交接动作要经入口处理');
        }
    }
    private record(requestId: string, task: string | null, text: string, now: number): void {
        this.store.insertMessage({ at: bjtIso(now), at_ms: now, key: `panel:${requestId}`, from_id: 'user', to_id: this.core.masterId, task, mode: 'followup', text });
    }
}
