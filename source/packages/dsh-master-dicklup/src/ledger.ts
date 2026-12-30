import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { Store, TaskRow, EventRow, AskRow, GateRow, SessionRow } from './store.ts';
import { bjtIso, type Clock } from './time.ts';
import type { ReceiptTaskView, ReceiptVerification } from './receipts.ts';
import type { SnapshotSpecBasis, SpecAdoptedView } from './specs.ts';
export class LedgerInputError extends Error {
}
export const DELIVERABLE_ROLES = ['final', 'draft', 'intermediate', 'render', 'log', 'backup', 'other'] as const;
export type DeliverableRole = (typeof DELIVERABLE_ROLES)[number];
const ROLE_SET = new Set<string>(DELIVERABLE_ROLES);
export const MAX_DELIVERABLES = 100;
export const MAX_FILE_BYTES = 256 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;
export const SUMMARY_MAX = 400;
export const NOTE_MAX = 300;
export const BRIEF_BUDGET = 8000;
export const DETAIL_BUDGET = 8000;
export const DEFAULT_LIMIT = 30;
export const MAX_LIMIT = 100;
export const TASK_FILTER_STATES = ['进行中', '等待', '打回', '完成', '取消'] as const;
const MISSING_NOTE = '最终验收未提供交付物清单（需补录）';
const BACKFILL_NOTE = '历史回填：原验收只记结论，没有结构化交付物清单，需补录';
const END_STATES = new Set(['完成', '取消']);
export function clipKeep(s: string, max: number): string {
    const a = Array.from(s);
    return a.length > max ? `${a.slice(0, Math.max(0, max - 1)).join('')}…` : s;
}
const clip = clipKeep;
const errMsg = (e: unknown): string => e instanceof Error ? e.message : String(e);
export interface CostFact {
    state: 'priced' | 'tokens_only' | 'unknown';
    scope: 'owner_session_cumulative';
    session: string | null;
    capturedAt: string;
    calls: number | null;
    inputTokens: number | null;
    cacheReadTokens: number | null;
    cacheWriteTokens: number | null;
    outputTokens: number | null;
    tokens: number | null;
    amount: number | null;
    currency: string;
    unpricedModels?: string[];
    reason?: string;
}
export function unknownCost(session: string | null, capturedAt: string, reason: string, currency = '¥'): CostFact {
    return {
        state: 'unknown', scope: 'owner_session_cumulative', session, capturedAt, calls: null, inputTokens: null,
        cacheReadTokens: null, cacheWriteTokens: null, outputTokens: null, tokens: null, amount: null, currency, reason,
    };
}
export interface DeliverableInput {
    path: string;
    role: DeliverableRole;
}
export type ParsedDeliverables = {
    kind: 'none';
} | {
    kind: 'note';
    note: string;
} | {
    kind: 'list';
    items: DeliverableInput[];
};
export function parseDeliverables(a: Record<string, unknown>): ParsedDeliverables {
    const rawNote = a.deliverablesNote;
    let note: string | undefined;
    if (rawNote !== undefined) {
        if (typeof rawNote !== 'string')
            throw new LedgerInputError('deliverablesNote 必须是字符串');
        const t = rawNote.trim();
        if (!t)
            throw new LedgerInputError('deliverablesNote 不能为空（没有文件类交付物时，写一句“本任务没有文件类交付物”的说明）');
        if (Array.from(t).length > 200)
            throw new LedgerInputError(`deliverablesNote 太长（${Array.from(t).length} > 200 字）`);
        note = t;
    }
    const raw = a.deliverables;
    if (raw !== undefined) {
        if (!Array.isArray(raw))
            throw new LedgerInputError('deliverables 必须是数组：[{ path, role }]');
        if (note !== undefined)
            throw new LedgerInputError('deliverables 与 deliverablesNote 只能给一个，不能同时给');
        if (raw.length > MAX_DELIVERABLES)
            throw new LedgerInputError(`deliverables 最多 ${MAX_DELIVERABLES} 项（现在 ${raw.length} 项）`);
        if (raw.length === 0)
            return { kind: 'none' };
        const items: DeliverableInput[] = [];
        for (let i = 0; i < raw.length; i++) {
            const x = raw[i];
            if (!x || typeof x !== 'object' || Array.isArray(x))
                throw new LedgerInputError(`deliverables[${i}] 必须是 { path, role } 对象`);
            const it = x as Record<string, unknown>;
            const extra = Object.keys(it).filter(k => k !== 'path' && k !== 'role');
            if (extra.length)
                throw new LedgerInputError(`deliverables[${i}] 有未知字段：${extra.join('、')}（每项只认 path、role）`);
            if (typeof it.path !== 'string' || !it.path.trim())
                throw new LedgerInputError(`deliverables[${i}].path 必须是非空字符串`);
            if (it.path.includes('\0'))
                throw new LedgerInputError(`deliverables[${i}].path 含有非法空字符`);
            if (Array.from(it.path).length > 4096)
                throw new LedgerInputError(`deliverables[${i}].path 太长（>4096 字）`);
            if (typeof it.role !== 'string' || !ROLE_SET.has(it.role))
                throw new LedgerInputError(`deliverables[${i}].role 只能是 ${DELIVERABLE_ROLES.join(' / ')}`);
            items.push({ path: it.path, role: it.role as DeliverableRole });
        }
        return { kind: 'list', items };
    }
    if (note !== undefined)
        return { kind: 'note', note };
    return { kind: 'none' };
}
export interface ManifestArtifact {
    ord: number;
    role: DeliverableRole;
    path: string;
    bytes: number;
    sha256: string;
}
export interface ManifestPlan {
    status: 'registered' | 'missing' | 'invalid';
    source: 'review' | 'manual_register' | 'backfill' | 'none' | 'none_declared';
    note: string | null;
    artifacts: ManifestArtifact[];
}
function invalidPlan(errors: string[]): ManifestPlan {
    const first = errors[0] ?? '未知错误';
    const full = `清单无效：${first}（共 ${errors.length} 处）`;
    return { status: 'invalid', source: 'review', note: clip(full, NOTE_MAX), artifacts: [] };
}
export async function hashFileStream(file: string): Promise<{
    bytes: number;
    sha256: string;
}> {
    const h = createHash('sha256');
    let bytes = 0;
    for await (const chunk of fs.createReadStream(file)) {
        const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
        h.update(b);
        bytes += b.length;
    }
    return { bytes, sha256: h.digest('hex') };
}
export async function buildManifest(projectRoot: string | undefined, parsed: ParsedDeliverables): Promise<ManifestPlan> {
    if (parsed.kind === 'none')
        return { status: 'missing', source: 'none', note: MISSING_NOTE, artifacts: [] };
    if (parsed.kind === 'note')
        return { status: 'registered', source: 'none_declared', note: parsed.note, artifacts: [] };
    const items = parsed.items;
    let rootReal: string;
    try {
        if (!projectRoot)
            throw new Error('没有项目根');
        rootReal = fs.realpathSync.native(projectRoot);
        if (!fs.statSync(rootReal).isDirectory())
            throw new Error('项目根不是目录');
    }
    catch {
        return invalidPlan([`没有可用的项目根，无法校验交付物（${projectRoot ?? '未配置'}）`]);
    }
    const errors: string[] = [];
    const seen = new Set<string>();
    const planned: Array<ManifestArtifact & {
        raw: string;
    }> = [];
    for (let i = 0; i < items.length; i++) {
        const it = items[i]!;
        let real: string;
        let st: fs.Stats;
        try {
            real = fs.realpathSync.native(path.resolve(rootReal, it.path));
            st = fs.statSync(real);
        }
        catch {
            errors.push(`条目 ${i + 1}（${it.path}）：不存在或不是普通文件`);
            continue;
        }
        if (!st.isFile()) {
            errors.push(`条目 ${i + 1}（${it.path}）：不存在或不是普通文件`);
            continue;
        }
        const rel = path.relative(rootReal, real);
        if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
            errors.push(`条目 ${i + 1}（${it.path}）：越过项目根（拒绝登记）`);
            continue;
        }
        const key = process.platform === 'win32' ? real.toLowerCase() : real;
        if (seen.has(key)) {
            errors.push(`条目 ${i + 1}（${it.path}）：同一文件列了两次`);
            continue;
        }
        seen.add(key);
        if (st.size > MAX_FILE_BYTES) {
            errors.push(`条目 ${i + 1}（${it.path}）：单文件 ${st.size} 字节，超过 ${MAX_FILE_BYTES} 字节（256 MiB）上限`);
            continue;
        }
        planned.push({ ord: i, role: it.role, path: real, bytes: st.size, sha256: '', raw: it.path });
    }
    const totalBytes = planned.reduce((n, a) => n + a.bytes, 0);
    if (totalBytes > MAX_TOTAL_BYTES)
        errors.push(`清单合计 ${totalBytes} 字节，超过 ${MAX_TOTAL_BYTES} 字节（1 GiB）上限`);
    if (!items.some(x => x.role === 'final'))
        errors.push('清单里没有 role=final 的最终件');
    if (errors.length)
        return invalidPlan(errors);
    const hashed: ManifestArtifact[] = [];
    for (const p of planned) {
        try {
            const before = fs.statSync(p.path);
            if (!before.isFile()) {
                errors.push(`条目 ${p.ord + 1}（${p.raw}）：不存在或不是普通文件`);
                continue;
            }
            if (before.size !== p.bytes) {
                errors.push(`条目 ${p.ord + 1}（${p.raw}）：文件在计算期间发生变化，请重试`);
                continue;
            }
            const h = createHash('sha256');
            let read = 0;
            for await (const chunk of fs.createReadStream(p.path)) {
                const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
                h.update(b);
                read += b.length;
            }
            const after = fs.statSync(p.path);
            if (read !== p.bytes || after.size !== before.size || after.mtimeMs !== before.mtimeMs) {
                errors.push(`条目 ${p.ord + 1}（${p.raw}）：文件在计算期间发生变化，请重试`);
                continue;
            }
            hashed.push({ ord: p.ord, role: p.role, path: p.path, bytes: p.bytes, sha256: h.digest('hex') });
        }
        catch (e) {
            errors.push(`条目 ${p.ord + 1}（${p.raw}）：读取失败：${errMsg(e)}`);
        }
    }
    if (errors.length)
        return invalidPlan(errors);
    return { status: 'registered', source: 'review', note: null, artifacts: hashed };
}
export interface LedgerReviewRow {
    seq: number;
    task: string;
    event_seq: number;
    at: string;
    gate: string | null;
    verdict: '通过' | '打回';
    final: number;
    by: string;
    summary: string;
    origin: 'live' | 'backfill';
    recorded_at: string;
}
export interface LedgerSnapshotRow {
    id: number;
    task: string;
    review_seq: number;
    gate: string | null;
    reviewed_at: string;
    reviewed_by: string;
    summary: string;
    manifest_status: 'registered' | 'missing' | 'invalid';
    manifest_source: 'review' | 'manual_register' | 'backfill' | 'none' | 'none_declared' | null;
    manifest_note: string | null;
    cost_json: string;
    origin: 'live' | 'backfill';
    state: 'current' | 'superseded' | 'withdrawn';
    recorded_at: string;
}
export interface LedgerArtifactRow {
    id: number;
    snapshot_id: number;
    ord: number;
    role: DeliverableRole;
    path: string;
    bytes: number;
    sha256: string;
    registered_at: string;
    source: 'review' | 'manual_register';
}
export interface LedgerRegistrationRow {
    id: number;
    snapshot_id: number;
    at: string;
    by: string;
    reason: string;
    entries: number;
}
export interface QueryOptions {
    task?: string;
    state?: string;
    gate?: string;
    owner?: string;
    format: 'text' | 'json';
    limit: number;
}
export interface CurrentOutcome {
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
        role: DeliverableRole;
        rel: string;
        bytes: number;
    }>;
    assuranceGrade?: AssuranceGrade;
    assuranceLabel?: string;
    amber?: boolean;
}
export type AssuranceGrade = 'verified_files' | 'declared_no_files' | 'override_unregistered' | 'text_only_override' | 'legacy_unverified' | 'legacy_missing' | 'invalid_manifest';
export interface ReviewAssuranceView {
    grade: AssuranceGrade;
    amber: boolean;
    labels: string[];
    basis?: string;
    gradeSource?: 'assurance' | 'legacy';
}
export interface ReviewRejectionView {
    id: number;
    at: string;
    by: string;
    code: string;
    message: string;
    gate: string | null;
    requestedReceiptId: number | null;
    observed: Record<string, unknown> | null;
}
export interface LedgerEnv {
    projectRoot?: string;
    projectName: string;
    costFact(ownerSession: string): Promise<CostFact>;
}
export interface RegisterResult {
    task: string;
    snapshotId: number;
    registered: number;
    roles: Record<string, number>;
    skipped: number;
    at: string;
}
interface DriftItem {
    ord: number;
    role: string;
    path: string;
    registeredBytes: number;
    registeredSha256: string;
    status: 'unchanged' | 'modified' | 'missing' | 'size_changed';
    currentBytes: number | null;
    currentSha256: string | null;
}
interface ArtifactView {
    ord: number;
    role: string;
    path: string;
    bytes: number;
    sha256: string;
    source: string;
    registeredAt: string;
}
interface FinalView {
    state: string;
    snapshotId?: number;
    origin?: string;
    reviewSeq?: number;
    reviewedAt?: string;
    reviewedBy?: string;
    gate?: string | null;
    summary?: string;
    manifest?: {
        status: string;
        source: string | null;
        note: string | null;
    };
    artifacts?: ArtifactView[];
    registration?: {
        at: string;
        by: string;
        reason: string;
        entries: number;
    } | null;
    cost?: Record<string, unknown>;
    drift?: {
        checked: boolean;
        items: DriftItem[];
    };
    evidencePointer?: EvidencePointer;
    specBasis?: SnapshotSpecBasis;
    assurance?: ReviewAssuranceView;
    rejections?: ReviewRejectionView[];
}
export interface EvidencePointer {
    task: string;
    gate: string;
    snapshotId: number;
    reviewSeq: number;
    reviewEventSeq: number;
    receiptId: number | null;
    receiptVersion: number | null;
    receiptDigest: string | null;
    receiptVerification: 'verified' | 'text_only' | null;
}
export interface ReceiptSlim {
    id: number;
    gate: string;
    version: number;
    reportState: string;
    kind: string;
    verification: string;
    digest: string;
    statusLabel: string;
    submittedAt: string;
    artifactCount: number;
    artifactOk: number;
    artifactFailed: number;
    attemptToken: string | null;
    validReady: boolean;
    validReadyReason: string | null;
    linkedFinal: boolean;
}
export function receiptSlim(v: ReceiptTaskView | null | undefined): ReceiptSlim | null {
    if (!v || !v.current)
        return null;
    const c = v.current;
    return {
        id: c.id, gate: c.gate, version: c.version, reportState: c.reportState, kind: c.kind, verification: c.verification,
        digest: c.digest, statusLabel: c.label, submittedAt: c.submittedAt, artifactCount: c.artifactCount,
        artifactOk: c.artifactOk, artifactFailed: c.artifactFailed, attemptToken: v.attemptToken ?? null,
        validReady: v.validReady, validReadyReason: v.validReadyReason, linkedFinal: !!v.linkedFinal,
    };
}
export function receiptFull(r: ReceiptTaskView | ReceiptSlim | null | undefined): ReceiptTaskView | null {
    return r && typeof r === 'object' && 'current' in r ? r : null;
}
export interface LedgerDeps {
    receiptView?: (taskId: string, currentGate: string | null) => ReceiptTaskView | null;
    evidenceForReview?: (taskId: string, reviewSeq: number | null | undefined) => {
        receiptId: number;
        version: number;
        digest: string;
        verification: ReceiptVerification;
    } | null;
    specBasis?: (snapshotId: number) => SnapshotSpecBasis;
    specAdopted?: (taskId: string) => SpecAdoptedView;
    ownership?: (taskId: string) => 'normal' | 'orphaned' | 'closed_terminal';
}
interface LatestView {
    seq: number;
    eventSeq: number;
    verdict: '通过' | '打回';
    gate: string | null;
    final: boolean;
    at: string;
    by: string;
    summary: string;
}
interface HistoryView extends LatestView {
    snapshotId?: number;
    snapshotState?: string;
}
interface TaskView {
    id: string;
    title: string;
    kind: string;
    state: string;
    owner: {
        id: string;
        name: string;
        status: string;
        unknown?: boolean;
    };
    gate: {
        current: string | null;
        title: string | null;
        defined: string[];
    };
    source: string;
    acceptance: {
        latest: LatestView | null;
        history?: HistoryView[];
    };
    final: FinalView;
    cost: CostFact;
    asks: {
        open: number;
        answered: number;
        held: number;
        items: Array<{
            code: string;
            question: string;
            options: string[];
        }>;
        heldItems: Array<{
            code: string;
            question: string;
            reason: string;
            taskState: string;
        }>;
        moreOpen?: number;
        moreHeld?: number;
    };
    receipt?: ReceiptTaskView | ReceiptSlim | null;
    specAdopted?: SpecAdoptedView;
    ownership?: 'orphaned';
    ownerClosed?: boolean;
    orphaned?: boolean;
}
function normGateId(g: string | undefined): string | undefined {
    const t = g?.trim();
    if (!t)
        return undefined;
    const m = t.match(/^[Gg](\d+)(-\d+)?([a-zA-Z])?(?=$|[^0-9A-Za-z])/);
    return m ? `G${m[1]}${m[2] ?? ''}${(m[3] ?? '').toLowerCase()}` : t;
}
export function parseTasksQuery(a: Record<string, unknown>): QueryOptions {
    const allowed = new Set(['task', 'state', 'gate', 'owner', 'format', 'limit']);
    const extra = Object.keys(a).filter(k => !allowed.has(k));
    if (extra.length)
        throw new LedgerInputError(`未知参数：${extra.join('、')}（dlp_tasks 只认 task/state/gate/owner/format/limit）`);
    const o: QueryOptions = { format: 'text', limit: DEFAULT_LIMIT };
    const optStr = (key: string): string | undefined => {
        const v = a[key];
        if (v === undefined || v === null)
            return undefined;
        if (typeof v !== 'string')
            throw new LedgerInputError(`参数 ${key} 必须是字符串`);
        const t = v.trim();
        return t || undefined;
    };
    const task = optStr('task');
    if (task !== undefined) {
        if (!/^(T\d{3,}|L\d{4}-\d+)$/.test(task))
            throw new LedgerInputError(`task 格式不对：${task}（要 T 编号或 L 编号）`);
        o.task = task;
    }
    const state = optStr('state');
    if (state !== undefined) {
        if (!(TASK_FILTER_STATES as readonly string[]).includes(state))
            throw new LedgerInputError(`state 只能是：${TASK_FILTER_STATES.join('、')}；收到 ${state}`);
        o.state = state;
    }
    const gate = optStr('gate');
    if (gate !== undefined)
        o.gate = normGateId(gate);
    const owner = optStr('owner');
    if (owner !== undefined)
        o.owner = owner;
    const fmt = optStr('format');
    if (fmt !== undefined) {
        if (fmt !== 'text' && fmt !== 'json')
            throw new LedgerInputError('format 只能是 text 或 json');
        o.format = fmt;
    }
    const lim = a.limit;
    if (lim !== undefined && lim !== null) {
        if (typeof lim !== 'number' || !Number.isFinite(lim) || !Number.isInteger(lim))
            throw new LedgerInputError('limit 必须是整数');
        if (lim < 1 || lim > MAX_LIMIT)
            throw new LedgerInputError(`limit 要在 1–${MAX_LIMIT} 之间（收到 ${lim}）`);
        o.limit = lim;
    }
    return o;
}
function fmtTime(iso: string | null | undefined): string {
    if (!iso)
        return '—';
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})/.exec(iso);
    return m ? `${m[1]} ${m[2]}` : iso;
}
function moneyText(amount: number, currency: string): string {
    return `${currency}${(Math.round(amount * 100) / 100).toFixed(2)}`;
}
function costText(c: CostFact, opts: {
    short?: boolean;
} = {}): string {
    const scope = opts.short ? '' : '（负责人会话累计，含该负责人名下全部任务，不分摊）';
    if (c.state === 'priced' && typeof c.amount === 'number') {
        return `${moneyText(c.amount, c.currency)}${scope} · ${c.calls ?? 0} 次调用 / ${c.tokens ?? 0} tokens`;
    }
    if (c.state === 'tokens_only')
        return `未知（未配置单价）· 已计 ${c.tokens ?? 0} tokens${scope ? ` ${scope}` : ''}`;
    return `未知（${c.reason ?? '暂无用量'}）${scope}`;
}
function costFromJson(raw: string): CostFact | undefined {
    try {
        const o = JSON.parse(raw) as Partial<CostFact> | null;
        if (!o || typeof o !== 'object' || typeof o.state !== 'string')
            return undefined;
        if (o.state !== 'priced' && o.state !== 'tokens_only' && o.state !== 'unknown')
            return undefined;
        return {
            state: o.state, scope: 'owner_session_cumulative', session: o.session ?? null, capturedAt: o.capturedAt ?? '',
            calls: o.calls ?? null, inputTokens: o.inputTokens ?? null, cacheReadTokens: o.cacheReadTokens ?? null,
            cacheWriteTokens: o.cacheWriteTokens ?? null, outputTokens: o.outputTokens ?? null, tokens: o.tokens ?? null,
            amount: typeof o.amount === 'number' ? o.amount : null, currency: o.currency ?? '¥',
            ...(o.unpricedModels ? { unpricedModels: o.unpricedModels } : {}), ...(o.reason ? { reason: o.reason } : {}),
        };
    }
    catch {
        return undefined;
    }
}
function parseOptions(raw: string): string[] {
    try {
        const a = JSON.parse(raw);
        return Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : [];
    }
    catch {
        return [];
    }
}
export class Ledger {
    constructor(private readonly store: Store, private readonly clock: Clock, private readonly env: LedgerEnv) { }
    private get db() { return this.store.db; }
    currentOutcomeCount(): number {
        const r = this.db.prepare("SELECT count(*) AS n FROM ledger_snapshots WHERE state='current'").get() as {
            n: number;
        } | undefined;
        return Number(r?.n ?? 0);
    }
    taskAssurance(taskId: string): {
        finalAssurance?: {
            grade: AssuranceGrade;
            label: string;
            amber: boolean;
            basis?: string;
        };
        rejections: ReviewRejectionView[];
    } {
        const snaps = this.db.prepare('SELECT id,state,review_seq,manifest_status,manifest_source FROM ledger_snapshots WHERE task = ? ORDER BY id').all(taskId) as unknown as Array<Pick<LedgerSnapshotRow, 'id' | 'state' | 'review_seq' | 'manifest_status' | 'manifest_source'>>;
        const chosen = snaps.find(s => s.state === 'current') ?? snaps[snaps.length - 1];
        const rejections = this.rejectionsFor(taskId, 5);
        if (!chosen)
            return { rejections };
        const a = this.assuranceForSnapshot(chosen);
        return { finalAssurance: { grade: a.grade, label: a.labels[0] ?? a.grade, amber: a.amber, basis: a.basis }, rejections };
    }
    private assuranceForSnapshot(s: Pick<LedgerSnapshotRow, 'id' | 'review_seq' | 'manifest_status' | 'manifest_source'>): ReviewAssuranceView {
        let row: {
            basis: string;
            final_manifest_grade: string | null;
            final_override: number;
            override_unregistered: number;
            text_override: number;
        } | undefined;
        try {
            row = this.db.prepare('SELECT basis, final_manifest_grade, final_override, override_unregistered, text_override FROM review_assurances WHERE review_seq = ?').get(s.review_seq) as any;
        }
        catch {
            row = undefined;
        }
        if (row) {
            if (row.basis === 'text_only_override' || Number(row.text_override) === 1) {
                return { grade: 'text_only_override', amber: true, labels: ['仅文本回执 · 未机器校验'], basis: row.basis, gradeSource: 'assurance' };
            }
            if (s.manifest_status === 'registered') {
                if (row.basis === 'structured_verified') {
                    return s.manifest_source === 'none_declared'
                        ? { grade: 'declared_no_files', amber: false, labels: ['无文件类交付物（已声明）'], basis: row.basis, gradeSource: 'assurance' }
                        : { grade: 'verified_files', amber: false, labels: ['证据完整'], basis: row.basis, gradeSource: 'assurance' };
                }
                return { grade: 'legacy_unverified', amber: true, labels: ['历史台账 · 验收凭据待核'], basis: row.basis, gradeSource: 'assurance' };
            }
            if (s.manifest_status === 'invalid')
                return { grade: 'invalid_manifest', amber: true, labels: ['清单无效（需补录）'], basis: row.basis, gradeSource: 'assurance' };
            if (Number(row.override_unregistered) === 1 || Number(row.final_override) === 1 || row.final_manifest_grade === 'override_unregistered') {
                return { grade: 'override_unregistered', amber: true, labels: ['通过但证据不完整 · 需补录'], basis: row.basis, gradeSource: 'assurance' };
            }
            return { grade: 'legacy_missing', amber: true, labels: ['需补录'], basis: row.basis, gradeSource: 'assurance' };
        }
        if (s.manifest_status === 'registered') {
            return { grade: 'legacy_unverified', amber: true, labels: ['历史台账 · 验收凭据待核'], basis: 'legacy', gradeSource: 'legacy' };
        }
        if (s.manifest_status === 'invalid')
            return { grade: 'invalid_manifest', amber: true, labels: ['清单无效（需补录）'], basis: 'legacy', gradeSource: 'legacy' };
        return { grade: 'legacy_missing', amber: true, labels: ['需补录'], basis: 'legacy', gradeSource: 'legacy' };
    }
    private rejectionsFor(task: string, limit = 5): ReviewRejectionView[] {
        try {
            const rows = this.db.prepare('SELECT id,task,gate,requested_receipt_id,requested_by,requested_at,denial_code,message,observed_json FROM review_denials WHERE task = ? ORDER BY id DESC LIMIT ?').all(task, limit) as any[];
            return rows.map(r => {
                let observed: Record<string, unknown> | null = null;
                try {
                    observed = JSON.parse(r.observed_json);
                }
                catch {
                    observed = null;
                }
                return { id: r.id, at: r.requested_at, by: r.requested_by, code: r.denial_code, message: r.message, gate: r.gate, requestedReceiptId: r.requested_receipt_id, observed };
            });
        }
        catch {
            return [];
        }
    }
    currentOutcomes(limit = 12): CurrentOutcome[] {
        const snaps = this.db.prepare("SELECT id,task,review_seq,gate,reviewed_at,reviewed_by,summary,manifest_status,manifest_source FROM ledger_snapshots WHERE state='current' ORDER BY reviewed_at DESC, id DESC").all() as unknown as Array<{
            id: number;
            task: string;
            gate: string | null;
            reviewed_at: string;
            reviewed_by: string | null;
            summary: string;
            manifest_status: string;
            manifest_source: string | null;
            review_seq: number;
        }>;
        if (!snaps.length)
            return [];
        let rootReal: string | null = null;
        try {
            rootReal = this.env.projectRoot ? fs.realpathSync.native(this.env.projectRoot) : null;
        }
        catch {
            rootReal = null;
        }
        const arts = new Map<number, Array<{
            ord: number;
            role: DeliverableRole;
            rel: string;
            bytes: number;
        }>>();
        if (rootReal) {
            const ph = snaps.map(() => '?').join(',');
            const rows = this.db.prepare(`SELECT snapshot_id,ord,role,path,bytes FROM ledger_artifacts WHERE snapshot_id IN (${ph}) ORDER BY snapshot_id,ord,id`).all(...snaps.map(s => s.id)) as unknown as Array<{
                snapshot_id: number;
                ord: number;
                role: DeliverableRole;
                path: string;
                bytes: number;
            }>;
            for (const a of rows) {
                const r = path.relative(rootReal, a.path);
                if (!r || r.startsWith('..') || path.isAbsolute(r))
                    continue;
                const l = arts.get(a.snapshot_id) ?? [];
                l.push({ ord: a.ord, role: a.role, rel: r.split(path.sep).join('/'), bytes: a.bytes });
                arts.set(a.snapshot_id, l);
            }
        }
        return snaps.slice(0, Math.max(0, limit)).map(s => {
            const assurance = this.assuranceForSnapshot({ id: s.id, review_seq: s.review_seq, manifest_status: s.manifest_status as any, manifest_source: s.manifest_source as any });
            return {
                task: s.task, snapshotId: s.id, gate: s.gate, reviewedAt: s.reviewed_at, reviewedBy: s.reviewed_by, summary: s.summary,
                manifestStatus: (s.manifest_status === 'registered' || s.manifest_status === 'missing' || s.manifest_status === 'invalid') ? s.manifest_status : 'invalid',
                manifestSource: s.manifest_source as unknown as CurrentOutcome['manifestSource'], artifacts: arts.get(s.id) ?? [],
                assuranceGrade: assurance.grade, assuranceLabel: assurance.labels[0] ?? assurance.grade, amber: assurance.amber,
            };
        });
    }
    private currentSnapshot(task: string): LedgerSnapshotRow | undefined {
        return this.db.prepare("SELECT * FROM ledger_snapshots WHERE task=? AND state='current'").get(task) as unknown as LedgerSnapshotRow | undefined;
    }
    private currentCount(task: string): number {
        const r = this.db.prepare("SELECT count(*) AS n FROM ledger_snapshots WHERE task=? AND state='current'").get(task) as {
            n: number;
        };
        return Number(r.n);
    }
    private insertArtifacts(snapshotId: number, arts: ManifestArtifact[], at: string, source: 'review' | 'manual_register'): void {
        const stmt = this.db.prepare('INSERT INTO ledger_artifacts(snapshot_id,ord,role,path,bytes,sha256,registered_at,source) VALUES(?,?,?,?,?,?,?,?)');
        for (const a of arts)
            stmt.run(snapshotId, a.ord, a.role, a.path, a.bytes, a.sha256, at, source);
    }
    private applyReviewToSnapshots(task: string, reviewSeq: number, x: {
        at: string;
        gate: string | null;
        by: string;
        summary: string;
        verdict: '通过' | '打回';
        final: boolean;
        origin: 'live' | 'backfill';
        plan: ManifestPlan;
        costJson: string;
    }): number | undefined {
        if (x.verdict === '打回') {
            this.db.prepare("UPDATE ledger_snapshots SET state='withdrawn' WHERE task=? AND state='current'").run(task);
            if (this.currentCount(task) !== 0)
                throw new Error(`内部校验失败：${task} 打回后仍有 current 快照`);
            return undefined;
        }
        if (!x.final) {
            if (this.currentCount(task) > 1)
                throw new Error(`内部校验失败：${task} 有多个 current 快照`);
            return undefined;
        }
        this.db.prepare("UPDATE ledger_snapshots SET state='superseded' WHERE task=? AND state='current'").run(task);
        const plan = x.plan;
        const ins = this.db.prepare('INSERT INTO ledger_snapshots(task,review_seq,gate,reviewed_at,reviewed_by,summary,manifest_status,manifest_source,manifest_note,cost_json,origin,state,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(task, reviewSeq, x.gate, x.at, x.by, x.summary, plan.status, plan.source, plan.note, x.costJson, x.origin, 'current', x.at);
        const sid = Number(ins.lastInsertRowid);
        this.insertArtifacts(sid, plan.artifacts, x.at, 'review');
        if (this.currentCount(task) !== 1)
            throw new Error(`内部校验失败：${task} 验收后 current 快照不是 1 个`);
        return sid;
    }
    recordLive(x: {
        task: string;
        eventSeq: number;
        at: string;
        gate: string | null;
        verdict: '通过' | '打回';
        final: boolean;
        by: string;
        summary: string;
        plan: ManifestPlan;
        cost: CostFact | null;
    }): {
        reviewSeq: number;
        snapshotId?: number;
        manifest?: ManifestPlan['status'];
        artifacts?: number;
    } {
        return this.store.tx(() => {
            const r = this.db.prepare('INSERT INTO ledger_reviews(task,event_seq,at,gate,verdict,final,by,summary,origin,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(x.task, x.eventSeq, x.at, x.gate, x.verdict, x.final && x.verdict === '通过' ? 1 : 0, x.by, x.summary, 'live', x.at);
            const seq = Number(r.lastInsertRowid);
            const sid = this.applyReviewToSnapshots(x.task, seq, {
                at: x.at, gate: x.gate, by: x.by, summary: x.summary, verdict: x.verdict, final: x.final && x.verdict === '通过',
                origin: 'live', plan: x.plan, costJson: JSON.stringify(x.cost ?? {}),
            });
            return sid === undefined
                ? { reviewSeq: seq }
                : { reviewSeq: seq, snapshotId: sid, manifest: x.plan.status, artifacts: x.plan.artifacts.length };
        });
    }
    backfill(): {
        reviews: number;
        errors: number;
    } {
        const events = this.store.events({ type: 'task/reviewed' });
        const existing = new Set<number>();
        for (const r of this.db.prepare('SELECT event_seq FROM ledger_reviews').all() as unknown as Array<{
            event_seq: number;
        }>)
            existing.add(Number(r.event_seq));
        if (!events.some(e => !existing.has(e.seq)))
            return { reviews: 0, errors: 0 };
        const now = bjtIso(this.clock());
        return this.store.tx(() => {
            const errors: string[] = [];
            let added = 0;
            let snapshots = 0;
            let lastEventSeq = 0;
            for (const e of events) {
                if (existing.has(e.seq))
                    continue;
                existing.add(e.seq);
                lastEventSeq = Math.max(lastEventSeq, e.seq);
                if (!e.task) {
                    errors.push(`事件 #${e.seq}：缺少 task，跳过`);
                    continue;
                }
                let d: Record<string, unknown>;
                try {
                    const parsed = JSON.parse(e.data) as unknown;
                    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
                        throw new Error('data 不是对象');
                    d = parsed as Record<string, unknown>;
                }
                catch (err) {
                    errors.push(`事件 #${e.seq}：${errMsg(err)}，跳过`);
                    continue;
                }
                if (d.verdict !== '通过' && d.verdict !== '打回') {
                    errors.push(`事件 #${e.seq}：verdict 既不是通过也不是打回，跳过`);
                    continue;
                }
                const verdict = d.verdict as '通过' | '打回';
                const task = this.store.getTask(e.task);
                const light = task?.kind === 'light';
                const final = verdict === '通过' && (d.final === true || light);
                const gate = typeof d.gate === 'string' && d.gate ? d.gate : null;
                const notes = typeof d.notes === 'string' ? d.notes : '';
                const by = typeof d.by === 'string' ? d.by : '';
                const summary = clip(notes, SUMMARY_MAX);
                const r = this.db.prepare('INSERT INTO ledger_reviews(task,event_seq,at,gate,verdict,final,by,summary,origin,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(e.task, e.seq, e.at, gate, verdict, final ? 1 : 0, by, summary, 'backfill', now);
                const reviewSeq = Number(r.lastInsertRowid);
                const sid = this.applyReviewToSnapshots(e.task, reviewSeq, {
                    at: e.at, gate, by, summary, verdict, final, origin: 'backfill',
                    plan: { status: 'missing', source: 'none', note: BACKFILL_NOTE, artifacts: [] }, costJson: '{}',
                });
                if (sid !== undefined)
                    snapshots++;
                added++;
            }
            const summary = { at: now, reviews: added, snapshots, lastEventSeq };
            const val = JSON.stringify(summary);
            if ((this.store.getMeta('ledger:backfill:v1') ?? '') !== val)
                this.store.setMeta('ledger:backfill:v1', val);
            if (errors.length) {
                const ev = JSON.stringify(errors.slice(-50));
                if ((this.store.getMeta('ledger:backfill:errors') ?? '') !== ev)
                    this.store.setMeta('ledger:backfill:errors', ev);
            }
            return { reviews: added, errors: errors.length };
        });
    }
    async registerLegacy(input: {
        task: string;
        parsed: ParsedDeliverables;
        reason: string;
        by: string;
    }): Promise<RegisterResult> {
        const { task, parsed, reason, by } = input;
        if (!this.store.getTask(task))
            throw new LedgerInputError(`没有任务 ${task}`);
        const cur = this.currentSnapshot(task);
        if (!cur)
            throw new LedgerInputError('没有可补录的最终验收（无 final 通过记录）');
        if (cur.manifest_status === 'registered')
            throw new LedgerInputError('该快照的最终清单已登记，不能改；确需更正请由总管重新验收（dlp_review final=true 带新 deliverables）');
        if (parsed.kind === 'none')
            throw new LedgerInputError('补录需要 deliverables 或 deliverablesNote（没有文件类交付物就用 deliverablesNote 声明）');
        let plan: ManifestPlan;
        if (parsed.kind === 'note') {
            plan = { status: 'registered', source: 'none_declared', note: parsed.note, artifacts: [] };
        }
        else {
            plan = await buildManifest(this.env.projectRoot, parsed);
            if (plan.status !== 'registered')
                throw new LedgerInputError(`清单无效，未登记：${plan.note ?? '未知错误'}`);
        }
        const at = bjtIso(this.clock());
        return this.store.tx(() => {
            const cur2 = this.currentSnapshot(task);
            if (!cur2)
                throw new LedgerInputError('没有可补录的最终验收（无 final 通过记录）');
            if (cur2.manifest_status === 'registered')
                throw new LedgerInputError('该快照的最终清单已登记，不能改；确需更正请由总管重新验收（dlp_review final=true 带新 deliverables）');
            if (cur2.manifest_status !== 'missing' && cur2.manifest_status !== 'invalid')
                throw new LedgerInputError('该快照状态不允许补录');
            const roles: Record<string, number> = {};
            for (const a of plan.artifacts)
                roles[a.role] = (roles[a.role] ?? 0) + 1;
            const entries = plan.artifacts.length;
            const previous = { manifestStatus: cur2.manifest_status, manifestSource: cur2.manifest_source, manifestNote: cur2.manifest_note };
            const changes = Number(this.db.prepare("UPDATE ledger_snapshots SET manifest_status='registered', manifest_source='manual_register', manifest_note=? WHERE id=? AND state='current' AND manifest_status IN ('missing','invalid')").run(plan.note, cur2.id).changes);
            if (changes !== 1)
                throw new LedgerInputError('快照状态已变化，未登记，请重试');
            this.insertArtifacts(cur2.id, plan.artifacts, at, 'manual_register');
            this.db.prepare('INSERT INTO ledger_registrations(snapshot_id,at,by,reason,entries) VALUES(?,?,?,?,?)').run(cur2.id, at, by, reason, entries);
            this.store.addEvent({ at, task, type: 'ledger/registered', data: { snapshotId: cur2.id, by, reason, entries, roles, previous } });
            if (this.currentCount(task) !== 1)
                throw new Error(`内部校验失败：${task} 补录后 current 快照不是 1 个`);
            return { task, snapshotId: cur2.id, registered: entries, roles, skipped: 0, at };
        });
    }
    private async checkDrift(arts: LedgerArtifactRow[]): Promise<{
        checked: boolean;
        items: DriftItem[];
    }> {
        const items: DriftItem[] = [];
        for (const a of arts) {
            const base = { ord: a.ord, role: a.role, path: a.path, registeredBytes: a.bytes, registeredSha256: a.sha256 };
            try {
                const st = fs.statSync(a.path);
                if (!st.isFile()) {
                    items.push({ ...base, status: 'missing', currentBytes: null, currentSha256: null });
                    continue;
                }
                const h = await hashFileStream(a.path);
                if (h.bytes !== a.bytes)
                    items.push({ ...base, status: 'size_changed', currentBytes: h.bytes, currentSha256: h.sha256 });
                else if (h.sha256 !== a.sha256)
                    items.push({ ...base, status: 'modified', currentBytes: h.bytes, currentSha256: h.sha256 });
                else
                    items.push({ ...base, status: 'unchanged', currentBytes: h.bytes, currentSha256: h.sha256 });
            }
            catch {
                items.push({ ...base, status: 'missing', currentBytes: null, currentSha256: null });
            }
        }
        return { checked: true, items };
    }
    async queryTasks(opts: QueryOptions, deps?: LedgerDeps): Promise<Record<string, unknown>> {
        const db = this.store.db;
        const generatedAt = bjtIso(this.clock());
        const project = this.env.projectName;
        const allTasks = this.store.listTasks();
        const allReviews = db.prepare('SELECT * FROM ledger_reviews ORDER BY seq').all() as unknown as LedgerReviewRow[];
        const allSnaps = db.prepare('SELECT * FROM ledger_snapshots ORDER BY id').all() as unknown as LedgerSnapshotRow[];
        const allArts = db.prepare('SELECT * FROM ledger_artifacts ORDER BY snapshot_id, ord, id').all() as unknown as LedgerArtifactRow[];
        const allRegs = db.prepare('SELECT * FROM ledger_registrations ORDER BY id').all() as unknown as LedgerRegistrationRow[];
        const reviewsBy = new Map<string, LedgerReviewRow[]>();
        for (const r of allReviews) {
            const a = reviewsBy.get(r.task) ?? [];
            a.push(r);
            reviewsBy.set(r.task, a);
        }
        const snapsBy = new Map<string, LedgerSnapshotRow[]>();
        for (const s of allSnaps) {
            const a = snapsBy.get(s.task) ?? [];
            a.push(s);
            snapsBy.set(s.task, a);
        }
        const artsBy = new Map<number, LedgerArtifactRow[]>();
        for (const a of allArts) {
            const x = artsBy.get(a.snapshot_id) ?? [];
            x.push(a);
            artsBy.set(a.snapshot_id, x);
        }
        const regBy = new Map<number, LedgerRegistrationRow>();
        for (const r of allRegs)
            regBy.set(r.snapshot_id, r);
        const byState: Record<string, number> = {};
        for (const t of allTasks)
            byState[t.state] = (byState[t.state] ?? 0) + 1;
        const total = allTasks.length;
        const orphanIds = new Set(allTasks.filter(t => !END_STATES.has(t.state) && deps?.ownership?.(t.id) === 'orphaned').map(t => t.id));
        const openAskRows = this.store.openAsks();
        const heldAskRows = this.store.heldAsks();
        const answeredAskRows = this.store.answeredAsks();
        const currentFinal = allSnaps.filter(s => s.state === 'current').length;
        const costCache = new Map<string, CostFact>();
        const getCost = async (owner: string): Promise<CostFact> => {
            const hit = costCache.get(owner);
            if (hit)
                return hit;
            let c: CostFact;
            try {
                c = await this.env.costFact(owner);
            }
            catch (e) {
                c = unknownCost(owner, generatedAt, `读取用量失败：${errMsg(e)}`, '¥');
            }
            costCache.set(owner, c);
            return c;
        };
        const viewOf = async (t: TaskRow, withDrift: boolean): Promise<TaskView> => {
            const revs = reviewsBy.get(t.id) ?? [];
            const snaps = snapsBy.get(t.id) ?? [];
            const cur = snapCurrent(snaps);
            const lastSnap = snaps.length ? snaps[snaps.length - 1]! : undefined;
            const chosen = cur ?? lastSnap;
            const sess = this.store.getSession(t.owner);
            const shortOwner = t.owner.includes('.') ? t.owner.slice(t.owner.lastIndexOf('.') + 1) : t.owner;
            const gates = this.store.gatesFor(t.id);
            const gd = gates.find(g => g.gate === t.gate);
            const rv = deps?.receiptView ? deps.receiptView(t.id, t.gate) : null;
            const open = openAskRows.filter(a => a.task === t.id);
            const held = heldAskRows.filter(a => a.task === t.id);
            const answered = answeredAskRows.filter(a => a.task === t.id);
            const items = open.slice(0, 5).map(a => ({ code: a.code, question: clip(a.question, 200), options: parseOptions(a.options).map(o => clip(o, 60)) }));
            const heldItems = held.slice(0, 5).map(a => ({ code: a.code, question: clip(a.question, 200), reason: a.reason, taskState: a.taskState }));
            const latestRow = revs.length ? revs[revs.length - 1]! : undefined;
            const latest: LatestView | null = latestRow ? {
                seq: latestRow.seq, eventSeq: latestRow.event_seq, verdict: latestRow.verdict, gate: latestRow.gate,
                final: latestRow.final === 1, at: latestRow.at, by: latestRow.by, summary: clip(latestRow.summary, SUMMARY_MAX),
            } : null;
            const originSet = new Set(revs.map(r => r.origin));
            const source = revs.length === 0 ? 'tasks_only' : originSet.size === 1 ? (originSet.has('live') ? 'live' : 'backfill') : 'mixed';
            let final: FinalView = { state: 'none', rejections: this.rejectionsFor(t.id, 5) };
            if (chosen) {
                const arts = artsBy.get(chosen.id) ?? [];
                const reg = regBy.get(chosen.id);
                const fv: FinalView = {
                    state: chosen.state, snapshotId: chosen.id, origin: chosen.origin, reviewSeq: chosen.review_seq,
                    reviewedAt: chosen.reviewed_at, reviewedBy: chosen.reviewed_by, gate: chosen.gate, summary: clip(chosen.summary, SUMMARY_MAX),
                    manifest: { status: chosen.manifest_status, source: chosen.manifest_source, note: chosen.manifest_note ? clip(chosen.manifest_note, NOTE_MAX) : null },
                    artifacts: arts.map(a => ({ ord: a.ord, role: a.role, path: a.path, bytes: a.bytes, sha256: a.sha256, source: a.source, registeredAt: a.registered_at })),
                    registration: reg ? { at: reg.at, by: reg.by, reason: clip(reg.reason, NOTE_MAX), entries: reg.entries } : null,
                    cost: (() => { try {
                        const o = JSON.parse(chosen.cost_json) as Record<string, unknown>;
                        return o && typeof o === 'object' ? o : {};
                    }
                    catch {
                        return {};
                    } })(),
                    drift: { checked: false, items: [] },
                    assurance: this.assuranceForSnapshot(chosen),
                    rejections: this.rejectionsFor(t.id, 5),
                };
                if (withDrift && cur && chosen.state === 'current' && chosen.manifest_status === 'registered' && arts.length > 0)
                    fv.drift = await this.checkDrift(arts);
                else if (withDrift && cur && chosen.state === 'current' && chosen.manifest_status === 'registered')
                    fv.drift = { checked: true, items: [] };
                if (chosen.state === 'current' && deps?.evidenceForReview) {
                    const evl = deps.evidenceForReview(t.id, chosen.review_seq);
                    const lr = revs.find(r => r.seq === chosen.review_seq);
                    fv.evidencePointer = {
                        task: t.id, gate: chosen.gate ?? t.gate ?? '', snapshotId: chosen.id, reviewSeq: chosen.review_seq ?? 0,
                        reviewEventSeq: lr?.event_seq ?? 0,
                        receiptId: evl?.receiptId ?? null, receiptVersion: evl?.version ?? null, receiptDigest: evl?.digest ?? null,
                        receiptVerification: evl?.verification === 'verified' || evl?.verification === 'text_only' ? evl.verification : null,
                    };
                }
                if (chosen.state === 'current' && deps?.specBasis)
                    fv.specBasis = deps.specBasis(chosen.id);
                final = fv;
            }
            const cost = await getCost(t.owner);
            const view: TaskView = {
                id: t.id, title: t.title, kind: t.kind, state: t.state,
                owner: sess ? { id: t.owner, name: sess.title, status: sess.status } : { id: t.owner, name: shortOwner, status: 'unknown', unknown: true },
                gate: { current: t.gate, title: gd?.title ?? null, defined: gates.map(g => g.gate) },
                source, acceptance: { latest }, final, cost,
                asks: {
                    open: open.length, answered: answered.length, held: held.length, items, heldItems,
                    ...(open.length > items.length ? { moreOpen: open.length - items.length } : {}),
                    ...(held.length > heldItems.length ? { moreHeld: held.length - heldItems.length } : {}),
                },
                receipt: rv,
            };
            if (deps?.specAdopted)
                view.specAdopted = deps.specAdopted(t.id);
            if (orphanIds.has(t.id)) {
                view.ownership = 'orphaned';
                view.ownerClosed = true;
                view.orphaned = true;
            }
            return view;
        };
        const countsBase = { total, shown: 0, byState, orphaned: orphanIds.size, openAsks: openAskRows.length, currentFinal };
        if (opts.task) {
            const t = allTasks.find(x => x.id === opts.task);
            if (!t)
                throw new LedgerInputError(`没有任务 ${opts.task}`);
            const view = await viewOf(t, true);
            const revs = reviewsBy.get(t.id) ?? [];
            const snaps = snapsBy.get(t.id) ?? [];
            if (opts.format === 'json') {
                const history = buildHistory(revs, snaps);
                view.acceptance.history = history;
                return { format: 'json', project, generatedAt, counts: { ...countsBase, shown: 1 }, truncated: false, omittedTasks: 0, tasks: [view] };
            }
            const text = this.renderDetail(t, view, revs, snaps, allArts, artMap(artsBy), regBy);
            return { format: 'text', project, generatedAt, text, counts: { ...countsBase, shown: 1 }, truncated: false, omittedTasks: 0 };
        }
        const filtered = allTasks.filter(t => {
            if (opts.state !== undefined && t.state !== opts.state)
                return false;
            if (opts.gate !== undefined && normGateId(t.gate ?? '') !== opts.gate)
                return false;
            if (opts.owner !== undefined) {
                const o = opts.owner;
                if (!(t.owner === o || t.owner.endsWith(`.${o}`) || t.owner.endsWith(`-${o}`) || t.owner.endsWith(`_${o}`)))
                    return false;
            }
            return true;
        });
        const latestAt = (id: string): string | undefined => { const a = reviewsBy.get(id); return a?.length ? a[a.length - 1]!.at : undefined; };
        filtered.sort((a, b) => {
            const ea = END_STATES.has(a.state), eb = END_STATES.has(b.state);
            if (ea !== eb)
                return ea ? 1 : -1;
            if (!ea)
                return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
            const ta = latestAt(a.id) ?? a.updated_at, tb = latestAt(b.id) ?? b.updated_at;
            if (ta !== tb)
                return ta < tb ? 1 : -1;
            return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
        if (opts.format === 'json') {
            const selected: TaskView[] = [];
            let used = 0;
            for (const t of filtered) {
                if (selected.length >= opts.limit)
                    break;
                const full = await viewOf(t, true);
                const { specAdopted: _briefAdopted, ...briefBase } = full;
                void _briefAdopted;
                const v: TaskView = { ...briefBase, receipt: receiptSlim(receiptFull(full.receipt)) };
                const size = JSON.stringify(v).length + 2;
                if (selected.length > 0 && used + size > BRIEF_BUDGET - 900)
                    break;
                selected.push(v);
                used += size;
            }
            const omittedTasks = filtered.length - selected.length;
            return {
                format: 'json', project, generatedAt, counts: { ...countsBase, shown: selected.length },
                truncated: omittedTasks > 0, omittedTasks, tasks: selected,
            };
        }
        const active = filtered.filter(t => !END_STATES.has(t.state) && !orphanIds.has(t.id));
        const filteredOrphans = filtered.filter(t => orphanIds.has(t.id));
        const endedTotal = total - allTasks.filter(t => !END_STATES.has(t.state)).length;
        const fmtBreak = (entries: Array<[
            string,
            number
        ]>) => entries.length ? entries.map(([k, v]) => `${k} ${v}`).join('、') : '无';
        const normalInState: Record<string, number> = {};
        for (const t of allTasks)
            if (!END_STATES.has(t.state) && !orphanIds.has(t.id))
                normalInState[t.state] = (normalInState[t.state] ?? 0) + 1;
        const inState = Object.entries(normalInState) as Array<[
            string,
            number
        ]>;
        const endState = Object.entries(byState).filter(([k]) => END_STATES.has(k)) as Array<[
            string,
            number
        ]>;
        const normalInFlight = allTasks.filter(t => !END_STATES.has(t.state) && !orphanIds.has(t.id)).length;
        const filteredOn = opts.state !== undefined || opts.gate !== undefined || opts.owner !== undefined;
        if (total === 0) {
            const text = `项目台账 ${project} ｜ 没有任务（0）｜ 只读 · 生成于 ${generatedAt}\n（还没有派发的任务。派发后 dlp_dispatch 会写入 tasks；总管验收后才会出现在台账里。）`;
            return { format: 'text', project, generatedAt, text, counts: { ...countsBase, shown: 0 }, truncated: false, omittedTasks: 0 };
        }
        const header = filteredOn
            ? `项目台账 ${project} ｜ 筛选后 ${filtered.length} / 共 ${total} 个任务（在途 ${active.length} · 已结束 ${filtered.length - active.length - filteredOrphans.length} · 孤儿 ${filteredOrphans.length}）｜ 只读 · 生成于 ${generatedAt}`
            : `项目台账 ${project} ｜ 共 ${total} 个任务：在途 ${normalInFlight}${inState.length ? `（${fmtBreak(inState)}）` : ''} · 已结束 ${endedTotal}${endState.length ? `（${fmtBreak(endState)}）` : ''} · 孤儿 ${orphanIds.size}｜ 只读 · 生成于 ${generatedAt}`;
        const lines: string[] = [header];
        if (filtered.length === 0) {
            lines.push('（没有匹配筛选条件的任务）');
            const text = lines.join('\n');
            return { format: 'text', project, generatedAt, text, counts: { ...countsBase, shown: 0 }, truncated: false, omittedTasks: 0 };
        }
        const attnCandidates = filtered.filter(t => !END_STATES.has(t.state) && !orphanIds.has(t.id));
        const attnTasks = attnCandidates.slice(0, 3);
        const attn = attnTasks.length
            ? attnTasks.map(t => `${t.id} ${t.state}${t.gate ? `·当前 ${t.gate}` : ''}${(reviewsBy.get(t.id)?.length ?? 0) === 0 ? '，尚无验收记录' : ''}`).join('；') + (attnCandidates.length > attnTasks.length ? ' 等' : '')
            : '无在途任务';
        lines.push(`需要总管注意：${attn}。｜ 未决问题：${openAskRows.length} 条${orphanIds.size ? ` ｜ 孤儿任务：${orphanIds.size}` : ''}`);
        if (filteredOrphans.length) {
            const shownOrphans = filteredOrphans.slice(0, 10);
            lines.push(`⚠ 孤儿任务（原负责人会话已关闭，不算正常在途；用 dlp_reassign 转给 active 成员）：${shownOrphans.map(t => {
                const s = this.store.getSession(t.owner);
                const short = t.owner.includes('.') ? t.owner.slice(t.owner.lastIndexOf('.') + 1) : t.owner;
                return `${t.id} ${t.state}${t.gate ? `·${t.gate}` : ''}（${s?.title ?? short}${s?.title && s.title !== short ? `/${short}` : ''}${s?.closed_at ? `，关闭 ${fmtTime(s.closed_at)}` : ''}）`;
            }).join('；')}${filteredOrphans.length > shownOrphans.length ? ` 等 ${filteredOrphans.length} 个` : ''}`);
        }
        if (filtered.length <= 12) {
            const quick = filtered.map(t => {
                const snaps = snapsBy.get(t.id) ?? [];
                const cur = snapCurrent(snaps);
                const last = snaps.length ? snaps[snaps.length - 1]! : undefined;
                const s = cur ?? last;
                const q = !s ? '未验收' : s.state === 'withdrawn' ? '已撤销' : s.manifest_status === 'registered'
                    ? (s.manifest_source === 'none_declared' ? '无文件类交付物' : '已登记')
                    : s.manifest_status === 'invalid' ? '清单无效（需补录）' : '需补录';
                return `${t.id} ${q}`;
            });
            if (quick.length)
                lines.push(`最终件速查：${quick.join(' · ')}`);
        }
        lines.push('────────────────────────');
        let text = lines.join('\n') + '\n';
        let shown = 0;
        const selectedTasks: TaskRow[] = [];
        const views = new Map<string, TaskView>();
        for (const t of filtered) {
            if (shown >= opts.limit)
                break;
            const v = await viewOf(t, false);
            const block = renderBriefBlock(t, v, (reviewsBy.get(t.id)?.length ?? 0));
            const reserve = 220;
            if (shown > 0 && text.length + block.length + reserve > BRIEF_BUDGET)
                break;
            text += block;
            selectedTasks.push(t);
            views.set(t.id, v);
            shown++;
        }
        const omitted = filtered.length - shown;
        const ownerCounts = new Map<string, number>();
        for (const t of selectedTasks)
            ownerCounts.set(t.owner, (ownerCounts.get(t.owner) ?? 0) + 1);
        if ([...ownerCounts.values()].some(n => n > 1)) {
            text += '注：同一负责人的成本是会话累计（含名下全部任务，不分摊），多任务行重复显示，勿相加当项目合计。\n';
        }
        text += '成本口径：均为负责人会话累计（含其名下全部任务，不分摊），不估算、不汇总；同一负责人多任务勿相加。\n';
        if (omitted > 0) {
            text += `…输出已截断：另有 ${omitted} 个任务未显示（共 ${filtered.length}；按 state/gate 筛选或 task= 查看单个）。`;
        }
        return {
            format: 'text', project, generatedAt, text, counts: { ...countsBase, shown }, truncated: omitted > 0, omittedTasks: omitted,
        };
    }
    private renderDetail(t: TaskRow, view: TaskView, revs: LedgerReviewRow[], snaps: LedgerSnapshotRow[], allArts: LedgerArtifactRow[], artsBy: Map<number, LedgerArtifactRow[]>, regBy: Map<number, LedgerRegistrationRow>): string {
        const L: string[] = [];
        const ended = END_STATES.has(t.state);
        const sess = this.store.getSession(t.owner);
        const gates = this.store.gatesFor(t.id);
        const gd = gates.find(g => g.gate === t.gate);
        L.push(`${t.id} · ${clip(t.title, 120)}`);
        const ownerStatus = view.owner.unknown ? '会话未知' : sess?.status === 'active' ? 'active' : sess?.status === 'closed' ? '已关闭' : (sess?.status ?? 'unknown');
        L.push(`状态：${t.state} · 类型：${t.kind} · 负责人：${view.owner.name}（${view.owner.id}，${ownerStatus}）`);
        if (view.ownership === 'orphaned')
            L.push('⚠ 孤儿任务：负责人会话已关闭，不算正常在途；可用 dlp_reassign 转给 active 成员（不改 state/gate/attempt）。');
        L.push(`闸门：${t.gate ? `${ended ? '最后/当前' : '当前'} ${t.gate}${gd ? `「${clip(gd.title, 40)}」` : ''}` : '无'} · 已定义 ${gates.length} 个：${gates.length ? gates.map(g => `${g.gate} ${g.title}`).join(' / ') : '无'}`);
        const sourceDesc: Record<string, string> = {
            backfill: '由本库 task/reviewed 事件回填，非新验收', live: '新验收（live）写入', mixed: '部分历史回填、部分新验收', tasks_only: '尚无验收记录（只在 tasks 里）',
        };
        L.push(`台账来源：${view.source}（${sourceDesc[view.source] ?? view.source}）`);
        const pushAdopted = () => {
            const ad = view.specAdopted;
            if (!ad)
                return;
            if (!ad.tracked)
                L.push('规范采用：未记录（该任务在规范版本化前派活，历史不补录）');
            else if (!ad.items.length)
                L.push('规范采用：未绑定（派活时未指定规范）');
            else
                L.push('规范采用：' + ad.items.map(i => `${i.spec}@v${i.version}《${clip(i.title, 40)}》${i.relation === 'current' ? '（现行版）' : `（现行 v${i.latestVersion}，旧版）`}`).join(' · '));
        };
        const pushBasis = (snapshotId: number) => {
            const sb = view.final.specBasis;
            if (!sb)
                return;
            if (sb.state === 'bound') {
                L.push(`规范依据（快照#${snapshotId} 定格）：`);
                for (const i of sb.items) {
                    L.push(`  - ${i.spec}@v${i.version}《${clip(i.title, 40)}》 · 现行 v${i.latestVersion} · ${i.relation === 'current' ? '符合现行版' : '按旧版合格（现行已升版；如需按新版，任务已结案则只能新任务采用新版）'}`);
                }
            }
            else if (sb.state === 'unbound')
                L.push(`规范依据（快照#${snapshotId} 定格）：未绑定（验收时任务未采用任何规范）`);
            else
                L.push(`规范依据（快照#${snapshotId} 定格）：未记录（历史任务/旧流程，不补录）`);
        };
        const latest = revs.length ? revs[revs.length - 1]! : undefined;
        if (!latest)
            L.push('最近验收：未验收');
        else {
            L.push(`最近验收：${verdictText(latest.verdict, latest.final === 1)} · ${latest.gate ?? '—'} · ${fmtTime(latest.at)} · 验收人 ${latest.by} · 事件 #${latest.event_seq}`);
            L.push(`  摘要：${clip(latest.summary, SUMMARY_MAX)}`);
        }
        const cur = snapCurrent(snaps);
        const chosen = cur ?? (snaps.length ? snaps[snaps.length - 1]! : undefined);
        if (!chosen) {
            L.push('最终快照：无（尚无 final 通过记录）');
            pushAdopted();
            L.push('漂移检查：未执行（无最终快照）');
            const rejs0 = view.final.rejections ?? [];
            if (rejs0.length) {
                L.push(`最近被拒的签字（最近 ${rejs0.length} 条）：`);
                for (const r of rejs0)
                    L.push(`  - ${fmtTime(r.at)} · ${r.code} · 请求回执 ${r.requestedReceiptId ?? '—'} · ${clip(r.message, 260)} · 当时状态 ${JSON.stringify(r.observed ?? {})}`);
            }
        }
        else {
            const arts = artsBy.get(chosen.id) ?? [];
            const review = revs.find(r => r.seq === chosen.review_seq);
            L.push(`最终快照：#${chosen.id}（${chosen.state} · 事件 #${review?.event_seq ?? '?'} · ${fmtTime(chosen.reviewed_at)} · ${chosen.origin}）`);
            if (chosen.state === 'withdrawn')
                L.push('  ⚠ 已撤销（打回后无有效最终快照；历史仍保留）');
            pushAdopted();
            pushBasis(chosen.id);
            const note = chosen.manifest_note ? clip(chosen.manifest_note, NOTE_MAX) : null;
            const finals = arts.filter(a => a.role === 'final');
            const others = arts.filter(a => a.role !== 'final');
            const assure = view.final.assurance;
            if (assure)
                L.push(`  验收凭据徽标：${assure.amber ? '⚠ 琥珀 · ' : '绿 · '}${assure.labels.join('；')} [${assure.grade}]`);
            if (chosen.manifest_status === 'registered' && chosen.manifest_source === 'none_declared') {
                L.push(`  最终交付物：无文件类交付物（总管声明：${note ?? '（无说明）'}）`);
            }
            else if (chosen.manifest_status === 'registered') {
                L.push(`  最终交付物（role=final，${finals.length} 项）：`);
                for (const a of finals)
                    L.push(artifactLine(a, this.env.projectRoot));
                if (others.length) {
                    L.push(`  非最终件（${others.length} 项）：`);
                    for (const a of others)
                        L.push(artifactLine(a, this.env.projectRoot));
                }
                else
                    L.push('  非最终件：无');
            }
            else if (chosen.manifest_status === 'invalid') {
                L.push('  最终交付物（role=final）：清单无效，未登记（需补录；0 条 artifacts，不写入任何哈希）');
                L.push(`  原因：${note ?? '（无说明）'}`);
            }
            else {
                L.push('  最终交付物（role=final）：未登记（需补录）');
                L.push(`  说明：${note ?? '（无说明）'}`);
            }
            const rejs = view.final.rejections ?? [];
            if (rejs.length) {
                L.push(`  最近被拒的签字（最近 ${rejs.length} 条）：`);
                for (const r of rejs)
                    L.push(`  - ${fmtTime(r.at)} · ${r.code} · 请求回执 ${r.requestedReceiptId ?? '—'} · ${clip(r.message, 260)} · 当时状态 ${JSON.stringify(r.observed ?? {})}`);
            }
            const reg = regBy.get(chosen.id);
            if (reg)
                L.push(`  补录：${fmtTime(reg.at)} · by ${reg.by} · 理由 ${clip(reg.reason, NOTE_MAX)} · ${reg.entries} 项`);
            const frozen = costFromJson(chosen.cost_json);
            L.push(frozen ? `  定格成本：${costText(frozen)}（定格于验收时）` : '  定格成本：未知（验收时未记录成本）');
            if (view.final.drift?.checked) {
                const items = view.final.drift.items;
                const bad = items.filter(i => i.status !== 'unchanged');
                if (!items.length)
                    L.push('漂移检查：未执行（无已登记文件）');
                else if (!bad.length)
                    L.push(`漂移检查（登记时 → 现在）：${items.length} 项均 unchanged（未变更）`);
                else {
                    L.push(`漂移检查（登记时 → 现在）：⚠ 已漂移 ${bad.length} / ${items.length} 项（其余 unchanged）`);
                    for (const i of bad) {
                        const name = relPath(i.path, this.env.projectRoot);
                        const now = i.currentBytes === null ? '文件缺失' : `${i.currentBytes} B  sha256 ${i.currentSha256 ?? '—'}`;
                        const label = i.status === 'missing' ? 'missing（文件缺失）' : i.status === 'modified' ? 'modified（内容已变）' : 'size_changed（大小已变）';
                        L.push(`  ⚠ 已漂移 ${label}：${name} · 登记 ${i.registeredBytes} B sha256 ${i.registeredSha256} → 现在 ${now}`);
                    }
                }
            }
            else
                L.push('漂移检查：未执行（无已登记文件，或不是 current 已登记快照）');
        }
        const ep = view.final.evidencePointer;
        if (ep) {
            L.push(ep.receiptId !== null
                ? `证据指针：${ep.task} · 快照#${ep.snapshotId} · 回执#${ep.receiptId} v${ep.receiptVersion} ✅机器校验 · digest ${(ep.receiptDigest ?? '').slice(0, 12)}`
                : `证据指针：${ep.task} · 快照#${ep.snapshotId} · 回执：未关联（旧流程/仅文本）`);
        }
        const rv = receiptFull(view.receipt);
        if (rv && rv.current) {
            const c = rv.current;
            L.push('证据回执（成员自报；机器校验≠验收结论；命令仅声明未执行）：');
            L.push(`  当前 v${c.version} #${c.id} · ${c.reportState} · ${c.kind === 'text' ? '仅文本' : '结构化'} · ${c.label}${rv.attemptToken ? ` · attempt ${rv.attemptToken}` : ''} · digest ${c.digest.slice(0, 12)} · 提交人 ${c.submittedBy}`);
            L.push(`  有效就绪：${rv.validReady ? '是' : `否（${rv.validReadyReason ?? '未知原因'}）`}`);
            if (c.artifacts.length) {
                L.push(`  回执产物（${c.artifacts.length} 项，报告时实测）：`);
                for (const a of c.artifacts.slice(0, 10)) {
                    L.push(`    [${a.role}] ${a.displayPath || a.path} · ${a.actual ? `${a.actual.bytes.toLocaleString('en-US')} B · sha256 ${a.actual.sha256 ?? '—'}` : '—'} · 报告时 ${a.status}${a.reason ? `（${a.reason}）` : ''}`);
                }
                if (c.artifacts.length > 10)
                    L.push(`    …另 ${c.artifacts.length - 10} 项未展开`);
            }
            if (rv.linkedFinal)
                L.push(`  验收关联：最终快照#${rv.linkedFinal.snapshotId}（review seq${rv.linkedFinal.reviewSeq}，${rv.linkedFinal.linkKind === 'explicit' ? '显式' : rv.linkedFinal.linkKind === 'auto' ? '自动' : rv.linkedFinal.linkKind}）`);
            else
                L.push('  验收关联：当前回执尚未关联最终快照');
            for (const h of rv.history) {
                if (h.id === c.id)
                    continue;
                const hv = h.verification === 'verified' ? '机器校验通过' : h.verification === 'failed' ? '机器校验失败' : h.verification === 'unverified' ? '未附可校验产物' : '仅文本';
                L.push(`  历史：v${h.version} #${h.id} ${h.gate || '—'} ${h.reportState} ${hv}${h.superseded ? ' · 已被替代' : ''}`);
            }
        }
        const open = this.store.openAsks().filter(a => a.task === t.id);
        const held = this.store.heldAsks().filter(a => a.task === t.id);
        const answered = this.store.answeredAsks().filter(a => a.task === t.id);
        if (!open.length)
            L.push(`未决事项：无（open 0；已答 ${answered.length} 条，不计未决）`);
        else {
            L.push(`未决事项：${open.length} 条（open ${open.length}；已答 ${answered.length} 条）`);
            for (const a of open.slice(0, 5)) {
                L.push(`  - ${a.code} ${clip(a.question, 200)}`);
                const opts = parseOptions(a.options);
                if (opts.length)
                    L.push(`    选项：${opts.map(o => clip(o, 60)).join(' / ')}`);
            }
            if (open.length > 5)
                L.push(`  另有 ${open.length - 5} 条待定未显示，只报数量与题干前 5`);
        }
        if (held.length) {
            L.push(`遗留待处置：${held.length} 条（不计未决；任务已结案/闸门或轮次已变，需显式作废、转办或去原任务回答）`);
            for (const a of held.slice(0, 5)) {
                const why = a.reason === 'task-terminal' ? '任务已结案' : '闸门/轮次已变';
                L.push(`  - ${a.code} ${clip(a.question, 200)}（${why}，原任务 ${a.taskState || '未知'}）`);
            }
            if (held.length > 5)
                L.push(`  另有 ${held.length - 5} 条遗留待处置未显示，只报数量与题干前 5`);
        }
        const hist = revs.length > 20 ? revs.slice(revs.length - 20) : revs;
        L.push(`验收历史（共 ${revs.length} 条，按时间升序${revs.length > 20 ? `；显示最近 20 条，更早 ${revs.length - 20} 条未展开，见 events 或验收记录` : ''}）：`);
        if (!revs.length)
            L.push('  （无验收记录）');
        const actions = historyActions(revs, snaps);
        for (const r of hist) {
            const snap = snaps.find(s => s.review_seq === r.seq);
            const snapPart = snap ? `快照 #${snap.id} → ${snap.state}${snap.state === 'superseded' ? '（被后续验收取代）' : snap.state === 'withdrawn' ? '（已撤销）' : ''}` : (actions.get(r.seq) ?? '');
            L.push(`  #${r.event_seq}  ${fmtTime(r.at)}  ${r.gate ?? '—'}  ${r.verdict}${r.final === 1 ? ' final' : ''}  ${snapPart}  摘要：${clip(r.summary, 60)}`);
        }
        L.push(`成本（负责人会话累计，含该负责人名下全部任务，不分摊）：${costText(view.cost)}`);
        L.push('项目合计：不汇总（会话累计口径重叠）');
        let text = L.join('\n');
        if (text.length > DETAIL_BUDGET) {
            const tail = `\n…详情超过 ${DETAIL_BUDGET} 字预算，后面内容已截断（完整数据在项目库 ledger_* 表；可用 format=json 查看同口径字段）。`;
            let acc = '';
            for (const line of L) {
                const next = acc ? `${acc}\n${line}` : line;
                if (next.length + tail.length > DETAIL_BUDGET)
                    break;
                acc = next;
            }
            text = acc + tail;
        }
        return text;
    }
}
function snapCurrent(snaps: LedgerSnapshotRow[]): LedgerSnapshotRow | undefined {
    return snaps.find(s => s.state === 'current');
}
function verdictText(verdict: string, final: boolean): string {
    return verdict === '通过' ? `✓ 通过${final ? '（final）' : ''}` : '✗ 打回';
}
function buildHistory(revs: LedgerReviewRow[], snaps: LedgerSnapshotRow[]): HistoryView[] {
    const actions = historyActions(revs, snaps);
    return revs.map(r => {
        const snap = snaps.find(s => s.review_seq === r.seq);
        return {
            seq: r.seq, eventSeq: r.event_seq, verdict: r.verdict, gate: r.gate, final: r.final === 1, at: r.at, by: r.by,
            summary: clip(r.summary, SUMMARY_MAX),
            ...(snap ? { snapshotId: snap.id, snapshotState: snap.state } : actions.has(r.seq) ? { snapshotState: 'withdrawn' } : {}),
        };
    });
}
function historyActions(revs: LedgerReviewRow[], snaps: LedgerSnapshotRow[]): Map<number, string> {
    const m = new Map<number, string>();
    let curId: number | null = null;
    for (const r of revs) {
        const snap = snaps.find(s => s.review_seq === r.seq);
        if (r.verdict === '打回') {
            if (curId !== null)
                m.set(r.seq, `快照 #${curId} → withdrawn（已撤销）`);
            curId = null;
        }
        else if (snap) {
            curId = snap.id;
        }
    }
    return m;
}
function artifactLine(a: LedgerArtifactRow, projectRoot: string | undefined): string {
    return `    ${a.role.padEnd(12)} ${relPath(a.path, projectRoot)}   ${a.bytes.toLocaleString('en-US')} B  sha256 ${a.sha256}  登记于 ${fmtTime(a.registered_at)}（${a.source}）`;
}
function relPath(abs: string, projectRoot: string | undefined): string {
    if (!projectRoot)
        return abs;
    try {
        const root = fs.realpathSync.native(projectRoot);
        const rel = path.relative(root, abs);
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel))
            return rel;
    }
    catch { }
    return abs;
}
function artMap(m: Map<number, LedgerArtifactRow[]>): Map<number, LedgerArtifactRow[]> { return m; }
function finalShort(f: FinalView): string {
    if (!f || f.state === 'none')
        return '—（未验收）';
    if (f.state === 'withdrawn')
        return '已撤销（打回后无有效最终快照）';
    const m = f.manifest;
    if (!m)
        return '—（无快照）';
    const arts = f.artifacts ?? [];
    if (m.status === 'registered') {
        if (m.source === 'none_declared')
            return `无文件类交付物（${clip(m.note ?? '总管声明', 40)}）`;
        const finals = arts.filter(a => a.role === 'final');
        const names = finals.slice(0, 2).map(a => path.basename(a.path)).join('、');
        return `已登记（final ${finals.length} 项：${clip(names, 40)}${finals.length > 2 ? ' 等' : ''}）`;
    }
    if (m.status === 'invalid')
        return `清单无效（需补录：${clip((m.note ?? '').replace(/^清单无效：/, ''), 40)}）`;
    return `未登记（需补录${f.origin === 'backfill' ? '：历史回填无结构化清单' : ''}）`;
}
function renderBriefBlock(t: TaskRow, view: TaskView, historyCount: number): string {
    const ended = END_STATES.has(t.state);
    const gate = t.gate ? ` · ${t.gate}${view.gate.title ? ` ${clip(view.gate.title, 20)}` : ''}` : '';
    const line1 = `${t.id} [${t.state}] ${clip(t.title, 80)}${gate}`;
    const os = view.owner.unknown ? '会话未知' : view.owner.status === 'active' ? 'active' : view.owner.status === 'closed' ? '已关闭' : view.owner.status;
    const latest = view.acceptance.latest;
    const latestStr = !latest ? '未验收' : `${verdictText(latest.verdict, latest.final)} · ${latest.gate ?? '—'} · ${fmtTime(latest.at)}${historyCount ? ` · 历史 ${historyCount} 条` : ''}`;
    const costStr = view.cost.state === 'priced' && typeof view.cost.amount === 'number'
        ? `${view.cost.currency}${(Math.round(view.cost.amount * 100) / 100).toFixed(2)}（会话累计，不分摊）`
        : view.cost.state === 'tokens_only' ? `未知（未配置单价）· ${view.cost.tokens ?? 0} tokens` : `未知（${view.cost.reason ?? '暂无用量'}）`;
    const rv = receiptFull(view.receipt);
    let mark = '';
    if (rv && rv.current) {
        const c = rv.current;
        const n = c.artifactCount;
        mark = c.verification === 'verified' ? ` ·回执 v${c.version}✓${c.artifactOk}/${n}`
            : c.verification === 'failed' ? ` ·回执 v${c.version}✗`
                : c.verification === 'unverified' ? ` ·回执 v${c.version}△未附可验产物`
                    : ` ·回执 v${c.version}文本`;
        if (!rv.validReady)
            mark += '（有效就绪：否，详情查看）';
    }
    const line2 = `  ${view.owner.name}（${os}）· ${t.kind} · ${ended ? '最后' : '当前'}闸门 ${t.gate ?? '—'} · 最近验收：${latestStr} · 最终件：${finalShort(view.final)} · 未决 ${view.asks.open}${view.asks.held ? ` · 遗留待处置 ${view.asks.held}` : ''} · 成本：${costStr}${mark}`;
    return `${line1}\n${line2}\n`;
}
