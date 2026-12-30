import fs from 'node:fs';
import path from 'node:path';
export interface CandidateDeliverables {
    paths: string[];
    truncated: boolean;
    sourceNotes: string[];
}
interface SpecLike {
    output?: string;
    body?: Record<string, string>;
}
function withinRoot(rootReal: string, abs: string): boolean {
    const rel = path.relative(rootReal, abs);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}
function looksLikePath(s: string): boolean {
    const t = s.trim();
    if (!t || t.length > 400)
        return false;
    if (/[\r\n<>]/.test(t))
        return false;
    if (/\*|\?|…|\.\.\./.test(t))
        return false;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t))
        return false;
    if (/^[A-Za-z]:[\\/]/.test(t))
        return true;
    if (/^(?:\/|\.{1,2}[\\/]|out[\\/]|\.dsh-master-dicklup[\\/])/i.test(t))
        return true;
    if (/[\\/].*[\\/]/.test(t) && /\.[A-Za-z0-9]{1,8}$|\/$/.test(t))
        return true;
    if (/^[\w\u4e00-\u9fff.-]+\.(?:md|ts|tsx|js|mjs|json|jsonl|txt|csv|png|jpg|jpeg|webp|gif|zip|tgz|log|html|pdf|docx|xlsx)$/i.test(t))
        return false;
    return false;
}
function trimCandidate(raw: string): string {
    return raw.trim().replace(/[，。；：、,.;:)\]}>]+$/g, '').trim();
}
export function candidateDeliverables(_store: unknown, spec: SpecLike | undefined, projectRoot: string, task: string): CandidateDeliverables {
    const notes: string[] = [];
    const out: string[] = [];
    const seen = new Set<string>();
    const add = (rel: string) => {
        const key = rel.toLowerCase();
        if (seen.has(key))
            return;
        seen.add(key);
        out.push(rel);
    };
    let rootReal: string;
    try {
        rootReal = fs.realpathSync.native(projectRoot);
    }
    catch {
        rootReal = path.resolve(projectRoot);
    }
    const fromText = (raw: string) => {
        const t = trimCandidate(raw);
        if (!looksLikePath(t))
            return;
        try {
            let abs = path.resolve(projectRoot, t);
            try {
                abs = fs.realpathSync.native(abs);
            }
            catch { }
            if (!withinRoot(rootReal, abs))
                return;
            const rel = path.relative(rootReal, abs).split(path.sep).join('/');
            if (rel)
                add(rel);
        }
        catch { }
    };
    if (!spec) {
        notes.push(`任务 ${task} 没有任务书；只能从产物目录找候选`);
    }
    else {
        const text = String(spec.body?.['交付物'] ?? '');
        if (!text)
            notes.push('任务书交付物一栏为空');
        else {
            for (const m of text.matchAll(/`([^`\n]+)`/g))
                fromText(m[1]!);
            for (const m of text.matchAll(/"([^"\n]+)"|“([^”\n]+)”|'([^'\n]+)'/g))
                fromText(m[1] ?? m[2] ?? m[3] ?? '');
            for (const m of text.matchAll(/[A-Za-z]:[\\/][^\s`"'，。；;）)>]+/g))
                fromText(m[0]);
            for (const m of text.matchAll(/(?:\.{1,2}[\\/])?(?:out|\.dsh-master-dicklup[\\/]out)[\\/][^\s`"'，。；;）)>]+/gi))
                fromText(m[0]);
        }
    }
    const outputRaw = spec?.output ? String(spec.output).trim() : '';
    if (!outputRaw) {
        notes.push('任务书未给出产物目录（output）；未扫描目录');
    }
    else {
        let dirAbs = path.resolve(projectRoot, outputRaw);
        try {
            dirAbs = fs.realpathSync.native(dirAbs);
        }
        catch { }
        let inside = withinRoot(rootReal, dirAbs);
        if (!inside)
            notes.push(`产物目录在项目根之外，已跳过：${outputRaw}`);
        else {
            let files: Array<{
                rel: string;
                mtimeMs: number;
            }> = [];
            try {
                const st = fs.lstatSync(dirAbs);
                if (st.isSymbolicLink())
                    notes.push('产物目录是符号链接，已跳过');
                else if (!st.isDirectory())
                    notes.push(`产物目录不是目录，已跳过：${outputRaw}`);
                else {
                    let count = 0;
                    let truncated = false;
                    const walk = (dir: string, depth: number) => {
                        let entries: fs.Dirent[];
                        try {
                            entries = fs.readdirSync(dir, { withFileTypes: true });
                        }
                        catch (e) {
                            notes.push(`读目录失败（${path.basename(dir)}）：${e instanceof Error ? e.message : String(e)}`);
                            return;
                        }
                        for (const ent of entries) {
                            if (count >= 50) {
                                truncated = true;
                                return;
                            }
                            const name = ent.name;
                            if (name.startsWith('.') || name.startsWith('~') || /\.tmp(?:\.|$)/i.test(name) || /^(?:node_modules|\.git|thumbs)$/.test(name))
                                continue;
                            const abs = path.join(dir, name);
                            let lst: fs.Stats;
                            try {
                                lst = fs.lstatSync(abs);
                            }
                            catch {
                                continue;
                            }
                            if (lst.isSymbolicLink())
                                continue;
                            if (lst.isDirectory()) {
                                if (depth < 2)
                                    walk(abs, depth + 1);
                                if (truncated)
                                    return;
                                continue;
                            }
                            if (!lst.isFile())
                                continue;
                            if (!withinRoot(rootReal, abs))
                                continue;
                            const rel = path.relative(rootReal, abs).split(path.sep).join('/');
                            files.push({ rel, mtimeMs: lst.mtimeMs });
                            count++;
                        }
                    };
                    walk(dirAbs, 1);
                    files.sort((a, b) => b.mtimeMs - a.mtimeMs || a.rel.localeCompare(b.rel));
                    for (const f of files)
                        add(f.rel);
                    if (truncated)
                        notes.push('产物目录候选超过 50 项，已截断');
                }
            }
            catch (e) {
                notes.push(`产物目录不可读（${outputRaw}）：${e instanceof Error ? e.message : String(e)}`);
            }
        }
    }
    return { paths: out, truncated: notes.some(n => n.includes('超过 50 项')), sourceNotes: notes };
}
