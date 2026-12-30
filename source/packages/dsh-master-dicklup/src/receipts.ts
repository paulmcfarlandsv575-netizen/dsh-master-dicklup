import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { Store, TaskRow, EventRow } from './store.ts';
import { DELIVERABLE_ROLES, hashFileStream, type DeliverableRole } from './ledger.ts';
export const RECEIPT_SCHEMA_VERSION = 1;
export const RECEIPTS_MIGRATION_KEY = 'receipts:v1';
export const RECEIPTS_BACKFILL_META = 'receipts:backfill:v1';
export const RECEIPTS_BACKFILL_ERRORS_META = 'receipts:backfill:errors';
export const RECEIPT_EVIDENCE_MAX_BYTES = 128 * 1024;
export const RECEIPT_MAX_ARTIFACTS = 100;
export const RECEIPT_MAX_COMMANDS = 10;
export const RECEIPT_MAX_LIMITS = 20;
export const RECEIPT_MAX_PATH = 4096;
export const RECEIPT_MAX_COMMAND = 500;
export const RECEIPT_MAX_EXPECTED = 300;
export const RECEIPT_MAX_PURPOSE = 200;
export const RECEIPT_MAX_LIMIT = 300;
export const RECEIPT_MAX_FILE_BYTES = 256 * 1024 * 1024;
export const RECEIPT_MAX_TOTAL_BYTES = 1024 * 1024 * 1024;
export const RECEIPT_MTIME_TOLERANCE_MS = 1;
export const REPORT_STATES = ['进展', '等待', '受阻', '失败', '就绪', '完成'] as const;
export const TERMINAL_STATES = new Set(['完成', '取消']);
export type ReceiptKind = 'structured' | 'text';
export type ReceiptVerification = 'verified' | 'failed' | 'unverified' | 'text_only';
export type ArtifactStatus = 'verified' | 'unclaimed' | 'changed' | 'unreadable' | 'outside_root' | 'missing' | 'not_file' | 'too_large' | 'duplicate' | 'skipped' | 'hash_mismatch' | 'size_mismatch' | 'mtime_mismatch' | 'unreadable_root';
export const FAILED_ARTIFACT_STATUSES: ReadonlySet<string> = new Set<ArtifactStatus>([
    'changed', 'unreadable', 'outside_root', 'missing', 'not_file', 'too_large', 'duplicate',
    'skipped', 'hash_mismatch', 'size_mismatch', 'mtime_mismatch', 'unreadable_root',
]);
export const TEXT_ONLY_LABEL = '仅文本/未附证据（文本线索，不是校验通过）';
export class ReceiptInputError extends Error {
}
export interface EvidenceArtifactInput {
    path: string;
    role: DeliverableRole;
    bytes?: number;
    sha256?: string;
    mtimeMs?: number;
}
export interface NormalizedCommand {
    command: string;
    expected: string;
    purpose?: string;
}
export interface NormalizedEvidence {
    schema: 1;
    artifacts: EvidenceArtifactInput[];
    commands: NormalizedCommand[];
    limits: string[];
}
export interface ClaimedArtifact {
    bytes?: number;
    sha256?: number | string;
    mtimeMs?: number;
}
const EVIDENCE_KEYS = new Set(['schema', 'artifacts', 'commands', 'limits']);
const ARTIFACT_KEYS = new Set(['path', 'role', 'bytes', 'sha256', 'mtimeMs']);
const COMMAND_KEYS = new Set(['command', 'expected', 'purpose']);
const SHA256_RE = /^[0-9a-f]{64}$/;
const ATTEMPT_TOKEN_RE = /^(T\d{3,}|L\d{4}-\d+)#a\d+$/;
function isPlainObject(v: unknown): v is Record<string, unknown> {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function rejectUnknownKeys(o: Record<string, unknown>, allowed: Set<string>, where: string): void {
    for (const k of Object.keys(o))
        if (!allowed.has(k))
            throw new ReceiptInputError(`${where} 含未知字段「${k}」`);
}
function hasNul(s: string): boolean { return s.includes('\0'); }
export function parseAttemptToken(raw: unknown): string | null {
    if (raw === undefined || raw === null || raw === '')
        return null;
    if (typeof raw !== 'string')
        throw new ReceiptInputError('attempt 必须是字符串，形如 T123#a1');
    if (raw.length > 80 || !ATTEMPT_TOKEN_RE.test(raw))
        throw new ReceiptInputError('attempt 格式应为 任务号#aN（例如 T123#a1）');
    return raw;
}
export function validateEvidence(raw: unknown): NormalizedEvidence {
    if (!isPlainObject(raw))
        throw new ReceiptInputError('evidence 必须是对象 {schema,artifacts,commands?,limits?}');
    let serialized: string;
    try {
        serialized = JSON.stringify(raw);
    }
    catch {
        throw new ReceiptInputError('evidence 无法序列化');
    }
    if (Buffer.byteLength(serialized, 'utf8') > RECEIPT_EVIDENCE_MAX_BYTES) {
        throw new ReceiptInputError(`evidence 序列化后超过 ${RECEIPT_EVIDENCE_MAX_BYTES} 字节上限`);
    }
    rejectUnknownKeys(raw, EVIDENCE_KEYS, 'evidence');
    if (raw.schema !== 1)
        throw new ReceiptInputError('evidence.schema 必须为 1');
    if (!Array.isArray(raw.artifacts))
        throw new ReceiptInputError('evidence.artifacts 必须是数组');
    if (raw.artifacts.length > RECEIPT_MAX_ARTIFACTS)
        throw new ReceiptInputError(`evidence.artifacts 最多 ${RECEIPT_MAX_ARTIFACTS} 项`);
    const artifacts: EvidenceArtifactInput[] = raw.artifacts.map((it, i) => {
        const where = `evidence.artifacts[${i}]`;
        if (!isPlainObject(it))
            throw new ReceiptInputError(`${where} 必须是对象`);
        rejectUnknownKeys(it, ARTIFACT_KEYS, where);
        if (typeof it.path !== 'string' || it.path.length === 0)
            throw new ReceiptInputError(`${where}.path 必须是非空字符串`);
        if (it.path.length > RECEIPT_MAX_PATH)
            throw new ReceiptInputError(`${where}.path 超过 ${RECEIPT_MAX_PATH} 字符`);
        if (hasNul(it.path))
            throw new ReceiptInputError(`${where}.path 不能含 NUL`);
        if (it.path.startsWith('/') || it.path.startsWith('\\') || /^[A-Za-z]:/.test(it.path) || path.isAbsolute(it.path)) {
            throw new ReceiptInputError(`${where}.path 必须是项目内相对路径，不接受绝对路径：${it.path}`);
        }
        let role: DeliverableRole = 'other';
        if (it.role !== undefined) {
            if (typeof it.role !== 'string' || !(DELIVERABLE_ROLES as readonly string[]).includes(it.role)) {
                throw new ReceiptInputError(`${where}.role 必须是 ${DELIVERABLE_ROLES.join('/')} 之一`);
            }
            role = it.role as DeliverableRole;
        }
        const out: EvidenceArtifactInput = { path: it.path, role };
        if (it.bytes !== undefined) {
            if (typeof it.bytes !== 'number' || !Number.isInteger(it.bytes) || it.bytes < 0)
                throw new ReceiptInputError(`${where}.bytes 必须是非负整数`);
            out.bytes = it.bytes;
        }
        if (it.sha256 !== undefined) {
            if (typeof it.sha256 !== 'string' || !SHA256_RE.test(it.sha256.toLowerCase()))
                throw new ReceiptInputError(`${where}.sha256 必须是 64 位十六进制`);
            out.sha256 = it.sha256.toLowerCase();
        }
        if (it.mtimeMs !== undefined) {
            if (typeof it.mtimeMs !== 'number' || !Number.isFinite(it.mtimeMs) || it.mtimeMs < 0)
                throw new ReceiptInputError(`${where}.mtimeMs 必须是非负数`);
            out.mtimeMs = it.mtimeMs;
        }
        return out;
    });
    let commands: NormalizedCommand[] = [];
    if (raw.commands !== undefined) {
        if (!Array.isArray(raw.commands))
            throw new ReceiptInputError('evidence.commands 必须是数组');
        if (raw.commands.length > RECEIPT_MAX_COMMANDS)
            throw new ReceiptInputError(`evidence.commands 最多 ${RECEIPT_MAX_COMMANDS} 项`);
        commands = raw.commands.map((it, i) => {
            const where = `evidence.commands[${i}]`;
            if (!isPlainObject(it))
                throw new ReceiptInputError(`${where} 必须是对象`);
            rejectUnknownKeys(it, COMMAND_KEYS, where);
            if (typeof it.command !== 'string' || it.command.trim().length === 0)
                throw new ReceiptInputError(`${where}.command 必须是非空字符串`);
            if (it.command.length > RECEIPT_MAX_COMMAND)
                throw new ReceiptInputError(`${where}.command 超过 ${RECEIPT_MAX_COMMAND} 字符`);
            if (hasNul(it.command))
                throw new ReceiptInputError(`${where}.command 不能含 NUL`);
            if (typeof it.expected !== 'string' || it.expected.trim().length === 0)
                throw new ReceiptInputError(`${where}.expected 必须是非空字符串`);
            if (it.expected.length > RECEIPT_MAX_EXPECTED)
                throw new ReceiptInputError(`${where}.expected 超过 ${RECEIPT_MAX_EXPECTED} 字符`);
            if (hasNul(it.expected))
                throw new ReceiptInputError(`${where}.expected 不能含 NUL`);
            const c: NormalizedCommand = { command: it.command, expected: it.expected };
            if (it.purpose !== undefined) {
                if (typeof it.purpose !== 'string')
                    throw new ReceiptInputError(`${where}.purpose 必须是字符串`);
                if (it.purpose.length > RECEIPT_MAX_PURPOSE)
                    throw new ReceiptInputError(`${where}.purpose 超过 ${RECEIPT_MAX_PURPOSE} 字符`);
                if (hasNul(it.purpose))
                    throw new ReceiptInputError(`${where}.purpose 不能含 NUL`);
                if (it.purpose.trim().length > 0)
                    c.purpose = it.purpose;
            }
            return c;
        });
    }
    let limits: string[] = [];
    if (raw.limits !== undefined) {
        if (!Array.isArray(raw.limits))
            throw new ReceiptInputError('evidence.limits 必须是字符串数组');
        if (raw.limits.length > RECEIPT_MAX_LIMITS)
            throw new ReceiptInputError(`evidence.limits 最多 ${RECEIPT_MAX_LIMITS} 条`);
        limits = raw.limits.map((it, i) => {
            if (typeof it !== 'string')
                throw new ReceiptInputError(`evidence.limits[${i}] 必须是字符串`);
            if (it.length > RECEIPT_MAX_LIMIT)
                throw new ReceiptInputError(`evidence.limits[${i}] 超过 ${RECEIPT_MAX_LIMIT} 字符`);
            if (hasNul(it))
                throw new ReceiptInputError(`evidence.limits[${i}] 不能含 NUL`);
            const t = it.trim();
            if (t.length === 0)
                throw new ReceiptInputError(`evidence.limits[${i}] 不能为空`);
            return it;
        });
    }
    return { schema: 1, artifacts, commands, limits };
}
export interface EvidenceArtifactResult {
    ord: number;
    role: DeliverableRole;
    path: string;
    resolvedPath: string;
    displayPath: string;
    claimed: {
        bytes?: number;
        sha256?: string;
        mtimeMs?: number;
    };
    actual: {
        bytes: number;
        mtimeMs: number;
        sha256?: string;
    } | null;
    status: ArtifactStatus;
    reason: string | null;
}
export interface EvidenceCounts {
    total: number;
    verified: number;
    failed: number;
    unclaimed: number;
}
export interface EvidenceCheck {
    verification: 'verified' | 'failed' | 'unverified';
    artifacts: EvidenceArtifactResult[];
    commands: NormalizedCommand[];
    limits: string[];
    totalBytes: number;
    counts: EvidenceCounts;
}
export interface VerifyOptions {
    maxFileBytes?: number;
    maxTotalBytes?: number;
    hashFile?: (file: string) => Promise<{
        bytes: number;
        sha256: string;
    }>;
}
function windowsLike(root: string): boolean {
    return /^[A-Za-z]:[\\/]/.test(root) || root.startsWith('\\\\');
}
function normForCompare(p: string, root: string): string {
    return windowsLike(root) ? p.toLowerCase() : p;
}
function isInside(root: string, candidate: string): boolean {
    const r = normForCompare(root, root);
    const c = normForCompare(candidate, root);
    return c === r || c.startsWith(r + path.sep);
}
function displayOf(raw: string): string { return raw.replace(/\\/g, '/'); }
export async function verifyEvidence(projectRoot: string | null | undefined, evidence: NormalizedEvidence, opts: VerifyOptions = {}): Promise<EvidenceCheck> {
    const maxFileBytes = opts.maxFileBytes ?? RECEIPT_MAX_FILE_BYTES;
    const maxTotalBytes = opts.maxTotalBytes ?? RECEIPT_MAX_TOTAL_BYTES;
    const hashFile = opts.hashFile ?? hashFileStream;
    const artifacts: EvidenceArtifactResult[] = [];
    let rootReal: string | null = null;
    let rootError: string | null = null;
    if (!projectRoot)
        rootError = '未配置 projectRoot，无法校验产物';
    else {
        try {
            const stat = fs.statSync(projectRoot);
            if (!stat.isDirectory())
                rootError = `projectRoot 不是目录：${projectRoot}`;
            else
                rootReal = fs.realpathSync.native(projectRoot);
        }
        catch {
            rootError = `projectRoot 不存在或不可访问：${projectRoot}`;
        }
    }
    const seen = new Map<string, number>();
    let plannedTotal = 0;
    let totalBytes = 0;
    for (let i = 0; i < evidence.artifacts.length; i++) {
        const a = evidence.artifacts[i]!;
        const ord = i + 1;
        const claimed: {
            bytes?: number;
            sha256?: string;
            mtimeMs?: number;
        } = {};
        if (a.bytes !== undefined)
            claimed.bytes = a.bytes;
        if (a.sha256 !== undefined)
            claimed.sha256 = a.sha256;
        if (a.mtimeMs !== undefined)
            claimed.mtimeMs = a.mtimeMs;
        const base: EvidenceArtifactResult = {
            ord, role: a.role, path: a.path, resolvedPath: '', displayPath: displayOf(a.path), claimed, actual: null, status: 'unreadable', reason: null,
        };
        if (!rootReal) {
            base.status = 'unreadable_root';
            base.reason = rootError;
            artifacts.push(base);
            continue;
        }
        const resolved = path.resolve(rootReal, a.path);
        base.resolvedPath = resolved;
        if (!isInside(rootReal, resolved)) {
            base.status = 'outside_root';
            base.reason = `解析后越出项目根：${resolved}`;
            artifacts.push(base);
            continue;
        }
        const key = windowsLike(rootReal) ? resolved.toLowerCase() : resolved;
        const first = seen.get(key);
        if (first !== undefined) {
            base.status = 'duplicate';
            base.reason = `与第 ${first} 项解析到同一文件`;
            artifacts.push(base);
            continue;
        }
        seen.set(key, ord);
        let s0: fs.Stats;
        try {
            s0 = fs.statSync(resolved);
        }
        catch (e) {
            const code = (e as NodeJS.ErrnoException).code;
            if (code === 'ENOENT' || code === 'ENOTDIR') {
                base.status = 'missing';
                base.reason = '文件不存在';
            }
            else {
                base.status = 'unreadable';
                base.reason = `stat 失败：${code ?? String(e)}`;
            }
            artifacts.push(base);
            continue;
        }
        let real: string;
        try {
            real = fs.realpathSync.native(resolved);
        }
        catch (e) {
            base.status = 'missing';
            base.reason = `realpath 失败：${(e as NodeJS.ErrnoException).code ?? String(e)}`;
            artifacts.push(base);
            continue;
        }
        if (!isInside(rootReal, real)) {
            base.status = 'outside_root';
            base.reason = `符号链接真实路径越出项目根：${real}`;
            artifacts.push(base);
            continue;
        }
        let cur: fs.Stats;
        try {
            cur = fs.statSync(resolved);
        }
        catch (e) {
            base.status = 'unreadable';
            base.reason = `stat 失败：${(e as NodeJS.ErrnoException).code ?? String(e)}`;
            artifacts.push(base);
            continue;
        }
        if (!cur.isFile()) {
            base.status = 'not_file';
            base.reason = '不是普通文件';
            artifacts.push(base);
            continue;
        }
        if (cur.size > maxFileBytes) {
            base.status = 'too_large';
            base.reason = `文件 ${cur.size} 字节超过单文件上限 ${maxFileBytes}`;
            artifacts.push(base);
            continue;
        }
        if (plannedTotal + cur.size > maxTotalBytes) {
            base.status = 'skipped';
            base.reason = `合计将超过总上限 ${maxTotalBytes} 字节，未校验`;
            artifacts.push(base);
            continue;
        }
        plannedTotal += cur.size;
        const hasBytes = a.bytes !== undefined;
        const hasSha = a.sha256 !== undefined;
        const hasMtime = a.mtimeMs !== undefined;
        if (!hasBytes && !hasSha && !hasMtime) {
            base.actual = { bytes: cur.size, mtimeMs: cur.mtimeMs };
            base.status = 'unclaimed';
            base.reason = '未声明 bytes/sha256/mtimeMs，仅记录实际值';
            totalBytes += cur.size;
            artifacts.push(base);
            continue;
        }
        const actual: {
            bytes: number;
            mtimeMs: number;
            sha256?: string;
        } = { bytes: cur.size, mtimeMs: cur.mtimeMs };
        let hashIssue: string | null = null;
        if (hasSha) {
            try {
                const h = await hashFile(resolved);
                actual.sha256 = String(h.sha256 ?? '').toLowerCase();
                if (typeof h.bytes === 'number' && h.bytes !== cur.size)
                    actual.bytes = h.bytes;
            }
            catch (e) {
                hashIssue = `读取/哈希失败：${(e as NodeJS.ErrnoException).code ?? String(e)}`;
            }
        }
        base.actual = actual;
        totalBytes += actual.bytes;
        if (hashIssue) {
            base.status = 'unreadable';
            base.reason = hashIssue;
            artifacts.push(base);
            continue;
        }
        try {
            const s1 = await fsp.stat(resolved);
            const mtimeDrift = Math.abs(s1.mtimeMs - cur.mtimeMs) > RECEIPT_MTIME_TOLERANCE_MS;
            if (s1.size !== cur.size || mtimeDrift) {
                base.status = 'changed';
                base.reason = '校验期间文件发生变化（大小或 mtime 漂移），结果不可信';
                artifacts.push(base);
                continue;
            }
        }
        catch (e) {
            base.status = 'changed';
            base.reason = `校验期间文件不可再访问：${(e as NodeJS.ErrnoException).code ?? String(e)}`;
            artifacts.push(base);
            continue;
        }
        const mismatches: Array<{
            status: ArtifactStatus;
            detail: string;
        }> = [];
        if (hasSha && actual.sha256 !== a.sha256)
            mismatches.push({ status: 'hash_mismatch', detail: `sha256 声明 ${a.sha256}，实际 ${actual.sha256}` });
        if (hasBytes && actual.bytes !== a.bytes)
            mismatches.push({ status: 'size_mismatch', detail: `bytes 声明 ${a.bytes}，实际 ${actual.bytes}` });
        if (hasMtime && Math.abs(actual.mtimeMs - a.mtimeMs!) > RECEIPT_MTIME_TOLERANCE_MS)
            mismatches.push({ status: 'mtime_mismatch', detail: `mtimeMs 声明 ${a.mtimeMs}，实际 ${actual.mtimeMs}（容差 ±${RECEIPT_MTIME_TOLERANCE_MS}ms）` });
        if (mismatches.length > 0) {
            base.status = mismatches[0]!.status;
            base.reason = mismatches.map(m => m.detail).join('；');
        }
        else {
            base.status = 'verified';
            base.reason = null;
        }
        artifacts.push(base);
    }
    const counts: EvidenceCounts = {
        total: artifacts.length,
        verified: artifacts.filter(a => a.status === 'verified').length,
        failed: artifacts.filter(a => FAILED_ARTIFACT_STATUSES.has(a.status)).length,
        unclaimed: artifacts.filter(a => a.status === 'unclaimed').length,
    };
    const verification: EvidenceCheck['verification'] = counts.failed > 0 ? 'failed' : counts.total > 0 && counts.verified === counts.total ? 'verified' : 'unverified';
    return { verification, artifacts, commands: evidence.commands, limits: evidence.limits, totalBytes, counts };
}
export interface DigestArtifact {
    ord: number;
    role: string;
    rawPath: string;
    resolvedPath: string;
    displayPath: string;
    claimed: {
        bytes?: number;
        sha256?: string;
        mtimeMs?: number;
    };
    actual: {
        bytes: number;
        mtimeMs: number;
        sha256?: string;
    } | null;
    status: string;
    reason: string | null;
}
export interface DigestInput {
    task: string;
    gate: string;
    version: number;
    reportState: string;
    kind: ReceiptKind;
    verification: ReceiptVerification;
    attempt: {
        no: number;
        token: string;
    } | null;
    submittedBy: string;
    submittedAt: string;
    artifacts: DigestArtifact[];
    commands: NormalizedCommand[];
    limits: string[];
}
export function canonicalJson(v: unknown): string {
    if (v === null || typeof v !== 'object')
        return JSON.stringify(v);
    if (Array.isArray(v))
        return '[' + v.map(x => canonicalJson(x === undefined ? null : x)).join(',') + ']';
    const o = v as Record<string, unknown>;
    return '{' + Object.keys(o).sort().filter(k => o[k] !== undefined).map(k => JSON.stringify(k) + ':' + canonicalJson(o[k])).join(',') + '}';
}
export function computeDigest(d: DigestInput): string {
    const canonical = {
        schema: 'receipt/1',
        task: d.task,
        gate: d.gate,
        version: d.version,
        reportState: d.reportState,
        kind: d.kind,
        verification: d.verification,
        attempt: d.attempt,
        submittedBy: d.submittedBy,
        submittedAt: d.submittedAt,
        artifacts: d.artifacts.map(a => ({
            ord: a.ord, role: a.role, rawPath: a.rawPath, resolvedPath: a.resolvedPath, displayPath: a.displayPath,
            claimed: a.claimed, actual: a.actual, status: a.status, reason: a.reason,
        })),
        commands: d.commands,
        limits: d.limits,
        commandsExecuted: 0,
    };
    return createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex');
}
export function statusLabel(r: {
    verification?: string | null;
    artifactCount?: number | null;
    artifactOk?: number | null;
    artifactFailed?: number | null;
    commandsDeclared?: number | null;
    commands?: unknown[] | null;
}): string {
    const v = r.verification ?? 'text_only';
    const count = r.artifactCount ?? 0;
    const ok = r.artifactOk ?? 0;
    const failed = r.artifactFailed ?? 0;
    let s: string;
    switch (v) {
        case 'verified':
            s = `机器校验通过（产物 ${ok}/${count}）`;
            break;
        case 'failed':
            s = `机器校验失败（通过 ${ok}/${count}，失败 ${failed}）`;
            break;
        case 'unverified':
            s = '未附可校验产物（仅声明；未做机器文件校验）';
            break;
        default: s = TEXT_ONLY_LABEL;
    }
    const cmds = r.commandsDeclared ?? r.commands?.length ?? 0;
    if (v !== 'text_only' && cmds > 0)
        s += '（命令仅声明、未执行）';
    return s;
}
export interface AttemptRow {
    id: number;
    task: string;
    attempt_no: number;
    token: string;
    gate: string;
    source: 'dispatch' | 'reject' | 'recover' | 'backfill';
    state: 'current' | 'closed';
    dispatch_event_seq: number | null;
    opened_by: string;
    opened_at: string;
    closed_at: string | null;
    close_reason: string | null;
}
export interface ReceiptRow {
    id: number;
    task: string;
    gate: string;
    version: number;
    report_state: string;
    kind: ReceiptKind;
    verification: ReceiptVerification;
    attempt_id: number | null;
    attempt_bound: number;
    submitted_by: string;
    submitted_at: string;
    verified_at: string | null;
    artifact_count: number;
    artifact_ok: number;
    artifact_failed: number;
    commands_declared: number;
    limits_declared: number;
    total_bytes: number;
    commands_json: string;
    limits_json: string;
    result_json: string;
    dedupe_key: string;
    digest: string;
    report_event_seq: number | null;
    backfilled: number;
}
export interface ReceiptArtifactView {
    ord: number;
    role: string;
    path: string;
    resolvedPath: string;
    displayPath: string;
    claimed: {
        bytes?: number;
        sha256?: string;
        mtimeMs?: number;
    };
    actual: {
        bytes: number;
        mtimeMs: number;
        sha256?: string;
    } | null;
    status: string;
    reason: string | null;
}
export interface ReceiptView {
    id: number;
    task: string;
    gate: string;
    version: number;
    reportState: string;
    kind: ReceiptKind;
    verification: ReceiptVerification;
    attemptId: number | null;
    attemptBound: boolean;
    submittedBy: string;
    submittedAt: string;
    verifiedAt: string | null;
    artifactCount: number;
    artifactOk: number;
    artifactFailed: number;
    commandsDeclared: number;
    limitsDeclared: number;
    totalBytes: number;
    commandsExecuted: 0;
    commands: NormalizedCommand[];
    limits: string[];
    digest: string;
    backfilled: boolean;
    reportEventSeq: number | null;
    artifacts: ReceiptArtifactView[];
    label: string;
}
export interface ReceiptTaskView {
    task: string;
    currentGate: string | null;
    current: ReceiptView | null;
    validReady: boolean;
    validReadyReason: string | null;
    latestAnyGate: {
        id: number;
        gate: string;
        version: number;
        kind: ReceiptKind;
        verification: ReceiptVerification;
    } | null;
    history: Array<{
        id: number;
        gate: string;
        version: number;
        kind: ReceiptKind;
        verification: ReceiptVerification;
        reportState: string;
        superseded: boolean;
    }>;
    linkedFinal: {
        snapshotId: number;
        reviewSeq: number;
        linkKind: string;
    } | null;
    totalReceipts: number;
    attemptToken?: string | null;
}
export type ReviewEligibility = {
    ok: true;
    receipt: ReceiptRow;
} | {
    ok: false;
    reason: string;
    code?: ReviewDenialCode;
    row?: ReceiptRow;
};
export type ReviewDenialCode = 'receipt_not_current' | 'receipt_not_verified' | 'receipt_wrong_attempt' | 'receipt_wrong_gate' | 'receipt_not_ready' | 'no_eligible_receipt' | 'text_receipt_needs_override' | 'final_missing_deliverables' | 'gate_mismatch' | 'task_terminal' | 'receipt_not_found' | 'receipt_wrong_task' | 'receipt_needs_new_evidence';
export const RECEIPTS_MIGRATION_SQL = `
CREATE TABLE task_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task TEXT NOT NULL,
  attempt_no INTEGER NOT NULL,
  token TEXT NOT NULL UNIQUE,
  gate TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL CHECK (source IN ('dispatch','reject','recover','backfill')),
  state TEXT NOT NULL CHECK (state IN ('current','closed')),
  dispatch_event_seq INTEGER,
  opened_by TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  close_reason TEXT,
  CHECK (
    (state = 'current' AND closed_at IS NULL AND close_reason IS NULL) OR
    (state = 'closed' AND closed_at IS NOT NULL AND close_reason IS NOT NULL)
  ),
  UNIQUE(task, attempt_no)
);
CREATE INDEX task_attempts_task ON task_attempts(task, attempt_no);
CREATE UNIQUE INDEX task_attempts_one_current ON task_attempts(task) WHERE state = 'current';
CREATE TRIGGER task_attempts_frozen BEFORE UPDATE ON task_attempts
WHEN OLD.state = 'closed'
  OR NEW.task IS NOT OLD.task OR NEW.attempt_no IS NOT OLD.attempt_no OR NEW.token IS NOT OLD.token
  OR NEW.gate IS NOT OLD.gate OR NEW.source IS NOT OLD.source
  OR NEW.dispatch_event_seq IS NOT OLD.dispatch_event_seq
  OR NEW.opened_by IS NOT OLD.opened_by OR NEW.opened_at IS NOT OLD.opened_at
  OR NEW.id IS NOT OLD.id
BEGIN SELECT RAISE(ABORT, 'task_attempts: closed attempts are immutable; only current may be closed'); END;

CREATE TABLE report_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task TEXT NOT NULL,
  gate TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL CHECK (version >= 1),
  report_state TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('structured','text')),
  verification TEXT NOT NULL CHECK (verification IN ('verified','failed','unverified','text_only')),
  attempt_id INTEGER REFERENCES task_attempts(id),
  attempt_bound INTEGER NOT NULL DEFAULT 0 CHECK (attempt_bound IN (0,1)),
  submitted_by TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  verified_at TEXT,
  artifact_count INTEGER NOT NULL DEFAULT 0,
  artifact_ok INTEGER NOT NULL DEFAULT 0,
  artifact_failed INTEGER NOT NULL DEFAULT 0,
  commands_declared INTEGER NOT NULL DEFAULT 0,
  limits_declared INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  commands_json TEXT NOT NULL DEFAULT '[]',
  limits_json TEXT NOT NULL DEFAULT '[]',
  result_json TEXT NOT NULL DEFAULT '{}',
  dedupe_key TEXT NOT NULL UNIQUE,
  digest TEXT NOT NULL,
  report_event_seq INTEGER,
  backfilled INTEGER NOT NULL DEFAULT 0 CHECK (backfilled IN (0,1)),
  UNIQUE(task, gate, version)
);
CREATE INDEX report_receipts_task ON report_receipts(task, id);
CREATE INDEX report_receipts_gate ON report_receipts(task, gate, version);
CREATE TRIGGER report_receipts_no_update BEFORE UPDATE ON report_receipts
BEGIN SELECT RAISE(ABORT, 'report_receipts: append-only'); END;
CREATE TRIGGER report_receipts_no_delete BEFORE DELETE ON report_receipts
BEGIN SELECT RAISE(ABORT, 'report_receipts: append-only'); END;

CREATE TABLE report_receipt_artifacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_id INTEGER NOT NULL REFERENCES report_receipts(id),
  ord INTEGER NOT NULL,
  role TEXT NOT NULL,
  raw_path TEXT NOT NULL,
  resolved_path TEXT NOT NULL,
  display_path TEXT NOT NULL,
  claimed_json TEXT NOT NULL,
  actual_json TEXT,
  status TEXT NOT NULL,
  reason TEXT,
  checked_at TEXT NOT NULL,
  UNIQUE(receipt_id, ord)
);
CREATE INDEX report_receipt_artifacts_receipt ON report_receipt_artifacts(receipt_id, ord);
CREATE TRIGGER report_receipt_artifacts_no_update BEFORE UPDATE ON report_receipt_artifacts
BEGIN SELECT RAISE(ABORT, 'report_receipt_artifacts: append-only'); END;
CREATE TRIGGER report_receipt_artifacts_no_delete BEFORE DELETE ON report_receipt_artifacts
BEGIN SELECT RAISE(ABORT, 'report_receipt_artifacts: append-only'); END;

CREATE TABLE report_receipt_current (
  task TEXT NOT NULL,
  gate TEXT NOT NULL DEFAULT '',
  receipt_id INTEGER NOT NULL REFERENCES report_receipts(id),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (task, gate)
);

CREATE TABLE receipt_review_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_id INTEGER NOT NULL REFERENCES report_receipts(id),
  review_event_seq INTEGER NOT NULL UNIQUE,
  review_seq INTEGER,
  snapshot_id INTEGER,
  task TEXT NOT NULL,
  gate TEXT NOT NULL DEFAULT '',
  link_kind TEXT NOT NULL CHECK (link_kind IN ('explicit','auto','final')),
  linked_by TEXT NOT NULL,
  linked_at TEXT NOT NULL,
  note TEXT
);
CREATE INDEX receipt_review_links_receipt ON receipt_review_links(receipt_id, id);
CREATE TRIGGER receipt_review_links_no_update BEFORE UPDATE ON receipt_review_links
BEGIN SELECT RAISE(ABORT, 'receipt_review_links: append-only'); END;
CREATE TRIGGER receipt_review_links_no_delete BEFORE DELETE ON receipt_review_links
BEGIN SELECT RAISE(ABORT, 'receipt_review_links: append-only'); END;
`;
export const TRUST_FENCE_MIGRATION_SQL = `
CREATE TABLE report_envelopes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task TEXT NOT NULL,
  gate TEXT NOT NULL DEFAULT '',
  attempt_key TEXT NOT NULL DEFAULT '',
  attempt_id INTEGER NULL,
  attempt_bound INTEGER NOT NULL DEFAULT 0 CHECK (attempt_bound IN (0,1)),
  attempt_token TEXT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  kind TEXT NOT NULL CHECK (kind IN ('structured','text')),
  content_hash TEXT NOT NULL,
  report_state TEXT NOT NULL,
  classification TEXT NOT NULL CHECK (classification IN ('valid','archived')),
  archive_reason TEXT NULL CHECK (archive_reason IS NULL OR archive_reason IN ('attempt_expired','gate_changed','superseded_ready','closed_task')),
  verification TEXT NULL,
  receipt_id INTEGER NULL,
  effective_task_state TEXT NULL,
  queued INTEGER NOT NULL DEFAULT 0 CHECK (queued IN (0,1)),
  folded_into_receipt_id INTEGER NULL,
  spec_revision INTEGER NULL,
  action TEXT,
  ask TEXT NULL,
  body TEXT,
  evidence_json TEXT NULL,
  submitted_by TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  decided_at TEXT NOT NULL,
  UNIQUE(task, gate, attempt_key, kind, content_hash)
);
CREATE INDEX report_envelopes_task ON report_envelopes(task, id);
CREATE INDEX report_envelopes_folded ON report_envelopes(folded_into_receipt_id);
CREATE INDEX report_envelopes_revision ON report_envelopes(task, gate, attempt_key, revision);
CREATE TRIGGER report_envelopes_no_update BEFORE UPDATE ON report_envelopes
BEGIN SELECT RAISE(ABORT, 'report_envelopes: append-only'); END;
CREATE TRIGGER report_envelopes_no_delete BEFORE DELETE ON report_envelopes
BEGIN SELECT RAISE(ABORT, 'report_envelopes: append-only'); END;

CREATE TABLE delivery_holds (
  key TEXT PRIMARY KEY,
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('member_closed')),
  held_at TEXT NOT NULL,
  message_task TEXT NULL
);
CREATE TRIGGER delivery_holds_no_update BEFORE UPDATE ON delivery_holds
BEGIN SELECT RAISE(ABORT, 'delivery_holds: append-only'); END;
CREATE TRIGGER delivery_holds_no_delete BEFORE DELETE ON delivery_holds
BEGIN SELECT RAISE(ABORT, 'delivery_holds: append-only'); END;

CREATE TABLE review_denials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task TEXT NOT NULL,
  gate TEXT NULL,
  requested_receipt_id INTEGER NULL,
  requested_by TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  denial_code TEXT NOT NULL,
  message TEXT NOT NULL,
  observed_json TEXT NOT NULL,
  requested_verdict TEXT NOT NULL,
  requested_final INTEGER NOT NULL DEFAULT 0 CHECK (requested_final IN (0,1)),
  acceptance_flags_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX review_denials_task ON review_denials(task, id);
CREATE TRIGGER review_denials_no_update BEFORE UPDATE ON review_denials
BEGIN SELECT RAISE(ABORT, 'review_denials: append-only'); END;
CREATE TRIGGER review_denials_no_delete BEFORE DELETE ON review_denials
BEGIN SELECT RAISE(ABORT, 'review_denials: append-only'); END;

CREATE TABLE review_assurances (
  review_seq INTEGER PRIMARY KEY REFERENCES ledger_reviews(seq),
  task TEXT NOT NULL,
  gate TEXT NULL,
  by TEXT NOT NULL,
  at TEXT NOT NULL,
  basis TEXT NOT NULL CHECK (basis IN ('structured_verified','text_only_override','reject_no_receipt','legacy')),
  receipt_id INTEGER NULL,
  receipt_version INTEGER NULL,
  receipt_digest TEXT NULL,
  link_kind TEXT NULL,
  final_manifest_grade TEXT NULL CHECK (final_manifest_grade IS NULL OR final_manifest_grade IN ('registered_files','declared_no_files','override_unregistered')),
  final_override INTEGER NOT NULL DEFAULT 0 CHECK (final_override IN (0,1)),
  override_unregistered INTEGER NOT NULL DEFAULT 0 CHECK (override_unregistered IN (0,1)),
  text_override INTEGER NOT NULL DEFAULT 0 CHECK (text_override IN (0,1)),
  override_notes TEXT NULL
);
CREATE INDEX review_assurances_task ON review_assurances(task, review_seq);
CREATE TRIGGER review_assurances_no_update BEFORE UPDATE ON review_assurances
BEGIN SELECT RAISE(ABORT, 'review_assurances: append-only'); END;
CREATE TRIGGER review_assurances_no_delete BEFORE DELETE ON review_assurances
BEGIN SELECT RAISE(ABORT, 'review_assurances: append-only'); END;

CREATE TABLE task_spec_revisions (
  task TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  at TEXT NOT NULL,
  by TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('write','append','migrated_legacy')),
  summary TEXT NOT NULL,
  parent_revision INTEGER NULL,
  base_revision INTEGER NULL,
  title TEXT NOT NULL,
  expected TEXT NOT NULL,
  output TEXT NOT NULL,
  resume TEXT NOT NULL,
  start TEXT NOT NULL,
  body_json TEXT NOT NULL,
  gates_json TEXT NOT NULL,
  body_sha256 TEXT NOT NULL,
  gates_hash TEXT NOT NULL,
  PRIMARY KEY (task, revision)
);
CREATE TRIGGER task_spec_revisions_no_update BEFORE UPDATE ON task_spec_revisions
BEGIN SELECT RAISE(ABORT, 'task_spec_revisions: append-only'); END;
CREATE TRIGGER task_spec_revisions_no_delete BEFORE DELETE ON task_spec_revisions
BEGIN SELECT RAISE(ABORT, 'task_spec_revisions: append-only'); END;
`;
export interface OpenAttemptInput {
    task: string;
    gate?: string;
    source: 'dispatch' | 'reject' | 'recover' | 'backfill';
    by: string;
    at: string;
    dispatchEventSeq?: number | null;
}
export interface RecordReportInput {
    task: string;
    gate: string;
    reportState: string;
    kind: ReceiptKind;
    verification: ReceiptVerification;
    evidence?: EvidenceCheck | null;
    attempt?: AttemptRow | null;
    bound: boolean;
    dedupeKey: string;
    submittedBy: string;
    submittedAt: string;
    reportEventSeq?: number | null;
}
export interface LinkReviewInput {
    receiptId: number;
    reviewEventSeq: number;
    reviewSeq?: number | null;
    snapshotId?: number | null;
    task: string;
    gate: string;
    linkKind: 'explicit' | 'auto' | 'final';
    linkedBy: string;
    linkedAt: string;
    note?: string | null;
}
export class Receipts {
    constructor(readonly store: Store) { }
    currentAttempt(task: string): AttemptRow | undefined {
        return this.store.db.prepare(`SELECT * FROM task_attempts WHERE task = ? AND state = 'current'`).get(task) as unknown as AttemptRow | undefined;
    }
    attemptByToken(token: string): AttemptRow | undefined {
        return this.store.db.prepare(`SELECT * FROM task_attempts WHERE token = ?`).get(token) as unknown as AttemptRow | undefined;
    }
    attemptById(id: number): AttemptRow | undefined {
        return this.store.db.prepare(`SELECT * FROM task_attempts WHERE id = ?`).get(id) as unknown as AttemptRow | undefined;
    }
    private maxAttemptNo(task: string): number {
        const r = this.store.db.prepare(`SELECT MAX(attempt_no) AS m FROM task_attempts WHERE task = ?`).get(task) as {
            m: number | null;
        } | undefined;
        return r?.m ?? 0;
    }
    peekNextAttemptNo(task: string): number {
        return this.maxAttemptNo(task) + 1;
    }
    closeCurrentAttempt(task: string, why: string, at: string): number {
        const r = this.store.db.prepare(`UPDATE task_attempts SET state = 'closed', closed_at = ?, close_reason = ? WHERE task = ? AND state = 'current'`).run(at, why, task);
        return Number(r.changes);
    }
    openAttempt(x: OpenAttemptInput): AttemptRow {
        return this.store.tx(() => {
            this.closeCurrentAttempt(x.task, 'new-attempt', x.at);
            const no = this.maxAttemptNo(x.task) + 1;
            const token = `${x.task}#a${no}`;
            const gate = x.gate ?? '';
            const r = this.store.db.prepare(`INSERT INTO task_attempts(task, attempt_no, token, gate, source, state, dispatch_event_seq, opened_by, opened_at) VALUES(?,?,?,?,?,'current',?,?,?)`)
                .run(x.task, no, token, gate, x.source, x.dispatchEventSeq ?? null, x.by, x.at);
            return this.attemptById(Number(r.lastInsertRowid))!;
        });
    }
    nextVersion(task: string, gate: string): number {
        const r = this.store.db.prepare(`SELECT MAX(version) AS m FROM report_receipts WHERE task = ? AND gate = ?`).get(task, gate) as {
            m: number | null;
        } | undefined;
        return (r?.m ?? 0) + 1;
    }
    private digestsFor(x: RecordReportInput, version: number, evidence: EvidenceCheck | null): {
        digest: string;
        artifacts: ReceiptArtifactView[];
    } {
        const artifacts: ReceiptArtifactView[] = (evidence?.artifacts ?? []).map(a => ({
            ord: a.ord, role: a.role, path: a.path, resolvedPath: a.resolvedPath, displayPath: a.displayPath,
            claimed: a.claimed, actual: a.actual, status: a.status, reason: a.reason,
        }));
        const commands = evidence?.commands ?? [];
        const limits = evidence?.limits ?? [];
        const digest = computeDigest({
            task: x.task, gate: x.gate, version, reportState: x.reportState, kind: x.kind, verification: x.verification,
            attempt: x.bound && x.attempt ? { no: x.attempt.attempt_no, token: x.attempt.token } : null,
            submittedBy: x.submittedBy, submittedAt: x.submittedAt,
            artifacts: artifacts.map(a => ({ ord: a.ord, role: a.role, rawPath: a.path, resolvedPath: a.resolvedPath, displayPath: a.displayPath, claimed: a.claimed, actual: a.actual, status: a.status, reason: a.reason })),
            commands, limits,
        });
        return { digest, artifacts };
    }
    private insertReceipt(x: RecordReportInput, version: number, evidence: EvidenceCheck | null, at: string, backfilled: boolean, reportEventSeq: number | null): number {
        const { digest } = this.digestsFor(x, version, evidence);
        const artifacts = evidence?.artifacts ?? [];
        const commands = evidence?.commands ?? [];
        const limits = evidence?.limits ?? [];
        const counts = evidence?.counts ?? { total: 0, verified: 0, failed: 0, unclaimed: 0 };
        const resultJson = x.kind === 'text'
            ? JSON.stringify({ schema: 1, textOnly: true, commandsExecuted: 0 })
            : JSON.stringify({ schema: 1, verification: x.verification, counts, commandsExecuted: 0 });
        const r = this.store.db.prepare(`INSERT INTO report_receipts(task, gate, version, report_state, kind, verification, attempt_id, attempt_bound, submitted_by, submitted_at, verified_at, artifact_count, artifact_ok, artifact_failed, commands_declared, limits_declared, total_bytes, commands_json, limits_json, result_json, dedupe_key, digest, report_event_seq, backfilled)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(x.task, x.gate, version, x.reportState, x.kind, x.verification, x.attempt?.id ?? null, x.bound ? 1 : 0, x.submittedBy, x.submittedAt, x.kind === 'structured' ? x.submittedAt : null, counts.total, counts.verified, counts.failed, commands.length, limits.length, evidence?.totalBytes ?? 0, JSON.stringify(commands), JSON.stringify(limits), resultJson, x.dedupeKey, digest, reportEventSeq, backfilled ? 1 : 0);
        const id = Number(r.lastInsertRowid);
        const insArt = this.store.db.prepare(`INSERT INTO report_receipt_artifacts(receipt_id, ord, role, raw_path, resolved_path, display_path, claimed_json, actual_json, status, reason, checked_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
        for (const a of artifacts) {
            insArt.run(id, a.ord, a.role, a.path, a.resolvedPath, a.displayPath, JSON.stringify(a.claimed), a.actual ? JSON.stringify(a.actual) : null, a.status, a.reason, at);
        }
        this.store.db.prepare(`INSERT INTO report_receipt_current(task, gate, receipt_id, updated_at) VALUES(?,?,?,?)
      ON CONFLICT(task, gate) DO UPDATE SET receipt_id = excluded.receipt_id, updated_at = excluded.updated_at`).run(x.task, x.gate, id, at);
        return id;
    }
    recordReport(x: RecordReportInput): {
        receiptId: number;
        version: number;
        digest: string;
    } {
        return this.store.tx(() => {
            const version = this.nextVersion(x.task, x.gate);
            const evidence = x.kind === 'structured' ? (x.evidence ?? null) : null;
            const { digest } = this.digestsFor(x, version, evidence);
            const id = this.insertReceipt(x, version, evidence, x.submittedAt, false, x.reportEventSeq ?? null);
            return { receiptId: id, version, digest };
        });
    }
    previewReport(x: RecordReportInput): {
        version: number;
        digest: string;
    } {
        const version = this.nextVersion(x.task, x.gate);
        const evidence = x.kind === 'structured' ? (x.evidence ?? null) : null;
        return { version, digest: this.digestsFor(x, version, evidence).digest };
    }
    receiptByDedupeKey(key: string): ReceiptView | undefined {
        const r = this.store.db.prepare(`SELECT id FROM report_receipts WHERE dedupe_key = ?`).get(key) as {
            id: number;
        } | undefined;
        return r ? this.view(r.id) : undefined;
    }
    currentPointer(task: string, gate: string): number | null {
        const r = this.store.db.prepare(`SELECT receipt_id FROM report_receipt_current WHERE task = ? AND gate = ?`).get(task, gate) as {
            receipt_id: number;
        } | undefined;
        return r?.receipt_id ?? null;
    }
    currentReceipt(task: string, gate: string): ReceiptView | null {
        const id = this.currentPointer(task, gate);
        return id === null ? null : (this.view(id) ?? null);
    }
    private rowToView(r: ReceiptRow): ReceiptView {
        const artifacts = this.store.db.prepare(`SELECT * FROM report_receipt_artifacts WHERE receipt_id = ? ORDER BY ord`).all(r.id) as unknown as Array<{
            ord: number;
            role: string;
            raw_path: string;
            resolved_path: string;
            display_path: string;
            claimed_json: string;
            actual_json: string | null;
            status: string;
            reason: string | null;
        }>;
        const views: ReceiptArtifactView[] = artifacts.map(a => ({
            ord: a.ord, role: a.role, path: a.raw_path, resolvedPath: a.resolved_path, displayPath: a.display_path,
            claimed: JSON.parse(a.claimed_json) as ReceiptArtifactView['claimed'],
            actual: a.actual_json ? JSON.parse(a.actual_json) as ReceiptArtifactView['actual'] : null,
            status: a.status, reason: a.reason,
        }));
        let commands: NormalizedCommand[] = [];
        let limits: string[] = [];
        try {
            commands = JSON.parse(r.commands_json) as NormalizedCommand[];
        }
        catch {
            commands = [];
        }
        try {
            limits = JSON.parse(r.limits_json) as string[];
        }
        catch {
            limits = [];
        }
        const v: ReceiptView = {
            id: r.id, task: r.task, gate: r.gate, version: r.version, reportState: r.report_state, kind: r.kind, verification: r.verification,
            attemptId: r.attempt_id, attemptBound: r.attempt_bound === 1, submittedBy: r.submitted_by, submittedAt: r.submitted_at,
            verifiedAt: r.verified_at, artifactCount: r.artifact_count, artifactOk: r.artifact_ok, artifactFailed: r.artifact_failed,
            commandsDeclared: r.commands_declared, limitsDeclared: r.limits_declared, totalBytes: r.total_bytes,
            commandsExecuted: 0, commands, limits, digest: r.digest, backfilled: r.backfilled === 1, reportEventSeq: r.report_event_seq,
            artifacts: views, label: '',
        };
        v.label = r.kind === 'text' ? TEXT_ONLY_LABEL : statusLabel({
            verification: r.verification, artifactCount: r.artifact_count, artifactOk: r.artifact_ok, artifactFailed: r.artifact_failed, commandsDeclared: r.commands_declared,
        });
        return v;
    }
    view(id: number): ReceiptView | undefined {
        const r = this.store.db.prepare(`SELECT * FROM report_receipts WHERE id = ?`).get(id) as unknown as ReceiptRow | undefined;
        return r ? this.rowToView(r) : undefined;
    }
    getRow(id: number): ReceiptRow | undefined {
        return this.store.db.prepare(`SELECT * FROM report_receipts WHERE id = ?`).get(id) as unknown as ReceiptRow | undefined;
    }
    receiptByEventSeq(seq: number): ReceiptRow | undefined {
        return this.store.db.prepare(`SELECT * FROM report_receipts WHERE report_event_seq = ?`).get(seq) as unknown as ReceiptRow | undefined;
    }
    linksForReceipt(receiptId: number): Array<{
        id: number;
        reviewEventSeq: number;
        reviewSeq: number | null;
        snapshotId: number | null;
        linkKind: string;
        linkedBy: string;
        linkedAt: string;
        note: string | null;
    }> {
        const rows = this.store.db.prepare(`SELECT * FROM receipt_review_links WHERE receipt_id = ? ORDER BY id DESC`).all(receiptId) as unknown as Array<{
            id: number;
            review_event_seq: number;
            review_seq: number | null;
            snapshot_id: number | null;
            link_kind: string;
            linked_by: string;
            linked_at: string;
            note: string | null;
        }>;
        return rows.map(r => ({ id: r.id, reviewEventSeq: r.review_event_seq, reviewSeq: r.review_seq, snapshotId: r.snapshot_id, linkKind: r.link_kind, linkedBy: r.linked_by, linkedAt: r.linked_at, note: r.note }));
    }
    taskView(taskId: string, currentGate: string | null): ReceiptTaskView | null {
        const total = (this.store.db.prepare(`SELECT COUNT(*) AS c FROM report_receipts WHERE task = ?`).get(taskId) as {
            c: number;
        }).c;
        if (total === 0)
            return null;
        const curGate = currentGate ?? '';
        const ptr = currentGate !== null ? this.currentPointer(taskId, curGate) : null;
        const current = ptr !== null ? (this.view(ptr) ?? null) : null;
        const curAtt = this.currentAttempt(taskId);
        let validReady = false;
        let reason: string | null = null;
        if (current) {
            if (current.kind === 'text')
                reason = TEXT_ONLY_LABEL;
            else if (current.verification !== 'verified')
                reason = statusLabel({ verification: current.verification, artifactCount: current.artifactCount, artifactOk: current.artifactOk, artifactFailed: current.artifactFailed, commandsDeclared: current.commandsDeclared });
            else if (current.reportState !== '就绪' && current.reportState !== '完成')
                reason = `回执回报状态为「${current.reportState}」，不是就绪/完成`;
            else if (!curAtt)
                reason = '当前没有有效的 attempt';
            else {
                let boundNo: number | null = null;
                let boundToken: string | null = null;
                if (current.attemptId !== null) {
                    const a = this.attemptById(current.attemptId);
                    boundNo = a?.attempt_no ?? null;
                    boundToken = a?.token ?? null;
                }
                const digestAttempt = this.attemptFromDigest(current);
                if (!current.attemptBound || current.attemptId !== curAtt.id || !digestAttempt || digestAttempt.token !== curAtt.token) {
                    const old = current.attemptBound ? (digestAttempt?.token ?? (boundToken ?? '旧 attempt')) : '未绑定 attempt';
                    reason = `回执属于${old}（当前 ${curAtt.token}）`;
                }
                else
                    validReady = true;
            }
        }
        else if (currentGate !== null)
            reason = '当前闸门暂无回执';
        const histRows = this.store.db.prepare(`SELECT id, gate, version, kind, verification, report_state FROM report_receipts WHERE task = ? ORDER BY id DESC LIMIT 3`).all(taskId) as unknown as Array<{
            id: number;
            gate: string;
            version: number;
            kind: ReceiptKind;
            verification: ReceiptVerification;
            report_state: string;
        }>;
        const history = histRows.map(r => ({ id: r.id, gate: r.gate, version: r.version, kind: r.kind, verification: r.verification, reportState: r.report_state, superseded: !(r.id === this.currentPointer(taskId, r.gate)) }));
        let latestAnyGate: ReceiptTaskView['latestAnyGate'] = null;
        const last = this.store.db.prepare(`SELECT id, gate, version, kind, verification FROM report_receipts WHERE task = ? ORDER BY id DESC LIMIT 1`).get(taskId) as {
            id: number;
            gate: string;
            version: number;
            kind: ReceiptKind;
            verification: ReceiptVerification;
        } | undefined;
        if (last && last.id !== current?.id && !(current === null && last.gate === curGate))
            latestAnyGate = { id: last.id, gate: last.gate, version: last.version, kind: last.kind, verification: last.verification };
        let linkedFinal: ReceiptTaskView['linkedFinal'] = null;
        if (current) {
            const links = this.linksForReceipt(current.id);
            const withSnap = links.find(l => l.snapshotId !== null);
            if (withSnap && withSnap.snapshotId !== null)
                linkedFinal = { snapshotId: withSnap.snapshotId, reviewSeq: withSnap.reviewSeq ?? 0, linkKind: withSnap.linkKind };
        }
        return { task: taskId, currentGate, current, validReady, validReadyReason: validReady ? null : reason, latestAnyGate, history, linkedFinal, totalReceipts: total, attemptToken: curAtt?.token ?? null };
    }
    private attemptFromDigest(v: ReceiptView): {
        no: number;
        token: string;
    } | null {
        if (!v.attemptBound || v.attemptId === null)
            return null;
        const a = this.attemptById(v.attemptId);
        return a ? { no: a.attempt_no, token: a.token } : null;
    }
    reviewEligibility(receiptId: number, x: {
        task: string;
        gate: string | null;
        kind: 'light' | 'heavy';
    }): ReviewEligibility {
        const row = this.getRow(receiptId);
        if (!row)
            return { ok: false, code: 'receipt_not_found', reason: `回执 #${receiptId} 不存在` };
        const gate = x.gate ?? '';
        if (row.task !== x.task)
            return { ok: false, row, code: 'receipt_wrong_task', reason: `回执 #${receiptId} 属于任务 ${row.task}，不是 ${x.task}` };
        if (row.gate !== gate)
            return { ok: false, row, code: 'receipt_wrong_gate', reason: `回执 #${receiptId} 属于闸门「${row.gate || '-'}」，不是「${gate || '-'}」` };
        if (row.verification !== 'verified') {
            if (row.kind === 'text')
                return { ok: false, row, code: 'text_receipt_needs_override', reason: `回执 #${receiptId} ${TEXT_ONLY_LABEL}` };
            return { ok: false, row, code: 'receipt_not_verified', reason: `回执 #${receiptId} ${statusLabel({ verification: row.verification, artifactCount: row.artifact_count, artifactOk: row.artifact_ok, artifactFailed: row.artifact_failed, commandsDeclared: row.commands_declared })}` };
        }
        if (row.report_state !== '就绪' && row.report_state !== '完成')
            return { ok: false, row, code: 'receipt_not_ready', reason: `回执 #${receiptId} 回报状态为「${row.report_state}」，不是就绪/完成` };
        const ptr = this.currentPointer(x.task, gate);
        if (ptr !== receiptId) {
            if (ptr === null)
                return { ok: false, row, code: 'receipt_not_current', reason: `回执 #${receiptId} 不是当前回执（该闸门暂无当前回执）` };
            const p = this.getRow(ptr);
            return { ok: false, row, code: 'receipt_not_current', reason: `回执 #${receiptId} 不是当前回执（当前为 v${p?.version ?? '?'} #${ptr}）` };
        }
        const cur = this.currentAttempt(x.task);
        if (!cur)
            return { ok: false, row, code: 'receipt_wrong_attempt', reason: '当前没有有效的 attempt，证据回执不可用于验收' };
        if (row.attempt_bound !== 1 || row.attempt_id !== cur.id) {
            let old = '旧 attempt';
            if (row.attempt_id !== null) {
                const a = this.attemptById(row.attempt_id);
                if (a)
                    old = a.token;
            }
            if (row.attempt_bound !== 1)
                old = '未绑定 attempt';
            return { ok: false, row, code: row.attempt_bound !== 1 ? 'receipt_needs_new_evidence' : 'receipt_wrong_attempt', reason: `回执 #${receiptId} 属于${old}（当前 ${cur.token}）` };
        }
        return { ok: true, receipt: row };
    }
    getReceiptRow(id: number): ReceiptRow | undefined { return this.getRow(id); }
    allRows(): ReceiptRow[] { return this.store.db.prepare('SELECT * FROM report_receipts').all() as unknown as ReceiptRow[]; }
    autoCandidate(task: string, gate: string | null): number | null {
        if (gate === null)
            return null;
        const id = this.currentPointer(task, gate);
        if (id === null)
            return null;
        const row = this.getRow(id);
        return row && row.verification === 'verified' ? id : null;
    }
    linkReview(x: LinkReviewInput): number {
        const r = this.store.db.prepare(`INSERT INTO receipt_review_links(receipt_id, review_event_seq, review_seq, snapshot_id, task, gate, link_kind, linked_by, linked_at, note) VALUES(?,?,?,?,?,?,?,?,?,?)`)
            .run(x.receiptId, x.reviewEventSeq, x.reviewSeq ?? null, x.snapshotId ?? null, x.task, x.gate, x.linkKind, x.linkedBy, x.linkedAt, x.note ?? null);
        return Number(r.lastInsertRowid);
    }
    linkForReview(task: string, reviewSeq: number | null | undefined): {
        receiptId: number;
        version: number;
        digest: string;
        verification: ReceiptVerification;
    } | null {
        if (reviewSeq === null || reviewSeq === undefined)
            return null;
        const r = this.store.db.prepare(`SELECT rl.receipt_id AS receiptId, r.version AS version, r.digest AS digest, r.verification AS verification
       FROM receipt_review_links rl JOIN report_receipts r ON r.id = rl.receipt_id
       WHERE rl.task = ? AND rl.review_seq = ? ORDER BY rl.id DESC LIMIT 1`).get(task, reviewSeq) as {
            receiptId: number;
            version: number;
            digest: string;
            verification: ReceiptVerification;
        } | undefined;
        return r ?? null;
    }
    backfill(at: string = new Date().toISOString()): {
        receipts: number;
        attempts: number;
        errors: string[];
    } {
        let addedReceipts = 0;
        let addedAttempts = 0;
        const errors: string[] = [];
        this.store.tx(() => {
            const dispatchEvents = this.store.events({ type: 'task/dispatched' });
            const existingDispatch = new Set<number>();
            for (const r of this.store.db.prepare(`SELECT dispatch_event_seq AS s FROM task_attempts WHERE dispatch_event_seq IS NOT NULL`).all() as unknown as Array<{
                s: number;
            }>)
                existingDispatch.add(r.s);
            const byTask = new Map<string, EventRow[]>();
            for (const ev of dispatchEvents) {
                if (!ev.task)
                    continue;
                const arr = byTask.get(ev.task) ?? [];
                arr.push(ev);
                byTask.set(ev.task, arr);
            }
            for (const [task, evs] of byTask) {
                const taskRow = this.store.getTask(task);
                const terminal = taskRow ? TERMINAL_STATES.has(taskRow.state) : false;
                const hasCurrent = !!this.currentAttempt(task);
                const pending = evs.filter(ev => !existingDispatch.has(ev.seq));
                if (pending.length === 0)
                    continue;
                let no = this.maxAttemptNo(task);
                for (let i = 0; i < pending.length; i++) {
                    const ev = pending[i]!;
                    const nextEv = pending[i + 1] ?? evs[evs.indexOf(ev) + 1] ?? null;
                    no += 1;
                    const token = `${task}#a${no}`;
                    const isLastPending = i === pending.length - 1;
                    const isLastOverall = evs[evs.length - 1]?.seq === ev.seq;
                    const state = !terminal && !hasCurrent && isLastPending && isLastOverall ? 'current' : 'closed';
                    const closedAt = state === 'closed' ? (nextEv?.at ?? ev.at) : null;
                    const closeReason = state === 'closed' ? 'backfill' : null;
                    let data: Record<string, unknown> = {};
                    try {
                        const p = JSON.parse(ev.data) as unknown;
                        if (isPlainObject(p))
                            data = p;
                    }
                    catch { }
                    const gate = typeof data.gate === 'string' ? data.gate : '';
                    const by = typeof data.by === 'string' && data.by ? data.by : (ev.session ?? 'master');
                    this.store.db.prepare(`INSERT INTO task_attempts(task, attempt_no, token, gate, source, state, dispatch_event_seq, opened_by, opened_at, closed_at, close_reason) VALUES(?,?,?,?,'backfill',?,?,?,?,?,?)`)
                        .run(task, no, token, gate, state, ev.seq, by, ev.at, closedAt, closeReason);
                    addedAttempts += 1;
                }
            }
            const reportEvents = this.store.events({ type: 'task/report' });
            const existingReport = new Set<number>();
            for (const r of this.store.db.prepare(`SELECT report_event_seq AS s FROM report_receipts WHERE report_event_seq IS NOT NULL`).all() as unknown as Array<{
                s: number;
            }>)
                existingReport.add(r.s);
            for (const ev of reportEvents) {
                if (existingReport.has(ev.seq))
                    continue;
                if (!ev.task) {
                    errors.push(`event #${ev.seq}: 缺 task，跳过`);
                    continue;
                }
                let data: Record<string, unknown>;
                try {
                    const p = JSON.parse(ev.data) as unknown;
                    if (!isPlainObject(p))
                        throw new Error('not object');
                    data = p;
                }
                catch {
                    errors.push(`event #${ev.seq}: data 不是 JSON 对象，跳过`);
                    continue;
                }
                const state = data.state;
                if (typeof state !== 'string' || !(REPORT_STATES as readonly string[]).includes(state)) {
                    errors.push(`event #${ev.seq}: state「${String(state ?? '')}」不在六态内，跳过`);
                    continue;
                }
                const gate = typeof data.gate === 'string' ? data.gate : '';
                const taskRow = this.store.getTask(ev.task);
                const submittedBy = ev.session && ev.session.length > 0 ? ev.session : (taskRow?.owner ?? 'unknown');
                const version = this.nextVersion(ev.task, gate);
                const digest = computeDigest({
                    task: ev.task, gate, version, reportState: state, kind: 'text', verification: 'text_only', attempt: null,
                    submittedBy, submittedAt: ev.at, artifacts: [], commands: [], limits: [],
                });
                const resultJson = JSON.stringify({ schema: 1, textOnly: true, backfilled: true, commandsExecuted: 0 });
                const r = this.store.db.prepare(`INSERT INTO report_receipts(task, gate, version, report_state, kind, verification, attempt_id, attempt_bound, submitted_by, submitted_at, verified_at, artifact_count, artifact_ok, artifact_failed, commands_declared, limits_declared, total_bytes, commands_json, limits_json, result_json, dedupe_key, digest, report_event_seq, backfilled)
          VALUES(?,?,?,?,'text','text_only',NULL,0,?,?,NULL,0,0,0,0,0,0,'[]','[]',?,?,?,?,1)`)
                    .run(ev.task, gate, version, state, submittedBy, ev.at, resultJson, `backfill:ev:${ev.seq}`, digest, ev.seq);
                const id = Number(r.lastInsertRowid);
                this.store.db.prepare(`INSERT INTO report_receipt_current(task, gate, receipt_id, updated_at) VALUES(?,?,?,?)
          ON CONFLICT(task, gate) DO UPDATE SET receipt_id = excluded.receipt_id, updated_at = excluded.updated_at`).run(ev.task, gate, id, ev.at);
                addedReceipts += 1;
            }
        });
        const marker = JSON.stringify({ schema: 1, receipts: addedReceipts, attempts: addedAttempts, errors: errors.length, at });
        this.store.setMeta(RECEIPTS_BACKFILL_META, marker);
        if (errors.length > 0)
            this.store.setMeta(RECEIPTS_BACKFILL_ERRORS_META, JSON.stringify(errors.slice(0, 50)));
        return { receipts: addedReceipts, attempts: addedAttempts, errors };
    }
}
export interface ReceiptDoctorNote {
    level: 'info' | 'warn';
    code: string;
    text: string;
}
export function receiptDoctorNotes(store: Store, nowMs: number = Date.now()): ReceiptDoctorNote[] {
    const notes: ReceiptDoctorNote[] = [];
    try {
        const meta = store.getMeta(RECEIPTS_BACKFILL_META);
        if (!meta) {
            notes.push({ level: 'warn', code: 'receipts-backfill-missing', text: '回执回填标记缺失：旧 task/report 尚未回填为纯文本回执；请重启或检查 receipts.backfill 报错' });
        }
        else {
            try {
                const m = JSON.parse(meta) as {
                    errors?: number;
                    at?: string;
                };
                if ((m.errors ?? 0) > 0)
                    notes.push({ level: 'warn', code: 'receipts-backfill-errors', text: `回执回填有 ${m.errors} 条事件被跳过（见 receipts:backfill:errors）` });
            }
            catch {
                notes.push({ level: 'warn', code: 'receipts-backfill-meta', text: '回执回填标记不是合法 JSON' });
            }
        }
        const orphans = store.db.prepare(`SELECT p.task, p.gate, p.receipt_id FROM report_receipt_current p LEFT JOIN report_receipts r ON r.id = p.receipt_id WHERE r.id IS NULL`).all() as unknown as Array<{
            task: string;
            gate: string;
            receipt_id: number;
        }>;
        for (const o of orphans)
            notes.push({ level: 'warn', code: 'receipt-pointer-orphan', text: `${o.task}${o.gate ? '/' + o.gate : ''} 的当前回执指针 #${o.receipt_id} 指向不存在的回执` });
        const tasks = store.listTasks();
        let legacyCurrent = 0;
        for (const t of tasks) {
            const gate = t.gate ?? '';
            const ptr = (store.db.prepare(`SELECT receipt_id FROM report_receipt_current WHERE task = ? AND gate = ?`).get(t.id, gate) as {
                receipt_id: number;
            } | undefined)?.receipt_id;
            if (ptr === undefined)
                continue;
            const row = store.db.prepare(`SELECT kind, verification FROM report_receipts WHERE id = ?`).get(ptr) as {
                kind: string;
                verification: string;
            } | undefined;
            if (!row)
                continue;
            if (row.kind === 'text' || row.verification === 'text_only') {
                legacyCurrent += 1;
                continue;
            }
            if (!['待验收', '完成'].includes(t.state))
                continue;
            if (row.verification === 'failed' || row.verification === 'unverified') {
                notes.push({ level: 'warn', code: 'receipt-not-verified', text: `${t.id}${gate ? '/' + gate : ''} 处于「${t.state}」但当前回执未通过机器校验（${row.verification}）；理论不应出现（写入口会降级），需复核是否旧数据或绕过写入` });
            }
        }
        if (legacyCurrent > 0)
            notes.push({ level: 'info', code: 'receipts-legacy-current', text: `有 ${legacyCurrent} 个任务当前回执为旧式纯文本（未附证据，仅提示，不是校验通过；不算机器校验通过）` });
        for (const t of tasks) {
            if (TERMINAL_STATES.has(t.state))
                continue;
            const cur = store.db.prepare(`SELECT id FROM task_attempts WHERE task = ? AND state = 'current'`).get(t.id);
            if (!cur)
                notes.push({ level: 'info', code: 'attempt-missing', text: `${t.id} 是非终态任务但没有 current attempt（可能旧库尚未派发或已结案）；新派活会补建` });
        }
        const activeForReview = store.listTasks().filter(t => t.state === '待验收' || t.state === '完成').length;
        if (activeForReview > 0) {
            const c = (store.db.prepare(`SELECT COUNT(*) AS c FROM report_receipt_current p JOIN report_receipts r ON r.id = p.receipt_id LEFT JOIN receipt_review_links l ON l.receipt_id = r.id WHERE r.verification = 'verified' AND l.receipt_id IS NULL`).get() as {
                c: number;
            }).c;
            if (c > 0)
                notes.push({ level: 'info', code: 'receipt-unlinked', text: `有 ${c} 条当前 verified 回执尚未关联任何验收（dlp_review 未显式/自动关联或验收打回）` });
        }
    }
    catch (e) {
        notes.push({ level: 'warn', code: 'receipts-doctor-error', text: `回执自检失败：${(e as Error).message}` });
    }
    void nowMs;
    return notes;
}
