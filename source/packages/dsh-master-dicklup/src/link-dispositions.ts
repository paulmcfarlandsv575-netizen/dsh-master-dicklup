import { createHash } from 'node:crypto';
export function normalizeLinkTag(s: string): string {
    return s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}
export function linkPairKey(a: string, b: string): string {
    const [x, y] = [a.trim().toUpperCase(), b.trim().toUpperCase()].sort();
    return `${x}|${y}`;
}
export function linkFingerprint(a: string, b: string, shared: string[]): string {
    const [x, y] = [a.trim().toUpperCase(), b.trim().toUpperCase()].sort();
    const tags = [...new Set(shared.map(normalizeLinkTag).filter(Boolean))].sort();
    const h = createHash('sha1').update(tags.join('\u0000')).digest('hex').slice(0, 12);
    return `link:v1:${x}|${y}|${h}`;
}
export interface LinkEventLike {
    seq?: number;
    type: string;
    task?: string | null;
    data?: unknown;
}
export interface LinkDispositionState {
    seen: Set<string>;
    mutedPairs: Set<string>;
    linkedPairs: Set<string>;
}
function parseData(data: unknown): Record<string, unknown> {
    if (data && typeof data === 'object')
        return data as Record<string, unknown>;
    if (typeof data === 'string' && data.length > 0) {
        try {
            const v = JSON.parse(data);
            if (v && typeof v === 'object')
                return v as Record<string, unknown>;
        }
        catch { }
    }
    return {};
}
function str(v: unknown): string | undefined {
    return typeof v === 'string' ? v : undefined;
}
export function emptyLinkDispositionState(): LinkDispositionState {
    return { seen: new Set(), mutedPairs: new Set(), linkedPairs: new Set() };
}
export function foldLinkDispositions(events: LinkEventLike[], out?: LinkDispositionState): LinkDispositionState {
    const state = out ?? emptyLinkDispositionState();
    const ordered = events.every(e => typeof e.seq === 'number')
        ? [...events].sort((a, b) => (a.seq as number) - (b.seq as number))
        : events;
    for (const e of ordered) {
        if (e.type === 'task/linked') {
            const d = parseData(e.data);
            const a = str(d.task) ?? str(e.task);
            const b = str(d.with);
            if (a && b)
                state.linkedPairs.add(linkPairKey(a, b));
            continue;
        }
        if (e.type !== 'link/dismissed' && e.type !== 'link/undismissed')
            continue;
        const d = parseData(e.data);
        const a = str(d.a), b = str(d.b);
        const pair = a && b ? linkPairKey(a, b) : undefined;
        const mode = d.mode === 'pair' ? 'pair' : 'seen';
        const fp = str(d.fingerprint) ?? (a && b && Array.isArray(d.shared) ? linkFingerprint(a, b, d.shared as string[]) : undefined);
        if (e.type === 'link/dismissed') {
            if (mode === 'pair') {
                if (pair)
                    state.mutedPairs.add(pair);
            }
            else if (fp)
                state.seen.add(fp);
        }
        else {
            if (mode === 'pair') {
                if (pair)
                    state.mutedPairs.delete(pair);
            }
            else if (fp)
                state.seen.delete(fp);
        }
    }
    return state;
}
export type LinkState = 'new' | 'linked' | 'muted' | 'seen';
export function linkStateOf(events: LinkEventLike[], pair: string, fp: string): LinkState {
    const st = foldLinkDispositions(events);
    if (st.linkedPairs.has(pair))
        return 'linked';
    if (st.mutedPairs.has(pair))
        return 'muted';
    if (st.seen.has(fp))
        return 'seen';
    return 'new';
}
