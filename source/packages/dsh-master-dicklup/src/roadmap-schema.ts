import type { DatabaseSync } from 'node:sqlite';
export const ROADMAP_OWNER_PROJECT_ID = "";
export const isRoadmapOwnerProject = (projectId: string | null | undefined): boolean => typeof projectId === "string" && projectId.length > 0;

export const ROADMAP_DISABLED_TEXT = "本项目未启用路线图。";

export const ROADMAP_STATES = ['open', 'in_progress', 'waiting', 'paused', 'blocked', 'done', 'dropped'] as const;
export const ROADMAP_PRIORITIES = ['P0', 'P1', 'P2'] as const;
export const ROADMAP_CATEGORIES = ['release', 'governance', 'feature', 'verification', 'debt', 'docs', 'ux'] as const;
export type RoadmapState = typeof ROADMAP_STATES[number];
export type RoadmapPriority = typeof ROADMAP_PRIORITIES[number];
export type RoadmapCategory = typeof ROADMAP_CATEGORIES[number];
export interface RoadmapItemRow {
    id: string;
    title: string;
    category: RoadmapCategory;
    state: RoadmapState;
    priority: RoadmapPriority;
    source: string;
    progress_note: string;
    next_action: string;
    waiting_on: string;
    linked_task: string | null;
    linked_gate: string | null;
    linked_session: string | null;
    evidence_json: string;
    order_key: number;
    snooze_until_ms: number | null;
    muted: number;
    mute_until_ms: number | null;
    revision: number;
    created_at: string;
    updated_at: string;
    created_by: string;
    updated_by: string;
    closed_at: string | null;
    close_reason: string | null;
}
export interface RoadmapEventRow {
    id: number;
    item_id: string | null;
    at: string;
    actor_session: string;
    kind: string;
    revision: number;
    data_json: string;
    dedupe_key: string | null;
}
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
export type Seed = [
    string,
    string,
    RoadmapCategory,
    RoadmapState,
    RoadmapPriority,
    string,
    string,
    string,
    string,
    string | null,
    string | null,
    string | null,
    number,
    string | null
];
export const ROADMAP_SEEDS: Seed[] = [];

export const ROADMAP_MIGRATION_SQL = `
CREATE TABLE roadmap_items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  category TEXT NOT NULL CHECK (category IN ('release','governance','feature','verification','debt','docs','ux')),
  state TEXT NOT NULL CHECK (state IN ('open','in_progress','waiting','paused','blocked','done','dropped')),
  priority TEXT NOT NULL CHECK (priority IN ('P0','P1','P2')),
  source TEXT NOT NULL CHECK (length(trim(source)) > 0),
  progress_note TEXT NOT NULL DEFAULT '',
  next_action TEXT NOT NULL CHECK (length(trim(next_action)) > 0),
  waiting_on TEXT NOT NULL DEFAULT '',
  linked_task TEXT,
  linked_gate TEXT,
  linked_session TEXT,
  evidence_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(evidence_json)),
  order_key INTEGER NOT NULL DEFAULT 0,
  snooze_until_ms INTEGER,
  muted INTEGER NOT NULL DEFAULT 0 CHECK (muted IN (0,1)),
  mute_until_ms INTEGER,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  closed_at TEXT,
  close_reason TEXT,
  CHECK ((state IN ('done','dropped')) = (closed_at IS NOT NULL))
);
CREATE INDEX roadmap_items_queue ON roadmap_items(state, priority, order_key, id);
CREATE INDEX roadmap_items_task ON roadmap_items(linked_task, state);
CREATE TRIGGER roadmap_items_guard BEFORE UPDATE ON roadmap_items
WHEN NEW.id <> OLD.id
  OR NEW.created_at <> OLD.created_at
  OR NEW.created_by <> OLD.created_by
  OR NEW.revision <> OLD.revision + 1
BEGIN SELECT RAISE(ABORT, 'roadmap_items update must bump revision by 1 and keep immutable fields'); END;
CREATE TRIGGER roadmap_items_no_delete BEFORE DELETE ON roadmap_items
BEGIN SELECT RAISE(ABORT, 'roadmap_items rows are never deleted; use done/dropped'); END;

CREATE TABLE roadmap_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT REFERENCES roadmap_items(id),
  at TEXT NOT NULL,
  actor_session TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('created','updated','state_changed','priority_changed','linked','noted','snoozed','muted','unmuted','nudged','reopened','global_muted','global_unmuted')),
  revision INTEGER NOT NULL,
  data_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data_json)),
  dedupe_key TEXT UNIQUE,
  CHECK (
    (item_id IS NOT NULL AND kind NOT IN ('global_muted','global_unmuted'))
    OR (item_id IS NULL AND kind IN ('global_muted','global_unmuted'))
  )
);
CREATE INDEX roadmap_events_item ON roadmap_events(item_id, id);
CREATE TRIGGER roadmap_events_no_update BEFORE UPDATE ON roadmap_events
BEGIN SELECT RAISE(ABORT, 'roadmap_events is append-only'); END;
CREATE TRIGGER roadmap_events_no_delete BEFORE DELETE ON roadmap_events
BEGIN SELECT RAISE(ABORT, 'roadmap_events is append-only'); END;
`;
export const ROADMAP_SEED_SQL = `
${ROADMAP_SEEDS.map(s => {
    const [id, title, category, state, priority, source, progress, next, waiting, task, gate, close, order, closedAt] = s;
    const at = closedAt ?? '2026-12-28 16:12:00';
    const itemSql = `INSERT INTO roadmap_items(id,title,category,state,priority,source,progress_note,next_action,waiting_on,linked_task,linked_gate,evidence_json,order_key,revision,created_at,updated_at,created_by,updated_by,closed_at,close_reason) VALUES(${q(id)},${q(title)},${q(category)},${q(state)},${q(priority)},${q(source)},${q(progress)},${q(next)},${q(waiting)},${task ? q(task) : 'NULL'},${gate ? q(gate) : 'NULL'},'[]',${order},1,${q(at)},${q(at)},'migration','migration',${closedAt ? q(closedAt) : 'NULL'},${close ? q(close) : 'NULL'});`;
    const eventSql = `INSERT INTO roadmap_events(item_id,at,actor_session,kind,revision,data_json) VALUES(${q(id)},${q(at)},'migration','created',1,${q(JSON.stringify({ seeded: true, migration: 'v14' }))});`;
    return itemSql + '\n' + eventSql;
}).join('\n')}
`;
export const ROADMAP_CLEANUP_SQL = `
DROP TRIGGER IF EXISTS roadmap_items_guard;
DROP TRIGGER IF EXISTS roadmap_items_no_delete;
DROP TRIGGER IF EXISTS roadmap_events_no_update;
DROP TRIGGER IF EXISTS roadmap_events_no_delete;
DELETE FROM roadmap_events;
DELETE FROM roadmap_items;
CREATE TRIGGER roadmap_items_guard BEFORE UPDATE ON roadmap_items
WHEN NEW.id <> OLD.id
  OR NEW.created_at <> OLD.created_at
  OR NEW.created_by <> OLD.created_by
  OR NEW.revision <> OLD.revision + 1
BEGIN SELECT RAISE(ABORT, 'roadmap_items update must bump revision by 1 and keep immutable fields'); END;
CREATE TRIGGER roadmap_items_no_delete BEFORE DELETE ON roadmap_items
BEGIN SELECT RAISE(ABORT, 'roadmap_items rows are never deleted; use done/dropped'); END;
CREATE TRIGGER roadmap_events_no_update BEFORE UPDATE ON roadmap_events
BEGIN SELECT RAISE(ABORT, 'roadmap_events is append-only'); END;
CREATE TRIGGER roadmap_events_no_delete BEFORE DELETE ON roadmap_events
BEGIN SELECT RAISE(ABORT, 'roadmap_events is append-only'); END;
DROP TRIGGER IF EXISTS messages_no_delete;
DELETE FROM messages WHERE key LIKE 'roadmap:%';
CREATE TRIGGER messages_no_delete BEFORE DELETE ON messages BEGIN SELECT RAISE(ABORT, 'messages is append-only'); END;
DELETE FROM deliveries WHERE key LIKE 'roadmap:%';
DELETE FROM meta WHERE k = 'roadmap:muted';
`;
export const ROADMAP_CLEANUP_REFUSED_CODE = 'ROADMAP_CLEANUP_REFUSED';
export type RoadmapCleanupSurface = 'roadmap_items' | 'roadmap_events' | 'messages' | 'deliveries' | 'meta';
export interface RoadmapCleanupIssue {
    surface: RoadmapCleanupSurface;
    count: number;
    samples: string[];
}
export interface RoadmapCleanupAudit {
    issues: RoadmapCleanupIssue[];
    tolerated: {
        items: number;
        events: number;
        roadmapMessages: number;
        roadmapDeliveries: number;
        roadmapMeta: number;
    };
}
const SEED_AT_FALLBACK = '2026-12-28 16:12:00';
const SEED_EVENT_DATA_JSON = JSON.stringify({ seeded: true, migration: 'v14' });
const SEED_ITEM_IDS = ROADMAP_SEEDS.map(s => s[0]);
const ROADMAP_SEED_EVENT_KEY = /^roadmap:(RM-0(?:0[1-9]|1[0-7])):rev:1$/;
const MAX_ISSUE_SAMPLES = 3;
function seedAt(s: Seed): string {
    return s[13] ?? SEED_AT_FALLBACK;
}
function expectedSeedItem(s: Seed): Record<string, unknown> {
    const [id, title, category, state, priority, source, progress, next, waiting, task, gate, close, order, closedAt] = s;
    const at = seedAt(s);
    return {
        id, title, category, state, priority, source,
        progress_note: progress, next_action: next, waiting_on: waiting,
        linked_task: task, linked_gate: gate, linked_session: null,
        evidence_json: '[]', order_key: order,
        snooze_until_ms: null, muted: 0, mute_until_ms: null, revision: 1,
        created_at: at, updated_at: at, created_by: 'migration', updated_by: 'migration',
        closed_at: closedAt, close_reason: close,
    };
}
function expectedSeedEvent(s: Seed): Record<string, unknown> {
    return {
        item_id: s[0], at: seedAt(s), actor_session: 'migration', kind: 'created', revision: 1,
        data_json: SEED_EVENT_DATA_JSON, dedupe_key: null,
    };
}
function diffSeedColumns(row: Record<string, unknown>, expected: Record<string, unknown>): string[] {
    return Object.keys(expected).filter(k => row[k] !== expected[k]);
}
export function inspectNonOwnerRoadmapCleanup(db: DatabaseSync): RoadmapCleanupAudit {
    const issues: RoadmapCleanupIssue[] = [];
    const tolerated = { items: 0, events: 0, roadmapMessages: 0, roadmapDeliveries: 0, roadmapMeta: 0 };
    const itemRows = db.prepare('SELECT * FROM roadmap_items ORDER BY id').all() as unknown as Array<Record<string, unknown>>;
    const eventRows = db.prepare('SELECT * FROM roadmap_events ORDER BY id').all() as unknown as Array<Record<string, unknown>>;
    tolerated.items = itemRows.length;
    tolerated.events = eventRows.length;
    if (!(itemRows.length === 0 && eventRows.length === 0)) {
        const expectedItems = new Map(ROADMAP_SEEDS.map(s => [s[0], expectedSeedItem(s)] as const));
        const itemSamples: string[] = [];
        const seenItemIds = new Set<string>();
        let itemBad = 0;
        for (const row of itemRows) {
            const id = typeof row.id === 'string' ? row.id : String(row.id);
            const expected = expectedItems.get(id);
            if (!expected) {
                itemBad++;
                if (itemSamples.length < MAX_ISSUE_SAMPLES)
                    itemSamples.push(`${id}（非种子 item）`);
                continue;
            }
            seenItemIds.add(id);
            const diffs = diffSeedColumns(row, expected);
            if (diffs.length > 0) {
                itemBad++;
                if (itemSamples.length < MAX_ISSUE_SAMPLES)
                    itemSamples.push(`${id}（字段偏离种子：${diffs.join(',')}）`);
            }
        }
        for (const id of SEED_ITEM_IDS) {
            if (!seenItemIds.has(id)) {
                itemBad++;
                if (itemSamples.length < MAX_ISSUE_SAMPLES)
                    itemSamples.push(`${id}（种子缺失）`);
            }
        }
        if (itemBad > 0)
            issues.push({ surface: 'roadmap_items', count: itemBad, samples: itemSamples });
        const expectedEvents = new Map(ROADMAP_SEEDS.map(s => [s[0], expectedSeedEvent(s)] as const));
        const eventSamples: string[] = [];
        const seenEventIds = new Set<string>();
        let eventBad = 0;
        for (const row of eventRows) {
            const id = typeof row.item_id === 'string' ? row.item_id : String(row.item_id);
            const expected = expectedEvents.get(id);
            if (!expected) {
                eventBad++;
                if (eventSamples.length < MAX_ISSUE_SAMPLES)
                    eventSamples.push(`${id}（非种子事件：kind=${String(row.kind)}）`);
                continue;
            }
            const diffs = diffSeedColumns(row, expected);
            if (diffs.length > 0) {
                eventBad++;
                if (eventSamples.length < MAX_ISSUE_SAMPLES)
                    eventSamples.push(`${id}（字段偏离迁移 created 事件：${diffs.join(',')}）`);
                continue;
            }
            if (seenEventIds.has(id)) {
                eventBad++;
                if (eventSamples.length < MAX_ISSUE_SAMPLES)
                    eventSamples.push(`${id}（重复的迁移事件）`);
                continue;
            }
            seenEventIds.add(id);
        }
        for (const id of SEED_ITEM_IDS) {
            if (!seenEventIds.has(id)) {
                eventBad++;
                if (eventSamples.length < MAX_ISSUE_SAMPLES)
                    eventSamples.push(`${id}（迁移 created 事件缺失）`);
            }
        }
        if (eventBad > 0)
            issues.push({ surface: 'roadmap_events', count: eventBad, samples: eventSamples });
    }
    const prefixed = (sql: string, surface: RoadmapCleanupSurface, keyCol: string, accept: (key: string) => boolean): number => {
        const rows = db.prepare(sql).all() as unknown as Array<Record<string, unknown>>;
        let accepted = 0;
        let bad = 0;
        const samples: string[] = [];
        for (const row of rows) {
            const key = String(row[keyCol]);
            if (accept(key)) {
                accepted++;
                continue;
            }
            bad++;
            if (samples.length < MAX_ISSUE_SAMPLES)
                samples.push(key);
        }
        if (bad > 0)
            issues.push({ surface, count: bad, samples });
        return accepted;
    };
    tolerated.roadmapMessages = prefixed("SELECT key FROM messages WHERE key LIKE 'roadmap:%' ORDER BY key", 'messages', 'key', key => ROADMAP_SEED_EVENT_KEY.test(key));
    tolerated.roadmapDeliveries = prefixed("SELECT key FROM deliveries WHERE key LIKE 'roadmap:%' ORDER BY key", 'deliveries', 'key', key => ROADMAP_SEED_EVENT_KEY.test(key));
    tolerated.roadmapMeta = prefixed("SELECT k FROM meta WHERE k LIKE 'roadmap:%' ORDER BY k", 'meta', 'k', key => key === 'roadmap:muted');
    return { issues, tolerated };
}
export function assertNonOwnerRoadmapCleanupSafe(db: DatabaseSync, file: string): RoadmapCleanupAudit {
    const audit = inspectNonOwnerRoadmapCleanup(db);
    if (audit.issues.length > 0)
        throw new RoadmapCleanupRefusedError(file, audit);
    return audit;
}
export class RoadmapCleanupRefusedError extends Error {
    readonly code = ROADMAP_CLEANUP_REFUSED_CODE;
    constructor(readonly file: string, readonly audit: RoadmapCleanupAudit) {
        const summary = audit.issues.map(i => `${i.surface} 检出 ${i.count} 条未知/非种子记录（样例：${i.samples.join('；')}）`).join('；');
        super(`拒绝为非拥有者库执行 v14 路线图清理：${file}；${summary}；事务已回滚，未删除任何 roadmap 行/消息/投递/meta，user_version 未推进`);
        this.name = 'RoadmapCleanupRefusedError';
    }
}
