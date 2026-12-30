// Assembles a release package from a built lib/** and the root documents.
// Usage: node scripts/build-release.mjs [--out <dir>] [--pack]
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, cpSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const pkgDir = join(root, 'packages', 'dsh-master-dicklup')
const args = process.argv.slice(2)
const outIdx = args.indexOf('--out')
const outDir = outIdx >= 0 && args[outIdx + 1] ? resolve(process.cwd(), args[outIdx + 1]) : join(root, 'dist', 'dsh-master-dicklup')
if (!existsSync(join(pkgDir, 'lib', 'index.js'))) {
  throw new Error('packages/dsh-master-dicklup/lib/index.js is missing; run pnpm build first')
}
rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })
cpSync(join(pkgDir, 'lib'), join(outDir, 'lib'), { recursive: true })
for (const f of ['cordis.patch.yml', 'README.md', 'README.zh-CN.md', 'LICENSE', 'NOTICE.md', 'CHANGELOG.md']) {
  cpSync(join(pkgDir, f), join(outDir, f))
}
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
delete pkg.devDependencies
delete pkg.private
writeFileSync(join(outDir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n', 'utf8')
function walk(dir) {
  const files = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) files.push(...walk(p))
    else files.push(p)
  }
  return files
}
const files = walk(outDir).map((p) => ({ path: relative(outDir, p).replace(/\\/g, '/'), bytes: statSync(p).size })).sort((a, b) => a.path.localeCompare(b.path))
console.log(JSON.stringify({ outDir, files }, null, 2))
if (args.includes('--pack')) {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  const r = spawnSync(npm, ['pack', '--json'], { cwd: outDir, encoding: 'utf8' })
  if (r.status !== 0) throw new Error('npm pack failed: ' + r.stderr + '\n' + r.stdout)
  console.log(r.stdout)
}
