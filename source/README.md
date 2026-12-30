# dsh-master-dicklup — public source tree

This directory is the public source snapshot for **Dicklup Master (迪乐普总管)**, a DeepSeek Harness plugin published from the compiled package in the repository root.

## What is included

- `packages/dsh-master-dicklup/src/**` — the plugin runtime source used to produce the published `lib/**` output. Internal design notes, task identifiers and comments are stripped from this snapshot.
- `packages/dsh-master-devlog/src/**` — the bundled memory-layer source that is compiled into the main package.
- `packages/dsh-master-dicklup/test/public-smoke.test.ts` — a small public smoke test.
- `scripts/build-release.mjs` — assembles the release package from a built `lib/**` plus the root documents.

The root package is the installable compiled package (`package.json` + `lib/**` + `cordis.patch.yml` + the documentation files). This `source/` tree is for reading, building, testing and contributing; it is not part of the npm tarball.

## Requirements

- Node.js >= 22.19.0
- pnpm 10.28.2

## Build and test from a checkout

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm assemble
```

`pnpm build` runs tsdown in `packages/dsh-master-dicklup` and writes its compiled library into that package's `lib/` directory. `pnpm assemble` writes the version-stripped release package to `dist/dsh-master-dicklup/` (the source package's workspace-only devDependencies are removed). Run `npm pack dist/dsh-master-dicklup` to produce the tarball locally.

## License

MIT. See `LICENSE` at the repository root and in `source/packages/dsh-master-dicklup/LICENSE`.
