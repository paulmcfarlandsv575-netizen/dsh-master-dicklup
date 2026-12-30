# Changelog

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
- Release-candidate status at repository preparation: not yet published to npm, no CI run claimed or workflow included, and no community catalog listing submitted or confirmed. README screenshots (synthetic demo data) and the repository source snapshot under `source/` are included in the repository; the compiled root package is built from that snapshot.
