export const TERMINAL_STATES: ReadonlySet<string> = new Set(['完成', '取消']);
export function isTerminalTaskState(state: string): boolean {
    return TERMINAL_STATES.has(state);
}
export interface WorkSnapshot {
    activeTasks: Array<{
        id: string;
        state: string;
        owner: string;
        gate: string | null;
    }>;
    liveTurns: string[];
    liveHeavy: number;
    paused: boolean;
}
export interface WorkVerdict {
    work: boolean;
    reasons: string[];
}
export function hasEffectiveWork(w: WorkSnapshot): WorkVerdict {
    const reasons: string[] = [];
    if (w.paused)
        reasons.push('user-paused');
    if (w.activeTasks.length > 0)
        reasons.push('active-task');
    if (w.liveTurns.length > 0)
        reasons.push('member-running');
    if (w.liveHeavy > 0)
        reasons.push('heavy-running');
    return { work: !w.paused && (w.activeTasks.length > 0 || w.liveTurns.length > 0 || w.liveHeavy > 0), reasons };
}
export type WakeClass = 'action' | 'digest';
export interface FindingClass {
    cls: WakeClass;
    why: string;
}
export function findingKind(key: string): string {
    const i = key.indexOf(':');
    return (i < 0 ? key : key.slice(0, i)).trim();
}
const ACTION_KINDS: ReadonlySet<string> = new Set([
    'heavy-stuck',
    'delivery-error',
    'stalled',
    'await-review',
    'direct-closed',
    'direct-changed',
    'direct-keyword',
    'direct-noreply',
]);
const DIGEST_WHYS: Record<string, string> = {
    waiting: '在等用户点审批 / 回答问题，总管替不了；看板可见',
    'long-run': '只是跑了很久，不是异常',
    link: '关联候选只是建议，看过要确认再 dlp_link',
    'late-report': '事后知会，不紧急',
    mem: '记忆层不一致，可顺手看',
    drift: '带外改动知会',
    'drift-absorbed': '带外改动已另存知会',
    ask: '问题本身在等你定里，不靠巡检叫醒',
};
export function classifyFinding(f: {
    key: string;
    text?: string;
}, _ctx?: {
    heavyMinFreeUnmet?: boolean;
}): FindingClass {
    const kind = findingKind(f.key);
    if (ACTION_KINDS.has(kind)) {
        switch (kind) {
            case 'heavy-stuck': return { cls: 'action', why: '重活卡门槛，只有总管能处置' };
            case 'delivery-error': return { cls: 'action', why: '消息投递已放弃重试，需要总管知道' };
            case 'stalled': return { cls: 'action', why: '成员一轮已结束却没回报，需要总管跟进' };
            case 'await-review': return { cls: 'action', why: '到了闸门等总管验收' };
            default: return { cls: 'action', why: '用户直接找了执行成员且可能牵涉对外动作 / 结论变化 / 叫停' };
        }
    }
    return { cls: 'digest', why: DIGEST_WHYS[kind] ?? `未知发现类型（${kind}），保守静默` };
}
export function isActionFinding(f: {
    key: string;
    text?: string;
}): boolean {
    return classifyFinding(f).cls === 'action';
}
