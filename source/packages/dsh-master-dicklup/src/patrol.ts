import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { Store } from './store.ts';
import type { Core } from './core.ts';
import { TERMINAL_TASK_STATES } from './core.ts';
import { bjtIso, bjtStamp, type Clock } from './time.ts';
import type { MemoryLayer } from 'dsh-master-devlog';
import { FREE_HOW } from './heavy.ts';
import { foldLinkDispositions, linkFingerprint, linkPairKey } from './link-dispositions.ts';
import { classifyFinding, findingKind, hasEffectiveWork, isActionFinding, type FindingClass, type WorkVerdict, } from './wake-policy.ts';
import { judgeLiveness, recordSignal, type LivenessJudgement, type LiveSignals, type SignalEvent, } from './liveness.ts';
import { pausedInfo } from './pause.ts';
import { groupFindings, findingFingerprintKey, type FindingGroup } from './patrol-group.ts';
export interface Finding {
    key: string;
    text: string;
}
export const DIRECT_WINDOW_MS = 24 * 3600000;
export const DIRECT_NOREPLY_MS = 30 * 60000;
export const DIRECT_KEYWORDS = /发布|推送|push|上线|发出去|提交|commit|删除|删掉|删了|叫停|停下|停一下|先别|别做|不做了|不要做|改方向|换个方向|撤回|回滚/i;
export interface PatrolOptions {
    stallMs: number;
    longRunMs: number;
    backupDir?: string;
    keepBackups?: number;
    reviewStallMs?: number;
    waiting?: () => Array<{
        session: string;
        kind: 'approval' | 'question';
        label: string;
        since: number;
    }>;
    waitMs?: number;
    linkDays?: number;
    heavy?: () => {
        jobs: Array<{
            id: number;
            session: string;
            label: string;
            min_free_gb: number;
            state: string;
            created_at: string;
            started_at?: string | null;
        }>;
        free: number;
    };
    heavyStuckMs?: number;
    idleGraceMs?: number;
}
export class Patrol {
    constructor(private readonly store: Store, private readonly core: Core, private readonly mem: MemoryLayer | undefined, private readonly clock: Clock, private readonly opts: PatrolOptions) { }
    signalsFor(sessionId: string): LiveSignals {
        let sig: Partial<LiveSignals> = {};
        try {
            const raw = this.store.getMeta(`live:${sessionId}`);
            if (raw)
                sig = JSON.parse(raw) as Partial<LiveSignals>;
        }
        catch { }
        const out: LiveSignals = { v: 1, pendingTools: typeof sig.pendingTools === 'number' ? sig.pendingTools : 0 };
        for (const k of ['turnStartMs', 'turnEndMs', 'lastReportMs', 'lastToolStartMs', 'lastToolResultMs', 'lastAssistantMs', 'lastEventMs', 'lastActivityMs'] as const) {
            if (typeof sig[k] === 'number')
                (out as unknown as Record<string, unknown>)[k] = sig[k];
        }
        if (typeof sig.lastToolName === 'string')
            out.lastToolName = sig.lastToolName;
        const rep = this.store.getTurn(sessionId)?.last_report_ms;
        if (typeof rep === 'number' && rep > (out.lastReportMs ?? 0)) {
            out.lastReportMs = rep;
            out.lastActivityMs = Math.max(out.lastActivityMs ?? 0, rep);
        }
        return out;
    }
    noteLive(sessionId: string, ev: SignalEvent, atMs: number = this.clock()): LiveSignals {
        const next = recordSignal(this.signalsFor(sessionId), ev, atMs);
        this.store.setMeta(`live:${sessionId}`, JSON.stringify(next));
        return next;
    }
    livenessFor(sessionId: string): LivenessJudgement {
        const now = this.clock();
        const signals = this.signalsFor(sessionId);
        const hostStatus = this.core.port.status(sessionId);
        const jobs = this.opts.heavy?.().jobs ?? [];
        const heavyRunning = jobs.filter(j => j.session === sessionId && j.state === 'running')
            .map(j => ({ id: j.id, startedAt: j.started_at ?? j.created_at, label: j.label }));
        const waiting = (this.opts.waiting?.() ?? []).filter(w => w.session === sessionId)
            .map(w => ({ label: `${w.kind === 'approval' ? '审批' : '提问'} ${w.label}`, sinceMs: w.since }));
        return judgeLiveness({
            now, stallMs: this.opts.stallMs,
            pluginTurn: { startMs: signals.turnStartMs, endMs: signals.turnEndMs },
            hostStatus, signals, heavyRunning, waiting,
            pairedTurnStartMs: signals.turnStartMs,
            idleGraceMs: this.opts.idleGraceMs ?? 10 * 60000,
        });
    }
    workVerdict(): WorkVerdict {
        const activeTasks = this.store.listTasks().filter(t => !TERMINAL_TASK_STATES.has(t.state))
            .map(t => ({ id: t.id, state: t.state, owner: t.owner, gate: t.gate }));
        const liveTurns = this.store.listSessions().filter(s => s.role === 'exec' && s.status === 'active' && this.core.port.status(s.id) === 'running').map(s => s.id);
        const jobs = this.opts.heavy?.().jobs ?? [];
        const liveHeavy = jobs.filter(j => (j.state === 'queued' || j.state === 'running') && !!this.store.getSession(j.session)).length;
        return hasEffectiveWork({ activeTasks, liveTurns, liveHeavy, paused: !!pausedInfo(this.store) });
    }
    findings(): Finding[] {
        const now = this.clock();
        const out: Finding[] = [];
        const min = (ms: number) => Math.round(ms / 60000);
        for (const s of this.store.listSessions().filter(x => x.role === 'exec' && x.status === 'active')) {
            const turn = this.store.getTurn(s.id);
            const lv = this.livenessFor(s.id);
            if (lv.verdict === 'stalled-idle') {
                const start = this.signalsFor(s.id).turnStartMs ?? 0;
                for (const t of this.core.activeTasks(s.id).filter(t => t.state === '进行中' || t.state === '打回'))
                    out.push({ key: `stalled:${s.id}:${t.id}:${start}`, text: `${s.id} 的 ${t.id}[${t.state}] ${lv.note}` });
            }
            const started = this.signalsFor(s.id).turnStartMs ?? turn?.started_ms;
            if (this.core.port.status(s.id) === 'running' && started && now - started > this.opts.longRunMs)
                out.push({ key: `long-run:${s.id}:${started}`, text: `${s.id} 这一轮已经跑了 ${min(now - started)} 分钟` });
        }
        const reviewStall = this.opts.reviewStallMs ?? 45 * 60000;
        if (reviewStall > 0)
            for (const t of this.store.listTasks().filter(x => x.state === '待验收')) {
                const since = Date.parse(t.updated_at) || 0;
                if (!since || now - since < reviewStall)
                    continue;
                const reported = this.store.events({ task: t.id, type: 'task/report' }).at(-1);
                const reviewed = this.store.events({ task: t.id, type: 'task/reviewed' }).at(-1);
                if (reviewed && Date.parse(reviewed.at) >= since)
                    continue;
                if (this.store.openAsks().some(q => q.task === t.id))
                    continue;
                const line = reviewed ? '' : '（还没验收过）';
                out.push({ key: `await-review:${t.id}:${t.gate ?? '-'}`, text: `${t.id}${t.gate ? `（闸门 ${t.gate}）` : ''} 已经「就绪」等验收 ${min(now - since)} 分钟了${line}：成员在等你的 dlp_review（通过 / 打回）。${reported ? `最后一条回报：${String((JSON.parse(reported.data) as {
                        line?: string;
                    }).line ?? '').slice(0, 80)}` : ''}` });
            }
        for (const w of this.opts.waiting?.() ?? [])
            if (now - w.since > (this.opts.waitMs ?? 10 * 60000))
                out.push({ key: `waiting:${w.session}:${w.since}`, text: `⏳ ${w.session} 等用户${w.kind === 'approval' ? '批准' : '回答'}已经 ${min(now - w.since)} 分钟：${w.label}（只能去那个会话里点）` });
        if (this.core.directEnabled)
            out.push(...this.directFindings(now));
        for (const d of this.store.deliveriesByState('error'))
            out.push({ key: `delivery-error:${d.key}`, text: `消息投不出去（已放弃重试）：${d.from_id} → ${d.to_id}，${d.key}：${d.last_error}` });
        for (const a of this.store.openAsks())
            out.push({ key: `ask:${a.id}`, text: `等用户定：${a.code ?? `#${a.id}`}（${a.task}）${a.question.slice(0, 40)}` });
        const masterTurn = this.store.getTurn(this.core.masterId)?.started_ms ?? 0;
        for (const e of this.store.events({ type: 'task/late-report' })) {
            const ms = Date.parse(e.at);
            if (!(ms > masterTurn) || now - ms > 7 * 86400000)
                continue;
            let d: {
                line?: string;
                taskState?: string;
            } = {};
            try {
                d = JSON.parse(e.data);
            }
            catch { }
            out.push({ key: `late-report:${e.seq}`, text: `已结案的 ${e.task}（${d.taskState ?? '已结'}）上来了一条迟到回报（${e.session ?? '?'}，${min(now - ms)} 分钟前），你还没看：${d.line ?? ''}。看要不要重开、另派，还是记一笔就行` });
        }
        const hv = this.opts.heavy?.();
        if (hv) {
            const queued = hv.jobs.filter(j => j.state === 'queued');
            for (const j of queued) {
                if (!this.store.getSession(j.session))
                    continue;
                const waited = now - Date.parse(j.created_at);
                const stuck = waited > (this.opts.heavyStuckMs ?? 15 * 60000) && j.min_free_gb > hv.free;
                if (!stuck && !(`heavy-stuck:${j.id}` in this.reportedKeys()))
                    continue;
                const behind = queued.filter(x => x.id > j.id).length;
                out.push({ key: `heavy-stuck:${j.id}`, text: `重活 #${j.id}「${j.label}」（${j.session}）已排队 ${min(waited)} 分钟：门槛 ${j.min_free_gb} GB，现在可用 ${hv.free.toFixed(1)} GB（${FREE_HOW}），${stuck ? '够不着就一直排着' : '现在已经够了，下一次心跳会开跑（之前卡过，报过一次）'}${behind ? `，后面还排着 ${behind} 件` : ''}。门槛设高了就让成员 heavy_cancel 后用低一点的重提，或者你用 heavy_cancel 取消` });
            }
        }
        if (this.mem) {
            const tasks = new Map(this.store.listTasks().map(t => [t.id.toUpperCase(), t]));
            const eligible = (id: string) => { const t = tasks.get(id); if (!t)
                return false; return !TERMINAL_TASK_STATES.has(t.state) || now - this.mem!.lastEntryMs(id) <= (this.opts.linkDays ?? 7) * 86400000; };
            const sessions = new Set(this.store.listSessions().map(x => x.id.toLowerCase()));
            const linkEvents = [
                ...this.store.events({ type: 'task/linked' }),
                ...this.store.events({ type: 'link/dismissed' }),
                ...this.store.events({ type: 'link/undismissed' }),
            ].sort((a, b) => a.seq - b.seq);
            const disp = foldLinkDispositions(linkEvents);
            const linked = new Set([...this.core.linkedPairs(), ...disp.linkedPairs]);
            const seenFp = new Set<string>();
            const candidates = this.mem.linkCandidates({ eligible, linked, sessions })
                .map(c => ({ c, fp: linkFingerprint(c.a, c.b, c.shared) }))
                .sort((x, y) => x.fp.localeCompare(y.fp))
                .filter(({ c, fp }) => {
                const pair = linkPairKey(c.a, c.b);
                if (disp.mutedPairs.has(pair) || disp.seen.has(fp) || linked.has(pair))
                    return false;
                if (seenFp.has(fp))
                    return false;
                seenFp.add(fp);
                return true;
            })
                .slice(0, 5);
            for (const { c, fp } of candidates) {
                const why = [...c.shared.map(x => `「${x}」`), ...c.partial.map(([x, y]) => `「${x}」≈「${y}」`)].join('');
                out.push({ key: `link:${fp}`, text: `跨任务关联候选：${c.a} ↔ ${c.b}（共同标签 ${why}，得分 ${c.score}）。看过确认是同一个主题就用 dlp_link 连上；不是就让总管用 dlp_link_dismiss 处置` });
            }
            const { problems, drift } = this.mem.check();
            for (const p of problems)
                out.push({ key: `mem:${p}`, text: `记忆层不一致：${p}` });
            for (const d of drift)
                out.push({ key: `drift:${d.path}:${d.actual ?? 'missing'}`, text: `带外改动：${d.path}（${d.kind}）${d.problem === 'missing' ? '被删了' : '被插件之外的方式改过'}` });
            const since = Number(this.store.getMeta('patrol_drift_seq') ?? '0');
            for (const a of this.mem.docs.absorbedDrift(since))
                out.push({ key: `drift-absorbed:${a.seq}`, text: `带外改动（插件写入时发现并已另存）：${a.path}${a.saved ? `，原内容存在 ${a.saved}` : ''}` });
        }
        return out;
    }
    private directFindings(now: number): Finding[] {
        const out: Finding[] = [];
        const changed = new Set(this.store.events({ type: 'user/direct-changed' }).map(e => `${e.session}:${JSON.parse(e.data).msg}`));
        for (const e of this.store.events({ type: 'user/direct' })) {
            const d = JSON.parse(e.data) as {
                msg: string;
                ms: number;
                text: string;
            };
            const s = e.session ?? '';
            if (now - d.ms > DIRECT_WINDOW_MS)
                continue;
            const quote = d.text.length > 60 ? `${d.text.slice(0, 60)}…` : d.text;
            const row = this.store.getSession(s);
            if (!row || row.status !== 'active') {
                out.push({ key: `direct-closed:${s}:${d.msg}`, text: `用户在 ${s} 里说了话，但这个会话已关闭，已不归总管管：「${quote}」` });
                continue;
            }
            if (changed.has(`${s}:${d.msg}`))
                out.push({ key: `direct-changed:${s}:${d.msg}`, text: `用户直接问了 ${s}，它的回答改了已交付的结论（用户问：「${quote}」）；看它最后一轮的回答` });
            if (DIRECT_KEYWORDS.test(d.text))
                out.push({ key: `direct-keyword:${s}:${d.msg}`, text: `用户直接对 ${s} 说了可能涉及对外动作 / 叫停 / 改方向的话：「${quote}」` });
            const end = Number(this.store.getMeta(`turnend:${s}`) ?? 0);
            if (now - d.ms > DIRECT_NOREPLY_MS && end < d.ms && this.core.port.status(s) !== 'running')
                out.push({ key: `direct-noreply:${s}:${d.msg}`, text: `用户在 ${s} 里说了话 ${Math.round((now - d.ms) / 60000)} 分钟，它还没回（没在跑）：「${quote}」` });
        }
        return out;
    }
    unseenForSchedule(): {
        count: number;
        sig: string;
        keys: string[];
    } {
        const f = this.findings();
        const notified = this.notifiedMap();
        const schedSeen = new Set(this.metaJson<string[]>('schedule_seen_keys', []));
        const keys = f.filter(isActionFinding).map(x => x.key).filter(k => !(k in notified) && !schedSeen.has(k));
        const sig = createHash('sha1').update([...keys].sort().join('\n')).digest('hex');
        if (!keys.length || sig === this.store.getMeta('schedule_seen_sig'))
            return { count: 0, sig, keys: [] };
        this.lastUnseen = { sig, keys };
        return { count: keys.length, sig, keys };
    }
    private lastUnseen: {
        sig: string;
        keys: string[];
    } | undefined;
    markScheduleSeen(sig: string, keys?: string[]): void {
        this.store.setMeta('schedule_seen_sig', sig);
        const k = keys ?? (this.lastUnseen?.sig === sig ? this.lastUnseen.keys : undefined);
        if (k)
            this.store.setMeta('schedule_seen_keys', JSON.stringify(k));
    }
    private metaJson<T>(key: string, dflt: T): T { try {
        const v = this.store.getMeta(key);
        return v ? JSON.parse(v) as T : dflt;
    }
    catch {
        return dflt;
    } }
    private reportedKeys(): Record<string, string> { return this.metaJson<Record<string, string>>('patrol_keys', {}); }
    private notifiedMap(): Record<string, number> { return this.metaJson<Record<string, number>>('patrol:notified', {}); }
    private reapNotified(now: number, f: Finding[]): void {
        const live = new Set(f.map(x => x.key));
        const liveFps = new Set(groupFindings(f).map(g => findingFingerprintKey(g.fingerprint)));
        const map = this.notifiedMap();
        for (const [k, ms] of Object.entries(map)) {
            const alive = k.startsWith('fp:') ? liveFps.has(k) : live.has(k);
            if (!alive || !Number.isFinite(ms) || now - ms > 30 * 86400000)
                delete map[k];
        }
        const entries = Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 500);
        this.store.setMeta('patrol:notified', JSON.stringify(Object.fromEntries(entries)));
    }
    private throttleSkip(type: string, metaKey: string, at: string, data: Record<string, unknown>): void {
        const now = this.clock();
        const last = Number(this.store.getMeta(metaKey) ?? 0);
        if (last && now - last < 6 * 3600000)
            return;
        this.store.setMeta(metaKey, String(now));
        this.store.addEvent({ at, session: this.core.masterId, type, data: { ...data, at } });
    }
    private syncDigests(f: Finding[], now: number): void {
        const open = this.metaJson<Record<string, number>>('patrol_digest_keys', {});
        const cur = new Map(f.filter(x => classifyFinding(x).cls === 'digest').map(x => [x.key, x]));
        for (const k of Object.keys(open))
            if (!cur.has(k)) {
                this.store.addEvent({ at: bjtIso(now), session: this.core.masterId, type: 'digest/clear', data: { key: k, atMs: now } });
                delete open[k];
            }
        for (const x of cur.values())
            if (!(x.key in open)) {
                this.store.addEvent({ at: bjtIso(now), session: this.core.masterId, type: 'digest/add', data: { kind: findingKind(x.key), key: x.key, text: x.text, atMs: now } });
                open[x.key] = now;
            }
        this.store.setMeta('patrol_digest_keys', JSON.stringify(open));
    }
    tick(): 'quiet' | 'reported' | 'cleared' {
        this.backup();
        const now = this.clock();
        const wv = this.workVerdict();
        if (wv.reasons.includes('user-paused')) {
            this.throttleSkip('patrol/paused-skip', 'patrol:paused_skip_at', bjtIso(now), { reasons: wv.reasons });
            return 'quiet';
        }
        const f = this.findings();
        const groups = groupFindings(f);
        const sig = createHash('sha1').update(f.map(x => x.key).sort().join('\n')).digest('hex');
        if (!wv.work) {
            this.syncDigests(f, now);
            if (this.store.getMeta('patrol:idle') !== '1') {
                this.store.addEvent({ at: bjtIso(now), session: this.core.masterId, type: 'patrol/idle-skip', data: { at: bjtIso(now), reasons: ['no-active-work'] } });
                this.store.setMeta('patrol:idle', '1');
            }
            return 'quiet';
        }
        if (this.store.getMeta('patrol:idle') === '1')
            this.store.setMeta('patrol:idle', '0');
        this.reapNotified(now, f);
        const old = this.reportedKeys();
        if (sig === this.store.getMeta('patrol_sig'))
            return 'quiet';
        this.store.setMeta('patrol_sig', sig);
        this.store.setMeta('patrol_keys', JSON.stringify(Object.fromEntries(f.map(x => [x.key, x.text.slice(0, 120)]))));
        if (this.mem)
            this.store.setMeta('patrol_drift_seq', String(this.mem.docs.lastLogSeq()));
        this.syncDigests(f, now);
        if (!f.length)
            return 'cleared';
        const added = f.filter(x => !(x.key in old));
        if (!added.length) {
            this.store.addEvent({ at: bjtIso(now), type: 'patrol/gone-only', data: { sig, gone: Object.keys(old).filter(k => !f.some(x => x.key === k)).length } });
            return 'quiet';
        }
        const notified = this.notifiedMap();
        const digestAdded = added.filter(x => classifyFinding(x).cls === 'digest');
        type ActionPlan = {
            g: FindingGroup;
            prev: number;
            delta: number;
            supplement: boolean;
        };
        const actionPlans: ActionPlan[] = [];
        const suppressed: ActionPlan[] = [];
        for (const g of groups) {
            const cls = classifyFinding({ key: g.keys[0]!, text: g.members[0]!.text });
            if (cls.cls !== 'action')
                continue;
            const fpKey = findingFingerprintKey(g.fingerprint);
            const stored = notified[fpKey];
            const rawHave = g.keys.filter(k => typeof notified[k] === 'number').length;
            const hasPrior = typeof stored === 'number' || rawHave > 0;
            const prev = typeof stored === 'number' ? stored : rawHave;
            const delta = g.count - prev;
            const plan: ActionPlan = { g, prev, delta, supplement: hasPrior && prev > 0 };
            if ((!hasPrior && g.count > 0) || (hasPrior && delta > 0))
                actionPlans.push(plan);
            else
                suppressed.push(plan);
        }
        for (const p of [...actionPlans, ...suppressed]) {
            for (const k of p.g.keys)
                notified[k] = now;
            notified[findingFingerprintKey(p.g.fingerprint)] = p.g.count;
        }
        if (actionPlans.length || suppressed.length)
            this.store.setMeta('patrol:notified', JSON.stringify(notified));
        if (!actionPlans.length) {
            this.store.addEvent({
                at: bjtIso(now), type: digestAdded.length ? 'patrol/digest-only' : 'patrol/count-only',
                data: { sig, keys: added.map(x => x.key), digest: digestAdded.map(x => x.key), suppressed: suppressed.map(p => p.g.fingerprint) },
            });
            return 'quiet';
        }
        const actionKeys = [...new Set(actionPlans.flatMap(p => p.g.keys))];
        const lines = actionPlans.map(p => {
            const g = p.g;
            if (p.supplement)
                return `- ${g.members[0]!.text}（补充 +${p.delta}，共 ${g.count} 条${g.task ? `：${g.task} 等` : ''}）`;
            return `- ${g.text}`;
        });
        const eventSeq = this.store.addEvent({
            at: bjtIso(now), type: 'patrol/report',
            data: {
                sig, keys: actionKeys, wake: actionKeys, added: added.map(x => x.key), digest: digestAdded.map(x => x.key),
                groups: actionPlans.map(p => ({ fingerprint: p.g.fingerprint, family: p.g.family, task: p.g.task, keys: p.g.keys, count: p.g.count, delta: p.delta, supplement: p.supplement })),
                findings: f.map(x => ({ key: x.key, text: x.text })), suppressed: suppressed.map(p => p.g.fingerprint),
            },
        });
        const text = [`巡检发现 ${actionPlans.length} 项需要你处理（和上次不同才会发；静默信息在看板/状态栏，全部发现用 dlp_patrol）：`,
            `新增 ${actionPlans.length} 项：`, ...lines].join('\n');
        try {
            this.core.systemNotify({ key: `patrol:${sig.slice(0, 16)}:${eventSeq}`, to: this.core.masterId, label: '巡检', text });
            this.core.noteWake('patrol', actionKeys);
        }
        catch { }
        return 'reported';
    }
    backup(): string | undefined {
        const dir = this.opts.backupDir;
        if (!dir)
            return undefined;
        const day = bjtStamp(this.clock()).slice(0, 10).replace(/-/g, '');
        const target = path.join(dir, day);
        if (fs.existsSync(target))
            return undefined;
        fs.mkdirSync(target, { recursive: true, mode: 0o700 });
        this.store.db.exec(`VACUUM INTO '${path.join(target, 'master.db').replace(/'/g, "''")}'`);
        if (this.mem) {
            this.mem.db.db.exec(`VACUUM INTO '${path.join(target, 'memory.db').replace(/'/g, "''")}'`);
            fs.cpSync(this.mem.docs.root, path.join(target, 'docs'), { recursive: true, filter: src => !src.includes(`${path.sep}.git`) });
        }
        const keep = this.opts.keepBackups ?? 14;
        const all = fs.readdirSync(dir).filter(d => /^\d{8}$/.test(d)).sort();
        for (const old of all.slice(0, Math.max(0, all.length - keep)))
            fs.rmSync(path.join(dir, old), { recursive: true, force: true });
        this.store.addEvent({ at: bjtIso(this.clock()), type: 'backup', data: { target } });
        return target;
    }
}
