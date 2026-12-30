import { createHash, randomBytes } from 'node:crypto';
import type { Store } from './store.ts';
import { bjtIso } from './time.ts';
import type { EnqueueInput, EnqueueResult } from './delivery.ts';
export class SpecInputError extends Error {
}
export const SPEC_ID_RE = /^[A-Z][A-Z0-9_-]{1,31}$/;
export const SPEC_BODY_MAX_CHARS = 20000;
export const SPEC_BODY_MAX_BYTES = 65536;
export const SPEC_TITLE_MAX_CHARS = 120;
export const SPEC_CHANGE_NOTE_MAX_CHARS = 2000;
export const SPEC_REASON_MAX_CHARS = 600;
export const SPECS_PER_TASK_MAX = 10;
export const SPEC_LIST_MAX = 50;
export const SPEC_LIST_TEXT_BUDGET = 4000;
export const SPEC_IMPACT_TEXT_BUDGET = 8000;
export const SPEC_IMPACT_DEFAULT_LIMIT = 30;
export const SPEC_IMPACT_MAX_LIMIT = 100;
export const SPEC_NOTIFY_TOKEN_TTL_MS = 10 * 60 * 1000;
export const SPEC_DIFF_MAX_LINES = 1500;
export const SPEC_DIFF_MAX_CELLS = 2000000;
export const SPEC_DIFF_PREVIEW_LINES = 8;
export const SPEC_DIFF_PREVIEW_CLIP = 80;
export const SPEC_MESSAGE_MAX_BYTES = 8000;
export const SPEC_MESSAGE_NOTE_CLIP = 600;
export const SPEC_NOTIFY_PREVIEW_TARGETS = 30;
export const SPEC_NOTIFY_TOKEN_LENGTH = 32;
const END_STATES = new Set(['完成', '取消']);
export interface SpecVersionRow {
    spec_id: string;
    version: number;
    title: string;
    body: string;
    body_sha256: string;
    change_note: string;
    effective_at: string;
    published_at: string;
    published_by: string;
    prev_version: number | null;
}
export interface SpecRef {
    spec: string;
    version: number;
}
export interface SpecBasisItem {
    spec: string;
    version: number;
    title: string;
    latestVersion: number;
    relation: 'current' | 'old';
}
export interface SnapshotSpecBasis {
    state: 'bound' | 'unbound' | 'unrecorded';
    captured: boolean;
    capturedAt: string | null;
    items: SpecBasisItem[];
}
export interface SpecAdoptedItem {
    spec: string;
    version: number;
    title: string;
    latestVersion: number;
    relation: 'current' | 'old';
    via: 'dispatch' | 'upgrade';
    adoptedAt: string;
    adoptedBy: string;
}
export interface SpecAdoptedView {
    tracked: boolean;
    items: SpecAdoptedItem[];
}
export interface DiffSummary {
    available: true;
    baseVersion?: number;
    addedLines: number;
    removedLines: number;
    unchangedLines?: number;
    truncated: boolean;
    preview: string[];
    degraded?: 'coarse';
}
export interface ImpactCounts {
    inFlightAffected: number;
    inFlightAffectedUnnotified: number;
    inFlightCurrent: number;
    concludedOldQualified: number;
    concludedCurrentQualified: number;
    concludedNoSnapshot: number;
}
export interface ImpactInFlightItem {
    task: string;
    title: string;
    state: string;
    gate: string | null;
    owner: string;
    adoptedVersion: number;
    adoptedAt: string;
    adoptedBy: string;
    via: 'dispatch' | 'upgrade';
    notifiedForLatest: boolean;
}
export interface ImpactConcludedItem {
    task: string;
    title: string;
    state: string;
    gate: string | null;
    snapshotId: number | null;
    version?: number;
    adoptedVersion?: number;
    relation: 'old' | 'current' | 'noSnapshot';
}
export interface ImpactInFlightGroup {
    affected: ImpactInFlightItem[];
    current: ImpactInFlightItem[];
    omittedAffected: number;
    omittedCurrent: number;
}
export interface ImpactConcludedGroup {
    oldQualified: ImpactConcludedItem[];
    currentQualified: ImpactConcludedItem[];
    noSnapshot: ImpactConcludedItem[];
    omittedOld: number;
    omittedCurrent: number;
    omittedNoSnapshot: number;
}
export interface ImpactResult {
    format: 'text' | 'json';
    spec: string;
    text?: string;
    latest: {
        version: number;
        title: string;
        effectiveAt: string;
        publishedAt: string;
        publishedBy: string;
        sha256: string;
        prevVersion: number | null;
        changeNote: string;
        diff: DiffSummary | null;
    };
    counts: ImpactCounts;
    groups: {
        inFlight?: ImpactInFlightGroup;
        concluded?: ImpactConcludedGroup;
    };
    truncated: boolean;
    omittedTasks: number;
}
export interface ReadSpecResult {
    text: string;
    spec: string;
    version: number;
    title: string;
    latestVersion: number;
    isLatest: boolean;
    sha256: string;
    prevVersion: number | null;
    effectiveAt: string;
    publishedAt: string;
    publishedBy: string;
    changeNote: string;
    body: string;
    lineCount: number;
}
export interface PublishResult {
    text: string;
    spec: string;
    version: number;
    title: string;
    sha256: string;
    prevVersion: number | null;
    effectiveAt: string;
    publishedAt: string;
    changeNote: string;
}
export interface SpecListItem {
    spec: string;
    latestVersion: number;
    title: string;
    effectiveAt: string;
    publishedAt: string;
    publishedBy: string;
    sha256: string;
    versionCount: number;
    changeNote: string;
}
export interface ListSpecsResult {
    text?: string;
    format: 'text' | 'json';
    total: number;
    shown: number;
    truncated: boolean;
    omitted: number;
    specs: SpecListItem[];
}
export interface NotifyTargetPreview {
    task: string;
    state: string;
    gate: string | null;
    owner: string;
    fromVersion: number;
}
export interface NotifyPreviewResult {
    text: string;
    confirmToken: string;
    expiresAt: string;
    preview: {
        spec: string;
        toVersion: number;
        title: string;
        changeNote: string;
        targets: NotifyTargetPreview[];
    };
}
export interface NotifyConfirmResult {
    text: string;
    notified: number;
    targets: Array<{
        task: string;
        toVersion: number;
        messageKey: string;
        deliveryStatus: 'queued' | 'duplicate';
    }>;
    batchKey: string;
}
export interface SpecsDeps {
    store: Store;
    clock: () => number;
    enqueue: (i: EnqueueInput) => EnqueueResult;
}
interface PendingNotify {
    token: string;
    by: string;
    spec: string;
    toVersion: number;
    targets: Array<{
        task: string;
        fromVersion: number;
    }>;
    expiresAtMs: number;
}
function fail(message: string): never { throw new SpecInputError(message); }
function sha256Hex(text: string): string {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}
function clipChars(s: string, max: number): string {
    return s.length <= max ? s : s.slice(0, Math.max(0, max - 1)) + '…';
}
function charCount(s: string): number { return Array.from(s).length; }
function unknownKeys(a: Record<string, unknown>, allowed: string[], tool: string): void {
    const extra = Object.keys(a).filter(k => !allowed.includes(k));
    if (extra.length)
        fail(`未知参数：${extra.join('、')}（${tool} 只认 ${allowed.join('/')}）`);
}
function requireObject(a: unknown): Record<string, unknown> {
    if (!a || typeof a !== 'object' || Array.isArray(a))
        fail('参数必须是对象');
    return a as Record<string, unknown>;
}
export function validateSpecId(raw: unknown): string {
    if (typeof raw !== 'string')
        fail('参数 spec 必须是字符串（如 PPT-SCRIPT）');
    const id = raw.trim();
    if (!SPEC_ID_RE.test(id))
        fail(`规范编号格式不对：${JSON.stringify(raw)}（要 2–32 位、大写字母开头，只含 A-Z 0-9 _ -，如 PPT-SCRIPT）`);
    return id;
}
export function parseSpecVersion(raw: unknown, label = 'version'): number {
    if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 1)
        fail(`参数 ${label} 必须是 ≥1 的整数（如 2）`);
    return raw;
}
export interface NormalizedPublish {
    spec: string;
    title: string;
    body: string;
    changeNote: string;
    effectiveAtMs?: number;
    sha256: string;
}
export function normalizePublishInput(a: Record<string, unknown>, nowMs: number): NormalizedPublish {
    const spec = validateSpecId(a.spec);
    if (typeof a.title !== 'string' || !a.title.trim())
        fail('参数 title 必须是非空字符串（书名号内的规范标题，如：PPT 演讲稿制作规范）');
    const title = a.title.trim();
    if (charCount(title) > SPEC_TITLE_MAX_CHARS)
        fail(`规范标题太长（${charCount(title)} > ${SPEC_TITLE_MAX_CHARS} 字符）`);
    if (typeof a.body !== 'string' || !a.body.trim())
        fail('参数 body 必须是非空字符串（规范正文，原样保存）');
    const body = a.body;
    if (body.length > SPEC_BODY_MAX_CHARS)
        fail(`规范正文太长（${body.length} > ${SPEC_BODY_MAX_CHARS} 字符）；正文上限就是 ${SPEC_BODY_MAX_CHARS} 字符，请精简后分规范发布`);
    const bytes = Buffer.byteLength(body, 'utf8');
    if (bytes > SPEC_BODY_MAX_BYTES)
        fail(`规范正文 UTF-8 字节数超限（${bytes} > ${SPEC_BODY_MAX_BYTES} 字节，字符数 ${body.length}）；请精简后发布`);
    if (a.changeNote !== undefined && a.changeNote !== null && typeof a.changeNote !== 'string')
        fail('参数 changeNote 必须是字符串');
    const changeNote = typeof a.changeNote === 'string' ? a.changeNote : '';
    if (changeNote.length > SPEC_CHANGE_NOTE_MAX_CHARS)
        fail(`变更说明 changeNote 太长（${changeNote.length} > ${SPEC_CHANGE_NOTE_MAX_CHARS} 字符）`);
    let effectiveAtMs: number | undefined;
    if (a.effectiveAt !== undefined && a.effectiveAt !== null && a.effectiveAt !== '') {
        if (typeof a.effectiveAt !== 'string')
            fail('参数 effectiveAt 必须是 ISO 时间字符串（如 2026-12-25T10:00:00+08:00）');
        const ms = Date.parse(a.effectiveAt.trim());
        if (!Number.isFinite(ms))
            fail(`effectiveAt 不是可解析的时间：${JSON.stringify(a.effectiveAt)}（例：2026-12-25T10:00:00+08:00）`);
        if (ms > nowMs)
            fail(`effectiveAt 不能晚于现在（收到 ${bjtIso(ms)}，现在 ${bjtIso(nowMs)}）；不支持未来排期，到点再发布`);
        effectiveAtMs = ms;
    }
    return { spec, title, body, changeNote, effectiveAtMs, sha256: sha256Hex(body) };
}
export function parseSpecsArg(raw: unknown): SpecRef[] {
    if (raw === undefined)
        return [];
    if (!Array.isArray(raw))
        fail('参数 specs 必须是数组：[{spec:"PPT-SCRIPT", version:2}]');
    if (raw.length > SPECS_PER_TASK_MAX)
        fail(`一次派活最多绑定 ${SPECS_PER_TASK_MAX} 份规范（现在 ${raw.length} 项）`);
    const seen = new Set<string>();
    const out: SpecRef[] = [];
    raw.forEach((item, i) => {
        if (!item || typeof item !== 'object' || Array.isArray(item))
            fail(`specs[${i}] 必须是 {"spec":"规范编号","version":正整数}`);
        const o = item as Record<string, unknown>;
        const extra = Object.keys(o).filter(k => k !== 'spec' && k !== 'version');
        if (extra.length)
            fail(`specs[${i}] 有未知字段：${extra.join('、')}（只认 spec 和 version）`);
        if (o.spec === undefined)
            fail(`specs[${i}] 缺少 spec`);
        if (o.version === undefined)
            fail(`specs[${i}] 缺少 version`);
        const spec = validateSpecId(o.spec);
        const version = parseSpecVersion(o.version, `specs[${i}].version`);
        if (seen.has(spec))
            fail(`specs 里规范 ${spec} 重复了；同一规范只写一次`);
        seen.add(spec);
        out.push({ spec, version });
    });
    return out;
}
export function formatSpecRef(spec: string, version: number): string { return `${spec}@v${version}`; }
export function splitSpecLines(body: string): string[] {
    const lines = body.replace(/\r\n/g, '\n').split('\n');
    if (lines.length && lines[lines.length - 1] === '')
        lines.pop();
    return lines;
}
export function diffSpecBodies(oldBody: string, newBody: string): DiffSummary {
    const a = splitSpecLines(oldBody);
    const b = splitSpecLines(newBody);
    const m = a.length, n = b.length;
    if (m > SPEC_DIFF_MAX_LINES || n > SPEC_DIFF_MAX_LINES || m * n > SPEC_DIFF_MAX_CELLS) {
        let p = 0;
        while (p < m && p < n && a[p] === b[p])
            p++;
        let s = 0;
        while (s < m - p && s < n - p && a[m - 1 - s] === b[n - 1 - s])
            s++;
        const oldMid = a.slice(p, m - s);
        const newMid = b.slice(p, n - s);
        const preview: string[] = [];
        for (const line of oldMid.slice(0, 4))
            preview.push('- ' + clipChars(line, SPEC_DIFF_PREVIEW_CLIP));
        for (const line of newMid.slice(0, 4))
            preview.push('+ ' + clipChars(line, SPEC_DIFF_PREVIEW_CLIP));
        return { available: true, addedLines: newMid.length, removedLines: oldMid.length, unchangedLines: p + s, truncated: true, preview, degraded: 'coarse' };
    }
    const W = n + 1;
    const dp = new Int32Array((m + 1) * W);
    for (let i = m - 1; i >= 0; i--) {
        for (let j = n - 1; j >= 0; j--) {
            dp[i * W + j] = a[i] === b[j] ? dp[(i + 1) * W + j + 1]! + 1 : Math.max(dp[(i + 1) * W + j]!, dp[i * W + j + 1]!);
        }
    }
    type Edit = {
        kind: 'same' | 'add' | 'del';
        line: string;
    };
    const edits: Edit[] = [];
    let i = 0, j = 0;
    while (i < m && j < n) {
        if (a[i] === b[j]) {
            edits.push({ kind: 'same', line: a[i]! });
            i++;
            j++;
        }
        else if (dp[i * W + j + 1]! >= dp[(i + 1) * W + j]!) {
            edits.push({ kind: 'add', line: b[j]! });
            j++;
        }
        else {
            edits.push({ kind: 'del', line: a[i]! });
            i++;
        }
    }
    while (i < m) {
        edits.push({ kind: 'del', line: a[i]! });
        i++;
    }
    while (j < n) {
        edits.push({ kind: 'add', line: b[j]! });
        j++;
    }
    let added = 0, removed = 0, same = 0;
    const preview: string[] = [];
    for (const e of edits) {
        if (e.kind === 'same') {
            same++;
            continue;
        }
        if (e.kind === 'add')
            added++;
        else
            removed++;
        if (preview.length < SPEC_DIFF_PREVIEW_LINES)
            preview.push((e.kind === 'add' ? '+ ' : '- ') + clipChars(e.line, SPEC_DIFF_PREVIEW_CLIP));
    }
    return { available: true, addedLines: added, removedLines: removed, unchangedLines: same, truncated: false, preview };
}
function clipChangeNote(note: string, version: number): string {
    if (note.length <= SPEC_MESSAGE_NOTE_CLIP)
        return note || '（无）';
    return note.slice(0, SPEC_MESSAGE_NOTE_CLIP) + `…（全文见 dlp_spec_read version:${version}）`;
}
function assertMessageBytes(text: string): void {
    const bytes = Buffer.byteLength(text, 'utf8') + 200;
    if (bytes > SPEC_MESSAGE_MAX_BYTES)
        throw new Error(`规范消息超过内部上限 ${SPEC_MESSAGE_MAX_BYTES} 字节（估 ${bytes}）；不应发生`);
}
export function buildUpgradeMessage(ctx: {
    task: string;
    gate?: string | null;
    spec: string;
    fromVersion: number;
    toVersion: number;
    reason: string;
    title: string;
    effectiveAt: string;
    changeNote: string;
}): string {
    const text = [
        `规范依据变更：任务 ${ctx.task}${ctx.gate ? `（闸门 ${ctx.gate}）` : ''}的共享作业规范已由总管从 ${ctx.spec}@v${ctx.fromVersion} 升级到 ${ctx.spec}@v${ctx.toVersion}（正式变更，验收按新版）。`,
        `原因：${ctx.reason}`,
        `新版标题：《${ctx.title}》（生效 ${ctx.effectiveAt}）`,
        `变更说明：${clipChangeNote(ctx.changeNote, ctx.toVersion)}`,
        `请用 dlp_spec_read({spec:"${ctx.spec}", version:${ctx.toVersion}}) 读取新版正文，并按新版继续交付/自检；已完成的旧版内容请对照新版确认是否需要补正。旧版仍可读（version:${ctx.fromVersion}），但本任务的验收依据已改为 v${ctx.toVersion}。`,
    ].join('\n');
    assertMessageBytes(text);
    return text;
}
export function buildNotifyMessage(ctx: {
    task: string;
    spec: string;
    fromVersion: number;
    toVersion: number;
    title: string;
    changeNote: string;
    diff: DiffSummary | null;
}): string {
    const diffLine = ctx.diff
        ? `新增 +${ctx.diff.addedLines} 行 / 删除 -${ctx.diff.removedLines} 行（详见 dlp_spec_impact / dlp_spec_read）`
        : '首版，无前版可比';
    const text = [
        `规范新版提示（仅通知，不是升级，也不是验收）：共享规范 ${ctx.spec} 已发布新版 v${ctx.toVersion}《${ctx.title}》。`,
        `变更说明：${clipChangeNote(ctx.changeNote, ctx.toVersion)}`,
        `差异摘要：${diffLine}`,
        `你的任务 ${ctx.task} 当前采用 v${ctx.fromVersion}，验收仍按 v${ctx.fromVersion}；是否升级由总管另行确认（dlp_spec_upgrade）。在你收到正式升级前继续按 v${ctx.fromVersion} 交付。可先用 dlp_spec_read({spec:"${ctx.spec}", version:${ctx.toVersion}}) 了解新版正文。`,
    ].join('\n');
    assertMessageBytes(text);
    return text;
}
const APPEND_ONLY_TABLES = ['spec_versions', 'task_spec_marks', 'task_spec_bindings', 'ledger_snapshot_specs', 'ledger_snapshot_spec_state', 'spec_notifications'] as const;
function appendOnlyTriggers(): string {
    return APPEND_ONLY_TABLES.flatMap(t => [
        `CREATE TRIGGER ${t}_no_update BEFORE UPDATE ON ${t}\nBEGIN SELECT RAISE(ABORT, '${t} 只追加，不能改'); END;`,
        `CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t}\nBEGIN SELECT RAISE(ABORT, '${t} 只追加，不能删'); END;`,
    ]).join('\n');
}
export const SPECS_MIGRATION_SQL = `
CREATE TABLE spec_versions (
  spec_id       TEXT    NOT NULL,
  version       INTEGER NOT NULL CHECK (version >= 1),
  title         TEXT    NOT NULL,
  body          TEXT    NOT NULL,
  body_sha256   TEXT    NOT NULL,
  change_note   TEXT    NOT NULL DEFAULT '',
  effective_at  TEXT    NOT NULL,
  published_at  TEXT    NOT NULL,
  published_by  TEXT    NOT NULL,
  prev_version  INTEGER,
  PRIMARY KEY (spec_id, version),
  CHECK ((version = 1 AND prev_version IS NULL) OR (version > 1 AND prev_version = version - 1)),
  FOREIGN KEY (spec_id, prev_version) REFERENCES spec_versions(spec_id, version)
);
CREATE TABLE task_spec_marks (
  task       TEXT NOT NULL PRIMARY KEY REFERENCES tasks(id),
  marked_at  TEXT NOT NULL,
  marked_by  TEXT NOT NULL
);
CREATE TABLE task_spec_bindings (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  task     TEXT    NOT NULL REFERENCES tasks(id),
  spec_id  TEXT    NOT NULL,
  version  INTEGER NOT NULL,
  action   TEXT    NOT NULL CHECK (action IN ('dispatch','upgrade')),
  at       TEXT    NOT NULL,
  by       TEXT    NOT NULL,
  reason   TEXT,
  UNIQUE (task, spec_id, version),
  FOREIGN KEY (spec_id, version) REFERENCES spec_versions(spec_id, version),
  CHECK ((action = 'dispatch' AND reason IS NULL) OR (action = 'upgrade' AND reason IS NOT NULL AND length(reason) > 0))
);
CREATE INDEX idx_spec_bindings_spec ON task_spec_bindings(spec_id, version);
CREATE INDEX idx_spec_bindings_task ON task_spec_bindings(task, spec_id);
CREATE TABLE ledger_snapshot_specs (
  snapshot_id INTEGER NOT NULL REFERENCES ledger_snapshots(id),
  spec_id     TEXT    NOT NULL,
  version     INTEGER NOT NULL,
  PRIMARY KEY (snapshot_id, spec_id),
  FOREIGN KEY (spec_id, version) REFERENCES spec_versions(spec_id, version)
);
CREATE INDEX idx_snapshot_specs_spec ON ledger_snapshot_specs(spec_id, version);
CREATE TABLE ledger_snapshot_spec_state (
  snapshot_id INTEGER NOT NULL PRIMARY KEY REFERENCES ledger_snapshots(id),
  state       TEXT    NOT NULL CHECK (state IN ('bound','unbound','unrecorded')),
  captured_at TEXT    NOT NULL
);
CREATE TABLE spec_notifications (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  task            TEXT    NOT NULL REFERENCES tasks(id),
  spec_id         TEXT    NOT NULL,
  from_version    INTEGER NOT NULL,
  to_version      INTEGER NOT NULL,
  to_session      TEXT    NOT NULL,
  message_key     TEXT    NOT NULL,
  delivery_status TEXT    NOT NULL CHECK (delivery_status IN ('queued','duplicate')),
  notified_by     TEXT    NOT NULL,
  notified_at     TEXT    NOT NULL,
  UNIQUE (task, spec_id, to_version),
  FOREIGN KEY (spec_id, to_version) REFERENCES spec_versions(spec_id, version)
);
CREATE INDEX idx_spec_notifications_spec ON spec_notifications(spec_id, to_version, task);
${appendOnlyTriggers()}
`;
export class Specs {
    private readonly pending = new Map<string, PendingNotify>();
    constructor(private readonly deps: SpecsDeps) { }
    private get store(): Store { return this.deps.store; }
    private get clock(): () => number { return this.deps.clock; }
    private latestRow(spec: string): SpecVersionRow | undefined {
        return this.store.db.prepare('SELECT * FROM spec_versions WHERE spec_id = ? ORDER BY version DESC LIMIT 1').get(spec) as unknown as SpecVersionRow | undefined;
    }
    private latestVersion(spec: string): number | undefined {
        const r = this.store.db.prepare('SELECT MAX(version) AS v FROM spec_versions WHERE spec_id = ?').get(spec) as {
            v: number | null;
        } | undefined;
        return r && r.v !== null && r.v !== undefined ? Number(r.v) : undefined;
    }
    private versionRow(spec: string, version: number): SpecVersionRow | undefined {
        return this.store.db.prepare('SELECT * FROM spec_versions WHERE spec_id = ? AND version = ?').get(spec, version) as unknown as SpecVersionRow | undefined;
    }
    private requireVersion(spec: string, version: number | undefined, forExec: boolean): {
        row: SpecVersionRow;
        latest: number;
    } {
        const latest = this.latestVersion(spec);
        if (latest === undefined)
            fail(`规范 ${spec} 不存在（还没有发布任何版本；用 dlp_spec_list 查看现有规范）`);
        if (version === undefined) {
            if (forExec)
                fail(`成员读取规范必须带 version（如 {spec:"${spec}", version:${latest}}）——只能读明确被分配的版本，不要默认最新`);
            const row = this.versionRow(spec, latest);
            if (!row)
                fail(`规范 ${spec} 也没有 v${latest} 的版本行`);
            return { row, latest };
        }
        const row = this.versionRow(spec, version);
        if (!row)
            fail(`规范 ${spec} 没有 v${version}（现有 v1..v${latest}）`);
        return { row, latest };
    }
    publish(raw: Record<string, unknown>, by: string): PublishResult {
        const a = requireObject(raw);
        unknownKeys(a, ['spec', 'title', 'body', 'changeNote', 'effectiveAt'], 'dlp_spec_publish');
        const now = this.clock();
        const nowIso = bjtIso(now);
        const n = normalizePublishInput(a, now);
        return this.store.tx(() => {
            const prev = this.latestVersion(n.spec) ?? 0;
            if (prev >= 1 && n.changeNote.trim() === '') {
                fail(`工具错误：规范 ${n.spec} 已有 v${prev}，发布新版必须写 changeNote（一句话说清与上一版的关键变化）`);
            }
            const version = prev + 1;
            const effectiveAt = n.effectiveAtMs === undefined ? nowIso : bjtIso(n.effectiveAtMs);
            const prevVersion = prev === 0 ? null : prev;
            this.store.db.prepare(`INSERT INTO spec_versions(spec_id, version, title, body, body_sha256, change_note, effective_at, published_at, published_by, prev_version)
        VALUES (?,?,?,?,?,?,?,?,?,?)`).run(n.spec, version, n.title, n.body, n.sha256, n.changeNote, effectiveAt, nowIso, by, prevVersion);
            this.store.addEvent({ at: nowIso, type: 'spec/version-published', data: { by, spec: n.spec, version, title: n.title, sha256: n.sha256, prevVersion, effectiveAt, changeNote: n.changeNote } });
            const text = `已发布共享规范 ${n.spec}@v${version}《${n.title}》（${prevVersion === null ? '首版' : `替代 v${prevVersion}`}；生效 ${effectiveAt}；sha256 ${n.sha256}）。发布不会自动通知任务；升版影响面用 dlp_spec_impact，提示负责人用 dlp_spec_notify。`;
            return { text, spec: n.spec, version, title: n.title, sha256: n.sha256, prevVersion, effectiveAt, publishedAt: nowIso, changeNote: n.changeNote };
        });
    }
    read(raw: Record<string, unknown>, callerIsMaster: boolean): ReadSpecResult {
        const a = requireObject(raw);
        unknownKeys(a, ['spec', 'version'], 'dlp_spec_read');
        if (a.spec === undefined)
            fail('缺少参数 spec');
        const spec = validateSpecId(a.spec);
        let version: number | undefined;
        if (a.version !== undefined)
            version = parseSpecVersion(a.version, 'version');
        const { row, latest } = this.requireVersion(spec, version, !callerIsMaster);
        const v = row.version;
        const isLatest = v === latest;
        const lineCount = row.body.split('\n').length;
        const text = [
            `规范 ${spec} · v${v}《${row.title}》（${isLatest ? `现行 v${v}，isLatest=true` : `现行 v${latest}，isLatest=false`}）`,
            `生效：${row.effective_at} · 发布：${row.published_at} · 发布者：${row.published_by}`,
            `sha256：${row.body_sha256} · 前版：${row.prev_version === null ? '无' : `v${row.prev_version}`} · 变更说明：${row.change_note || '（无）'}`,
            `────────── 正文（原样，共 ${lineCount} 行）──────────`,
            row.body,
        ].join('\n');
        return {
            text, spec, version: v, title: row.title, latestVersion: latest, isLatest, sha256: row.body_sha256,
            prevVersion: row.prev_version, effectiveAt: row.effective_at, publishedAt: row.published_at,
            publishedBy: row.published_by, changeNote: row.change_note, body: row.body, lineCount,
        };
    }
    list(raw: Record<string, unknown> = {}): ListSpecsResult {
        const a = requireObject(raw);
        unknownKeys(a, ['format'], 'dlp_spec_list');
        const format = a.format === undefined ? 'text' : a.format;
        if (format !== 'text' && format !== 'json')
            fail(`format 只认 text 或 json（收到 ${JSON.stringify(a.format)}）`);
        const rows = this.store.db.prepare('SELECT * FROM spec_versions ORDER BY spec_id ASC, version ASC').all() as unknown as SpecVersionRow[];
        const map = new Map<string, {
            latest: SpecVersionRow;
            count: number;
        }>();
        for (const r of rows) {
            const cur = map.get(r.spec_id);
            if (!cur || r.version > cur.latest.version)
                map.set(r.spec_id, { latest: r, count: (cur?.count ?? 0) + 1 });
            else
                cur.count++;
        }
        const all: SpecListItem[] = [...map.values()].map(({ latest: r, count }) => ({
            spec: r.spec_id, latestVersion: r.version, title: r.title, effectiveAt: r.effective_at,
            publishedAt: r.published_at, publishedBy: r.published_by, sha256: r.body_sha256, versionCount: count,
            changeNote: clipChars(r.change_note || '', 120),
        }));
        const total = all.length;
        if (format === 'json') {
            const specs = all.slice(0, SPEC_LIST_MAX);
            const omitted = total - specs.length;
            return { format: 'json', total, shown: specs.length, truncated: omitted > 0, omitted, specs };
        }
        if (!total) {
            return { format: 'text', text: '还没有共享作业规范（用 dlp_spec_publish 发布 v1）。', total: 0, shown: 0, truncated: false, omitted: 0, specs: [] };
        }
        const header = `共享作业规范（共 ${total} 个；显示 {shown} 个）`;
        let text = header.replace('{shown}', '0');
        let shown = 0;
        const tailReserve = 120;
        for (const s of all) {
            if (shown >= SPEC_LIST_MAX)
                break;
            const line = `\n- ${s.spec}  v${s.latestVersion}《${clipChars(s.title, 60)}》· 生效 ${s.effectiveAt} · 发布 ${s.publishedAt} · by ${s.publishedBy} · sha256 ${s.sha256.slice(0, 12)}… · 共 ${s.versionCount} 版 · 摘要：${s.changeNote || '（无）'}`;
            if (text.length + line.length + tailReserve > SPEC_LIST_TEXT_BUDGET)
                break;
            text += line;
            shown++;
        }
        const omitted = total - shown;
        text = text.replace('显示 0 个', `显示 ${shown} 个`);
        if (omitted > 0)
            text += `\n…另有 ${omitted} 个未显示（共 ${total} 个；用 dlp_spec_read 读指定规范，或用 format=json 看前 ${SPEC_LIST_MAX} 项）`;
        return { format: 'text', text, total, shown, truncated: omitted > 0, omitted, specs: all.slice(0, shown) };
    }
    precheckDispatch(task: string, rawSpecs: unknown): SpecRef[] {
        const refs = parseSpecsArg(rawSpecs);
        const existing = this.adoptionFor(task);
        for (const ref of refs) {
            const latest = this.latestVersion(ref.spec);
            if (latest === undefined)
                fail(`规范 ${ref.spec} 不存在（还没有发布任何版本）；先用 dlp_spec_publish 发布`);
            const row = this.versionRow(ref.spec, ref.version);
            if (!row)
                fail(`规范 ${ref.spec}@v${ref.version} 不存在（现行：v${latest}）`);
            const cur = existing.items.find(i => i.spec === ref.spec);
            if (cur && cur.version !== ref.version) {
                fail(`任务 ${task} 已采用 ${ref.spec}@v${cur.version}，dlp_dispatch 不能把它改成 v${ref.version}；在途升版请用 dlp_spec_upgrade，并在理由里写明原因`);
            }
        }
        return refs;
    }
    effectiveRefsForMessage(task: string, refs: SpecRef[]): Array<{
        spec: string;
        version: number;
        title: string;
    }> {
        const ad = this.adoptionFor(task);
        const out = new Map<string, {
            spec: string;
            version: number;
            title: string;
        }>();
        for (const i of ad.items)
            out.set(i.spec, { spec: i.spec, version: i.version, title: i.title });
        for (const r of refs) {
            if (!out.has(r.spec)) {
                const row = this.versionRow(r.spec, r.version);
                out.set(r.spec, { spec: r.spec, version: r.version, title: row?.title ?? '' });
            }
        }
        return [...out.values()].sort((x, y) => x.spec < y.spec ? -1 : x.spec > y.spec ? 1 : 0);
    }
    bindOnDispatch(task: string, refs: SpecRef[], by: string, at: string): void {
        this.store.db.prepare('INSERT OR IGNORE INTO task_spec_marks(task, marked_at, marked_by) VALUES (?,?,?)').run(task, at, by);
        for (const r of refs) {
            const exists = this.store.db.prepare('SELECT 1 AS x FROM task_spec_bindings WHERE task = ? AND spec_id = ? AND version = ?').get(task, r.spec, r.version);
            if (exists)
                continue;
            this.store.db.prepare(`INSERT INTO task_spec_bindings(task, spec_id, version, action, at, by, reason) VALUES (?,?,?,?,?,?,NULL)`)
                .run(task, r.spec, r.version, 'dispatch', at, by);
        }
    }
    adoptionFor(task: string): SpecAdoptedView {
        const marked = this.store.db.prepare('SELECT 1 AS x FROM task_spec_marks WHERE task = ?').get(task);
        if (!marked)
            return { tracked: false, items: [] };
        const rows = this.store.db.prepare(`
      SELECT b.spec_id, b.version, b.action, b.at, b.by, v.title,
             (SELECT MAX(version) FROM spec_versions v2 WHERE v2.spec_id = b.spec_id) AS latest
      FROM task_spec_bindings b
      JOIN spec_versions v ON v.spec_id = b.spec_id AND v.version = b.version
      WHERE b.task = ? AND b.version = (SELECT MAX(b2.version) FROM task_spec_bindings b2 WHERE b2.task = b.task AND b2.spec_id = b.spec_id)
      ORDER BY b.spec_id ASC
    `).all(task) as unknown as Array<{
            spec_id: string;
            version: number;
            action: 'dispatch' | 'upgrade';
            at: string;
            by: string;
            title: string;
            latest: number;
        }>;
        const items: SpecAdoptedItem[] = rows.map(r => ({
            spec: r.spec_id, version: Number(r.version), title: r.title, latestVersion: Number(r.latest),
            relation: Number(r.version) === Number(r.latest) ? 'current' : 'old', via: r.action, adoptedAt: r.at, adoptedBy: r.by,
        }));
        return { tracked: true, items };
    }
    upgrade(raw: Record<string, unknown>, by: string): {
        text: string;
        task: string;
        spec: string;
        fromVersion: number;
        toVersion: number;
        messageKey: string;
        messageStatus: 'queued' | 'duplicate';
        at: string;
    } {
        const a = requireObject(raw);
        unknownKeys(a, ['task', 'spec', 'toVersion', 'reason'], 'dlp_spec_upgrade');
        if (typeof a.task !== 'string' || !a.task.trim())
            fail('缺少参数 task（任务 ID，如 T123）');
        const task = a.task.trim();
        const spec = validateSpecId(a.spec);
        if (a.toVersion === undefined)
            fail('缺少参数 toVersion（目标版本号，正整数）');
        const toVersion = parseSpecVersion(a.toVersion, 'toVersion');
        if (typeof a.reason !== 'string')
            fail('缺少参数 reason（为什么升到新版，非空 ≤600 字）');
        const reason = a.reason.trim();
        const t = this.store.getTask(task);
        if (!t)
            fail(`没有任务 ${task}`);
        if (END_STATES.has(t.state))
            fail(`任务 ${task} 已结案（${t.state}），不能升级规范（验收依据已定格，要改只能新任务重新采用新版）`);
        const ad = this.adoptionFor(task);
        const cur = ad.items.find(i => i.spec === spec);
        if (!cur)
            fail(`任务 ${task} 没有采用规范 ${spec}；规范只能在 dlp_dispatch 时首次采用，不能用升级接口补绑`);
        const target = this.versionRow(spec, toVersion);
        if (!target) {
            const latest = this.latestVersion(spec);
            fail(`规范 ${spec} 没有 v${toVersion}（现有 v1..v${latest ?? 0}）`);
        }
        if (toVersion === cur.version)
            fail(`已是 v${cur.version}，无需升级`);
        if (toVersion < cur.version)
            fail(`不支持降级（当前 v${cur.version}，目标 v${toVersion}）；如确需旧标准请新任务采用旧版`);
        if (!reason)
            fail('升级原因 reason 不能为空（写清为什么升到新版）');
        if (charCount(reason) > SPEC_REASON_MAX_CHARS)
            fail(`升级原因太长（${charCount(reason)} > ${SPEC_REASON_MAX_CHARS} 字）`);
        const fromVersion = cur.version;
        return this.store.tx(() => {
            const now = this.clock();
            const at = bjtIso(now);
            this.store.db.prepare(`INSERT INTO task_spec_bindings(task, spec_id, version, action, at, by, reason) VALUES (?,?,?,'upgrade',?,?,?)`)
                .run(task, spec, toVersion, at, by, reason);
            const text = buildUpgradeMessage({ task, gate: t.gate, spec, fromVersion, toVersion, reason, title: target.title, effectiveAt: target.effective_at, changeNote: target.change_note });
            const key = `spec-upgrade:${task}:${spec}:v${toVersion}`;
            const r = this.deps.enqueue({ key, from: by, to: t.owner, task, mode: 'followup', text, summary: `规范升级：${spec}@v${fromVersion}→v${toVersion}`, label: '规范升级' });
            this.store.addEvent({ at, task, session: t.owner, type: 'task/spec-upgraded', data: { by, spec, fromVersion, toVersion, reason, messageKey: key, messageStatus: r.status } });
            return {
                text: `已把任务 ${task} 的规范 ${spec} 从 v${fromVersion} 升级到 v${toVersion}，并通知负责人 ${t.owner}（消息 ${r.status}）。这是正式验收依据变更；仅提示请用 dlp_spec_notify。`,
                task, spec, fromVersion, toVersion, messageKey: key, messageStatus: r.status, at,
            };
        });
    }
    captureSnapshot(input: {
        task: string;
        snapshotId: number;
        at: string;
    }): void {
        const { task, snapshotId, at } = input;
        const exists = this.store.db.prepare('SELECT 1 AS x FROM ledger_snapshot_spec_state WHERE snapshot_id = ?').get(snapshotId);
        if (exists)
            return;
        const marked = !!this.store.db.prepare('SELECT 1 AS x FROM task_spec_marks WHERE task = ?').get(task);
        const ad = this.adoptionFor(task);
        const state: 'bound' | 'unbound' | 'unrecorded' = !marked ? 'unrecorded' : ad.items.length ? 'bound' : 'unbound';
        this.store.db.prepare('INSERT INTO ledger_snapshot_spec_state(snapshot_id, state, captured_at) VALUES (?,?,?)').run(snapshotId, state, at);
        if (state === 'bound') {
            for (const item of ad.items) {
                this.store.db.prepare('INSERT INTO ledger_snapshot_specs(snapshot_id, spec_id, version) VALUES (?,?,?)').run(snapshotId, item.spec, item.version);
            }
        }
    }
    basisForSnapshot(snapshotId: number): SnapshotSpecBasis {
        const st = this.store.db.prepare('SELECT * FROM ledger_snapshot_spec_state WHERE snapshot_id = ?').get(snapshotId) as {
            state: 'bound' | 'unbound' | 'unrecorded';
            captured_at: string;
        } | undefined;
        if (!st)
            return { state: 'unrecorded', captured: false, capturedAt: null, items: [] };
        const rows = this.store.db.prepare(`
      SELECT sp.spec_id, sp.version, v.title,
             (SELECT MAX(version) FROM spec_versions v2 WHERE v2.spec_id = sp.spec_id) AS latest
      FROM ledger_snapshot_specs sp
      JOIN spec_versions v ON v.spec_id = sp.spec_id AND v.version = sp.version
      WHERE sp.snapshot_id = ? ORDER BY sp.spec_id ASC
    `).all(snapshotId) as unknown as Array<{
            spec_id: string;
            version: number;
            title: string;
            latest: number;
        }>;
        const items: SpecBasisItem[] = st.state === 'bound' ? rows.map(r => ({
            spec: r.spec_id, version: Number(r.version), title: r.title, latestVersion: Number(r.latest),
            relation: Number(r.version) === Number(r.latest) ? 'current' : 'old',
        })) : [];
        return { state: st.state, captured: true, capturedAt: st.captured_at, items };
    }
    impact(raw: Record<string, unknown>): ImpactResult {
        const a = requireObject(raw);
        unknownKeys(a, ['spec', 'scope', 'format', 'limit'], 'dlp_spec_impact');
        if (a.spec === undefined)
            fail('缺少参数 spec');
        const spec = validateSpecId(a.spec);
        const scope = a.scope === undefined ? 'all' : a.scope;
        if (scope !== 'all' && scope !== 'inFlight' && scope !== 'concluded')
            fail(`scope 只认 all/inFlight/concluded（收到 ${JSON.stringify(a.scope)}）`);
        const format = a.format === undefined ? 'text' : a.format;
        if (format !== 'text' && format !== 'json')
            fail(`format 只认 text 或 json（收到 ${JSON.stringify(a.format)}）`);
        let limit = SPEC_IMPACT_DEFAULT_LIMIT;
        if (a.limit !== undefined) {
            if (typeof a.limit !== 'number' || !Number.isInteger(a.limit) || a.limit < 1 || a.limit > SPEC_IMPACT_MAX_LIMIT)
                fail(`limit 必须是 1..${SPEC_IMPACT_MAX_LIMIT} 的整数（收到 ${JSON.stringify(a.limit)}）`);
            limit = a.limit;
        }
        const latest = this.latestRow(spec);
        if (!latest)
            fail(`规范 ${spec} 不存在（还没有发布任何版本）`);
        const prev = latest.prev_version === null ? undefined : this.versionRow(spec, latest.prev_version);
        let diff: DiffSummary | null = null;
        if (prev)
            diff = { ...diffSpecBodies(prev.body, latest.body), baseVersion: prev.version };
        const nowIso = bjtIso(this.clock());
        type BindRow = {
            task: string;
            spec_id: string;
            version: number;
            action: 'dispatch' | 'upgrade';
            at: string;
            by: string;
        };
        const binds = this.store.db.prepare('SELECT task, spec_id, version, action, at, by FROM task_spec_bindings WHERE spec_id = ? ORDER BY id ASC').all(spec) as unknown as BindRow[];
        const adopted = new Map<string, {
            version: number;
            at: string;
            by: string;
            action: 'dispatch' | 'upgrade';
        }>();
        for (const b of binds) {
            const cur = adopted.get(b.task);
            if (!cur || b.version > cur.version)
                adopted.set(b.task, { version: Number(b.version), at: b.at, by: b.by, action: b.action });
        }
        const snapRows = this.store.db.prepare(`
      SELECT s.task AS task, sp.version AS version, sp.snapshot_id AS snapshot_id
      FROM ledger_snapshots s
      JOIN ledger_snapshot_specs sp ON sp.snapshot_id = s.id
      JOIN ledger_snapshot_spec_state st ON st.snapshot_id = s.id
      WHERE s.state = 'current' AND sp.spec_id = ?
      ORDER BY s.task ASC, sp.snapshot_id ASC
    `).all(spec) as unknown as Array<{
            task: string;
            version: number;
            snapshot_id: number;
        }>;
        const snapByTask = new Map<string, {
            version: number;
            snapshotId: number;
        }>();
        for (const s of snapRows)
            snapByTask.set(s.task, { version: Number(s.version), snapshotId: Number(s.snapshot_id) });
        const notified = new Set<string>((this.store.db.prepare('SELECT task FROM spec_notifications WHERE spec_id = ? AND to_version = ?').all(spec, latest.version) as unknown as Array<{
            task: string;
        }>).map(r => r.task));
        const affected: ImpactInFlightItem[] = [];
        const inCurrent: ImpactInFlightItem[] = [];
        const oldQualified: ImpactConcludedItem[] = [];
        const currentQualified: ImpactConcludedItem[] = [];
        const noSnapshot: ImpactConcludedItem[] = [];
        const latestV = Number(latest.version);
        for (const t of this.store.listTasks()) {
            const ad = adopted.get(t.id);
            const ended = END_STATES.has(t.state);
            const base = { task: t.id, title: clipChars(t.title, 60), state: t.state, gate: t.gate ?? null };
            if (!ended) {
                if (!ad)
                    continue;
                const item: ImpactInFlightItem = {
                    ...base, owner: t.owner, adoptedVersion: ad.version, adoptedAt: ad.at, adoptedBy: ad.by, via: ad.action,
                    notifiedForLatest: ad.version < latestV ? notified.has(t.id) : false,
                };
                if (ad.version < latestV)
                    affected.push(item);
                else
                    inCurrent.push(item);
            }
            else {
                const snap = snapByTask.get(t.id);
                if (snap) {
                    const item: ImpactConcludedItem = {
                        ...base, snapshotId: snap.snapshotId, version: snap.version,
                        ...(ad ? { adoptedVersion: ad.version } : {}),
                        relation: snap.version < latestV ? 'old' : 'current',
                    };
                    if (snap.version < latestV)
                        oldQualified.push(item);
                    else
                        currentQualified.push(item);
                }
                else if (ad) {
                    noSnapshot.push({ ...base, snapshotId: null, adoptedVersion: ad.version, relation: 'noSnapshot' });
                }
            }
        }
        affected.sort((x, y) => x.adoptedVersion - y.adoptedVersion || (x.task < y.task ? -1 : x.task > y.task ? 1 : 0));
        inCurrent.sort((x, y) => x.task < y.task ? -1 : x.task > y.task ? 1 : 0);
        oldQualified.sort((x, y) => x.task < y.task ? -1 : x.task > y.task ? 1 : 0);
        currentQualified.sort((x, y) => x.task < y.task ? -1 : x.task > y.task ? 1 : 0);
        noSnapshot.sort((x, y) => x.task < y.task ? -1 : x.task > y.task ? 1 : 0);
        const counts: ImpactCounts = {
            inFlightAffected: affected.length,
            inFlightAffectedUnnotified: affected.filter(x => !x.notifiedForLatest).length,
            inFlightCurrent: inCurrent.length,
            concludedOldQualified: oldQualified.length,
            concludedCurrentQualified: currentQualified.length,
            concludedNoSnapshot: noSnapshot.length,
        };
        const groups: ImpactResult['groups'] = {};
        let omittedTasks = 0;
        if (scope === 'all' || scope === 'inFlight') {
            const omittedAffected = Math.max(0, affected.length - limit);
            const omittedCurrent = Math.max(0, inCurrent.length - limit);
            groups.inFlight = { affected: affected.slice(0, limit), current: inCurrent.slice(0, limit), omittedAffected, omittedCurrent };
            omittedTasks += omittedAffected + omittedCurrent;
        }
        if (scope === 'all' || scope === 'concluded') {
            const omittedOld = Math.max(0, oldQualified.length - limit);
            const omittedCurrent = Math.max(0, currentQualified.length - limit);
            const omittedNoSnapshot = Math.max(0, noSnapshot.length - limit);
            groups.concluded = {
                oldQualified: oldQualified.slice(0, limit), currentQualified: currentQualified.slice(0, limit), noSnapshot: noSnapshot.slice(0, limit),
                omittedOld, omittedCurrent, omittedNoSnapshot,
            };
            omittedTasks += omittedOld + omittedCurrent + omittedNoSnapshot;
        }
        const latestView = {
            version: latestV, title: latest.title, effectiveAt: latest.effective_at, publishedAt: latest.published_at,
            publishedBy: latest.published_by, sha256: latest.body_sha256, prevVersion: latest.prev_version, changeNote: latest.change_note, diff,
        };
        if (format === 'json') {
            return { format: 'json', spec, latest: latestView, counts, groups, truncated: omittedTasks > 0, omittedTasks };
        }
        const head: string[] = [];
        head.push(`规范影响面：${spec} · 现行 v${latestV}《${clipChars(latest.title, 60)}》（生效 ${latest.effective_at} · 发布 ${latest.published_at} · by ${latest.published_by}）｜ 生成于 ${nowIso}`);
        head.push(`变更说明（发布者原文）：${latest.change_note || '（无）'}`);
        if (!diff)
            head.push('差异摘要：首版，无前版可比');
        else if (diff.addedLines === 0 && diff.removedLines === 0)
            head.push(`差异摘要（v${diff.baseVersion} → v${latestV}，行级；权威以新版正文+变更说明为准）：与上一版逐行相同（仅标题/说明/生效时间变化或以相同正文重发）`);
        else
            head.push(`差异摘要（v${diff.baseVersion} → v${latestV}，行级；权威以新版正文+变更说明为准）：+${diff.addedLines} / -${diff.removedLines} 行${diff.degraded ? '（正文超长，粗粒度比较）' : ''}；示例：${diff.preview.join(' ｜ ')}`);
        head.push(`计数：在途旧版 ${counts.inFlightAffected}（其中未通知 ${counts.inFlightAffectedUnnotified}）· 在途现行版 ${counts.inFlightCurrent} · 已结题-按旧版合格 ${counts.concludedOldQualified} · 已结题-符合现行版 ${counts.concludedCurrentQualified} · 已结题-无快照 ${counts.concludedNoSnapshot}`);
        type Line = {
            text: string;
            item: boolean;
        };
        const detail: Line[] = [];
        if (groups.inFlight) {
            const g = groups.inFlight;
            detail.push({ text: '── 受影响的在途任务（旧版） ──', item: false });
            if (!g.affected.length)
                detail.push({ text: '（无）', item: false });
            for (const x of g.affected)
                detail.push({ text: `- ${x.task} [${x.state}] ${x.gate ?? '—'} · ${x.owner} · 采用 v${x.adoptedVersion}（${x.adoptedAt}，${x.via}）· ${x.notifiedForLatest ? '已就最新版通知' : '尚未就最新版通知'}｜${x.title}`, item: true });
            if (g.omittedAffected > 0)
                detail.push({ text: `…另有 ${g.omittedAffected} 个未列出（可用 limit 调大，最多 ${SPEC_IMPACT_MAX_LIMIT}）`, item: false });
            detail.push({ text: '── 在途已用现行版 ──', item: false });
            if (!g.current.length)
                detail.push({ text: '（无）', item: false });
            for (const x of g.current)
                detail.push({ text: `- ${x.task} [${x.state}] ${x.gate ?? '—'} · ${x.owner} · 采用 v${x.adoptedVersion}（${x.adoptedAt}，${x.via}）｜${x.title}`, item: true });
            if (g.omittedCurrent > 0)
                detail.push({ text: `…另有 ${g.omittedCurrent} 个未列出（可用 limit 调大，最多 ${SPEC_IMPACT_MAX_LIMIT}）`, item: false });
        }
        if (groups.concluded) {
            const g = groups.concluded;
            detail.push({ text: '── 已结题 · 按旧版合格 ──', item: false });
            if (!g.oldQualified.length)
                detail.push({ text: '（无）', item: false });
            for (const x of g.oldQualified)
                detail.push({ text: `- ${x.task} [${x.state}] 快照#${x.snapshotId} · 定格 v${x.version}（按旧版合格）｜${x.title}`, item: true });
            if (g.omittedOld > 0)
                detail.push({ text: `…另有 ${g.omittedOld} 个未列出（可用 limit 调大，最多 ${SPEC_IMPACT_MAX_LIMIT}）`, item: false });
            detail.push({ text: '── 已结题 · 符合现行版 ──', item: false });
            if (!g.currentQualified.length)
                detail.push({ text: '（无）', item: false });
            for (const x of g.currentQualified)
                detail.push({ text: `- ${x.task} [${x.state}] 快照#${x.snapshotId} · 定格 v${x.version}（符合现行版）｜${x.title}`, item: true });
            if (g.omittedCurrent > 0)
                detail.push({ text: `…另有 ${g.omittedCurrent} 个未列出（可用 limit 调大，最多 ${SPEC_IMPACT_MAX_LIMIT}）`, item: false });
            detail.push({ text: '── 已结题 · 无验收快照（不能判定） ──', item: false });
            if (!g.noSnapshot.length)
                detail.push({ text: '（无）', item: false });
            for (const x of g.noSnapshot)
                detail.push({ text: `- ${x.task} [${x.state}] 采用 v${x.adoptedVersion} ｜${x.title}`, item: true });
            if (g.omittedNoSnapshot > 0)
                detail.push({ text: `…另有 ${g.omittedNoSnapshot} 个未列出（可用 limit 调大，最多 ${SPEC_IMPACT_MAX_LIMIT}）`, item: false });
        }
        let text = head.join('\n');
        let cut = false;
        let budgetHidden = 0;
        const reserve = 180;
        for (const ln of detail) {
            if (cut) {
                if (ln.item)
                    budgetHidden++;
                continue;
            }
            if (text.length + 1 + ln.text.length + reserve > SPEC_IMPACT_TEXT_BUDGET) {
                cut = true;
                if (ln.item)
                    budgetHidden++;
                continue;
            }
            text += '\n' + ln.text;
        }
        const totalOmitted = omittedTasks + budgetHidden;
        const totalForNotice = totalOmitted;
        if (cut)
            text += `\n…影响面明细超过 ${SPEC_IMPACT_TEXT_BUDGET} 字预算，已截断（共 ${totalForNotice} 个未列出；可用 scope/limit 缩小或 format=json 看全部计数）`;
        return { format: 'text', spec, text, latest: latestView, counts, groups, truncated: omittedTasks > 0 || budgetHidden > 0, omittedTasks: totalOmitted };
    }
    private notifyCandidates(spec: string, latestVersion: number): Array<{
        task: string;
        state: string;
        gate: string | null;
        owner: string;
        fromVersion: number;
    }> {
        const bindRows = this.store.db.prepare('SELECT task, version FROM task_spec_bindings WHERE spec_id = ? ORDER BY id ASC').all(spec) as unknown as Array<{
            task: string;
            version: number;
        }>;
        const adopted = new Map<string, number>();
        for (const b of bindRows) {
            const v = Number(b.version);
            if (!adopted.has(b.task) || v > adopted.get(b.task)!)
                adopted.set(b.task, v);
        }
        const done = new Set<string>((this.store.db.prepare('SELECT task FROM spec_notifications WHERE spec_id = ? AND to_version = ?').all(spec, latestVersion) as unknown as Array<{
            task: string;
        }>).map(r => r.task));
        const out: Array<{
            task: string;
            state: string;
            gate: string | null;
            owner: string;
            fromVersion: number;
        }> = [];
        for (const t of this.store.listTasks()) {
            if (END_STATES.has(t.state))
                continue;
            const v = adopted.get(t.id);
            if (v === undefined || v >= latestVersion)
                continue;
            if (done.has(t.id))
                continue;
            out.push({ task: t.id, state: t.state, gate: t.gate ?? null, owner: t.owner, fromVersion: v });
        }
        out.sort((x, y) => x.task < y.task ? -1 : x.task > y.task ? 1 : 0);
        return out;
    }
    private cleanupPending(now: number): void {
        for (const [k, v] of this.pending)
            if (now > v.expiresAtMs)
                this.pending.delete(k);
    }
    notify(raw: Record<string, unknown>, by: string): NotifyPreviewResult | NotifyConfirmResult {
        const a = requireObject(raw);
        if (a.confirmToken !== undefined)
            return this.confirmNotify(a, by);
        return this.previewNotify(a, by);
    }
    previewNotify(raw: Record<string, unknown>, by: string): NotifyPreviewResult {
        const a = requireObject(raw);
        unknownKeys(a, ['spec', 'tasks'], 'dlp_spec_notify');
        if (a.spec === undefined)
            fail('缺少参数 spec（预览规范新版通知要给规范编号）');
        const spec = validateSpecId(a.spec);
        const latest = this.latestRow(spec);
        if (!latest)
            fail(`规范 ${spec} 不存在（还没有发布任何版本）`);
        const now = this.clock();
        this.cleanupPending(now);
        const candidates = this.notifyCandidates(spec, latest.version);
        const byTask = new Map(candidates.map(c => [c.task, c]));
        let selected: typeof candidates;
        if (a.tasks !== undefined) {
            if (!Array.isArray(a.tasks))
                fail('参数 tasks 必须是任务 ID 字符串数组（可选，只通知其中列出的候选）');
            const wanted = new Set<string>();
            for (const x of a.tasks) {
                if (typeof x !== 'string' || !x.trim())
                    fail('tasks 里每一项必须是任务 ID 字符串');
                wanted.add(x.trim());
            }
            for (const w of wanted)
                if (!byTask.has(w))
                    fail(`任务 ${w} 不在可通知候选：不存在/未采用该规范/已采用现行版/任务已结案/已就现行版通知过`);
            selected = [...wanted].sort().map(w => byTask.get(w)!);
            if (!selected.length)
                fail('没有可通知的在途任务（都已采用现行版、已结束、或已就现行版通知过）');
        }
        else {
            selected = candidates;
            if (!selected.length)
                fail('没有可通知的在途任务（都已采用现行版、已结束、或已就现行版通知过）');
        }
        const token = randomBytes(16).toString('hex');
        const expiresAtMs = now + SPEC_NOTIFY_TOKEN_TTL_MS;
        this.pending.set(token, { token, by, spec, toVersion: latest.version, targets: selected.map(t => ({ task: t.task, fromVersion: t.fromVersion })), expiresAtMs });
        const expiresAt = bjtIso(expiresAtMs);
        const targetLines = selected.slice(0, SPEC_NOTIFY_PREVIEW_TARGETS).map(t => `- ${t.task} [${t.state}] ${t.gate ?? '—'} · ${t.owner} · 当前采用 v${t.fromVersion} → 提示 v${latest.version}`);
        const more = selected.length > SPEC_NOTIFY_PREVIEW_TARGETS ? `\n…另有 ${selected.length - SPEC_NOTIFY_PREVIEW_TARGETS} 个` : '';
        const text = [
            `规范新版通知预览（尚未发送；仅提示，不升级、不验收）：${spec} 新版 v${latest.version}《${latest.title}》已发布。`,
            `变更说明：${clipChangeNote(latest.change_note, latest.version)}`,
            `将通知以下在途任务负责人（${selected.length} 个；他们当前仍绑定旧版）：`,
            ...(targetLines.length ? targetLines : ['（无）']),
            ...(more ? [more.replace(/^\n/, '')] : []),
            `确认发送请再调用：dlp_spec_notify({confirmToken:"${token}"})（10 分钟内有效；只发通知，不改绑定；不调用就不会发给任何人）`,
        ].join('\n');
        return {
            text, confirmToken: token, expiresAt,
            preview: { spec, toVersion: latest.version, title: latest.title, changeNote: latest.change_note, targets: selected.map(t => ({ task: t.task, state: t.state, gate: t.gate, owner: t.owner, fromVersion: t.fromVersion })) },
        };
    }
    confirmNotify(raw: Record<string, unknown>, by: string): NotifyConfirmResult {
        const a = requireObject(raw);
        const extras = Object.keys(a).filter(k => k !== 'confirmToken');
        if (extras.length) {
            if (extras.includes('spec') || extras.includes('tasks'))
                fail('确认时只传 confirmToken，不要再带 spec/tasks（要改选择请重新预览）');
            fail(`未知参数：${extras.join('、')}（dlp_spec_notify 确认时只认 confirmToken）`);
        }
        const token = a.confirmToken;
        if (typeof token !== 'string' || token.length !== SPEC_NOTIFY_TOKEN_LENGTH || !/^[0-9a-f]+$/.test(token))
            fail('确认令牌无效或已过期，请重新预览');
        const now = this.clock();
        this.cleanupPending(now);
        const entry = this.pending.get(token);
        if (!entry || entry.by !== by)
            fail('确认令牌无效或已过期，请重新预览');
        if (now > entry.expiresAtMs) {
            this.pending.delete(token);
            fail('确认令牌无效或已过期，请重新预览');
        }
        const latest = this.latestRow(entry.spec);
        if (!latest || latest.version !== entry.toVersion) {
            this.pending.delete(token);
            fail(`预览后候选已变化（${entry.spec} 现行版已变），请重新预览确认`);
        }
        const cand = new Map(this.notifyCandidates(entry.spec, entry.toVersion).map(c => [c.task, c]));
        const changed: string[] = [];
        for (const t of entry.targets) {
            const c = cand.get(t.task);
            if (!c || c.fromVersion !== t.fromVersion)
                changed.push(t.task);
        }
        if (changed.length) {
            this.pending.delete(token);
            fail(`预览后候选已变化（${changed.join('、')} 已升级/已结案/已通知），请重新预览确认`);
        }
        this.pending.delete(token);
        const targets = [...entry.targets].sort((x, y) => x.task < y.task ? -1 : x.task > y.task ? 1 : 0);
        const prev = latest.prev_version === null ? undefined : this.versionRow(entry.spec, latest.prev_version);
        const diff = prev ? diffSpecBodies(prev.body, latest.body) : null;
        return this.store.tx(() => {
            const at = bjtIso(now);
            const out: NotifyConfirmResult['targets'] = [];
            const eventTargets: Array<{
                task: string;
                fromVersion: number;
                messageKey: string;
                deliveryStatus: 'queued' | 'duplicate';
            }> = [];
            for (const t of targets) {
                const task = this.store.getTask(t.task);
                if (!task)
                    throw new Error(`通知事务中任务消失：${t.task}`);
                const key = `spec-notify:${entry.spec}:v${entry.toVersion}:${t.task}:v${t.fromVersion}`;
                const msg = buildNotifyMessage({ task: t.task, spec: entry.spec, fromVersion: t.fromVersion, toVersion: entry.toVersion, title: latest.title, changeNote: latest.change_note, diff });
                const r = this.deps.enqueue({ key, from: by, to: task.owner, task: t.task, mode: 'followup', text: msg, summary: `规范新版提示：${entry.spec}@v${entry.toVersion}`, label: '规范提示' });
                this.store.db.prepare(`INSERT INTO spec_notifications(task, spec_id, from_version, to_version, to_session, message_key, delivery_status, notified_by, notified_at)
          VALUES (?,?,?,?,?,?,?,?,?)`).run(t.task, entry.spec, t.fromVersion, entry.toVersion, task.owner, key, r.status, by, at);
                out.push({ task: t.task, toVersion: entry.toVersion, messageKey: key, deliveryStatus: r.status });
                eventTargets.push({ task: t.task, fromVersion: t.fromVersion, messageKey: key, deliveryStatus: r.status });
            }
            const short = createHash('sha1').update(JSON.stringify(targets.map(t => `${t.task}@${t.fromVersion}`))).digest('hex').slice(0, 12);
            const batchKey = `spec-notify-batch:${entry.spec}:v${entry.toVersion}:${short}`;
            this.store.addEvent({ at, type: 'spec/notified', data: { by, spec: entry.spec, toVersion: entry.toVersion, batchKey, targets: eventTargets, count: targets.length } });
            const lines = out.map(t => `- ${t.task} → 规范提示 ${entry.spec}@v${entry.toVersion}（${t.messageKey}，${t.deliveryStatus}）`);
            const text = `已发送规范新版提示：${entry.spec}@v${entry.toVersion}，共通知 ${out.length} 个任务。\n${lines.join('\n')}\n仅通知，未改绑定；如需升级用 dlp_spec_upgrade。`;
            return { text, notified: out.length, targets: out, batchKey };
        });
    }
}
