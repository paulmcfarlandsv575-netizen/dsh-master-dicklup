import type { CurrentOutcome } from './ledger.ts';
export interface ProgressEventRow {
    seq?: number;
    at: string;
    task?: string | null;
    session?: string | null;
    type: string;
    data: string;
}
export interface ProgressTaskRow {
    id: string;
    title?: string;
    state?: string;
}
export interface ProgressUnit {
    store: {
        listTasks(): ProgressTaskRow[];
        events(filter?: {
            task?: string;
            type?: string;
            limit?: number;
        }): ProgressEventRow[];
    };
    core: {
        spec(task: string): {
            body?: Record<string, string>;
        } | undefined;
        ledger: {
            currentOutcomes(limit?: number): CurrentOutcome[];
        };
    };
    panel: {
        state(q: {
            view?: string;
        }): {
            tasks: Array<{
                id: string;
                title?: string;
                alias?: string | null;
            }>;
        };
    };
}
export type StreamKind = 'dispatch' | 'report' | 'blocked' | 'review-pass' | 'review-reject' | 'outcome' | 'ask' | 'answer' | 'reassign' | 'done' | 'cancel' | 'upgrade';
export interface StreamItem {
    seq: number;
    at: string;
    kind: StreamKind;
    label: string;
    task: string;
    title: string;
    summary: string;
    session: string | null;
}
export interface StreamView {
    now: string;
    items: StreamItem[];
    total: number;
    older: number;
    scanned: number;
    noise: number;
    repeats: number;
    truncated: boolean;
}
export const STREAM_TYPES: ReadonlySet<string> = new Set([
    'task/dispatched', 'task/report', 'task/late-report', 'task/reviewed', 'task/reassigned',
    'task/user-done', 'task/user-cancel', 'ledger/registered', 'ask/open', 'ask/answered', 'task/spec-upgraded',
]);
export const STREAM_SCAN_LIMIT = 600;
export const STREAM_MAX = 30;
const SUMMARY_MAX = 150;
const KINDS: Record<string, string> = { heavy: '重任务', light: '轻任务', work: '普通任务' };
function parseData(raw: string): Record<string, unknown> {
    try {
        const v: unknown = JSON.parse(raw);
        return v && typeof v === 'object' ? v as Record<string, unknown> : {};
    }
    catch {
        return {};
    }
}
export function oneLine(s: unknown): string {
    return typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '';
}
export function clipChars(s: string, max: number): string {
    const chars = [...s];
    return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : s;
}
function sessionOf(...cands: unknown[]): string | null {
    for (const x of cands) {
        const v = oneLine(x);
        if (v && v !== 'user')
            return v;
    }
    return null;
}
export interface StreamDeps {
    bjtStamp(ms: number): string;
    nowMs(): number;
}
function streamItem(kind: StreamKind, label: string, task: string, title: string, summary: string, session: string | null, seq: number, at: string): StreamItem {
    return { seq, at, kind, label, task, title, summary, session };
}
export function projectStream(unit: ProgressUnit, deps: StreamDeps, opts: {
    limit?: number;
    scanLimit?: number;
} = {}): StreamView {
    const limit = Math.max(1, opts.limit ?? STREAM_MAX);
    const scanLimit = Math.max(1, opts.scanLimit ?? STREAM_SCAN_LIMIT);
    const rows = unit.store.events({ limit: scanLimit });
    const titles = new Map<string, string>();
    try {
        for (const t of unit.store.listTasks())
            titles.set(t.id, oneLine(t.title));
    }
    catch { }
    const askInfo = new Map<number, {
        code: string;
        question: string;
    }>();
    for (const r of rows) {
        if (r.type !== 'ask/open')
            continue;
        const d = parseData(r.data);
        if (typeof d.id === 'number')
            askInfo.set(d.id, { code: oneLine(d.code), question: oneLine(d.question) });
    }
    const kept: StreamItem[] = [];
    const seenReports = new Set<string>();
    let noise = 0;
    let repeats = 0;
    for (let i = rows.length - 1; i >= 0; i--) {
        const ev = rows[i]!;
        if (!STREAM_TYPES.has(ev.type)) {
            noise++;
            continue;
        }
        const d = parseData(ev.data);
        const task = oneLine(ev.task);
        const title = titles.get(task) ?? '';
        const ms = Date.parse(ev.at);
        const at = Number.isFinite(ms) ? deps.bjtStamp(ms) : ev.at;
        const seq = typeof ev.seq === 'number' ? ev.seq : 0;
        const gate = oneLine(d.gate);
        let item: StreamItem | null = null;
        let reportKey: string | null = null;
        switch (ev.type) {
            case 'task/dispatched': {
                const kind = KINDS[oneLine(d.kind)] ?? oneLine(d.kind);
                const to = sessionOf(ev.session, d.to) ?? '成员';
                item = streamItem('dispatch', '派活', task, title, clipChars(`派给 ${to}${gate ? ` · ${gate}` : ''}${kind ? ` · ${kind}` : ''}`, SUMMARY_MAX), sessionOf(ev.session), seq, at);
                break;
            }
            case 'task/report':
            case 'task/late-report': {
                const state = oneLine(d.state);
                const blocked = state === '受阻' || state === '失败';
                const line = oneLine(d.line);
                const said = /当前动作[：:]\s*(.+)$/.exec(line)?.[1]?.trim() || line;
                const label = blocked ? '阻塞' : ev.type === 'task/late-report' ? '迟到回报' : '回报';
                item = streamItem(blocked ? 'blocked' : 'report', label, task, title, clipChars(`${state || '回报'}${gate ? ` · ${gate}` : ''}：${said || '（无摘要）'}`, SUMMARY_MAX), sessionOf(ev.session), seq, at);
                reportKey = `${task}\u0000${state}\u0000${foldText(said).replace(/ /g, '')}`;
                break;
            }
            case 'task/reviewed': {
                const verdict = oneLine(d.verdict) || '通过';
                const pass = verdict !== '打回';
                const notes = oneLine(d.notes);
                const final = d.final === true ? ' · 任务完成' : '';
                item = streamItem(pass ? 'review-pass' : 'review-reject', pass ? '验收通过' : '验收打回', task, title, clipChars(`${gate ? `${gate} ` : ''}验收${verdict}${final}${notes ? `：${notes}` : ''}`, SUMMARY_MAX), sessionOf(d.by, ev.session), seq, at);
                break;
            }
            case 'ledger/registered': {
                const entries = Number(d.entries);
                const snap = Number(d.snapshotId);
                const reason = oneLine(d.reason);
                item = streamItem('outcome', '成果登记', task, title, clipChars(`登记了 ${Number.isFinite(entries) && entries > 0 ? entries : '若干'} 项交付物${Number.isFinite(snap) && snap > 0 ? ` · 快照 #${snap}` : ''}${reason ? `：${reason}` : ''}`, SUMMARY_MAX), sessionOf(d.by), seq, at);
                break;
            }
            case 'ask/open': {
                const code = oneLine(d.code);
                const question = oneLine(d.question);
                item = streamItem('ask', '提问', task, title, clipChars(`${code ? `${code} ` : ''}${question || '（没有写问题）'}`, SUMMARY_MAX), null, seq, at);
                break;
            }
            case 'ask/answered': {
                const info = typeof d.id === 'number' ? askInfo.get(d.id) : undefined;
                const answer = oneLine(d.answer);
                item = streamItem('answer', '回答', task, title, clipChars(`${info?.code ? `${info.code} ` : ''}${answer || '（没有写回答）'}`, SUMMARY_MAX), null, seq, at);
                break;
            }
            case 'task/reassigned': {
                const from = oneLine(d.from);
                const to = oneLine(d.to);
                const reason = oneLine(d.reason);
                item = streamItem('reassign', '改派', task, title, clipChars(`改派：${from || '?'} → ${to || '?'}${reason ? `：${reason}` : ''}`, SUMMARY_MAX), sessionOf(ev.session, to), seq, at);
                break;
            }
            case 'task/user-done': {
                const note = oneLine(d.note);
                item = streamItem('done', '完成', task, title, clipChars(`用户标记完成${note ? `：${note}` : ''}`, SUMMARY_MAX), null, seq, at);
                break;
            }
            case 'task/user-cancel': {
                const note = oneLine(d.note);
                item = streamItem('cancel', '取消', task, title, clipChars(`用户取消${note ? `：${note}` : ''}`, SUMMARY_MAX), null, seq, at);
                break;
            }
            case 'task/spec-upgraded': {
                const spec = oneLine(d.spec);
                const from = oneLine(String(d.fromVersion ?? ''));
                const to = oneLine(String(d.toVersion ?? ''));
                const reason = oneLine(d.reason);
                item = streamItem('upgrade', '规范升级', task, title, clipChars(`${spec} @v${from || '?'} → @v${to || '?'}${reason ? `：${reason}` : ''}`, SUMMARY_MAX), sessionOf(ev.session), seq, at);
                break;
            }
        }
        if (!item) {
            noise++;
            continue;
        }
        if (reportKey !== null) {
            if (seenReports.has(reportKey)) {
                repeats++;
                continue;
            }
            seenReports.add(reportKey);
        }
        kept.push(item);
    }
    const items = kept.slice(0, limit);
    return {
        now: deps.bjtStamp(deps.nowMs()), items, total: kept.length, older: Math.max(0, kept.length - items.length),
        scanned: rows.length, noise, repeats, truncated: rows.length >= scanLimit,
    };
}
export interface SearchHit {
    task: string;
    title: string;
    fields: string[];
    excerpt: string;
}
export interface SearchOutcomeHit {
    task: string;
    title: string;
    gate: string | null;
    summary: string;
    reviewedAt: string;
    artifacts: string[];
    assuranceGrade?: string;
    assuranceLabel?: string;
    amber?: boolean;
}
export interface SearchResult {
    q: string;
    tokens: string[];
    tasks: SearchHit[];
    outcomes: SearchOutcomeHit[];
    totalTasks: number;
    totalOutcomes: number;
    truncated: boolean;
    outcomesError?: string;
}
export const SEARCH_TASK_MAX = 30;
export const SEARCH_OUTCOME_MAX = 20;
const QUERY_MAX = 200;
const SEARCH_TOKENS_MAX = 8;
export function foldText(s: string): string {
    return s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}
export function searchTokens(raw: string): string[] {
    const s = foldText(String(raw ?? '').slice(0, QUERY_MAX));
    if (!s)
        return [];
    return s.split(' ').filter(Boolean).slice(0, SEARCH_TOKENS_MAX);
}
function matchesAll(text: string, tokens: string[]): boolean {
    if (!text)
        return false;
    const f = foldText(text);
    for (const tk of tokens)
        if (!f.includes(tk))
            return false;
    return true;
}
function matchFields(fields: NamedText[], tokens: string[]): NamedText[] {
    const all = foldText(fields.map(f => f.text).join('\n'));
    for (const tk of tokens)
        if (!all.includes(tk))
            return [];
    return fields.filter(f => { const v = foldText(f.text); return tokens.some(tk => v.includes(tk)); });
}
function excerptOf(text: string, tokens: string[]): string {
    const flat = text.replace(/\s+/g, ' ').trim();
    const low = flat.toLowerCase();
    let pos = -1;
    for (const tk of tokens) {
        const i = low.indexOf(tk);
        if (i >= 0 && (pos < 0 || i < pos))
            pos = i;
    }
    if (pos < 0)
        return clipChars(flat, 100);
    const start = Math.max(0, pos - 24);
    const end = Math.min(flat.length, pos + 72);
    return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}
interface NamedText {
    name: string;
    text: string;
}
export function searchProject(unit: ProgressUnit, rawQuery: string): SearchResult {
    const raw = String(rawQuery ?? '').slice(0, QUERY_MAX);
    const q = raw.replace(/\s+/g, ' ').trim();
    const tokens = searchTokens(raw);
    const empty: SearchResult = { q, tokens, tasks: [], outcomes: [], totalTasks: 0, totalOutcomes: 0, truncated: false };
    if (!tokens.length)
        return empty;
    const allTasks = unit.panel.state({ view: 'all' }).tasks ?? [];
    const titleOf = new Map<string, string>();
    for (const t of allTasks)
        titleOf.set(t.id, oneLine(t.title));
    for (const t of unit.store.listTasks())
        if (!titleOf.has(t.id))
            titleOf.set(t.id, oneLine(t.title));
    const reportLines = new Map<string, string[]>();
    try {
        for (const ev of unit.store.events({ type: 'task/report' })) {
            const line = oneLine(parseData(ev.data).line);
            const task = oneLine(ev.task);
            if (!task || !line)
                continue;
            const a = reportLines.get(task) ?? [];
            a.push(line);
            if (a.length > 6)
                a.shift();
            reportLines.set(task, a);
        }
        for (const ev of unit.store.events({ type: 'task/late-report' })) {
            const line = oneLine(parseData(ev.data).line);
            const task = oneLine(ev.task);
            if (!task || !line)
                continue;
            const a = reportLines.get(task) ?? [];
            a.push(line);
            if (a.length > 6)
                a.shift();
            reportLines.set(task, a);
        }
    }
    catch { }
    const reviewNotes = new Map<string, string>();
    try {
        for (const ev of unit.store.events({ type: 'task/reviewed' })) {
            const notes = oneLine(parseData(ev.data).notes);
            const task = oneLine(ev.task);
            if (task && notes)
                reviewNotes.set(task, notes);
        }
    }
    catch { }
    const hits: SearchHit[] = [];
    for (const t of allTasks) {
        const fields: NamedText[] = [{ name: '编号', text: t.id }, { name: '标题', text: oneLine(t.title) }];
        if (t.alias)
            fields.push({ name: '别名', text: oneLine(t.alias) });
        let body: Record<string, string> | undefined;
        try {
            body = unit.core.spec(t.id)?.body;
        }
        catch {
            body = undefined;
        }
        if (body)
            for (const [k, v] of Object.entries(body))
                if (typeof v === 'string' && v.trim())
                    fields.push({ name: `任务书·${k}`, text: v });
        for (const ln of reportLines.get(t.id) ?? [])
            fields.push({ name: '回报', text: ln });
        const note = reviewNotes.get(t.id);
        if (note)
            fields.push({ name: '验收说明', text: note });
        const matched = matchFields(fields, tokens);
        if (!matched.length)
            continue;
        const names = [...new Set(matched.map(f => f.name))];
        hits.push({ task: t.id, title: oneLine(t.title), fields: names, excerpt: excerptOf(matched[0]!.text, tokens) });
    }
    const rank = (h: SearchHit): number => h.fields.some(f => f === '编号' || f === '标题' || f === '别名') ? 0 : 1;
    hits.sort((a, b) => rank(a) - rank(b) || (a.task < b.task ? -1 : a.task > b.task ? 1 : 0));
    let outcomes: SearchOutcomeHit[] = [];
    let outcomesError: string | undefined;
    try {
        const cur = unit.core.ledger.currentOutcomes(500);
        const oh: SearchOutcomeHit[] = [];
        for (const o of cur) {
            const summary = oneLine(o.summary);
            const fields: NamedText[] = [{ name: '成果摘要', text: summary }];
            if (o.gate)
                fields.push({ name: '成果闸门', text: o.gate });
            for (const a of o.artifacts ?? []) {
                const rel = typeof a.rel === 'string' ? a.rel : '';
                if (!rel)
                    continue;
                fields.push({ name: '交付物', text: `${rel} ${rel.split('/').pop() ?? ''}` });
            }
            const matched = matchFields(fields, tokens);
            if (!matched.length)
                continue;
            const best = matched.slice().sort((a, b) => tokens.filter(tk => foldText(b.text).includes(tk)).length - tokens.filter(tk => foldText(a.text).includes(tk)).length)[0] ?? fields[0]!;
            oh.push({
                task: o.task, title: titleOf.get(o.task) ?? '', gate: o.gate ?? null, summary: excerptOf(best.text, tokens),
                reviewedAt: oneLine(o.reviewedAt), artifacts: matched.filter(f => f.name === '交付物').map(f => f.text.split(' ')[0] ?? f.text).slice(0, 6),
                assuranceGrade: o.assuranceGrade, assuranceLabel: o.assuranceLabel, amber: o.amber,
            });
        }
        outcomes = oh;
    }
    catch (e) {
        outcomesError = clipChars(oneLine(e instanceof Error ? e.message : String(e)) || '未知错误', 160);
    }
    const truncated = hits.length > SEARCH_TASK_MAX || outcomes.length > SEARCH_OUTCOME_MAX;
    return {
        q, tokens, tasks: hits.slice(0, SEARCH_TASK_MAX), outcomes: outcomes.slice(0, SEARCH_OUTCOME_MAX),
        totalTasks: hits.length, totalOutcomes: outcomes.length, truncated,
        ...(outcomesError ? { outcomesError } : {}),
    };
}
