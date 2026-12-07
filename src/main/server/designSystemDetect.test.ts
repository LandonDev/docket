import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { detectDesignSystem } from '@shared/designSystem'
import { findComponentReadmes, REPO_JSON_MAX, repoFacts } from './designSystemDetect'

let root: string
let outside: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-ds-repo-'))
  outside = await mkdtemp(join(tmpdir(), 'tc-ds-outside-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

const put = async (rel: string, text = 'x'): Promise<void> => {
  await mkdir(dirname(join(root, rel)), { recursive: true })
  await writeFile(join(root, rel), text)
}

describe('repoFacts and the fill', () => {
  it("reads this repo's shape as Kobra on Base UI, with both docs and its preview", async () => {
    await put('package.json', JSON.stringify({ name: 'temp-code', dependencies: { '@base-ui/react': '1' }, devDependencies: { tailwindcss: '4' }, scripts: { 'ui:preview': 'bun scripts/ui-preview.ts', dev: 'electron-vite dev' } }))
    await put('components.json', JSON.stringify({ registries: { '@kobra': { url: 'https://kobra.systems/r/{name}.json' } } }))
    await put('docs/DESIGN.md')
    await put('src/renderer/src/components/README.md')
    await put('bun.lock')
    const facts = await repoFacts(root, ['kobra'])
    expect(facts.files).toEqual(['docs/DESIGN.md', 'src/renderer/src/components/README.md', 'bun.lock'])
    expect(detectDesignSystem(facts)).toMatchObject({
      name: 'Kobra on Base UI',
      docs: ['docs/DESIGN.md', 'src/renderer/src/components/README.md'],
      addon: 'kobra',
      preview: 'bun run ui:preview'
    })
  })

  it('reads a HeroUI repo, and finds its components README deeper down', async () => {
    await put('package.json', JSON.stringify({ dependencies: { '@heroui/react': '3' }, scripts: { dev: 'next dev' } }))
    await put('pnpm-lock.yaml')
    await put('apps/web/src/components/README.md')
    const ds = detectDesignSystem(await repoFacts(root))
    expect(ds).toMatchObject({ name: 'HeroUI', docs: ['apps/web/src/components/README.md'], preview: 'pnpm dev' })
    expect(ds).not.toHaveProperty('addon')
  })

  it('answers null for a folder with nothing in it, and for one that is not there', async () => {
    expect(detectDesignSystem(await repoFacts(root))).toBeNull()
    expect(await repoFacts(join(root, 'nope'))).toEqual({ files: [] })
  })

  it('reads no file through a link out of the folder, and no package.json past its cap', async () => {
    await writeFile(join(outside, 'package.json'), JSON.stringify({ dependencies: { '@heroui/react': '3' } }))
    await writeFile(join(outside, 'DESIGN.md'), 'secret')
    await symlink(join(outside, 'package.json'), join(root, 'package.json'))
    await symlink(join(outside, 'DESIGN.md'), join(root, 'DESIGN.md'))
    await put('components.json', 'x'.repeat(REPO_JSON_MAX + 1))
    expect(await repoFacts(root)).toEqual({ files: [] })
  })
})

describe('findComponentReadmes', () => {
  it('walks five folders down past no link, dot-folder or build output, nearest first', async () => {
    await put('components/README.md')
    await put('a/b/c/components/ui/README.md')
    await put('a/b/c/d/e/components/README.md')
    await put('node_modules/lib/components/README.md')
    await put('.cache/components/README.md')
    await put('dist/components/README.md')
    await put('docs/README.md')
    await mkdir(join(outside, 'components'), { recursive: true })
    await writeFile(join(outside, 'components', 'README.md'), 'x')
    await symlink(outside, join(root, 'linked'))
    expect(await findComponentReadmes(root)).toEqual(['components/README.md', 'a/b/c/components/ui/README.md'])
  })
})
