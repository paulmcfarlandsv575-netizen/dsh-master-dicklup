export const NEEDS_YOU = new Set(['等用户', '等你定']);
export const MASTER_STATES = new Set(['待验收', '受阻', '失败']);
export interface BoardTask {
    id: string;
    state: string;
    closed: boolean;
    openAsks: number;
}
export const needsYou = (t: BoardTask): boolean => (t.openAsks ?? 0) > 0 || (!t.closed && NEEDS_YOU.has(t.state));
export const isAwaitingReview = (t: BoardTask): boolean => !t.closed && !((t.openAsks ?? 0) > 0) && t.state === '待验收';
export const isMasterHandling = (t: BoardTask): boolean => !t.closed && !((t.openAsks ?? 0) > 0) && (t.state === '受阻' || t.state === '失败');
export const awaitsMaster = (t: BoardTask): boolean => isAwaitingReview(t) || isMasterHandling(t);
export const stateTone = (st: string): 'ok' | 'mute' | 'bad' | 'wait' | 'run' => st === '完成' ? 'ok' : st === '取消' ? 'mute' : NEEDS_YOU.has(st) ? 'wait' : MASTER_STATES.has(st) ? 'mute' : 'run';
export function orphanAsks<A extends {
    task: string;
}>(asks: A[], tasks: Array<{
    id: string;
}>): A[] {
    const ids = new Set(tasks.map(t => t.id));
    return asks.filter(a => !ids.has(a.task));
}
export type PendingJumpTarget<T extends BoardTask, A extends {
    task: string;
}> = {
    group: 'orphan-asks';
    ask: A;
} | {
    group: 'need';
    task: T;
};
export function pendingJumpTarget<T extends BoardTask, A extends {
    task: string;
}>(tasks: T[], asks: A[]): PendingJumpTarget<T, A> | null {
    const orphan = orphanAsks(asks, tasks)[0];
    if (orphan)
        return { group: 'orphan-asks', ask: orphan };
    const task = tasks.find(needsYou);
    return task ? { group: 'need', task } : null;
}
export interface PulseAsksCounts {
    needTasks?: number;
    askOpen?: number;
    awaitReview?: number;
    masterHandling?: number;
}
const pulseCount = (n: number | null | undefined): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
export function pulseAsksOpen(c: PulseAsksCounts): boolean { return pulseCount(c.needTasks) + pulseCount(c.askOpen) > 0; }
export function pulseAsksLabel(c: PulseAsksCounts): string {
    const nt = pulseCount(c.needTasks);
    const ao = pulseCount(c.askOpen);
    if (nt > 0)
        return `待你处理 ${nt} · 去回答 →`;
    if (ao > 0)
        return `等你定 ${ao} 问 · 去回答 →`;
    return '全部已处理';
}
export function pulseIdleLabel(c?: PulseAsksCounts | null): string {
    const r = pulseCount(c?.awaitReview);
    const m = pulseCount(c?.masterHandling);
    const parts: string[] = [];
    if (r > 0)
        parts.push(`待总管验收 ${r}`);
    if (m > 0)
        parts.push(`待总管处理 ${m}`);
    return parts.length ? parts.join(' · ') : '全部已处理';
}
export const stateLabel = (t: BoardTask): string => t.openAsks ? (t.closed ? `${t.state} · 等你定` : '等你定') : t.state;
export interface AssuranceLike {
    assuranceGrade?: unknown;
    assuranceLabel?: unknown;
    amber?: unknown;
}
export type AssuranceTone = 'ok' | 'amber' | 'neutral';
export interface AssuranceBadgeInfo {
    grade: string;
    label: string;
    tone: AssuranceTone;
}
const ASSURANCE_GREEN_TEXT: Record<string, string> = {
    verified_files: '证据完整',
    declared_no_files: '无文件类交付物（已声明）',
};
const ASSURANCE_AMBER_TEXT: Record<string, string> = {
    override_unregistered: '通过但证据不完整 · 需补录',
    text_only_override: '仅文本回执 · 未机器校验',
    invalid_manifest: '清单无效 · 请补录',
};
export function assuranceBadge(o: AssuranceLike | null | undefined): AssuranceBadgeInfo {
    const grade = typeof o?.assuranceGrade === 'string' && o.assuranceGrade.trim() ? o.assuranceGrade.trim() : 'legacy_unverified';
    const serverLabel = typeof o?.assuranceLabel === 'string' && o.assuranceLabel.trim() ? o.assuranceLabel.trim() : '';
    if (grade in ASSURANCE_GREEN_TEXT) {
        const green = o?.amber === false;
        return { grade, label: serverLabel || ASSURANCE_GREEN_TEXT[grade]!, tone: green ? 'ok' : 'amber' };
    }
    if (grade in ASSURANCE_AMBER_TEXT) {
        return { grade, label: serverLabel || ASSURANCE_AMBER_TEXT[grade]!, tone: 'amber' };
    }
    if (grade === 'legacy_unverified') {
        return { grade, label: serverLabel || '历史台账 · 验收凭据待核', tone: 'neutral' };
    }
    return { grade, label: serverLabel || '验收凭据待核 · 需补录', tone: 'neutral' };
}
export function boardGroups<T extends BoardTask>(tasks: T[], opts: {
    mine: boolean;
    archived: boolean;
}): Array<[
    string,
    T[]
]> {
    if (opts.archived)
        return [['已归档（结束超过 7 天）', tasks]];
    const need = tasks.filter(needsYou);
    if (opts.mine)
        return [['等你处理', need]];
    return [['等你处理', need], ['进行中', tasks.filter(t => !t.closed && !needsYou(t))], ['已结束（近 7 天）', tasks.filter(t => t.closed && !needsYou(t))]];
}
export const RECENT_DAYS = 5;
export interface ListTask extends BoardTask {
    focus?: boolean;
    updated: string;
}
export interface ListGroup<T> {
    key: string;
    name: string;
    list: T[];
    collapsedByDefault: boolean;
}
const dayNo = (ymd: string): number => { const [y, m, d] = ymd.split('-').map(Number); return Math.round(Date.UTC(y!, m! - 1, d!) / 86400000); };
export function listGroups<T extends ListTask>(tasks: T[], opts: {
    mine: boolean;
    archived: boolean;
    today: string;
}): Array<ListGroup<T>> {
    const g = (key: string, name: string, list: T[], collapsedByDefault = false): ListGroup<T> => ({ key, name, list, collapsedByDefault });
    if (opts.archived)
        return [g('archived', '已归档（结束超过 7 天）', tasks)];
    if (opts.mine)
        return [g('need', '等你处理', tasks.filter(needsYou))];
    const focus = tasks.filter(t => t.focus);
    const rest = tasks.filter(t => !t.focus);
    const need = rest.filter(needsYou);
    const others = rest.filter(t => !needsYou(t));
    const today = dayNo(opts.today);
    const days = new Map<string, T[]>();
    const older: T[] = [];
    for (const t of others) {
        const ymd = t.updated.slice(0, 10);
        const ago = today - dayNo(ymd);
        if (ago >= 0 && ago < RECENT_DAYS) {
            const l = days.get(ymd) ?? [];
            l.push(t);
            days.set(ymd, l);
        }
        else
            older.push(t);
    }
    const label = (ymd: string) => { const ago = today - dayNo(ymd); return `${ymd.slice(5)}${ago === 0 ? ' 今天' : ago === 1 ? ' 昨天' : ''}`; };
    return [
        g('focus', '★ Focus', focus), g('need', '等你处理', need),
        ...[...days.keys()].sort().reverse().map(d => g(`day:${d}`, label(d), days.get(d)!)),
        g('older', '更早', older, true),
    ].filter(x => x.list.length);
}
export interface SearchTask extends BoardTask {
    title: string;
    owner: string;
    alias?: string | null;
    lastLine?: string | null;
}
export const normSearch = (s: string): string => s.normalize('NFKC').toLowerCase();
export function matchTasks<T extends SearchTask>(tasks: T[], q: string, f: {
    state?: string;
    owner?: string;
}): T[] {
    const words = normSearch(q).split(/\s+/).filter(Boolean);
    return tasks.filter(t => {
        if (f.state && t.state !== f.state)
            return false;
        if (f.owner && t.owner !== f.owner)
            return false;
        if (!words.length)
            return true;
        const hay = normSearch([t.id, t.title, t.alias ?? '', t.owner, t.lastLine ?? ''].join('\n'));
        return words.every(w => hay.includes(w));
    });
}
export function filterOptions(tasks: SearchTask[]): {
    states: string[];
    owners: string[];
} {
    return { states: [...new Set(tasks.map(t => t.state))].sort(), owners: [...new Set(tasks.map(t => t.owner))].sort() };
}
export interface HandoverViewLike {
    state?: string;
    offerId?: string | null;
    successor?: string | null;
    acked?: boolean;
    ackedAt?: string | null;
    expiresAt?: string | null;
    packagePath?: string | null;
    degraded?: boolean;
    pendingOutbox?: unknown[];
    outboxErrors?: unknown[];
    message?: string | null;
    fromSession?: string | null;
    fromEpoch?: number | null;
    newEpoch?: number | null;
    fromEpochPassed?: boolean;
}
export interface HandoverViewer {
    sid?: string;
    master?: string;
    role?: string | null;
}
export type HandoverViewerKind = 'old' | 'new' | 'candidate' | 'other';
export type HandoverCardKind = 'none' | 'hidden' | 'preparing' | 'action' | 'draining' | 'candidate' | 'readonly' | 'done' | 'record';
export interface HandoverCardModel {
    visible: boolean;
    kind: HandoverCardKind;
    viewerKind: HandoverViewerKind;
    state: string;
    title: string;
    meta: string;
    guidance: string;
    canAct: boolean;
    canConfirm: boolean;
    canCancel: boolean;
    canRefresh: boolean;
    canReplay: boolean;
    canDismiss: boolean;
    detailsLabel: string;
    packagePath: string;
    message: string;
    degraded: boolean;
    expiresAt: string;
    dismissKey: string;
}
export interface HandoverKVStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}
export const HANDOVER_DISMISS_PREFIX = 'dsh-master-dicklup:handover-dismissed:';
export const handoverDismissKey = (offerId?: string | null): string => `${HANDOVER_DISMISS_PREFIX}${offerId ?? 'none'}`;
export function isHandoverDismissed(hv: HandoverViewLike | null | undefined, storage?: HandoverKVStorage | null): boolean {
    if (!hv || hv.state !== 'committed' || !storage)
        return false;
    try {
        return storage.getItem(handoverDismissKey(hv.offerId)) === '1';
    }
    catch {
        return false;
    }
}
export function dismissHandover(hv: HandoverViewLike | null | undefined, storage?: HandoverKVStorage | null): boolean {
    if (!hv || hv.state !== 'committed' || !storage)
        return false;
    try {
        storage.setItem(handoverDismissKey(hv.offerId), '1');
        return true;
    }
    catch {
        return false;
    }
}
export function handoverCardModel(hv: HandoverViewLike | null | undefined, viewer: HandoverViewer, dismissed = false): HandoverCardModel {
    const state = hv?.state ?? 'none';
    const base: HandoverCardModel = {
        visible: false, kind: 'none', viewerKind: 'other', state, title: '', meta: '', guidance: '',
        canAct: false, canConfirm: false, canCancel: false, canRefresh: false, canReplay: false, canDismiss: false,
        detailsLabel: '', packagePath: hv?.packagePath ?? '', message: hv?.message ?? '',
        degraded: !!hv?.degraded || ((hv?.pendingOutbox?.length ?? 0) + (hv?.outboxErrors?.length ?? 0) > 0),
        expiresAt: hv?.expiresAt ?? '', dismissKey: handoverDismissKey(hv?.offerId),
    };
    if (!hv || !hv.offerId || state === 'none')
        return base;
    const sid = viewer.sid;
    const isOld = !!sid && sid === hv.fromSession;
    const isActiveMaster = !!sid && sid === viewer.master;
    const isNewMaster = !!sid && sid === hv.successor && isActiveMaster;
    const isCandidate = !!sid && sid === hv.successor && !isActiveMaster;
    const viewerKind: HandoverViewerKind = isOld ? 'old' : isNewMaster ? 'new' : isCandidate ? 'candidate' : 'other';
    const out = { ...base, viewerKind };
    if (!sid)
        return out;
    if (state === 'committed') {
        const epoch = hv.newEpoch ?? '?';
        const record = { detailsLabel: '查看交接记录（只读）' };
        if (isOld)
            return { ...out, visible: true, kind: 'record', ...record, title: `已交接给第 ${epoch} 任总管`, meta: `第 ${hv.fromEpoch ?? '?'} 任 → 第 ${epoch} 任`, guidance: '本会话已退任只读，历史与看板仍可查看；交接包路径收在下方只读交接记录里。', canReplay: isActiveMaster && out.degraded };
        if (isNewMaster) {
            if (dismissed && !out.degraded)
                return { ...out, visible: false, kind: 'hidden', ...record };
            const recover = out.degraded ? '交接后对账仍有未完成/失败项，可点下方「重放未完成对账」。' : '';
            return { ...out, visible: true, kind: 'done', ...record, title: `已交接给第 ${epoch} 任总管`, meta: `现任总管 ${hv.successor}（第 ${epoch} 任）`, guidance: `你已是现任总管：数据原位沿用，先看实时看板；交接记录可展开查看。${recover}`, canDismiss: !out.degraded, canReplay: isActiveMaster && out.degraded };
        }
        return { ...out, kind: 'hidden' };
    }
    if (state === 'cancelled' || state === 'expired') {
        if (!isOld)
            return { ...out, kind: 'hidden' };
        const status = state === 'cancelled' ? '已取消（未换帅）' : '已过期（未换帅）';
        return { ...out, visible: true, kind: 'readonly', title: status, meta: '', guidance: isActiveMaster ? '本次交接未执行，你继续担任总管。' : '此卡只读。', detailsLabel: '查看交接记录' };
    }
    if (state === 'prepared') {
        const oldCanAct = isOld && isActiveMaster && !hv.fromEpochPassed;
        if (isCandidate) {
            return { ...out, visible: true, kind: 'candidate', title: '待确认', meta: `你是本次交接候选（只读）${hv.ackedAt ? ' · 已核包 ack' : ''}`,
                guidance: `你是本次交接候选（只读）。请到自己的会话里读交接包并调用 dlp_handover_ack${hv.ackedAt ? '（已 ack，等用户在看板确认）' : ''}。`, detailsLabel: '查看交接包路径（只读）' };
        }
        if (!isOld)
            return { ...out, kind: 'hidden' };
        if (!oldCanAct) {
            return { ...out, visible: true, kind: 'readonly', title: '待确认（只读）', meta: hv.successor ? `候选 ${hv.successor}${hv.ackedAt ? '（已核包 ack）' : '（尚未 ack）'}` : '尚无候选会话', guidance: '你已不是活动总管：此卡只读，不能确认或取消。', detailsLabel: '查看交接包路径（只读）' };
        }
        if (!hv.successor) {
            return { ...out, visible: true, kind: 'preparing', title: '交接准备中', meta: '等待同工作区新开总管预设（只读候选）会话', guidance: '下一步：在同一工作区新建会话，预设仍选「迪乐普总管」；它会成为只读候选，不会成为第二个总管。也可以直接点下面看板「新会话」按钮。', canAct: true, canCancel: true, detailsLabel: '查看交接包路径（只读）' };
        }
        if (!hv.ackedAt) {
            return { ...out, visible: true, kind: 'preparing', title: '等待候选核包 ack', meta: `已绑定只读候选会话 ${hv.successor} · 尚未 ack`, guidance: `下一步：让候选会话 ${hv.successor} 先读交接包并调用 dlp_handover_ack；ack 后才可确认。`, canAct: true, canCancel: true, detailsLabel: '查看交接包路径（只读）' };
        }
        return { ...out, visible: true, kind: 'action', title: '待确认', meta: `候选 ${hv.successor} · 已核包 ack`, guidance: '候选已核包确认。你确认后会先冻结写入并排空在途投递/工具，成功后原子交接到候选会话。', canAct: true, canConfirm: true, canCancel: true, detailsLabel: '查看交接包路径（只读）' };
    }
    if (state === 'draining') {
        const oldDraining = isOld && isActiveMaster && !hv.fromEpochPassed;
        if (oldDraining) {
            return { ...out, visible: true, kind: 'draining', title: '排空中：冻结旧总管写入、等投递和在途工具结束，尚未换帅', meta: hv.successor ? `候选 ${hv.successor}${hv.ackedAt ? ' · 已核包 ack' : ''}` : '', guidance: '排空完成前仍由你担任总管；请等投递与在途工具结束，成功后原子切换。', canAct: true, canCancel: true, canRefresh: true, detailsLabel: '查看交接包路径（只读）' };
        }
        if (isCandidate) {
            return { ...out, visible: true, kind: 'candidate', title: '排空中', meta: '你是本次交接候选（只读）', guidance: '交接排空中：等旧总管的投递与在途工具排空后自动切换；此时无需操作，也还不能确认。', detailsLabel: '查看交接包路径（只读）' };
        }
        return { ...out, kind: 'hidden' };
    }
    return { ...out, kind: 'hidden' };
}
export function sessionRoleText(role?: string | null): string {
    return ({ master: '总管', successor: '总管候选（只读）', retired: '退任总管（只读）', exec: '成员' } as Record<string, string>)[role ?? ''] ?? role ?? '';
}
export const isCandidateResidueTitle = (t?: string | null): boolean => !!t && /交接候选|候选.*只读/.test(t);
export function displaySessionTitle(s: {
    id?: string;
    role?: string | null;
    title?: string | null;
}, hv?: HandoverViewLike | null): string {
    const t = s.title ?? '';
    if (s.role === 'master' && (isCandidateResidueTitle(t) || !t)) {
        if (hv && hv.state === 'committed' && hv.successor === s.id && hv.newEpoch)
            return `总管（第 ${hv.newEpoch} 任）`;
        return '总管（现任）';
    }
    return t;
}
export function viewerRoleNote(sessions: Array<{
    id?: string;
    role?: string | null;
}> | undefined, viewer: HandoverViewer, hv?: HandoverViewLike | null): string {
    const sid = viewer.sid;
    if (!sid)
        return '';
    const live = (sessions ?? []).find(s => s.id === sid);
    const role = live?.role ?? viewer.role;
    if (role === 'retired')
        return ' · 你的会话已退任只读';
    if (role === 'successor')
        return ' · 你的会话是交接候选（只读）';
    if (role === 'master' && viewer.master === sid && hv && hv.state === 'committed' && hv.successor === sid) {
        return ` · 你已是现任总管（第 ${hv.newEpoch ?? '?'} 任）`;
    }
    return '';
}
