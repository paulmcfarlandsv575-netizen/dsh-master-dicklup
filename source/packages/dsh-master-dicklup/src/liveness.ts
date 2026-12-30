export interface LiveSignals {
    v: 1;
    turnStartMs?: number;
    turnEndMs?: number;
    lastReportMs?: number;
    lastToolStartMs?: number;
    lastToolName?: string;
    lastToolResultMs?: number;
    lastAssistantMs?: number;
    lastEventMs?: number;
    pendingTools: number;
    lastActivityMs?: number;
}
export function emptySignals(): LiveSignals {
    return { v: 1, pendingTools: 0 };
}
export type SignalEvent = {
    type: 'turn-start';
} | {
    type: 'turn-end';
} | {
    type: 'report';
} | {
    type: 'tool-start';
    name?: string;
} | {
    type: 'tool-result';
    name?: string;
} | {
    type: 'assistant';
} | {
    type: 'tool-event';
} | {
    type: 'approval-event';
};
export function recordSignal(sig: LiveSignals, ev: SignalEvent, atMs: number): LiveSignals {
    const next: LiveSignals = { ...sig, v: 1 };
    const touch = (ms: number) => { next.lastActivityMs = Math.max(next.lastActivityMs ?? 0, ms); };
    switch (ev.type) {
        case 'turn-start':
            next.turnStartMs = atMs;
            next.pendingTools = 0;
            delete next.turnEndMs;
            touch(atMs);
            break;
        case 'turn-end':
            next.turnEndMs = atMs;
            next.pendingTools = 0;
            break;
        case 'report':
            next.lastReportMs = atMs;
            touch(atMs);
            break;
        case 'tool-start':
            next.lastToolStartMs = atMs;
            if (ev.name !== undefined)
                next.lastToolName = ev.name;
            next.pendingTools = (next.pendingTools ?? 0) + 1;
            next.lastEventMs = atMs;
            touch(atMs);
            break;
        case 'tool-result':
            next.lastToolResultMs = atMs;
            next.pendingTools = Math.max(0, (next.pendingTools ?? 0) - 1);
            next.lastEventMs = atMs;
            touch(atMs);
            break;
        case 'assistant':
            next.lastAssistantMs = atMs;
            next.lastEventMs = atMs;
            touch(atMs);
            break;
        case 'tool-event':
        case 'approval-event':
            next.lastEventMs = atMs;
            touch(atMs);
            break;
    }
    return next;
}
export type LivenessVerdict = 'working' | 'tool-running-quiet' | 'stalled-idle' | 'waiting-user' | 'unknown';
export interface LivenessEvidence {
    source: 'report' | 'tool-start' | 'tool-result' | 'assistant' | 'turn-running' | 'heavy-running' | 'waiting-user';
    atMs: number;
    detail?: string;
}
export interface LivenessJudgement {
    verdict: LivenessVerdict;
    confidence: 'high' | 'low';
    evidence: LivenessEvidence;
    note: string;
}
export interface LivenessInput {
    now: number;
    stallMs: number;
    pluginTurn?: {
        startMs?: number;
        endMs?: number;
    };
    hostStatus: 'running' | 'idle' | 'cold';
    signals: LiveSignals;
    heavyRunning?: Array<{
        id: number;
        startedAt: string;
        label: string;
    }>;
    waiting?: Array<{
        label: string;
        sinceMs: number;
    }>;
    pairedTurnStartMs?: number;
    idleGraceMs?: number;
}
function maxNums(...xs: Array<number | undefined | null>): number | undefined {
    let best: number | undefined;
    for (const x of xs)
        if (typeof x === 'number' && Number.isFinite(x) && (best === undefined || x > best))
            best = x;
    return best;
}
function fmtAge(ms: number): string {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60)
        return `${s} 秒`;
    if (s < 3600)
        return `${Math.round(s / 60)} 分钟`;
    return `${(s / 3600).toFixed(1)} 小时`;
}
export function latestActivity(sig: LiveSignals): LivenessEvidence | null {
    const cands: Array<LivenessEvidence | null> = [
        sig.lastReportMs != null ? { source: 'report', atMs: sig.lastReportMs, detail: 'dlp_report' } : null,
        sig.lastToolStartMs != null ? { source: 'tool-start', atMs: sig.lastToolStartMs, detail: `工具 ${sig.lastToolName ?? '(未知)'} 开始` } : null,
        sig.lastToolResultMs != null ? { source: 'tool-result', atMs: sig.lastToolResultMs, detail: '工具结果返回' } : null,
        sig.lastAssistantMs != null ? { source: 'assistant', atMs: sig.lastAssistantMs, detail: '助手输出' } : null,
        sig.turnStartMs != null ? { source: 'turn-running', atMs: sig.turnStartMs, detail: '轮次开始' } : null,
        sig.lastEventMs != null ? { source: 'tool-result', atMs: sig.lastEventMs, detail: '成员会话事件' } : null,
    ];
    let best: LivenessEvidence | null = null;
    for (const c of cands)
        if (c && (!best || c.atMs > best.atMs))
            best = c;
    return best;
}
export function judgeLiveness(inp: LivenessInput): LivenessJudgement {
    const { now, stallMs, signals: s, hostStatus } = inp;
    if (inp.waiting && inp.waiting.length > 0) {
        const w = inp.waiting.reduce((a, b) => (b.sinceMs < a.sinceMs ? b : a));
        return {
            verdict: 'waiting-user', confidence: 'high',
            evidence: { source: 'waiting-user', atMs: w.sinceMs, detail: w.label },
            note: `等用户审批/回答已 ${fmtAge(now - w.sinceMs)}（${w.label}），不算停滞`,
        };
    }
    if (inp.heavyRunning && inp.heavyRunning.length > 0) {
        const h = inp.heavyRunning[0]!;
        const parsed = Date.parse(h.startedAt);
        const at = Number.isFinite(parsed) ? parsed : now;
        return {
            verdict: 'working', confidence: 'high',
            evidence: { source: 'heavy-running', atMs: at, detail: `重活 #${h.id} ${h.label}` },
            note: `重活 #${h.id}「${h.label}」运行中（${fmtAge(now - at)}）`,
        };
    }
    const pluginRunning = inp.pluginTurn?.startMs != null && (inp.pluginTurn.endMs == null || inp.pluginTurn.endMs < inp.pluginTurn.startMs);
    const running = hostStatus === 'running' || pluginRunning;
    const turnStartMs = inp.pairedTurnStartMs ?? maxNums(inp.pluginTurn?.startMs, s.turnStartMs);
    const lastActivity = latestActivity(s);
    const lastActivityMs = maxNums(s.lastActivityMs, lastActivity?.atMs);
    if (running) {
        const pending = (s.pendingTools ?? 0) > 0 ||
            (s.lastToolStartMs != null && (s.lastToolResultMs == null || s.lastToolStartMs > s.lastToolResultMs));
        if (pending) {
            const at = s.lastToolStartMs ?? lastActivityMs ?? turnStartMs ?? now;
            return {
                verdict: 'tool-running-quiet', confidence: 'high',
                evidence: { source: 'tool-start', atMs: at, detail: `工具 ${s.lastToolName ?? '(未知)'} 运行中` },
                note: `工具 ${s.lastToolName ?? '(未知)'} 运行中（最近信号 ${fmtAge(now - at)}前，尚未返回）；不判定停滞`,
            };
        }
        if (lastActivity && now - lastActivity.atMs <= stallMs) {
            return {
                verdict: 'working', confidence: 'high',
                evidence: lastActivity,
                note: `有活动信号：${lastActivity.detail ?? lastActivity.source}（${fmtAge(now - lastActivity.atMs)}前）`,
            };
        }
        const at = turnStartMs ?? now;
        return {
            verdict: 'unknown', confidence: 'low',
            evidence: { source: 'turn-running', atMs: at, detail: '轮次运行中但无新信号' },
            note: '轮次运行中但无新信号，无法判定是思考还是卡住；不报停滞',
        };
    }
    if (hostStatus === 'idle') {
        if (turnStartMs == null) {
            return {
                verdict: 'unknown', confidence: 'low',
                evidence: { source: 'report', atMs: s.lastReportMs ?? 0, detail: '无当前轮次开始记录' },
                note: '重启后没有当前轮次信号，不判定停滞',
            };
        }
        const turnEndMs = maxNums(inp.pluginTurn?.endMs != null && inp.pluginTurn.endMs >= turnStartMs ? inp.pluginTurn.endMs : undefined, s.turnEndMs != null && s.turnEndMs >= turnStartMs ? s.turnEndMs : undefined, lastActivityMs != null && lastActivityMs >= turnStartMs ? lastActivityMs : undefined, turnStartMs)!;
        if (s.lastReportMs != null && s.lastReportMs >= turnStartMs) {
            return {
                verdict: 'unknown', confidence: 'low',
                evidence: { source: 'report', atMs: s.lastReportMs, detail: '本轮已回报' },
                note: `本轮已 dlp_report（${fmtAge(now - s.lastReportMs)}前），不做停滞判定`,
            };
        }
        const grace = inp.idleGraceMs ?? stallMs;
        const idleSince = Math.max(turnEndMs, lastActivityMs ?? 0);
        if (now - idleSince <= grace) {
            return {
                verdict: 'unknown', confidence: 'low',
                evidence: lastActivity ?? { source: 'turn-running', atMs: turnStartMs, detail: '轮次刚结束' },
                note: `一轮刚结束（${fmtAge(now - idleSince)}前），宽限内不判定停滞`,
            };
        }
        const evidence: LivenessEvidence = lastActivity
            ? { ...lastActivity, detail: `最后信号：${lastActivity.detail ?? lastActivity.source}` }
            : { source: 'turn-running', atMs: turnStartMs, detail: '本轮无工具/结果/回报信号' };
        return {
            verdict: 'stalled-idle', confidence: 'high',
            evidence,
            note: `一轮已结束（结束于 ${fmtAge(now - idleSince)}前）但没有 dlp_report；最后信号：${evidence.detail}（${fmtAge(now - evidence.atMs)}前）`,
        };
    }
    return {
        verdict: 'unknown', confidence: 'low',
        evidence: { source: 'report', atMs: s.lastReportMs ?? 0, detail: '重启后没有当前轮次信号' },
        note: '重启后没有当前轮次信号，不判定停滞',
    };
}
