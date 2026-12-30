export const DOING_MAX = 80;
export function doingLabel(tool: unknown, args: unknown): string {
    const name = typeof tool === 'string' && tool.trim() ? tool.trim() : '（未知工具）';
    const raw = args && typeof args === 'object' ? (args as Record<string, unknown>).description : undefined;
    if (typeof raw !== 'string')
        return name;
    const one = raw.replace(/\s+/g, ' ').trim();
    if (!one)
        return name;
    const chars = [...one];
    const desc = chars.length > DOING_MAX ? `${chars.slice(0, DOING_MAX - 1).join('')}…` : one;
    return `${name} · ${desc}`;
}
export interface Doing {
    label: string;
    atMs: number;
}
export class MasterNowTracker {
    private readonly map = new Map<string, Doing>();
    record(session: string, tool: unknown, args: unknown, atMs: number): void { this.map.set(session, { label: doingLabel(tool, args), atMs }); }
    get(session: string): Doing | undefined { return this.map.get(session); }
    clear(): void { this.map.clear(); }
}
