import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LOOK_SIZES,
  DEFAULT_LOOK_THEMES,
  DS_COMMAND_MAX,
  DS_DOCS_MAX,
  DS_NAME_MAX,
  cleanDesignSystem,
  readDesignSystem,
  DS_POINTER_MAX,
  designSystemPointer,
  designSystemWords,
  detectDesignSystem,
  lookSizesOf,
  lookThemesOf,
  sizesWords,
  themesWords,
  type DesignSystem
} from './designSystem'

const KOBRA: DesignSystem = {
  name: 'Kobra on Base UI',
  docs: ['docs/DESIGN.md', 'src/renderer/src/components/README.md'],
  addon: 'kobra',
  preview: 'bun run ui:preview',
  sizes: [...DEFAULT_LOOK_SIZES],
  themes: [...DEFAULT_LOOK_THEMES]
}

describe('cleanDesignSystem', () => {
  it('trims, drops empty parts, keeps paths inside the repo and drops repeats', () => {
    expect(
      cleanDesignSystem({
        name: '  Kobra   on Base UI ',
        docs: ['./docs/DESIGN.md', '/docs/DESIGN.md', ' ', 'src\\components\\README.md', 7],
        addon: '  ',
        preview: ' bun run   ui:preview ',
        sizes: [
          { name: ' Desktop ', width: 1280, height: 800 },
          { name: 'desktop', width: 1440, height: 900 }
        ],
        themes: [{ name: 'Dark', scheme: 'dark', query: '?theme=dark' }]
      })
    ).toEqual({
      name: 'Kobra on Base UI',
      docs: ['docs/DESIGN.md', 'src/components/README.md'],
      preview: 'bun run ui:preview',
      sizes: [{ name: 'Desktop', width: 1280, height: 800 }],
      themes: [{ name: 'Dark', scheme: 'dark', query: 'theme=dark' }]
    })
  })

  it('refuses in words a setting it cannot keep', () => {
    expect(cleanDesignSystem({ name: '  ' })).toBe('A design system needs a name.')
    expect(cleanDesignSystem(null)).toBe('A design system needs a name.')
    expect(cleanDesignSystem({ name: 'K', docs: ['../secret.md'] })).toBe('A docs path stays inside the repo: no “..”.')
    expect(cleanDesignSystem({ name: 'x'.repeat(DS_NAME_MAX + 1) })).toBe(`The name is ${DS_NAME_MAX} characters at most.`)
    expect(cleanDesignSystem({ name: 'K', docs: Array.from({ length: DS_DOCS_MAX + 1 }, (_, i) => `d${i}.md`) })).toMatch(/docs paths at most/)
    expect(cleanDesignSystem({ name: 'K', sizes: [{ name: 'Tiny', width: 10, height: 10 }] })).toBe('Tiny’s width is 240 to 3840.')
    expect(cleanDesignSystem({ name: 'K', themes: [{ name: 'Sepia', scheme: 'sepia' }] })).toBe('Sepia is light or dark.')
  })

  it('says where: the part of the form, the row and its field', () => {
    const sizes = [
      { name: 'Desktop', width: 1280, height: 800 },
      { name: 'Phone', width: 100, height: 844 }
    ]
    expect(readDesignSystem({ name: 'K', sizes })).toEqual({ part: 'sizes', index: 1, field: 'width', words: 'Phone’s width is 240 to 3840.' })
    expect(readDesignSystem({ name: 'K', sizes: [{ name: 'Tall', width: 400, height: 9000 }] })).toMatchObject({ part: 'sizes', index: 0, field: 'height', words: 'Tall’s height is 240 to 2400.' })
    expect(readDesignSystem({ name: 'K', sizes: [{ name: '', width: 400, height: 400 }] })).toMatchObject({ part: 'sizes', field: 'name', words: 'Each size needs a name.' })
    expect(readDesignSystem({ name: 'K', sizes: Array.from({ length: 5 }, (_, i) => ({ name: `S${i}`, width: 400, height: 400 })) })).toEqual({ part: 'sizes', words: '4 sizes at most.' })
    expect(readDesignSystem({ name: 'K', themes: [{ name: 'Dark', scheme: 'dark', query: 'q'.repeat(41) }] })).toMatchObject({ part: 'themes', index: 0, field: 'query' })
    expect(readDesignSystem({ name: 'K', preview: 'c'.repeat(DS_COMMAND_MAX + 1) })).toMatchObject({ part: 'preview' })
  })

  it('caps words by their bytes, as the prompts that say them are counted', () => {
    // Sixty letters of three bytes each fit the cap in letters and are three times it in bytes.
    expect(cleanDesignSystem({ name: '設'.repeat(DS_NAME_MAX) })).toBe(`The name is ${DS_NAME_MAX} characters at most.`)
    expect(cleanDesignSystem({ name: 'K', docs: [`docs/${'設'.repeat(60)}.md`] })).toMatch(/docs paths at most/)
    expect(cleanDesignSystem({ name: 'K', sizes: [{ name: '設'.repeat(6), width: 400, height: 400 }] })).toMatch(/A size's name is/)
    expect(typeof cleanDesignSystem({ name: '設'.repeat(DS_NAME_MAX / 3) })).toBe('object')
  })
})

describe('the words a thread reads', () => {
  it('falls back to a desktop and a phone, in light and dark', () => {
    expect(lookSizesOf(null)).toBe(DEFAULT_LOOK_SIZES)
    expect(lookThemesOf({ ...KOBRA, themes: [] })).toBe(DEFAULT_LOOK_THEMES)
    expect(sizesWords(DEFAULT_LOOK_SIZES)).toBe('Desktop 1280×800 and Phone 390×844')
    expect(themesWords(DEFAULT_LOOK_THEMES)).toBe('Light and Dark')
    expect(themesWords([{ name: 'Dim', scheme: 'dark' }])).toBe('Dim')
  })

  it("a prototype's words name the library, its docs and add-on, the preview, the sizes and the themes", () => {
    expect(designSystemWords(KOBRA)).toBe(
      'this workspace builds with Kobra on Base UI: its components and rules are written in docs/DESIGN.md and src/renderer/src/components/README.md, and the kobra add-on serves its components. Read it before you draw anything. Preview a page or a part with `bun run ui:preview`. Show each look at Desktop 1280×800 and Phone 390×844, in Light and Dark: he switches between them on the look, so each must hold at every one.'
    )
    expect(designSystemWords({ name: 'MUI', docs: [], sizes: [], themes: [] })).toBe(
      'this workspace builds with MUI. Read it before you draw anything. Show each look at Desktop 1280×800 and Phone 390×844, in Light and Dark: he switches between them on the look, so each must hold at every one.'
    )
  })

  it("a build's one line, with the first two docs alone", () => {
    expect(designSystemPointer({ name: 'MUI', docs: [], sizes: [], themes: [] })).toBe("Design system: this workspace's UI is built with MUI. Read it before any UI work; use its components and tokens only.")
    const many = designSystemPointer({ ...KOBRA, docs: ['a.md', 'b.md', 'c.md', 'd.md'] })
    expect(many).toContain('(a.md and b.md; the kobra add-on), previewed with `bun run ui:preview`.')
    // A setting near its caps says less, from the end: the second path, the preview command, the add-on.
    const long = (n: number): string => `docs/${'d'.repeat(n - 8)}.md`
    const size = (text: string): number => new TextEncoder().encode(text).length
    const twoLong = designSystemPointer({ ...KOBRA, docs: [long(100), long(100)] })
    expect(twoLong).toContain(`(${long(100)}; the kobra add-on), previewed with`)
    const atCaps = designSystemPointer({ name: 'N'.repeat(60), docs: [long(120), long(120)], addon: 'a'.repeat(40), preview: 'p'.repeat(120), sizes: [], themes: [] })
    expect(atCaps).toBe(`Design system: this workspace's UI is built with ${'N'.repeat(60)} (${long(120)}). Read it before any UI work; use its components and tokens only.`)
    expect(size(atCaps)).toBeLessThanOrEqual(DS_POINTER_MAX)
    // With no path the add-on is the place named, and stays when the command goes.
    const addonOnly = designSystemPointer({ name: 'N'.repeat(60), docs: [], addon: 'a'.repeat(40), preview: 'p'.repeat(120), sizes: [], themes: [] })
    expect(addonOnly).toContain(`(the ${'a'.repeat(40)} add-on). Read it`)
    expect(size(designSystemPointer(KOBRA))).toBeLessThanOrEqual(DS_POINTER_MAX)
    expect(many).not.toContain('c.md')
  })
})

describe('detectDesignSystem', () => {
  const pkg = (deps: Record<string, string>, scripts: Record<string, string> = {}, name = 'app'): string => JSON.stringify({ name, dependencies: deps, scripts })

  it("reads this repo's shape as Kobra on Base UI, with both docs and its preview", () => {
    expect(
      detectDesignSystem({
        packageJson: pkg({ '@base-ui/react': '1', tailwindcss: '4' }, { 'ui:preview': 'bun scripts/ui-preview.ts', dev: 'electron-vite dev' }),
        componentsJson: JSON.stringify({ registries: { '@kobra': { url: 'https://kobra.systems/r/{name}.json' } } }),
        files: ['docs/DESIGN.md', 'src/renderer/src/components/README.md', 'bun.lock'],
        addons: ['kobra']
      })
    ).toEqual({ ...KOBRA })
  })

  it('reads a HeroUI repo, its add-on only where this host serves it', () => {
    const facts = { packageJson: pkg({ '@heroui/react': '3' }, { dev: 'next dev' }), files: ['pnpm-lock.yaml'] }
    expect(detectDesignSystem(facts)).toEqual({ name: 'HeroUI', docs: [], preview: 'pnpm dev', sizes: [...DEFAULT_LOOK_SIZES], themes: [...DEFAULT_LOOK_THEMES] })
    expect(detectDesignSystem({ ...facts, addons: ['HeroUI'] })?.addon).toBe('heroui')
  })

  it('names Minimals on MUI, a bare shadcn registry, and Tailwind alone', () => {
    expect(detectDesignSystem({ packageJson: pkg({ '@mui/material': '6' }, {}, 'minimal-kit'), files: [] })?.name).toBe('Minimals on MUI')
    expect(detectDesignSystem({ packageJson: pkg({ '@radix-ui/react-dialog': '1' }), componentsJson: JSON.stringify({ registries: { '@acme': {} } }), files: [] })?.name).toBe('Acme')
    expect(detectDesignSystem({ packageJson: pkg({}), componentsJson: '{}', files: [] })?.name).toBe('shadcn/ui')
    expect(detectDesignSystem({ packageJson: pkg({ tailwindcss: '4' }), files: [] })?.name).toBe('Tailwind, no component library')
  })

  it('takes a components README found deeper, after the candidates', () => {
    const found = detectDesignSystem({ files: ['DESIGN.md', 'packages/web/src/components/README.md', 'apps/x/components/ui/README.md', 'notes/README.md'] })
    expect(found).toMatchObject({ name: 'The repo’s own components', docs: ['DESIGN.md', 'packages/web/src/components/README.md', 'apps/x/components/ui/README.md'] })
    expect(found).not.toHaveProperty('preview')
  })

  it('answers null for a folder that says nothing', () => {
    expect(detectDesignSystem({ files: [] })).toBeNull()
    expect(detectDesignSystem({ packageJson: 'not json', files: ['yarn.lock'] })).toBeNull()
    expect(detectDesignSystem({ packageJson: pkg({ lodash: '4' }), files: [] })).toBeNull()
  })
})
