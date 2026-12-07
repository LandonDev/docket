import { z } from 'zod'

/**
 * A workspace's design system (docs/agents/prototype-threads.md "The design
 * system"): the component library its UI is built from, set once on the
 * workspace row and read by every prototype thread's first message, by an
 * implementation thread's one line, and by the views that show a look live
 * (its sizes and themes). He named the kit by hand in brief after brief; this
 * is that word, kept.
 */

export const DS_NAME_MAX = 60
export const DS_PATH_MAX = 120
export const DS_DOCS_MAX = 6
export const DS_ADDON_MAX = 40
export const DS_COMMAND_MAX = 120
export const DS_SIZES_MAX = 4
export const DS_THEMES_MAX = 4
export const DS_LABEL_MAX = 16
export const DS_QUERY_MAX = 40

/** A size a look is shown at: the page's own viewport, in CSS pixels. */
export const LookSizeSchema = z.object({
  name: z.string().min(1).max(DS_LABEL_MAX),
  width: z.number().int().min(240).max(3840),
  height: z.number().int().min(240).max(2400)
})
export type LookSize = z.infer<typeof LookSizeSchema>

/**
 * A theme a look is shown in. The frame asks for it two ways at once: the
 * page reads `prefers-color-scheme` as `scheme`, and the address takes
 * `query` when the library switches themes by one (`theme=dark`).
 */
export const LookThemeSchema = z.object({
  name: z.string().min(1).max(DS_LABEL_MAX),
  scheme: z.enum(['light', 'dark']),
  query: z.string().max(DS_QUERY_MAX).optional()
})
export type LookTheme = z.infer<typeof LookThemeSchema>

export const DesignSystemSchema = z.object({
  /** the library, as he says it: "Kobra on Base UI" */
  name: z.string().min(1).max(DS_NAME_MAX),
  /** where its components and rules are written: paths in the repo, from its root */
  docs: z.array(z.string().min(1).max(DS_PATH_MAX)).max(DS_DOCS_MAX),
  /** the add-on that serves the library, when there is one ("kobra", "heroui") */
  addon: z.string().max(DS_ADDON_MAX).optional(),
  /** the command that previews a page or a part ("bun run ui:preview") */
  preview: z.string().max(DS_COMMAND_MAX).optional(),
  sizes: z.array(LookSizeSchema).max(DS_SIZES_MAX),
  themes: z.array(LookThemeSchema).max(DS_THEMES_MAX)
})
export type DesignSystem = z.infer<typeof DesignSystemSchema>

export const DEFAULT_LOOK_SIZES: readonly LookSize[] = [
  { name: 'Desktop', width: 1280, height: 800 },
  { name: 'Phone', width: 390, height: 844 }
]
export const DEFAULT_LOOK_THEMES: readonly LookTheme[] = [
  { name: 'Light', scheme: 'light' },
  { name: 'Dark', scheme: 'dark' }
]

/** The sizes a workspace's looks are shown at: its own, else a desktop and a phone. */
export const lookSizesOf = (ds: DesignSystem | null | undefined): readonly LookSize[] => (ds?.sizes.length ? ds.sizes : DEFAULT_LOOK_SIZES)
/** The themes a workspace's looks are shown in: its own, else light and dark. */
export const lookThemesOf = (ds: DesignSystem | null | undefined): readonly LookTheme[] => (ds?.themes.length ? ds.themes : DEFAULT_LOOK_THEMES)

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** A repo path as kept: forward slashes, no leading `./` or `/`. */
const cleanPath = (path: string): string =>
  oneLine(path)
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/^\/+/, '')

const distinct = <T>(items: readonly T[], key: (item: T) => string): T[] => {
  const seen = new Set<string>()
  return items.filter((item) => {
    const k = key(item).toLowerCase()
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/** Where a setting that cannot be kept goes wrong: the part of the form, the row of a list, and the words for it. */
export interface DesignSystemProblem {
  part: 'name' | 'docs' | 'addon' | 'preview' | 'sizes' | 'themes'
  /** The row of Sizes or Themes it names. */
  index?: number
  /** That row's field. */
  field?: 'name' | 'width' | 'height' | 'scheme' | 'query'
  words: string
}

/** A string's size as a prompt counts it: the budgets are bytes, and one letter can be three. */
const bytes = (text: string): number => new TextEncoder().encode(text).length

/**
 * What he typed, made the row's shape: trimmed, empty parts dropped, a path
 * kept inside the repo. Else what is wrong with it and where, in words a
 * form can show under that part. Every cap on words is a cap on bytes, so
 * a setting that is kept always fits the first messages it is said in.
 */
export function readDesignSystem(input: unknown): DesignSystem | DesignSystemProblem {
  const raw = (input ?? {}) as Partial<Record<keyof DesignSystem, unknown>>
  const name = oneLine(typeof raw.name === 'string' ? raw.name : '')
  if (!name) return { part: 'name', words: 'A design system needs a name.' }
  if (bytes(name) > DS_NAME_MAX) return { part: 'name', words: `The name is ${DS_NAME_MAX} characters at most.` }
  const docs = distinct((Array.isArray(raw.docs) ? raw.docs : []).filter((p): p is string => typeof p === 'string').map(cleanPath).filter(Boolean), (p) => p)
  if (docs.some((p) => p.split('/').includes('..'))) return { part: 'docs', words: 'A docs path stays inside the repo: no “..”.' }
  if (docs.length > DS_DOCS_MAX || docs.some((p) => bytes(p) > DS_PATH_MAX)) return { part: 'docs', words: `${DS_DOCS_MAX} docs paths at most, each ${DS_PATH_MAX} characters at most.` }
  const addon = oneLine(typeof raw.addon === 'string' ? raw.addon : '')
  if (bytes(addon) > DS_ADDON_MAX) return { part: 'addon', words: `The add-on's name is ${DS_ADDON_MAX} characters at most.` }
  const preview = oneLine(typeof raw.preview === 'string' ? raw.preview : '')
  if (bytes(preview) > DS_COMMAND_MAX) return { part: 'preview', words: `The preview command is ${DS_COMMAND_MAX} characters at most.` }

  const sizes = distinct(Array.isArray(raw.sizes) ? raw.sizes.map((s) => ({ ...(s as LookSize), name: oneLine(String((s as LookSize)?.name ?? '')) })) : [], (s) => s.name)
  if (sizes.length > DS_SIZES_MAX) return { part: 'sizes', words: `${DS_SIZES_MAX} sizes at most.` }
  for (const [index, size] of sizes.entries()) {
    const at = { part: 'sizes' as const, index }
    if (!size.name) return { ...at, field: 'name', words: 'Each size needs a name.' }
    if (bytes(size.name) > DS_LABEL_MAX) return { ...at, field: 'name', words: `A size's name is ${DS_LABEL_MAX} characters at most.` }
    if (!Number.isInteger(size.width) || size.width < 240 || size.width > 3840) return { ...at, field: 'width', words: `${size.name}’s width is 240 to 3840.` }
    if (!Number.isInteger(size.height) || size.height < 240 || size.height > 2400) return { ...at, field: 'height', words: `${size.name}’s height is 240 to 2400.` }
  }
  const themes = distinct(
    Array.isArray(raw.themes)
      ? raw.themes.map((t) => {
          const theme = t as LookTheme
          const query = oneLine(String(theme?.query ?? '')).replace(/^[?&]+/, '')
          return { name: oneLine(String(theme?.name ?? '')), scheme: theme?.scheme, ...(query ? { query } : {}) }
        })
      : [],
    (t) => t.name
  )
  if (themes.length > DS_THEMES_MAX) return { part: 'themes', words: `${DS_THEMES_MAX} themes at most.` }
  for (const [index, theme] of themes.entries()) {
    const at = { part: 'themes' as const, index }
    if (!theme.name) return { ...at, field: 'name', words: 'Each theme needs a name.' }
    if (bytes(theme.name) > DS_LABEL_MAX) return { ...at, field: 'name', words: `A theme's name is ${DS_LABEL_MAX} characters at most.` }
    if (theme.scheme !== 'light' && theme.scheme !== 'dark') return { ...at, field: 'scheme', words: `${theme.name} is light or dark.` }
    if (bytes(theme.query ?? '') > DS_QUERY_MAX) return { ...at, field: 'query', words: `${theme.name}’s query is ${DS_QUERY_MAX} characters at most.` }
  }
  const parsed = DesignSystemSchema.safeParse({ name, docs, ...(addon ? { addon } : {}), ...(preview ? { preview } : {}), sizes, themes })
  return parsed.success ? parsed.data : { part: 'name', words: 'That design system cannot be kept.' }
}

/** `readDesignSystem` for a caller that wants the setting or the words alone (the host's write). */
export function cleanDesignSystem(input: unknown): DesignSystem | string {
  const read = readDesignSystem(input)
  return 'words' in read ? read.words : read
}

const list = (items: readonly string[]): string => (items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)

/** "Desktop 1280×800 and Phone 390×844". */
export const sizesWords = (sizes: readonly LookSize[]): string => list(sizes.map((s) => `${s.name} ${s.width}×${s.height}`))
/** "Light and Dark". */
export const themesWords = (themes: readonly LookTheme[]): string => list(themes.map((t) => t.name))

/** How many docs paths a first message names: the first ones, so a long list cannot swell every thread's first message. */
export const DS_DOCS_SAID = 2

/**
 * What a prototype thread's first message says of the workspace's design
 * system (threads.ts `designSystemNote`): the library, where it is written,
 * how a look is previewed and what it is shown at.
 */
export function designSystemWords(ds: DesignSystem): string {
  const written = [
    ds.docs.length ? `its components and rules are written in ${list(ds.docs.slice(0, DS_DOCS_SAID))}` : '',
    ds.addon ? `the ${ds.addon} add-on serves its components` : ''
  ].filter(Boolean)
  const parts = [
    `this workspace builds with ${ds.name}${written.length ? `: ${written.join(', and ')}` : ''}. Read it before you draw anything.`,
    ds.preview ? `Preview a page or a part with \`${ds.preview}\`.` : '',
    `Show each look at ${sizesWords(lookSizesOf(ds))}, in ${themesWords(lookThemesOf(ds))}: he switches between them on the look, so each must hold at every one.`
  ]
  return parts.filter(Boolean).join(' ')
}

/** The pointer line's size, in bytes: a setting near its caps says less, so the build's first message keeps to its budget. */
export const DS_POINTER_MAX = 320

/**
 * The one line a build thread's first message carries where its workspace
 * names a design system: the library, where it is written and the preview
 * command. A setting too long for the line (`DS_POINTER_MAX`) gives way
 * from its end: the second path, then the preview command, then the add-on.
 * The library's name and its first path always stand.
 */
export function designSystemPointer(ds: DesignSystem): string {
  const line = (docs: number, addon: boolean, preview: boolean): string => {
    const where = [ds.docs.length ? list(ds.docs.slice(0, docs)) : '', addon && ds.addon ? `the ${ds.addon} add-on` : ''].filter(Boolean).join('; ')
    return `Design system: this workspace's UI is built with ${ds.name}${where ? ` (${where})` : ''}${preview && ds.preview ? `, previewed with \`${ds.preview}\`` : ''}. Read it before any UI work; use its components and tokens only.`
  }
  const whole = line(DS_DOCS_SAID, true, true)
  if (bytes(whole) <= DS_POINTER_MAX) return whole
  // With no path the add-on is the one place named, and stays.
  const shorter = [line(1, true, true), line(1, true, false), ...(ds.docs.length ? [line(1, false, false)] : [])]
  return shorter.find((each) => bytes(each) <= DS_POINTER_MAX) ?? shorter[shorter.length - 1]
}

// ── filling it from the repo ──────────────────────────────────────────

/** The files a repo may keep its design system in, from its root; the host says which exist. */
export const DESIGN_DOC_CANDIDATES: readonly string[] = [
  'docs/DESIGN.md',
  'DESIGN.md',
  'docs/design.md',
  'docs/design-system.md',
  'docs/DESIGN-SYSTEM.md',
  '.impeccable.md',
  'src/components/README.md',
  'src/components/ui/README.md',
  'components/README.md',
  'components/ui/README.md',
  'app/components/README.md',
  'src/renderer/src/components/README.md',
  'src/renderer/src/components/ui/README.md'
]
/** The lockfiles that say which package manager runs the repo's scripts. */
export const LOCKFILES: readonly { file: string; run: string }[] = [
  { file: 'bun.lock', run: 'bun run' },
  { file: 'bun.lockb', run: 'bun run' },
  { file: 'pnpm-lock.yaml', run: 'pnpm' },
  { file: 'yarn.lock', run: 'yarn' },
  { file: 'package-lock.json', run: 'npm run' }
]

/** What the host read of a repo for the fill (src/main/server/designSystemDetect.ts). */
export interface RepoFacts {
  /** package.json's text, when the folder has one */
  packageJson?: string
  /** components.json's text (a shadcn registry list), when there is one */
  componentsJson?: string
  /** which of the candidate docs and lockfiles exist, and any components README found deeper, as repo paths */
  files: readonly string[]
  /** the add-ons this host serves, by name */
  addons?: readonly string[]
}

/** A library by the package that brings it, most telling first; `addon` is the add-on that serves it where one exists. */
const LIBRARIES: readonly { dep: RegExp; name: string; addon?: string }[] = [
  { dep: /^@heroui-pro\/react$/, name: 'HeroUI Pro', addon: 'heroui' },
  { dep: /^@heroui\/react$/, name: 'HeroUI', addon: 'heroui' },
  { dep: /^heroui-native(-pro)?$/, name: 'HeroUI Native', addon: 'heroui' },
  { dep: /^@nextui-org\/react$/, name: 'NextUI' },
  { dep: /^@mui\/material$/, name: 'MUI' },
  { dep: /^@chakra-ui\/react$/, name: 'Chakra UI' },
  { dep: /^@mantine\/core$/, name: 'Mantine' },
  { dep: /^antd$/, name: 'Ant Design' },
  { dep: /^@radix-ui\/themes$/, name: 'Radix Themes' },
  { dep: /^@base-ui(-components)?\/react$/, name: 'Base UI' },
  { dep: /^@radix-ui\/react-/, name: 'Radix' }
]

/** The script that previews UI, most exact first. */
const PREVIEW_SCRIPTS = ['ui:preview', 'preview:ui', 'storybook', 'dev', 'start'] as const

function json(text: string | undefined): Record<string, unknown> | null {
  if (!text) return null
  try {
    const value: unknown = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * A design system read off a repo, for him to correct: the library from its
 * packages (a registry named in components.json first, since Kobra and the
 * like sit over a base library), the docs that exist, the preview script,
 * and a desktop and a phone in light and dark. Null when the folder says
 * nothing: no package.json and no design doc.
 */
export function detectDesignSystem(facts: RepoFacts): DesignSystem | null {
  const pkg = json(facts.packageJson)
  const deps = { ...((pkg?.dependencies as Record<string, string>) ?? {}), ...((pkg?.devDependencies as Record<string, string>) ?? {}) }
  const names = Object.keys(deps)
  // The candidates first, then a components README the host found deeper in the repo.
  const found = facts.files.filter((p) => !DESIGN_DOC_CANDIDATES.includes(p) && /(^|\/)components(\/ui)?\/README\.md$/.test(p))
  const docs = [...DESIGN_DOC_CANDIDATES.filter((p) => facts.files.includes(p)), ...found].slice(0, DS_DOCS_MAX)
  if (!pkg && !docs.length) return null

  const base = LIBRARIES.find((lib) => names.some((dep) => lib.dep.test(dep)))
  const components = json(facts.componentsJson)
  const registries = Object.keys((components?.registries as Record<string, unknown>) ?? {}).map((key) => key.replace(/^@/, ''))
  const registry = registries.find((key) => key && key !== 'shadcn')
  const titled = registry ? registry[0].toUpperCase() + registry.slice(1) : null
  const minimals = names.some((dep) => /minimal/i.test(dep)) || /minimal/i.test(String(pkg?.name ?? ''))
  let name = base?.name ?? (components ? 'shadcn/ui' : names.includes('tailwindcss') ? 'Tailwind, no component library' : '')
  if (base?.name === 'MUI' && minimals) name = 'Minimals on MUI'
  if (titled) name = base && base.name !== 'Radix' ? `${titled} on ${base.name}` : titled
  if (!name) name = docs.length ? 'The repo’s own components' : ''
  if (!name) return null

  const served = (facts.addons ?? []).map((a) => a.toLowerCase())
  const addon = [registry?.toLowerCase(), base?.addon].find((a): a is string => !!a && served.includes(a))
  const scripts = (pkg?.scripts as Record<string, string>) ?? {}
  const script = PREVIEW_SCRIPTS.find((s) => typeof scripts[s] === 'string')
  const run = LOCKFILES.find((lock) => facts.files.includes(lock.file))?.run ?? 'npm run'
  return {
    name: name.slice(0, DS_NAME_MAX),
    docs,
    ...(addon ? { addon } : {}),
    ...(script ? { preview: `${run} ${script}` } : {}),
    sizes: [...DEFAULT_LOOK_SIZES],
    themes: [...DEFAULT_LOOK_THEMES]
  }
}

// ── the wire ──────────────────────────────────────────────────────────

const request = <M extends string, P extends z.ZodType>(method: M, params: P) => z.object({ id: z.string(), method: z.literal(method), params })

export const DesignSystemRequestSchemas = [
  // A workspace's design system, or null to clear it (admin). A linked workspace's is written on its settings home
  // first, as its name is (projectSettingsSync.ts); the `workspaces` push carries the row.
  request('workspace.setDesignSystem', z.object({ workspaceId: z.string(), designSystem: DesignSystemSchema.nullable() })),
  // → DesignSystem | null: what the repo says of its own design system (package.json, components.json, the docs that
  //   exist), for him to correct before he saves it. Writes nothing.
  request('workspace.detectDesignSystem', z.object({ workspaceId: z.string() }))
] as const
