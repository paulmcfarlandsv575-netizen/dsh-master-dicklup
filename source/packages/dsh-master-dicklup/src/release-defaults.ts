import fs from 'node:fs';
import path from 'node:path';
export type LegacyMode = 'active' | 'archived' | 'off';
export function resolveLegacyMode(o: {
    config?: LegacyMode;
    marker: boolean;
    legacySessions: number;
}): LegacyMode {
    if (o.marker || o.config === 'archived')
        return 'archived';
    if (o.config === 'active' || o.config === 'off')
        return o.config;
    return o.legacySessions > 0 ? 'active' : 'off';
}
export const DEFAULT_PROJECT_MASTER_PRESET = 'workspace-write';
export function masterPresetOf(config: {
    projectMasterPreset?: string;
}): string {
    return config.projectMasterPreset ?? DEFAULT_PROJECT_MASTER_PRESET;
}
export function stillSelected(profileDir: string | undefined, pkgName: string, rowId: string): boolean | undefined {
    if (!profileDir)
        return undefined;
    let bundles: unknown;
    try {
        bundles = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'))?.dsh?.profile?.bundles;
    }
    catch {
        return undefined;
    }
    if (!Array.isArray(bundles))
        return undefined;
    if (!bundles.includes(pkgName))
        return false;
    let patch = '';
    try {
        patch = fs.readFileSync(path.join(profileDir, 'cordis.patch.yml'), 'utf8');
    }
    catch {
        return true;
    }
    return !rowDisabled(patch, rowId);
}
function rowDisabled(patch: string, rowId: string): boolean {
    const items: string[][] = [];
    for (const line of patch.split(/\r?\n/)) {
        if (/^-\s/.test(line))
            items.push([line]);
        else if (items.length && (/^\s/.test(line) || line === ''))
            items[items.length - 1]!.push(line);
        else if (line.trim() && !line.startsWith('#'))
            items.push([]);
    }
    const idRe = /^\s*-?\s*id:\s*['"]?([^'"\s#]+)['"]?\s*(#.*)?$/;
    let hit = false;
    for (const it of items) {
        const first = it[0] ?? '';
        const id = first.match(idRe)?.[1] ?? it.slice(1).find(l => /^ {2}id:/.test(l))?.match(idRe)?.[1];
        if (id !== rowId)
            continue;
        for (const l of it) {
            const m = l.match(/^(?:- | {2})disabled:\s*(true|false)\s*(#.*)?$/);
            if (m)
                hit = m[1] === 'true';
        }
    }
    return hit;
}
