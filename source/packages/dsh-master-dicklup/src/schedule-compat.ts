export type SchedFlavor = '0.2.1' | '0.2.2';
export interface SchedEntry {
    id: string;
    title: string;
    sessionId: string | undefined;
    active: boolean;
    scheduledAt: string | undefined;
}
export const PATROL_SCHEDULE_TITLE_PREFIX = 'dsh-master-dicklup 定时巡检保底';
export function stalePatrolScheduleIds(entries: SchedEntry[], currentMaster: string, sessionOf: (id: string) => {
    role: string;
    status: string;
} | undefined): string[] {
    const del: string[] = [];
    let keptCurrent = false;
    for (const c of entries) {
        if (!c.sessionId || !c.title.startsWith(PATROL_SCHEDULE_TITLE_PREFIX))
            continue;
        if (c.sessionId === currentMaster) {
            if (!c.active)
                continue;
            if (!keptCurrent) {
                keptCurrent = true;
                continue;
            }
            del.push(c.id);
            continue;
        }
        const row = sessionOf(c.sessionId);
        if (!row)
            continue;
        if (row.role === 'retired' || row.role === 'successor' || row.status !== 'active')
            del.push(c.id);
        else if (row.role === 'master')
            del.push(c.id);
    }
    return del;
}
export function schedFlavor(sched: any): SchedFlavor { return typeof sched?.edit === 'function' ? '0.2.2' : '0.2.1'; }
export function normEntry(c: any): SchedEntry {
    const sessionId = typeof c?.sessionId === 'string' ? c.sessionId : c?.target?.kind === 'session' && typeof c.target.sessionId === 'string' ? c.target.sessionId : undefined;
    return { id: String(c?.id ?? ''), title: String(c?.title ?? ''), sessionId, active: c?.status === 'active', scheduledAt: typeof c?.scheduledAt === 'string' ? c.scheduledAt : undefined };
}
export async function schedEntries(sched: any): Promise<SchedEntry[]> { return ((await sched.catalog()) ?? []).map(normEntry); }
export async function schedCreateEvery(sched: any, sessionId: string, x: {
    title: string;
    everySeconds: number;
    prompt: string;
}): Promise<string | undefined> {
    const rec = schedFlavor(sched) === '0.2.2'
        ? await sched.create({ title: x.title, prompt: x.prompt, timing: { kind: 'every', every_seconds: x.everySeconds }, target: { kind: 'session', sessionId } }, sessionId)
        : await sched.create(sessionId, { title: x.title, every_seconds: x.everySeconds, prompt: x.prompt });
    return rec?.id === undefined ? undefined : String(rec.id);
}
export async function schedDelete(sched: any, e: SchedEntry): Promise<boolean> {
    const r = schedFlavor(sched) === '0.2.2' ? await sched.edit({ id: e.id, action: 'delete' }, e.sessionId) : await sched.delete({ sessionId: e.sessionId, id: e.id });
    return r?.deleted === true;
}
