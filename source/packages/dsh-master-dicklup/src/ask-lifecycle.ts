export const ASK_PHASES = ['pending', 'answered', 'settled', 'voided', 'superseded'] as const;
export type AskPhase = (typeof ASK_PHASES)[number];
export interface AskLifecycleRow {
    ask_id: number;
    scope_task: string;
    scope_gate: string | null;
    scope_revision: number | null;
    scope_artifact: string | null;
    phase: AskPhase;
    reason: string | null;
    superseded_by: number | null;
    by: string | null;
    since: string;
}
export type AskBucket = 'active' | 'held' | 'answered' | 'settled' | 'voided' | 'superseded';
export interface AskContext {
    taskState: string;
    currentGate: string | null;
    reviewCount: number;
    terminal: boolean;
}
export type AskScopeMiss = 'none' | 'task-terminal' | 'gate' | 'revision';
export function normalizeAskGate(g: string | null | undefined): string | undefined {
    if (g == null)
        return undefined;
    const m = /^[Gg](\d+)(-\d+)?([a-zA-Z])?(?=$|[^0-9A-Za-z])/.exec(String(g).trim());
    if (!m)
        return undefined;
    return `G${m[1]}${m[2] ?? ''}${(m[3] ?? '').toLowerCase()}`;
}
export function isTerminalAskTaskState(state: string): boolean {
    return state === '完成' || state === '取消';
}
export function askScopeMiss(scope: Pick<AskLifecycleRow, 'scope_gate' | 'scope_revision'>, ctx: AskContext): AskScopeMiss {
    if (ctx.terminal || isTerminalAskTaskState(ctx.taskState))
        return 'task-terminal';
    if (scope.scope_gate != null) {
        const want = normalizeAskGate(scope.scope_gate);
        const got = normalizeAskGate(ctx.currentGate);
        if (!want || !got || want !== got)
            return 'gate';
    }
    if (scope.scope_revision != null && scope.scope_revision !== ctx.reviewCount)
        return 'revision';
    return 'none';
}
export function scopeValid(scope: Pick<AskLifecycleRow, 'scope_gate' | 'scope_revision'>, ctx: AskContext): boolean {
    return askScopeMiss(scope, ctx) === 'none';
}
export function askBucket(life: Pick<AskLifecycleRow, 'scope_gate' | 'scope_revision' | 'phase'>, ctx: AskContext): AskBucket {
    switch (life.phase) {
        case 'pending':
            return scopeValid(life, ctx) ? 'active' : 'held';
        case 'answered':
            return scopeValid(life, ctx) ? 'answered' : 'settled';
        case 'settled':
        case 'voided':
        case 'superseded':
            return life.phase;
        default:
            return 'held';
    }
}
export function heldReason(life: Pick<AskLifecycleRow, 'scope_gate' | 'scope_revision'>, ctx: AskContext): 'task-terminal' | 'out-of-scope' | null {
    const miss = askScopeMiss(life, ctx);
    if (miss === 'none')
        return null;
    return miss === 'task-terminal' ? 'task-terminal' : 'out-of-scope';
}
export function settleReason(life: Pick<AskLifecycleRow, 'scope_gate' | 'scope_revision'>, ctx: AskContext): 'task-terminal' | 'gate-passed' | null {
    const miss = askScopeMiss(life, ctx);
    if (miss === 'none')
        return null;
    return miss === 'task-terminal' ? 'task-terminal' : 'gate-passed';
}
export interface SettleEventPayload {
    id: number;
    from: 'answered';
    reason: 'gate-passed' | 'task-terminal';
    by: 'system';
    at: string;
}
export interface ReconcilePlan {
    row: AskLifecycleRow;
    event: {
        type: 'ask/settled';
        task: string;
        data: SettleEventPayload;
    };
}
export function reconcilePlan(life: AskLifecycleRow, ctx: AskContext, at: string): ReconcilePlan | null {
    if (life.phase !== 'answered')
        return null;
    const reason = settleReason(life, ctx);
    if (reason == null)
        return null;
    return {
        row: { ...life, phase: 'settled', reason, by: 'system', since: at },
        event: {
            type: 'ask/settled',
            task: life.scope_task,
            data: { id: life.ask_id, from: 'answered', reason, by: 'system', at },
        },
    };
}
export function canTransitionAskPhase(from: AskPhase, to: AskPhase): boolean {
    if (from === 'pending' || from === 'answered') {
        if (to === 'voided' || to === 'superseded' || to === 'settled')
            return true;
        if (to === 'answered')
            return from === 'pending';
        return false;
    }
    return false;
}
export function groupAskBuckets<T extends {
    id: number;
    task: string;
}>(asks: T[], lives: AskLifecycleRow[], ctxOf: (task: string) => AskContext): Record<AskBucket, T[]> {
    const out: Record<AskBucket, T[]> = { active: [], held: [], answered: [], settled: [], voided: [], superseded: [] };
    const byAsk = new Map(lives.map(l => [l.ask_id, l]));
    for (const a of asks) {
        const life = byAsk.get(a.id);
        const row: Pick<AskLifecycleRow, 'scope_gate' | 'scope_revision' | 'phase'> = life ?? { scope_gate: null, scope_revision: null, phase: 'pending' };
        out[askBucket(row, ctxOf(a.task))].push(a);
    }
    return out;
}
export const ASK_LIFECYCLE_DDL = `
CREATE TABLE ask_lifecycle(
  ask_id INTEGER PRIMARY KEY,
  scope_task TEXT NOT NULL,
  scope_gate TEXT,
  scope_revision INTEGER,
  scope_artifact TEXT,
  phase TEXT NOT NULL DEFAULT 'pending' CHECK(phase IN ('pending','answered','settled','voided','superseded')),
  reason TEXT,
  superseded_by INTEGER,
  by TEXT,
  since TEXT NOT NULL
);
CREATE INDEX ask_lifecycle_phase ON ask_lifecycle(phase);
`;
export const ASK_LIFECYCLE_BACKFILL_SQL = `
INSERT INTO ask_lifecycle(ask_id, scope_task, phase, since)
SELECT id, task, CASE state WHEN 'answered' THEN 'answered' ELSE 'pending' END,
       CASE state WHEN 'answered' THEN COALESCE(answered_at, created_at) ELSE created_at END FROM asks;
`;
export const ASK_LIFECYCLE_MIGRATION_SQL = `${ASK_LIFECYCLE_DDL}${ASK_LIFECYCLE_BACKFILL_SQL}`;
