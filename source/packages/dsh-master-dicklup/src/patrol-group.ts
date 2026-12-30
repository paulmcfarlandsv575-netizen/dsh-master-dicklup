import { createHash } from 'node:crypto';
import type { Finding } from './patrol.ts';
export interface FindingGroup {
    fingerprint: string;
    family: string;
    task: string;
    text: string;
    keys: string[];
    count: number;
    members: Finding[];
}
const TASK_RE = /\b(?:T|L|Q)\d{3,}(?:-\d+)?\b/i;
function briefTask(task: string): string {
    return task.toUpperCase();
}
function taskOf(f: Finding, family: string): string {
    const parts = f.key.split(':');
    let raw = '';
    if (family === 'stalled')
        raw = parts[2] ?? '';
    else if (family === 'await-review')
        raw = parts[1] ?? '';
    if (!raw)
        raw = (f.text.match(TASK_RE) ?? [''])[0];
    return briefTask(raw);
}
export function normalizeFindingText(family: string, text: string): string {
    let s = String(text ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
    if (family === 'ask')
        return s;
    s = s.replace(/\bexec-[A-Za-z0-9_.-]+/gi, '<session>');
    s = s.replace(/\b\d{4}-\d{2}-\d{2}[T ]?\d{0,2}:?\d{0,2}:?\d{0,2}(?:\.\d+)?z?\b/gi, '<time>');
    s = s.replace(/\b\d{10,}\b/g, '<time>');
    s = s.replace(/\b(?:T|L|Q)\d{3,}(?:-\d+)?\b/gi, '<task>');
    s = s.replace(/#\d+/g, '#<n>');
    s = s.replace(/([a-z][a-z0-9_-]*):([a-z0-9_.-]+)/g, '$1:<id>');
    s = s.replace(/\b[a-z]+[_-][a-z0-9_.-]+\b/g, '<token>');
    s = s.replace(/\b[a-z0-9]*\d[a-z0-9_-]*\b/g, '<id>');
    s = s.replace(/\d+(?:\.\d+)?/g, '<n>');
    s = s.replace(/\b[a-f0-9]{8,}\b/g, '<hash>');
    return s;
}
export function groupFindings(findings: Finding[]): FindingGroup[] {
    const groups = new Map<string, FindingGroup>();
    for (const f of findings) {
        const family = String(f.key ?? '').split(':')[0] || 'unknown';
        const task = taskOf(f, family);
        const norm = normalizeFindingText(family, f.text);
        const fingerprint = `${task}|${family}|${norm}`;
        let g = groups.get(fingerprint);
        if (!g) {
            g = { fingerprint, family, task, text: f.text, keys: [], count: 0, members: [] };
            groups.set(fingerprint, g);
        }
        g.keys.push(f.key);
        g.members.push(f);
        g.count++;
    }
    for (const g of groups.values()) {
        if (g.count > 1)
            g.text = `${g.members[0]!.text}（共 ${g.count} 条${g.task ? `：${g.task} 等` : ''}）`;
    }
    return [...groups.values()];
}
export function findingFingerprintKey(fingerprint: string): string {
    return `fp:${createHash('sha1').update(fingerprint).digest('hex')}`;
}
