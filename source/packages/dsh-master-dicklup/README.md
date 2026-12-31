# Dicklup Master (`dsh-master-dicklup`) — 迪乐普总管

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/brand/logo_white.png">
  <source media="(prefers-color-scheme: light)" srcset="./assets/brand/logo_color.png">
  <img src="./assets/brand/logo_color.png" alt="Dicklup Master / 迪乐普总管" width="420">
</picture>

Public repository for the `1.0.4` release candidate of the Dicklup Master plugin for DeepSeek Harness (DSH): the installable compiled package at the repository root plus its public source snapshot under `source/`.

**Release status (honest snapshot):**

- The earlier public release `dsh-master-dicklup@1.0.0` has been published to npm. This repository snapshot prepares `1.0.4`, which has **not been published to npm yet**: the `npm view` check and commands marked “after publication” below are for `1.0.4` and cannot succeed until the maintainers publish it.
- No CI run is claimed for this snapshot, and no GitHub Actions workflow is included.
- Section 7 shows interface screenshots from a real DSH host running this plugin on an isolated demo profile with synthetic demo data (not a real project); the screenshots, `assets/` and `screenshots.json` are shipped with this repository for direct review and are not part of the npm tarball.
- No awesome-dsh-plugin listing or pull request has been submitted or confirmed.

Dicklup Master is a DSH plugin for managing a project through one master session and a team of member sessions. It is an independent fork of the MIT-licensed `dsh-master-plugin` v0.2.7 by Frank Zhu. It is not an official DeepSeek release and not an upstream-author release.

## 1. What it does

- Runs one **master session per project** that dispatches a task to one member at a time and waits for each gate before moving on.
- Keeps **task records, gates, review/acceptance notes and hand-over state** so a long-running project can be resumed or transferred to a fresh master session.
- Maintains a **development log and persistent roadmap** under the project’s control, with owner-only gating for roadmap actions and reminders.
- Provides a **native board** in the DSH Web/desktop host, rendered inside the host UI and backed by plugin state.
- Registers the public `dlp_*` tools used by a master session for reporting, specifications and gated decisions.

The package is a working bundle: its packed tarball ships compiled `lib/` JavaScript, the Cordis bundle manifest, two README languages, the migrate CLI documentation and licence files. It is not a README-only or dependency-list-only package.

**Repository layout:** the root is the installable compiled package (`package.json`, `lib/**`, `cordis.patch.yml` and the documents). `source/` is the sanitized public source workspace used to build that package: it contains the plugin runtime source, the bundled devlog package source, a public smoke test, build scripts and its own README/CONTRIBUTING. `source/` is included in the repository for reading, building and contributing, but is **not** part of the npm tarball. Internal task files, internal tests and non-public edition code/data are not part of this repository. The repository root also carries `assets/` (brand banner and the section 7 demo screenshots) and `screenshots.json` (screenshot manifest and desensitization record) for documentation display only; they are not part of the npm tarball.

## 2. Requirements

- Node.js `>=22.19.0`.
- A DSH host in the declared range `>=0.2.1-rc.5 <0.5.0-0` (see `engines.dsh` in `package.json`). This is the compatibility declaration, not a promise that every host release in that range has been exercised.
- A DSH Web or desktop profile. The plugin is installed into a DSH profile; it is not a standalone server.

## 3. Install

### 3.1 From npm (after publication)

```sh
dsh plugin --profile <profile> add dsh-master-dicklup
```

To pin the release:

```sh
  dsh plugin --profile <profile> add dsh-master-dicklup@1.0.4
```

**Release-age note:** pnpm normally refuses to resolve a version published in the last 24 hours. If npm reports a freshly published package as too new or cannot find a matching version, wait until it is older than 24 hours and retry, or explicitly pin an older published version. Do not disable pnpm’s global release-age protection just to install sooner; see the DSH guide “When a fresh npm release is too new” for current behaviour.

**Check publication status first:** until the npm publish happens, the commands above are the intended commands, not evidence that `dsh-master-dicklup` is already installable from npm. Check the registry before relying on them:

```sh
npm view dsh-master-dicklup version
```

### 3.2 From this repository checkout (local tarball)

This repository contains the compiled package at its root. From a checkout, create a local tarball and install it:

```sh
npm pack
dsh plugin --profile <profile> add ./dsh-master-dicklup-1.0.4.tgz
```

The tarball is self-contained; no build on your machine is required. After a GitHub Release with a downloadable tarball exists, the downloaded `dsh-master-dicklup-1.0.4.tgz` can be installed with the same `dsh plugin ... add` command. No GitHub Release is claimed to exist for this snapshot.

### 3.3 Upgrade and uninstall

1. Exit DSH.
2. Back up your DSH home (`$DSH_HOME`, or the equivalent profile directory on Windows).
3. Remove the old plugin version, then add the new one.
4. Restart DSH and check the plugin page or board.

```sh
dsh plugin --profile <profile> remove dsh-master-dicklup
dsh plugin --profile <profile> add dsh-master-dicklup@1.0.4
```

The npm form of the second command works only after `1.0.4` is published; use the local tarball form from section 3.2 before then (the earlier `1.0.0` release is already on npm, but pinning `1.0.4` requires it to be published first). Removing the plugin does **not** automatically delete your project state. Back up and inspect the state directories before cleaning anything up.

### 3.4 Build and test from source (optional)

The root package is ready to install or pack without rebuilding. To rebuild it from `source/` (Node.js >= 22.19.0, pnpm 10.28.2):

```sh
cd source
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm assemble
```

`pnpm assemble` writes the assembled release package to `source/dist/dsh-master-dicklup/` (workspace-only devDependencies removed); `npm pack dist/dsh-master-dicklup` produces a tarball from it. See `source/README.md` for the included files and `source/CONTRIBUTING.md` for contribution notes. While preparing the snapshot the underlying typecheck, bundle, public smoke test and assembly steps were run through their direct Node entrypoints; no CI run is claimed.

## 4. Configuration

**One edition per profile.** Do not install this package alongside another edition of the same toolset in one DSH profile. Both register the same `dlp_*` tools and agent preset ids, which causes duplicate-preset or already-registered-tool errors at startup. Keep exactly one edition and one version per profile.

- No separate configuration file is required for the default master/board workflow. The bundle’s `cordis.patch.yml` contributes one plugin row (`dsh-master-dicklup`) plus two presets. To customise it, add a row with the id `dsh-master-dicklup` to your profile’s `cordis.patch.yml`:

  ```yaml
  - id: dsh-master-dicklup
    config:
      stateDir: /your/path/dsh-master-dicklup
      projectMasterPreset: workspace-write
  ```

- Recognised configuration keys (defaults as in the package):

  | Field | Default | Meaning |
  | --- | --- | --- |
  | `stateDir` | `$DSH_HOME/dsh-master-dicklup` | State directory (databases, documents, backups). Use it from one DSH installation at a time; do not put it on a network or sync drive. |
  | `projectMasterPreset` | `workspace-write` | Permission preset for project master sessions. |
  | `scheduleEverySeconds` | `21600` | Per-master scheduled patrol interval in seconds; `0` disables it. |
  | `idleGraceMs` | `120000` | Remind the master when a member turn ends without a report for this long. |
  | `directToMember` | `true` | Allow users to talk to member sessions directly, relayed by the plugin. |
  | `secretPaths` | `[$DSH_HOME/logs]` | Directories readable only by the master. |
  | `memberModels.allowed` | unset | Models the master may pick for member sessions. |
  | `legacy` | auto | Legacy global-master mode: `off` / `active` / `archived`. |

- Existing profiles that used an older package identity should uninstall by that old package name first; uninstalling does not delete state. The bundled migration CLI may also be relevant when moving state between directories:

  ```sh
  dsh-master-dicklup-migrate --help
  ```

  The CLI is dry-run by default (read-only inventory); `--apply` places files. It is copy-only and verifies database integrity, tables, row counts, schema versions and docs-tree hashes. Read `--help` and review the inventory before applying anything to an important profile. Do not copy credentials or unrelated DSH state into a bug report or public issue.

- The project board is opened from the DSH UI. The plugin’s client injects into the standard DSH sidebar/workspace/chat surfaces; it does not require a separate web application or login.

## 5. State and privacy

- The plugin stores its working state locally: the shared state directory is `$DSH_HOME/dsh-master-dicklup`, and project-scoped files live under the project’s `.dsh-master-dicklup` directory. This can include board data, tasks, devlog entries, roadmap records, specifications and reports.
- The browser UI calls board endpoints served by **your own DSH host** (same-origin). The source and package do not include telemetry that sends state, boards or dev logs to an author-operated server.
- Be careful when sharing: do not post your DSH profile, credentials, API keys, `.dsh-master-dicklup` directories or board exports containing private project information in public issues or screenshots.
- Static scanners and DSH permission labels may report capabilities such as filesystem access, environment reads, child-process use or network access. A label describes what the code is capable of doing; it is not a security rating or a guarantee. Review the code and the DSH permission guide before installing any community plugin.

## 6. Relationship to upstream and what changed

- This is a fork of `dsh-master-plugin` **v0.2.7** by Frank Zhu, used under the MIT licence. The original upstream `LICENSE` text and attribution are kept in the published package; the fork’s copyright line and notices are in `LICENSE` and `NOTICE.md`.
- It uses the public identity **`dsh-master-dicklup`**, with runtime tools named `dlp_*`. Other editions of the same toolset are distributed separately and are not part of this package.
- Changes relative to the v0.2.7 base include the unified public identity, master handover and rotation support, persistent roadmap with owner gating and reminders, and the explicit copy-based migration CLI. The `1.0.1`–`1.0.4` updates add the report-wake fix, the `present` tool on both presets, the pre-switch model probe, and the public client bundle module id fix. See `CHANGELOG.md` for the release-level summary.
- The repository also includes a sanitized public source snapshot under `source/`; the root compiled package is built from that snapshot. Internal design notes, task identifiers and comments, internal tests, and other editions or their data are excluded from `source/`.
- The upstream project independently released `dsh-master` on npm (v0.3.0, 2026-12-25). This fork is based on **v0.2.7** and does **not** claim the upstream v0.3.0 features. The name `dsh-master` is not reused for this fork.

## 7. Interface screenshots

These screenshots are captured from a real DeepSeek Harness host (`0.4.0-rc.1`) running the `1.0.0` public candidate package from this repository on an isolated temporary profile with a demo project. **The demo data is synthetic**: project name `demo-project`, task ids T901–T904, member names `demo-project.writer` / `demo-project.checker`, member replies and deliverables are test data from a local mock model driver. They are not a real business project and no real LLM call was made; the member selector reading `Mock 1 · Mock (demo)` and the token readout are the host's records of those mock turns. Each image contains only the DSH application window, was visually reviewed to contain no real project name, task id, session UUID, absolute path, username, token or customer data, and was verified to contain only `IHDR+IDAT+IEND` chunks (no text/EXIF or other ancillary chunks). See [screenshots.json](./screenshots.json) for the full manifest, dimensions, bytes, SHA-256 and desensitization limits.

### 7.1 Project overview

![Project overview: a demo project card showing its goal, task-state counters, latest progress and an accepted result with a complete-evidence badge](./assets/screenshots/overview.png)

The project overview lists each project with its goal, task-state counters, the latest progress event and the latest accepted result.

### 7.2 Board task stages and ask card

![Board task list: a waiting-for-user question card with two answer options plus pending-acceptance, in-progress and done task rows](./assets/screenshots/board-stages.png)

The board separates tasks into “waiting for user / pending acceptance / in progress / done”. A question awaiting the user is rendered as an ask card whose options come from `dlp_ask_user`; the screenshot also shows the in-project search and the status/owner filters.

### 7.3 Project pulse and progress feed

![Project pulse and activity feed: goal and task-state counters above a chronological stream of dispatch, report, question and acceptance events](./assets/screenshots/progress.png)

The project pulse summarises the goal and task-state counters; the progress feed lists dispatch, report, question and acceptance events in time order.

### 7.4 Catalog status

No awesome-dsh-plugin entry has been submitted or confirmed for this package. The screenshots are display material shipped with this repository and are not a listing claim. The awesome-dsh-plugin README files and market index are generated upstream and are not edited by this project.

## 8. Feedback and security

- Issues: `https://github.com/paulmcfarlandsv575-netizen/dsh-master-dicklup/issues`
- For a security concern, do not include live credentials, profile contents or private project state in a public issue. If GitHub private vulnerability reporting is enabled for this repository, use it; otherwise open an issue asking for a private channel without sharing sensitive details.
- Listing in a community catalog is not a security review. Review the code and permissions yourself, and pin a commit or version when you need reproducibility.

## 9. Licence

MIT. Copyright (c) 2026 迪乐普 dsh-master-dicklup; upstream copyright (c) 2026 Frank Zhu and the upstream MIT permission notice are preserved in [LICENSE](./LICENSE). Attribution and change notices are in [NOTICE.md](./NOTICE.md).
