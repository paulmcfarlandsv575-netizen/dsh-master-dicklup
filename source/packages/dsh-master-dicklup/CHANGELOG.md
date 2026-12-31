# Changelog

## 1.0.4 (2026-12-31)

- **Public client bundle module id fixed**: the public client bundle registered its module under a non-public edition module id instead of the package name, so the DSH frontend could not find the board entry for `dsh-master-dicklup`. The public build now emits `lib/client.js` with the module id `dsh-master-dicklup` (matching `package.json`), and the public `tsdown.config.ts` fails the build if the bundle registration drifts from the package name.
- Includes all public changes from 1.0.1–1.0.3 below; no other behavior changes.

## 1.0.3 (2026-12-30)

- **Pre-switch model probe**: before `dlp_set_model` (both the master-session path and the board path) writes a new model, it probes the target route with an 8-token request through the host `ctx.llm` and returns the result in `probe` (`{ok, failure:{code,status,message}, latencyMs, skipped}`). The board notice carries “（探活通过 Nms）” or “（探活失败 <code>：…）”. A failed probe is surfaced as a warning only and does not block the switch the user chose. If the host port does not implement `probeModel`, the result is `skipped:true`. The host wraps adapter failures in a finish chunk instead of throwing, so the probe reads the `failure` of a finish chunk with `reason.kind==='error'`.

## 1.0.2 (2026-12-30)

- **File-card tool on both agent presets**: both `dsh-master-dicklup-exec-preset` and `dsh-master-dicklup-master-preset` now mount `- id: present` (`@deepseek-ai/dsh-tool-present`), so master and member sessions can present deliverable file cards.

## 1.0.1 (2026-12-29)

- **Waiting reports wake an idle master**: previously `dlp_report` treated `等待` the same as `进展` and delivered it silently (`inject`), which only queues the message and does not wake an idle master. Now only `进展` without `ask` stays silent; `等待`, `受阻`, `失败`, `就绪`, `完成`, and any report carrying `ask` use `followup` and wake the master. Both write paths (structured evidence envelope and plain report) were fixed; covered by regression tests.

## 1.0.0 (dsh-master-dicklup / 迪乐普总管 公共版)

First public edition under the `dsh-master-dicklup` package name, derived from upstream `dsh-master-plugin` v0.2.7.

### Identity
- Package `dsh-master-dicklup`; display name 迪乐普总管 / Dicklup Master; version 1.0.0.
- Public tools use the `dlp_*` prefix (41 tools); agent preset row ids are `dsh-master-dicklup-exec-preset` / `dsh-master-dicklup-master-preset`, and their config ids are `dsh-master-dicklup-exec` / `dsh-master-dicklup-master`.
- State directory `$DSH_HOME/dsh-master-dicklup`; per-project directory `.dsh-master-dicklup`.

### Added
- **Master handover/rotation**: prepare → read-only candidate check → board confirmation → drain → atomic commit → outbox replay; tenure/takeover state; handover banner and board status.
- **Roadmap**: roadmap tools and persistent tables with owner gating and reminders; schema v14.
- **Migration tool** `dsh-master-dicklup-migrate`: dry-run preflight by default, `--apply` to place; copy-only; verifies every database (integrity, tables, row counts, schema versions) and docs tree hashes; refuses non-empty targets and source = target; retains `.failed-*` state on failure.
- Public README documentation in English and Chinese, public repository metadata, and fork copyright attribution in `LICENSE` and `NOTICE.md`.
- README brand banner and three real-interface demo screenshots (`assets/`, `screenshots.json`): captured from a real DSH host on an isolated demo profile with synthetic demo data; documentation-only and not part of the npm tarball.
- **Public source snapshot**: `source/` includes sanitized runtime source, bundled devlog source, a public smoke test, build scripts and contributor notes; the compiled package at the repository root is built from this snapshot. Internal task records/tests and other editions or their data are excluded.

### Notes
- Only one edition/version of this toolset may be installed in a DSH profile.
- Maintained by 迪乐普 dsh-master-dicklup. Copyright (c) 2026 迪乐普 dsh-master-dicklup; upstream copyright (c) 2026 Frank Zhu (MIT) is preserved in `LICENSE`.
- Release status at repository preparation for this `1.0.4` snapshot: `1.0.4` has not yet been published to npm (the earlier `1.0.0` public release has been published to npm), no CI run is claimed or workflow included, and no community catalog listing is newly submitted or confirmed. README screenshots (synthetic demo data, captured with the 1.0.0 public candidate) and the repository source snapshot under `source/` are included in the repository; the compiled root package is built from that snapshot.
