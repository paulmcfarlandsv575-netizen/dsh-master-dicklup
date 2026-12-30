import { readFileSync } from 'node:fs'
import { defineConfig } from 'tsdown'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { name?: unknown }
if (typeof pkg.name !== 'string' || pkg.name.trim() === '') {
  throw new Error('[dsh-master-dicklup] package.json is missing a non-empty string "name"')
}
const clientModuleId = JSON.stringify(pkg.name)

function assertClientBundleId(): void {
  const head = readFileSync(new URL('./lib/client.js', import.meta.url), 'utf8').slice(0, 1024)
  const m = /window\.__ModuleLoader__\.load\(\{\s*id:\s*("(?:[^"\\]|\\.)*")/.exec(head)
  if (!m || m[1] !== clientModuleId) {
    throw new Error(
      `[dsh-master-dicklup] client module id drift: package.json name=${clientModuleId}, ` +
      `bundle registration=${m?.[1] ?? 'NOT FOUND'}`,
    )
  }
}

export default defineConfig([
  { entry: { index: 'src/index.ts', doctor: 'src/doctor-cli.ts', 'migrate-cli': 'src/migrate-cli.ts' }, outDir: 'lib', format: 'esm', platform: 'node', target: 'es2024', dts: false, clean: true, fixedExtension: false, minify: true, define: { __DSH_EDITION__: JSON.stringify('public') } },
  { entry: { client: 'src/client/index.ts' }, outDir: 'lib', format: 'cjs', platform: 'browser', target: 'es2022', dts: false, clean: false, fixedExtension: false, define: { __DSH_EDITION__: JSON.stringify('public') },
    deps: { neverBundle: ['react', 'react-dom', 'react-dom/client', /^@deepseek-ai\//] },
    hooks: { 'build:done': () => assertClientBundleId() },
    outputOptions: { entryFileNames: 'client.js', banner: `window.__ModuleLoader__.load({ id: ${clientModuleId}, factory: (require) => {`, footer: 'return module.exports; } });', intro: 'var module = { exports: {} }; var exports = module.exports;' } },
])
