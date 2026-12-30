export const HANDOVER_MIGRATION_SQL = `
CREATE TABLE sessions_v12(
  id TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('master','exec','successor','retired')), title TEXT NOT NULL, cwd TEXT NOT NULL,
  handbook TEXT, status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','closed')), created_at TEXT NOT NULL, closed_at TEXT);
INSERT INTO sessions_v12(id,role,title,cwd,handbook,status,created_at,closed_at) SELECT id,role,title,cwd,handbook,status,created_at,closed_at FROM sessions;
DROP TABLE sessions;
ALTER TABLE sessions_v12 RENAME TO sessions;

CREATE TABLE master_tenures(
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, session_id TEXT NOT NULL, epoch INTEGER NOT NULL,
  started_at TEXT NOT NULL, ended_at TEXT, end_reason TEXT, handover_id TEXT,
  UNIQUE(project_id, epoch));
CREATE UNIQUE INDEX master_tenures_one_active ON master_tenures(project_id) WHERE ended_at IS NULL;
CREATE TRIGGER master_tenures_no_delete BEFORE DELETE ON master_tenures BEGIN SELECT RAISE(ABORT, 'master_tenures is append-only'); END;
CREATE TRIGGER master_tenures_controlled_close BEFORE UPDATE ON master_tenures
WHEN NOT (
  OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL AND NEW.end_reason IS NOT NULL
  AND NEW.id=OLD.id AND NEW.project_id=OLD.project_id AND NEW.session_id=OLD.session_id AND NEW.epoch=OLD.epoch
  AND NEW.started_at=OLD.started_at
)
BEGIN SELECT RAISE(ABORT, 'master_tenures only permits one controlled close'); END;

CREATE TABLE handover_offers(
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, from_session TEXT NOT NULL, from_epoch INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('prepared','draining','committed','cancelled','expired')),
  successor_session TEXT, bound_at TEXT, acked_at TEXT, ack_note TEXT,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, drain_started_at TEXT, drain_token TEXT,
  package_path TEXT NOT NULL, package_sha256 TEXT NOT NULL, snapshot_seq INTEGER NOT NULL DEFAULT 0, snapshot_json TEXT NOT NULL DEFAULT '{}',
  committed_at TEXT, new_epoch INTEGER, ended_by TEXT, end_reason TEXT, ended_at TEXT);
CREATE UNIQUE INDEX handover_offers_one_active ON handover_offers(project_id) WHERE state IN ('prepared','draining');
CREATE INDEX handover_offers_successor ON handover_offers(successor_session, state);

CREATE TABLE handover_events(
  id INTEGER PRIMARY KEY AUTOINCREMENT, offer_id TEXT, project_id TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL,
  from_epoch INTEGER, to_epoch INTEGER, by_session TEXT, by_kind TEXT NOT NULL, data_json TEXT NOT NULL DEFAULT '{}');
CREATE TRIGGER handover_events_no_update BEFORE UPDATE ON handover_events BEGIN SELECT RAISE(ABORT, 'handover_events is append-only'); END;
CREATE TRIGGER handover_events_no_delete BEFORE DELETE ON handover_events BEGIN SELECT RAISE(ABORT, 'handover_events is append-only'); END;

CREATE TABLE handover_outbox(
  id INTEGER PRIMARY KEY AUTOINCREMENT, handover_id TEXT NOT NULL, kind TEXT NOT NULL, payload_json TEXT NOT NULL DEFAULT '{}',
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','done','error')), attempts INTEGER NOT NULL DEFAULT 0,
  next_at_ms INTEGER NOT NULL, last_error TEXT, created_at TEXT NOT NULL, done_at TEXT);
CREATE INDEX handover_outbox_due ON handover_outbox(state, next_at_ms);

ALTER TABLE deliveries ADD COLUMN rerouted_from TEXT;
ALTER TABLE deliveries ADD COLUMN rerouted_at TEXT;
ALTER TABLE deliveries ADD COLUMN rerouted_handover_id TEXT;
`;
export const HANDOVER_READ_TOOLS = new Set(['read', 'glob', 'grep', 'read_mcp_resource', 'list_mcp_resources', 'list_mcp_resource_templates']);
export const HANDOVER_PLUGIN_READ_TOOLS = new Set(['dlp_handover_status', 'dlp_roadmap']);
export const HANDOVER_SUCCESSOR_TOOLS = new Set(['dlp_handover_status', 'dlp_handover_ack', 'dlp_roadmap']);
export function isPureReadTool(name: string): boolean {
    return HANDOVER_READ_TOOLS.has(name) || HANDOVER_PLUGIN_READ_TOOLS.has(name);
}
export function hostToolAllowed(role: 'master' | 'exec' | 'successor' | 'retired' | undefined, phase: 'normal' | 'draining' | 'committed' | undefined, name: string): boolean {
    if (!role)
        return true;
    if (role === 'retired')
        return false;
    if (role === 'successor')
        return HANDOVER_READ_TOOLS.has(name) || HANDOVER_SUCCESSOR_TOOLS.has(name);
    if (role === 'master' && phase === 'draining')
        return HANDOVER_READ_TOOLS.has(name) || HANDOVER_PLUGIN_READ_TOOLS.has(name);
    return true;
}
