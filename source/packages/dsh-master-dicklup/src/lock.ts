import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
export class StateDirLockedError extends Error {
    constructor(message: string, readonly locked?: LockedInfo) { super(message); }
}
export interface LockRecord {
    pid: number;
    at?: string;
    startedAt?: number;
    bootAt?: number;
    host?: string;
}
export interface LockProbe {
    now(): number;
    bootAt(): number;
    selfStartedAt(): number;
    host(): string;
    alive(pid: number): boolean;
    startedAt(pid: number): number | undefined;
}
export interface LockedInfo {
    lockFile: string;
    owner: LockRecord | null;
    ownerStartedAt?: number;
    reason: 'same-process' | 'unknown';
    message: string;
}
export type LockResult = {
    ok: true;
    release: () => void;
    takeover?: {
        owner: LockRecord;
        reason: string;
    };
} | {
    ok: false;
    locked: LockedInfo;
};
const BOOT_SLACK_MS = 60000;
const START_SLACK_MS = 3000;
export type Verdict = {
    stale: true;
    reason: 'dead' | 'rebooted' | 'pid-reused';
} | {
    stale: false;
    reason: 'same-process' | 'unknown';
    ownerStartedAt?: number;
};
export function judge(lock: LockRecord, probe: LockProbe): Verdict {
    if (!probe.alive(lock.pid))
        return { stale: true, reason: 'dead' };
    const at = lock.at ? Date.parse(lock.at) : NaN;
    const written = Number.isFinite(at) ? at : undefined;
    if (written !== undefined && written < probe.bootAt() - BOOT_SLACK_MS)
        return { stale: true, reason: 'rebooted' };
    const s = probe.startedAt(lock.pid);
    if (s === undefined || !Number.isFinite(s))
        return { stale: false, reason: 'unknown' };
    if (typeof lock.startedAt === 'number' && Number.isFinite(lock.startedAt)) {
        return Math.abs(s - lock.startedAt) > START_SLACK_MS ? { stale: true, reason: 'pid-reused' } : { stale: false, reason: 'same-process', ownerStartedAt: s };
    }
    if (written !== undefined && s > written + START_SLACK_MS)
        return { stale: true, reason: 'pid-reused' };
    return { stale: false, reason: 'same-process', ownerStartedAt: s };
}
const REASON_TEXT: Record<string, string> = { unreadable: '锁文件读不出来', dead: '持锁进程已经不在了', rebooted: '锁写在这次开机之前', 'pid-reused': '锁里的进程号已经被别的进程用上（启动时间对不上）' };
export const takeoverReasonText = (r: string) => REASON_TEXT[r] ?? r;
const fmt = (ms?: number) => (ms === undefined ? '未知' : new Date(ms).toISOString());
function lockedMessage(dir: string, file: string, owner: LockRecord, reason: LockedInfo['reason'], ownerStartedAt?: number): string {
    const who = `进程 ${owner.pid}${ownerStartedAt !== undefined ? `（启动于 ${fmt(ownerStartedAt)}）` : ''}`;
    const why = reason === 'unknown' ? '；查不到这个进程的启动时间，没法确认它是不是当初写锁的 DSH，所以没有接管' : '';
    return `dsh-master-dicklup 没有启动：状态目录 ${dir} 被${who}占着（锁写于 ${owner.at ?? '未知时间'}${owner.host && owner.host !== os.hostname() ? `，写锁的主机是 ${owner.host}` : ''}）${why}。` +
        `如果确认没有别的 DSH 在用这个 DSH_HOME，点看板上的「接管」，或者停掉 DSH 后删掉 ${file}。两个 profile 要同时用 dsh-master-dicklup，请给每个配单独的 stateDir。`;
}
function readLock(file: string): LockRecord | null {
    try {
        const v = JSON.parse(fs.readFileSync(file, 'utf8'));
        const pid = Number(v?.pid);
        return Number.isInteger(pid) && pid > 0 ? { ...v, pid } : null;
    }
    catch {
        return null;
    }
}
export interface LockOptions {
    pid?: number;
    probe?: LockProbe;
}
export function tryStateLock(dir: string, opts: LockOptions = {}): LockResult {
    const probe = opts.probe ?? systemProbe;
    const pid = opts.pid ?? process.pid;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, '.lock');
    const mine: LockRecord = { pid, at: new Date(probe.now()).toISOString(), startedAt: Math.round(probe.selfStartedAt()), bootAt: Math.round(probe.bootAt()), host: probe.host() };
    let takeover: {
        owner: LockRecord;
        reason: string;
    } | undefined;
    for (let i = 0; i < 2; i++) {
        try {
            fs.writeFileSync(file, JSON.stringify(mine), { flag: 'wx', mode: 0o600 });
            return { ok: true, release: () => release(file, pid), ...(takeover ? { takeover } : {}) };
        }
        catch (e) {
            if ((e as NodeJS.ErrnoException).code !== 'EEXIST')
                throw e;
            const owner = readLock(file);
            if (!owner) {
                takeover = { owner: { pid: 0 }, reason: 'unreadable' };
                fs.rmSync(file, { force: true });
                continue;
            }
            if (owner.pid === pid)
                return { ok: true, release: () => release(file, pid) };
            const v = judge(owner, probe);
            if (!v.stale)
                return { ok: false, locked: { lockFile: file, owner, reason: v.reason, ...(v.ownerStartedAt !== undefined ? { ownerStartedAt: v.ownerStartedAt } : {}), message: lockedMessage(dir, file, owner, v.reason, v.ownerStartedAt) } };
            takeover = { owner, reason: v.reason };
            removeIfSame(file, owner);
        }
    }
    return { ok: false, locked: { lockFile: file, owner: readLock(file), reason: 'unknown', message: `dsh-master-dicklup 没有启动：无法获取状态目录锁 ${file}（刚接管时被别的进程抢先写了新锁）。` } };
}
export function acquireStateLock(dir: string, pid = process.pid, probe?: LockProbe): () => void {
    const r = tryStateLock(dir, { pid, ...(probe ? { probe } : {}) });
    if (!r.ok)
        throw new StateDirLockedError(r.locked.message, r.locked);
    return r.release;
}
export function forceUnlock(file: string, expected: LockRecord | null): boolean {
    const cur = readLock(file);
    if (expected && (!cur || cur.pid !== expected.pid || cur.at !== expected.at))
        return false;
    fs.rmSync(file, { force: true });
    return true;
}
function removeIfSame(file: string, owner: LockRecord): void {
    const cur = readLock(file);
    if (cur && cur.pid === owner.pid && cur.at === owner.at)
        fs.rmSync(file, { force: true });
}
function release(file: string, pid: number): void {
    try {
        if (readLock(file)?.pid === pid)
            fs.rmSync(file, { force: true });
    }
    catch { }
}
export function pidAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (e) {
        return (e as NodeJS.ErrnoException).code === 'EPERM';
    }
}
export function processStartedAt(pid: number, platform: NodeJS.Platform = process.platform): number | undefined {
    if (!Number.isInteger(pid) || pid <= 0)
        return undefined;
    try {
        if (platform === 'linux') {
            const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
            const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
            const ticks = Number(fields[19]);
            const btime = Number(/^btime (\d+)$/m.exec(fs.readFileSync('/proc/stat', 'utf8'))?.[1]);
            let hz = 100;
            try {
                hz = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()) || 100;
            }
            catch { }
            const v = btime * 1000 + (ticks * 1000) / hz;
            return Number.isFinite(v) ? v : undefined;
        }
        if (platform === 'win32') {
            const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')`], { encoding: 'utf8', timeout: 8000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
            const v = Date.parse(out);
            return Number.isFinite(v) ? v : undefined;
        }
        const out = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 3000, env: { ...process.env, LC_ALL: 'C', LANG: 'C' }, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        const v = Date.parse(out);
        return out && Number.isFinite(v) ? v : undefined;
    }
    catch {
        return undefined;
    }
}
export const systemProbe: LockProbe = {
    now: () => Date.now(),
    bootAt: () => Date.now() - os.uptime() * 1000,
    selfStartedAt: () => Date.now() - process.uptime() * 1000,
    host: () => os.hostname(),
    alive: pidAlive,
    startedAt: pid => processStartedAt(pid),
};
