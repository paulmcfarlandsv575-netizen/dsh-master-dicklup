import type { Store } from './store.ts';
export interface PauseInfo {
    at: string;
    by: string;
    reason?: string;
}
const KEY = 'paused';
export function pausedInfo(store: Pick<Store, 'getMeta'>): PauseInfo | undefined {
    const v = store.getMeta(KEY);
    if (!v)
        return undefined;
    try {
        const o = JSON.parse(v);
        return o && typeof o.at === 'string' ? o as PauseInfo : undefined;
    }
    catch {
        return undefined;
    }
}
export function setPaused(store: Pick<Store, 'setMeta'>, info: PauseInfo | undefined): void {
    store.setMeta(KEY, info ? JSON.stringify(info) : '');
}
