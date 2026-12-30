export const HANDBOOK_SOURCE_SEP = ' —— 出处 ';
export const HANDBOOK_MANAGED_PREFIX = '  - 🔗 最终验收 ';
export const HANDBOOK_WARNING_PREFIX = '⚠️ 已被替代（不再现行）→ 见 ';
export class HandbookError extends Error {
}
export interface HandbookSupersededRef {
    id: string;
    section: string;
}
export interface HandbookEntry {
    anchor: string | null;
    num: number | null;
    state: 'current' | 'superseded';
    unanchored: boolean;
    section: string;
    line: string;
    source: string;
    raw: string;
    index: number;
    supersededBy?: HandbookSupersededRef;
}
export interface ParsedHandbook {
    entries: HandbookEntry[];
    byId: Map<string, HandbookEntry>;
    maxNum: number;
}
export interface HandbookEvidenceView {
    task: string;
    gate: string;
    snapshotId: number;
    reviewSeq: number;
    receiptId: number;
    receiptVersion: number;
    receiptDigest: string;
    receiptVerification: string;
    linkedAt: string;
}
const ANCHOR_RE = /^\[(H[1-9][0-9]*)\] ([\s\S]+)$/;
const WARNING_RE = /^⚠️ 已被替代（不再现行）→ 见 \[(H[1-9][0-9]*)\]（「([\s\S]+?)」节）｜原文：([\s\S]+)$/;
const ANCHOR_LIKE = /^\[H[0-9]/;
function splitSource(content: string): {
    line: string;
    source: string;
} | null {
    const i = content.lastIndexOf(HANDBOOK_SOURCE_SEP);
    if (i < 0)
        return null;
    const line = content.slice(0, i).trim();
    const source = content.slice(i + HANDBOOK_SOURCE_SEP.length).trim();
    if (!line || !source)
        return null;
    return { line, source };
}
export function parseHandbook(text: string): ParsedHandbook {
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const entries: HandbookEntry[] = [];
    const byId = new Map<string, HandbookEntry>();
    let section = '';
    let maxNum = 0;
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i]!;
        if (raw.startsWith('## ')) {
            section = raw.slice(3).trim();
            continue;
        }
        if (!raw.startsWith('- '))
            continue;
        const content = raw.slice(2);
        if (ANCHOR_LIKE.test(content)) {
            const m = ANCHOR_RE.exec(content);
            if (!m)
                throw new HandbookError(`手册条目格式损坏（第 ${i + 1} 行）：要有 [H数字] 和 —— 出处`);
            const anchor = m[1]!;
            const num = Number(anchor.slice(1));
            const body = m[2]!.trim();
            if (body.startsWith(HANDBOOK_WARNING_PREFIX)) {
                const w = WARNING_RE.exec(body);
                if (!w)
                    throw new HandbookError(`手册被替代条格式损坏（${anchor}）：警语见不到目标或原文`);
                const orig = splitSource(w[3]!);
                if (!orig)
                    throw new HandbookError(`手册被替代条 ${anchor} 的原文缺 —— 出处`);
                const entry: HandbookEntry = { anchor, num, state: 'superseded', unanchored: false, section, line: orig.line, source: orig.source,
                    raw, index: i, supersededBy: { id: w[1]!, section: w[2]!.trim() } };
                if (byId.has(anchor))
                    throw new HandbookError(`手册锚重复：${anchor}`);
                entries.push(entry);
                byId.set(anchor, entry);
                maxNum = Math.max(maxNum, num);
            }
            else {
                const sp = splitSource(body);
                if (!sp)
                    throw new HandbookError(`手册条目 ${anchor} 缺 —— 出处（或 line/source 为空）`);
                const entry: HandbookEntry = { anchor, num, state: 'current', unanchored: false, section, line: sp.line, source: sp.source, raw, index: i };
                if (byId.has(anchor))
                    throw new HandbookError(`手册锚重复：${anchor}`);
                entries.push(entry);
                byId.set(anchor, entry);
                maxNum = Math.max(maxNum, num);
            }
        }
        else if (content.includes(HANDBOOK_SOURCE_SEP)) {
            const sp = splitSource(content);
            if (!sp)
                throw new HandbookError(`手册条目缺 —— 出处（或 line/source 为空，第 ${i + 1} 行）`);
            entries.push({ anchor: null, num: null, state: 'current', unanchored: true, section, line: sp.line, source: sp.source, raw, index: i });
        }
    }
    for (const e of entries) {
        if (e.state !== 'superseded')
            continue;
        const target = e.supersededBy!.id;
        if (!byId.has(target))
            throw new HandbookError(`手册被替代条 ${e.anchor} 指向不存在的锚 ${target}`);
        const seen = new Set<string>();
        let cur: HandbookEntry | undefined = e;
        while (cur && cur.state === 'superseded') {
            if (seen.has(cur.anchor!))
                throw new HandbookError(`手册被替代关系成环：${[...seen].join(' → ')} → ${cur.anchor}`);
            seen.add(cur.anchor!);
            cur = byId.get(cur.supersededBy!.id);
        }
    }
    return { entries, byId, maxNum };
}
export function canonicalizeHandbook(text: string): {
    text: string;
    doc: ParsedHandbook;
} {
    const norm = text.replace(/\r\n/g, '\n');
    const doc = parseHandbook(norm);
    const lines = norm.split('\n');
    let next = doc.maxNum + 1;
    let changed = false;
    for (const e of doc.entries) {
        if (e.anchor !== null)
            continue;
        const anchor = `H${next++}`;
        lines[e.index] = `- [${anchor}] ${lines[e.index]!.slice(2)}`;
        changed = true;
    }
    const out = lines.join('\n');
    return { text: out, doc: changed ? parseHandbook(out) : doc };
}
export function renderCurrentHandbookLine(anchor: string, line: string, source: string): string {
    return `- [${anchor}] ${line}${HANDBOOK_SOURCE_SEP}${source}`;
}
export function renderSupersededHandbookLine(anchor: string, line: string, source: string, by: HandbookSupersededRef): string {
    return `- [${anchor}] ${HANDBOOK_WARNING_PREFIX}[${by.id}]（「${by.section}」节）｜原文：${line}${HANDBOOK_SOURCE_SEP}${source}`;
}
export function renderSupersedingSummary(by: string, section: string): string {
    return `${HANDBOOK_WARNING_PREFIX}[${by}]（「${section}」节）`;
}
function appendEntryToSection(text: string, section: string, entryLine: string): string {
    const header = `## ${section}\n`;
    const i = text.indexOf(header);
    if (i < 0)
        return `${text.replace(/\n*$/, '\n')}\n${header}\n${entryLine}\n`;
    const after = text.indexOf('\n## ', i + header.length);
    const end = after < 0 ? text.length : after + 1;
    const body = text.slice(i + header.length, end).trim();
    return `${text.slice(0, i)}${header}\n${[body, entryLine].filter(Boolean).join('\n')}\n\n${text.slice(end).replace(/^\n+/, '')}`;
}
export interface HandbookAddResult {
    text: string;
    id: string;
    superseded?: {
        id: string;
        by: string;
        section: string;
    };
}
export function addHandbookEntry(text: string, input: {
    section: string;
    line: string;
    source: string;
    supersedes?: string;
}): HandbookAddResult {
    const prep = canonicalizeHandbook(text);
    const doc = prep.doc;
    const lines = prep.text.split('\n');
    let target: HandbookEntry | undefined;
    if (input.supersedes !== undefined) {
        target = doc.byId.get(input.supersedes);
        if (!target)
            throw new HandbookError(`手册里没有条目 ${input.supersedes}`);
        if (target.state === 'superseded') {
            const by = target.supersededBy!.id;
            throw new HandbookError(`${input.supersedes} 已被 ${by} 替代，不能再替代；现行条目是 ${by}`);
        }
    }
    const id = `H${doc.maxNum + 1}`;
    if (target) {
        lines[target.index] = renderSupersededHandbookLine(target.anchor!, target.line, target.source, { id, section: input.section });
    }
    const newLine = renderCurrentHandbookLine(id, input.line, input.source);
    const out = appendEntryToSection(lines.join('\n'), input.section, newLine);
    return { text: out, id, ...(target ? { superseded: { id: target.anchor!, by: id, section: input.section } } : {}) };
}
export function evidenceRecordedLabel(linkedAt: string): string {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(linkedAt);
    return m ? `${m[1]} ${m[2]}:${m[3]}` : linkedAt;
}
export function renderHandbookEvidenceLine(e: HandbookEvidenceView): string {
    return `${HANDBOOK_MANAGED_PREFIX}${e.task}（${e.gate}）· 快照 #${e.snapshotId} · 验收 #${e.reviewSeq} · 回执 #${e.receiptId} v${e.receiptVersion} ${e.receiptVerification} sha256:${e.receiptDigest} · 记录于 ${evidenceRecordedLabel(e.linkedAt)}`;
}
export function renderHandbookLinks(text: string, linksByAnchor: Map<string, HandbookEvidenceView[]>): string {
    const norm = text.replace(/\r\n/g, '\n');
    const doc = parseHandbook(norm);
    const lines = norm.split('\n');
    const byIndex = new Map<number, HandbookEntry>();
    for (const e of doc.entries)
        if (e.anchor !== null)
            byIndex.set(e.index, e);
    const out: string[] = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (line.startsWith(HANDBOOK_MANAGED_PREFIX))
            continue;
        out.push(line);
        const e = byIndex.get(i);
        if (!e || e.anchor === null)
            continue;
        for (const row of linksByAnchor.get(e.anchor) ?? [])
            out.push(renderHandbookEvidenceLine(row));
    }
    let res = out.join('\n');
    if (!res.endsWith('\n'))
        res += '\n';
    return res;
}
