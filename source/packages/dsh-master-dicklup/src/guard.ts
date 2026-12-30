import path from 'node:path';
import type { Role } from './store.ts';
import { normalizePwsh, lexPwsh, expandPwsh, pwshTouches, notReadOnly, pwshHeavy, pwshGitMutates, pwshSleeps, underP, normPathToken, type PathImpl } from './guard-pwsh.ts';
export interface GuardCall {
    name: string;
    args: unknown;
    role?: Role | undefined;
    cwd?: string | undefined;
}
export interface GuardConfig {
    protectedPaths: string[];
    env?: Record<string, string | undefined>;
    heavyPattern?: RegExp;
    allowPaths?: string[];
    noGit?: boolean;
    secretPaths?: string[];
    credentialPaths?: string[];
    pathImpl?: PathImpl;
    context?: 'tool' | 'heavy';
}
const WRITE_OPS = /(>|\btee\b|\bsed\b[^|;&]*\s-i|\bmv\b|\bcp\b|\brm\b|\brsync\b|\btruncate\b|\bdd\b|\bsqlite3\b|\bln\b|\bchmod\b|\bchown\b|\btouch\b|\binstall\b|\bpython3?\b|\bnode\b|\bperl\b|\bruby\b|\bdeno\b|\bbun\b|\bosascript\b|\bunzip\b|\btar\b|\bpatch\b)/;
const SLEEP = /(?:^|[;&|({!`\n]|\b(?:do|then|else|elif|if|while|until|time|exec|nohup|command|env|timeout)\s)\s*(?:\S*\/)?sleep\b/;
const FILE_TOOLS = new Set(['write', 'edit', 'str_replace_editor', 'apply_patch']);
export const DEFAULT_HEAVY = /(^|[\s;&|(])(ffmpeg|mlx_whisper|whisper|demucs|hyperframes\s+render|blender\s+(-b|--background)|mlx_audio\.tts)(?=\s|$)/;
export const NO_WAIT = '[dsh-master-dicklup 守卫] 总管不等待：回报、空闲提醒、后台任务结束都会自己作为消息到达，结束本轮即可。sleep / Start-Sleep 一律拦，和时长无关；单条命令不超过 30 秒，等后台任务不超过 5 秒。';
export const NO_GIT = '[dsh-master-dicklup 守卫] 项目成员不提交、不动暂存区和分支（同一个仓库的成员共用一个暂存区，git add / commit / checkout 会互相干扰，也会撞 index.lock）。改完在 dlp_report 的 body 里列出改了哪些文件，由总管统一提交。只读的 git status / diff / log / show 可以用。';
const GIT_MUTATE = /(?:^|[;&|({!`\n]|\b(?:then|do|else|exec|command|env|nohup|time)\s)\s*(?:\S*\/)?git\b((?:\s+(?:-C\s+\S+|-c\s+\S+|--?[\w-]+(?:=\S+)?))*)\s+(add|commit|push|pull|merge|rebase|cherry-pick|revert|reset|stash|tag|am|switch|branch\s+-[dDmM]|checkout(?!\s+--\s))\b/;
export const NO_SECRET = '[dsh-master-dicklup 守卫] 实例日志目录（$DSH_HOME/logs）里有登录令牌，只有总管能读。要查日志里的东西请回报总管，由总管来看。';
export const NO_CREDENTIAL = '[dsh-master-dicklup 守卫] 这是 DSH 的凭据文件（$DSH_HOME/.credentials.yaml、.env 等，存着模型 key 和网页登录的签名密钥），任何会话都不能直接读写或整个目录打包、递归搜索，总管也不行。要看或改模型 key，请让用户到「设置 → 模型」里操作；连不上模型这类问题，把现象回报给用户。';
export const USE_HEAVY_RUN = '[dsh-master-dicklup 守卫] 这是重活（渲染 / 转写 / 分离音轨等），请用 heavy_run 工具排队跑：它会先看系统可用内存，同一时间只跑一件，跑完自动通知你。';
function obj(v: unknown): Record<string, unknown> { return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}; }
function under(file: string, dir: string, P: PathImpl = path): boolean {
    const rel = P.relative(dir, file);
    return rel === '' || (!rel.startsWith('..') && !P.isAbsolute(rel));
}
export function effectiveCwd(call: GuardCall, env: Record<string, string | undefined>, P: PathImpl = path): string | undefined {
    const wd = obj(call.args).workdir;
    if (typeof wd !== 'string' || !wd.trim())
        return call.cwd;
    const w = call.name === 'pwsh' ? expandPwsh(wd, env, call.cwd) : expandVars(wd, env);
    return P.resolve(call.cwd ?? (P.sep === '\\' ? 'C:\\' : '/'), w);
}
export function expandVars(command: string, env: Record<string, string | undefined>): string {
    const home = env.HOME;
    let out = command.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (m, a, b) => env[a ?? b] ?? m);
    if (home)
        out = out.replace(/(^|[\s=:'"(<>|;&])~(?=\/|$|[\s'"])/g, (_m, pre) => pre + home);
    return out;
}
export function pathTokens(command: string): string[] {
    return command.split(/[\s;&|()<>`]+/).map(t => t.replace(/^['"]+|['"]+$/g, '')).filter(t => t && !t.startsWith('-') && !t.includes('$') && !/^[a-z]+:\/\//i.test(t) && !/^\d+$/.test(t));
}
export function bashWriteTargets(command: string, cwd: string | undefined, env: Record<string, string | undefined>, P: PathImpl = path): string[] {
    const cmd = expandVars(command, env);
    const out = new Set<string>();
    const add = (t: string | undefined) => { if (t && !t.startsWith('-') && !t.includes('$') && t !== '/dev/null')
        out.add(P.resolve(cwd ?? '/', t.replace(/^['"]+|['"]+$/g, ''))); };
    for (const m of cmd.matchAll(/(?:^|[^0-9&>])>{1,2}\s*([^\s;&|<>()]+)/g))
        add(m[1]);
    for (const seg of cmd.split(/[;&|]+/)) {
        const words = seg.trim().split(/\s+/).filter(Boolean);
        const head = words[0];
        if (head === 'tee')
            words.slice(1).filter(w => !w.startsWith('-')).forEach(add);
        if ((head === 'cp' || head === 'mv') && words.length >= 3)
            add(words[words.length - 1]);
        if (head === 'sed' && words.some(w => w.startsWith('-i')))
            add(words[words.length - 1]);
    }
    return [...out];
}
export function fileToolTarget(call: GuardCall, home?: string): string | undefined {
    if (!FILE_TOOLS.has(call.name))
        return undefined;
    const args = obj(call.args);
    const raw = args.file_path ?? args.path;
    if (typeof raw !== 'string' || !raw)
        return undefined;
    return path.resolve(call.cwd ?? '/', raw.startsWith('~/') && home ? path.join(home, raw.slice(2)) : raw);
}
export function guardDecision(call: GuardCall, cfg: GuardConfig): string | undefined {
    const args = obj(call.args);
    const env = { HOME: process.env.HOME, ...cfg.env };
    const P = cfg.pathImpl ?? path;
    const cwd = effectiveCwd(call, env, P);
    if (cfg.credentialPaths?.length && touchesCredential({ ...call, cwd }, cfg.credentialPaths, env, P))
        return NO_CREDENTIAL;
    if (call.role !== 'master' && cfg.secretPaths?.length && readsSecret({ ...call, cwd }, cfg.secretPaths, env, P))
        return NO_SECRET;
    if (call.name === 'pwsh') {
        const r = pwshDecision(call, cfg, env, P, cwd);
        if (r)
            return r;
    }
    if (call.name === 'bash') {
        const command = args.command;
        if (typeof command === 'string') {
            const expanded = expandVars(command, env);
            const writeProbe = expanded.replace(/\d*>>?\s*\/dev\/null\b/g, ' ').replace(/\d*>&\d+/g, ' ');
            if (WRITE_OPS.test(writeProbe)) {
                const allow = cfg.allowPaths ?? [];
                const probe = allow.reduce((s, a) => s.replace(new RegExp(a.replace(/\/+$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + `(?=/|$|[\\s'"';&|)])`, 'g'), ' __allowed__'), expanded);
                const hitAbs = cfg.protectedPaths.find(p => probe.includes(p.replace(/\/+$/, '')));
                const hitCwd = !hitAbs && cwd && !allow.some(a => under(cwd, a, P)) ? cfg.protectedPaths.find(p => under(cwd, p, P)) : undefined;
                const hitRel = !hitAbs && !hitCwd && cwd ? pathTokens(expanded).map(t => P.resolve(cwd, t)).find(t => !allow.some(a => under(t, a, P)) && cfg.protectedPaths.some(p => under(t, p, P))) : undefined;
                const hit = hitAbs ?? (hitCwd ? `${cwd}（工作目录就在状态目录里）` : undefined) ?? hitRel;
                if (hit)
                    return protectedMsg(hit);
            }
            if (cfg.context !== 'heavy' && call.role === 'exec' && (cfg.heavyPattern ?? DEFAULT_HEAVY).test(expanded))
                return USE_HEAVY_RUN;
            if (call.role === 'exec' && cfg.noGit && GIT_MUTATE.test(expanded))
                return NO_GIT;
            if (cfg.context !== 'heavy' && call.role === 'master') {
                if (SLEEP.test(command))
                    return NO_WAIT;
                if (typeof args.timeoutMs === 'number' && args.timeoutMs > 30000)
                    return NO_WAIT;
            }
        }
    }
    const target = fileToolTarget(call, env.HOME);
    if (target) {
        const hit = (cfg.allowPaths ?? []).some(a => under(target, a)) ? undefined : cfg.protectedPaths.find(p => under(target, p));
        if (hit)
            return `[dsh-master-dicklup 守卫] 总管状态目录只能通过 dsh-master-dicklup 工具改，不能直接写：${target}`;
    }
    if (call.role === 'master' && call.name === 'job_output' && args.wait === true && typeof args.timeout_ms === 'number' && args.timeout_ms > 5000)
        return NO_WAIT;
    return undefined;
}
const protectedMsg = (hit: string) => `[dsh-master-dicklup 守卫] 总管状态目录只能通过 dsh-master-dicklup 工具改，不能用命令直接写：${hit}（读取可以用 read 工具）`;
function pwshDecision(call: GuardCall, cfg: GuardConfig, env: Record<string, string | undefined>, P: PathImpl, cwd: string | undefined): string | undefined {
    const args = obj(call.args);
    const command = args.command;
    if (typeof command !== 'string')
        return undefined;
    const expanded = expandPwsh(normalizePwsh(command), env, cwd);
    const toks = lexPwsh(expanded);
    const bashish = expandVars(command, env);
    const allow = cfg.allowPaths ?? [];
    const hit = pwshTouches(expanded, toks, cfg.protectedPaths, { P, cwd, allow })
        ?? (cwd ? pathTokens(bashish).map(t => P.resolve(cwd, t)).find(t => !allow.some(a => underP(t, a, P)) && cfg.protectedPaths.some(p => underP(t, p, P))) : undefined);
    if (hit && notReadOnly(toks))
        return protectedMsg(hit);
    if (cfg.context !== 'heavy' && call.role === 'exec') {
        const custom = cfg.heavyPattern;
        if (pwshHeavy(toks) || (custom ?? DEFAULT_HEAVY).test(bashish) || (custom && new RegExp(custom.source, custom.flags.includes('i') ? custom.flags : custom.flags + 'i').test(bashish)))
            return USE_HEAVY_RUN;
    }
    if (call.role === 'exec' && cfg.noGit && (pwshGitMutates(toks) || GIT_MUTATE.test(bashish)))
        return NO_GIT;
    if (cfg.context !== 'heavy' && call.role === 'master') {
        if (SLEEP.test(command) || pwshSleeps(toks))
            return NO_WAIT;
        if (typeof args.timeoutMs === 'number' && args.timeoutMs > 30000)
            return NO_WAIT;
    }
    return undefined;
}
function readsSecret(call: GuardCall, secret: string[], env: Record<string, string | undefined>, P: PathImpl = path): boolean {
    const dirs = secret.map(d => d.replace(/\/+$/, ''));
    const hit = (p: string) => dirs.some(d => under(p, d, P));
    const args = obj(call.args);
    if (call.cwd && hit(call.cwd))
        return true;
    if (call.name === 'bash' || call.name === 'pwsh') {
        const command = args.command;
        if (typeof command !== 'string')
            return false;
        const full = expandVars(command, env);
        if (dirs.some(d => full.includes(d)))
            return true;
        if (pathTokens(full).some(t => hit(P.resolve(call.cwd ?? '/', t))))
            return true;
        if (call.name !== 'pwsh')
            return false;
        const ex = expandPwsh(normalizePwsh(command), env, call.cwd);
        return !!pwshTouches(ex, lexPwsh(ex), dirs, { P, cwd: call.cwd, allow: [], nameRules: false });
    }
    const home = env.HOME;
    const vals: string[] = [];
    for (const k of ['file_path', 'path', 'paths', 'dir', 'directory', 'cwd']) {
        const v = args[k];
        for (const x of Array.isArray(v) ? v : [v])
            if (typeof x === 'string' && x)
                vals.push(x);
    }
    return vals.some(raw => hit(P.resolve(call.cwd ?? '/', raw.startsWith('~/') && home ? path.join(home, raw.slice(2)) : expandVars(raw, env))));
}
const RECURSIVE_BASH = /(?:^|[\s;&|(`!])(?:(?:e|f)?grep\b[^;&|\n]*\s(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive|--dereference-recursive|--directories=recurse|-d\s*recurse)(?=[\s'"]|$)|(?:rg|ag|ack|tar|zip|7z|rsync|scp|zstd|gzip|base64|xxd|od|strings)\b|cp\b[^;&|\n]*\s-[a-zA-Z]*[rRa][a-zA-Z]*(?=\s|$)|find\b[^;&|\n]*\s-(?:exec|execdir|ok|fprint)\b|xargs\b)/;
const RECURSIVE_PWSH = /(?:-r(?:ecurse)?\b|-depth\b|compress-archive|robocopy|xcopy|\btar\b|copy-item|\bcpi\b|\bcopy\b|\bcp\b|select-string|\bsls\b|findstr\b[^;|]*\/s\b|::(?:getfiles|enumeratefiles|getfilesystementries|enumeratefilesystementries)\b|io\.compression|\bzip\b|\brg\b)/i;
const RECURSIVE_TOOL = /grep|search|ripgrep|find_in/i;
function globToRe(p: string, P: PathImpl): RegExp {
    const win = P.sep === '\\';
    const sep = win ? '[\\\\/]' : '/';
    let re = '';
    for (let i = 0; i < p.length; i++) {
        const ch = p[i]!;
        if (ch === '*') {
            if (p[i + 1] === '*') {
                re += '.*';
                i++;
            }
            else
                re += win ? '[^\\\\/]*' : '[^/]*';
            continue;
        }
        if (ch === '?') {
            re += win ? '[^\\\\/]' : '[^/]';
            continue;
        }
        if (ch === '[') {
            const j = p.indexOf(']', i + 1);
            if (j > i) {
                re += '[' + p.slice(i + 1, j).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']';
                i = j;
                continue;
            }
        }
        if (win && (ch === '\\' || ch === '/')) {
            re += sep;
            continue;
        }
        re += ch.replace(/[.+^${}()|\\]/g, '\\$&');
    }
    return new RegExp('^' + re + '$', win ? 'i' : '');
}
const hasGlobChar = (t: string) => /[*?]|\[[^\]]+\]/.test(t);
function credDirs(c: string, P: PathImpl): string[] {
    const root = P.dirname(c);
    const out = [root];
    for (let d = c; d !== root && P.dirname(d) !== d; d = P.dirname(d))
        out.push(d);
    return out;
}
export function touchesCredential(call: GuardCall, creds: string[], env: Record<string, string | undefined>, P: PathImpl = path): boolean {
    const win = P.sep === '\\';
    const files = creds.map(c => P.resolve(c.replace(/[\\/]+$/, '')));
    const norm = (s: string) => win ? s.toLowerCase().replace(/\//g, '\\') : s;
    const inCred = (p: string) => files.some(c => under(p, c, P));
    const inDirRange = (p: string) => files.some(c => credDirs(c, P).some(d => P.relative(d, p) === ''));
    const globHit = (abs: string, recursive: boolean) => { const re = globToRe(abs, P); return files.some(c => re.test(c) || (recursive && credDirs(c, P).some(d => re.test(d)))); };
    const named = files.map(c => P.basename(c)).filter(b => b.startsWith('.') && b.toLowerCase() !== '.env');
    const roots = [...new Set(files.map(c => norm(P.dirname(c))))];
    const args = obj(call.args);
    const cwd = call.cwd;
    if (call.name === 'bash' || call.name === 'pwsh') {
        const command = args.command;
        if (typeof command !== 'string')
            return false;
        const isPwsh = call.name === 'pwsh';
        const full = isPwsh ? expandPwsh(normalizePwsh(command), env, cwd) : expandVars(command, env);
        const flat = norm(full.replace(/['"`]/g, '').replace(/\\ /g, ' '));
        for (const c of files) {
            const nc = norm(c);
            for (let at = flat.indexOf(nc); at >= 0; at = flat.indexOf(nc, at + 1))
                if (/^($|[\\/\s;|&)}\],>])/.test(flat.slice(at + nc.length)))
                    return true;
        }
        const recursive = (isPwsh ? RECURSIVE_PWSH : RECURSIVE_BASH).test(full);
        const bases: string[] = [cwd ?? (win ? 'C:\\' : '/')];
        if (isPwsh) {
            const ex = full;
            if (pwshTouches(ex, lexPwsh(ex), files, { P, cwd, nameRules: false, allow: [] }))
                return true;
            for (const m of ex.matchAll(/(?:^|[;|&({\s])(?:cd|chdir|sl|set-location|pushd|push-location)\s+(?:-(?:literal)?path\s+)?(['"]?)([^'";|&)\s]+)\1/gi))
                bases.push(P.resolve(bases[0]!, m[2]!));
        }
        else {
            for (const m of full.matchAll(/(?:^|[;&|(\n!]|\b(?:then|do|else)\s)\s*(?:cd|pushd)\s+(['"]?)([^'";&|)\s]+)\1/g))
                bases.push(P.resolve(bases[0]!, m[2]!));
            if (typeof args.workdir === 'string' && cwd)
                bases.push(cwd);
        }
        if (bases.some(b => inCred(b)))
            return true;
        if (recursive && bases.some(b => inDirRange(b)))
            return true;
        const toks = isPwsh ? lexPwsh(full).filter(t => t.t === 'word' || t.t === 'str').flatMap(t => t.v.split(',')).map(v => normPathToken(v, P)).filter((v): v is string => !!v)
            : full.split(/[\s;&|()<>`=]+/).map(t => t.replace(/^['"]+|['"]+$/g, '').replace(/^--?[\w-]+=/, '')).filter(t => t && !t.startsWith('-') && !t.includes('$') && !/^[a-z]+:\/\//i.test(t));
        for (const t of toks) {
            for (const b of bases) {
                const r = P.resolve(b, t);
                if (hasGlobChar(t)) {
                    if (globHit(r, recursive))
                        return true;
                    continue;
                }
                if (inCred(r))
                    return true;
                if (recursive && inDirRange(r))
                    return true;
            }
        }
        const low = full.toLowerCase();
        if (named.some(n => low.includes(n.toLowerCase())) && (/[$~%]/.test(full) || roots.some(r => flat.includes(r))))
            return true;
        return false;
    }
    const home = env.HOME;
    const vals: string[] = [];
    for (const k of ['file_path', 'path', 'paths', 'dir', 'directory', 'file', 'files', 'filename', 'target', 'cwd', 'workdir']) {
        const v = args[k];
        for (const x of Array.isArray(v) ? v : [v])
            if (typeof x === 'string' && x)
                vals.push(x);
    }
    const recursive = RECURSIVE_TOOL.test(String(call.name ?? ''));
    for (const raw of vals) {
        const ex = raw.startsWith('~/') && home ? P.join(home, raw.slice(2)) : (call.name === 'pwsh' ? raw : expandVars(raw, env));
        const r = P.resolve(cwd ?? (win ? 'C:\\' : '/'), ex);
        if (hasGlobChar(ex)) {
            if (globHit(r, recursive))
                return true;
            continue;
        }
        if (inCred(r))
            return true;
        if (recursive && inDirRange(r))
            return true;
    }
    if (recursive && !vals.length && cwd && inDirRange(cwd))
        return true;
    return false;
}
