import { forceUnlock, type LockedInfo } from './lock.ts';
import { checkPost, readLimited, drain, PANEL_LIMITS } from './panel-api.ts';
export const PANEL_GET_ROUTES = ['state', 'thread', 'sessions', 'models', 'overview', 'projects', 'search', 'whoami', 'refs', 'candidates', 'turn', 'turns', 'usage', 'handover'].map(p => `/api/dsh-master-dicklup/${p}`);
export const MASTER_TOOL_NAMES = [
    'dlp_spawn', 'dlp_models', 'dlp_set_model', 'dlp_dispatch', 'dlp_send', 'dlp_sessions', 'dlp_budget', 'dlp_reassign', 'dlp_close', 'dlp_review', 'dlp_tasks', 'dlp_ledger_register', 'dlp_task_spec_write', 'dlp_task_spec_append',
    'dlp_spec_publish', 'dlp_spec_read', 'dlp_spec_list', 'dlp_spec_impact', 'dlp_spec_upgrade', 'dlp_spec_notify',
    'dlp_patrol', 'dlp_tag', 'dlp_pause', 'dlp_doctor', 'dlp_link', 'dlp_link_dismiss', 'dlp_evidence_attach', 'dlp_evidence_status', 'dlp_ask_user', 'dlp_ask_close', 'dlp_remind', 'dlp_reminders', 'dlp_remind_cancel',
    'dlp_handover_status', 'dlp_handover_prepare', 'dlp_handover_cancel', 'dlp_handover_replay',
    'dlp_roadmap', 'dlp_roadmap_update',
];
export interface LockedModeDeps {
    isMaster: (agent: any) => boolean;
    log: (msg: string) => void;
}
export function applyLocked(ctx: any, locked: LockedInfo, deps: LockedModeDeps): void {
    const view = { code: 'state-locked', error: locked.message, lockFile: locked.lockFile, owner: locked.owner, ownerStartedAt: locked.ownerStartedAt ?? null, reason: locked.reason };
    deps.log(locked.message);
    const reply = (code: number, v: unknown) => new Response(JSON.stringify(v), { status: code, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
    for (const p of PANEL_GET_ROUTES) {
        ctx.effect(() => ctx.connection.fetch.register({ path: p, methods: ['GET'], requestBody: 'buffered', fetch: async () => reply(503, view) }));
    }
    ctx.effect(() => ctx.connection.fetch.register({ path: '/api/dsh-master-dicklup/action', methods: ['POST'], requestBody: 'buffered', fetch: async (req: Request) => {
            const bad = checkPost(req);
            if (bad) {
                await drain(req, PANEL_LIMITS.actionBytes);
                return reply(403, { error: bad, code: 'forbidden' });
            }
            const raw = await readLimited(req, PANEL_LIMITS.actionBytes);
            if (raw === 'too_large')
                return reply(413, { error: '请求体太大', code: 'too_large' });
            let body: any;
            try {
                body = JSON.parse(raw.toString('utf8'));
            }
            catch {
                return reply(400, { error: '不是合法 JSON', code: 'bad_json' });
            }
            if (body?.action !== 'takeover')
                return reply(503, view);
            if (body.confirm !== true)
                return reply(400, { error: '接管要二次确认', code: 'bad_action' });
            if (!forceUnlock(locked.lockFile, locked.owner))
                return reply(409, { error: '锁已经变了（可能刚有别的 DSH 启动），刷新看板再看', code: 'lock-changed' });
            deps.log(`用户在看板上确认接管：已删除状态目录锁 ${locked.lockFile}（原持锁进程 ${locked.owner?.pid ?? '未知'}）`);
            const fiber = ctx.fiber;
            const canRestart = typeof fiber?.restart === 'function';
            if (canRestart)
                setTimeout(() => { Promise.resolve().then(() => fiber.restart()).catch((e: unknown) => deps.log(`重新加载 dsh-master-dicklup 失败：${String(e)}；请在插件页停用再启用，或重启 DSH`)); }, 200);
            return reply(200, { ok: true, restarting: canRestart, message: canRestart ? '已接管，dsh-master-dicklup 正在重新加载，几秒后刷新看板。' : '已删除锁。请在插件页停用再启用 dsh-master-dicklup，或重启 DSH。' });
        } }));
    const decorated = new Map<object, Array<() => void>>();
    const stub = (name: string) => ({
        name, description: `dsh-master-dicklup 没有启动（状态目录被占着）。调用会返回原因和处理办法。`,
        parameters: { type: 'object', properties: {}, additionalProperties: true },
        output: { schema: { type: 'object', additionalProperties: true }, render: (_a: unknown, v: unknown) => [{ type: 'text', text: JSON.stringify(v) }] },
        execute: async () => { throw new Error(locked.message); },
    });
    const decorate = (agent: any) => {
        if (!agent || decorated.has(agent) || !deps.isMaster(agent))
            return;
        const ds: Array<() => void> = [];
        decorated.set(agent, ds);
        for (const n of MASTER_TOOL_NAMES) {
            try {
                ds.push(agent.ctx.tools.register(stub(n)));
            }
            catch { }
        }
    };
    const undecorate = (agent: object) => { for (const d of decorated.get(agent) ?? []) {
        try {
            d();
        }
        catch { }
    } decorated.delete(agent); };
    for (const a of ctx.agents?.list?.() ?? []) {
        try {
            decorate(a);
        }
        catch { }
    }
    ctx.on('agent/created', ({ agent }: any) => { try {
        decorate(agent);
    }
    catch { } return undefined; });
    ctx.on('agent/disposed', ({ agent }: any) => undecorate(agent));
    ctx.effect(() => () => { for (const a of [...decorated.keys()])
        undecorate(a); });
}
