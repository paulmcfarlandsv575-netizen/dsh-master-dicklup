export function toolOutput(v: unknown): Record<string, unknown> {
    const o = v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : { result: v ?? null };
    return JSON.parse(JSON.stringify(o)) as Record<string, unknown>;
}
