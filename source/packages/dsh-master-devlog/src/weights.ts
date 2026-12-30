export const STOP_TAGS: ReadonlySet<string> = new Set([
    'devlog', '重任务', '轻任务', '派活', '回报', '验收', '验收通过', '打回', '试用', 'master-dispatch', '总管', '执行会话', '手册', '任务书', '修复', 'bug', 'fix',
    '测试', 'testing', 'test', '单测', '自测', '端到端', 'e2e', '反向验证', '截图', 'screenshot', '无头chrome', 'headless-chrome', 'cdp', '沙盒', 'sandbox', 'tdd',
    '单文件', 'html', 'markdown', 'md', '文档', 'docs', '交付', '响应式', '手机', 'mobile', '新建文件', '部署', 'deploy',
    'python', 'python3', 'py', 'node', 'nodejs', 'javascript', 'js', 'typescript', 'ts', 'bash', 'shell', 'zsh', 'sh',
    'css', 'json', 'yaml', 'toml', 'sql', 'sqlite', 'git', 'npm', 'pnpm', 'vitest', 'pytest', 'ffmpeg', 'curl', 'jq', 'awk', 'sed', 'grep', 'find', 'wc',
    'cli', 'api', 'script', '脚本', '命令行',
]);
export const DF_MAX = 0.15;
export const DF_WINDOW_MS = 30 * 24 * 3600000;
export const DF_MIN_DOCS = 20;
const TASKISH = /^(?:t\d{3,}|l\d{4}-\d+|q\d{4}-\d+)(?:-|$)/i;
export interface TagDoc {
    tags: string[];
    at_ms: number;
}
export interface TagWeights {
    n: number;
    idf: Map<string, number>;
    isTopic(tag: string): boolean;
}
export function topicTag(tag: string, sessions: ReadonlySet<string> = new Set()): boolean {
    const t = tag.toLowerCase();
    if (STOP_TAGS.has(t) || /^\d+$/.test(t) || TASKISH.test(t) || sessions.has(t) || /^exec-/.test(t))
        return false;
    return /[一-鿿]/.test(t) ? t.length >= 2 : t.length >= 3;
}
export function tagWeights(docs: TagDoc[], now: number, sessions: ReadonlySet<string> = new Set()): TagWeights {
    const recent = docs.filter(d => now - d.at_ms <= DF_WINDOW_MS);
    const pool = recent.length >= DF_MIN_DOCS ? recent : docs;
    const n = pool.length;
    const df = new Map<string, number>();
    for (const d of pool)
        for (const t of new Set(d.tags.map(x => x.toLowerCase())))
            if (topicTag(t, sessions))
                df.set(t, (df.get(t) ?? 0) + 1);
    const idf = new Map<string, number>();
    for (const [t, c] of df) {
        if (n >= DF_MIN_DOCS && c / n > DF_MAX)
            continue;
        idf.set(t, Math.log((n + 1) / c));
    }
    return { n, idf, isTopic: (t: string) => idf.has(t.toLowerCase()) };
}
export const PARTIAL_WEIGHT = 0.5;
const TASK_TAG = /^(t\d{3,}|l\d{4}-\d+)(?:-(?:g|step)\d+[a-z]?(?:-[a-z0-9._+-]+)?)?$/i;
export interface LinkEntry {
    slug: string;
    task: string | null;
    tags: string[];
    at_ms: number;
}
export interface LinkCandidate {
    a: string;
    b: string;
    score: number;
    shared: string[];
    partial: Array<[
        string,
        string
    ]>;
    slugs: Record<string, string[]>;
}
export function entryTasks(e: LinkEntry): string[] {
    const out = new Set<string>();
    if (e.task)
        out.add(e.task.toUpperCase());
    for (const t of e.tags) {
        const m = TASK_TAG.exec(t.trim());
        if (m)
            out.add(m[1]!.toUpperCase());
    }
    return [...out];
}
export function prefixNear(x: string, y: string): boolean {
    const [s, l] = x.length <= y.length ? [x, y] : [y, x];
    return s !== l && s.includes('-') && l.startsWith(s + '-');
}
export function linkCandidates(entries: LinkEntry[], w: TagWeights, opts: {
    eligible: (task: string) => boolean;
    linked?: ReadonlySet<string>;
    minScore?: number;
}): LinkCandidate[] {
    const tags = new Map<string, Set<string>>();
    const slugs = new Map<string, string[]>();
    for (const e of entries)
        for (const t of entryTasks(e)) {
            if (!opts.eligible(t))
                continue;
            const set = tags.get(t) ?? new Set<string>();
            for (const x of e.tags) {
                const l = x.toLowerCase();
                if (w.isTopic(l))
                    set.add(l);
            }
            tags.set(t, set);
            slugs.set(t, [...(slugs.get(t) ?? []), e.slug]);
        }
    const ids = [...tags.keys()].sort();
    const out: LinkCandidate[] = [];
    for (let i = 0; i < ids.length; i++)
        for (let j = i + 1; j < ids.length; j++) {
            const a = ids[i]!, b = ids[j]!;
            if (opts.linked?.has(`${a}|${b}`))
                continue;
            const A = tags.get(a)!, B = tags.get(b)!;
            const shared = [...A].filter(x => B.has(x)).sort();
            const partial: Array<[
                string,
                string
            ]> = [];
            for (const x of A)
                if (!B.has(x))
                    for (const y of B)
                        if (!A.has(y) && prefixNear(x, y))
                            partial.push([x, y]);
            const score = shared.reduce((s, x) => s + (w.idf.get(x) ?? 0), 0) + partial.reduce((s, [x, y]) => s + PARTIAL_WEIGHT * Math.min(w.idf.get(x) ?? 0, w.idf.get(y) ?? 0), 0);
            if (score > 0 && score >= (opts.minScore ?? 0))
                out.push({ a, b, score: Math.round(score * 100) / 100, shared, partial, slugs: { [a]: slugs.get(a)!, [b]: slugs.get(b)! } });
        }
    return out.sort((x, y) => y.score - x.score || x.a.localeCompare(y.a));
}
export function mentionsWord(text: string, word: string, wordChars = /[a-z0-9]/): boolean {
    if (!word)
        return false;
    const edge = /[a-z0-9]/;
    for (let i = text.indexOf(word); i !== -1; i = text.indexOf(word, i + 1)) {
        const before = text[i - 1] ?? '', after = text[i + word.length] ?? '';
        const okBefore = !edge.test(word[0]!) || !before || !wordChars.test(before);
        const okAfter = !edge.test(word[word.length - 1]!) || !after || !wordChars.test(after);
        if (okBefore && okAfter)
            return true;
    }
    return false;
}
