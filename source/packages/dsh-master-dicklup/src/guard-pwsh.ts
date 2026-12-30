import nodePath from 'node:path';
export type PathImpl = typeof nodePath.posix;
export interface Tok {
    t: 'word' | 'str' | 'op' | 'redir';
    v: string;
    adj: boolean;
}
const OP_CHARS = new Set([';', '|', '&', '(', ')', '{', '}', ',']);
const QUOTE_MAP: Record<string, string> = { '\u2018': "'", '\u2019': "'", '\u201a': "'", '\u201b': "'", '\u201c': '"', '\u201d': '"', '\u201e': '"' };
const DASHES = /[\u2013\u2014\u2015]/g;
export function normalizePwsh(command: string): string {
    return command.replace(/[\u2018\u2019\u201a\u201b\u201c\u201d\u201e]/g, c => QUOTE_MAP[c]!).replace(DASHES, '-');
}
export function lexPwsh(src: string): Tok[] { return lexAt(src, 0, false).toks; }
function lexAt(src: string, start: number, untilParen: boolean): {
    toks: Tok[];
    end: number;
} {
    const out: Tok[] = [];
    let i = start;
    let ws = true;
    let depth = 0;
    const push = (t: Tok['t'], v: string) => { out.push({ t, v, adj: !ws }); ws = false; };
    while (i < src.length) {
        const c = src[i]!;
        if (c === '`' && (src[i + 1] === '\n' || src[i + 1] === '\r')) {
            i += src[i + 1] === '\r' && src[i + 2] === '\n' ? 3 : 2;
            ws = true;
            continue;
        }
        if (c === ' ' || c === '\t') {
            i++;
            ws = true;
            continue;
        }
        if (c === '\n' || c === '\r') {
            push('op', ';');
            i++;
            ws = true;
            continue;
        }
        if (c === '<' && src[i + 1] === '#') {
            const e = src.indexOf('#>', i + 2);
            i = e < 0 ? src.length : e + 2;
            ws = true;
            continue;
        }
        if (c === '#' && ws) {
            while (i < src.length && src[i] !== '\n')
                i++;
            continue;
        }
        if (c === '@' && (src[i + 1] === "'" || src[i + 1] === '"') && /^[ \t]*\r?\n/.test(src.slice(i + 2))) {
            const q = src[i + 1]!;
            const end = src.indexOf(`\n${q}@`, i + 2);
            const body = src.slice(i + 2, end < 0 ? src.length : end).replace(/^[ \t]*\r?\n/, '');
            if (q === '"') {
                const r = dqScan(body, 0, false);
                push('str', r.v);
                out.push(...r.sub);
            }
            else
                push('str', body);
            i = end < 0 ? src.length : end + 3;
            continue;
        }
        if (c === "'") {
            let j = i + 1;
            let v = '';
            while (j < src.length) {
                if (src[j] === "'" && src[j + 1] === "'") {
                    v += "'";
                    j += 2;
                    continue;
                }
                if (src[j] === "'")
                    break;
                v += src[j];
                j++;
            }
            push('str', v);
            i = j + 1;
            continue;
        }
        if (c === '"') {
            const r = dqScan(src, i + 1, true);
            push('str', r.v);
            out.push(...r.sub);
            i = r.end + 1;
            continue;
        }
        const rd = /^(?:\d|\*)?>>?(?:&\d)?/.exec(src.slice(i));
        if (rd) {
            push('redir', rd[0]);
            i += rd[0].length;
            continue;
        }
        if ((c === '$' || c === '@') && src[i + 1] === '(') {
            push('op', '(');
            depth++;
            i += 2;
            continue;
        }
        if (c === '@' && src[i + 1] === '{') {
            push('op', '@{');
            i += 2;
            continue;
        }
        if (c === '&' && src[i + 1] === '&') {
            push('op', '&&');
            i += 2;
            continue;
        }
        if (c === '|' && src[i + 1] === '|') {
            push('op', '||');
            i += 2;
            continue;
        }
        if (c === '(') {
            push('op', '(');
            depth++;
            i++;
            continue;
        }
        if (c === ')') {
            if (untilParen && depth === 0)
                return { toks: out, end: i };
            depth--;
            push('op', ')');
            i++;
            continue;
        }
        if (OP_CHARS.has(c)) {
            push('op', c);
            i++;
            continue;
        }
        if (c === '=') {
            push('op', '=');
            i++;
            continue;
        }
        let j = i;
        let v = '';
        while (j < src.length) {
            const d = src[j]!;
            if (d === '`' && j + 1 < src.length && src[j + 1] !== '\n' && src[j + 1] !== '\r') {
                v += src[j + 1];
                j += 2;
                continue;
            }
            if (d === ' ' || d === '\t' || d === '\n' || d === '\r' || OP_CHARS.has(d) || d === '"' || d === "'")
                break;
            const varLike = v.startsWith('$') || v.startsWith('.');
            if (d === '=' && (varLike || /^[+\-*/%]$/.test(v) || v === ''))
                break;
            if ('+-*/%'.includes(d) && src[j + 1] === '=' && varLike)
                break;
            if (d === '>' && v !== '')
                break;
            if (d === '[' && v === '') {
                let k = j;
                let dep = 0;
                for (; k < src.length; k++) {
                    const e = src[k]!;
                    if (e === '[')
                        dep++;
                    else if (e === ']') {
                        dep--;
                        if (dep === 0)
                            break;
                    }
                    else if (!/[\w.,`]/.test(e)) {
                        k = -1;
                        break;
                    }
                }
                if (k > j && dep === 0) {
                    v += src.slice(j, k + 1);
                    j = k + 1;
                    continue;
                }
            }
            v += d;
            j++;
        }
        if (/^[+\-*/%]$/.test(v) && src[j] === '=') {
            push('op', '=');
            i = j + 1;
            continue;
        }
        if (v === '' && j === i) {
            push('word', c);
            i++;
            continue;
        }
        push('word', v);
        i = j;
    }
    return { toks: out, end: i };
}
function dqScan(src: string, start: number, closeOnQuote: boolean): {
    v: string;
    sub: Tok[];
    end: number;
} {
    let k = start;
    let v = '';
    const sub: Tok[] = [];
    while (k < src.length) {
        const ch = src[k]!;
        if (ch === '`' && k + 1 < src.length) {
            v += src[k + 1];
            k += 2;
            continue;
        }
        if (closeOnQuote && ch === '"') {
            if (src[k + 1] === '"') {
                v += '"';
                k += 2;
                continue;
            }
            break;
        }
        if (ch === '$' && src[k + 1] === '(') {
            const r = lexAt(src, k + 2, true);
            sub.push({ t: 'op', v: ';', adj: false }, ...r.toks, { t: 'op', v: ';', adj: false });
            v += ' ';
            k = r.end + 1;
            continue;
        }
        v += ch;
        k++;
    }
    return { v, sub, end: k };
}
const KEYWORDS = new Set(['if', 'elseif', 'else', 'switch', 'while', 'for', 'foreach', 'do', 'until', 'try', 'catch', 'finally', 'trap', 'return', 'throw', 'break', 'continue', 'exit', 'param', 'begin', 'process', 'end', 'function', 'filter', 'in', 'data', 'dynamicparam']);
const KEYWORD_THEN_CMD = new Set(['return', 'throw', 'exit', 'in']);
const READ_ALIASES: Record<string, string> = {
    gc: 'get-content', cat: 'get-content', type: 'get-content', ls: 'get-childitem', dir: 'get-childitem', gci: 'get-childitem', gi: 'get-item',
    gp: 'get-itemproperty', gl: 'get-location', pwd: 'get-location', gu: 'get-unique', gm: 'get-member', gcm: 'get-command', gal: 'get-alias', gv: 'get-variable',
    gps: 'get-process', ps: 'get-process', gdr: 'get-psdrive', sls: 'select-string', select: 'select-object', where: 'where-object', '?': 'where-object',
    '%': 'foreach-object', foreach: 'foreach-object', sort: 'sort-object', group: 'group-object', measure: 'measure-object', fl: 'format-list', ft: 'format-table',
    fw: 'format-wide', fc: 'format-custom', echo: 'write-output', write: 'write-output', cd: 'set-location', chdir: 'set-location', sl: 'set-location',
    pushd: 'push-location', popd: 'pop-location', rvpa: 'resolve-path', compare: 'compare-object', diff: 'compare-object', sleep: 'start-sleep', oh: 'out-host',
};
const READ_VERBS = ['get-', 'select-', 'test-', 'measure-', 'compare-', 'resolve-', 'split-', 'join-', 'format-', 'convertto-', 'convertfrom-'];
const READ_CMDLETS = new Set(['out-string', 'out-null', 'out-host', 'out-default', 'where-object', 'foreach-object', 'sort-object', 'group-object',
    'write-output', 'write-host', 'write-verbose', 'write-warning', 'write-error', 'write-information', 'write-debug', 'set-location', 'push-location', 'pop-location', 'start-sleep']);
const READ_NATIVE = new Set(['findstr', 'find', 'more', 'whoami', 'hostname']);
const GIT_READ = new Set(['status', 'diff', 'log', 'show', 'blame', 'grep', 'ls-files', 'ls-tree', 'rev-parse', 'describe', 'shortlog', 'cat-file', 'version', 'help']);
const GIT_UNSAFE_ARG = /^(--output|--ext-diff|--textconv|-O|--open-files-in-pager|--exec-path|--config-env|--upload-pack|--receive-pack)/;
const GIT_MUTATE = new Set(['add', 'commit', 'push', 'pull', 'merge', 'rebase', 'cherry-pick', 'revert', 'reset', 'stash', 'tag', 'am', 'switch']);
const READ_MEMBERS = new Set(['tostring', 'trim', 'trimstart', 'trimend', 'split', 'substring', 'tolower', 'toupper', 'tolowerinvariant', 'toupperinvariant',
    'contains', 'startswith', 'endswith', 'indexof', 'lastindexof', 'gettype', 'equals', 'padleft', 'padright', 'where', 'foreach', 'readtoend', 'readline',
    'adddays', 'addhours', 'addminutes', 'addseconds', 'addmilliseconds', 'addmonths', 'addyears', 'getenumerator', 'toarray',
    'name', 'fullname', 'basename', 'extension', 'length', 'directoryname', 'directory', 'exists', 'lastwritetime', 'creationtime', 'mode', 'pspath', 'count', 'getfiles', 'getdirectories', 'enumeratefiles']);
const READ_STATIC: Record<string, Set<string> | '*'> = {
    'io.file': new Set(['readalltext', 'readalllines', 'readallbytes', 'readlines', 'exists', 'openread', 'opentext', 'getattributes', 'getlastwritetime', 'getcreationtime', 'getlastaccesstime']),
    'io.directory': new Set(['exists', 'getfiles', 'getdirectories', 'getfilesystementries', 'enumeratefiles', 'enumeratedirectories', 'enumeratefilesystementries', 'getcurrentdirectory', 'getparent', 'getlastwritetime']),
    'io.path': '*', string: '*', math: '*', regex: '*', datetime: '*', guid: '*', char: '*', int: '*', convert: '*', 'text.encoding': '*', timespan: '*',
};
const WRITERS: Record<string, string> = {
    'set-content': 'set-content', sc: 'set-content', 'add-content': 'add-content', ac: 'add-content', 'clear-content': 'clear-content', clc: 'clear-content',
    'out-file': 'out-file', 'tee-object': 'tee-object', tee: 'tee-object', 'export-csv': 'export-csv', epcsv: 'export-csv', 'export-clixml': 'export-clixml',
    'new-item': 'new-item', ni: 'new-item', mkdir: 'new-item', md: 'new-item', 'remove-item': 'remove-item', ri: 'remove-item', rm: 'remove-item', rmdir: 'remove-item',
    rd: 'remove-item', del: 'remove-item', erase: 'remove-item', 'copy-item': 'copy-item', cp: 'copy-item', copy: 'copy-item', cpi: 'copy-item',
    'move-item': 'move-item', mv: 'move-item', move: 'move-item', mi: 'move-item', 'rename-item': 'rename-item', ren: 'rename-item', rni: 'rename-item',
    'clear-item': 'clear-item', cli: 'clear-item', 'set-item': 'set-item', si: 'set-item',
};
const LOCATION_CMDS = new Set(['set-location', 'push-location']);
const PATH_PARAMS = ['path', 'literalpath', 'filepath', 'pspath', 'lp'];
const DEST_PARAMS = ['destination', 'outfile'];
const VALUE_PARAMS = ['value', 'itemtype', 'encoding', 'filter', 'include', 'exclude', 'credential', 'delimiter', 'inputobject', 'stream', 'width', 'type', 'target',
    'variable', 'outvariable', 'errorvariable', 'warningvariable', 'informationvariable', 'pipelinevariable'];
export interface Cmd {
    name: string;
    raw: string;
    args: Tok[];
    dynamic: boolean;
    pathLike: boolean;
}
export function commandName(word: string): {
    name: string;
    pathLike: boolean;
} {
    const w = word.toLowerCase();
    const ext = /\.(exe|cmd|bat|com|ps1|psm1|vbs|js|py)$/.test(w);
    const sep = /[\\/]/.test(w);
    const moduleQualified = sep && !ext && /^[a-z][\w.]*\\[a-z]+-[a-z]+$/.test(w);
    const last = sep ? (w.split(/[\\/]/).pop() ?? w) : w;
    return { name: last.replace(/\.(exe|cmd|bat|com|ps1)$/, ''), pathLike: (sep && !moduleQualified) || ext };
}
export function commands(toks: Tok[]): Cmd[] {
    const out: Cmd[] = [];
    const stack: string[] = [];
    let atCmd = true;
    let cur: Cmd | undefined;
    let afterCall = false;
    const inHash = () => stack[stack.length - 1] === '@{';
    for (let k = 0; k < toks.length; k++) {
        const tk = toks[k]!;
        if (afterCall && tk.t === 'op' && (tk.v === '(' || tk.v === '{')) {
            afterCall = false;
            cur = { name: '(', raw: `& ${tk.v}`, args: [], dynamic: true, pathLike: false };
            out.push(cur);
            stack.push(tk.v);
            atCmd = true;
            continue;
        }
        if (tk.t === 'op') {
            if (tk.v === '(' || tk.v === '{' || tk.v === '@{')
                stack.push(tk.v);
            if (tk.v === ')' || tk.v === '}')
                stack.pop();
            if ([';', '|', '&&', '||', '(', ')', '{', '}', '=', '@{'].includes(tk.v)) {
                cur = undefined;
                afterCall = false;
                atCmd = tk.v === '=' ? true : !inHash();
                continue;
            }
            if (tk.v === '&') {
                cur = undefined;
                atCmd = true;
                afterCall = true;
                continue;
            }
        }
        if (atCmd) {
            atCmd = false;
            if (afterCall) {
                afterCall = false;
                const dyn = !(tk.t === 'str' || (tk.t === 'word' && !tk.v.startsWith('$')));
                const cn = commandName(tk.v);
                cur = { name: cn.name, raw: tk.v, args: [], dynamic: dyn, pathLike: cn.pathLike || tk.t === 'str' };
                out.push(cur);
                continue;
            }
            if (tk.t === 'word') {
                const lw = tk.v.toLowerCase();
                if (lw === '.') {
                    atCmd = true;
                    afterCall = true;
                    continue;
                }
                if (KEYWORDS.has(lw) && !(lw === 'foreach' && toks[k + 1]?.v !== '(')) {
                    if (KEYWORD_THEN_CMD.has(lw))
                        atCmd = true;
                    if (lw === 'function' || lw === 'filter')
                        k++;
                    continue;
                }
                if (lw.startsWith('$') || lw.startsWith('[') || /^\.[a-z_]\w*$/.test(lw) || (lw.startsWith('-') && lw !== '-') || /^\d/.test(lw))
                    continue;
                const cn = commandName(tk.v);
                cur = { name: cn.name, raw: tk.v, args: [], dynamic: false, pathLike: cn.pathLike };
                out.push(cur);
                continue;
            }
            continue;
        }
        if (!cur && tk.t === 'word' && tk.v.toLowerCase() === 'in') {
            atCmd = true;
            continue;
        }
        if (cur)
            cur.args.push(tk);
    }
    return out;
}
function isReadCmd(c: Cmd): boolean {
    if (c.dynamic)
        return false;
    if (c.pathLike)
        return READ_NATIVE.has(c.name) || (c.name === 'git' && gitReadOnly(c));
    const n = READ_ALIASES[c.name] ?? c.name;
    if (READ_CMDLETS.has(n) || READ_VERBS.some(v => n.startsWith(v))) {
        if (n === 'foreach-object')
            return foreachMemberOk(c);
        return true;
    }
    if (READ_NATIVE.has(n))
        return true;
    if (n === 'git')
        return gitReadOnly(c);
    return false;
}
function gitReadOnly(c: Cmd): boolean {
    const sub = gitSub(c);
    if (!sub || !GIT_READ.has(sub))
        return false;
    return !c.args.some(t => t.v === '-c' || GIT_UNSAFE_ARG.test(t.v));
}
function foreachMemberOk(c: Cmd): boolean {
    const memberParam = /^-m(?:e(?:m(?:b(?:e(?:r(?:n(?:a(?:m(?:e)?)?)?)?)?)?)?)?)?(?::(.*))?$/i;
    for (let k = 0; k < c.args.length; k++) {
        const t = c.args[k]!;
        if (t.t === 'op')
            return true;
        if (t.t === 'word' && memberParam.test(t.v)) {
            const v = memberParam.exec(t.v)![1] ?? c.args[k + 1]?.v;
            return !!v && !v.startsWith('$') && READ_MEMBERS.has(v.toLowerCase());
        }
        if (t.t === 'word' && t.v.startsWith('$'))
            return false;
        if (t.t === 'word' && t.v.startsWith('-'))
            continue;
        return READ_MEMBERS.has(t.v.toLowerCase());
    }
    return true;
}
function gitSub(c: Cmd): string | undefined {
    const a = c.args.filter(t => t.t === 'word' || t.t === 'str').map(t => t.v);
    for (let k = 0; k < a.length; k++) {
        const w = a[k]!;
        if (w === '-C' || w === '-c' || w === '--git-dir' || w === '--work-tree') {
            k++;
            continue;
        }
        if (w.startsWith('-'))
            continue;
        return w.toLowerCase();
    }
    return undefined;
}
export function pwshGitMutates(toks: Tok[]): boolean {
    return commands(toks).some(c => {
        if (c.name !== 'git')
            return false;
        const sub = gitSub(c);
        if (!sub)
            return false;
        if (GIT_MUTATE.has(sub))
            return true;
        const rest = c.args.map(t => t.v);
        if (sub === 'branch')
            return rest.some(w => /^-[dDmM]$/.test(w));
        if (sub === 'checkout') {
            const i = rest.findIndex(w => w.toLowerCase() === 'checkout');
            return rest[i + 1] !== '--';
        }
        return false;
    });
}
const HEAVY_NAMES = new Set(['ffmpeg', 'mlx_whisper', 'whisper', 'demucs']);
export function pwshHeavy(toks: Tok[]): boolean {
    return commands(toks).some(c => {
        if (HEAVY_NAMES.has(c.name))
            return true;
        const a = c.args.map(t => t.v.toLowerCase());
        if (c.name === 'hyperframes' && a[0] === 'render')
            return true;
        if (c.name === 'blender' && a.some(w => w === '-b' || w === '--background'))
            return true;
        return a.includes('mlx_audio.tts');
    });
}
export function pwshSleeps(toks: Tok[]): boolean {
    return commands(toks).some(c => (!c.pathLike && (READ_ALIASES[c.name] ?? c.name) === 'start-sleep') || c.name === 'timeout');
}
export function notReadOnly(toks: Tok[]): string | undefined {
    for (let k = 0; k < toks.length; k++) {
        const tk = toks[k]!;
        const next = toks[k + 1];
        if (tk.t === 'redir') {
            if (/&\d$/.test(tk.v))
                continue;
            if (next && /^(\$null|nul:?)$/i.test(next.v)) {
                k++;
                continue;
            }
            return `重定向 ${tk.v}`;
        }
        const prev = toks[k - 1];
        if (tk.t === 'str' && tk.adj && prev?.t === 'word' && /(\.|::)$/.test(prev.v))
            return `用字符串写的成员 ${prev.v}'${tk.v}'`;
        if (tk.t !== 'word')
            continue;
        if (next?.t === 'op' && next.v === '=' && /^(?:\$[\w:]+(?:\.[\w]+)*|)\.[A-Za-z_]\w*$/.test(tk.v))
            return `给属性赋值 ${tk.v}`;
        if (next?.t === 'op' && next.adj && (next.v === '(' || next.v === '{')) {
            const st = /^\[([^\]]+)\]::([A-Za-z_]\w*)$/.exec(tk.v);
            if (st) {
                const type = st[1]!.toLowerCase().replace(/^system\./, '');
                const ok = READ_STATIC[type];
                if (ok === '*' || ok?.has(st[2]!.toLowerCase()))
                    continue;
                return `静态调用 ${tk.v}`;
            }
            if (/^\$[\w:]+::/.test(tk.v))
                return `静态调用 ${tk.v}（类型放在变量里）`;
            const m = /\.([A-Za-z_]\w*|\$\w*)?$/.exec(tk.v);
            if (m && !/^\d/.test(tk.v)) {
                const name = m[1] ?? '';
                if (!name || name.startsWith('$'))
                    return `动态方法调用 ${tk.v}`;
                const ln = name.toLowerCase();
                if (!READ_MEMBERS.has(ln))
                    return `方法调用 ${tk.v}`;
                if ((ln === 'foreach' || ln === 'where') && next.v !== '{' && toks[k + 2]?.v !== '{')
                    return `方法调用 ${tk.v}（按名字调成员）`;
            }
        }
    }
    for (const c of commands(toks))
        if (!isReadCmd(c))
            return `命令 ${c.raw}`;
    return undefined;
}
function envGet(env: Record<string, string | undefined>, name: string): string | undefined {
    const hit = Object.keys(env).find(k => k.toLowerCase() === name.toLowerCase());
    return hit ? env[hit] : undefined;
}
export function expandPwsh(command: string, env: Record<string, string | undefined>, cwd: string | undefined): string {
    const home = envGet(env, 'HOME') ?? envGet(env, 'USERPROFILE');
    let s = command.replace(/\$\{env:([^}]+)\}|\$env:([A-Za-z_][\w]*)/gi, (m, a, b) => envGet(env, a ?? b) ?? m);
    s = s.replace(/%([A-Za-z_][\w]*)%/g, (m, a) => envGet(env, a) ?? m);
    if (home)
        s = s.replace(/\$\{?home\}?(?![\w:])/gi, home).replace(/(^|[\s=:'"(,;|&])~(?=[\\/]|$|[\s'",;|)])/g, (_m, pre) => pre + home);
    if (cwd)
        s = s.replace(/\$\{?pwd\}?(?![\w:])/gi, cwd).replace(/\(\s*(?:get-location|pwd|gl)\s*\)/gi, cwd);
    return s;
}
export function normPathToken(tok: string, P: PathImpl): string | undefined {
    let t = tok.trim();
    const pm = /^-[A-Za-z][\w]*:(.+)$/.exec(t);
    const eq = /^--?[\w-]+=(.+)$/.exec(t);
    if (pm)
        t = pm[1]!;
    else if (eq)
        t = eq[1]!;
    else if (t.startsWith('-'))
        return undefined;
    t = t.replace(/::\$data$/i, '');
    t = t.replace(/^['"]+|['"]+$/g, '');
    if (!t || /^\d+$/.test(t) || /^[a-z][a-z0-9+.-]*:\/\//i.test(t))
        return undefined;
    if (P.sep === '\\') {
        t = t.replace(/^(?:Microsoft\.PowerShell\.Core\\)?FileSystem::/i, '');
        t = t.replace(/^[\\/]{2}[?.][\\/]/, '');
        t = t.replace(/^[\\/]{2}(?:localhost|127\.0\.0\.1)[\\/]([a-z])\$(?=[\\/]|$)/i, '$1:');
        const drive = /^[a-z]:/i.test(t) ? t.slice(0, 2) : '';
        const ci = t.slice(drive.length).indexOf(':');
        if (ci >= 0)
            t = drive + t.slice(drive.length, drive.length + ci);
        t = t.split(/([\\/])/).map(seg => seg === '\\' || seg === '/' ? seg : seg.replace(/[. ]+$/, '') || seg).join('');
    }
    if (t.includes('$'))
        return undefined;
    return t;
}
function hasGlob(p: string): boolean { return /[*?[]/.test(p); }
function globRe(seg: string): RegExp {
    return new RegExp('^' + seg.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
}
function globHits(resolved: string, dir: string, P: PathImpl): boolean {
    const a = resolved.split(/[\\/]+/).filter(Boolean);
    const b = P.resolve(dir).split(/[\\/]+/).filter(Boolean);
    if (a.length < b.length)
        return false;
    return b.every((seg, i) => globRe(a[i]!).test(seg));
}
export function underP(file: string, dir: string, P: PathImpl): boolean {
    const rel = P.relative(dir, file);
    return rel === '' || (!rel.startsWith('..') && !P.isAbsolute(rel));
}
const lowerSlash = (s: string) => s.toLowerCase().replace(/\//g, '\\');
const BOUNDARY = /^($|[\\\s'";|&)},])/;
export interface TouchOpts {
    P: PathImpl;
    cwd: string | undefined;
    allow: string[];
    nameRules?: boolean;
}
export function pwshTouches(expanded: string, toks: Tok[], dirs: string[], o: TouchOpts): string | undefined {
    const { P, cwd, allow } = o;
    const allowed = (p: string) => allow.some(a => underP(p, a, P));
    let probe = lowerSlash(expanded);
    for (const a of allow) {
        const na = lowerSlash(a.replace(/[\\/]+$/, ''));
        for (let at = probe.indexOf(na); at >= 0; at = probe.indexOf(na, at + 1)) {
            if (BOUNDARY.test(probe.slice(at + na.length)))
                probe = probe.slice(0, at) + ' __allowed__' + probe.slice(at + na.length);
        }
    }
    for (const d of dirs) {
        const nd = lowerSlash(d.replace(/[\\/]+$/, ''));
        for (let at = probe.indexOf(nd); at >= 0; at = probe.indexOf(nd, at + 1))
            if (BOUNDARY.test(probe.slice(at + nd.length)))
                return d;
    }
    if (cwd && !allowed(cwd)) {
        const d = dirs.find(x => underP(cwd, x, P));
        if (d)
            return `${cwd}（工作目录就在状态目录里）`;
    }
    const fallback = cwd ?? (P.sep === '\\' ? 'C:\\' : '/');
    const cmds = commands(toks);
    const bases = [fallback];
    for (const c of cmds)
        if (!c.pathLike && LOCATION_CMDS.has(READ_ALIASES[c.name] ?? c.name)) {
            const a = c.args.find(t => (t.t === 'word' || t.t === 'str') && !(t.t === 'word' && /^-(?!(?:path|literalpath):)/i.test(t.v)));
            const n = a ? normPathToken(a.v, P) : undefined;
            if (n) {
                const b = P.resolve(fallback, n);
                bases.push(b);
                if (!allowed(b)) {
                    const d = dirs.find(x => underP(b, x, P));
                    if (d)
                        return `${b}（cd 到了状态目录里）`;
                }
            }
        }
    const globOk = new Set<Tok>();
    for (const c of cmds)
        if (WRITERS[c.name] || c.pathLike || c.dynamic)
            c.args.forEach(t => globOk.add(t));
    toks.forEach((t, k) => { if (t.t === 'redir') {
        const n = toks[k + 1];
        if (n)
            globOk.add(n);
    } });
    for (const tk of toks) {
        if (tk.t !== 'word' && tk.t !== 'str')
            continue;
        for (const part of tk.t === 'word' ? tk.v.split(',') : [tk.v]) {
            const t = normPathToken(part, P);
            if (!t)
                continue;
            for (const base of bases) {
                const r = P.resolve(base, t);
                if (allowed(r))
                    continue;
                if (hasGlob(t)) {
                    if (!globOk.has(tk) && !/[\\/]/.test(t) && !t.startsWith('.'))
                        continue;
                    const d = dirs.find(x => globHits(r, x, P));
                    if (d)
                        return r;
                    continue;
                }
                if (dirs.some(x => underP(r, x, P)))
                    return r;
            }
        }
    }
    if (o.nameRules !== false) {
        const segsOf = (v: string) => v.split(/[\\/]+/).map(s => s.toLowerCase().replace(/[. ]+$/, ''));
        const allowStrs = allow.map(a => lowerSlash(a.replace(/[\\/]+$/, '')));
        for (const d of dirs) {
            const clean = d.replace(/[\\/]+$/, '');
            const base = P.basename(clean).toLowerCase();
            const parentBase = P.basename(P.dirname(clean)).toLowerCase();
            const parent = lowerSlash(P.dirname(clean));
            if (!base.startsWith('.') && !probe.includes(parent) && !expanded.includes('$'))
                continue;
            for (const tk of toks) {
                if (tk.t !== 'word' && tk.t !== 'str')
                    continue;
                let low = lowerSlash(tk.v);
                for (const a of allowStrs) {
                    for (let at = low.indexOf(a); at >= 0; at = low.indexOf(a, at + 1)) {
                        if (BOUNDARY.test(low.slice(at + a.length)))
                            low = low.slice(0, at) + ' __allowed__' + low.slice(at + a.length);
                    }
                }
                const segs = segsOf(low);
                const at = segs.indexOf(base);
                if (at < 0)
                    continue;
                const prev = at > 0 ? segs[at - 1]! : undefined;
                const codeish = prev !== undefined && prev !== '' && /[(){}<>'"=,;]/.test(prev);
                const isTarget = prev === undefined || prev === '' || codeish || prev === parentBase || prev.startsWith('$');
                if (!isTarget)
                    continue;
                const t = normPathToken(tk.v, P);
                if (t && bases.some(b => allowed(P.resolve(b, t))))
                    continue;
                if (t === undefined) {
                    const t2 = normPathToken(tk.v.replace(/\$[A-Za-z_][\w:]*/g, '_'), P);
                    if (t2 && bases.some(b => allowed(P.resolve(b, t2))))
                        continue;
                }
                return `${d}（拼出来的路径里有 ${base}）`;
            }
        }
    }
    return undefined;
}
export function pwshWriteTargets(command: string, cwd: string | undefined, env: Record<string, string | undefined>, P: PathImpl): string[] {
    const expanded = expandPwsh(normalizePwsh(command), env, cwd);
    const toks = lexPwsh(expanded);
    const base = cwd ?? (P.sep === '\\' ? 'C:\\' : '/');
    const out = new Set<string>();
    const add = (v: string | undefined) => { const t = v ? normPathToken(v, P) : undefined; if (t && !hasGlob(t) && !/^(\$null|nul:?)$/i.test(t))
        out.add(P.resolve(base, t)); };
    toks.forEach((tk, k) => { if (tk.t === 'redir' && !/&\d$/.test(tk.v)) {
        const n = toks[k + 1];
        if (n && (n.t === 'word' || n.t === 'str'))
            add(n.v);
    } });
    for (const c of commands(toks)) {
        const kind = WRITERS[c.name];
        if (!kind || c.pathLike)
            continue;
        const paths: string[] = [];
        const dests: string[] = [];
        const pos: string[] = [];
        let newName: string | undefined;
        let itemName: string | undefined;
        for (let k = 0; k < c.args.length; k++) {
            const a = c.args[k]!;
            if (a.t === 'redir' || a.t === 'op')
                break;
            const m = a.t === 'word' ? /^-([A-Za-z]+)(?::(.+))?$/.exec(a.v) : null;
            if (!m) {
                pos.push(a.v);
                continue;
            }
            const pname = m[1]!.toLowerCase();
            const nextVal = () => { const n = c.args[k + 1]; if (n && (n.t === 'word' || n.t === 'str') && !(n.t === 'word' && n.v.startsWith('-'))) {
                k++;
                return n.v;
            } return undefined; };
            const isP = (list: string[]) => pname.length >= 2 && list.some(p => p.startsWith(pname));
            if (pname.length >= 3 && 'newname'.startsWith(pname)) {
                newName = m[2] ?? nextVal();
                continue;
            }
            if (kind === 'new-item' && pname.length >= 2 && 'name'.startsWith(pname)) {
                itemName = m[2] ?? nextVal();
                continue;
            }
            if (isP(DEST_PARAMS)) {
                const v = m[2] ?? nextVal();
                if (v)
                    dests.push(v);
                continue;
            }
            if (isP(PATH_PARAMS)) {
                const v = m[2] ?? nextVal();
                if (v)
                    paths.push(v);
                continue;
            }
            if (m[2] === undefined && VALUE_PARAMS.some(p => pname.length >= 2 && p.startsWith(pname)))
                nextVal();
        }
        if (kind === 'copy-item' || kind === 'move-item') {
            if (dests.length)
                dests.forEach(add);
            else if (pos.length >= 2 || (paths.length && pos.length))
                add(pos[pos.length - 1]);
            continue;
        }
        if (kind === 'rename-item') {
            const src = paths[0] ?? pos[0];
            add(src);
            const nn = newName ?? pos[1];
            if (src && nn)
                add(P.join(P.dirname(normPathToken(src, P) ?? src), nn));
            continue;
        }
        if (kind === 'tee-object') {
            add(paths[0] ?? pos[0]);
            continue;
        }
        const targets = paths.length ? paths : pos.slice(0, 1);
        for (const t of targets)
            add(itemName ? P.join(normPathToken(t, P) ?? t, itemName) : t);
        if (!targets.length && itemName)
            add(itemName);
    }
    return [...out];
}
