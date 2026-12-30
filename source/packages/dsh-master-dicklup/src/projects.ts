import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { MemoryLayer } from 'dsh-master-devlog';
import { Store } from './store.ts';
import { Core, type CoreOptions, type SessionPort } from './core.ts';
import { Delivery, type DeliveryPort } from './delivery.ts';
import { Attribution } from './attrib.ts';
import { bjtIso, type Clock } from './time.ts';
import { BRAND } from './brand.ts';
export function findProjectRoot(cwd: string): string {
    let cur = fs.realpathSync(cwd);
    for (;;) {
        if (fs.existsSync(path.join(cur, '.git')))
            return cur;
        const up = path.dirname(cur);
        if (up === cur)
            return fs.realpathSync(cwd);
        cur = up;
    }
}
export function slugOf(root: string): string {
    const s = path.basename(root).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    return s || 'project';
}
export const shortHash = (root: string) => createHash('sha256').update(root).digest('hex').slice(0, 4);
export interface ProjectRow {
    id: string;
    root: string;
    master: string;
    created_at: string;
    status: 'active' | 'archived';
    master_epoch?: number;
}
export class ProjectRegistry {
    readonly db: DatabaseSync;
    constructor(readonly file: string, private readonly clock: Clock) {
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        const fresh = !fs.existsSync(file);
        this.db = new DatabaseSync(file);
        if (fresh)
            fs.chmodSync(file, 0o600);
        this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, root TEXT NOT NULL UNIQUE, master TEXT NOT NULL, created_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')));`);
        const cols = this.db.prepare('PRAGMA table_info(projects)').all() as {
            name: string;
        }[];
        if (!cols.some(c => c.name === 'master_epoch'))
            this.db.exec('ALTER TABLE projects ADD COLUMN master_epoch INTEGER NOT NULL DEFAULT 1');
    }
    byId(id: string): ProjectRow | undefined { return this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow | undefined; }
    byRoot(root: string): ProjectRow | undefined { return this.db.prepare('SELECT * FROM projects WHERE root = ?').get(root) as ProjectRow | undefined; }
    list(): ProjectRow[] { return this.db.prepare(`SELECT * FROM projects WHERE status = 'active' ORDER BY created_at, id`).all() as unknown as ProjectRow[]; }
    setAuthority(id: string, master: string, epoch: number): void {
        this.db.prepare('UPDATE projects SET master = ?, master_epoch = ? WHERE id = ?').run(master, epoch, id);
    }
    find(cwd: string): ProjectRow | undefined { return this.byRoot(findProjectRoot(cwd)); }
    ensure(cwd: string, master?: string): ProjectRow {
        const root = findProjectRoot(cwd);
        const had = this.byRoot(root);
        if (had)
            return had;
        let id = slugOf(root);
        if (this.byId(id))
            id = `${id}-${shortHash(root)}`;
        for (let i = 2; this.byId(id); i++)
            id = `${slugOf(root)}-${shortHash(root)}-${i}`;
        this.db.prepare('INSERT INTO projects(id, root, master, created_at) VALUES(?,?,?,?)').run(id, root, master ?? id, bjtIso(this.clock()));
        return this.byId(id)!;
    }
}
export interface ProjectPaths {
    runtimeDir: string;
    dbFile: string;
    memoryDb: string;
    docsRoot: string;
}
export function projectPaths(stateDir: string, p: ProjectRow): ProjectPaths {
    const runtimeDir = path.join(stateDir, 'projects', p.id);
    return { runtimeDir, dbFile: path.join(runtimeDir, 'master.db'), memoryDb: path.join(runtimeDir, 'memory.db'), docsRoot: path.join(projectDotDir(p.root), 'docs') };
}
export const memberPrefixOf = (p: ProjectRow) => `${p.id}.`;
export interface ProjectContext {
    project: ProjectRow;
    paths: ProjectPaths;
    store: Store;
    mem: MemoryLayer;
    delivery: Delivery;
    core: Core;
    attrib: Attribution;
}
export function openProject(stateDir: string, p: ProjectRow, deps: {
    deliveryPort: DeliveryPort;
    sessionPort: SessionPort;
    clock: Clock;
    core?: Omit<CoreOptions, 'mem' | 'masterId' | 'memberPrefix'>;
}): ProjectContext {
    const paths = projectPaths(stateDir, p);
    const store = new Store(paths.dbFile);
    const mem = new MemoryLayer({ dbFile: paths.memoryDb, docsRoot: paths.docsRoot, clock: deps.clock });
    const delivery = new Delivery(store, deps.deliveryPort, deps.clock);
    const onAuthority = (master: string, epoch: number) => {
        p.master = master;
        p.master_epoch = epoch;
        deps.core?.onAuthority?.(master, epoch);
    };
    const core = new Core(store, delivery, deps.sessionPort, deps.clock, { idleGraceMs: 120000, ...deps.core, mem, masterId: p.master, masterEpoch: p.master_epoch, memberPrefix: memberPrefixOf(p), projectId: p.id, projectRoot: p.root, stateDir, onAuthority });
    const attrib = new Attribution(store, core, deps.clock);
    return { project: p, paths, store, mem, delivery, core, attrib };
}
export const projectDotDir = (root: string) => path.join(root, BRAND.projectDotDirName);
export function gitExclude(root: string): string | undefined {
    if (!fs.existsSync(path.join(root, '.git')))
        return undefined;
    let file: string;
    try {
        file = path.resolve(root, execFileSync('git', ['-C', root, 'rev-parse', '--git-path', 'info/exclude'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
    }
    catch {
        return undefined;
    }
    const line = '/.dsh-master-dicklup/';
    const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (cur.split('\n').some(l => l.trim() === line))
        return file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${cur}${cur && !cur.endsWith('\n') ? '\n' : ''}# dsh-master-dicklup 的任务书 / devlog / 手册（本机，不进 git）\n${line}\n`);
    return file;
}
export function claimOwner(root: string, stateDir: string): {
    stateDir: string;
    host?: string;
    pid?: number;
    at?: string;
} | undefined {
    const f = path.join(projectDotDir(root), 'owner');
    try {
        const cur = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (cur?.stateDir && path.resolve(cur.stateDir) !== path.resolve(stateDir))
            return cur;
    }
    catch { }
    fs.mkdirSync(projectDotDir(root), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ stateDir: path.resolve(stateDir), host: os.hostname(), pid: process.pid, at: new Date().toISOString() }, null, 2) + '\n');
    return undefined;
}
