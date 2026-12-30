window.__ModuleLoader__.load({
	id: "dsh-master-dicklup",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		// \0rolldown/runtime.js
		var __create = Object.create;
		var __defProp = Object.defineProperty;
		var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
		var __getOwnPropNames = Object.getOwnPropertyNames;
		var __getProtoOf = Object.getPrototypeOf;
		var __hasOwnProp = Object.prototype.hasOwnProperty;
		var __copyProps = (to, from, except, desc) => {
			if (from && typeof from === "object" || typeof from === "function") for (var keys = __getOwnPropNames(from), i = 0, n = keys.length, key; i < n; i++) {
				key = keys[i];
				if (!__hasOwnProp.call(to, key) && key !== except) __defProp(to, key, {
					get: ((k) => from[k]).bind(null, key),
					enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
				});
			}
			return to;
		};
		var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default") ? __defProp(target, "default", {
			value: mod,
			enumerable: true
		}) : target, mod));
		let react = require("react");
		react = __toESM(react, 1);
		// src/paths.ts
		const END = "\\s`'\"（）：，。；、！？)\\]";
		const PATH_RE = new RegExp(`(?:^|[\\s\`'"（(：:，,；、])(\\/(?:Users|tmp|private|var|opt|Volumes)\\/[^${END}]+?\\.[A-Za-z0-9]{1,8})(?=$|[${END},;:]|\\.(?:\\s|$))`, "g");
		function findPaths(text, max = 8) {
			const out = /* @__PURE__ */ new Set();
			for (const m of text.matchAll(PATH_RE)) out.add(m[1]);
			return [...out].slice(0, max);
		}
		// src/board-groups.ts
		const NEEDS_YOU = /* @__PURE__ */ new Set(["等用户", "等你定"]);
		const MASTER_STATES = /* @__PURE__ */ new Set([
			"待验收",
			"受阻",
			"失败"
		]);
		const needsYou = (t) => (t.openAsks ?? 0) > 0 || !t.closed && NEEDS_YOU.has(t.state);
		const stateTone = (st) => st === "完成" ? "ok" : st === "取消" ? "mute" : NEEDS_YOU.has(st) ? "wait" : MASTER_STATES.has(st) ? "mute" : "run";
		function orphanAsks(asks, tasks) {
			const ids = new Set(tasks.map((t) => t.id));
			return asks.filter((a) => !ids.has(a.task));
		}
		function pendingJumpTarget(tasks, asks) {
			const orphan = orphanAsks(asks, tasks)[0];
			if (orphan) return {
				group: "orphan-asks",
				ask: orphan
			};
			const task = tasks.find(needsYou);
			return task ? {
				group: "need",
				task
			} : null;
		}
		const pulseCount = (n) => typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
		function pulseAsksOpen(c) {
			return pulseCount(c.needTasks) + pulseCount(c.askOpen) > 0;
		}
		function pulseAsksLabel(c) {
			const nt = pulseCount(c.needTasks);
			const ao = pulseCount(c.askOpen);
			if (nt > 0) return `待你处理 ${nt} · 去回答 →`;
			if (ao > 0) return `等你定 ${ao} 问 · 去回答 →`;
			return "全部已处理";
		}
		function pulseIdleLabel(c) {
			const r = pulseCount(c?.awaitReview);
			const m = pulseCount(c?.masterHandling);
			const parts = [];
			if (r > 0) parts.push(`待总管验收 ${r}`);
			if (m > 0) parts.push(`待总管处理 ${m}`);
			return parts.length ? parts.join(" · ") : "全部已处理";
		}
		const stateLabel = (t) => t.openAsks ? t.closed ? `${t.state} · 等你定` : "等你定" : t.state;
		const ASSURANCE_GREEN_TEXT = {
			verified_files: "证据完整",
			declared_no_files: "无文件类交付物（已声明）"
		};
		const ASSURANCE_AMBER_TEXT = {
			override_unregistered: "通过但证据不完整 · 需补录",
			text_only_override: "仅文本回执 · 未机器校验",
			invalid_manifest: "清单无效 · 请补录"
		};
		function assuranceBadge(o) {
			const grade = typeof o?.assuranceGrade === "string" && o.assuranceGrade.trim() ? o.assuranceGrade.trim() : "legacy_unverified";
			const serverLabel = typeof o?.assuranceLabel === "string" && o.assuranceLabel.trim() ? o.assuranceLabel.trim() : "";
			if (grade in ASSURANCE_GREEN_TEXT) {
				const green = o?.amber === false;
				return {
					grade,
					label: serverLabel || ASSURANCE_GREEN_TEXT[grade],
					tone: green ? "ok" : "amber"
				};
			}
			if (grade in ASSURANCE_AMBER_TEXT) return {
				grade,
				label: serverLabel || ASSURANCE_AMBER_TEXT[grade],
				tone: "amber"
			};
			if (grade === "legacy_unverified") return {
				grade,
				label: serverLabel || "历史台账 · 验收凭据待核",
				tone: "neutral"
			};
			return {
				grade,
				label: serverLabel || "验收凭据待核 · 需补录",
				tone: "neutral"
			};
		}
		const dayNo = (ymd) => {
			const [y, m, d] = ymd.split("-").map(Number);
			return Math.round(Date.UTC(y, m - 1, d) / 864e5);
		};
		function listGroups(tasks, opts) {
			const g = (key, name, list, collapsedByDefault = false) => ({
				key,
				name,
				list,
				collapsedByDefault
			});
			if (opts.archived) return [g("archived", "已归档（结束超过 7 天）", tasks)];
			if (opts.mine) return [g("need", "等你处理", tasks.filter(needsYou))];
			const focus = tasks.filter((t) => t.focus);
			const rest = tasks.filter((t) => !t.focus);
			const need = rest.filter(needsYou);
			const others = rest.filter((t) => !needsYou(t));
			const today = dayNo(opts.today);
			const days = /* @__PURE__ */ new Map();
			const older = [];
			for (const t of others) {
				const ymd = t.updated.slice(0, 10);
				const ago = today - dayNo(ymd);
				if (ago >= 0 && ago < 5) {
					const l = days.get(ymd) ?? [];
					l.push(t);
					days.set(ymd, l);
				} else older.push(t);
			}
			const label = (ymd) => {
				const ago = today - dayNo(ymd);
				return `${ymd.slice(5)}${ago === 0 ? " 今天" : ago === 1 ? " 昨天" : ""}`;
			};
			return [
				g("focus", "★ Focus", focus),
				g("need", "等你处理", need),
				...[...days.keys()].sort().reverse().map((d) => g(`day:${d}`, label(d), days.get(d))),
				g("older", "更早", older, true)
			].filter((x) => x.list.length);
		}
		const normSearch = (s) => s.normalize("NFKC").toLowerCase();
		function matchTasks(tasks, q, f) {
			const words = normSearch(q).split(/\s+/).filter(Boolean);
			return tasks.filter((t) => {
				if (f.state && t.state !== f.state) return false;
				if (f.owner && t.owner !== f.owner) return false;
				if (!words.length) return true;
				const hay = normSearch([
					t.id,
					t.title,
					t.alias ?? "",
					t.owner,
					t.lastLine ?? ""
				].join("\n"));
				return words.every((w) => hay.includes(w));
			});
		}
		function filterOptions(tasks) {
			return {
				states: [...new Set(tasks.map((t) => t.state))].sort(),
				owners: [...new Set(tasks.map((t) => t.owner))].sort()
			};
		}
		const HANDOVER_DISMISS_PREFIX = "dsh-master-dicklup:handover-dismissed:";
		const handoverDismissKey = (offerId) => `${HANDOVER_DISMISS_PREFIX}${offerId ?? "none"}`;
		function isHandoverDismissed(hv, storage) {
			if (!hv || hv.state !== "committed" || !storage) return false;
			try {
				return storage.getItem(handoverDismissKey(hv.offerId)) === "1";
			} catch {
				return false;
			}
		}
		function dismissHandover(hv, storage) {
			if (!hv || hv.state !== "committed" || !storage) return false;
			try {
				storage.setItem(handoverDismissKey(hv.offerId), "1");
				return true;
			} catch {
				return false;
			}
		}
		function handoverCardModel(hv, viewer, dismissed = false) {
			const state = hv?.state ?? "none";
			const base = {
				visible: false,
				kind: "none",
				viewerKind: "other",
				state,
				title: "",
				meta: "",
				guidance: "",
				canAct: false,
				canConfirm: false,
				canCancel: false,
				canRefresh: false,
				canReplay: false,
				canDismiss: false,
				detailsLabel: "",
				packagePath: hv?.packagePath ?? "",
				message: hv?.message ?? "",
				degraded: !!hv?.degraded || (hv?.pendingOutbox?.length ?? 0) + (hv?.outboxErrors?.length ?? 0) > 0,
				expiresAt: hv?.expiresAt ?? "",
				dismissKey: handoverDismissKey(hv?.offerId)
			};
			if (!hv || !hv.offerId || state === "none") return base;
			const sid = viewer.sid;
			const isOld = !!sid && sid === hv.fromSession;
			const isActiveMaster = !!sid && sid === viewer.master;
			const isNewMaster = !!sid && sid === hv.successor && isActiveMaster;
			const isCandidate = !!sid && sid === hv.successor && !isActiveMaster;
			const viewerKind = isOld ? "old" : isNewMaster ? "new" : isCandidate ? "candidate" : "other";
			const out = {
				...base,
				viewerKind
			};
			if (!sid) return out;
			if (state === "committed") {
				const epoch = hv.newEpoch ?? "?";
				const record = { detailsLabel: "查看交接记录（只读）" };
				if (isOld) return {
					...out,
					visible: true,
					kind: "record",
					...record,
					title: `已交接给第 ${epoch} 任总管`,
					meta: `第 ${hv.fromEpoch ?? "?"} 任 → 第 ${epoch} 任`,
					guidance: "本会话已退任只读，历史与看板仍可查看；交接包路径收在下方只读交接记录里。",
					canReplay: isActiveMaster && out.degraded
				};
				if (isNewMaster) {
					if (dismissed && !out.degraded) return {
						...out,
						visible: false,
						kind: "hidden",
						...record
					};
					const recover = out.degraded ? "交接后对账仍有未完成/失败项，可点下方「重放未完成对账」。" : "";
					return {
						...out,
						visible: true,
						kind: "done",
						...record,
						title: `已交接给第 ${epoch} 任总管`,
						meta: `现任总管 ${hv.successor}（第 ${epoch} 任）`,
						guidance: `你已是现任总管：数据原位沿用，先看实时看板；交接记录可展开查看。${recover}`,
						canDismiss: !out.degraded,
						canReplay: isActiveMaster && out.degraded
					};
				}
				return {
					...out,
					kind: "hidden"
				};
			}
			if (state === "cancelled" || state === "expired") {
				if (!isOld) return {
					...out,
					kind: "hidden"
				};
				const status = state === "cancelled" ? "已取消（未换帅）" : "已过期（未换帅）";
				return {
					...out,
					visible: true,
					kind: "readonly",
					title: status,
					meta: "",
					guidance: isActiveMaster ? "本次交接未执行，你继续担任总管。" : "此卡只读。",
					detailsLabel: "查看交接记录"
				};
			}
			if (state === "prepared") {
				const oldCanAct = isOld && isActiveMaster && !hv.fromEpochPassed;
				if (isCandidate) return {
					...out,
					visible: true,
					kind: "candidate",
					title: "待确认",
					meta: `你是本次交接候选（只读）${hv.ackedAt ? " · 已核包 ack" : ""}`,
					guidance: `你是本次交接候选（只读）。请到自己的会话里读交接包并调用 dlp_handover_ack${hv.ackedAt ? "（已 ack，等用户在看板确认）" : ""}。`,
					detailsLabel: "查看交接包路径（只读）"
				};
				if (!isOld) return {
					...out,
					kind: "hidden"
				};
				if (!oldCanAct) return {
					...out,
					visible: true,
					kind: "readonly",
					title: "待确认（只读）",
					meta: hv.successor ? `候选 ${hv.successor}${hv.ackedAt ? "（已核包 ack）" : "（尚未 ack）"}` : "尚无候选会话",
					guidance: "你已不是活动总管：此卡只读，不能确认或取消。",
					detailsLabel: "查看交接包路径（只读）"
				};
				if (!hv.successor) return {
					...out,
					visible: true,
					kind: "preparing",
					title: "交接准备中",
					meta: "等待同工作区新开总管预设（只读候选）会话",
					guidance: "下一步：在同一工作区新建会话，预设仍选「迪乐普总管」；它会成为只读候选，不会成为第二个总管。也可以直接点下面看板「新会话」按钮。",
					canAct: true,
					canCancel: true,
					detailsLabel: "查看交接包路径（只读）"
				};
				if (!hv.ackedAt) return {
					...out,
					visible: true,
					kind: "preparing",
					title: "等待候选核包 ack",
					meta: `已绑定只读候选会话 ${hv.successor} · 尚未 ack`,
					guidance: `下一步：让候选会话 ${hv.successor} 先读交接包并调用 dlp_handover_ack；ack 后才可确认。`,
					canAct: true,
					canCancel: true,
					detailsLabel: "查看交接包路径（只读）"
				};
				return {
					...out,
					visible: true,
					kind: "action",
					title: "待确认",
					meta: `候选 ${hv.successor} · 已核包 ack`,
					guidance: "候选已核包确认。你确认后会先冻结写入并排空在途投递/工具，成功后原子交接到候选会话。",
					canAct: true,
					canConfirm: true,
					canCancel: true,
					detailsLabel: "查看交接包路径（只读）"
				};
			}
			if (state === "draining") {
				if (isOld && isActiveMaster && !hv.fromEpochPassed) return {
					...out,
					visible: true,
					kind: "draining",
					title: "排空中：冻结旧总管写入、等投递和在途工具结束，尚未换帅",
					meta: hv.successor ? `候选 ${hv.successor}${hv.ackedAt ? " · 已核包 ack" : ""}` : "",
					guidance: "排空完成前仍由你担任总管；请等投递与在途工具结束，成功后原子切换。",
					canAct: true,
					canCancel: true,
					canRefresh: true,
					detailsLabel: "查看交接包路径（只读）"
				};
				if (isCandidate) return {
					...out,
					visible: true,
					kind: "candidate",
					title: "排空中",
					meta: "你是本次交接候选（只读）",
					guidance: "交接排空中：等旧总管的投递与在途工具排空后自动切换；此时无需操作，也还不能确认。",
					detailsLabel: "查看交接包路径（只读）"
				};
				return {
					...out,
					kind: "hidden"
				};
			}
			return {
				...out,
				kind: "hidden"
			};
		}
		function sessionRoleText(role) {
			return {
				master: "总管",
				successor: "总管候选（只读）",
				retired: "退任总管（只读）",
				exec: "成员"
			}[role ?? ""] ?? role ?? "";
		}
		const isCandidateResidueTitle = (t) => !!t && /交接候选|候选.*只读/.test(t);
		function displaySessionTitle(s, hv) {
			const t = s.title ?? "";
			if (s.role === "master" && (isCandidateResidueTitle(t) || !t)) {
				if (hv && hv.state === "committed" && hv.successor === s.id && hv.newEpoch) return `总管（第 ${hv.newEpoch} 任）`;
				return "总管（现任）";
			}
			return t;
		}
		function viewerRoleNote(sessions, viewer, hv) {
			const sid = viewer.sid;
			if (!sid) return "";
			const role = (sessions ?? []).find((s) => s.id === sid)?.role ?? viewer.role;
			if (role === "retired") return " · 你的会话已退任只读";
			if (role === "successor") return " · 你的会话是交接候选（只读）";
			if (role === "master" && viewer.master === sid && hv && hv.state === "committed" && hv.successor === sid) return ` · 你已是现任总管（第 ${hv.newEpoch ?? "?"} 任）`;
			return "";
		}
		// src/model-hints.ts
		const HOST_MODEL_SELECTION_PATH = "侧栏「插件」→「内置插件配置」里的「子智能体」→「模型选择」";
		// src/cost.ts
		function money(v, currency = "¥") {
			if (v > 0 && v < .01) return `<${currency}0.01`;
			return `${currency}${v.toFixed(2)}`;
		}
		function tokens(n) {
			return n >= 1e4 ? `${(n / 1e4).toFixed(n >= 1e6 ? 0 : 1)} 万` : n.toLocaleString("en-US");
		}
		function usageText(u, currency = "¥") {
			const parts = [
				`${u.calls} 次调用`,
				`输入 ${tokens(u.inputTokens)}`,
				`缓存读 ${tokens(u.cacheReadTokens)}`
			];
			if (u.cacheWriteTokens) parts.push(`缓存写 ${tokens(u.cacheWriteTokens)}`);
			parts.push(`输出 ${tokens(u.outputTokens)}`);
			const un = u.unpriced ?? [];
			const unCalls = u.byModel.filter((r) => r.cost === void 0).reduce((a, r) => a + r.calls, 0);
			if (u.cost !== void 0 && !un.length) parts.push(`约 ${money(u.cost, currency)}`);
			else if (u.cost !== void 0) parts.push(`已配价部分约 ${money(u.cost, currency)}，另有 ${unCalls} 次调用没配单价（${un.join("、")}），只计 token`);
			else parts.push(`没配单价，只计 token（${un.join("、")}）`);
			return parts.join(" · ");
		}
		// src/client/index.ts
		const h = react.createElement;
		const BOARD_KIND = "dsh-master-dicklup-board";
		const TAB_ID = "dsh-master-dicklup-board";
		const LEGACY_MASTER = "master";
		const BoardCtx = react.createContext({
			master: LEGACY_MASTER,
			gateIndex: {},
			askIndex: {}
		});
		const useBoard = () => react.useContext(BoardCtx);
		const withSession = (url, sid) => sid ? `${url}${url.includes("?") ? "&" : "?"}session=${encodeURIComponent(sid)}` : url;
		const getJson = async (p) => {
			const r = await fetch(p, {
				credentials: "same-origin",
				headers: { accept: "application/json" }
			});
			const v = await r.json();
			if (!r.ok) {
				const e = new Error(v.error ?? `HTTP ${r.status}`);
				if (v.code === "state-locked") e.locked = v;
				throw e;
			}
			return v;
		};
		const postJson = async (p, body) => {
			const r = await fetch(p, {
				method: "POST",
				credentials: "same-origin",
				headers: {
					"content-type": "application/json",
					"x-dsh-master-dicklup": "1"
				},
				body: JSON.stringify(body)
			});
			const v = await r.json().catch(() => ({}));
			if (!r.ok) throw new Error(v.error ?? `HTTP ${r.status}`);
			return v;
		};
		const showTime = (s, today) => {
			if (!s) return "";
			const day0 = today && /^\d{4}-\d\d-\d\d \d{4}$/.test(today) ? today.slice(0, 10) : "";
			if (/^\d{4}-\d\d-\d\d \d{4}$/.test(s)) {
				const hm0 = `${s.slice(11, 13)}:${s.slice(13, 15)}`;
				return day0 && s.slice(0, 10) === day0 ? hm0 : `${s.slice(5, 10)} ${hm0}`;
			}
			const iso = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,9}))?)?(Z|[+-]\d\d:\d\d)$/.exec(s);
			if (!iso) return s;
			const y = +iso[1], mo = +iso[2], d = +iso[3], hh = +iso[4], mi = +iso[5], ss = +(iso[6] ?? "0");
			const frac = (iso[7] ?? "").padEnd(3, "0").slice(0, 3), tz = iso[8];
			if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mi > 59 || ss > 59) return s;
			const cal = new Date(Date.UTC(y, mo - 1, d));
			if (cal.getUTCFullYear() !== y || cal.getUTCMonth() !== mo - 1 || cal.getUTCDate() !== d) return s;
			let offMin = 0;
			if (tz !== "Z") {
				const oh = +tz.slice(1, 3), om = +tz.slice(4, 6);
				if (oh > 23 || om > 59) return s;
				offMin = (tz[0] === "-" ? -1 : 1) * (oh * 60 + om);
			}
			const ms = Date.UTC(y, mo - 1, d, hh, mi, ss, +frac) - offMin * 6e4;
			const b = new Date(ms + 288e5);
			const two = (n) => String(n).padStart(2, "0");
			const hm = `${two(b.getUTCHours())}:${two(b.getUTCMinutes())}`;
			const day = `${two(b.getUTCMonth() + 1)}-${two(b.getUTCDate())}`;
			return day0 && `${b.getUTCFullYear()}-${day}` === day0 ? hm : `${day} ${hm}`;
		};
		const who = (id, master) => id === master ? "总管" : id === "user" ? "你" : id;
		const enc = (seg) => encodeURIComponent(seg).replace(/%3A/gi, ":");
		function fileAddress(sessionId, cwd, p) {
			const root = (cwd ?? "").replace(/\/+$/, "");
			const rel = root && p.startsWith(root + "/") ? p.slice(root.length + 1) : p;
			return `dsh-resource://file/session/${enc(sessionId)}/${rel.split("/").map(enc).join("/")}`;
		}
		function stripHeader(text) {
			return text.replace(/^\[dsh-master-dicklup 消息 ·[^\]\n]*\]（消息键 [^）\n]*）\s*/, "");
		}
		function splitCode(text) {
			return text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/);
		}
		const mapProse = (text, f) => splitCode(text).map((seg, i) => i % 2 ? seg : f(seg)).join("");
		function escapeIntrawordStars(text) {
			return mapProse(text, (seg) => seg.replace(/(?<=[0-9A-Za-z])\*(?=[0-9A-Za-z])/g, "\\*"));
		}
		const NO_RE = /(?<![\w#/&\[(])(?<!等你定\s?)#(\d{1,9})(?![\w-])/g;
		function linkItemNos(text, nos) {
			return mapProse(text, (seg) => seg.replace(NO_RE, (m, d) => nos.has(Number(d)) ? `[#${d}](dshm-item/${d})` : m));
		}
		function inlineNoParts(text, nos) {
			const out = [];
			let last = 0;
			for (const m of text.matchAll(NO_RE)) {
				const n = Number(m[1]);
				if (!nos.has(n)) continue;
				if (m.index > last) out.push(text.slice(last, m.index));
				out.push({ no: n });
				last = m.index + m[0].length;
			}
			if (last < text.length) out.push(text.slice(last));
			return out;
		}
		function checkPath(p, roots, base) {
			const raw = p.trim();
			if (!raw) return {
				ok: false,
				why: "空路径"
			};
			if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return {
				ok: false,
				why: "不是文件路径"
			};
			if (raw.split("/").some((x) => x === "..")) return {
				ok: false,
				why: "含 .."
			};
			const abs = raw.startsWith("/") ? raw : base ? `${base.replace(/\/+$/, "")}/${raw.replace(/^\.\//, "")}` : "";
			if (!abs) return {
				ok: false,
				why: "相对路径找不到基准目录"
			};
			const clean = abs.replace(/\/\.\//g, "/").replace(/\/{2,}/g, "/");
			const root = roots.map((r) => r.replace(/\/+$/, "")).filter(Boolean).sort((a, b) => b.length - a.length).find((r) => clean.startsWith(r + "/"));
			if (!root) return {
				ok: false,
				why: "不在允许的目录里（会话工作目录或插件 docs 目录）"
			};
			if (clean.slice(root.length + 1).split("/").some((x) => x.startsWith("."))) return {
				ok: false,
				why: "含隐藏目录或隐藏文件"
			};
			return {
				ok: true,
				abs: clean
			};
		}
		const GATE_SRC = String.raw`G\d+(?:[a-z]|-\d+)?`;
		const TASK_SRC = String.raw`T\d{3,}|L\d{4}-\d+`;
		const REF_RE = new RegExp(String.raw`(?<![\w./*·-])(?:(${TASK_SRC})[·\s-](${GATE_SRC})|(Q\d{4}-\d{1,3})|(${GATE_SRC}))(?![\w*]|[.-][A-Za-z0-9])`, "g");
		function refParts(text, idx, curTask) {
			const out = [];
			let last = 0;
			for (const m of text.matchAll(REF_RE)) {
				let ref;
				if (m[1] && m[2] && idx.gateIndex[m[1]]?.gates?.[m[2]]) ref = {
					kind: "gate",
					task: m[1],
					gate: m[2]
				};
				else if (m[3] && idx.askIndex[m[3]]) ref = {
					kind: "q",
					code: m[3]
				};
				else if (m[4] && curTask && idx.gateIndex[curTask]?.gates?.[m[4]]) ref = {
					kind: "gate",
					task: curTask,
					gate: m[4]
				};
				if (!ref) continue;
				if (m.index > last) out.push(text.slice(last, m.index));
				out.push({
					ref,
					text: m[0]
				});
				last = m.index + m[0].length;
			}
			if (last < text.length) out.push(text.slice(last));
			return out;
		}
		function linkRefs(text, idx, curTask) {
			return mapProse(text, (seg) => refParts(seg, idx, curTask).map((p) => typeof p === "string" ? p : p.ref.kind === "gate" ? `[${p.text}](dshm-gate/${p.ref.task}/${p.ref.gate})` : `[${p.text}](dshm-q/${p.ref.code})`).join(""));
		}
		function refTitle(ref, idx) {
			if (ref.kind === "gate") {
				const g = idx.gateIndex[ref.task]?.gates?.[ref.gate];
				return g ? `${ref.task}·${ref.gate} · ${g.title}（${g.status}）` : `${ref.task}·${ref.gate}`;
			}
			const a = idx.askIndex[ref.code];
			return a ? `${ref.code} · ${a.question}（${a.state === "answered" ? "已定" : "待定"}）` : ref.code;
		}
		const at = (e) => {
			const r = e?.currentTarget?.getBoundingClientRect?.();
			return r ? {
				x: r.left + 8,
				y: r.bottom - 6
			} : {
				x: e?.clientX ?? 40,
				y: e?.clientY ?? 120
			};
		};
		let card = null;
		const cardSubs = /* @__PURE__ */ new Set();
		const setCard = (c) => {
			card = c;
			cardSubs.forEach((f) => f());
		};
		function useCard() {
			return react.useSyncExternalStore((cb) => {
				cardSubs.add(cb);
				return () => {
					cardSubs.delete(cb);
				};
			}, () => card);
		}
		function openRefCard(ref, x = 40, y = 120) {
			if (ref.kind === "gate") openBoard(ref.task);
			else openBoard();
			setCard({
				ref,
				x,
				y,
				at: Date.now()
			});
		}
		function RefText({ text, nos, onNo, curTask }) {
			const b = useBoard();
			return h(react.Fragment, null, ...refParts(text, b, curTask).flatMap((part, i) => {
				if (typeof part !== "string") {
					const ref = part.ref;
					return [h("button", {
						key: `ref-${i}`,
						className: "dshm-ref",
						"data-ref": ref.kind === "gate" ? `${ref.task}/${ref.gate}` : ref.code,
						title: refTitle(ref, b),
						onClick: (e) => {
							e.stopPropagation();
							setCard({
								ref,
								...at(e),
								at: Date.now()
							});
						}
					}, part.text)];
				}
				if (!nos || !onNo) return [part];
				return inlineNoParts(part, nos).map((q, j) => {
					if (typeof q === "string") return q;
					const n = q.no;
					return h("button", {
						key: `no-${i}-${j}-${n}`,
						className: "dshm-nolink",
						"data-jump-no": n,
						onClick: () => onNo(n),
						title: `跳到 #${n}`
					}, `#${n}`);
				});
			}));
		}
		function RefCard({ sessions }) {
			const c = useCard();
			const b = useBoard();
			react.useEffect(() => {
				if (!c) return;
				const close = () => setCard(null);
				const onKey = (e) => {
					if (e.key === "Escape") close();
				};
				const onDown = (e) => {
					if (!e.target?.closest?.("[data-testid=dshm-ref-card],.dshm-ref")) close();
				};
				document.addEventListener("keydown", onKey);
				document.addEventListener("mousedown", onDown, true);
				window.addEventListener("scroll", close, true);
				const offNav = (() => {
					const f = () => close();
					navSubs.add(f);
					return () => {
						navSubs.delete(f);
					};
				})();
				return () => {
					document.removeEventListener("keydown", onKey);
					document.removeEventListener("mousedown", onDown, true);
					window.removeEventListener("scroll", close, true);
					offNav();
				};
			}, [c?.at]);
			if (!c) return null;
			const vw = typeof window !== "undefined" ? window.innerWidth : 400;
			const style = {
				left: Math.max(8, Math.min(c.x - 20, vw - 308)),
				top: Math.max(8, c.y + 14)
			};
			if (c.ref.kind === "gate") {
				const ref = c.ref;
				const t = b.gateIndex[ref.task];
				const g = t?.gates?.[ref.gate];
				if (!g) return null;
				const spec = t.spec;
				return h("div", {
					className: "dshm-card",
					"data-testid": "dshm-ref-card",
					role: "dialog",
					style
				}, h("div", { className: "dshm-card-h" }, h("b", null, `${ref.task}·${ref.gate}`), " ", g.title), h("div", { className: "dshm-meta" }, `${t.title}`), h("div", { style: { margin: "4px 0" } }, h("span", { className: `dshm-chip ${g.status === "已验收" ? "ok" : g.status === "打回" ? "bad" : g.status === "进行中" ? "wait" : "mute"}` }, g.status)), h("div", { className: "dshm-meta" }, `产物：${g.produces || "（验收时补）"}`), (g.outputs ?? []).length > 0 && h("div", { className: "dshm-prod" }, ...g.outputs.map((p) => h("button", {
					key: p,
					className: "dshm-link",
					"data-open-path": p,
					title: p,
					onClick: () => openPath(p, sessions, void 0, b.master)
				}, `${p.split("/").pop()} ↗`))), spec && h("div", { style: { marginTop: 6 } }, h("button", {
					className: "dshm-link",
					"data-card-spec": "1",
					onClick: () => openPath(spec, sessions, b.master, b.master),
					title: "宿主的预览不支持跳到某一节（G6-1 实测），这里只打开任务书"
				}, "看任务书 ↗")));
			}
			const ref = c.ref;
			const a = b.askIndex[ref.code];
			if (!a) return null;
			return h("div", {
				className: "dshm-card",
				"data-testid": "dshm-ref-card",
				role: "dialog",
				style
			}, h("div", { className: "dshm-card-h" }, h("b", null, ref.code), " ", a.question), h("div", { className: "dshm-meta" }, `任务 ${a.task} · 提出于 ${showTime(a.at)}`), h("div", { style: { marginTop: 4 } }, a.state === "answered" ? h("span", null, h("span", { className: "dshm-chip ok" }, "已定"), ` ${a.answer ?? ""}`) : h("span", { className: "dshm-chip wait" }, "待定")), h("div", { style: { marginTop: 6 } }, h("button", {
				className: "dshm-link",
				onClick: () => {
					setCard(null);
					setNav({
						view: "task",
						task: a.task
					});
				}
			}, `看任务 ${a.task} ↗`)));
		}
		var NotifyBatcher = class {
			windowMs;
			seen = /* @__PURE__ */ new Set();
			primed = false;
			pending = [];
			lastSent = -Infinity;
			constructor(windowMs = 6e4) {
				this.windowMs = windowMs;
			}
			feed(items, now) {
				for (const it of items) {
					if (this.seen.has(it.key)) continue;
					this.seen.add(it.key);
					if (this.primed) this.pending.push(it);
				}
				this.primed = true;
				return this.flush(now);
			}
			flush(now) {
				if (!this.pending.length || now - this.lastSent < this.windowMs) return void 0;
				const list = this.pending;
				this.pending = [];
				this.lastSent = now;
				const session = list.find((x) => x.session)?.session;
				return {
					title: list.length === 1 ? "总管看板" : `总管看板：${list.length} 件事`,
					body: list.slice(0, 5).map((x) => x.text).join("\n") + (list.length > 5 ? `\n……还有 ${list.length - 5} 件` : ""),
					...session ? { session } : {}
				};
			}
		};
		function notifyItems(data) {
			const out = [];
			for (const a of data?.asks ?? []) out.push({
				key: `ask:${a.id}`,
				text: `等你定 ${a.code ?? `#${a.id}`}（${a.task}）：${a.question}`
			});
			for (const t of data?.tasks ?? []) if (!t.closed && !(t.openAsks > 0) && NEEDS_YOU.has(t.state)) out.push({
				key: `task:${t.id}:${t.state}`,
				text: `${t.id} ${t.state}：${t.title}`
			});
			for (const w of data?.waiting ?? []) out.push({
				key: `wait:${w.session}:${w.since}`,
				text: `⏳ ${w.title} 等你${w.kind === "approval" ? "批准" : "回答"}：${w.label}`,
				session: w.session
			});
			return out;
		}
		let nav = { view: "list" };
		const navSubs = /* @__PURE__ */ new Set();
		const setNav = (n) => {
			nav = n;
			navSubs.forEach((f) => f());
		};
		function useNav() {
			return react.useSyncExternalStore((cb) => {
				navSubs.add(cb);
				return () => {
					navSubs.delete(cb);
				};
			}, () => nav);
		}
		let rootCtx;
		function openBoard(task) {
			if (task) setNav({
				view: "task",
				task
			});
			try {
				rootCtx?.sidebarRight?.openTab(BOARD_KIND);
			} catch (e) {
				console.warn("[dsh-master-dicklup] 打开看板失败", e);
			}
		}
		function enterProject(master) {
			setNav({ view: "list" });
			openSessionWith(master);
			setTimeout(() => openBoard(), 900);
		}
		function showOverview() {
			try {
				rootCtx?.layout?.selectPanel("dsh-master-dicklup");
			} catch (e) {
				console.warn("[dsh-master-dicklup] 回项目总览失败", e);
			}
		}
		function openSessionWith(sessionId, prompt) {
			const fill = () => {
				const binding = rootCtx?.sessions?.binding?.(sessionId);
				if (!binding) return false;
				try {
					rootCtx.get("conversation").input.requestDraftInitialization(binding, {
						prompt,
						whenDraftExists: "append"
					});
				} catch (e) {
					console.warn("[dsh-master-dicklup] 预填失败", e);
				}
				return true;
			};
			if (prompt && !fill()) setTimeout(fill, 800);
			try {
				rootCtx?.uiWorkspace?.openSession(sessionId);
			} catch (e) {
				console.warn("[dsh-master-dicklup] 打开会话失败", e);
			}
		}
		let notice = null;
		const noticeSubs = /* @__PURE__ */ new Set();
		const showNotice = (text) => {
			const at = Date.now();
			notice = {
				text,
				at
			};
			noticeSubs.forEach((f) => f());
			setTimeout(() => {
				if (notice?.at === at) {
					notice = null;
					noticeSubs.forEach((f) => f());
				}
			}, 4e3);
		};
		let undoBox = null;
		const undoSubs = /* @__PURE__ */ new Set();
		const showUndo = (text, undo, sid) => {
			const at = Date.now();
			undoBox = {
				text,
				undo,
				sid,
				at
			};
			undoSubs.forEach((f) => f());
			setTimeout(() => {
				if (undoBox?.at === at) {
					undoBox = null;
					undoSubs.forEach((f) => f());
				}
			}, 5e3);
		};
		const clearUndo = () => {
			undoBox = null;
			undoSubs.forEach((f) => f());
		};
		function useUndo() {
			return react.useSyncExternalStore((cb) => {
				undoSubs.add(cb);
				return () => {
					undoSubs.delete(cb);
				};
			}, () => undoBox);
		}
		const VIEW_ACT_TEXT = {
			hide: "已收起",
			unhide: "已取消收起",
			archive: "已归档",
			restore: "已恢复"
		};
		function useNotice() {
			return react.useSyncExternalStore((cb) => {
				noticeSubs.add(cb);
				return () => {
					noticeSubs.delete(cb);
				};
			}, () => notice);
		}
		let docsRoot = null;
		function openChecked(p, sessions, prefer, master = LEGACY_MASTER) {
			const base = (sessions.find((s) => s.id === prefer) ?? sessions.find((s) => s.id === master))?.cwd;
			const r = checkPath(p, [...sessions.map((s) => String(s.cwd ?? "")), ...docsRoot ? [docsRoot] : []], base);
			if (!r.ok) {
				showNotice(`没有打开「${p}」：${r.why}`);
				return;
			}
			openPath(r.abs, sessions, prefer, master);
		}
		function openPath(p, sessions, prefer, master = LEGACY_MASTER) {
			const under = (s) => p.startsWith(String(s.cwd ?? "").replace(/\/+$/, "") + "/");
			const owner = sessions.find((s) => s.id === prefer && under(s)) ?? sessions.find(under) ?? sessions.find((s) => s.id === master);
			if (!owner) return;
			try {
				rootCtx.get("uiWorkspace")?.openSession(owner.id);
			} catch {}
			setTimeout(() => {
				try {
					rootCtx.get("sidebarRight")?.openResource(fileAddress(owner.id, owner.cwd, p));
				} catch (e) {
					console.warn("[dsh-master-dicklup] 打开预览失败", e);
				}
			}, 700);
		}
		const CSS = `
.dshm{--dshm-run:#3b82f6;--dshm-wait:#d29922;--dshm-ok:#2da44e;--dshm-bad:#e5534b;--dshm-line:var(--dsw-alias-border-l3,#8883);--dshm-mute:var(--dsw-alias-label-secondary,#8b8b93);
  height:100%;display:flex;flex-direction:column;box-sizing:border-box;color:var(--dsw-alias-label-primary,inherit);font-size:13px;line-height:1.5;min-width:0;overflow:hidden}
.dshm *{box-sizing:border-box}
.dshm-hd{padding:10px 14px 6px;border-bottom:1px solid var(--dshm-line)}
.dshm-hd h2{font-size:15px;margin:0;font-weight:650;overflow-wrap:anywhere}
.dshm-meta{font-size:11px;color:var(--dshm-mute)}
.dshm-tools{display:flex;flex-wrap:nowrap;gap:6px;padding:8px 14px;border-bottom:1px solid var(--dshm-line);overflow-x:auto;scrollbar-width:none}
.dshm-tools::-webkit-scrollbar{display:none}
.dshm-tools.wrap{flex-wrap:wrap;overflow-x:visible}
.dshm-btn{flex:none;font:inherit;font-size:12px;padding:3px 9px;min-height:28px;border:1px solid var(--dshm-line);border-radius:6px;background:transparent;color:inherit;cursor:pointer;white-space:nowrap}
.dshm-btn:hover{background:var(--dsw-alias-interactive-bg-hover,#8882)}
.dshm-btn[aria-pressed=true]{background:var(--dshm-run);border-color:var(--dshm-run);color:#fff}
.dshm-member{display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap;max-width:100%}.dshm-member-model select{max-width:220px;text-overflow:ellipsis}
.dshm-btn.go{background:var(--dshm-ok);border-color:var(--dshm-ok);color:#fff}
.dshm-btn.no{border-color:var(--dshm-bad);color:var(--dshm-bad)}
.dshm-btn.primary{border-color:var(--dshm-run);color:var(--dsw-alias-label-link,#6ea8fe)}
.dshm-touch .dshm-btn{min-height:36px}
.dshm-body{flex:1;min-height:0;overflow:auto}
.dshm-grp{font-size:12px;font-weight:600;color:var(--dshm-mute);padding:10px 14px 4px}
.dshm-row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:2px 8px;padding:8px 14px 8px 11px;border-left:3px solid transparent;cursor:pointer;width:100%;text-align:left;background:transparent;border-top:0;border-right:0;border-bottom:0;color:inherit;font:inherit}
.dshm-row:hover{background:var(--dsw-alias-interactive-bg-hover,#8882)}
.dshm-row.need{border-left-color:var(--dshm-wait)}
.dshm-rowwrap{display:flex;align-items:stretch;flex-wrap:wrap}.dshm-rowact{border:0;background:none;color:var(--dshm-mute);cursor:pointer;padding:0 6px;font-size:12px;white-space:nowrap}.dshm-rowact:hover{color:inherit}.dshm-rowwrap>.dshm-row{flex:1;min-width:0}.dshm-focus{border:0;background:none;color:var(--dshm-mute);cursor:pointer;padding:0 12px;font-size:16px}.dshm-focus.on{color:var(--dshm-wait)}.dshm-grp-btn{display:block;width:100%;text-align:left;border:0;background:none;cursor:pointer;font:inherit;color:inherit}
.dshm-sb{padding:6px 14px 8px;border-bottom:1px solid var(--dshm-line);display:flex;flex-direction:column;gap:4px}.dshm-sb [data-live=running]{border-color:var(--dshm-run)}.dshm-sb .cnt-on{border-color:var(--dshm-wait);color:var(--dshm-wait)}.dshm-sb .cnt-bad{border-color:var(--dshm-bad);color:var(--dshm-bad)}.dshm-sb-info{white-space:nowrap}
.dshm-rid{font-weight:700;white-space:nowrap}.dshm-rt{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dshm-rm{grid-column:2/4;font-size:11px;color:var(--dshm-mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dshm-chip{display:inline-block;padding:0 7px;border-radius:9px;font-size:11px;color:#fff;white-space:nowrap;line-height:18px}
.dshm-chip.run{background:var(--dshm-run)}.dshm-chip.wait{background:var(--dshm-wait)}.dshm-chip.ok{background:var(--dshm-ok)}.dshm-chip.bad{background:var(--dshm-bad)}.dshm-chip.mute{background:#8889}
.dshm-gate{display:inline-block;font-size:10px;border:1px solid var(--dshm-line);border-radius:4px;padding:0 4px;margin-right:3px;color:var(--dshm-mute)}
.dshm-gate.passed{color:var(--dshm-ok);border-color:var(--dshm-ok)}.dshm-gate.current{color:var(--dshm-wait);border-color:var(--dshm-wait)}.dshm-gate.rejected{color:var(--dshm-bad);border-color:var(--dshm-bad)}
.dshm-prod{display:flex;flex-wrap:wrap;gap:4px 6px;margin-top:6px;align-items:center}
.dshm-prod .dshm-link{font-size:12px}
.dshm-ask{margin:6px 14px;border:1px dashed var(--dshm-wait);border-radius:8px;padding:8px 10px}
.dshm-acts{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
.dshm-ev{display:grid;grid-template-columns:44px minmax(0,1fr);gap:8px;padding:7px 14px;border-bottom:1px solid var(--dshm-line)}
.dshm-ev .t{color:var(--dshm-mute);font-size:11px;padding-top:1px}
.dshm-ev .k{font-size:11px;color:var(--dshm-mute);margin-right:6px}
.dshm-why{font-size:10px;color:var(--dshm-mute);border:1px solid var(--dshm-line);border-radius:4px;padding:0 4px;margin-right:6px;white-space:nowrap}
.dshm-link{color:var(--dsw-alias-label-link,#6ea8fe);cursor:pointer;background:none;border:0;padding:0;font:inherit;font-size:11px;white-space:nowrap}
.dshm-txt{overflow-wrap:anywhere;min-width:0}
.dshm-no{color:var(--dshm-mute);font-size:11px;margin-left:4px}
.dshm-wait{padding:6px 14px;border-bottom:1px solid var(--dshm-line);background:color-mix(in srgb,#d29922 18%,transparent)}
.dshm-wait-row{display:block;width:100%;text-align:left;background:none;border:0;color:inherit;font:inherit;font-size:12px;padding:3px 0;cursor:pointer;overflow-wrap:anywhere}
.dshm-nolink{color:var(--dsw-alias-label-link,#6ea8fe);cursor:pointer;background:none;border:0;padding:0;font:inherit}
.dshm-ev.flash{animation:dshm-flash 1.6s ease-out}
@keyframes dshm-flash{0%{background:color-mix(in srgb,#d29922 40%,transparent)}100%{background:transparent}}
.dshm-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.dshm-rowwrap.dshm-pending-hit,.dshm-ask.dshm-pending-hit{animation:dshm-pending-pulse 2s ease-out both;border-radius:8px}
@keyframes dshm-pending-pulse{0%,55%{outline:2px solid var(--dshm-run);outline-offset:-2px;background:color-mix(in srgb,#3b82f6 18%,transparent)}100%{outline:2px solid transparent;outline-offset:-2px;background:transparent}}
@media (prefers-reduced-motion: reduce){.dshm-rowwrap.dshm-pending-hit,.dshm-ask.dshm-pending-hit{animation:none;outline:2px solid var(--dshm-run);outline-offset:-2px}}
.dshm-full{margin-top:6px;border-left:2px solid var(--dshm-line);padding-left:10px;min-width:0;overflow-x:auto}
.dshm-part{margin:6px 0}
.dshm-part .who{font-size:11px;color:var(--dshm-mute)}
.dshm-foot{border-top:1px solid var(--dshm-line);padding:8px 14px;display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.dshm-err{color:var(--dshm-bad);font-size:12px;padding:4px 14px}
.dshm-pill{display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--dsw-alias-label-secondary,#8b8b93);border:1px solid var(--dsw-alias-border-l3,#8883);border-radius:6px;padding:0 6px;margin-top:6px;cursor:pointer;background:transparent;font-family:inherit}
.dshm-pill b{color:var(--dsw-alias-label-link,#6ea8fe);font-weight:600}
.dshm-taskref{display:inline-block;background:color-mix(in srgb,#3b82f6 22%,transparent);color:var(--dsw-alias-label-link,#6ea8fe);border-radius:6px;padding:0 5px;cursor:pointer}
.dshm-ref{color:var(--dsw-alias-label-link,#6ea8fe);cursor:pointer;background:none;border:0;padding:0;font:inherit;text-decoration:underline dotted;text-underline-offset:2px}
button.dshm-gate.dshm-ref{text-decoration:none;font-size:11px;padding:1px 5px;margin-bottom:3px}
.dshm-card{position:fixed;z-index:50;width:300px;max-width:calc(100vw - 16px);background:var(--dsw-alias-bg-elevated,var(--dsw-alias-bg-l1,#1c1c1f));color:inherit;border:1px solid var(--dshm-line);border-radius:10px;padding:10px 12px;box-shadow:0 8px 24px #0006;font-size:13px;line-height:1.5;overflow-wrap:anywhere}
.dshm-card-h{margin-bottom:2px}
.dshm-hbtn{font:inherit;font-size:12px;padding:1px 8px;min-height:24px;border:1px solid var(--dsw-alias-border-l3,#8883);border-radius:6px;background:transparent;color:inherit;cursor:pointer;white-space:nowrap}
.dshm-ov{padding:24px 24px 48px;max-width:1080px;margin:0 auto;min-height:0;height:100%;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--dshm-line) transparent;gap:10px}
.dshm-ov:focus-visible{outline:2px solid var(--dshm-run);outline-offset:-2px}
.dshm-ov-top{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px 12px}
.dshm-ov-hd{font-size:18px;margin:0;font-weight:650}
.dshm-ov-updated{font-size:12px;color:var(--dshm-mute);margin-left:auto}
.dshm-ov-totals{font-size:13px;color:var(--dshm-mute);overflow-wrap:anywhere}
.dshm-ov-filters{display:flex;flex-wrap:wrap;gap:6px}
.dshm-ov-filter{font:inherit;font-size:12px;padding:3px 10px;min-height:32px;border:1px solid var(--dshm-line);border-radius:999px;background:transparent;color:inherit;cursor:pointer}
.dshm-ov-filter[aria-pressed=true]{background:var(--dshm-run);border-color:var(--dshm-run);color:#fff}
.dshm-ov-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:12px}
.dshm-ov-card{display:flex;flex-direction:column;gap:6px;align-items:stretch;text-align:left;width:100%;min-height:96px;padding:12px 14px;border:1px solid var(--dshm-line);border-left:3px solid transparent;border-radius:10px;background:transparent;color:inherit;font:inherit;cursor:pointer;overflow-wrap:anywhere}
.dshm-ov-card:hover{background:var(--dsw-alias-interactive-bg-hover,#8882)}
.dshm-ov-card:focus-visible{outline:2px solid var(--dshm-run);outline-offset:2px}
.dshm-ov-card.need{border-left-color:var(--dshm-wait)}
.dshm-ov-card-hd{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.dshm-ov-name{font-weight:700;font-size:15px}
.dshm-ov-id{font-size:11px;color:var(--dshm-mute);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.dshm-ov-live{font-size:12px;color:var(--dshm-mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block}
.dshm-ov-live[data-live=running]{color:var(--dshm-run)}
.dshm-ov-goal{font-size:13px;overflow-wrap:anywhere}
.dshm-ov-goal.mute{color:var(--dshm-mute)}
.dshm-ov-chips{display:flex;flex-wrap:wrap;gap:4px}
.dshm-ov-chip{display:inline-block;padding:0 7px;border-radius:9px;font-size:11px;line-height:18px;background:var(--dsw-alias-bg-l2,#8882);white-space:nowrap}
.dshm-ov-chip[data-count=needTasks]{color:var(--dshm-wait);font-weight:600}
.dshm-ov-chip[data-count=askOpen]{color:var(--dshm-wait);font-weight:600}
.dshm-ov-chip[data-count=awaitReview],.dshm-ov-chip[data-count=masterHandling]{color:var(--dshm-mute)}
.dshm-ov-chip[data-count=active]{color:var(--dshm-run)}
.dshm-ov-chip[data-count=done]{color:var(--dshm-ok)}
.dshm-ov-line{font-size:12px;color:var(--dshm-mute);overflow-wrap:anywhere;line-height:1.45}
.dshm-ov-open{margin-top:auto;padding-top:4px;font-size:12px;color:var(--dsw-alias-label-link,#6ea8fe)}
.dshm-ov-legacy{font:inherit;font-size:12px;padding:8px 12px;min-height:36px;border:1px dashed var(--dshm-line);border-radius:8px;background:transparent;color:var(--dshm-mute);cursor:pointer;text-align:left}
.dshm-ov-legacy:hover{color:inherit}
.dshm-ov-stale{font-size:12px;color:var(--dshm-wait)}
.dshm-pulse{margin:8px 14px 0;padding:10px 12px;border:1px solid var(--dshm-line);border-radius:10px;background:color-mix(in srgb,var(--dshm-run) 6%,transparent);display:flex;flex-direction:column;gap:5px;font-size:12px}
.dshm-pulse-hd{display:flex;align-items:center;gap:6px}
.dshm-pulse-hd b{font-size:13px}
.dshm-pulse-goal{overflow-wrap:anywhere}
.dshm-pulse-counts{display:flex;flex-wrap:wrap;gap:4px}
.dshm-pulse-row{display:flex;align-items:baseline;gap:4px;flex-wrap:wrap;color:var(--dshm-mute);overflow-wrap:anywhere}
.dshm-pulse-row .dshm-link{font-size:12px;white-space:normal;text-align:left;overflow-wrap:anywhere}
.dshm-pulse details{margin:1px 0}
.dshm-pulse summary{cursor:pointer;color:var(--dsw-alias-label-link,#6ea8fe)}
.dshm-outcome{padding:6px 0 6px 8px;border-left:2px solid var(--dshm-line);margin:4px 0;display:flex;flex-direction:column;gap:3px}
.dshm-outcome-hd{font-size:12px;overflow-wrap:anywhere}
.dshm-outcome-summary{color:var(--dshm-mute);overflow-wrap:anywhere;white-space:pre-wrap}
.dshm-outcome-arts{display:flex;flex-wrap:wrap;gap:4px 8px}
.dshm-artifact{font:inherit;font-size:11px;padding:1px 6px;min-height:24px;border:1px solid var(--dshm-line);border-radius:6px;background:transparent;color:var(--dsw-alias-label-link,#6ea8fe);cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshm-artifact:hover{background:var(--dsw-alias-interactive-bg-hover,#8882)}
.dshm-pulse-ft{padding-top:2px}
.dshm-stream{margin:8px 14px 0;padding:10px 12px;border:1px solid var(--dshm-line);border-radius:10px;display:flex;flex-direction:column;gap:4px;font-size:12px}
.dshm-stream-hd{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap}
.dshm-stream-hd b{font-size:13px}
.dshm-stream-list{list-style:none;margin:0;padding:0}
.dshm-stream-item{display:flex;align-items:flex-start;gap:6px;border-top:1px solid var(--dshm-line);padding:4px 0}
.dshm-stream-main{flex:1;min-width:0;display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 6px;background:none;border:0;padding:0;color:inherit;font:inherit;font-size:12px;text-align:left;cursor:pointer}
.dshm-stream-main:hover .dshm-stream-who{text-decoration:underline}
.dshm-stream-time{color:var(--dshm-mute);font-size:11px;white-space:nowrap}
.dshm-stream-label{font-size:11px;border-radius:9px;line-height:18px;padding:0 7px;white-space:nowrap;background:var(--dsw-alias-bg-l2,#8882)}
.dshm-stream-label.k-report,.dshm-stream-label.k-dispatch{color:var(--dshm-run)}
.dshm-stream-label.k-review-pass,.dshm-stream-label.k-outcome,.dshm-stream-label.k-done{color:var(--dshm-ok)}
.dshm-stream-label.k-blocked,.dshm-stream-label.k-review-reject{color:var(--dshm-bad)}
.dshm-stream-label.k-ask,.dshm-stream-label.k-answer{color:var(--dshm-wait)}
.dshm-stream-who{overflow-wrap:anywhere;font-weight:600}
.dshm-stream-sum{flex-basis:100%;color:var(--dshm-mute);overflow-wrap:anywhere}
.dshm-stream-session{flex:none;padding-top:2px}
.dshm-psearch{margin:8px 14px 0;padding:10px 12px;border:1px dashed var(--dshm-line);border-radius:10px;display:flex;flex-direction:column;gap:4px;font-size:12px}
.dshm-psearch-hd b{font-size:13px}
.dshm-psearch-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.dshm-psearch-in{flex:1 1 200px;min-width:0;font:inherit;font-size:12px;padding:3px 8px;min-height:30px;border:1px solid var(--dshm-line);border-radius:6px;background:transparent;color:inherit}
.dshm-psearch-group{display:flex;flex-direction:column;gap:2px;margin-top:2px}
.dshm-psearch-label{font-size:11px;font-weight:600;color:var(--dshm-mute)}
.dshm-psearch-hit{display:block;width:100%;text-align:left;background:transparent;border:0;border-top:1px solid var(--dshm-line);padding:5px 2px;color:inherit;font:inherit;font-size:12px;cursor:pointer;overflow-wrap:anywhere}
.dshm-psearch-hit:hover{background:var(--dsw-alias-interactive-bg-hover,#8882)}
.dshm-psearch-hit-hd{font-weight:600}
.dshm-psearch-ex{color:var(--dshm-mute)}
.dshm-badge{display:inline-block;margin-left:6px;padding:0 6px;border-radius:999px;border:1px solid var(--dshm-line);font-size:11px;font-weight:500;line-height:1.7;white-space:normal;vertical-align:baseline}
.dshm-badge.ok{color:var(--dsw-alias-color-success,#1a7f37);border-color:color-mix(in srgb,var(--dsw-alias-color-success,#1a7f37) 55%,transparent);background:color-mix(in srgb,var(--dsw-alias-color-success,#1a7f37) 12%,transparent)}
.dshm-badge.amber{color:var(--dsw-alias-color-warning,#9a6700);border-color:color-mix(in srgb,var(--dsw-alias-color-warning,#9a6700) 55%,transparent);background:color-mix(in srgb,var(--dsw-alias-color-warning,#9a6700) 12%,transparent)}
.dshm-badge.neutral{color:var(--dshm-mute);background:color-mix(in srgb,var(--dshm-mute) 10%,transparent)}
.dshm-rejections{margin-top:6px}
.dshm-rejection{display:inline-block;margin-right:8px;color:var(--dsw-alias-color-warning,#9a6700)}
@media (max-width:640px){.dshm-ov{padding:16px 12px 36px}.dshm-touch .dshm-ov-card{min-height:44px}.dshm-touch .dshm-ov-filter,.dshm-touch .dshm-artifact{min-height:44px}}
`;
		function ensureStyle() {
			if (typeof document === "undefined" || document.getElementById("dsh-master-dicklup-panel-css")) return;
			const s = document.createElement("style");
			s.id = "dsh-master-dicklup-panel-css";
			s.textContent = CSS;
			document.head.appendChild(s);
		}
		function usePoll(fn, deps, ms = 5e3) {
			const [data, setData] = react.useState();
			const [error, setError] = react.useState();
			const [locked, setLocked] = react.useState();
			const [tick, setTick] = react.useState(0);
			react.useEffect(() => {
				let alive = true;
				const run = () => fn().then((v) => {
					if (alive) {
						setData(v);
						setError(void 0);
						setLocked(void 0);
					}
				}).catch((e) => {
					if (alive) {
						setError(String(e.message ?? e));
						setLocked(e?.locked);
					}
				});
				run();
				const t = setInterval(run, ms);
				return () => {
					alive = false;
					clearInterval(t);
				};
			}, [...deps, tick]);
			return {
				data,
				error,
				locked,
				reload: () => setTick((x) => x + 1)
			};
		}
		function LockedBanner({ info, onDone }) {
			const [msg, setMsg] = react.useState();
			const [busy, setBusy] = react.useState(false);
			const takeover = async () => {
				if (!window.confirm(`确认没有别的 DSH 在用这个状态目录吗？\n\n接管会删掉 ${info.lockFile}，然后重新加载 dsh-master-dicklup。两个 DSH 同时写同一个状态目录会弄坏数据。`)) return;
				setBusy(true);
				try {
					const r = await postJson("/api/dsh-master-dicklup/action", {
						action: "takeover",
						confirm: true
					});
					setMsg(r.message);
					setTimeout(onDone, 4e3);
				} catch (e) {
					setMsg(String(e?.message ?? e));
				} finally {
					setBusy(false);
				}
			};
			return h("div", {
				className: "dshm-err",
				"data-testid": "dshm-locked",
				role: "alert"
			}, h("div", null, info.error), h("div", { style: { marginTop: 8 } }, h("button", {
				className: "dshm-btn",
				"data-testid": "dshm-takeover",
				disabled: busy,
				onClick: takeover
			}, "接管")), msg && h("div", {
				"data-testid": "dshm-takeover-msg",
				style: { marginTop: 6 }
			}, msg));
		}
		function Md({ text, sessions, prefer, nos, onNo, curTask }) {
			const b = useBoard();
			text = escapeIntrawordStars(linkRefs(nos?.size ? linkItemNos(text, nos) : text, b, curTask));
			let P;
			try {
				P = require("@deepseek-ai/dsh-client-ui-primitives");
			} catch {
				P = void 0;
			}
			if (!P?.MarkdownText) return h("div", { style: { whiteSpace: "pre-wrap" } }, text);
			const body = h(P.MarkdownText, { text });
			if (!P.MarkdownDelegateProvider) return body;
			return h(P.MarkdownDelegateProvider, {
				openFile: (x) => {
					const p = typeof x === "string" ? x : x?.path ?? x?.target;
					if (typeof p !== "string") return;
					const m = /^dshm-item\/(\d+)$/.exec(p);
					if (m) {
						const n = Number(m[1]);
						onNo?.(n);
						return;
					}
					const g = /^dshm-gate\/([^/]+)\/([^/]+)$/.exec(p);
					if (g) {
						const ref = {
							kind: "gate",
							task: g[1],
							gate: g[2]
						};
						setCard({
							ref,
							x: 60,
							y: 160,
							at: Date.now()
						});
						return;
					}
					const q = /^dshm-q\/(Q\d{4}-\d{1,3})$/.exec(p);
					if (q) {
						const ref = {
							kind: "q",
							code: q[1]
						};
						setCard({
							ref,
							x: 60,
							y: 160,
							at: Date.now()
						});
						return;
					}
					openChecked(p, sessions, prefer, b.master);
				},
				openExternalLink: (u) => {
					if (/^https:\/\//.test(u)) window.open(u, "_blank", "noopener,noreferrer");
					else showNotice(`只打开 https 链接：${u}`);
				},
				children: body
			});
		}
		const NOTIFY_PREF = "dsh-master-dicklup.notify";
		const readPref = () => {
			try {
				return localStorage.getItem(NOTIFY_PREF) === "1";
			} catch {
				return false;
			}
		};
		const writePref = (v) => {
			try {
				localStorage.setItem(NOTIFY_PREF, v ? "1" : "0");
			} catch {}
		};
		function useNotify(data) {
			const supported = typeof window !== "undefined" && "Notification" in window;
			const [on, setOn] = react.useState(() => supported && readPref() && window.Notification.permission === "granted");
			const batcher = react.useRef(new NotifyBatcher());
			const fire = (msg) => {
				if (!msg || !on) return;
				try {
					const n = new window.Notification(msg.title, {
						body: msg.body,
						tag: "dsh-master-dicklup"
					});
					const sid = msg.session;
					if (sid) n.onclick = () => {
						try {
							window.focus();
						} catch {}
						openSessionWith(sid);
						try {
							n.close();
						} catch {}
					};
				} catch {}
			};
			react.useEffect(() => {
				if (data) fire(batcher.current.feed(notifyItems(data), Date.now()));
			}, [data, on]);
			react.useEffect(() => {
				if (!on) return;
				const t = setInterval(() => fire(batcher.current.flush(Date.now())), 1e4);
				return () => clearInterval(t);
			}, [on]);
			const toggle = async () => {
				if (!supported) return;
				if (on) {
					setOn(false);
					writePref(false);
					return;
				}
				const ok = await window.Notification.requestPermission().catch(() => "denied") === "granted";
				setOn(ok);
				writePref(ok);
			};
			return {
				on,
				toggle,
				supported
			};
		}
		function Board({ sessionId }) {
			ensureStyle();
			const n = useNav();
			const [archived, setArchived] = react.useState(false);
			const [hiddenView, setHiddenView] = react.useState(false);
			const undo = useUndo();
			const [mine, setMine] = react.useState(false);
			const [q, setQ] = react.useState("");
			const [fState, setFState] = react.useState("");
			const [fOwner, setFOwner] = react.useState("");
			const bodyRef = react.useRef(null);
			const jumpSeqRef = react.useRef(0);
			const [pendingJump, setPendingJump] = react.useState(null);
			const [jumpNotice, setJumpNotice] = react.useState("");
			const viewName = archived ? "archived" : hiddenView ? "hidden" : "active";
			const st = usePoll(() => getJson(withSession(`/api/dsh-master-dicklup/state?view=${viewName}`, sessionId)), [viewName, sessionId]);
			const notify = useNotify(st.data);
			const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
			const sessions = st.data?.sessions ?? [];
			if (st.data?.docsRoot) docsRoot = st.data.docsRoot;
			const note = useNotice();
			const needCount = (st.data?.tasks ?? []).filter(needsYou).length;
			const goPending = () => {
				setArchived(false);
				setHiddenView(false);
				setNav({ view: "list" });
				setQ("");
				setFState("");
				setFOwner("");
				setMine(true);
				setJumpNotice("");
				jumpSeqRef.current += 1;
				setPendingJump({ seq: jumpSeqRef.current });
			};
			const finishJump = (seq) => setPendingJump((j) => j && j.seq === seq ? null : j);
			const cancelJump = () => setPendingJump(null);
			const [pauseErr, setPauseErr] = react.useState();
			const togglePause = async () => {
				setPauseErr(void 0);
				try {
					await postJson(withSession("/api/dsh-master-dicklup/action", sessionId), { action: st.data?.paused ? "resume" : "pause" });
					st.reload();
				} catch (e) {
					setPauseErr(e.message);
				}
			};
			const master = st.data?.master ?? LEGACY_MASTER;
			const viewerRole = sessionId ? sessions.find((s) => s.id === sessionId)?.role : void 0;
			const roleNote = viewerRoleNote(sessions, {
				sid: sessionId,
				master,
				role: viewerRole
			}, st.data?.handover);
			const bctx = react.useMemo(() => ({
				sid: sessionId,
				master,
				project: st.data?.project ?? null,
				gateIndex: st.data?.gateIndex ?? {},
				askIndex: st.data?.askIndex ?? {},
				readonly: !!st.data?.archived
			}), [sessionId, st.data]);
			if (st.data) lastRefs = {
				gateIndex: bctx.gateIndex,
				askIndex: bctx.askIndex
			};
			const unitKey = st.data ? st.data.project?.id ?? "" : void 0;
			react.useEffect(() => {
				if (unitKey === void 0) return;
				if (lastUnitKey !== void 0 && lastUnitKey !== unitKey) {
					setCard(null);
					if (nav.view === "task") setNav({ view: "list" });
				}
				lastUnitKey = unitKey;
			}, [unitKey]);
			react.useEffect(() => {
				if (!pendingJump) return;
				if (!mine || archived || hiddenView || n.view !== "list" || q || fState || fOwner) setPendingJump(null);
			}, [
				pendingJump,
				mine,
				archived,
				hiddenView,
				n.view,
				q,
				fState,
				fOwner
			]);
			return h(BoardCtx.Provider, { value: bctx }, h("div", {
				className: `dshm${touch ? " dshm-touch" : ""}`,
				"data-testid": "dsh-master-dicklup-board",
				...st.data?.project ? { "data-project": st.data.project.id } : {}
			}, h(RefCard, { sessions }), st.data?.notOpened && h("div", {
				className: "dshm-wait",
				"data-testid": "dshm-not-opened"
			}, h("div", null, "这个工作区还没开张：在这个工作区新建会话，预设选「迪乐普总管」，就会开张成一个项目。下面是旧的看板。"), (st.data.projects ?? []).length > 0 && h("div", { style: { marginTop: 4 } }, "已开张的项目：", ...st.data.projects.map((p) => {
				const m = p.master;
				return h("button", {
					key: p.id,
					className: "dshm-link",
					style: { marginLeft: 6 },
					onClick: () => openSessionWith(m)
				}, `${p.id} ↗`);
			}))), st.data?.paused && h("div", {
				className: "dshm-wait",
				"data-testid": "dshm-paused",
				role: "status"
			}, `项目已暂停 · ${showTime(st.data.paused.at)}${st.data.paused.by === "user" ? "" : ` · ${st.data.paused.by} 暂停的`}${st.data.paused.reason ? ` · ${st.data.paused.reason}` : ""}：不跑定时巡检，成员一轮结束没回报也不提醒总管；你直接找总管照常干活。要恢复点上面的「恢复」。`), pauseErr && h("div", {
				className: "dshm-err",
				role: "alert"
			}, pauseErr), st.data?.archived && h("div", {
				className: "dshm-wait",
				"data-testid": "dshm-archived"
			}, `旧单元已存档（只读）${st.data.archived.at ? ` · ${showTime(st.data.archived.at)}` : ""}：这里的任务只能看，不再投递、不再提醒；新的工作在项目里做。`), note && h("div", {
				className: "dshm-err",
				"data-testid": "dshm-notice",
				role: "status"
			}, note.text), st.data?.handover?.offerId && h(HandoverCard, {
				hv: st.data.handover,
				sid: sessionId,
				master,
				role: viewerRole,
				onChanged: st.reload
			}), undo && h("div", {
				className: "dshm-wait",
				"data-testid": "dshm-undo",
				role: "status"
			}, `${undo.text} `, h("button", {
				className: "dshm-link",
				"data-testid": "dshm-undo-btn",
				onClick: async () => {
					const u = undo;
					clearUndo();
					try {
						await postJson(withSession("/api/dsh-master-dicklup/action", u.sid ?? sessionId), u.undo);
					} catch {}
					st.reload();
				}
			}, "撤销")), (st.data?.waiting ?? []).length > 0 && h("div", {
				className: "dshm-wait",
				"data-testid": "dshm-waiting",
				role: "status"
			}, ...st.data.waiting.map((w) => {
				const sid = w.session;
				return h("button", {
					key: `${sid}-${w.since}`,
					className: "dshm-wait-row",
					"data-wait-session": sid,
					onClick: () => openSessionWith(sid),
					title: "去那个会话里点"
				}, `⏳ ${w.title} 等你${w.kind === "approval" ? "批准" : "回答"} ${w.minutes} 分钟${w.label ? `：${w.label}` : ""} · 去处理 ↗`);
			})), n.view === "task" ? h(TaskView, {
				task: n.task,
				sessions,
				now: st.data?.now,
				onChanged: st.reload
			}) : h(react.Fragment, null, h("div", { className: "dshm-hd" }, h("h2", null, "总管看板"), h("div", {
				className: "dshm-meta",
				"data-testid": "dshm-board-meta"
			}, st.data ? `${st.data.project ? `项目 ${st.data.project.id} · ` : ""}总管 ${{
				running: "忙",
				idle: "空闲",
				cold: "未加载"
			}[sessions.find((s) => s.id === master)?.live] ?? "—"} · 北京时间 ${showTime(st.data.now)} · ${sessions.filter((s) => s.role === "exec" && s.status !== "closed").length} 个${st.data.project ? "成员" : "执行会话"}${roleNote}` : "加载中…")), st.data?.statusBar && h(StatusBar, {
				sb: st.data.statusBar,
				now: st.data.now,
				waiting: st.data.waiting ?? [],
				tasks: st.data.tasks ?? [],
				sessions,
				sid: sessionId,
				onChanged: st.reload,
				onAsks: goPending,
				onTask: (task) => setNav({
					view: "task",
					task
				})
			}), st.data && ((st.data.digest ?? []).length || (st.data.heldAsks ?? []).length || (st.data.answeredPending ?? []).length) && h(TriagePanel, {
				data: st.data,
				onChanged: st.reload
			}), h("div", {
				className: "dshm-tools wrap",
				"data-testid": "dshm-board-tools",
				role: "toolbar"
			}, !bctx.readonly && h("button", {
				className: "dshm-btn go",
				onClick: () => openSessionWith(master, "新任务："),
				title: "打开总管会话并预填「新任务：」，标题由总管起"
			}, "＋ 新任务"), !bctx.readonly && st.data?.project && h("button", {
				className: "dshm-btn",
				"data-testid": "dshm-pause",
				"aria-pressed": !!st.data?.paused,
				onClick: togglePause,
				title: st.data?.paused ? "恢复：重建定时巡检保底，提醒照常" : "暂停：删掉定时巡检保底、成员一轮结束不提醒总管；总管的工具和派活照常"
			}, st.data?.paused ? "恢复" : "暂停总管"), h("button", {
				className: "dshm-btn",
				"aria-pressed": n.view === "list" && !archived && !hiddenView,
				onClick: () => {
					setArchived(false);
					setHiddenView(false);
					setNav({ view: "list" });
				}
			}, "近 7 天"), h("button", {
				className: "dshm-btn",
				"aria-pressed": mine,
				onClick: () => setMine((x) => !x)
			}, `只看等我（${needCount}）`), h("button", {
				className: "dshm-btn",
				"aria-pressed": archived,
				onClick: () => {
					setArchived((x) => !x);
					setHiddenView(false);
					setNav({ view: "list" });
				}
			}, "已归档"), h("button", {
				className: "dshm-btn",
				"data-testid": "dshm-view-hidden",
				"aria-pressed": hiddenView,
				onClick: () => {
					setHiddenView((x) => !x);
					setArchived(false);
					setNav({ view: "list" });
				}
			}, `已收起（${st.data?.hiddenCount ?? 0}）`), h("button", {
				className: "dshm-btn",
				"data-testid": "dshm-view-sessions",
				"aria-pressed": n.view === "sessions",
				title: "每个会话的状态、手上的任务、在用的模型（可换）",
				onClick: () => setNav({ view: "sessions" })
			}, `会话与模型（${sessions.length}）`), notify.supported && h("button", {
				className: "dshm-btn",
				"aria-pressed": notify.on,
				onClick: notify.toggle,
				title: "有等你定或需要你处理的任务时提醒（60 秒内合并成一条）"
			}, notify.on ? "通知：开" : "通知：关")), st.locked ? h(LockedBanner, {
				info: st.locked,
				onDone: st.reload
			}) : st.error && h("div", { className: "dshm-err" }, st.error), h("div", {
				className: "dshm-body",
				ref: bodyRef
			}, n.view === "sessions" ? h(SessionsList, {
				sessions,
				now: st.data?.now,
				unenrolled: st.data?.unenrolled ?? [],
				handover: st.data?.handover,
				onChanged: st.reload
			}) : h(react.Fragment, null, st.data?.pulse && h(ProjectPulsePanel, {
				pulse: st.data.pulse,
				sessions,
				now: st.data.now,
				onAsks: goPending,
				onTask: (task) => setNav({
					view: "task",
					task
				}),
				onHome: showOverview
			}), st.data?.project && h(ProjectStreamPanel, {
				stream: st.data.stream,
				error: st.data.streamError,
				stale: !!st.error,
				now: st.data.now,
				onTask: (task) => setNav({
					view: "task",
					task
				})
			}), st.data?.project && h(ProjectSearchPanel, {
				sessionId,
				onTask: (task) => setNav({
					view: "task",
					task
				})
			}), h(SearchBar, {
				tasks: st.data?.tasks ?? [],
				q,
				setQ,
				fState,
				setFState,
				fOwner,
				setFOwner
			}), h(TaskList, {
				data: st.data && (q || fState || fOwner) ? {
					...st.data,
					tasks: matchTasks(st.data.tasks ?? [], q, {
						state: fState,
						owner: fOwner
					})
				} : st.data,
				mine,
				archived,
				view: viewName,
				onChanged: st.reload,
				jump: pendingJump,
				filtersActive: !!(q || fState || fOwner),
				bodyRef,
				onJumpDone: finishJump,
				onJumpCancel: cancelJump,
				onJumpNotice: setJumpNotice
			}), h(Unenrolled, {
				list: st.data?.unenrolled ?? [],
				now: st.data?.now
			})))), h("div", {
				className: "dshm-sr",
				role: "status",
				"aria-live": "polite",
				"aria-atomic": "true",
				"data-testid": "dshm-pending-status"
			}, jumpNotice)));
		}
		function SearchBar({ tasks, q, setQ, fState, setFState, fOwner, setFOwner }) {
			const opt = filterOptions(tasks);
			const shown = q || fState || fOwner ? matchTasks(tasks, q, {
				state: fState,
				owner: fOwner
			}).length : tasks.length;
			const sel = (testid, label, v, set, list) => h("select", {
				className: "dshm-btn",
				"data-testid": testid,
				"aria-label": label,
				value: v,
				onChange: (e) => set(e.target.value)
			}, h("option", { value: "" }, `${label}：全部`), ...list.map((x) => h("option", {
				key: x,
				value: x
			}, x)));
			return h("div", {
				className: "dshm-tools wrap",
				"data-testid": "dshm-search",
				role: "search"
			}, h("input", {
				className: "dshm-btn",
				"data-testid": "dshm-search-q",
				type: "search",
				placeholder: "搜索：编号 / 标题 / 负责 / 回报",
				value: q,
				style: {
					minWidth: 160,
					flex: "1 1 160px"
				},
				onChange: (e) => setQ(e.target.value),
				onKeyDown: (e) => {
					if (e.key === "Escape") setQ("");
				}
			}), sel("dshm-filter-state", "状态", fState, setFState, opt.states), sel("dshm-filter-owner", "负责", fOwner, setFOwner, opt.owners), (q || fState || fOwner) && h("span", {
				className: "dshm-meta",
				"data-testid": "dshm-search-count"
			}, `显示 ${shown} / ${tasks.length} 个 `, h("button", {
				className: "dshm-link",
				onClick: () => {
					setQ("");
					setFState("");
					setFOwner("");
				}
			}, "清除")));
		}
		function StatusBar({ sb, now, waiting, sessions, sid, onChanged, onAsks, onTask }) {
			const models = usePoll(() => sb.members.length ? getJson(withSession("/api/dsh-master-dicklup/models", sid)) : Promise.resolve(void 0), [sid, sb.members.length > 0], 3e4);
			const usage = usePoll(() => getJson(withSession("/api/dsh-master-dicklup/usage", sid)), [sid], 3e4);
			const total = usage.data?.supported ? usage.data.total : void 0;
			const live = (x) => ({
				running: "忙",
				idle: "空闲",
				cold: "未加载"
			})[x] ?? "—";
			const count = (key, label, n, onClick, bad = false, title) => h("button", {
				key,
				className: `dshm-btn${n ? bad ? " cnt-bad" : " cnt-on" : ""}`,
				"data-count": key,
				"data-n": n,
				...bad && n ? { "data-overdue": "1" } : {},
				...title ? { title } : {},
				disabled: !n || !onClick,
				onClick
			}, `${label} ${n}`);
			return h("div", {
				className: "dshm-sb",
				"data-testid": "dshm-status-bar",
				role: "status"
			}, h("div", {
				className: "dshm-meta",
				"data-testid": "dshm-sb-master",
				"data-live": sb.master.live
			}, `总管 ${live(sb.master.live)}`, sb.master.doing ? ` · ${sb.master.live === "running" ? "正在" : "上一步"}：${sb.master.doing}${sb.master.doingAt ? `（${showTime(sb.master.doingAt, now)}）` : ""}` : "", h("span", { "data-testid": "dshm-sb-next" }, ` · 下次保底 ${sb.nextSchedule ? showTime(sb.nextSchedule, now) : "—"}`), sb.nextReminder ? h("span", {
				"data-testid": "dshm-sb-reminder",
				title: sb.nextReminder.text
			}, ` · 下次提醒 ${showTime(sb.nextReminder.at, now)}`) : null, total?.calls ? h("span", {
				"data-testid": "dshm-sb-cost",
				title: `本项目合计：${usageText(total, usage.data.currency)}（明细在「会话与模型」页）`
			}, total.cost !== void 0 ? ` · 已花约 ${money(total.cost, usage.data.currency)}${total.unpriced?.length ? "（另有没配单价的）" : ""}` : ` · 已用 ${tokens(total.inputTokens + total.cacheReadTokens + total.cacheWriteTokens + total.outputTokens)} token（没配单价）`) : null), h("div", {
				className: "dshm-tools wrap",
				"data-testid": "dshm-sb-counts"
			}, count("asks", "等你定", sb.counts.asks, onAsks, !!sb.counts.asksOverdue, sb.counts.asksOldestMin != null ? `最早一件已挂 ${sb.counts.asksOldestMin >= 120 ? `${Math.floor(sb.counts.asksOldestMin / 60)} 小时` : `${sb.counts.asksOldestMin} 分钟`}${sb.counts.asksOverdue ? "，超过 2 小时" : ""}` : void 0), count("waiting", "等你点", sb.counts.waiting, waiting[0] ? () => openSessionWith(waiting[0].session) : void 0), count("held", "遗留待定", sb.counts.heldAsks ?? 0, void 0, false, "原任务已结案或问题已不在有效作用域；不算有效等你定、不挡归档"), count("quiet", "静默发现", sb.counts.quiet ?? 0, void 0, false, "低优先级发现，只记录在看板，不叫醒总管"), (sb.counts.awaitReview ?? 0) > 0 && h("span", {
				key: "awaitReview",
				className: "dshm-meta dshm-sb-info",
				"data-count": "awaitReview",
				"data-n": sb.counts.awaitReview,
				title: "等总管验收，不需要你操作"
			}, `待总管验收 ${sb.counts.awaitReview}`), (sb.counts.masterHandling ?? 0) > 0 && h("span", {
				key: "masterHandling",
				className: "dshm-meta dshm-sb-info",
				"data-count": "masterHandling",
				"data-n": sb.counts.masterHandling,
				title: "等在总管处处理，不需要你操作"
			}, `待总管处理 ${sb.counts.masterHandling}`)), sb.members.length > 0 && h("div", {
				className: "dshm-tools wrap",
				"data-testid": "dshm-sb-members"
			}, ...sb.members.map((m) => {
				const s = sessions.find((x) => x.id === m.id);
				const lv = m.liveness;
				return h("span", {
					key: m.id,
					className: "dshm-member",
					"data-member-wrap": m.id
				}, h("button", {
					className: "dshm-btn",
					"data-member": m.id,
					"data-live": m.live,
					onClick: () => openSessionWith(m.id),
					title: m.title
				}, `${m.id} ${live(m.live)}${m.tasks.length ? ` · ${m.tasks.map((t) => `${t.id}${t.gate ? `/${t.gate}` : ""}${t.state === "受阻" ? "（受阻）" : ""}`).join("、")}` : " · 没活"}`), lv && h("span", {
					className: "dshm-meta",
					"data-liveness": lv.verdict,
					title: lv.note ?? ""
				}, {
					working: "干活中",
					"tool-running-quiet": "工具运行中",
					"stalled-idle": "一轮结束未回报",
					"waiting-user": "等你处理",
					unknown: "无本轮信号"
				}[lv.verdict] ?? lv.verdict), s ? h(ModelLine, {
					s,
					models: models.data,
					sid,
					compact: true,
					onChanged: () => {
						onChanged?.();
						models.reload();
					}
				}) : null);
			})));
		}
		function HandoverCard({ hv, sid, master, role, onChanged }) {
			const [err, setErr] = react.useState();
			const [busy, setBusy] = react.useState(false);
			const [tick, setTick] = react.useState(0);
			const postingRef = react.useRef(false);
			const storage = (() => {
				try {
					return typeof localStorage !== "undefined" ? localStorage : void 0;
				} catch {
					return;
				}
			})();
			const dismissed = react.useMemo(() => isHandoverDismissed(hv, storage), [
				hv?.offerId,
				hv?.state,
				tick
			]);
			const m = handoverCardModel(hv, {
				sid,
				master,
				role
			}, dismissed);
			const post = async (body) => {
				if (postingRef.current) return;
				postingRef.current = true;
				setErr(void 0);
				setBusy(true);
				try {
					await postJson(withSession("/api/dsh-master-dicklup/action", sid), body);
					onChanged?.();
				} catch (e) {
					setErr(e.message);
				} finally {
					postingRef.current = false;
					setBusy(false);
				}
			};
			const confirm = async () => {
				if (!(typeof window !== "undefined" && typeof window.confirm === "function" ? window.confirm(`确认把项目 ${hv.fromSession ? "" : ""}的总管交给候选会话 ${hv.successor}？\n确认后先排空在途投递/工具再原子切换；提交后你（旧总管）只读，不能撤回。`) : true)) return;
				await post({
					action: "handover_confirm",
					offerId: hv.offerId,
					expectedEpoch: hv.fromEpoch,
					successorSession: hv.successor,
					confirm: true
				});
			};
			const cancel = async () => {
				if (!(typeof window !== "undefined" && typeof window.confirm === "function" ? window.confirm("取消这次尚未提交的总管交接？候选会话会被释放，你继续当总管。") : true)) return;
				await post({
					action: "handover_cancel",
					offerId: hv.offerId,
					reason: "用户在总管看板取消交接"
				});
			};
			const dismiss = () => {
				dismissHandover(hv, storage);
				setTick((x) => x + 1);
			};
			const copyPath = async () => {
				try {
					await navigator.clipboard.writeText(String(hv.packagePath ?? ""));
				} catch {}
			};
			if (!m.visible) return null;
			const expiry = m.expiresAt && (hv.state === "prepared" || hv.state === "draining") ? ` · 有效期至 ${showTime(m.expiresAt)}` : "";
			return h("div", {
				className: "dshm-wait",
				"data-testid": "dshm-handover",
				"data-state": hv.state,
				"data-kind": m.kind,
				"data-viewer": m.viewerKind,
				role: "status"
			}, h("div", null, h("b", null, "总管交接"), ` · ${m.title}${m.meta ? ` · ${m.meta}` : ""}${expiry}`), m.guidance && h("div", { className: "dshm-meta" }, m.guidance), m.canDismiss && h("button", {
				className: "dshm-link",
				"data-testid": "dshm-handover-dismiss",
				onClick: dismiss
			}, "知道了，收起"), m.packagePath && h("details", {
				"data-testid": "dshm-handover-details",
				className: "dshm-meta",
				style: { marginTop: 4 }
			}, h("summary", { style: { cursor: "pointer" } }, m.detailsLabel), h("div", { className: "dshm-meta" }, "交接包（只读参考）：", h("code", null, m.packagePath), " ", h("button", {
				className: "dshm-link",
				"data-testid": "dshm-handover-copy",
				onClick: copyPath
			}, "复制路径"))), m.message && h("div", {
				className: m.degraded ? "dshm-err" : "dshm-meta",
				"data-testid": "dshm-handover-msg"
			}, m.message), m.canReplay && h("button", {
				className: "dshm-btn",
				"data-testid": "dshm-handover-replay",
				disabled: busy,
				title: "已提交的交接不会回滚；只重新执行未完成的投递/巡检对账/看板刷新",
				onClick: () => post({
					action: "handover_replay",
					offerId: hv.offerId
				})
			}, "重放未完成对账"), (m.canConfirm || m.canCancel || m.canRefresh) && h("div", {
				className: "dshm-tools wrap",
				style: { marginTop: 4 }
			}, m.canConfirm && h("button", {
				className: "dshm-btn go",
				"data-testid": "dshm-handover-confirm",
				disabled: busy,
				title: "冻结旧总管写入并排空后交接",
				onClick: confirm
			}, "确认交接给候选"), m.canRefresh && h("button", {
				className: "dshm-btn",
				"data-testid": "dshm-handover-refresh",
				disabled: busy,
				onClick: () => onChanged?.()
			}, "刷新排空进度"), m.canCancel && h("button", {
				className: "dshm-btn",
				"data-testid": "dshm-handover-cancel",
				disabled: busy,
				onClick: cancel
			}, "取消交接")), err && h("div", {
				className: "dshm-err",
				"data-testid": "dshm-handover-err",
				role: "alert"
			}, err));
		}
		function TriagePanel({ data, onChanged }) {
			const digest = data.digest ?? [];
			const held = data.heldAsks ?? [];
			const answered = data.answeredPending ?? [];
			return h("details", {
				className: "dshm-wait",
				"data-testid": "dshm-triage",
				style: { margin: "6px 0" }
			}, h("summary", { style: { cursor: "pointer" } }, `只记录不叫醒：静默发现 ${digest.length} · 遗留待处置 ${held.length} · 已答待结案 ${answered.length}`), digest.length > 0 && h("div", {
				"data-testid": "dshm-digest",
				style: { marginTop: 4 }
			}, h("div", { className: "dshm-meta" }, "静默发现（低优先级：不叫醒总管、不进「等你定」计数）"), ...digest.map((d, i) => h("div", {
				key: `${d.key ?? i}`,
				className: "dshm-meta",
				"data-digest-key": d.key ?? ""
			}, `${d.at ?? ""} · ${d.kind ?? ""} · ${d.text ?? ""}`))), held.length > 0 && h("div", {
				"data-testid": "dshm-held-asks",
				style: { marginTop: 4 }
			}, h("div", { className: "dshm-meta" }, "遗留待处置（原任务已结案或问题已不在当前作用域：不挡归档；答了只记账为已结案，不重开任务）"), ...held.map((a) => h(HeldAsk, {
				key: `${a.id}:${a.task}`,
				a,
				onChanged
			}))), answered.length > 0 && h("div", {
				"data-testid": "dshm-answered-pending",
				style: { marginTop: 4 }
			}, h("div", { className: "dshm-meta" }, "已答待结案（等总管用 dlp_ask_close 收口；未收口前不算有效等你定）"), ...answered.map((a) => h("div", {
				key: a.id,
				className: "dshm-meta",
				"data-answered-ask": a.id
			}, `已答 ${a.code ?? `#${a.id}`}（@${a.task}）：${a.question} → ${a.answer ?? ""}${a.answeredAt ? `（${a.answeredAt}）` : ""}`))));
		}
		function HeldAsk({ a, onChanged }) {
			const b = useBoard();
			const [err, setErr] = react.useState();
			const answer = async (x) => {
				setErr(void 0);
				try {
					await postJson(withSession("/api/dsh-master-dicklup/action", b.sid), {
						action: "answer",
						ask: a.id,
						answer: x
					});
					onChanged?.();
				} catch (e) {
					setErr(e.message);
				}
			};
			const why = {
				"task-terminal": `原任务已结案（${a.taskState ?? "终态"}）`,
				"gate-scope": "不是当前闸门",
				"revision-scope": "不是当前验收轮次",
				"artifact-scope": "不是当前产物"
			};
			return h("div", {
				className: "dshm-ask",
				"data-held-ask": a.id
			}, h("div", null, h("b", null, `遗留待处置 ${a.code ?? `#${a.id}`}`), " ", a.question, h("span", { className: "dshm-meta" }, ` · @${a.task} · ${why[a.reason] ?? a.reason ?? "已不在有效作用域"}`)), !b.readonly && h("div", { className: "dshm-acts" }, ...(a.options ?? []).map((o) => h("button", {
				key: o,
				className: "dshm-btn",
				onClick: () => answer(o),
				title: "记答案并结案；不会叫醒成员、不会重开原任务"
			}, o)), a.task && h("button", {
				className: "dshm-btn",
				onClick: () => setNav({
					view: "task",
					task: a.task
				}),
				title: "去看原任务（只读；若要作废或转办，请在对话里让总管用 dlp_ask_close）"
			}, "去原任务 ↗")), err && h("div", {
				className: "dshm-err",
				style: { padding: "4px 0 0" }
			}, err));
		}
		function Unenrolled({ list, now }) {
			if (!list.length) return null;
			return h("div", { "data-testid": "dshm-unenrolled" }, h("div", { className: "dshm-grp" }, `未入编的会话 · ${list.length}`), ...list.map((u) => {
				const sid = u.session;
				return h("div", {
					key: sid,
					className: "dshm-ev",
					"data-unenrolled": sid,
					style: { gridTemplateColumns: "minmax(0,1fr) auto" }
				}, h("div", { className: "dshm-txt" }, h("b", null, sid), h("div", { className: "dshm-meta" }, `${showTime(u.at, now)} 在这个项目里新建 · 预设 ${u.preset ?? "—"} · 不归总管管（要它干活请总管用 dlp_spawn 建成员）`)), h("button", {
					className: "dshm-btn",
					onClick: () => openSessionWith(sid)
				}, "打开 ↗"));
			}));
		}
		let lastUnitKey;
		let lastRefs = {
			gateIndex: {},
			askIndex: {}
		};
		const COLLAPSE_KEY = "dshm.collapsed.v1";
		const loadCollapsed = () => {
			try {
				return JSON.parse(localStorage.getItem(COLLAPSE_KEY) ?? "{}") ?? {};
			} catch {
				return {};
			}
		};
		const saveCollapsed = (v) => {
			try {
				localStorage.setItem(COLLAPSE_KEY, JSON.stringify(v));
			} catch {}
		};
		const PENDING_EMPTY_TEXT = "当前活动列表没有可显示的待你处理项，可能已处理，或在已收起 / 已归档里。";
		const PENDING_MISS_TEXT = "已切到只看等我，但目标卡片暂未出现，请再点一次。";
		const PENDING_HIT_MS = 2e3;
		function TaskList({ data, mine, archived, onChanged, view, jump, filtersActive, bodyRef, onJumpDone, onJumpNotice }) {
			const tasks = data?.tasks ?? [];
			const asks = data?.asks ?? [];
			const [collapsed, setCollapsed] = react.useState(loadCollapsed);
			const [jumpResult, setJumpResult] = react.useState(null);
			const handledJump = react.useRef(0);
			const hitTimer = react.useRef(null);
			const groups = listGroups(tasks, {
				mine,
				archived,
				today: String(data?.now ?? "").slice(0, 10)
			});
			const isClosed = (g) => collapsed[g.key] ?? g.collapsedByDefault;
			const toggle = (g) => setCollapsed((c) => {
				const v = {
					...c,
					[g.key]: !isClosed(g)
				};
				saveCollapsed(v);
				return v;
			});
			const orphans = archived ? [] : orphanAsks(asks, tasks);
			const og = {
				key: "orphan-asks",
				collapsedByDefault: false
			};
			react.useEffect(() => {
				if (!jump || handledJump.current >= jump.seq) return;
				const seq = jump.seq;
				const settle = (kind, text) => {
					handledJump.current = seq;
					setJumpResult({
						seq,
						kind,
						text,
						hit: false
					});
					onJumpNotice?.(text);
					onJumpDone?.(seq);
				};
				if (!mine || archived || view !== "active" || filtersActive) {
					handledJump.current = seq;
					setJumpResult(null);
					onJumpDone?.(seq);
					return;
				}
				if (!data || data.view !== "active") return;
				const target = pendingJumpTarget(tasks, asks);
				if (!target) return settle("empty", PENDING_EMPTY_TEXT);
				if (collapsed[target.group] === true) {
					setCollapsed((c) => {
						if (!c[target.group]) return c;
						const v = {
							...c,
							[target.group]: false
						};
						saveCollapsed(v);
						return v;
					});
					return;
				}
				const body = bodyRef?.current ?? null;
				const anchor = body ? body.querySelector(`[data-group="${target.group}"]`) : null;
				let card = null;
				let kind = "task";
				let id = "";
				if (target.group === "orphan-asks") {
					kind = "ask";
					id = String(target.ask.id);
					card = Array.from(body?.querySelectorAll(".dshm-ask[data-ask]") ?? []).find((el) => el.getAttribute("data-ask") === id) ?? null;
				} else {
					kind = "task";
					id = String(target.task.id);
					card = Array.from(body?.querySelectorAll(".dshm-row[data-task]") ?? []).find((el) => el.getAttribute("data-task") === id) ?? null;
				}
				if (!body || !anchor || !card) return settle("miss", PENDING_MISS_TEXT);
				handledJump.current = seq;
				const br = body.getBoundingClientRect();
				const ar = anchor.getBoundingClientRect();
				body.scrollTop = Math.max(0, Math.min(body.scrollTop + ar.top - br.top - 12, body.scrollHeight - body.clientHeight));
				card.focus?.({ preventScroll: true });
				const text = target.group === "orphan-asks" ? `已切到只看等我，已定位到第 1 个待答提问（${target.ask.code ?? `#${target.ask.id}`}）。` : `已切到只看等我，已定位到第 1 个待处理任务 ${target.task.id}。`;
				if (hitTimer.current) clearTimeout(hitTimer.current);
				setJumpResult({
					seq,
					kind,
					id,
					text,
					hit: true
				});
				onJumpNotice?.(text);
				onJumpDone?.(seq);
				hitTimer.current = setTimeout(() => setJumpResult((r) => r && r.seq === seq ? {
					...r,
					hit: false
				} : r), PENDING_HIT_MS);
			}, [
				jump,
				data,
				mine,
				archived,
				view,
				collapsed,
				filtersActive
			]);
			react.useEffect(() => () => {
				if (hitTimer.current) clearTimeout(hitTimer.current);
			}, []);
			const jumpShown = jumpResult && !(jump && jump.seq !== jumpResult.seq) && mine && !archived && view === "active" && !filtersActive ? jumpResult : null;
			const hit = (kind, id) => !!(jumpShown && jumpShown.hit && jumpShown.kind === kind && jumpShown.id === String(id));
			const jumpEmpty = jumpShown?.kind === "empty";
			return h(react.Fragment, null, ...orphans.length ? [h("button", {
				key: "grp-orphan-asks",
				className: "dshm-grp dshm-grp-btn",
				"data-group": og.key,
				"aria-expanded": !isClosed(og),
				onClick: () => toggle(og)
			}, `${isClosed(og) ? "▸" : "▾"} 还没建任务的提问 · ${orphans.length}`), ...isClosed(og) ? [] : orphans.map((a) => h(AskCard, {
				key: `ask-${a.id}`,
				a,
				onChanged,
				hit: hit("ask", a.id)
			}))] : [], ...groups.flatMap((g) => [h("button", {
				key: `grp-${g.key}`,
				className: "dshm-grp dshm-grp-btn",
				"data-group": g.key,
				"aria-expanded": !isClosed(g),
				onClick: () => toggle(g)
			}, `${isClosed(g) ? "▸" : "▾"} ${g.name} · ${g.list.length}`), ...isClosed(g) ? [] : g.list.flatMap((t) => [h(TaskRow, {
				key: t.id,
				t,
				now: data?.now,
				onChanged,
				view,
				hit: hit("task", t.id)
			}), ...asks.filter((a) => a.task === t.id).map((a) => h(AskCard, {
				key: `ask-${a.id}`,
				a,
				onChanged,
				hit: hit("ask", a.id)
			}))])]), jumpEmpty && h("div", {
				className: "dshm-meta",
				"data-testid": "dshm-pending-empty",
				style: { padding: "12px 14px" }
			}, PENDING_EMPTY_TEXT), !jumpEmpty && tasks.length === 0 && orphans.length === 0 && h("div", {
				className: "dshm-meta",
				style: { padding: "12px 14px" }
			}, view === "hidden" ? "没有收起的任务" : archived ? "没有已归档的任务" : "这个视图里没有任务"));
		}
		function TaskRow({ t, now, onChanged, view, hit }) {
			const b = useBoard();
			const need = needsYou(t);
			const label = stateLabel(t);
			const [err, setErr] = react.useState();
			const [editing, setEditing] = react.useState(false);
			const [aliasDraft, setAliasDraft] = react.useState("");
			const focus = async () => {
				setErr(void 0);
				try {
					await postJson(withSession("/api/dsh-master-dicklup/action", b.sid), {
						action: "focus",
						task: t.id,
						on: !t.focus
					});
					onChanged?.();
				} catch (e) {
					setErr(e.message);
				}
			};
			return h("div", { className: `dshm-rowwrap${hit ? " dshm-pending-hit" : ""}` }, h("button", {
				className: `dshm-row${need ? " need" : ""}`,
				"data-task": t.id,
				onClick: () => setNav({
					view: "task",
					task: t.id
				})
			}, h("span", { className: "dshm-rid" }, t.id), h("span", {
				className: "dshm-rt",
				"data-alias": t.alias ?? ""
			}, t.alias ? h(react.Fragment, null, t.alias, h("span", {
				className: "dshm-meta",
				title: "原标题"
			}, ` · ${t.title}`)) : t.title), h("span", { className: `dshm-chip ${stateTone(t.openAsks ? "等你定" : t.state)}` }, label), h("span", { className: "dshm-rm" }, `${t.gate ? `${t.gate} · ` : ""}${t.owner} · ${showTime(t.updated, now)}${t.openAsks ? ` · 等你定 ${t.openAsks}` : ""}`)), !b.readonly && h("button", {
				className: `dshm-focus${t.focus ? " on" : ""}`,
				"data-focus-task": t.id,
				"aria-pressed": !!t.focus,
				onClick: focus,
				title: t.focus ? "取消置顶" : "置顶到 ★ Focus 区"
			}, t.focus ? "★" : "☆"), !b.readonly && (view === "archived" ? h("button", {
				className: "dshm-rowact",
				"data-view-act": "restore",
				"data-view-task": t.id,
				onClick: () => viewAct("restore"),
				title: "回到列表"
			}, "恢复") : h(react.Fragment, null, h("button", {
				className: "dshm-rowact",
				"data-view-act": t.hidden ? "unhide" : "hide",
				"data-view-task": t.id,
				onClick: () => viewAct(t.hidden ? "unhide" : "hide"),
				title: t.hidden ? "回到列表" : "只是列表里不显示，任务照常；有新回报或新的等你定会自动回来"
			}, t.hidden ? "取消收起" : "收起"), t.closed && !t.openAsks && h("button", {
				className: "dshm-rowact",
				"data-view-act": "archive",
				"data-view-task": t.id,
				onClick: () => viewAct("archive"),
				title: "马上进「已归档」，不等 7 天"
			}, "归档"))), !b.readonly && h("button", {
				className: "dshm-rowact",
				"data-alias-edit": t.id,
				onClick: () => {
					setAliasDraft(t.alias ?? "");
					setEditing((x) => !x);
				},
				title: "起一个你好记的叫法；总管和成员也会认"
			}, "叫法"), editing && h("div", {
				className: "dshm-tools wrap",
				"data-alias-form": t.id,
				style: { flexBasis: "100%" }
			}, h("input", {
				className: "dshm-btn",
				"data-alias-input": t.id,
				value: aliasDraft,
				placeholder: "4–20 个字，空 = 恢复原标题",
				onChange: (e) => setAliasDraft(e.target.value),
				style: { minWidth: 180 }
			}), h("button", {
				className: "dshm-btn go",
				"data-alias-save": t.id,
				onClick: saveAlias
			}, "保存"), h("button", {
				className: "dshm-btn",
				onClick: () => setEditing(false)
			}, "取消")), err && h("div", { className: "dshm-err" }, err));
			async function saveAlias() {
				setErr(void 0);
				try {
					const r = await postJson(withSession("/api/dsh-master-dicklup/action", b.sid), {
						action: "alias",
						task: t.id,
						alias: aliasDraft
					});
					setEditing(false);
					if (r?.undo) showUndo(r.alias ? `${t.id} 叫作「${r.alias}」` : `${t.id} 恢复原标题`, r.undo, b.sid);
					onChanged?.();
				} catch (e) {
					setErr(e.message);
				}
			}
			async function viewAct(action) {
				setErr(void 0);
				try {
					const r = await postJson(withSession("/api/dsh-master-dicklup/action", b.sid), {
						action,
						task: t.id
					});
					if (r?.undo) showUndo(`${VIEW_ACT_TEXT[action]} ${t.id}`, r.undo, b.sid);
					onChanged?.();
				} catch (e) {
					setErr(e.message);
				}
			}
		}
		function AskCard({ a, onChanged, hit }) {
			const b = useBoard();
			const [err, setErr] = react.useState();
			const answer = async (x) => {
				setErr(void 0);
				try {
					await postJson(withSession("/api/dsh-master-dicklup/action", b.sid), {
						action: "answer",
						ask: a.id,
						answer: x
					});
					onChanged();
				} catch (e) {
					setErr(e.message);
				}
			};
			return h("div", {
				className: `dshm-ask${hit ? " dshm-pending-hit" : ""}`,
				"data-ask": a.id,
				tabIndex: -1,
				role: "group",
				"aria-label": `等你定 ${a.code ?? `#${a.id}`}：${a.question ?? ""}`
			}, h("div", null, h("b", null, `等你定 ${a.code ?? `#${a.id}`}`), " ", a.question), !b.readonly && h("div", { className: "dshm-acts" }, ...(a.options ?? []).map((o) => h("button", {
				key: o,
				className: "dshm-btn",
				onClick: () => answer(o)
			}, o)), h("button", {
				className: "dshm-btn",
				onClick: () => openSessionWith(b.master, `@${a.task} `),
				title: "打开总管会话，预填 @任务，在对话里回答"
			}, "在对话里回答 ↗")), err && h("div", {
				className: "dshm-err",
				style: { padding: "4px 0 0" }
			}, err));
		}
		const EVENT_TEXT = {
			"task/dispatched": (d, it) => `派给 ${it.session}${d?.gate ? `（${d.gate}）` : ""}`,
			"task/report": (d) => d?.line ?? "回报",
			"task/late-report": (d) => `迟到回报（不改状态）：${d?.line ?? ""}`,
			"task/reviewed": (d) => `${d?.gate ?? ""} ${d?.verdict ?? ""}${d?.final ? "（任务完成）" : ""}${d?.notes ? `：${d.notes}` : ""}`,
			"task/user-done": (d) => `你在看板标为完成${d?.note ? `：${d.note}` : ""}`,
			"task/user-cancel": (d) => `你在看板取消了${d?.note ? `：${d.note}` : ""}`,
			"spec/written": () => "写了任务书",
			"spec/rewritten": () => "改了任务书",
			"task/linked": (d) => `【关联 @${d?.with ?? ""}】${d?.why ?? ""}`,
			"claims/deny": (d, it) => `${it.session} 想改 ${d?.file ?? ""}，被拦下：在 ${d?.claimTask ?? ""}（${d?.claimOwner ?? ""}）认领的 ${d?.claimPath ?? ""} 里`,
			"claims/overlap": (d) => `认领重叠：${d?.task ?? ""} 的 ${d?.path ?? ""} 和 ${d?.with ?? ""} 的 ${d?.other ?? ""}${d?.reason ? `（理由：${d.reason}）` : ""}`,
			"fs/conflict": (d, it) => d?.kind === "stale" ? `${it.session} 改 ${d?.file ?? ""} 被宿主拦下：读过以后别人改过（乐观锁），要重读再改` : `${it.session} 改 ${d?.file ?? ""} 被宿主拦下：没读过就改，要先读`,
			"guard/git-deny": (d, it) => `${it.session} 想动 git，被拦下（成员不提交）：${d?.command ?? ""}`
		};
		const EVENT_KIND = {
			"task/dispatched": "派活",
			"task/report": "回报",
			"task/late-report": "回报",
			"task/reviewed": "验收",
			"task/user-done": "看板",
			"task/user-cancel": "看板",
			"spec/written": "任务书",
			"spec/rewritten": "任务书",
			"task/linked": "关联",
			"claims/deny": "认领",
			"claims/overlap": "认领",
			"fs/conflict": "冲突",
			"guard/git-deny": "守卫"
		};
		function eventFull(it) {
			const d = it.data ?? {};
			if (it.type === "task/report" || it.type === "task/late-report") return [d.line, d.body].filter(Boolean).join("\n\n") || void 0;
			if (it.type === "task/reviewed") return d.notes ? `**${d.gate ?? ""} ${d.verdict ?? ""}${d.final ? "（任务完成）" : ""}**\n\n${d.notes}` : void 0;
		}
		function AssuranceBadge({ o }) {
			const b = assuranceBadge(o);
			return h("span", {
				className: `dshm-badge ${b.tone}`,
				"data-testid": "dshm-assurance-badge",
				"data-assurance-grade": b.grade,
				title: b.label
			}, b.label);
		}
		function TaskView({ task, sessions, now, onChanged }) {
			const b = useBoard();
			const th = usePoll(() => getJson(withSession(`/api/dsh-master-dicklup/thread?task=${encodeURIComponent(task)}`, b.sid)), [task, b.sid]);
			const [only, setOnly] = react.useState(false);
			const [msgs, setMsgs] = react.useState(false);
			const [confirm, setConfirm] = react.useState(null);
			const [err, setErr] = react.useState();
			const t = th.data?.task;
			const act = async (body) => {
				setErr(void 0);
				try {
					await postJson(withSession("/api/dsh-master-dicklup/action", b.sid), body);
					th.reload();
					onChanged();
				} catch (e) {
					setErr(e.message);
				}
			};
			const items = (th.data?.items ?? []).filter((it) => it.kind !== "event" || EVENT_TEXT[it.type]).filter((it) => msgs || it.kind !== "message").filter((it) => !only || it.kind === "event" && [
				"task/report",
				"task/late-report",
				"task/reviewed"
			].includes(it.type));
			const products = t?.products ?? [];
			const all = th.data?.items ?? [];
			const nos = react.useMemo(() => new Set(all.map((x) => Number(x.no)).filter(Boolean)), [th.data]);
			const [jumpTo, setJumpTo] = react.useState(null);
			const onNo = react.useCallback((n) => {
				const target = all.find((x) => Number(x.no) === n);
				if (!target) return;
				if (target.kind === "message") setMsgs(true);
				if (!(target.kind === "event" && [
					"task/report",
					"task/late-report",
					"task/reviewed"
				].includes(target.type))) setOnly(false);
				setJumpTo({
					n,
					at: Date.now()
				});
			}, [th.data]);
			react.useEffect(() => {
				if (!jumpTo) return;
				const el = document.querySelector(`[data-testid=dshm-timeline] [data-item-no="${jumpTo.n}"]`);
				if (!el) return;
				el.scrollIntoView({
					block: "center",
					behavior: "smooth"
				});
				el.classList.remove("flash");
				el.offsetWidth;
				el.classList.add("flash");
				const tm = setTimeout(() => el.classList.remove("flash"), 1700);
				return () => clearTimeout(tm);
			}, [jumpTo, items.length]);
			return h(react.Fragment, null, h("div", { className: "dshm-hd" }, h("button", {
				className: "dshm-link",
				onClick: () => setNav({ view: "list" })
			}, "← 任务列表"), t ? h(react.Fragment, null, h("h2", { style: { marginTop: 2 } }, `${t.id} ${t.title}`), h("div", {
				className: "dshm-meta",
				style: {
					display: "flex",
					gap: 6,
					flexWrap: "wrap",
					alignItems: "center"
				}
			}, h("span", { className: `dshm-chip ${stateTone(t.openAsks ? "等你定" : t.state)}` }, stateLabel(t)), `负责 ${t.owner} · 派出 ${showTime(t.created)} · ${t.kind === "heavy" ? "重任务" : "轻任务"}`), (t.gates ?? []).length > 0 && h("div", {
				style: { marginTop: 6 },
				"data-testid": "dshm-gates"
			}, ...t.gates.map((g) => {
				const gate = g.gate;
				const def = b.gateIndex[t.id]?.gates?.[gate];
				if (!def) return h("span", {
					key: gate,
					className: `dshm-gate ${g.state}`
				}, gate);
				const ref = {
					kind: "gate",
					task: t.id,
					gate
				};
				return h("button", {
					key: gate,
					className: `dshm-gate ${g.state} dshm-ref`,
					"data-ref": `${t.id}/${gate}`,
					title: refTitle(ref, b),
					onClick: (e) => setCard({
						ref,
						...at(e),
						at: Date.now()
					})
				}, `${gate} ${def.title}`);
			})), (t.finalAssurance || (t.rejections ?? []).length > 0) && h("div", {
				className: "dshm-meta",
				"data-testid": "dshm-task-assurance",
				style: { marginTop: 6 }
			}, ...t.finalAssurance ? [h(AssuranceBadge, {
				key: "final",
				o: t.finalAssurance
			}), h("span", {
				key: "final-label",
				className: "dshm-meta",
				style: { marginLeft: 6 }
			}, "最近一次通过验收的证据状态")] : [], ...(t.rejections ?? []).slice(0, 5).map((r) => h("div", {
				key: `rej-${r.id}`,
				className: "dshm-rejection",
				"data-testid": "dshm-rejection",
				"data-receipt-kind": r.kind,
				"data-receipt-attempt": r.attempt ?? ""
			}, `最近被拒：${r.message}${r.at ? `（${showTime(r.at, now)}）` : ""}`))), t.claims && h("div", {
				className: "dshm-meta",
				"data-testid": "dshm-claims",
				style: { marginTop: 6 }
			}, `认领${t.claims.active ? "" : "（已失效）"}：`, ...t.claims.paths.map((p) => h("code", {
				key: p,
				style: { marginRight: 6 }
			}, p)), t.claims.reason ? ` · 重叠理由：${t.claims.reason}` : ""), (t.reminders ?? []).length > 0 && h("div", {
				className: "dshm-meta",
				"data-testid": "dshm-reminders",
				style: { marginTop: 6 }
			}, "到点提醒：", ...t.reminders.map((r) => h("span", {
				key: r.id,
				"data-reminder": r.id,
				style: { marginLeft: 6 }
			}, `${showTime(r.at)} ${r.text}`))), h("div", {
				className: "dshm-prod",
				"data-testid": "dshm-products"
			}, h("span", { className: "dshm-meta" }, "产物"), products.length ? products.map((p) => /\.[A-Za-z0-9]{1,8}$/.test(p) ? h("button", {
				key: p,
				className: "dshm-link",
				"data-open-path": p,
				title: p,
				onClick: () => openPath(p, sessions, t.owner, b.master)
			}, `${p.split("/").pop()} ↗`) : h("code", {
				key: p,
				className: "dshm-meta",
				title: "目录（宿主预览只开文件）"
			}, p)) : h("span", { className: "dshm-meta" }, "还没有"), t.specPath && h("button", {
				className: "dshm-link",
				onClick: () => openPath(t.specPath, sessions, b.master, b.master)
			}, "任务书 ↗"))) : h("h2", null, task)), h("div", {
				className: "dshm-tools wrap",
				role: "toolbar",
				"data-testid": "dshm-detail-tools"
			}, t && t.owner !== b.master && h("button", {
				className: "dshm-btn primary",
				"data-testid": "dshm-open-exec",
				onClick: () => openSessionWith(t.owner),
				title: "干活的过程（思考、工具调用）在执行会话里看"
			}, `打开执行会话 ${t.owner} ↗`), h("button", {
				className: "dshm-btn",
				"data-testid": "dshm-mention-task",
				"data-talk-to": t?.talkTo ?? b.master,
				onClick: () => openSessionWith(t?.talkTo ?? b.master, `@${task} `),
				title: t?.talkTo && t.talkTo !== b.master ? `直接跟负责的 ${t.talkTo} 说（不经总管）` : "在总管会话里说"
			}, `在对话里提到 ${task} ↗`), h("button", {
				className: "dshm-btn",
				"aria-pressed": !only,
				onClick: () => setOnly(false)
			}, "全部"), h("button", {
				className: "dshm-btn",
				"aria-pressed": only,
				onClick: () => setOnly(true)
			}, "只看回报 / 验收"), h("button", {
				className: "dshm-btn",
				"aria-pressed": msgs,
				"data-testid": "dshm-toggle-msgs",
				onClick: () => setMsgs((x) => !x),
				title: "插件在总管和执行会话之间转交的原文（派活、回报、提醒）；内容和对应的对话轮次、回报重复，默认收起"
			}, msgs ? "转交消息：开" : "转交消息：关")), (err || th.error) && h("div", { className: "dshm-err" }, err ?? th.error), h("div", {
				className: "dshm-body",
				"data-testid": "dshm-timeline"
			}, ...[...items].reverse().map((it) => h(TimelineItem, {
				key: `${it.kind}-${it.no ?? ""}-${it.atMs}-${it.type ?? it.id ?? it.turn ?? ""}-${it.session ?? ""}`,
				it,
				task,
				sessions,
				now,
				nos,
				onNo,
				onConfirm: (x) => act({
					action: "confirm_tag",
					session: x.session,
					turn: x.turn,
					task
				})
			})), items.length === 0 && h("div", {
				className: "dshm-meta",
				style: { padding: "12px 14px" }
			}, "还没有记录")), t && !t.closed && !b.readonly && h("div", { className: "dshm-foot" }, confirm ? h(react.Fragment, null, h("span", null, `确认把 ${t.id} 标为「${confirm === "done" ? "完成" : "取消"}」？`), h("button", {
				className: `dshm-btn${confirm === "cancel" ? " no" : ""}`,
				onClick: () => {
					act({
						action: confirm,
						task: t.id
					});
					setConfirm(null);
				}
			}, "确认"), h("button", {
				className: "dshm-btn",
				onClick: () => setConfirm(null)
			}, "算了")) : h(react.Fragment, null, h("button", {
				className: "dshm-btn",
				onClick: () => setConfirm("done")
			}, "标记完成"), h("button", {
				className: "dshm-btn no",
				onClick: () => setConfirm("cancel")
			}, "不做了"))));
		}
		function TurnFull({ session, turn, sessions, nos, onNo, task }) {
			const b = useBoard();
			const [v, setV] = react.useState();
			const [err, setErr] = react.useState();
			react.useEffect(() => {
				let alive = true;
				getJson(`/api/dsh-master-dicklup/turn?session=${encodeURIComponent(session)}&turn=${turn}`).then((x) => alive && setV(x)).catch((e) => alive && setErr(String(e.message ?? e)));
				return () => {
					alive = false;
				};
			}, [session, turn]);
			if (err) return h("div", {
				className: "dshm-err",
				style: { padding: 0 }
			}, err);
			if (!v) return h("div", { className: "dshm-meta" }, "读取中…");
			if (!v.parts?.length) return h("div", { className: "dshm-meta" }, "这一轮没有文字内容");
			return h(react.Fragment, null, ...v.parts.map((p, i) => h("div", {
				key: i,
				className: "dshm-part",
				"data-part": p.role
			}, h("div", { className: "who" }, p.role === "user" ? "你" : p.role === "relay" ? "插件转来" : who(session, b.master)), h(Md, {
				text: p.role === "relay" ? stripHeader(p.text) : p.text,
				sessions,
				prefer: session,
				nos,
				onNo,
				curTask: task
			}))), !v.ended && h("div", { className: "dshm-meta" }, "（这一轮还在进行）"));
		}
		function TimelineItem({ it, task, sessions, now, onConfirm, nos, onNo }) {
			const b = useBoard();
			const [open, setOpen] = react.useState(false);
			const jump = (session) => h("button", {
				className: "dshm-link",
				onClick: () => openSessionWith(session),
				title: "需要看上下文时打开那个会话（宿主没有跳到某一轮的接口）"
			}, " · 原对话 ↗");
			const toggle = (has) => has ? h("button", {
				className: "dshm-link",
				"data-expand": "1",
				style: { marginLeft: 6 },
				onClick: () => setOpen((x) => !x)
			}, open ? "收起 ▴" : "展开 ▾") : null;
			const row = (kind, head, full, session) => h("div", {
				className: "dshm-ev",
				"data-kind": kind,
				...it.role ? { "data-role": it.role } : {},
				...it.no ? {
					"data-item-no": it.no,
					id: `dshm-item-${it.no}`
				} : {}
			}, h("span", { className: "t" }, showTime(it.at, now)), h("div", { className: "dshm-txt" }, head, it.no ? h("span", { className: "dshm-no" }, `· #${it.no}`) : null, toggle(!!full), session && jump(session), open && full && h("div", { className: "dshm-full" }, full)));
			const line = (t) => h(RefText, {
				text: t.length > 160 ? t.slice(0, 160) + "…" : t,
				nos,
				onNo,
				curTask: task
			});
			if (it.kind === "turn") return row("turn", h(react.Fragment, null, h("span", { className: "k" }, `${it.session === b.master ? "总管对话" : it.session} · 第 ${it.turn} 轮`), h("span", { className: "dshm-why" }, it.role === "primary" ? it.why : it.role === "also" ? `也提到 · ${it.why}` : "可能相关"), h(RefText, {
				text: String(it.excerpt ?? ""),
				nos,
				onNo,
				curTask: task
			}), it.role === "maybe" && h("button", {
				className: "dshm-link",
				style: { marginLeft: 8 },
				onClick: () => onConfirm(it)
			}, `确认归到 ${task}`)), h(TurnFull, {
				session: it.session,
				turn: it.turn,
				sessions,
				nos,
				onNo,
				task
			}), it.session);
			if (it.kind === "message") {
				const text = stripHeader(String(it.text));
				const one = text.replace(/\s+/g, " ");
				return row("message", h(react.Fragment, null, h("span", { className: "k" }, `${who(it.from, b.master)} → ${who(it.to, b.master)}`), line(one)), one.length > 160 || /\n/.test(text) ? h(Md, {
					text,
					sessions,
					prefer: it.from,
					nos,
					onNo,
					curTask: task
				}) : null, it.to === "user" ? b.master : it.to);
			}
			if (it.kind === "ask") return row("ask", h(react.Fragment, null, h("span", { className: "k" }, `等你定 ${it.code ?? `#${it.id}`}`), it.question, it.state === "answered" ? ` → ${it.answer}` : "（未答）"), h(Md, {
				text: [
					`**问题**：${it.question}`,
					(it.options ?? []).length ? `**选项**：${it.options.join(" / ")}` : "",
					it.state === "answered" ? `**回答**：${it.answer}` : "**还没回答**"
				].filter(Boolean).join("\n\n"),
				sessions,
				nos,
				onNo,
				curTask: task
			}));
			const f = EVENT_TEXT[it.type];
			if (!f) return null;
			const full = eventFull(it);
			const one = f(it.data ?? {}, it).replace(/\s+/g, " ");
			if (it.type === "task/linked") {
				const other = String(it.data?.with ?? "");
				return row("event", h(react.Fragment, null, h("span", { className: "k" }, "关联"), h("button", {
					className: "dshm-link",
					"data-link-task": other,
					onClick: () => setNav({
						view: "task",
						task: other
					})
				}, `@${other}`), " ", h(RefText, {
					text: String(it.data?.why ?? ""),
					nos,
					onNo,
					curTask: task
				})), null);
			}
			return row("event", h(react.Fragment, null, h("span", { className: "k" }, EVENT_KIND[it.type] ?? "事件"), line(one)), full ? h(Md, {
				text: full,
				sessions,
				prefer: it.session,
				nos,
				onNo,
				curTask: task
			}) : null, it.session ?? void 0);
		}
		function SessionsList({ sessions, now, unenrolled, handover, onChanged }) {
			const b = useBoard();
			const models = usePoll(() => getJson(withSession("/api/dsh-master-dicklup/models", b.sid)), [b.sid], 3e4);
			const usage = usePoll(() => getJson(withSession("/api/dsh-master-dicklup/usage", b.sid)), [b.sid], 3e4);
			const live = (s) => s.status === "closed" ? `已关闭${s.closedBy ? `（${s.closedBy}）` : ""}` : s.live === "running" ? "在线，忙" : s.live === "idle" ? "在线，空闲" : "未加载";
			const tone = (s) => s.status === "closed" ? "mute" : s.live === "running" ? "run" : s.live === "idle" ? "ok" : "mute";
			const home = (p) => p.replace(/^\/Users\/[^/]+/, "~");
			const m = sessions.find((s) => s.id === b.master);
			return h(react.Fragment, null, h(ModelsHint, { data: models.data }), usage.data?.supported && usage.data.total?.calls ? h("div", {
				className: "dshm-grp",
				"data-testid": "dshm-usage-total",
				style: { fontWeight: "normal" }
			}, `本项目合计：${usageText(usage.data.total, usage.data.currency)}`) : null, h("div", {
				className: "dshm-grp",
				"data-testid": "dshm-sessions-summary"
			}, `管辖的会话：${sessions.filter((s) => s.role === "exec").length} 个 · 总管 ${m ? live(m) : "—"} · 状态取自宿主，${showTime(now, now)}${unenrolled?.length ? ` · 未入编 ${unenrolled.length}` : ""}`), ...sessions.map((s) => h("div", {
				key: s.id,
				className: "dshm-ev",
				"data-session": s.id,
				style: { gridTemplateColumns: "minmax(0,1fr) auto" }
			}, h("div", { className: "dshm-txt" }, h("div", null, h("b", null, displaySessionTitle(s, handover)), s.purpose ? h("span", { "data-purpose": "1" }, ` · ${s.purpose}`) : null, " ", h("span", {
				className: `dshm-chip ${tone(s)}`,
				"data-live": "1"
			}, live(s))), h("div", { className: "dshm-meta" }, `${s.id} · ${sessionRoleText(s.role)} · 工作区 ${home(String(s.cwd ?? ""))}`), h("div", {
				className: "dshm-meta",
				"data-open-tasks": "1"
			}, s.open.length ? h(react.Fragment, null, "手上未结：", ...s.open.map((t) => {
				const id = t.id;
				return h("button", {
					key: id,
					className: "dshm-link",
					"data-task-link": id,
					style: { marginRight: 8 },
					onClick: () => setNav({
						view: "task",
						task: id
					})
				}, `${id}（${t.state}）${t.title}`);
			})) : "没有未结的任务"), h("div", {
				className: "dshm-meta",
				"data-last-report": "1"
			}, s.lastReport ? `最近回报：${showTime(s.lastReport.at, now)} ${s.lastReport.state ?? ""}${s.lastReport.task ? ` · ${s.lastReport.task}` : ""}` : "最近回报：—"), s.status !== "closed" && (s.role === "exec" || s.role === "master") ? h(ModelLine, {
				s,
				models: models.data,
				sid: b.sid,
				onChanged: () => {
					onChanged?.();
					models.reload();
				}
			}) : null, usage.data?.sessions?.[s.id] ? h("div", {
				className: "dshm-meta",
				"data-usage": s.id
			}, `用量：${usageText(usage.data.sessions[s.id], usage.data.currency)}`) : null), h("button", {
				className: "dshm-btn",
				onClick: () => openSessionWith(s.id)
			}, "打开 ↗"))), h(Unenrolled, {
				list: unenrolled ?? [],
				now
			}));
		}
		function ModelLine({ s, models, sid, onChanged, compact }) {
			const [err, setErr] = react.useState();
			const [busy, setBusy] = react.useState(false);
			const list = models?.models ?? [];
			const cur = s.model ?? "";
			const label = (k) => list.find((m) => m.key === k)?.label ?? k;
			const shown = cur ? `${label(cur)}${s.modelLive === false ? "（会话没加载，显示的是上次指定的）" : ""}` : "DSH 默认模型";
			const change = async (to) => {
				if (!to || to === cur) return;
				setErr(void 0);
				setBusy(true);
				try {
					await postJson(withSession("/api/dsh-master-dicklup/action", sid), {
						action: "set-model",
						session: s.id,
						model: to
					});
					onChanged?.();
				} catch (e) {
					setErr(e.message);
				} finally {
					setBusy(false);
				}
			};
			const canPick = models?.supported && list.length > 0;
			if (compact) {
				if (!canPick) return h("span", {
					className: "dshm-meta",
					"data-model-compact": s.id,
					title: "这个会话在用的模型"
				}, shown);
				const opts = list.some((m) => m.key === cur) || !cur ? list : [{
					key: cur,
					label: shown,
					allowed: false
				}, ...list];
				return h("span", { className: "dshm-member-model" }, h("select", {
					className: "dshm-btn",
					"data-model-pick": s.id,
					"aria-label": `${s.title} 在用的模型（选别的就换，只改这个会话）`,
					title: "在用的模型：选别的就换，只改这个会话，不动全局默认模型",
					disabled: busy,
					value: cur,
					onChange: (e) => void change(e.target.value)
				}, ...cur ? [] : [h("option", {
					key: "",
					value: ""
				}, "DSH 默认模型")], ...opts.map((m) => h("option", {
					key: m.key,
					value: m.key
				}, `${m.key === cur ? shown : m.label}${m.allowed ? " · 总管可挑" : ""}`))), err ? h("span", {
					className: "dshm-err",
					role: "alert"
				}, ` ${err}`) : null);
			}
			return h("div", {
				className: "dshm-meta",
				"data-model": cur || "default"
			}, "模型：", h("b", null, shown), canPick ? h("select", {
				"data-model-select": s.id,
				"aria-label": `给 ${s.title} 换模型`,
				disabled: busy,
				value: "",
				style: {
					marginLeft: 8,
					maxWidth: "100%"
				},
				onChange: (e) => void change(e.target.value)
			}, h("option", { value: "" }, "换模型…"), ...list.map((m) => h("option", {
				key: m.key,
				value: m.key,
				disabled: m.key === cur
			}, `${m.label}${m.allowed ? " · 总管可挑" : ""}${m.key === cur ? "（当前）" : ""}`))) : null, models && models.supported === false ? h("span", { "data-model-unsupported": "1" }, " · 这个 DSH 版本（0.2.1）不支持单独给会话换模型，升级到 0.2.2 后可以在这里换") : null, err ? h("span", {
				className: "dshm-err",
				style: { display: "block" }
			}, err) : null);
		}
		function ModelsHint({ data }) {
			if (!data || data.supported === false) return null;
			const allowed = data.allowed ?? [];
			const name = (m) => m.name ?? m.model;
			const how = `${HOST_MODEL_SELECTION_PATH}打开「允许 Agent 为子智能体选择模型」、勾几个、保存（这份清单也会限制 DSH 子智能体自己能选的模型），或在插件配置写 memberModels.allowed`;
			if (!allowed.length) return h("div", {
				className: "dshm-wait",
				"data-testid": "dshm-models-hint",
				"data-source": "none",
				role: "note"
			}, "总管能挑的模型：还没授权。总管派活时不能给成员指定模型，成员都用 DSH 默认模型；你在下面（或任务列表顶部成员小卡旁）照样能给任何会话换模型。", h("div", { style: { marginTop: 4 } }, `要让总管按活挑模型：${how}。`));
			const from = data.source === "config" ? "插件配置 memberModels.allowed" : `DSH ${HOST_MODEL_SELECTION_PATH}，这份清单也限制子智能体`;
			return h("div", {
				className: "dshm-grp",
				"data-testid": "dshm-models-hint",
				"data-source": data.source,
				role: "note",
				style: { fontWeight: "normal" }
			}, `总管能挑的模型（来自 ${from}）：`, allowed.map((m) => `${name(m)}${m.available === false ? "（现在用不了）" : ""}`).join("、"), "。下拉里标「总管可挑」的就是这些；你自己可以换成任何模型。");
		}
		const turnCache = /* @__PURE__ */ new Map();
		const turnSubs = /* @__PURE__ */ new Set();
		async function loadTurns(session) {
			const c = turnCache.get(session);
			if (c && Date.now() - c.at < 3e3) return;
			turnCache.set(session, {
				at: Date.now(),
				turns: c?.turns ?? /* @__PURE__ */ new Map()
			});
			try {
				const v = await getJson(`/api/dsh-master-dicklup/turns?session=${encodeURIComponent(session)}`);
				turnCache.set(session, {
					at: Date.now(),
					turns: new Map((v.turns ?? []).map((x) => [x.turn, x]))
				});
				turnSubs.forEach((f) => f());
			} catch {}
		}
		function TurnTag({ turn, sessionId }) {
			ensureStyle();
			const n = typeof turn === "object" ? Number(turn?.turn) : Number(turn);
			const [, force] = react.useReducer((x) => x + 1, 0);
			react.useEffect(() => {
				turnSubs.add(force);
				return () => {
					turnSubs.delete(force);
				};
			}, []);
			const info = turnCache.get(sessionId)?.turns.get(n);
			react.useEffect(() => {
				if (!info) loadTurns(sessionId);
				const t = setTimeout(() => void loadTurns(sessionId), 4e3);
				return () => clearTimeout(t);
			}, [
				sessionId,
				n,
				!!info
			]);
			if (!info || !info.primary && !info.maybe?.length) return null;
			const main = info.primary?.task ?? info.maybe[0];
			return h("button", {
				className: "dshm-pill",
				"data-testid": "dshm-turntag",
				"data-task": main,
				onClick: () => openBoard(main),
				title: "在右侧栏打开这个任务"
			}, info.primary ? h(react.Fragment, null, `第 ${n} 轮 · 归到 `, h("b", null, info.primary.task), ` · ${info.primary.why}${info.also?.length ? ` · 也提到 ${info.also.join("、")}` : ""} ▸`) : h(react.Fragment, null, `第 ${n} 轮 · 可能相关 `, h("b", null, info.maybe.join("、")), " ▸"));
		}
		const USER_REF = new RegExp(String.raw`(?<![\w./*·-])(?:(${TASK_SRC})[·\s-](${GATE_SRC})|(Q\d{4}-\d{1,3}))(?![\w*]|[.-][A-Za-z0-9])`, "g");
		function RefChip({ node }) {
			ensureStyle();
			const d = node?.data ?? {};
			const ref = d.kind === "gate" ? {
				kind: "gate",
				task: d.task,
				gate: d.gate
			} : {
				kind: "q",
				code: d.code
			};
			return h("span", {
				className: "dshm-taskref",
				"data-testid": "dshm-refchip",
				role: "button",
				tabIndex: 0,
				title: refTitle(ref, lastRefs),
				onClick: (e) => {
					const p = at(e);
					openRefCard(ref, p.x, p.y);
				}
			}, `◇ ${d.text}`);
		}
		function TaskRefChip({ node }) {
			ensureStyle();
			const task = node?.data?.task;
			const label = node?.data?.label ?? task;
			return h("span", {
				className: "dshm-taskref",
				"data-testid": "dshm-taskref",
				role: "button",
				tabIndex: 0,
				onClick: () => openBoard(task),
				title: "在右侧栏打开这个任务"
			}, `◆ ${label}`);
		}
		function ProjectPulsePanel({ pulse, sessions, now, onAsks, onTask, onHome }) {
			const c = pulse.counts ?? {};
			const outcomes = Array.isArray(pulse.outcomes) ? pulse.outcomes : [];
			const prog = pulse.progress;
			const progLine = prog ? prog.line || (prog.verdict ? `验收${prog.verdict}` : prog.stateLabel ?? prog.state ?? "") : "";
			const root = String(pulse.root ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
			const needOpen = pulseAsksOpen(c);
			const askLabel = pulseAsksLabel(c);
			const chips = [];
			chips.push(["active", `进行中 ${c.active ?? 0}`]);
			if ((c.needTasks ?? 0) > 0) chips.push(["needTasks", `待你处理 ${c.needTasks}`]);
			if ((c.askOpen ?? 0) > 0) chips.push(["askOpen", `等你定 ${c.askOpen ?? 0}`]);
			if ((c.awaitReview ?? 0) > 0) chips.push(["awaitReview", `待总管验收 ${c.awaitReview}`]);
			if ((c.masterHandling ?? 0) > 0) chips.push(["masterHandling", `待总管处理 ${c.masterHandling}`]);
			chips.push(["done", `已完成 ${c.done ?? 0}`]);
			if ((c.held ?? 0) > 0) chips.push(["held", `遗留待处 ${c.held ?? 0}`]);
			return h("div", {
				className: "dshm-pulse",
				"data-testid": "dshm-pulse",
				"data-project": pulse.id
			}, h("div", { className: "dshm-pulse-hd" }, h("b", null, "项目脉搏"), pulse.paused && h("span", { className: "dshm-chip wait" }, "已暂停"), h("button", {
				type: "button",
				className: "dshm-link",
				style: { marginLeft: "auto" },
				"data-testid": "dshm-pulse-home",
				title: "回主区项目总览（当前会话不变）",
				onClick: onHome
			}, "← 项目总览")), h("div", {
				className: "dshm-pulse-goal",
				"data-testid": "dshm-pulse-goal",
				title: pulse.goal?.text ?? void 0
			}, `目标：${pulse.goal?.text ?? "未写项目目标"}`), h("div", {
				className: "dshm-pulse-counts",
				"data-testid": "dshm-pulse-counts"
			}, ...chips.map(([k, text]) => h("span", {
				key: k,
				className: `dshm-chip ${k === "needTasks" || k === "askOpen" ? "wait" : k === "active" ? "run" : k === "done" ? "ok" : "mute"}`,
				"data-count": k
			}, text))), h("div", {
				className: "dshm-pulse-row",
				"data-testid": "dshm-pulse-progress"
			}, h("span", null, "最近进展："), prog ? h("button", {
				type: "button",
				className: "dshm-link",
				"data-open-task": prog.task,
				title: prog.title ?? void 0,
				onClick: () => onTask(prog.task)
			}, `${prog.task} · ${progLine} · ${showTime(prog.at, now)}`) : h("span", { className: "dshm-meta" }, "还没有任务记录")), pulse.outcomesError ? h("div", {
				className: "dshm-meta",
				"data-testid": "dshm-pulse-outcomes-error"
			}, `成果读取失败：${pulse.outcomesError}`) : outcomes.length === 0 ? h("div", {
				className: "dshm-meta",
				"data-testid": "dshm-pulse-no-outcomes"
			}, "暂无已验收成果") : h("details", { "data-testid": "dshm-outcomes" }, h("summary", null, `成果与交付（${c.outcomes ?? outcomes.length}）`), ...outcomes.map((o) => h("div", {
				key: `${o.task}-${o.snapshotId}`,
				className: "dshm-outcome",
				"data-outcome-task": o.task
			}, h("div", { className: "dshm-outcome-hd" }, h("b", null, o.task), ` · ${o.gate ?? "交付"} · ${showTime(o.reviewedAt, now)}`, h(AssuranceBadge, { o }), o.manifestStatus === "missing" && h("span", { className: "dshm-meta" }, " · 未登记交付物"), o.manifestStatus === "invalid" && h("span", { className: "dshm-meta" }, " · 交付物清单无效")), o.summary ? h("div", {
				className: "dshm-outcome-summary",
				"data-testid": "dshm-outcome-summary"
			}, o.summary) : null, (o.artifacts ?? []).length > 0 && h("div", { className: "dshm-outcome-arts" }, ...o.artifacts.map((a) => h("button", {
				key: `${a.ord}-${a.rel}`,
				type: "button",
				className: "dshm-artifact",
				"data-artifact": a.rel,
				"data-artifact-task": o.task,
				"data-ord": a.ord,
				"data-role": a.role,
				title: `${a.role} · ${a.rel}`,
				onClick: (e) => {
					e.stopPropagation();
					openPath(`${root}/${a.rel}`, sessions, pulse.master, pulse.master);
				}
			}, `${String(a.rel ?? "").split("/").pop() || a.rel} ↗`)))))), h("div", { className: "dshm-pulse-ft" }, needOpen ? h("button", {
				type: "button",
				className: "dshm-btn",
				"data-testid": "dshm-pulse-asks",
				onClick: onAsks
			}, askLabel) : h("span", {
				className: "dshm-meta",
				"data-testid": "dshm-pulse-asks-off"
			}, pulseIdleLabel(c))));
		}
		function ProjectStreamPanel({ stream, error, stale, now, onTask }) {
			const [all, setAll] = react.useState(false);
			const items = Array.isArray(stream?.items) ? stream.items : [];
			const shown = all ? items : items.slice(0, 8);
			const meta = stream ? `${items.length < stream.total ? `最近 ${items.length} / ${stream.total} 条` : `${stream.total} 条`}${stream.repeats ? ` · 已折叠重复 ${stream.repeats}` : ""}${stream.truncated ? " · 仅看最近 600 条事件" : ""}` : "";
			return h("section", {
				className: "dshm-stream",
				"data-testid": "dshm-stream",
				"aria-label": "进展流"
			}, h("div", { className: "dshm-stream-hd" }, h("b", null, "进展流"), stream && h("span", {
				className: "dshm-meta",
				"data-testid": "dshm-stream-meta"
			}, meta), stream?.now && h("span", { className: "dshm-meta" }, `更新于 ${showTime(stream.now, now)}`)), error && h("div", {
				className: "dshm-err",
				"data-testid": "dshm-stream-error",
				role: "alert"
			}, `进展流读取失败：${error}`), stale && h("div", {
				className: "dshm-meta",
				"data-testid": "dshm-stream-stale"
			}, "连接断开，显示的是上次数据"), !stream && !error && h("div", {
				className: "dshm-meta",
				"data-testid": "dshm-stream-empty"
			}, "还没有进展数据"), stream && stream.total === 0 && h("div", {
				className: "dshm-meta",
				"data-testid": "dshm-stream-empty"
			}, "还没有有意义的进展：派活、回报、验收、成果登记、提问与回答会出现在这里"), shown.length > 0 && h("ol", { className: "dshm-stream-list" }, ...shown.map((it) => h("li", {
				key: it.seq,
				className: "dshm-stream-item",
				"data-stream-seq": it.seq,
				"data-stream-kind": it.kind,
				"data-stream-task": it.task
			}, h("button", {
				type: "button",
				className: "dshm-stream-main",
				title: "在任务详情里定位",
				onClick: () => onTask(it.task)
			}, h("span", { className: "dshm-stream-time" }, showTime(it.at, now)), h("span", { className: `dshm-stream-label k-${it.kind}` }, it.label), h("span", { className: "dshm-stream-who" }, `${it.task}${it.title ? ` · ${it.title}` : ""}`), h("span", { className: "dshm-stream-sum" }, it.summary)), it.session && h("button", {
				type: "button",
				className: "dshm-link dshm-stream-session",
				title: "打开这个会话",
				onClick: () => openSessionWith(it.session)
			}, "会话 ↗")))), items.length > 8 && h("button", {
				type: "button",
				className: "dshm-link",
				"data-testid": "dshm-stream-more",
				onClick: () => setAll((x) => !x)
			}, all ? "收起" : `展开全部 ${items.length} 条`), stream && stream.older > 0 && !all && h("span", {
				className: "dshm-meta",
				"data-testid": "dshm-stream-older"
			}, `还有 ${stream.older} 条更早的`));
		}
		function ProjectSearchPanel({ sessionId, onTask }) {
			const [pq, setPq] = react.useState("");
			const [res, setRes] = react.useState(void 0);
			const [err, setErr] = react.useState(void 0);
			const [busy, setBusy] = react.useState(false);
			const [tick, setTick] = react.useState(0);
			const seq = react.useRef(0);
			const term = pq.trim();
			react.useEffect(() => {
				const my = ++seq.current;
				if (!term) {
					setRes(void 0);
					setErr(void 0);
					setBusy(false);
					return;
				}
				setBusy(true);
				setErr(void 0);
				const t = setTimeout(async () => {
					try {
						const r = await getJson(withSession(`/api/dsh-master-dicklup/search?q=${encodeURIComponent(term)}`, sessionId));
						if (my === seq.current) {
							setRes(r);
							setErr(void 0);
							setBusy(false);
						}
					} catch (e) {
						if (my === seq.current) {
							setErr(String(e?.message ?? e));
							setBusy(false);
						}
					}
				}, 250);
				return () => clearTimeout(t);
			}, [
				term,
				sessionId,
				tick
			]);
			const tasks = Array.isArray(res?.tasks) ? res.tasks : [];
			const outcomes = Array.isArray(res?.outcomes) ? res.outcomes : [];
			return h("section", {
				className: "dshm-psearch",
				"data-testid": "dshm-psearch",
				"aria-label": "项目内搜索"
			}, h("div", { className: "dshm-psearch-hd" }, h("b", null, "项目内搜索")), h("div", { className: "dshm-psearch-bar" }, h("input", {
				className: "dshm-psearch-in",
				"data-testid": "dshm-psearch-q",
				type: "search",
				placeholder: "搜项目：任务标题 / 目标 / 任务书 / 交付物 / 成果",
				"aria-label": "项目内搜索",
				value: pq,
				onChange: (e) => setPq(e.target.value),
				onKeyDown: (e) => {
					if (e.key === "Escape") setPq("");
					if (e.key === "Enter") setTick((x) => x + 1);
				}
			}), pq && h("button", {
				type: "button",
				className: "dshm-link",
				"data-testid": "dshm-psearch-clear",
				onClick: () => setPq("")
			}, "清除")), h("div", { className: "dshm-meta" }, "范围：本项目全部任务（含已归档）＋ 当前有效成果；不扫工具日志 / 会话原文。"), !term ? h("div", {
				className: "dshm-meta",
				"data-testid": "dshm-psearch-hint"
			}, "输入关键词开始搜索（中文 / 英文大小写不敏感；多个词空格分隔＝都要命中）") : h(react.Fragment, null, busy && !res && h("div", {
				className: "dshm-meta",
				"data-testid": "dshm-psearch-busy"
			}, "搜索中…"), err && h("div", {
				className: "dshm-err",
				"data-testid": "dshm-psearch-error",
				role: "alert"
			}, `搜索失败：${err} `, h("button", {
				type: "button",
				className: "dshm-link",
				onClick: () => setTick((x) => x + 1)
			}, "重试")), res && h(react.Fragment, null, h("div", {
				className: "dshm-meta",
				"data-testid": "dshm-psearch-summary"
			}, `找到 ${res.totalTasks ?? tasks.length} 个任务 · ${res.totalOutcomes ?? outcomes.length} 个成果${res.truncated ? "（结果较多，仅显示前几条）" : ""}`), res.outcomesError && h("div", {
				className: "dshm-meta",
				"data-testid": "dshm-psearch-outcomes-error"
			}, `成果部分读取失败：${res.outcomesError}（任务结果仍可用）`), (res.totalTasks ?? tasks.length) === 0 && (res.totalOutcomes ?? outcomes.length) === 0 && h("div", {
				className: "dshm-meta",
				"data-testid": "dshm-psearch-empty"
			}, `没有找到「${res.q ?? term}」：换个关键词，或检查任务书 / 成果里是否写过。`), tasks.length > 0 && h("div", {
				className: "dshm-psearch-group",
				"data-testid": "dshm-psearch-tasks"
			}, h("div", { className: "dshm-psearch-label" }, `任务（${tasks.length}）`), ...tasks.map((t) => h("button", {
				key: `t-${t.task}`,
				type: "button",
				className: "dshm-psearch-hit",
				"data-psearch-task": t.task,
				onClick: () => onTask(t.task),
				title: "在任务详情里定位"
			}, h("div", { className: "dshm-psearch-hit-hd" }, h("b", null, t.task), ` · ${t.title || "（无标题）"}`), h("div", { className: "dshm-meta" }, `命中：${(t.fields ?? []).join(" / ")}`), h("div", { className: "dshm-psearch-ex" }, t.excerpt)))), outcomes.length > 0 && h("div", {
				className: "dshm-psearch-group",
				"data-testid": "dshm-psearch-outcomes"
			}, h("div", { className: "dshm-psearch-label" }, `成果（${outcomes.length}）`), ...outcomes.map((o, i) => h("button", {
				key: `o-${o.task}-${i}`,
				type: "button",
				className: "dshm-psearch-hit",
				"data-psearch-outcome": o.task,
				onClick: () => onTask(o.task),
				title: "在任务详情里定位"
			}, h("div", { className: "dshm-psearch-hit-hd" }, h("b", null, o.task), ` · ${o.title || ""} · ${o.gate ?? "交付"} · ${showTime(o.reviewedAt, void 0)}`, h(AssuranceBadge, { o })), h("div", { className: "dshm-psearch-ex" }, o.summary), (o.artifacts ?? []).length > 0 && h("div", { className: "dshm-meta" }, `交付物：${o.artifacts.join("、")}`)))))));
		}
		function OverviewCard({ p, now }) {
			const c = p.counts ?? {};
			const live = p.masterLive === "running" ? "总管忙" : p.masterLive === "idle" ? "总管空闲" : p.masterLive === "cold" ? "未加载" : "—";
			const liveText = p.masterLive === "running" && p.doing ? `${live} · ${p.doing}` : live;
			const goal = p.goal?.text;
			const prog = p.progress;
			const progLine = prog ? prog.line || (prog.verdict ? `验收${prog.verdict}` : prog.stateLabel ?? prog.state ?? "") : "";
			const oc = (p.outcomes ?? [])[0];
			const needCls = (c.needTasks ?? 0) > 0 || (c.askOpen ?? 0) > 0;
			const outgoing = oc ? `最近成果：${oc.task} · ${oc.gate ?? "交付"} · ${showTime(oc.reviewedAt, now)}${oc.manifestStatus === "missing" ? " · 交付物未登记" : oc.manifestStatus === "invalid" ? " · 交付物清单无效" : ""}` : "暂无已验收成果";
			return h("button", {
				type: "button",
				className: `dshm-ov-card${needCls ? " need" : ""}`,
				"data-project": p.id,
				...c.needTasks > 0 ? { "data-need": "1" } : {},
				onClick: () => enterProject(p.master)
			}, h("div", { className: "dshm-ov-card-hd" }, h("span", { className: "dshm-ov-name" }, p.name ?? p.id), h("code", { className: "dshm-ov-id" }, p.id), p.paused && h("span", { className: "dshm-chip wait" }, "已暂停")), p.error ? h("div", {
				className: "dshm-ov-line",
				style: { color: "var(--dshm-bad)" },
				"data-testid": "dshm-ov-card-error"
			}, `读取失败：${p.error}`) : h(react.Fragment, null, h("span", {
				className: "dshm-ov-live",
				"data-live": p.masterLive
			}, liveText), h("div", {
				className: `dshm-ov-goal${goal ? "" : " mute"}`,
				"data-role": "goal",
				title: goal ?? void 0
			}, `目标：${goal ?? "未写项目目标"}`), h("div", {
				className: "dshm-ov-chips",
				"data-role": "counts"
			}, h("span", {
				className: "dshm-ov-chip",
				"data-count": "active"
			}, `进行中 ${c.active ?? 0}`), (c.needTasks ?? 0) > 0 && h("span", {
				className: "dshm-ov-chip",
				"data-count": "needTasks"
			}, `待你处理 ${c.needTasks}`), (c.askOpen ?? 0) > 0 && h("span", {
				className: "dshm-ov-chip",
				"data-count": "askOpen"
			}, `等你定 ${c.askOpen}`), (c.awaitReview ?? 0) > 0 && h("span", {
				className: "dshm-ov-chip",
				"data-count": "awaitReview"
			}, `待总管验收 ${c.awaitReview}`), (c.masterHandling ?? 0) > 0 && h("span", {
				className: "dshm-ov-chip",
				"data-count": "masterHandling"
			}, `待总管处理 ${c.masterHandling}`), h("span", {
				className: "dshm-ov-chip",
				"data-count": "done"
			}, `已完成 ${c.done ?? 0}`), (c.held ?? 0) > 0 && h("span", {
				className: "dshm-ov-chip",
				"data-count": "held"
			}, `遗留待处 ${c.held}`)), h("div", {
				className: "dshm-ov-line",
				"data-role": "progress"
			}, prog ? `最近进展：${prog.task} · ${progLine} · ${showTime(prog.at, now)}` : "还没有任务记录"), h("div", {
				className: "dshm-ov-line",
				"data-role": "outcome"
			}, outgoing, oc && h(AssuranceBadge, { o: oc })), h("span", { className: "dshm-ov-open" }, "打开项目 · 看板与回答 ↗")));
		}
		function ProjectOverview() {
			ensureStyle();
			const ov = usePoll(() => getJson("/api/dsh-master-dicklup/overview"), [], 1e4);
			const [filter, setFilter] = react.useState("all");
			const d = ov.data;
			if (!d && !ov.error) return h("div", {
				className: "dshm",
				"data-testid": "dshm-ov-loading",
				style: {
					padding: 24,
					height: "auto"
				}
			}, "正在读取项目总览……");
			if (!d) return h("div", {
				className: "dshm",
				"data-testid": "dshm-ov-error",
				role: "alert",
				style: {
					padding: 24,
					height: "auto"
				}
			}, `项目总览读取失败：${ov.error}`, h("div", { style: { marginTop: 8 } }, h("button", {
				type: "button",
				className: "dshm-btn",
				onClick: ov.reload
			}, "重试")));
			const totals = d.totals ?? {};
			const all = d.projects ?? [];
			const shown = filter === "need" ? all.filter((p) => (p.counts?.needTasks ?? 0) > 0 || (p.counts?.askOpen ?? 0) > 0) : filter === "advancing" ? all.filter((p) => (p.counts?.active ?? 0) > 0) : all;
			const filterBtn = (key, label) => h("button", {
				key,
				type: "button",
				className: "dshm-ov-filter",
				"data-filter": key,
				"aria-pressed": filter === key,
				onClick: () => setFilter(key)
			}, label);
			return h("div", {
				className: "dshm dshm-ov",
				"data-testid": "dshm-project-picker",
				"data-view": "overview",
				tabIndex: 0,
				role: "region",
				"aria-label": "项目总览（可滚动）"
			}, ov.locked && h(LockedBanner, {
				info: ov.locked,
				onDone: ov.reload
			}), h("div", { className: "dshm-ov-top" }, h("h2", { className: "dshm-ov-hd" }, "总管看板 · 项目总览"), h("span", {
				className: "dshm-ov-updated",
				"data-testid": "dshm-ov-updated"
			}, `更新于 ${d.now}`), h("button", {
				type: "button",
				className: "dshm-btn",
				"data-testid": "dshm-ov-refresh",
				onClick: ov.reload
			}, "刷新")), h("div", {
				className: "dshm-ov-totals",
				"data-testid": "dshm-ov-totals"
			}, `${totals.projects ?? all.length} 个项目 · ${totals.advancing ?? 0} 个推进中`, (totals.needProjects ?? 0) > 0 ? ` · ${totals.needProjects} 个待你处理` : "", (totals.askOpen ?? 0) > 0 ? ` · 等你定 ${totals.askOpen} 问` : "", (totals.awaitReview ?? 0) > 0 ? ` · 待总管验收 ${totals.awaitReview}` : "", (totals.masterHandling ?? 0) > 0 ? ` · 待总管处理 ${totals.masterHandling}` : ""), ov.error && h("div", {
				className: "dshm-ov-stale",
				"data-testid": "dshm-ov-stale",
				role: "status"
			}, `读取失败，当前显示的是上次数据（${d.now}） · `, h("button", {
				type: "button",
				className: "dshm-link",
				onClick: ov.reload
			}, "重试")), h("div", {
				className: "dshm-ov-filters",
				"data-testid": "dshm-ov-filters",
				role: "group",
				"aria-label": "筛选项目"
			}, filterBtn("all", `全部 ${totals.projects ?? all.length}`), filterBtn("need", `需要我 ${totals.needProjects ?? 0}`), filterBtn("advancing", `推进中 ${totals.advancing ?? 0}`)), shown.length === 0 ? h("div", {
				className: "dshm-ov-totals",
				"data-testid": "dshm-ov-none"
			}, "没有符合筛选条件的项目") : h("div", {
				className: "dshm-ov-cards",
				"data-testid": "dshm-ov-cards"
			}, ...shown.map((p) => h(OverviewCard, {
				key: p.id,
				p,
				now: d.now
			}))), d.legacyMaster && h("button", {
				type: "button",
				className: "dshm-ov-legacy",
				"data-project": "-",
				onClick: () => enterProject(d.legacyMaster)
			}, "旧总管（旧会话） · 看板"));
		}
		const autoOpened = /* @__PURE__ */ new Set();
		function HeaderButton({ sessionId }) {
			ensureStyle();
			react.useEffect(() => {
				if (!sessionId || autoOpened.has(sessionId)) return;
				let alive = true;
				let t;
				getJson(withSession("/api/dsh-master-dicklup/whoami", sessionId)).then((v) => {
					if (!alive || v?.role !== "master" || autoOpened.has(sessionId)) return;
					autoOpened.add(sessionId);
					t = setTimeout(() => openBoard(), 600);
				}).catch(() => {});
				return () => {
					alive = false;
					clearTimeout(t);
				};
			}, [sessionId]);
			return h("button", {
				className: "dshm-hbtn",
				"data-testid": "dshm-header-board",
				onClick: () => openBoard(),
				title: "在右侧栏打开总管看板"
			}, "总管看板");
		}
		function MainRedirect() {
			ensureStyle();
			const [v, setV] = react.useState();
			const [locked, setLocked] = react.useState();
			const [tick, setTick] = react.useState(0);
			react.useEffect(() => {
				getJson("/api/dsh-master-dicklup/projects").then((x) => {
					setLocked(void 0);
					setV(x);
				}).catch((e) => e?.locked ? setLocked(e.locked) : setV({
					projects: [],
					legacyMaster: LEGACY_MASTER
				}));
			}, [tick]);
			const projects = v?.projects ?? [];
			const legacyOn = v ? v.legacyMaster !== null : true;
			react.useEffect(() => {
				if (!v || projects.length || !legacyOn) return;
				openSessionWith(v.legacyMaster ?? LEGACY_MASTER);
				const t = setTimeout(() => openBoard(), 900);
				return () => clearTimeout(t);
			}, [v]);
			if (locked) return h("div", {
				className: "dshm",
				style: {
					padding: 24,
					height: "auto"
				}
			}, h("h2", { style: {
				fontSize: 16,
				margin: "0 0 8px"
			} }, "总管看板 · dsh-master-dicklup 没有启动"), h(LockedBanner, {
				info: locked,
				onDone: () => setTick((x) => x + 1)
			}));
			if (v && !projects.length && !legacyOn) return h("div", {
				className: "dshm",
				"data-testid": "dshm-no-project",
				style: {
					padding: 24,
					height: "auto"
				}
			}, h("h2", { style: {
				fontSize: 16,
				margin: "0 0 8px"
			} }, "总管看板 · 还没有项目"), h("div", {
				className: "dshm-meta",
				style: { lineHeight: 1.7 }
			}, "点「新会话」，选好项目所在的文件夹，在 Agent 预设里选「迪乐普总管」——选好就开张，不用先发消息：这个文件夹成了一个项目，这个会话就是它的总管（总管会自己先跑一轮，读开张通知）。", h("br"), "Start a new session in your project folder with the “迪乐普总管” agent preset; as soon as the preset is selected, that folder becomes a project and the session becomes its master (no first message needed)."));
			if (!v || !projects.length) return h("div", { style: {
				padding: 24,
				opacity: .7
			} }, "总管看板在右侧栏：正在打开总管会话……");
			return h(ProjectOverview);
		}
		function Icon({ size }) {
			const s = size ?? 20;
			return h("svg", {
				width: s,
				height: s,
				viewBox: "0 0 24 24",
				fill: "none",
				stroke: "currentColor",
				strokeWidth: 1.8,
				"aria-hidden": true
			}, h("rect", {
				x: 3.5,
				y: 4,
				width: 17,
				height: 16,
				rx: 3
			}), h("path", { d: "M8 9h8M8 13h5M8 17h7" }));
		}
		const TASK_LINK = /@\[([^\]\n]{1,160})\]\(dsh-master-dicklup-task:((?:T\d{3,}|L\d{4}-\d+))\)|(?<![\w@\[/])@((?:T\d{3,}|L\d{4}-\d+))(?![\w-])/g;
		const candCache = /* @__PURE__ */ new Map();
		async function loadCandidates(session) {
			const c = candCache.get(session);
			if (c && Date.now() - c.at < 5e3) return c.tasks;
			const v = await getJson(`/api/dsh-master-dicklup/candidates?session=${encodeURIComponent(session)}`);
			candCache.set(session, {
				at: Date.now(),
				tasks: v.tasks ?? []
			});
			return v.tasks ?? [];
		}
		function taskSource() {
			return {
				trigger: "@",
				name: "dsh-master-dicklup-tasks",
				order: -1,
				async candidates(session, { query }) {
					const q = String(query ?? "").toLowerCase();
					return (await loadCandidates(session.sessionId).catch(() => [])).filter((t) => !q || t.id.toLowerCase().includes(q) || t.title.toLowerCase().includes(q)).slice(0, 20).map((t) => ({
						name: t.id,
						label: `${t.id} ${t.title}`,
						description: `${t.state} · ${t.owner}`,
						section: "任务",
						value: t.id
					}));
				},
				onPick({ candidate }) {
					return { insert: {
						source: "dsh-master-dicklup-tasks",
						ref: candidate.value,
						label: String(candidate.label ?? candidate.value).slice(0, 60),
						clipboardText: `@${candidate.value}`
					} };
				},
				warm(session) {
					loadCandidates(session.sessionId).catch(() => {});
				},
				lexicon(session) {
					return candCache.get(session.sessionId)?.tasks.map((t) => t.id);
				},
				openReference(_s, { ref }) {
					openBoard(ref);
					return true;
				},
				codec: {
					clipboardText: (ref) => `@${ref}`,
					serialize: (ref) => Promise.resolve(`@[${ref}](dsh-master-dicklup-task:${ref})`)
				}
			};
		}
		const inject = [
			"layout",
			"slots",
			"sidebarRightTabs",
			"sidebarRight",
			"inputTriggers",
			"uiConversation",
			"sessions",
			"uiWorkspace"
		];
		function apply(ctx) {
			rootCtx = ctx;
			ensureStyle();
			ctx.effect(() => ctx.sidebarRightTabs.register({
				id: TAB_ID,
				kind: BOARD_KIND,
				priority: "extension",
				title: () => "总管看板",
				guide: [{
					id: "board",
					order: 5,
					title: () => "总管看板",
					description: () => "任务列表、时间线、等你定"
				}]
			}));
			ctx.slots.inject("sidebar.right.pane.tab", () => ctx.slots.register({
				name: "sidebar.right.pane.tab",
				key: TAB_ID,
				inject: (sessionId) => ({ sessionId })
			}, Board));
			ctx.effect(() => ctx.inputTriggers.registerSource(taskSource()));
			ctx.uiConversation.userText.register({
				id: "dsh-master-dicklup-task",
				order: 20,
				match(text, from) {
					TASK_LINK.lastIndex = from;
					const m = TASK_LINK.exec(text);
					return m ? {
						id: "dsh-master-dicklup-task",
						start: m.index,
						end: m.index + m[0].length,
						data: {
							label: m[1] ?? m[3],
							task: m[2] ?? m[3]
						}
					} : void 0;
				}
			});
			ctx.slots.inject("conversation.user.text.node", () => ctx.slots.register({
				name: "conversation.user.text.node",
				key: "dsh-master-dicklup-task",
				priority: 100
			}, TaskRefChip));
			ctx.uiConversation.userText.register({
				id: "dsh-master-dicklup-ref",
				order: 21,
				match(text, from) {
					USER_REF.lastIndex = from;
					const m = USER_REF.exec(text);
					return m ? {
						id: "dsh-master-dicklup-ref",
						start: m.index,
						end: m.index + m[0].length,
						data: m[1] ? {
							kind: "gate",
							task: m[1],
							gate: m[2],
							text: m[0]
						} : {
							kind: "q",
							code: m[3],
							text: m[0]
						}
					} : void 0;
				}
			});
			ctx.slots.inject("conversation.user.text.node", () => ctx.slots.register({
				name: "conversation.user.text.node",
				key: "dsh-master-dicklup-ref",
				priority: 100
			}, RefChip));
			ctx.slots.inject("conversation.chat.turnTail", () => ctx.slots.register({
				name: "conversation.chat.turnTail",
				id: "dsh-master-dicklup",
				inject: (sessionId) => ({ sessionId })
			}, TurnTag));
			ctx.slots.inject("conversation.session.header.utilities", () => ctx.slots.register({
				name: "conversation.session.header.utilities",
				id: "dsh-master-dicklup-board",
				order: -4,
				inject: (sessionId) => ({ sessionId })
			}, HeaderButton));
			ctx.slots.inject("main", () => ctx.slots.register({
				name: "main",
				key: "dsh-master-dicklup",
				inject: () => ({})
			}, MainRedirect));
			ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
				name: "sidebar.panellist",
				id: "dsh-master-dicklup",
				order: 5,
				label: () => "总管看板"
			}, Icon));
		}
		exports.BOARD_KIND = BOARD_KIND;
		exports.NotifyBatcher = NotifyBatcher;
		exports.REF_RE = REF_RE;
		exports.apply = apply;
		exports.checkPath = checkPath;
		exports.escapeIntrawordStars = escapeIntrawordStars;
		exports.fileAddress = fileAddress;
		exports.findPaths = findPaths;
		exports.inject = inject;
		exports.inlineNoParts = inlineNoParts;
		exports.linkItemNos = linkItemNos;
		exports.linkRefs = linkRefs;
		exports.notifyItems = notifyItems;
		exports.openBoard = openBoard;
		exports.openRefCard = openRefCard;
		exports.refParts = refParts;
		exports.refTitle = refTitle;
		exports.showTime = showTime;
		exports.stripHeader = stripHeader;
		exports.taskSource = taskSource;
		exports.withSession = withSession;
		return module.exports;
	}
});
