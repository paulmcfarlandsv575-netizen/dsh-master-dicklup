export async function waitService<T>(get: () => T | undefined, opts: {
    timeoutMs?: number;
    intervalMs?: number;
    sleep?: (ms: number) => Promise<void>;
} = {}): Promise<T | undefined> {
    const timeout = opts.timeoutMs ?? 60000, step = opts.intervalMs ?? 1000;
    const sleep = opts.sleep ?? ((ms: number) => new Promise<void>(r => { const t = setTimeout(r, ms); (t as any).unref?.(); }));
    for (let waited = 0;; waited += step) {
        const s = get();
        if (s)
            return s;
        if (waited >= timeout)
            return undefined;
        await sleep(step);
    }
}
