export type ToolReceiptTool = 'dlp_review' | 'dlp_close' | 'dlp_report' | 'dlp_reassign';
export type NotifyState = 'queued' | 'duplicate' | 'none';
export type DeliveryState = 'pending' | 'delivered' | 'error';
export type ReceiptLive = 'running' | 'idle' | 'cold';
export interface NotificationFact {
    state: NotifyState;
    key?: string | null;
    to?: string | null;
    deliveryState?: DeliveryState | null;
    note?: string;
}
export interface ToolReceiptTask {
    id: string;
    stateBefore: string | null;
    stateAfter: string | null;
    changed: boolean;
    gate?: string | null;
    verdict?: string;
    final?: boolean;
    attempt?: string | null;
    ownerBefore?: string;
    ownerAfter?: string;
}
export interface ToolReceiptMember {
    id: string;
    sessionStatusBefore: 'active' | 'closed' | null;
    sessionStatusAfter: 'active' | 'closed';
    liveBefore: ReceiptLive | null;
    liveAfter: ReceiptLive | null;
    liveSampledAt: string;
    stillRunningWhenClosed: boolean;
    stopped: false;
}
export interface ToolReceiptNotification {
    state: NotifyState;
    key: string | null;
    to: string | null;
    deliveryState: DeliveryState | null;
    note?: string;
}
export interface ToolReceipt {
    schema: 1;
    tool: ToolReceiptTool;
    ok: boolean;
    changed: boolean;
    conclusion: {
        code: string;
        text: string;
        next: string;
    };
    task?: ToolReceiptTask;
    member?: ToolReceiptMember;
    notification?: ToolReceiptNotification;
    tasks?: {
        orphaned: Array<{
            id: string;
            state: string;
            gate: string | null;
            title: string;
        }>;
        changed: 0;
    };
    warnings?: string[];
    evidence?: Record<string, unknown>;
}
function stripUndefined<T>(v: T): T {
    if (Array.isArray(v))
        return v.map(x => stripUndefined(x)) as unknown as T;
    if (v && typeof v === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
            if (val !== undefined)
                out[k] = stripUndefined(val);
        }
        return out as T;
    }
    return v;
}
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, Math.max(0, n - 1))}…` : s);
export function notificationOf(f: NotificationFact | undefined): ToolReceiptNotification {
    const n = f ?? { state: 'none' };
    return stripUndefined({
        state: n.state, key: n.key ?? null, to: n.to ?? null, deliveryState: n.deliveryState ?? null,
        ...(n.note !== undefined ? { note: n.note } : {}),
    });
}
function deliveryPhrase(n: ToolReceiptNotification): string {
    if (n.state === 'duplicate')
        return '未新建通知（duplicate）';
    if (n.state === 'none')
        return '未产生通知';
    if (n.deliveryState === 'pending')
        return '已入队，尚未送达';
    if (n.deliveryState === 'delivered')
        return '已入队，投递态 delivered';
    if (n.deliveryState === 'error')
        return '已入队，但投递出错（error）';
    return '已入队（投递态未知）';
}
export interface ReviewReceiptInput {
    task: {
        id: string;
        stateBefore: string | null;
        stateAfter: string | null;
        gate?: string | null;
        verdict: '通过' | '打回';
        final?: boolean;
        attempt?: string | null;
    };
    notification?: NotificationFact;
    warnings?: string[];
}
export function buildReviewReceipt(input: ReviewReceiptInput): ToolReceipt {
    const { task } = input;
    const notification = notificationOf(input.notification);
    const verdict = task.verdict;
    const final = task.final === true && verdict !== '打回';
    const target = verdict === '打回' ? '打回' : final ? '完成' : '进行中';
    const queued = notification.state === 'queued';
    const dup = notification.state === 'duplicate';
    const after = task.stateAfter;
    const warnings = [...(input.warnings ?? [])];
    let code: string;
    let text: string;
    let next: string;
    if (dup) {
        code = 'review_duplicate';
        text = `验收结果未新建通知：库里该验收键已存在（重复提交）；任务当前状态 ${after ?? '未知'}，本次未改动。`;
        next = '没有新事件；若要重新验收请修改 notes，或先核对任务当前状态。';
        if (after !== target)
            warnings.push(`重复验收未改动任务：库里当前状态是「${after ?? '未知'}」，与原本要达成的「${target}」不同。`);
    }
    else if (verdict === '打回') {
        code = 'review_rejected';
        text = `已打回并重开当前闸门；任务状态 ${after ?? '未知'}；打回通知${deliveryPhrase(notification)}。`;
        next = '等成员按意见修改后重新回报就绪。';
        if (queued && after !== target)
            warnings.push(`落库任务状态「${after ?? '未知'}」与验收推导目标「${target}」不一致，请核对。`);
    }
    else if (final) {
        code = 'review_passed';
        text = `验收通过（final）；任务状态 ${after ?? '未知'}；验收通知${deliveryPhrase(notification)}。`;
        next = after === '完成' ? '给用户交代结果；任务已终态。' : '给用户交代结果；若任务未终态请核对落库状态。';
        if (queued && after !== target)
            warnings.push(`落库任务状态「${after ?? '未知'}」与验收推导目标「${target}」不一致，请核对。`);
    }
    else {
        code = 'review_gate_passed';
        text = `验收通过（本闸门）；任务状态 ${after ?? '未知'}；验收通知${deliveryPhrase(notification)}。`;
        next = '等成员继续下一闸门。';
        if (queued && after !== target)
            warnings.push(`落库任务状态「${after ?? '未知'}」与验收推导目标「${target}」不一致，请核对。`);
    }
    if (notification.state === 'none')
        warnings.push('验收操作没有产生通知（notification.state=none），请核对 enqueue 结果。');
    const out: ToolReceipt = {
        schema: 1, tool: 'dlp_review', ok: queued || dup, changed: queued,
        conclusion: { code, text, next },
        task: stripUndefined({
            id: task.id, stateBefore: task.stateBefore, stateAfter: after, changed: task.stateBefore !== after,
            gate: task.gate ?? null, verdict, final, ...(task.attempt !== undefined ? { attempt: task.attempt } : {}),
        }),
        notification,
        ...(warnings.length ? { warnings } : {}),
    };
    return stripUndefined(out);
}
export interface CloseReceiptInput {
    member: {
        id: string;
        wasClosed: boolean;
        sessionStatusBefore: 'active' | 'closed' | null;
        liveBefore: ReceiptLive | null;
        liveAfter: ReceiptLive | null;
        liveSampledAt: string;
    };
    orphanedTasks?: Array<{
        id: string;
        state: string;
        gate?: string | null;
        title?: string | null;
    }>;
    warnings?: string[];
}
export function buildCloseReceipt(input: CloseReceiptInput): ToolReceipt {
    const m = input.member;
    const orphans = (input.orphanedTasks ?? []).map(t => ({ id: t.id, state: t.state, gate: t.gate ?? null, title: clip(t.title ?? '', 60) }));
    const stillRunning = m.liveAfter === 'running';
    const warnings = [...(input.warnings ?? [])];
    if (stillRunning)
        warnings.push('成员关闭时宿主仍在 running；关闭花名册不会中止宿主当前轮，它之后的回报会被拒。');
    const already = m.wasClosed;
    const text = already
        ? `成员 ${m.id} 早已关闭，本次未改动（未了结任务 ${orphans.length} 个仍为孤儿）。`
        : `已关闭 ${m.id} 的花名册项（仅花名册，不等同停进程）；未了结任务 ${orphans.length} 个归为孤儿${stillRunning ? '；采样时宿主仍 running，未中止' : ''}。`;
    const next = orphans.length
        ? '给它的未了结任务用 dlp_reassign 转交给 active 成员，或按用户指示保持孤儿存档。'
        : '无需处理在途任务。';
    return stripUndefined({
        schema: 1, tool: 'dlp_close', ok: true, changed: !already,
        conclusion: { code: already ? 'already_closed' : 'closed', text, next },
        member: {
            id: m.id, sessionStatusBefore: m.sessionStatusBefore, sessionStatusAfter: 'closed', liveBefore: m.liveBefore, liveAfter: m.liveAfter,
            liveSampledAt: m.liveSampledAt, stillRunningWhenClosed: stillRunning, stopped: false as const,
        },
        tasks: { orphaned: orphans, changed: 0 as const },
        notification: notificationOf({ state: 'none' }),
        ...(warnings.length ? { warnings } : {}),
    });
}
export interface ReportReceiptInput {
    task: {
        id: string;
        stateBefore: string | null;
        stateAfter: string | null;
        gate?: string | null;
    };
    state: string;
    notification: NotificationFact;
    downgraded?: boolean;
    late?: boolean;
    evidence?: Record<string, unknown>;
    warnings?: string[];
}
export function buildReportReceipt(input: ReportReceiptInput): ToolReceipt {
    const { task } = input;
    const n = notificationOf(input.notification);
    const queued = n.state === 'queued';
    const dup = n.state === 'duplicate';
    const after = task.stateAfter;
    const before = task.stateBefore;
    const stateChanged = before !== after;
    const warnings = [...(input.warnings ?? [])];
    const late = input.late === true;
    const downgraded = input.downgraded === true;
    let code: string;
    let text: string;
    let next: string;
    if (dup) {
        code = 'report_duplicate';
        text = `重复回报：未新建通知、未改动任务（当前状态 ${after ?? '未知'}）。`;
        next = '不要重复提交；如需补充请更新内容后重报，或等总管验收。';
        warnings.push('相同回报已入队过，本次未新建通知、未改动任务。');
    }
    else if (late) {
        code = 'report_late';
        text = `已记迟到回报；任务已结案（${after ?? '未知'}），状态未改；回报通知${deliveryPhrase(n)}。`;
        next = '任务已终结，无需再改状态；如需继续请派新任务。';
        warnings.push(`迟到回报：任务已结案（${after ?? '未知'}），这条回报不改任务状态。`);
    }
    else if (downgraded) {
        code = 'report_downgraded';
        text = `已记回报，但机器校验未通过 → 任务仍 ${after ?? '未知'}（未到待验收）；回报通知${deliveryPhrase(n)}，回执状态见 receipt.statusLabel。`;
        next = '修正证据后用当前 attempt 重报。';
        warnings.push('回报附带的证据机器校验未通过，已降级：任务保持进行中，未到待验收。');
    }
    else {
        code = 'report_recorded';
        const move = stateChanged ? `${before ?? '未知'} → ${after ?? '未知'}` : `保持 ${after ?? '未知'}`;
        text = `已记回报（${input.state}）→ 任务 ${move}；回报通知${deliveryPhrase(n)}。`;
        next = input.state === '就绪' ? '等总管验收。' : '等总管处理。';
    }
    if (n.state === 'none')
        warnings.push('回报没有产生通知（notification.state=none），请核对 enqueue 结果。');
    const out: ToolReceipt = {
        schema: 1, tool: 'dlp_report', ok: queued || dup, changed: queued,
        conclusion: { code, text, next },
        task: stripUndefined({ id: task.id, stateBefore: before, stateAfter: after, changed: stateChanged, gate: task.gate ?? null }),
        notification: n,
        ...(input.evidence ? { evidence: input.evidence } : {}),
        ...(warnings.length ? { warnings } : {}),
    };
    return stripUndefined(out);
}
export interface ReassignReceiptInput {
    task: {
        id: string;
        ownerBefore: string;
        ownerAfter: string;
        stateBefore: string | null;
        stateAfter: string | null;
        gate?: string | null;
    };
    notification: NotificationFact;
    already?: boolean;
    warnings?: string[];
}
export function buildReassignReceipt(input: ReassignReceiptInput): ToolReceipt {
    const { task } = input;
    const n = notificationOf(input.notification);
    const already = input.already === true || task.ownerBefore === task.ownerAfter;
    const changed = !already;
    const warnings = [...(input.warnings ?? [])];
    if (already)
        warnings.push(`任务 ${task.id} 已由 ${task.ownerAfter} 负责，本次为幂等转交，未重复发通知。`);
    if (changed && n.state === 'none')
        warnings.push('转交已落库但没有产生给新负责人的通知（notification.state=none），请核对 enqueue 结果。');
    if (task.stateBefore !== task.stateAfter)
        warnings.push(`转交不应改变任务状态，但落库前后为「${task.stateBefore ?? '未知'}」→「${task.stateAfter ?? '未知'}」，请核对。`);
    const text = changed
        ? `已把任务 ${task.id} 转交给 ${task.ownerAfter}（负责人 ${task.ownerBefore} → ${task.ownerAfter}，任务状态保持 ${task.stateAfter ?? '未知'}）；给新负责人的转交通知${deliveryPhrase(n)}。`
        : `任务 ${task.id} 已由 ${task.ownerAfter} 负责，本次未改动。`;
    const next = changed ? '等新负责人按原任务书接手推进；不重开 attempt、不重放旧验收。' : '无需重复转交。';
    return stripUndefined({
        schema: 1, tool: 'dlp_reassign', ok: true, changed,
        conclusion: { code: already ? 'already_reassigned' : 'reassigned', text, next },
        task: stripUndefined({
            id: task.id, ownerBefore: task.ownerBefore, ownerAfter: task.ownerAfter, stateBefore: task.stateBefore, stateAfter: task.stateAfter,
            changed: task.stateBefore !== task.stateAfter || task.ownerBefore !== task.ownerAfter, gate: task.gate ?? null,
        }),
        notification: n,
        ...(warnings.length ? { warnings } : {}),
    });
}
