# NOTICE

Copyright (c) 2026 迪乐普 dsh-master-dicklup.

This package `dsh-master-dicklup` (public edition, Dicklup Master) is derived from **Frank Zhu**’s upstream
`dsh-master-plugin` v0.2.7 (MIT License). The upstream copyright and MIT permission notice are kept in `LICENSE`;
the fork’s copyright line is added there alongside the upstream notice.

This package is **not** an official DeepSeek release and **not** an upstream-author release. The upstream author
is not responsible for the renamed package, its modifications or its behavior.

## Changes relative to upstream v0.2.7

- New package identity `dsh-master-dicklup`; display name 迪乐普总管 / Dicklup Master; version numbering restarts independently at `1.0.0` instead of following upstream `0.2.x`.
- Public tools use the `dlp_*` prefix (replacing upstream `master_*`); agent preset row ids are `dsh-master-dicklup-exec-preset` / `dsh-master-dicklup-master-preset`, and their config ids are `dsh-master-dicklup-exec` / `dsh-master-dicklup-master`.
- State directory is `$DSH_HOME/dsh-master-dicklup`; per-project hidden state directory is `.dsh-master-dicklup`.
- Added the `dsh-master-dicklup-migrate` tool: copies old state and project docs to the new layout without deleting anything; dry-run by default.
- Added master handover/rotation and persistent roadmap capabilities.
- Public README and package metadata prepared for the public repository; development-only workspace references are not included in the published package manifest.
- The public edition contains no private registry endpoints, no internal project seeds or records, and no internal edition identifiers.
- The repository includes a sanitized public source snapshot under `source/` (runtime source, bundled devlog source, a public smoke test, build scripts and contributor notes); the compiled package at the repository root is built from that snapshot. Internal task records and internal tests are not included.
