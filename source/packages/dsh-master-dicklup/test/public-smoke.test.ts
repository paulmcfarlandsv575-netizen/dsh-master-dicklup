import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { BRAND, EDITION, IS_PUBLIC_EDITION } from '../src/brand.ts'
import { ROADMAP_DISABLED_TEXT, ROADMAP_OWNER_PROJECT_ID, ROADMAP_SEEDS, isRoadmapOwnerProject } from '../src/roadmap-schema.ts'
import { MemoryLayer, MEMORY_EVIDENCE_HEADING } from 'dsh-master-devlog'

const pkgDir = join(dirname(fileURLToPath(import.meta.url)), '..')

describe('public source snapshot', () => {
  it('brand is public', () => {
    expect(EDITION).toBe('public')
    expect(IS_PUBLIC_EDITION).toBe(true)
    expect(BRAND.pluginId).toBe('dsh-master-dicklup')
    expect(BRAND.toolPrefix).toBe('dlp_')
    expect(Object.keys(BRAND).some((key) => /company/i.test(key))).toBe(false)
  })

  it('roadmap is open to real projects and starts empty', () => {
    expect(ROADMAP_OWNER_PROJECT_ID).toBe('')
    expect(isRoadmapOwnerProject(null)).toBe(false)
    expect(isRoadmapOwnerProject('')).toBe(false)
    expect(isRoadmapOwnerProject('any-project')).toBe(true)
    expect(ROADMAP_SEEDS).toEqual([])
    expect(ROADMAP_DISABLED_TEXT).toBe('本项目未启用路线图。')
  })

  it('bundled memory layer is importable', () => {
    expect(typeof MemoryLayer).toBe('function')
    expect(typeof MEMORY_EVIDENCE_HEADING).toBe('string')
  })

  it('package metadata and plugin row are publishable', () => {
    const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
    expect(pkg.name).toBe('dsh-master-dicklup')
    expect(pkg.version).toBe('1.0.4')
    expect(pkg.license).toBe('MIT')
    expect(pkg.repository?.url).toBe('https://github.com/paulmcfarlandsv575-netizen/dsh-master-dicklup.git')
    expect(pkg.dependencies).toBeUndefined()
    for (const s of ['preinstall', 'install', 'postinstall', 'prepare']) expect(pkg.scripts?.[s]).toBeUndefined()
    const cordis = readFileSync(join(pkgDir, 'cordis.patch.yml'), 'utf8')
    expect(cordis).toContain('name: dsh-master-dicklup')
    expect(cordis.toLowerCase()).not.toContain('company')
    expect(cordis).not.toContain('plugin-manager')
    expect(cordis).not.toMatch(/registry\s*:/)
  })

  it('both presets mount the present tool (1.0.2)', () => {
    const cordis = readFileSync(join(pkgDir, 'cordis.patch.yml'), 'utf8')
    expect(cordis.match(/name: '@deepseek-ai\/dsh-tool-present'/g)?.length).toBe(2)
    expect(cordis.match(/- id: present\b/g)?.length).toBe(2)
  })
})
