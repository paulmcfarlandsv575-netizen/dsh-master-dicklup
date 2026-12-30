import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { ASK_LIFECYCLE_MIGRATION_SQL, askBucket, heldReason, isTerminalAskTaskState, normalizeAskGate, reconcilePlan, type AskContext, type AskLifecycleRow, } from './ask-lifecycle.ts';
import { RECEIPTS_MIGRATION_SQL, TRUST_FENCE_MIGRATION_SQL } from './receipts.ts';
import { SPECS_MIGRATION_SQL } from './specs.ts';
import { HANDOVER_MIGRATION_SQL } from './handover-schema.ts';
import { ROADMAP_MIGRATION_SQL, ROADMAP_SEED_SQL, ROADMAP_CLEANUP_SQL, isRoadmapOwnerProject, assertNonOwnerRoadmapCleanupSafe } from './roadmap-schema.ts';
export type Role = 'master' | 'exec' | 'successor' | 'retired';
export type SessionStatus = 'active' | 'closed';
export type TaskKind = 'light' | 'heavy';
export type DeliveryMode = 'followup' | 'steer' | 'inject';
export type DeliveryState = 'pending' | 'delivered' | 'error';
export interface SessionRow {
    id: string;
    role: Role;
    title: string;
    cwd: string;
    handbook: string | null;
    status: SessionStatus;
    created_at: string;
    closed_at: string | null;
}
export interface TaskRow {
    id: string;
    kind: TaskKind;
    title: string;
    owner: string;
    state: string;
    gate: string | null;
    meta: string;
    created_at: string;
    updated_at: string;
}
export interface EventRow {
    seq: number;
    at: string;
    task: string | null;
    session: string | null;
    type: string;
    data: string;
}
export interface MessageRow {
    seq: number;
    at: string;
    at_ms: number;
    key: string;
    from_id: string;
    to_id: string;
    task: string | null;
    mode: DeliveryMode;
    text: string;
}
export interface DeliveryRow {
    key: string;
    to_id: string;
    from_id: string;
    mode: DeliveryMode;
    text: string;
    summary: string;
    state: DeliveryState;
    attempts: number;
    next_at_ms: number;
    last_error: string | null;
    created_at: string;
    updated_at: string;
    rerouted_from?: string | null;
    rerouted_at?: string | null;
    rerouted_handover_id?: string | null;
}
export interface AttribDbRow {
    session: string;
    turn: number;
    task: string;
    layer: number;
    reason: string;
    at: string;
    at_ms: number;
}
export interface TurnTextRow {
    session: string;
    turn: number;
    at: string;
    at_ms: number;
    excerpt: string;
}
export interface AskRow {
    id: number;
    code: string;
    task: string;
    question: string;
    options: string;
    state: 'open' | 'answered';
    answer: string | null;
    created_at: string;
    answered_at: string | null;
}
export interface GateRow {
    task: string;
    gate: string;
    title: string;
    produces: string;
    ord: number;
    defined_at: string;
}
export interface SpecRevisionRow {
    task: string;
    revision: number;
    at: string;
    by: string;
    source: 'write' | 'append' | 'migrated_legacy';
    summary: string;
    parent_revision: number | null;
    base_revision: number | null;
    title: string;
    expected: string;
    output: string;
    resume: string;
    start: string;
    body_json: string;
    gates_json: string;
    body_sha256: string;
    gates_hash: string;
}
export const Q_CODE_RE = /^Q\d{4}-\d{1,3}$/;
const MIGRATIONS: string[] = [
    `CREATE TABLE sessions(
     id TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('master','exec')), title TEXT NOT NULL, cwd TEXT NOT NULL,
     handbook TEXT, status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','closed')), created_at TEXT NOT NULL, closed_at TEXT);
   CREATE TABLE tasks(
     id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('light','heavy')), title TEXT NOT NULL, owner TEXT NOT NULL,
     state TEXT NOT NULL, gate TEXT, meta TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
   CREATE TABLE events(
     seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, task TEXT, session TEXT, type TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}');
   CREATE TRIGGER events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'events is append-only'); END;
   CREATE TRIGGER events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'events is append-only'); END;
   CREATE TABLE messages(
     seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, at_ms INTEGER NOT NULL, key TEXT NOT NULL UNIQUE,
     from_id TEXT NOT NULL, to_id TEXT NOT NULL, task TEXT, mode TEXT NOT NULL, text TEXT NOT NULL);
   CREATE INDEX messages_pair ON messages(from_id, to_id, at_ms);
   CREATE TRIGGER messages_no_update BEFORE UPDATE ON messages BEGIN SELECT RAISE(ABORT, 'messages is append-only'); END;
   CREATE TRIGGER messages_no_delete BEFORE DELETE ON messages BEGIN SELECT RAISE(ABORT, 'messages is append-only'); END;
   CREATE TABLE deliveries(
     key TEXT PRIMARY KEY, to_id TEXT NOT NULL, from_id TEXT NOT NULL, mode TEXT NOT NULL, text TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '',
     state TEXT NOT NULL CHECK(state IN ('pending','delivered','error')), attempts INTEGER NOT NULL DEFAULT 0, next_at_ms INTEGER NOT NULL,
     last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
   CREATE INDEX deliveries_due ON deliveries(state, next_at_ms);
   CREATE TABLE asks(
     id INTEGER PRIMARY KEY AUTOINCREMENT, task TEXT NOT NULL, question TEXT NOT NULL, options TEXT NOT NULL DEFAULT '[]',
     state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','answered')), answer TEXT, created_at TEXT NOT NULL, answered_at TEXT);`,
    `CREATE TABLE turns(session TEXT PRIMARY KEY, started_ms INTEGER, last_report_ms INTEGER);
   CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
   CREATE TABLE heavy_jobs(
     id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL, label TEXT NOT NULL, command TEXT NOT NULL, cwd TEXT NOT NULL, min_free_gb REAL NOT NULL,
     state TEXT NOT NULL CHECK(state IN ('queued','running','done','failed')), exit_code INTEGER, log TEXT NOT NULL,
     created_at TEXT NOT NULL, started_at TEXT, ended_at TEXT);`,
    `CREATE TABLE turn_attrib(session TEXT NOT NULL, turn INTEGER NOT NULL, task TEXT NOT NULL, layer INTEGER NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL, at_ms INTEGER NOT NULL, PRIMARY KEY(session, turn, task));
   CREATE INDEX turn_attrib_task ON turn_attrib(task);
   CREATE TABLE turn_text(session TEXT NOT NULL, turn INTEGER NOT NULL, at TEXT NOT NULL, at_ms INTEGER NOT NULL, excerpt TEXT NOT NULL, PRIMARY KEY(session, turn));`,
    `CREATE TABLE gates(task TEXT NOT NULL, gate TEXT NOT NULL, title TEXT NOT NULL, produces TEXT NOT NULL DEFAULT '', ord INTEGER NOT NULL, defined_at TEXT NOT NULL, PRIMARY KEY(task, gate));
   ALTER TABLE asks ADD COLUMN code TEXT;
   UPDATE asks SET code = 'Q' || substr(created_at, 6, 2) || substr(created_at, 9, 2) || '-' ||
     (SELECT count(*) FROM asks a2 WHERE substr(a2.created_at, 1, 10) = substr(asks.created_at, 1, 10) AND a2.id <= asks.id);
   CREATE UNIQUE INDEX asks_code ON asks(code);`,
    `CREATE TABLE heavy_jobs_v5(
     id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL, label TEXT NOT NULL, command TEXT NOT NULL, cwd TEXT NOT NULL, min_free_gb REAL NOT NULL,
     state TEXT NOT NULL CHECK(state IN ('queued','running','done','failed','cancelled')), exit_code INTEGER, log TEXT NOT NULL,
     created_at TEXT NOT NULL, started_at TEXT, ended_at TEXT);
   INSERT INTO heavy_jobs_v5(id, session, label, command, cwd, min_free_gb, state, exit_code, log, created_at, started_at, ended_at)
     SELECT id, session, label, command, cwd, min_free_gb, state, exit_code, log, created_at, started_at, ended_at FROM heavy_jobs;
   DROP TABLE heavy_jobs;
   ALTER TABLE heavy_jobs_v5 RENAME TO heavy_jobs;`,
    `CREATE TABLE reminders(
     id INTEGER PRIMARY KEY AUTOINCREMENT, task TEXT, at TEXT NOT NULL, at_ms INTEGER NOT NULL, text TEXT NOT NULL, created_by TEXT NOT NULL,
     state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','done','cancelled')), created_at TEXT NOT NULL, done_at TEXT);
   CREATE INDEX reminders_due ON reminders(state, at_ms);`,
    `CREATE TABLE ledger_reviews(
     seq INTEGER PRIMARY KEY AUTOINCREMENT, task TEXT NOT NULL, event_seq INTEGER NOT NULL UNIQUE, at TEXT NOT NULL,
     gate TEXT, verdict TEXT NOT NULL CHECK(verdict IN ('通过','打回')), final INTEGER NOT NULL CHECK(final IN (0,1)),
     by TEXT NOT NULL, summary TEXT NOT NULL, origin TEXT NOT NULL CHECK(origin IN ('live','backfill')), recorded_at TEXT NOT NULL);
   CREATE INDEX ledger_reviews_task ON ledger_reviews(task);
   CREATE TABLE ledger_snapshots(
     id INTEGER PRIMARY KEY AUTOINCREMENT, task TEXT NOT NULL, review_seq INTEGER NOT NULL UNIQUE REFERENCES ledger_reviews(seq),
     gate TEXT, reviewed_at TEXT NOT NULL, reviewed_by TEXT NOT NULL, summary TEXT NOT NULL,
     manifest_status TEXT NOT NULL CHECK(manifest_status IN ('registered','missing','invalid')),
     manifest_source TEXT CHECK(manifest_source IN ('review','manual_register','backfill','none','none_declared')),
     manifest_note TEXT, cost_json TEXT NOT NULL DEFAULT '{}',
     origin TEXT NOT NULL CHECK(origin IN ('live','backfill')),
     state TEXT NOT NULL CHECK(state IN ('current','superseded','withdrawn')), recorded_at TEXT NOT NULL);
   CREATE INDEX ledger_snapshots_task ON ledger_snapshots(task);
   CREATE UNIQUE INDEX ledger_snapshots_one_current ON ledger_snapshots(task) WHERE state='current';
   CREATE TABLE ledger_artifacts(
     id INTEGER PRIMARY KEY AUTOINCREMENT, snapshot_id INTEGER NOT NULL REFERENCES ledger_snapshots(id),
     ord INTEGER NOT NULL, role TEXT NOT NULL CHECK(role IN ('final','draft','intermediate','render','log','backup','other')),
     path TEXT NOT NULL, bytes INTEGER NOT NULL CHECK(bytes >= 0), sha256 TEXT NOT NULL CHECK(length(sha256)=64),
     registered_at TEXT NOT NULL, source TEXT NOT NULL CHECK(source IN ('review','manual_register')),
     UNIQUE(snapshot_id, path));
   CREATE INDEX ledger_artifacts_snapshot ON ledger_artifacts(snapshot_id);
   CREATE TABLE ledger_registrations(
     id INTEGER PRIMARY KEY AUTOINCREMENT, snapshot_id INTEGER NOT NULL UNIQUE REFERENCES ledger_snapshots(id),
     at TEXT NOT NULL, by TEXT NOT NULL, reason TEXT NOT NULL, entries INTEGER NOT NULL);
   CREATE TRIGGER ledger_reviews_no_update BEFORE UPDATE ON ledger_reviews BEGIN SELECT RAISE(ABORT, 'ledger_reviews is append-only'); END;
   CREATE TRIGGER ledger_reviews_no_delete BEFORE DELETE ON ledger_reviews BEGIN SELECT RAISE(ABORT, 'ledger_reviews is append-only'); END;
   CREATE TRIGGER ledger_artifacts_no_update BEFORE UPDATE ON ledger_artifacts BEGIN SELECT RAISE(ABORT, 'ledger_artifacts is append-only'); END;
   CREATE TRIGGER ledger_artifacts_no_delete BEFORE DELETE ON ledger_artifacts BEGIN SELECT RAISE(ABORT, 'ledger_artifacts is append-only'); END;
   CREATE TRIGGER ledger_registrations_no_update BEFORE UPDATE ON ledger_registrations BEGIN SELECT RAISE(ABORT, 'ledger_registrations is append-only'); END;
   CREATE TRIGGER ledger_registrations_no_delete BEFORE DELETE ON ledger_registrations BEGIN SELECT RAISE(ABORT, 'ledger_registrations is append-only'); END;
   CREATE TRIGGER ledger_snapshots_no_delete BEFORE DELETE ON ledger_snapshots BEGIN SELECT RAISE(ABORT, 'ledger_snapshots is append-only'); END;
   CREATE TRIGGER ledger_snapshots_guard BEFORE UPDATE ON ledger_snapshots
   WHEN NOT (
     (NEW.task=OLD.task AND NEW.review_seq=OLD.review_seq AND NEW.gate IS OLD.gate AND NEW.reviewed_at=OLD.reviewed_at
      AND NEW.reviewed_by=OLD.reviewed_by AND NEW.summary=OLD.summary AND NEW.origin=OLD.origin AND NEW.recorded_at=OLD.recorded_at
      AND NEW.cost_json=OLD.cost_json AND NEW.manifest_status=OLD.manifest_status AND NEW.manifest_source IS OLD.manifest_source
      AND NEW.manifest_note IS OLD.manifest_note AND OLD.state='current' AND NEW.state IN ('superseded','withdrawn'))
     OR
     (NEW.task=OLD.task AND NEW.review_seq=OLD.review_seq AND NEW.gate IS OLD.gate AND NEW.reviewed_at=OLD.reviewed_at
      AND NEW.reviewed_by=OLD.reviewed_by AND NEW.summary=OLD.summary AND NEW.origin=OLD.origin AND NEW.recorded_at=OLD.recorded_at
      AND NEW.cost_json=OLD.cost_json AND OLD.state='current' AND NEW.state='current'
      AND OLD.manifest_status IN ('missing','invalid') AND NEW.manifest_status='registered' AND NEW.manifest_source='manual_register')
   )
   BEGIN SELECT RAISE(ABORT, 'ledger_snapshots update not allowed'); END;`,
    ASK_LIFECYCLE_MIGRATION_SQL,
    RECEIPTS_MIGRATION_SQL,
    SPECS_MIGRATION_SQL,
    TRUST_FENCE_MIGRATION_SQL,
    HANDOVER_MIGRATION_SQL,
    ROADMAP_MIGRATION_SQL,
    ROADMAP_CLEANUP_SQL,
];
export const SCHEMA_VERSION = MIGRATIONS.length;
export interface ReminderRow {
    id: number;
    task: string | null;
    at: string;
    at_ms: number;
    text: string;
    created_by: string;
    state: 'pending' | 'done' | 'cancelled';
    created_at: string;
    done_at: string | null;
}
export interface TenureRow {
    id: number;
    project_id: string;
    session_id: string;
    epoch: number;
    started_at: string;
    ended_at: string | null;
    end_reason: string | null;
    handover_id: string | null;
}
export type OfferState = 'prepared' | 'draining' | 'committed' | 'cancelled' | 'expired';
export interface OfferRow {
    id: string;
    project_id: string;
    from_session: string;
    from_epoch: number;
    state: OfferState;
    successor_session: string | null;
    bound_at: string | null;
    acked_at: string | null;
    ack_note: string | null;
    created_at: string;
    expires_at: string;
    drain_started_at: string | null;
    drain_token: string | null;
    package_path: string;
    package_sha256: string;
    snapshot_seq: number;
    snapshot_json: string;
    committed_at: string | null;
    new_epoch: number | null;
    ended_by: string | null;
    end_reason: string | null;
    ended_at: string | null;
}
export interface HandoverEventRow {
    id: number;
    offer_id: string | null;
    project_id: string;
    at: string;
    kind: string;
    from_epoch: number | null;
    to_epoch: number | null;
    by_session: string | null;
    by_kind: string;
    data_json: string;
    data?: unknown;
}
export interface OutboxRow {
    id: number;
    handover_id: string;
    kind: string;
    payload_json: string;
    state: 'pending' | 'done' | 'error';
    attempts: number;
    next_at_ms: number;
    last_error: string | null;
    created_at: string;
    done_at: string | null;
}
export interface TurnRow {
    session: string;
    started_ms: number | null;
    last_report_ms: number | null;
}
export interface HeavyJobRow {
    id: number;
    session: string;
    label: string;
    command: string;
    cwd: string;
    min_free_gb: number;
    state: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
    exit_code: number | null;
    log: string;
    created_at: string;
    started_at: string | null;
    ended_at: string | null;
}
export interface AskWithReason extends AskRow {
    reason: 'task-terminal' | 'out-of-scope';
    taskState: string;
}
export interface AskBuckets {
    active: AskRow[];
    held: AskWithReason[];
    answered: AskRow[];
    settled: AskRow[];
    voided: AskRow[];
    superseded: AskRow[];
}
export class Store {
    readonly db: DatabaseSync;
    readonly roadmapOwner: boolean;
    constructor(readonly file: string, opts: {
        maxVersion?: number;
        projectId?: string;
    } = {}) {
        this.roadmapOwner = isRoadmapOwnerProject(opts.projectId);
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        const fresh = !fs.existsSync(file);
        this.db = new DatabaseSync(file);
        if (fresh)
            fs.chmodSync(file, 0o600);
        this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
        const target = Math.min(opts.maxVersion ?? MIGRATIONS.length, MIGRATIONS.length);
        if (!fresh && this.version > 0 && this.version < target) {
            const bak = `${file}.pre-v${target}.bak`;
            if (!fs.existsSync(bak)) {
                this.db.exec(`VACUUM INTO '${bak.replace(/'/g, "''")}'`);
                fs.chmodSync(bak, 0o600);
            }
        }
        this.migrate(target);
    }
    get version(): number {
        return Number((this.db.prepare('PRAGMA user_version').get() as {
            user_version: number;
        }).user_version);
    }
    private migrate(target = MIGRATIONS.length): void {
        for (let v = this.version; v < target; v++) {
            this.tx(() => {
                if (v === 13) {
                    if (this.roadmapOwner) {
                        const count = Number((this.db.prepare('SELECT count(*) AS c FROM roadmap_items').get() as {
                            c: number;
                        }).c);
                        if (count === 0)
                            this.db.exec(ROADMAP_SEED_SQL);
                    }
                    else {
                        assertNonOwnerRoadmapCleanupSafe(this.db, this.file);
                        this.db.exec(ROADMAP_CLEANUP_SQL);
                    }
                }
                else {
                    this.db.exec(MIGRATIONS[v]!);
                }
                this.db.exec(`PRAGMA user_version = ${v + 1}`);
            });
        }
    }
    private depth = 0;
    tx<T>(fn: () => T): T {
        const outer = this.depth === 0;
        const sp = `sp${this.depth}`;
        this.db.exec(outer ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
        this.depth++;
        try {
            const out = fn();
            this.depth--;
            this.db.exec(outer ? 'COMMIT' : `RELEASE ${sp}`);
            return out;
        }
        catch (error) {
            this.depth--;
            this.db.exec(outer ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
            throw error;
        }
    }
    close(): void { this.db.close(); }
    getSession(id: string): SessionRow | undefined {
        return this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined;
    }
    listSessions(): SessionRow[] {
        return this.db.prepare('SELECT * FROM sessions ORDER BY created_at, id').all() as unknown as SessionRow[];
    }
    upsertSession(row: Omit<SessionRow, 'closed_at' | 'status'> & {
        status?: SessionStatus;
    }): void {
        this.db.prepare(`INSERT INTO sessions(id, role, title, cwd, handbook, status, created_at) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET title = excluded.title, cwd = excluded.cwd, handbook = excluded.handbook, status = 'active', closed_at = NULL`)
            .run(row.id, row.role, row.title, row.cwd, row.handbook, row.status ?? 'active', row.created_at);
    }
    closeSession(id: string, at: string): boolean {
        return Number(this.db.prepare(`UPDATE sessions SET status = 'closed', closed_at = ? WHERE id = ? AND status = 'active'`).run(at, id).changes) > 0;
    }
    setSessionRole(id: string, role: Role): boolean {
        return Number(this.db.prepare('UPDATE sessions SET role = ? WHERE id = ?').run(role, id).changes) > 0;
    }
    closeActiveSession(id: string, at: string): boolean {
        return Number(this.db.prepare(`UPDATE sessions SET status = 'closed', closed_at = ? WHERE id = ? AND status = 'active'`).run(at, id).changes) > 0;
    }
    activeTenure(projectId: string): TenureRow | undefined {
        return this.db.prepare('SELECT * FROM master_tenures WHERE project_id = ? AND ended_at IS NULL').get(projectId) as TenureRow | undefined;
    }
    listTenures(projectId: string): TenureRow[] {
        return this.db.prepare('SELECT * FROM master_tenures WHERE project_id = ? ORDER BY epoch').all(projectId) as unknown as TenureRow[];
    }
    ensureTenure(projectId: string, sessionId: string, at: string, preferredEpoch?: number): TenureRow {
        const active = this.activeTenure(projectId);
        if (active)
            return active;
        return this.tx(() => {
            const max = Number((this.db.prepare('SELECT COALESCE(MAX(epoch),0) AS m FROM master_tenures WHERE project_id = ?').get(projectId) as {
                m: number;
            }).m);
            const epoch = preferredEpoch !== undefined && preferredEpoch > max ? preferredEpoch : max + 1;
            this.db.prepare('INSERT INTO master_tenures(project_id, session_id, epoch, started_at) VALUES(?,?,?,?)').run(projectId, sessionId, epoch, at);
            return this.activeTenure(projectId)!;
        });
    }
    closeTenure(projectId: string, sessionId: string, at: string, reason: string, handoverId: string): boolean {
        return Number(this.db.prepare(`UPDATE master_tenures SET ended_at = ?, end_reason = ?, handover_id = ? WHERE project_id = ? AND session_id = ? AND ended_at IS NULL`).run(at, reason, handoverId, projectId, sessionId).changes) > 0;
    }
    getOffer(id: string): OfferRow | undefined {
        return this.db.prepare('SELECT * FROM handover_offers WHERE id = ?').get(id) as OfferRow | undefined;
    }
    activeOffer(projectId: string): OfferRow | undefined {
        return this.db.prepare(`SELECT * FROM handover_offers WHERE project_id = ? AND state IN ('prepared','draining') ORDER BY created_at DESC LIMIT 1`).get(projectId) as OfferRow | undefined;
    }
    latestOffer(projectId: string): OfferRow | undefined {
        return this.db.prepare('SELECT * FROM handover_offers WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(projectId) as OfferRow | undefined;
    }
    offersForSuccessor(projectId: string, sessionId: string): OfferRow[] {
        return this.db.prepare(`SELECT * FROM handover_offers WHERE project_id = ? AND successor_session = ? AND state IN ('prepared','draining') ORDER BY created_at DESC`).all(projectId, sessionId) as unknown as OfferRow[];
    }
    insertOffer(r: OfferRow): void {
        this.db.prepare(`INSERT INTO handover_offers(id,project_id,from_session,from_epoch,state,successor_session,bound_at,acked_at,ack_note,created_at,expires_at,drain_started_at,drain_token,package_path,package_sha256,snapshot_seq,snapshot_json,committed_at,new_epoch,ended_by,end_reason,ended_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(r.id, r.project_id, r.from_session, r.from_epoch, r.state, r.successor_session, r.bound_at, r.acked_at, r.ack_note, r.created_at, r.expires_at, r.drain_started_at, r.drain_token, r.package_path, r.package_sha256, r.snapshot_seq, r.snapshot_json, r.committed_at, r.new_epoch, r.ended_by, r.end_reason, r.ended_at);
    }
    updateOffer(id: string, patch: Partial<Pick<OfferRow, 'state' | 'successor_session' | 'bound_at' | 'acked_at' | 'ack_note' | 'drain_started_at' | 'drain_token' | 'snapshot_seq' | 'snapshot_json' | 'committed_at' | 'new_epoch' | 'ended_by' | 'end_reason' | 'ended_at'>>): boolean {
        const cur = this.getOffer(id);
        if (!cur)
            return false;
        const keys = Object.keys(patch) as (keyof typeof patch)[];
        if (!keys.length)
            return true;
        const sets = keys.map(k => `${String(k)} = ?`).join(', ');
        return Number(this.db.prepare(`UPDATE handover_offers SET ${sets} WHERE id = ?`).run(...keys.map(k => patch[k] ?? null), id).changes) > 0;
    }
    addHandoverEvent(e: {
        offer_id?: string | null;
        project_id: string;
        at: string;
        kind: string;
        from_epoch?: number | null;
        to_epoch?: number | null;
        by_session?: string | null;
        by_kind: string;
        data?: unknown;
    }): number {
        const r = this.db.prepare('INSERT INTO handover_events(offer_id, project_id, at, kind, from_epoch, to_epoch, by_session, by_kind, data_json) VALUES(?,?,?,?,?,?,?,?,?)')
            .run(e.offer_id ?? null, e.project_id, e.at, e.kind, e.from_epoch ?? null, e.to_epoch ?? null, e.by_session ?? null, e.by_kind, JSON.stringify(e.data ?? {}));
        return Number(r.lastInsertRowid);
    }
    handoverEvents(projectId: string, offerId?: string, limit = 200): HandoverEventRow[] {
        const rows = offerId
            ? this.db.prepare('SELECT * FROM handover_events WHERE project_id = ? AND offer_id = ? ORDER BY id LIMIT ?').all(projectId, offerId, limit)
            : this.db.prepare('SELECT * FROM handover_events WHERE project_id = ? ORDER BY id DESC LIMIT ?').all(projectId, limit);
        return (rows as unknown as HandoverEventRow[]).map(r => ({ ...r, data: JSON.parse(r.data_json) }));
    }
    addOutbox(r: {
        handover_id: string;
        kind: string;
        payload: unknown;
        next_at_ms: number;
        at: string;
    }): number {
        return Number(this.db.prepare('INSERT INTO handover_outbox(handover_id, kind, payload_json, state, attempts, next_at_ms, created_at) VALUES(?,?,?,?,0,?,?)')
            .run(r.handover_id, r.kind, JSON.stringify(r.payload), 'pending', r.next_at_ms, r.at).lastInsertRowid);
    }
    dueOutbox(nowMs: number, limit = 20): OutboxRow[] {
        return this.db.prepare(`SELECT * FROM handover_outbox WHERE state = 'pending' AND next_at_ms <= ? ORDER BY id LIMIT ?`).all(nowMs, limit) as unknown as OutboxRow[];
    }
    markOutbox(id: number, patch: {
        state: 'pending' | 'done' | 'error';
        attempts: number;
        next_at_ms?: number;
        last_error?: string | null;
        done_at?: string | null;
    }): void {
        const cur = this.db.prepare('SELECT * FROM handover_outbox WHERE id = ?').get(id) as OutboxRow | undefined;
        if (!cur)
            return;
        this.db.prepare('UPDATE handover_outbox SET state = ?, attempts = ?, next_at_ms = ?, last_error = ?, done_at = ? WHERE id = ?')
            .run(patch.state, patch.attempts, patch.next_at_ms ?? cur.next_at_ms, patch.last_error ?? null, patch.done_at ?? null, id);
    }
    pendingOutboxFor(handoverId: string): OutboxRow[] {
        return this.db.prepare("SELECT * FROM handover_outbox WHERE handover_id = ? AND state = 'pending' ORDER BY id").all(handoverId) as unknown as OutboxRow[];
    }
    rearmOutboxFor(handoverId: string, nowMs: number): number {
        return Number(this.db.prepare(`UPDATE handover_outbox SET state = 'pending', attempts = 0, next_at_ms = ?, last_error = NULL, done_at = NULL
      WHERE handover_id = ? AND state IN ('pending','error')
      AND handover_id IN (SELECT id FROM handover_offers WHERE state = 'committed')`).run(nowMs, handoverId).changes);
    }
    rearmCommittedOutbox(nowMs: number): number {
        return Number(this.db.prepare(`UPDATE handover_outbox SET state = 'pending', attempts = 0, next_at_ms = ?, last_error = NULL, done_at = NULL
      WHERE state IN ('pending','error')
      AND handover_id IN (SELECT id FROM handover_offers WHERE state = 'committed')`).run(nowMs).changes);
    }
    reroutePendingDeliveries(fromId: string, toId: string, handoverId: string, at: string): {
        changed: number;
        keys: string[];
    } {
        return this.tx(() => {
            const rows = this.db.prepare(`SELECT key FROM deliveries WHERE to_id = ? AND state = 'pending'`).all(fromId) as {
                key: string;
            }[];
            if (!rows.length)
                return { changed: 0, keys: [] };
            this.db.prepare(`UPDATE deliveries SET to_id = ?, rerouted_from = COALESCE(rerouted_from, ?), rerouted_at = ?, rerouted_handover_id = ? WHERE to_id = ? AND state = 'pending'`).run(toId, fromId, at, handoverId, fromId);
            return { changed: rows.length, keys: rows.map(r => r.key) };
        });
    }
    activeMaster(): SessionRow | undefined {
        return this.db.prepare(`SELECT * FROM sessions WHERE role = 'master' AND status = 'active' ORDER BY created_at, id LIMIT 1`).get() as SessionRow | undefined;
    }
    getTask(id: string): TaskRow | undefined {
        return this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskRow | undefined;
    }
    listTasks(): TaskRow[] {
        return this.db.prepare('SELECT * FROM tasks ORDER BY updated_at DESC, id').all() as unknown as TaskRow[];
    }
    insertTask(row: TaskRow): void {
        this.db.prepare('INSERT INTO tasks(id, kind, title, owner, state, gate, meta, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
            .run(row.id, row.kind, row.title, row.owner, row.state, row.gate, row.meta, row.created_at, row.updated_at);
    }
    updateTask(id: string, patch: {
        state?: string;
        gate?: string | null;
        owner?: string;
    }, at: string): void {
        const cur = this.getTask(id);
        if (!cur)
            throw new Error(`task not found: ${id}`);
        this.db.prepare('UPDATE tasks SET state = ?, gate = ?, owner = ?, updated_at = ? WHERE id = ?')
            .run(patch.state ?? cur.state, patch.gate === undefined ? cur.gate : patch.gate, patch.owner ?? cur.owner, at, id);
    }
    addEvent(e: {
        at: string;
        task?: string | null;
        session?: string | null;
        type: string;
        data?: unknown;
    }): number {
        const r = this.db.prepare('INSERT INTO events(at, task, session, type, data) VALUES(?,?,?,?,?)')
            .run(e.at, e.task ?? null, e.session ?? null, e.type, JSON.stringify(e.data ?? {}));
        return Number(r.lastInsertRowid);
    }
    events(filter: {
        task?: string;
        session?: string;
        type?: string;
        sinceSeq?: number;
        limit?: number;
    } = {}): EventRow[] {
        const where: string[] = [];
        const args: (string | number)[] = [];
        if (filter.task) {
            where.push('task = ?');
            args.push(filter.task);
        }
        if (filter.session) {
            where.push('session = ?');
            args.push(filter.session);
        }
        if (filter.type) {
            where.push('type = ?');
            args.push(filter.type);
        }
        if (filter.sinceSeq !== undefined) {
            where.push('seq > ?');
            args.push(filter.sinceSeq);
        }
        const sql = `SELECT * FROM events ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY seq ${filter.limit ? 'DESC LIMIT ' + Number(filter.limit) : ''}`;
        const rows = this.db.prepare(sql).all(...args) as unknown as EventRow[];
        return filter.limit ? rows.reverse() : rows;
    }
    getMessage(key: string): MessageRow | undefined {
        return this.db.prepare('SELECT * FROM messages WHERE key = ?').get(key) as MessageRow | undefined;
    }
    insertMessage(m: Omit<MessageRow, 'seq'>): void {
        this.db.prepare('INSERT INTO messages(at, at_ms, key, from_id, to_id, task, mode, text) VALUES(?,?,?,?,?,?,?,?)')
            .run(m.at, m.at_ms, m.key, m.from_id, m.to_id, m.task, m.mode, m.text);
    }
    countMessages(from: string, to: string, sinceMs: number): number {
        return Number((this.db.prepare('SELECT count(*) AS c FROM messages WHERE from_id = ? AND to_id = ? AND at_ms > ?').get(from, to, sinceMs) as {
            c: number;
        }).c);
    }
    recentMessages(limit = 50): MessageRow[] {
        return (this.db.prepare('SELECT * FROM messages ORDER BY seq DESC LIMIT ?').all(limit) as unknown as MessageRow[]).reverse();
    }
    insertDelivery(d: DeliveryRow): void {
        this.db.prepare(`INSERT INTO deliveries(key, to_id, from_id, mode, text, summary, state, attempts, next_at_ms, last_error, created_at, updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(d.key, d.to_id, d.from_id, d.mode, d.text, d.summary, d.state, d.attempts, d.next_at_ms, d.last_error, d.created_at, d.updated_at);
    }
    getDelivery(key: string): DeliveryRow | undefined {
        return this.db.prepare('SELECT * FROM deliveries WHERE key = ?').get(key) as DeliveryRow | undefined;
    }
    dueDeliveries(nowMs: number): DeliveryRow[] {
        return this.db.prepare(`SELECT d.* FROM deliveries d LEFT JOIN delivery_holds h ON h.key = d.key WHERE d.state = 'pending' AND d.next_at_ms <= ? AND h.key IS NULL ORDER BY d.rowid`).all(nowMs) as unknown as DeliveryRow[];
    }
    holdPendingDeliveries(fromId: string, toId: string, at: string): number {
        const rows = this.db.prepare(`SELECT d.key FROM deliveries d LEFT JOIN delivery_holds h ON h.key = d.key
      WHERE d.from_id = ? AND d.to_id = ? AND d.state = 'pending' AND h.key IS NULL`).all(fromId, toId) as unknown as Array<{
            key: string;
        }>;
        const ins = this.db.prepare(`INSERT OR IGNORE INTO delivery_holds(key, from_id, to_id, reason, held_at, message_task) VALUES(?,?,?, 'member_closed', ?, ?)`);
        let n = 0;
        for (const r of rows) {
            const m = this.getMessage(r.key);
            if (m && (m.key.startsWith('answer:') || m.key.startsWith('answer-note:')) && m.mode === 'followup')
                continue;
            ins.run(r.key, fromId, toId, at, (m as any)?.task ?? null);
            n++;
        }
        return n;
    }
    deliveryHold(key: string): {
        key: string;
        reason: string;
        held_at: string;
    } | undefined {
        return this.db.prepare(`SELECT key, reason, held_at FROM delivery_holds WHERE key = ?`).get(key) as {
            key: string;
            reason: string;
            held_at: string;
        } | undefined;
    }
    deliveriesByState(state: DeliveryState): DeliveryRow[] {
        return this.db.prepare('SELECT * FROM deliveries WHERE state = ? ORDER BY rowid').all(state) as unknown as DeliveryRow[];
    }
    markDelivery(key: string, patch: {
        state: DeliveryState;
        attempts: number;
        next_at_ms: number;
        last_error: string | null;
    }, at: string): void {
        this.db.prepare('UPDATE deliveries SET state = ?, attempts = ?, next_at_ms = ?, last_error = ?, updated_at = ? WHERE key = ?')
            .run(patch.state, patch.attempts, patch.next_at_ms, patch.last_error, at, key);
    }
    getTurn(session: string): TurnRow | undefined {
        return this.db.prepare('SELECT * FROM turns WHERE session = ?').get(session) as TurnRow | undefined;
    }
    listTurns(): TurnRow[] { return this.db.prepare('SELECT * FROM turns').all() as unknown as TurnRow[]; }
    setTurnStart(session: string, ms: number): void {
        this.db.prepare('INSERT INTO turns(session, started_ms) VALUES(?,?) ON CONFLICT(session) DO UPDATE SET started_ms = excluded.started_ms').run(session, ms);
    }
    setLastReport(session: string, ms: number): void {
        this.db.prepare('INSERT INTO turns(session, last_report_ms) VALUES(?,?) ON CONFLICT(session) DO UPDATE SET last_report_ms = excluded.last_report_ms').run(session, ms);
    }
    getMeta(k: string): string | undefined { return (this.db.prepare('SELECT v FROM meta WHERE k = ?').get(k) as {
        v: string;
    } | undefined)?.v; }
    setMeta(k: string, v: string): void { this.db.prepare('INSERT INTO meta(k, v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, v); }
    setFocus(task: string, at: string | null): void {
        if (at)
            this.setMeta(`focus:${task}`, at);
        else
            this.db.prepare('DELETE FROM meta WHERE k = ?').run(`focus:${task}`);
    }
    setMark(prefix: string, task: string, at: string | null): void {
        if (at)
            this.setMeta(`${prefix}${task}`, at);
        else
            this.db.prepare('DELETE FROM meta WHERE k = ?').run(`${prefix}${task}`);
    }
    markMap(prefix: string): Map<string, string> {
        const rows = this.db.prepare('SELECT k, v FROM meta WHERE k LIKE ?').all(`${prefix}%`) as Array<{
            k: string;
            v: string;
        }>;
        return new Map(rows.map(r => [r.k.slice(prefix.length), r.v]));
    }
    focusMap(): Map<string, string> {
        const rows = this.db.prepare("SELECT k, v FROM meta WHERE k LIKE 'focus:%'").all() as Array<{
            k: string;
            v: string;
        }>;
        return new Map(rows.map(r => [r.k.slice('focus:'.length), r.v]));
    }
    addHeavyJob(j: Omit<HeavyJobRow, 'id' | 'state' | 'exit_code' | 'started_at' | 'ended_at'>): number {
        return Number(this.db.prepare(`INSERT INTO heavy_jobs(session, label, command, cwd, min_free_gb, state, log, created_at) VALUES(?,?,?,?,?,'queued',?,?)`)
            .run(j.session, j.label, j.command, j.cwd, j.min_free_gb, j.log, j.created_at).lastInsertRowid);
    }
    heavyJob(id: number): HeavyJobRow | undefined { return this.db.prepare('SELECT * FROM heavy_jobs WHERE id = ?').get(id) as unknown as HeavyJobRow | undefined; }
    heavyJobs(state?: HeavyJobRow['state']): HeavyJobRow[] {
        return (state ? this.db.prepare('SELECT * FROM heavy_jobs WHERE state = ? ORDER BY id').all(state) : this.db.prepare('SELECT * FROM heavy_jobs ORDER BY id').all()) as unknown as HeavyJobRow[];
    }
    updateHeavyJob(id: number, patch: {
        state: HeavyJobRow['state'];
        exit_code?: number | null;
        started_at?: string;
        ended_at?: string;
    }): void {
        const cur = this.db.prepare('SELECT * FROM heavy_jobs WHERE id = ?').get(id) as unknown as HeavyJobRow;
        this.db.prepare('UPDATE heavy_jobs SET state = ?, exit_code = ?, started_at = ?, ended_at = ? WHERE id = ?')
            .run(patch.state, patch.exit_code ?? cur.exit_code, patch.started_at ?? cur.started_at, patch.ended_at ?? cur.ended_at, id);
    }
    addReminder(r: {
        task: string | null;
        at: string;
        at_ms: number;
        text: string;
        created_by: string;
        created_at: string;
    }): number {
        return Number(this.db.prepare('INSERT INTO reminders(task, at, at_ms, text, created_by, created_at) VALUES(?,?,?,?,?,?)').run(r.task, r.at, r.at_ms, r.text, r.created_by, r.created_at).lastInsertRowid);
    }
    reminders(state?: ReminderRow['state']): ReminderRow[] {
        return (state ? this.db.prepare('SELECT * FROM reminders WHERE state = ? ORDER BY at_ms, id').all(state) : this.db.prepare('SELECT * FROM reminders ORDER BY id').all()) as unknown as ReminderRow[];
    }
    getReminder(id: number): ReminderRow | undefined { return this.db.prepare('SELECT * FROM reminders WHERE id = ?').get(id) as unknown as ReminderRow | undefined; }
    setReminderState(id: number, state: ReminderRow['state'], at: string): void { this.db.prepare('UPDATE reminders SET state = ?, done_at = ? WHERE id = ?').run(state, at, id); }
    addAsk(a: {
        task: string;
        question: string;
        options: string[];
        at: string;
        scope?: {
            gate?: string | null;
            revision?: number | null;
            artifact?: string | null;
        };
    }): number {
        return this.tx(() => {
            const day = a.at.slice(0, 10);
            const n = Number((this.db.prepare('SELECT count(*) AS c FROM asks WHERE substr(created_at, 1, 10) = ?').get(day) as {
                c: number;
            }).c) + 1;
            const code = `Q${a.at.slice(5, 7)}${a.at.slice(8, 10)}-${n}`;
            const id = Number(this.db.prepare('INSERT INTO asks(task, question, options, created_at, code) VALUES(?,?,?,?,?)').run(a.task, a.question, JSON.stringify(a.options), a.at, code).lastInsertRowid);
            if (this.hasAskLifecycleTable()) {
                const gate = a.scope?.gate == null ? null : (normalizeAskGate(a.scope.gate) ?? null);
                this.db.prepare('INSERT INTO ask_lifecycle(ask_id, scope_task, scope_gate, scope_revision, scope_artifact, phase, since) VALUES(?,?,?,?,?,?,?)')
                    .run(id, a.task, gate, a.scope?.revision ?? null, a.scope?.artifact ?? null, 'pending', a.at);
            }
            return id;
        });
    }
    askByCode(code: string): AskRow | undefined { return this.db.prepare('SELECT * FROM asks WHERE code = ?').get(code) as AskRow | undefined; }
    private hasAskLifecycleTable(): boolean {
        return !!this.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ask_lifecycle'`).get();
    }
    listAskLifecycles(): AskLifecycleRow[] {
        return this.db.prepare('SELECT * FROM ask_lifecycle ORDER BY ask_id').all() as unknown as AskLifecycleRow[];
    }
    getAskLifecycle(askId: number): AskLifecycleRow | undefined {
        return this.db.prepare('SELECT * FROM ask_lifecycle WHERE ask_id = ?').get(askId) as AskLifecycleRow | undefined;
    }
    putAskLifecycle(row: AskLifecycleRow): void {
        this.db.prepare(`INSERT INTO ask_lifecycle(ask_id, scope_task, scope_gate, scope_revision, scope_artifact, phase, reason, superseded_by, by, since)
      VALUES(?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(ask_id) DO UPDATE SET scope_task = excluded.scope_task, scope_gate = excluded.scope_gate, scope_revision = excluded.scope_revision,
        scope_artifact = excluded.scope_artifact, phase = excluded.phase, reason = excluded.reason, superseded_by = excluded.superseded_by,
        by = excluded.by, since = excluded.since`)
            .run(row.ask_id, row.scope_task, row.scope_gate, row.scope_revision, row.scope_artifact, row.phase, row.reason, row.superseded_by, row.by, row.since);
    }
    askContext(task: string): AskContext { return currentAskContext(this, task); }
    askBuckets(): AskBuckets { return effectiveAsks(this); }
    reconcileTaskAsks(task: string, at: string): number { return reconcileTaskAsks(this, task, at); }
    setGates(task: string, gates: Array<{
        gate: string;
        title: string;
        produces: string;
    }>, at: string): void {
        this.tx(() => {
            this.db.prepare('DELETE FROM gates WHERE task = ?').run(task);
            gates.forEach((g, i) => this.db.prepare('INSERT INTO gates(task, gate, title, produces, ord, defined_at) VALUES(?,?,?,?,?,?)').run(task, g.gate, g.title, g.produces, i, at));
        });
    }
    gatesFor(task: string): GateRow[] { return this.db.prepare('SELECT * FROM gates WHERE task = ? ORDER BY ord').all(task) as unknown as GateRow[]; }
    appendGates(task: string, gates: Array<{
        gate: string;
        title: string;
        produces: string;
    }>, at: string): void {
        this.tx(() => {
            const r = this.db.prepare('SELECT COALESCE(MAX(ord), -1) AS m FROM gates WHERE task = ?').get(task) as {
                m: number;
            };
            let ord = Number(r.m);
            const cur = new Set(this.gatesFor(task).map(g => g.gate));
            const ins = this.db.prepare('INSERT INTO gates(task, gate, title, produces, ord, defined_at) VALUES(?,?,?,?,?,?)');
            for (const g of gates) {
                if (cur.has(g.gate))
                    throw new Error(`gates: duplicate ${g.gate}`);
                ord += 1;
                ins.run(task, g.gate, g.title, g.produces, ord, at);
            }
        });
    }
    gateDef(task: string, gate: string): GateRow | undefined { return this.db.prepare('SELECT * FROM gates WHERE task = ? AND gate = ?').get(task, gate) as GateRow | undefined; }
    specRevisions(task: string): SpecRevisionRow[] {
        return this.db.prepare('SELECT * FROM task_spec_revisions WHERE task = ? ORDER BY revision').all(task) as unknown as SpecRevisionRow[];
    }
    specRevisionLatest(task: string): SpecRevisionRow | undefined {
        return this.db.prepare('SELECT * FROM task_spec_revisions WHERE task = ? ORDER BY revision DESC LIMIT 1').get(task) as unknown as SpecRevisionRow | undefined;
    }
    addSpecRevision(row: SpecRevisionRow): void {
        this.db.prepare(`INSERT INTO task_spec_revisions(task, revision, at, by, source, summary, parent_revision, base_revision, title, expected, output, resume, start, body_json, gates_json, body_sha256, gates_hash)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(row.task, row.revision, row.at, row.by, row.source, row.summary, row.parent_revision, row.base_revision, row.title, row.expected, row.output, row.resume, row.start, row.body_json, row.gates_json, row.body_sha256, row.gates_hash);
    }
    specStarted(task: string): boolean {
        const a = this.db.prepare('SELECT COUNT(*) AS n FROM task_attempts WHERE task = ?').get(task) as {
            n: number;
        };
        if (Number(a.n) > 0)
            return true;
        const e = this.db.prepare(`SELECT COUNT(*) AS n FROM events WHERE task = ? AND type IN
      ('task/report','task/reviewed','task/review-rejected','dlp_dispatch')`).get(task) as {
            n: number;
        };
        return Number(e.n) > 0;
    }
    findAskByCode(code: string): AskRow | undefined { return this.db.prepare('SELECT * FROM asks WHERE code = ?').get(code) as AskRow | undefined; }
    getAsk(id: number): AskRow | undefined { return this.db.prepare('SELECT * FROM asks WHERE id = ?').get(id) as AskRow | undefined; }
    answerAsk(id: number, answer: string, at: string): boolean {
        return this.tx(() => {
            if (!(Number(this.db.prepare(`UPDATE asks SET state = 'answered', answer = ?, answered_at = ? WHERE id = ? AND state = 'open'`).run(answer, at, id).changes) > 0))
                return false;
            if (!this.hasAskLifecycleTable())
                return true;
            const life = this.db.prepare('SELECT phase FROM ask_lifecycle WHERE ask_id = ?').get(id) as {
                phase: string;
            } | undefined;
            if (!life) {
                const a = this.getAsk(id)!;
                this.db.prepare(`INSERT INTO ask_lifecycle(ask_id, scope_task, phase, by, since) VALUES(?,?, 'answered', 'user', ?)`).run(id, a.task, at);
            }
            else if (life.phase === 'pending') {
                this.db.prepare(`UPDATE ask_lifecycle SET phase = 'answered', reason = NULL, superseded_by = NULL, by = 'user', since = ? WHERE ask_id = ?`).run(at, id);
            }
            return true;
        });
    }
    asksFor(task: string): AskRow[] { return this.db.prepare('SELECT * FROM asks WHERE task = ? ORDER BY id').all(task) as unknown as AskRow[]; }
    messagesFor(task: string | null): MessageRow[] {
        return (task === null ? this.db.prepare(`SELECT * FROM messages WHERE task IS NULL AND (from_id = 'user' OR to_id = 'user') ORDER BY seq`).all()
            : this.db.prepare('SELECT * FROM messages WHERE task = ? ORDER BY seq').all(task)) as unknown as MessageRow[];
    }
    addAttrib(r: AttribDbRow): void {
        this.db.prepare(`INSERT INTO turn_attrib(session, turn, task, layer, reason, at, at_ms) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(session, turn, task) DO UPDATE SET layer = excluded.layer, reason = excluded.reason, at = excluded.at, at_ms = excluded.at_ms WHERE excluded.layer < turn_attrib.layer`)
            .run(r.session, r.turn, r.task, r.layer, r.reason, r.at, r.at_ms);
    }
    attribsFor(session: string): AttribDbRow[] { return this.db.prepare('SELECT * FROM turn_attrib WHERE session = ? ORDER BY turn, layer').all(session) as unknown as AttribDbRow[]; }
    attribsTouching(task: string): AttribDbRow[] {
        return this.db.prepare(`SELECT a.* FROM turn_attrib a JOIN (SELECT DISTINCT session, turn FROM turn_attrib WHERE task = ?) t ON a.session = t.session AND a.turn = t.turn ORDER BY a.at_ms, a.layer`).all(task) as unknown as AttribDbRow[];
    }
    setTurnText(r: TurnTextRow): void { this.db.prepare('INSERT OR IGNORE INTO turn_text(session, turn, at, at_ms, excerpt) VALUES(?,?,?,?,?)').run(r.session, r.turn, r.at, r.at_ms, r.excerpt); }
    turnText(session: string, turn: number): TurnTextRow | undefined { return this.db.prepare('SELECT * FROM turn_text WHERE session = ? AND turn = ?').get(session, turn) as TurnTextRow | undefined; }
    toUserMessages(limit: number): MessageRow[] {
        return (this.db.prepare(`SELECT * FROM messages WHERE to_id = 'user' ORDER BY seq DESC LIMIT ?`).all(limit) as unknown as MessageRow[]).reverse();
    }
    openAsksRaw(): AskRow[] {
        return this.db.prepare(`SELECT * FROM asks WHERE state = 'open' ORDER BY id`).all() as unknown as AskRow[];
    }
    openAsks(): AskRow[] { return effectiveAsks(this).active; }
    heldAsks(): AskWithReason[] { return effectiveAsks(this).held; }
    answeredAsks(): AskRow[] { return effectiveAsks(this).answered; }
}
export function currentAskContext(store: Store, task: string): AskContext {
    const t = store.getTask(task);
    const reviewCount = Number((store.db.prepare(`SELECT count(*) AS c FROM events WHERE task = ? AND type = 'task/reviewed'`).get(task) as {
        c: number;
    }).c);
    if (!t)
        return { taskState: '', currentGate: null, reviewCount, terminal: false };
    return { taskState: t.state, currentGate: normalizeAskGate(t.gate) ?? null, reviewCount, terminal: isTerminalAskTaskState(t.state) };
}
export function effectiveAsks(store: Store): AskBuckets {
    const out: AskBuckets = { active: [], held: [], answered: [], settled: [], voided: [], superseded: [] };
    const lives = new Map(store.listAskLifecycles().map(l => [l.ask_id, l]));
    const asks = store.db.prepare('SELECT * FROM asks ORDER BY id').all() as unknown as AskRow[];
    const ctxs = new Map<string, AskContext>();
    for (const a of asks) {
        let ctx = ctxs.get(a.task);
        if (!ctx) {
            ctx = currentAskContext(store, a.task);
            ctxs.set(a.task, ctx);
        }
        const life = lives.get(a.id);
        const row: Pick<AskLifecycleRow, 'scope_gate' | 'scope_revision' | 'phase'> = life ?? { scope_gate: null, scope_revision: null, phase: 'pending' };
        const bucket = askBucket(row, ctx);
        if (bucket === 'held')
            out.held.push({ ...a, reason: heldReason(row, ctx) ?? 'out-of-scope', taskState: ctx.taskState });
        else
            out[bucket].push(a);
    }
    return out;
}
export function reconcileTaskAsks(store: Store, task: string, at: string): number {
    return store.tx(() => {
        const ctx = currentAskContext(store, task);
        let n = 0;
        for (const life of store.listAskLifecycles()) {
            if (life.scope_task !== task)
                continue;
            const plan = reconcilePlan(life, ctx, at);
            if (!plan)
                continue;
            const r = store.db.prepare(`UPDATE ask_lifecycle SET phase = 'settled', reason = ?, by = 'system', since = ? WHERE ask_id = ? AND phase = 'answered'`)
                .run(plan.row.reason, plan.row.since, life.ask_id);
            if (Number(r.changes) === 0)
                continue;
            store.addEvent({ at, task, type: 'ask/settled', data: plan.event.data });
            n++;
        }
        return n;
    });
}
export function reconcileAllAsks(store: Store, at: string): number {
    const tasks = new Set(store.listAskLifecycles().filter(l => l.phase === 'answered').map(l => l.scope_task));
    let n = 0;
    for (const task of tasks)
        n += reconcileTaskAsks(store, task, at);
    return n;
}
