import path from 'node:path';
import { needsYou, isAwaitingReview, isMasterHandling, stateLabel } from './board-groups.ts';
import { pausedInfo } from './pause.ts';
import type { CurrentOutcome } from './ledger.ts';
export interface PulseTaskCard {
    id: string;
    title: string;
    state: string;
    openAsks: number;
    closed: boolean;
}
export interface PulseAsk {
    id: number;
    code?: string | null;
    task: string;
    question: string;
    at?: string;
}
export interface PulsePanelState {
    tasks: PulseTaskCard[];
    asks: PulseAsk[];
    heldAsks: unknown[];
}
interface PulseStoreTask {
    id: string;
    state: string;
    created_at: string;
}
interface PulseEventRow {
    type: string;
    at: string;
    data: string;
}
export interface PulseUnit {
    project?: {
        id: string;
        root: string;
        master: string;
    } | undefined;
    store: {
        listTasks(): PulseStoreTask[];
        events(filter?: {
            task?: string;
            type?: string;
            limit?: number;
        }): PulseEventRow[];
        getMeta(key: string): string | undefined;
    };
    core: {
        masterId: string;
        spec(task: string): {
            body?: Record<string, string>;
        } | undefined;
        port: {
            status(id: string): string;
        };
        ledger: {
            currentOutcomes(limit?: number): CurrentOutcome[];
            currentOutcomeCount?(): number;
        };
    };
    panel: {
        state(q: {
            view?: string;
        }): PulsePanelState;
    };
}
export interface OutcomeView {
    task: string;
    snapshotId: number;
    gate: string | null;
    reviewedAt: string;
    reviewedBy: string | null;
    summary: string;
    manifestStatus: 'registered' | 'missing' | 'invalid';
    manifestSource: string | null;
    artifacts: Array<{
        ord: number;
        role: string;
        rel: string;
        bytes: number;
    }>;
    assuranceGrade?: string;
    assuranceLabel?: string;
    amber?: boolean;
}
export interface ProgressView {
    task: string;
    title: string;
    state: string;
    stateLabel: string;
    event: string;
    line: string | null;
    verdict: string | null;
    at: string;
}
export interface GoalView {
    text: string;
    task: string;
}
export interface TopAskView {
    id: number;
    code: string | null;
    task: string;
    question: string;
    at: string | null;
}
export interface CountsView {
    total: number;
    active: number;
    needTasks: number;
    askOpen: number;
    awaitReview: number;
    masterHandling: number;
    held: number;
    done: number;
    outcomes: number;
}
export interface ProjectPulse {
    id: string;
    name: string;
    root: string;
    master: string;
    goal: GoalView | null;
    masterLive: string;
    doing: string | null;
    doingAt: string | null;
    paused: boolean;
    counts: CountsView;
    progress: ProgressView | null;
    outcomes: OutcomeView[];
    topAsk: TopAskView | null;
    lastActivityAt: string | null;
    error?: string;
    outcomesError?: string;
}
export interface OverviewTotals {
    projects: number;
    needProjects: number;
    advancing: number;
    askOpen: number;
    needTasks: number;
    awaitReview: number;
    masterHandling: number;
}
export interface OverviewResponse {
    now: string;
    legacyMaster: string | null;
    projects: ProjectPulse[];
    totals: OverviewTotals;
}
export interface PulseDeps {
    nowMs: () => number;
    bjtStamp: (ms: number) => string;
    doingOf: (u: PulseUnit) => {
        label: string;
        atMs: number;
    } | null | undefined;
}
const GOAL_MAX = 180;
const LINE_MAX = 120;
const SUMMARY_MAX = 240;
const QUESTION_MAX = 120;
const GOAL_TTL_MS = 60000;
function oneLine(s: unknown): string {
    return typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '';
}
function clipChars(s: string, max: number): string {
    const chars = [...s];
    return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : s;
}
function stampOf(iso: string, deps: PulseDeps): string {
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? deps.bjtStamp(ms) : iso;
}
function errMsg(e: unknown): string {
    const s = e instanceof Error ? e.message : String(e);
    return clipChars(oneLine(s) || '未知错误', 160);
}
interface GoalCacheEntry {
    atMs: number;
    key: string;
    value: GoalView | null;
}
const goalCache = new Map<string, GoalCacheEntry>();
export function clearPulseCaches(): void { goalCache.clear(); }
function goalOf(unit: PulseUnit, project: {
    id: string;
    root: string;
}, deps: PulseDeps): GoalView | null {
    const ordered = unit.store.listTasks().filter(t => t.state !== '取消')
        .sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const key = ordered.map(t => t.id).join(',');
    const cacheKey = `${project.root}\u0000${project.id}`;
    const hit = goalCache.get(cacheKey);
    if (hit && hit.key === key && deps.nowMs() - hit.atMs < GOAL_TTL_MS)
        return hit.value;
    try {
        let found: GoalView | null = null;
        for (const t of ordered) {
            const raw = oneLine(unit.core.spec(t.id)?.body?.['目标']);
            if (raw) {
                found = { text: clipChars(raw, GOAL_MAX), task: t.id };
                break;
            }
        }
        goalCache.set(cacheKey, { atMs: deps.nowMs(), key, value: found });
        return found;
    }
    catch {
        goalCache.delete(cacheKey);
        return null;
    }
}
interface LatestProgress {
    ms: number;
    view: ProgressView;
}
function progressOf(unit: PulseUnit, tasks: PulseTaskCard[], deps: PulseDeps): LatestProgress | null {
    let best: LatestProgress | null = null;
    for (const t of tasks) {
        let rows: PulseEventRow[];
        try {
            rows = unit.store.events({ task: t.id });
        }
        catch {
            continue;
        }
        let ev: PulseEventRow | undefined;
        for (let i = rows.length - 1; i >= 0; i--) {
            const r = rows[i]!;
            if (r.type === 'task/report' || r.type === 'task/reviewed') {
                ev = r;
                break;
            }
        }
        if (!ev)
            continue;
        let data: any = {};
        try {
            data = JSON.parse(ev.data) ?? {};
        }
        catch {
            data = {};
        }
        const ms = Date.parse(ev.at);
        const line = ev.type === 'task/report' ? (oneLine(data.line) ? clipChars(oneLine(data.line), LINE_MAX) : null) : null;
        const verdict = ev.type === 'task/reviewed' ? (oneLine(data.verdict) ? oneLine(data.verdict) : null) : null;
        const view: ProgressView = {
            task: t.id, title: t.title, state: t.state, stateLabel: stateLabel(t), event: ev.type, line, verdict,
            at: Number.isFinite(ms) ? deps.bjtStamp(ms) : ev.at,
        };
        const score = Number.isFinite(ms) ? ms : -Infinity;
        if (!best || score > best.ms)
            best = { ms: score, view };
    }
    return best;
}
function laterStamp(a: string | null, b: string | null): string | null {
    if (!a)
        return b;
    if (!b)
        return a;
    return a >= b ? a : b;
}
export function projectPulse(unit: PulseUnit, deps: PulseDeps, opts: {
    panelAll?: PulsePanelState;
} = {}): ProjectPulse {
    const project = unit.project;
    if (!project)
        throw new Error('projectPulse 只用于项目单元');
    const st = opts.panelAll ?? unit.panel.state({ view: 'all' });
    const tasks = st.tasks ?? [];
    const asks = st.asks ?? [];
    const held = st.heldAsks ?? [];
    const counts: CountsView = { total: tasks.length, active: 0, needTasks: 0, askOpen: asks.length, awaitReview: 0, masterHandling: 0, held: held.length, done: 0, outcomes: 0 };
    for (const t of tasks) {
        if (needsYou(t))
            counts.needTasks++;
        else if (isAwaitingReview(t))
            counts.awaitReview++;
        else if (isMasterHandling(t))
            counts.masterHandling++;
        else if (!t.closed)
            counts.active++;
        if (t.state === '完成')
            counts.done++;
    }
    let outcomes: OutcomeView[] = [];
    let outcomesError: string | undefined;
    let outcomesTotal = 0;
    try {
        outcomesTotal = typeof unit.core.ledger.currentOutcomeCount === 'function' ? unit.core.ledger.currentOutcomeCount() : unit.core.ledger.currentOutcomes(12).length;
        outcomes = unit.core.ledger.currentOutcomes(12).map(o => ({
            task: o.task, snapshotId: o.snapshotId, gate: o.gate, reviewedAt: stampOf(o.reviewedAt, deps), reviewedBy: o.reviewedBy,
            summary: clipChars(oneLine(o.summary), SUMMARY_MAX), manifestStatus: o.manifestStatus, manifestSource: o.manifestSource,
            artifacts: o.artifacts.map(a => ({ ord: a.ord, role: a.role, rel: a.rel, bytes: a.bytes })),
            assuranceGrade: o.assuranceGrade, assuranceLabel: o.assuranceLabel, amber: o.amber,
        }));
    }
    catch (e) {
        outcomes = [];
        outcomesError = errMsg(e);
    }
    counts.outcomes = outcomesError ? 0 : Math.max(outcomesTotal, outcomes.length);
    const prog = progressOf(unit, tasks, deps);
    let masterLive = 'cold';
    try {
        masterLive = String(unit.core.port.status(unit.core.masterId) ?? 'cold');
    }
    catch {
        masterLive = 'cold';
    }
    let doing: {
        label: string;
        atMs: number;
    } | null | undefined;
    try {
        doing = deps.doingOf(unit);
    }
    catch {
        doing = null;
    }
    const paused = Boolean(pausedInfo(unit.store));
    const top = asks[0];
    const root = project.root;
    const name = path.basename(root.replace(/[\\/]+$/, '')) || project.id;
    const lastActivityAt = laterStamp(prog?.view.at ?? null, outcomes[0]?.reviewedAt ?? null);
    return {
        id: project.id, name, root, master: project.master,
        goal: goalOf(unit, project, deps),
        masterLive, doing: doing?.label ?? null, doingAt: doing ? deps.bjtStamp(doing.atMs) : null,
        paused, counts,
        progress: prog?.view ?? null,
        outcomes,
        topAsk: top ? { id: top.id, code: top.code ?? null, task: top.task, question: clipChars(oneLine(top.question), QUESTION_MAX), at: top.at ? top.at : null } : null,
        lastActivityAt,
        ...(outcomesError ? { outcomesError } : {}),
    };
}
function errorPulse(unit: PulseUnit, msg: string): ProjectPulse {
    const project = unit.project!;
    const root = project.root;
    return {
        id: project.id, name: path.basename(root.replace(/[\\/]+$/, '')) || project.id, root, master: project.master,
        goal: null, masterLive: 'cold', doing: null, doingAt: null, paused: false,
        counts: { total: 0, active: 0, needTasks: 0, askOpen: 0, awaitReview: 0, masterHandling: 0, held: 0, done: 0, outcomes: 0 },
        progress: null, outcomes: [], topAsk: null, lastActivityAt: null, error: msg,
    };
}
const pending = (p: ProjectPulse): boolean => p.counts.needTasks > 0 || p.counts.askOpen > 0;
const rankOf = (p: ProjectPulse): number => pending(p) ? 0 : p.counts.active > 0 ? 1 : 2;
export function sortPulses(list: ProjectPulse[]): ProjectPulse[] {
    return [...list].sort((a, b) => {
        const r = rankOf(a) - rankOf(b);
        if (r)
            return r;
        const x = a.lastActivityAt, y = b.lastActivityAt;
        if (x !== y) {
            if (!x)
                return 1;
            if (!y)
                return -1;
            return x < y ? 1 : -1;
        }
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}
export function buildOverview(units: PulseUnit[], deps: PulseDeps, legacyMaster: string | null = null): OverviewResponse {
    const projects: ProjectPulse[] = [];
    for (const u of units) {
        if (!u.project)
            continue;
        try {
            projects.push(projectPulse(u, deps));
        }
        catch (e) {
            projects.push(errorPulse(u, errMsg(e)));
        }
    }
    const sorted = sortPulses(projects);
    const totals: OverviewTotals = { projects: sorted.length, needProjects: 0, advancing: 0, askOpen: 0, needTasks: 0, awaitReview: 0, masterHandling: 0 };
    for (const p of sorted) {
        if (pending(p))
            totals.needProjects++;
        if (p.counts.active > 0)
            totals.advancing++;
        totals.askOpen += p.counts.askOpen;
        totals.needTasks += p.counts.needTasks;
        totals.awaitReview += p.counts.awaitReview;
        totals.masterHandling += p.counts.masterHandling;
    }
    return { now: deps.bjtStamp(deps.nowMs()), legacyMaster, projects: sorted, totals };
}
