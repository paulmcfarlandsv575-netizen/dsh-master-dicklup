import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { BRAND } from './brand.ts';
import { bjtIso } from './time.ts';
export const LEGACY = {
        oldPluginId: 'dsh-master',
    oldStateDirName: 'dsh-master',
    oldProjectDotDirName: '.dsh-master',
    oldToolPrefix: 'master_',
} as const;
export const MIGRATION_MARKER = '.migration.json';
export const DEFAULT_INCLUDE_BACKUPS = false;
export const DEFAULT_INCLUDE_HEAVY = false;
export const LEGACY_MARKER_TABLES = ['ledger_snapshots', 'ledger_registrations', 'master_tenures', 'handover_offers', 'roadmap_items'] as const;
export interface MigrateOptions {
    source: string;
    target: string;
    apply?: boolean;
    allowUpstreamSource?: boolean;
    includeBackups?: boolean;
    includeHeavy?: boolean;
    now?: () => number;
    failureDir?: string;
}
export interface DbSummary {
    rel: string;
    bytes: number;
    user_version: number;
    integrity: string;
    tables: Record<string, number>;
    table_count: number;
    row_total: number;
    sha256: string;
}
export interface ProjectDocsPlan {
    project_id: string;
    project_root: string;
    old_dir: string;
    new_dir: string;
    exists: boolean;
    files: number;
    bytes: number;
    tree_sha256: string | null;
    action: 'copy' | 'none';
}
export interface MigrationReport {
    schema: 1;
    ok: boolean;
    applied: boolean;
    status: 'dry-run-ok' | 'applied' | 'refused' | 'failed' | 'already-migrated';
    reason?: string;
    error?: string;
    source: string;
    target: string;
    source_is_upstream?: boolean;
    source_package?: 'legacy' | 'upstream';
    timestamp: string;
    tool_version: string;
    target_schema_version: number;
    source_schema_versions: number[];
    dbs: DbSummary[];
    total_bytes: number;
    docs: {
        rel: string;
        files: number;
        bytes: number;
        tree_sha256: string;
    } | null;
    project_docs: ProjectDocsPlan[];
    excluded: {
        path: string;
        reason: string;
    }[];
    optional: {
        backups: boolean;
        heavy: boolean;
        backups_bytes?: number;
        heavy_bytes?: number;
    };
    staging?: string;
    failed_dir?: string;
    marker?: string;
}
const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
const sha256File = (f: string) => sha256(fs.readFileSync(f));
const posixRel = (base: string, f: string) => path.relative(base, f).split(path.sep).join('/');
const sqlStr = (s: string) => `'${s.replace(/'/g, "''")}'`;
function toolVersion(): string {
    try {
        const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
            version?: string;
        };
        return pkg.version ?? '0.0.0';
    }
    catch {
        return '0.0.0';
    }
}
function targetSchemaVersion(): number {
    return 14;
}
function openDb(file: string, readOnly: boolean): DatabaseSync {
    return new DatabaseSync(file, { readOnly });
}
function describeDb(file: string): {
    user_version: number;
    integrity: string;
    tables: Record<string, number>;
    rowTotal: number;
} {
    const db = openDb(file, true);
    try {
        db.exec('PRAGMA busy_timeout=5000;');
        const integrityRows = db.prepare('PRAGMA integrity_check').all() as {
            integrity_check?: string;
        }[];
        const integrity = integrityRows.map(r => String(r.integrity_check ?? '')).join('; ');
        const user_version = Number((db.prepare('PRAGMA user_version').get() as {
            user_version: number;
        }).user_version);
        const names = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as {
            name: string;
        }[]).map(r => r.name);
        const tables: Record<string, number> = {};
        let rowTotal = 0;
        for (const name of names) {
            const n = Number((db.prepare(`SELECT COUNT(*) AS n FROM "${name.replace(/"/g, '""')}"`).get() as {
                n: number;
            }).n);
            tables[name] = n;
            rowTotal += n;
        }
        return { user_version, integrity, tables, rowTotal };
    }
    finally {
        db.close();
    }
}
function tableNames(file: string): string[] {
    const db = openDb(file, true);
    try {
        return (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as {
            name: string;
        }[]).map(r => r.name);
    }
    finally {
        db.close();
    }
}
function snapshotDb(source: string, dest: string): void {
    fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
    fs.rmSync(dest, { force: true });
    const vacuum = (db: DatabaseSync) => { db.exec('PRAGMA busy_timeout=5000;'); db.exec(`VACUUM INTO ${sqlStr(dest)}`); };
    let db: DatabaseSync;
    try {
        db = openDb(source, true);
        try {
            vacuum(db);
        }
        finally {
            db.close();
        }
        return;
    }
    catch (e) {
        db = new DatabaseSync(source);
        try {
            vacuum(db);
        }
        finally {
            db.close();
        }
    }
}
function walkFiles(root: string): string[] {
    const out: string[] = [];
    if (!fs.existsSync(root))
        return out;
    const rec = (dir: string) => {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            const abs = path.join(dir, ent.name);
            if (ent.isDirectory())
                rec(abs);
            else if (ent.isFile())
                out.push(abs);
            else if (ent.isSymbolicLink())
                out.push(abs);
        }
    };
    rec(root);
    return out;
}
function treeDigest(root: string): {
    files: number;
    bytes: number;
    tree_sha256: string;
    entries: [
        string,
        string,
        number
    ][];
} {
    const files = walkFiles(root).sort();
    const entries: [
        string,
        string,
        number
    ][] = [];
    let bytes = 0;
    for (const f of files) {
        const st = fs.lstatSync(f);
        if (st.isSymbolicLink()) {
            const target = fs.readlinkSync(f);
            entries.push([posixRel(root, f), sha256(`symlink:${target}`), 0]);
        }
        else {
            const st2 = fs.statSync(f);
            entries.push([posixRel(root, f), sha256File(f), st2.size]);
            bytes += st2.size;
        }
    }
    const tree_sha256 = sha256(entries.map(([rel, h]) => `${rel}:${h}`).join('\n'));
    return { files: entries.length, bytes, tree_sha256, entries };
}
function copyTree(src: string, dst: string): {
    files: number;
    bytes: number;
    tree_sha256: string;
} {
    fs.mkdirSync(dst, { recursive: false });
    for (const f of walkFiles(src)) {
        const rel = posixRel(src, f);
        const to = path.join(dst, ...rel.split('/'));
        fs.mkdirSync(path.dirname(to), { recursive: true });
        const st = fs.lstatSync(f);
        if (st.isSymbolicLink()) {
            fs.symlinkSync(fs.readlinkSync(f), to);
        }
        else {
            fs.copyFileSync(f, to);
            fs.utimesSync(to, st.atime, st.mtime);
        }
    }
    const got = treeDigest(dst);
    const want = treeDigest(src);
    if (got.tree_sha256 !== want.tree_sha256 || got.files !== want.files)
        throw new Error(`docs 树校验不一致: ${src} -> ${dst}`);
    return { files: got.files, bytes: got.bytes, tree_sha256: got.tree_sha256 };
}
function isNonEmptyDir(p: string): boolean {
    try {
        return fs.readdirSync(p).length > 0;
    }
    catch {
        return false;
    }
}
function dirSize(p: string): number {
    let bytes = 0;
    const rec = (d: string) => {
        let ents: fs.Dirent[];
        try {
            ents = fs.readdirSync(d, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const e of ents) {
            const abs = path.join(d, e.name);
            try {
                if (e.isDirectory())
                    rec(abs);
                else if (e.isFile())
                    bytes += fs.statSync(abs).size;
            }
            catch { }
        }
    };
    rec(p);
    return bytes;
}
function copyRawTree(src: string, dst: string): void {
    fs.mkdirSync(dst, { recursive: true });
    const rec = (d: string, to: string) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const a = path.join(d, e.name);
            const b = path.join(to, e.name);
            if (e.isDirectory()) {
                fs.mkdirSync(b, { recursive: true });
                rec(a, b);
            }
            else if (e.isFile()) {
                fs.copyFileSync(a, b);
            }
        }
    };
    rec(src, dst);
}
function buildPlan(source: string): {
    dbRels: string[];
    excluded: {
        path: string;
        reason: string;
    }[];
    docsExists: boolean;
    projects: {
        id: string;
        root: string;
    }[];
} {
    const dbRels: string[] = [];
    const excluded: {
        path: string;
        reason: string;
    }[] = [];
    for (const name of ['master.db', 'memory.db', 'projects.db']) {
        if (fs.existsSync(path.join(source, name)))
            dbRels.push(name);
    }
    const projectsDir = path.join(source, 'projects');
    const projects: {
        id: string;
        root: string;
    }[] = [];
    if (fs.existsSync(projectsDir) && fs.statSync(projectsDir).isDirectory()) {
        for (const ent of fs.readdirSync(projectsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            if (!ent.isDirectory())
                continue;
            for (const name of ['master.db', 'memory.db']) {
                if (fs.existsSync(path.join(projectsDir, ent.name, name)))
                    dbRels.push(path.posix.join('projects', ent.name, name));
            }
        }
    }
    const projectsDb = path.join(source, 'projects.db');
    if (fs.existsSync(projectsDb)) {
        try {
            const snap = path.join(os.tmpdir(), `dsh-migrate-projects-${process.pid}-${Date.now()}.db`);
            snapshotDb(projectsDb, snap);
            try {
                const db = openDb(snap, true);
                try {
                    const names = tableNames(snap);
                    if (names.includes('projects')) {
                        for (const row of db.prepare('SELECT id, root, status FROM projects ORDER BY id').all() as {
                            id: string;
                            root: string;
                            status?: string;
                        }[]) {
                            projects.push({ id: String(row.id), root: String(row.root) });
                        }
                    }
                }
                finally {
                    db.close();
                }
            }
            finally {
                fs.rmSync(snap, { force: true });
            }
        }
        catch { }
    }
    for (const name of fs.readdirSync(source)) {
        const abs = path.join(source, name);
        if (name === '.lock')
            excluded.push({ path: name, reason: 'stale-lock' });
        else if (name.startsWith('.migration'))
            excluded.push({ path: name, reason: 'old-migration-marker' });
        else if (/\.(log|tmp|bak)$/i.test(name) || /-(shm|wal)$/i.test(name))
            excluded.push({ path: name, reason: 'transient-or-backup' });
        else if (name === 'backups' || name === 'heavy')
            excluded.push({ path: name, reason: 'optional-not-copied-by-default' });
        else if (name !== 'projects' && name !== 'docs' && !dbRels.includes(name) && !(name === '.git'))
            excluded.push({ path: name, reason: 'not-in-migration-scope' });
    }
    return { dbRels, excluded, docsExists: fs.existsSync(path.join(source, 'docs')) && fs.statSync(path.join(source, 'docs')).isDirectory(), projects };
}
function cleanupTemps(plan: {
    stateStaging?: string;
    projectTemps?: {
        temp: string;
    }[];
}): void {
    if (plan.projectTemps)
        for (const p of plan.projectTemps) {
            try {
                fs.rmSync(p.temp, { recursive: true, force: true });
            }
            catch { }
        }
    if (plan.stateStaging) {
        try {
            fs.rmSync(plan.stateStaging, { recursive: true, force: true });
        }
        catch { }
    }
}
export function migrateLegacy(opts: MigrateOptions): MigrationReport {
    const nowMs = (opts.now ?? Date.now)();
    const timestamp = bjtIso(nowMs);
    const ts = String(nowMs);
    const source = path.resolve(opts.source);
    const target = path.resolve(opts.target);
    const apply = opts.apply === true;
    const report: MigrationReport = {
        schema: 1, ok: false, applied: false, status: 'refused', source, target, timestamp,
        tool_version: toolVersion(), target_schema_version: targetSchemaVersion(),
        source_schema_versions: [], dbs: [], total_bytes: 0, docs: null, project_docs: [],
        excluded: [], optional: { backups: false, heavy: false },
    };
    const refuse = (reason: string, extra?: Partial<MigrationReport>): MigrationReport => {
        Object.assign(report, { ok: false, applied: false, status: 'refused', reason }, extra);
        return report;
    };
    if (!fs.existsSync(source) || !fs.statSync(source).isDirectory())
        return refuse('source-missing', { error: `旧状态目录不存在: ${source}` });
    if (source === target)
        return refuse('source-equals-target', { error: '来源与目标不能是同一个目录' });
    if (fs.existsSync(target)) {
        if (!fs.statSync(target).isDirectory())
            return refuse('target-exists-file', { error: `目标路径不是目录: ${target}` });
        if (fs.existsSync(path.join(target, MIGRATION_MARKER))) {
            if (apply)
                return refuse('already-migrated', { marker: path.join(target, MIGRATION_MARKER) });
            let marker: Record<string, unknown> = {};
            try {
                marker = JSON.parse(fs.readFileSync(path.join(target, MIGRATION_MARKER), 'utf8')) as Record<string, unknown>;
            }
            catch { }
            report.ok = true;
            report.status = 'already-migrated';
            report.marker = path.join(target, MIGRATION_MARKER);
            report.reason = 'already-migrated';
            report.source_package = marker.source_package === 'upstream' ? 'upstream' : 'legacy';
            report.source_is_upstream = report.source_package === 'upstream';
            report.total_bytes = typeof marker.total_bytes === 'number' ? marker.total_bytes : 0;
            if (typeof marker.source_schema_versions !== 'undefined' && Array.isArray(marker.source_schema_versions))
                report.source_schema_versions = marker.source_schema_versions as number[];
            if (Array.isArray(marker.dbs))
                report.dbs = marker.dbs as DbSummary[];
            if (marker.docs && typeof marker.docs === 'object')
                report.docs = marker.docs as MigrationReport['docs'];
            if (Array.isArray(marker.project_docs))
                report.project_docs = marker.project_docs as ProjectDocsPlan[];
            report.excluded = Array.isArray(marker.excluded) ? marker.excluded as {
                path: string;
                reason: string;
            }[] : [];
            return report;
        }
        if (isNonEmptyDir(target))
            return refuse('target-exists', { error: `目标目录已存在且非空（拒绝合并/覆盖）: ${target}` });
    }
    const sourceMaster = path.join(source, 'master.db');
    if (!fs.existsSync(sourceMaster))
        return refuse('source-missing-master-db', { error: `旧状态目录缺少 master.db: ${source}` });
    let sourceTables: string[] = [];
    try {
        sourceTables = tableNames(sourceMaster);
    }
    catch (e) {
        return refuse('source-unreadable', { error: `无法读取来源 master.db: ${(e as Error).message}` });
    }
    const hasLegacyMarker = LEGACY_MARKER_TABLES.some(t => sourceTables.includes(t));
    report.source_is_upstream = !hasLegacyMarker;
    report.source_package = hasLegacyMarker ? 'legacy' : 'upstream';
    if (!hasLegacyMarker && opts.allowUpstreamSource !== true) {
        return refuse('upstream-source', { error: '来源 master.db 无旧版扩展表（ledger_*/master_tenures/handover_offers/roadmap_items），判为上游 dsh-master 数据；默认拒绝。确需迁移请显式传 --allow-upstream-source。' });
    }
    let plan: ReturnType<typeof buildPlan>;
    try {
        plan = buildPlan(source);
    }
    catch (e) {
        return refuse('plan-failed', { error: (e as Error).message });
    }
    report.excluded = plan.excluded;
    const stateStaging = `${target}.migrating-${ts}`;
    const temps: {
        temp: string;
        project: ProjectDocsPlan;
    }[] = [];
    let failureDir: string | undefined;
    const fail = (e: unknown, reason: string): MigrationReport => {
        const failBase = opts.failureDir ?? path.dirname(target);
        const keepFailed = (p: string, tag: string) => {
            try {
                if (fs.existsSync(p)) {
                    const dst = path.join(failBase, tag === 'state' ? `${path.basename(target)}.failed-${ts}` : `${tag}.failed-${ts}`);
                    fs.mkdirSync(failBase, { recursive: true });
                    fs.renameSync(p, dst);
                    failureDir ??= dst;
                }
            }
            catch {
                try {
                    fs.rmSync(p, { recursive: true, force: true });
                }
                catch { }
            }
        };
        keepFailed(stateStaging, 'state');
        for (const t of temps)
            keepFailed(t.temp, `project-${t.project.project_id}`);
        report.ok = false;
        report.applied = false;
        report.status = 'failed';
        report.reason = reason;
        report.error = e instanceof Error ? e.message : String(e);
        if (failureDir)
            report.failed_dir = failureDir;
        return report;
    };
    try {
        fs.mkdirSync(stateStaging, { recursive: false, mode: 0o700 });
        fs.mkdirSync(path.join(stateStaging, 'projects'), { recursive: true, mode: 0o700 });
        for (const rel of plan.dbRels) {
            const src = path.join(source, ...rel.split('/'));
            const dst = path.join(stateStaging, ...rel.split('/'));
            for (const suffix of ['-wal', '-shm']) {
                if (fs.existsSync(src + suffix))
                    report.excluded.push({ path: `${rel}${suffix}`, reason: 'merged-by-vacuum-into' });
            }
            snapshotDb(src, dst);
            let srcDesc: ReturnType<typeof describeDb>;
            let dstDesc: ReturnType<typeof describeDb>;
            try {
                srcDesc = describeDb(src);
            }
            catch (e) {
                return fail(new Error(`来源库无法只读校验 ${rel}: ${(e as Error).message}`), 'source-verify-failed');
            }
            try {
                dstDesc = describeDb(dst);
            }
            catch (e) {
                return fail(new Error(`快照库无法校验 ${rel}: ${(e as Error).message}`), 'snapshot-verify-failed');
            }
            if (dstDesc.integrity !== 'ok')
                return fail(new Error(`快照 integrity_check 非 ok: ${rel} -> ${dstDesc.integrity}`), 'integrity-check-failed');
            if (srcDesc.user_version !== dstDesc.user_version)
                return fail(new Error(`快照 user_version 不一致: ${rel} ${srcDesc.user_version} -> ${dstDesc.user_version}`), 'schema-version-mismatch');
            const srcTables = Object.keys(srcDesc.tables).sort();
            const dstTables = Object.keys(dstDesc.tables).sort();
            if (srcTables.join('\n') !== dstTables.join('\n'))
                return fail(new Error(`快照表清单不一致: ${rel}`), 'table-list-mismatch');
            for (const t of srcTables) {
                if (srcDesc.tables[t] !== dstDesc.tables[t])
                    return fail(new Error(`快照行数不一致: ${rel} 表 ${t} 来源 ${srcDesc.tables[t]} 快照 ${dstDesc.tables[t]}`), 'row-count-mismatch');
            }
            report.dbs.push({
                rel, bytes: fs.statSync(dst).size, user_version: dstDesc.user_version, integrity: dstDesc.integrity,
                tables: dstDesc.tables, table_count: dstTables.length, row_total: dstDesc.rowTotal, sha256: sha256File(dst),
            });
        }
        report.total_bytes = report.dbs.reduce((s, d) => s + d.bytes, 0);
        report.source_schema_versions = [...new Set(report.dbs.map(d => d.user_version))].sort((a, b) => a - b);
        if (plan.docsExists) {
            const got = copyTree(path.join(source, 'docs'), path.join(stateStaging, 'docs'));
            report.docs = { rel: 'docs', files: got.files, bytes: got.bytes, tree_sha256: got.tree_sha256 };
        }
        else {
            report.docs = { rel: 'docs', files: 0, bytes: 0, tree_sha256: sha256('') };
        }
        if (opts.includeBackups === true && fs.existsSync(path.join(source, 'backups'))) {
            copyRawTree(path.join(source, 'backups'), path.join(stateStaging, 'backups'));
            report.optional.backups = true;
            report.optional.backups_bytes = dirSize(path.join(source, 'backups'));
        }
        if (opts.includeHeavy === true && fs.existsSync(path.join(source, 'heavy'))) {
            copyRawTree(path.join(source, 'heavy'), path.join(stateStaging, 'heavy'));
            report.optional.heavy = true;
            report.optional.heavy_bytes = dirSize(path.join(source, 'heavy'));
        }
        for (const p of plan.projects) {
            const oldDir = path.join(p.root, LEGACY.oldProjectDotDirName);
            const oldDocs = path.join(oldDir, 'docs');
            const newDir = path.join(p.root, BRAND.projectDotDirName);
            const hasDocs = fs.existsSync(oldDocs) && fs.statSync(oldDocs).isDirectory();
            const pd: ProjectDocsPlan = { project_id: p.id, project_root: p.root, old_dir: oldDocs, new_dir: path.join(newDir, 'docs'), exists: hasDocs, files: 0, bytes: 0, tree_sha256: null, action: hasDocs ? 'copy' : 'none' };
            report.project_docs.push(pd);
            if (!hasDocs)
                continue;
            if (fs.existsSync(newDir) && isNonEmptyDir(newDir))
                return fail(new Error(`项目根新目录已存在且非空，拒绝合并: ${newDir}`), 'project-target-exists');
            const temp = `${newDir}.migrating-${ts}`;
            if (fs.existsSync(temp))
                return fail(new Error(`项目根临时目录已存在: ${temp}`), 'project-temp-exists');
            fs.mkdirSync(temp, { recursive: false });
            temps.push({ temp, project: pd });
            const got = copyTree(oldDocs, path.join(temp, 'docs'));
            pd.files = got.files;
            pd.bytes = got.bytes;
            pd.tree_sha256 = got.tree_sha256;
        }
        const marker = {
            schema: 1, migrated_at: timestamp, source, target, source_package: report.source_package,
            tool_version: report.tool_version, target_schema_version: report.target_schema_version,
            source_schema_versions: report.source_schema_versions, dbs: report.dbs, total_bytes: report.total_bytes,
            docs: report.docs, project_docs: report.project_docs, excluded: report.excluded, optional: report.optional,
        };
        fs.writeFileSync(path.join(stateStaging, MIGRATION_MARKER), `${JSON.stringify(marker, null, 2)}\n`, 'utf8');
        if (!apply) {
            cleanupTemps({ stateStaging, projectTemps: temps });
            report.ok = true;
            report.applied = false;
            report.status = 'dry-run-ok';
            report.reason = 'dry-run';
            return report;
        }
        const doneProjects: {
            temp: string;
            newDir: string;
        }[] = [];
        const rollbackProjects = () => {
            for (const d of doneProjects.reverse()) {
                try {
                    if (fs.existsSync(d.newDir))
                        fs.renameSync(d.newDir, d.temp);
                }
                catch { }
            }
        };
        try {
            for (const t of temps) {
                if (fs.existsSync(t.project.new_dir) || fs.existsSync(path.dirname(t.project.new_dir))) {
                    if (isNonEmptyDir(path.dirname(t.project.new_dir)))
                        throw new Error(`项目根新目录已存在且非空: ${path.dirname(t.project.new_dir)}`);
                }
                if (fs.existsSync(path.dirname(t.project.new_dir)))
                    fs.rmdirSync(path.dirname(t.project.new_dir));
                fs.renameSync(t.temp, path.dirname(t.project.new_dir));
                doneProjects.push({ temp: t.temp, newDir: path.dirname(t.project.new_dir) });
            }
            if (fs.existsSync(target))
                fs.rmdirSync(target);
            fs.renameSync(stateStaging, target);
        }
        catch (e) {
            rollbackProjects();
            return fail(e, 'apply-rename-failed');
        }
        report.ok = true;
        report.applied = true;
        report.status = 'applied';
        report.reason = 'applied';
        report.marker = path.join(target, MIGRATION_MARKER);
        return report;
    }
    catch (e) {
        return fail(e, 'migration-failed');
    }
}
export function defaultHome(env: NodeJS.ProcessEnv = process.env): string {
    const h = env.DSH_HOME && env.DSH_HOME.trim() ? env.DSH_HOME : path.join(os.homedir(), '.dsh');
    return path.resolve(h);
}
export function defaultPaths(env: NodeJS.ProcessEnv = process.env): {
    source: string;
    target: string;
} {
    const home = defaultHome(env);
    return { source: path.join(home, LEGACY.oldStateDirName), target: path.join(home, BRAND.stateDirName) };
}
