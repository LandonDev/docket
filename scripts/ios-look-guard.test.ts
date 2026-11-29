import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { IOS_SYSTEM_SYMBOLS } from './lib/ios-icons'
import { EXCEPTIONS, PENDING } from './lib/ios-look-pending'

/**
 * The phone's look guard (docs/IOS-DESIGN.md "Visual system"): every screen draws through the kit in
 * ios/TempCode/Sources/Design, so none names a system colour, an SF Symbol, an inset-grouped list, a
 * large title, a ContentUnavailableView but the search form, glass or a Material, a bordered button,
 * a redaction or the old shimmer. Design/ holds the kit and may name glass. A line that carries
 * `// shim: goes at the Hold` is an old call shape kept while the screens move. The folders and files
 * not yet brought over are skipped by scripts/lib/ios-look-pending.ts; each piece deletes its lines.
 */
const APP = resolve(import.meta.dirname, '../ios/TempCode')
const ROOTS = ['Sources', 'ShareExtension', 'Activity']
const SHIM = '// shim: goes at the Hold'

type Rule = { name: string; pattern: RegExp; why: string; inDesign: boolean }

export const RULES: Rule[] = [
  {
    name: 'colour',
    pattern:
      /\bColor\(\s*(?:uiColor:\s*)?\.(?:label|secondaryLabel|tertiaryLabel|quaternaryLabel|separator|opaqueSeparator|placeholderText|link|system\w+|secondarySystem\w+|tertiarySystem\w+|quaternarySystem\w+)\b|\bUIColor\.(?:label|secondaryLabel|tertiaryLabel|quaternaryLabel|separator|opaqueSeparator|placeholderText|link|system\w+|secondarySystem\w+|tertiarySystem\w+)\b|\bColor\.(?:blue|red|green|orange|yellow|purple|pink|gray|indigo|teal|cyan|mint|brown|primary|secondary|accentColor)\b|\.accentColor\b|\bColor\(\s*red:|\.(?:foregroundStyle|foregroundColor|tint|fill|background|stroke)\(\s*\.(?:blue|red|green|orange|yellow|purple|pink|gray|indigo|teal|cyan|mint|brown)\b/,
    why: 'name a token: Surface, Ink, Edge, Tint (Design/Tokens.swift)',
    inDesign: true,
  },
  {
    name: 'symbol',
    pattern: /\bsystemName:|\bsystemImage:/,
    why: 'draw an Icon: Glyph(.name), Label(_:icon:), Button(_:icon:), Image(icon:)',
    inDesign: true,
  },
  {
    name: 'grouped',
    pattern: /\.listStyle\(\s*\.(?:insetGrouped|grouped)\b|\.listStyle\(\s*(?:Inset)?GroupedListStyle\(/,
    why: 'a plain list on the ground: List { … }.tcList()',
    inDesign: true,
  },
  {
    name: 'title',
    pattern: /TitleDisplayMode\(\s*\.(?:large|automatic)\b/,
    why: 'one inline bar: .navigationTitle with .tcTitle',
    inDesign: true,
  },
  {
    name: 'unavailable',
    pattern: /\bContentUnavailableView\b(?!\s*\.search)/,
    why: 'EmptyState (only the search form stays the system’s)',
    inDesign: true,
  },
  {
    name: 'glass',
    pattern:
      /\.glassEffect\(|\bglassEffectID\(|\bGlassEffectContainer\b|\.buttonStyle\(\s*\.glass|\bGlassButtonStyle\b|\.(?:ultraThin|thin|regular|thick|ultraThick)Material\b|\bMaterial\b/,
    why: 'glass comes through the kit: tcButton(.floating(…)), tcGlass, tcBottomBar, tcToast',
    inDesign: false,
  },
  {
    name: 'bordered',
    pattern: /\.bordered(?:Prominent)?\b|\bBordered(?:Prominent)?ButtonStyle\b|\.buttonBorderShape\(/,
    why: 'tcButton(.primary | .secondary | .destructive | .ghost)',
    inDesign: true,
  },
  {
    name: 'redacted',
    pattern: /\.redacted\(/,
    why: 'Bones { sample rows } or Bones.block(height:)',
    inDesign: true,
  },
  {
    name: 'shimmer',
    pattern: /\bShimmer\(/,
    why: 'Bones.block(height:)',
    inDesign: true,
  },
]

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (name.endsWith('.swift')) out.push(path)
  }
  return out
}

/** Whether a pending path (a folder ending in `/`, a prefix ending in `*`, or one file) holds `file`. */
export function covers(path: string, file: string): boolean {
  if (path.endsWith('/')) return file.startsWith(path)
  if (path.endsWith('*')) return file.startsWith(path.slice(0, -1))
  return file === path
}

/** Each line's code, comments cut, with its number; a shim's line drops out. */
function codeLines(text: string): { n: number; code: string }[] {
  const out: { n: number; code: string }[] = []
  const lines = text.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' ')).split('\n')
  lines.forEach((raw, i) => {
    if (raw.includes(SHIM)) return
    const code = raw.replace(/\/\/.*$/, '')
    if (code.trim()) out.push({ n: i + 1, code })
  })
  return out
}

const SYSTEM = Object.keys(IOS_SYSTEM_SYMBOLS)

/** The guard's findings in one file's text, as `line rule`. */
export function findings(file: string, text: string): string[] {
  const design = file.startsWith('Sources/Design/')
  const allowed = new Set(EXCEPTIONS.filter((e) => e.path === file).map((e) => e.rule))
  const found: string[] = []
  for (const { n, code } of codeLines(text)) {
    for (const rule of RULES) {
      if (design && !rule.inDesign) continue
      if (allowed.has(rule.name)) continue
      if (!rule.pattern.test(code)) continue
      if (rule.name === 'symbol' && SYSTEM.some((name) => code.includes(`"${name}"`))) continue
      found.push(`${file}:${n} ${rule.name}: ${rule.why}`)
    }
  }
  return found
}

const files = ROOTS.flatMap((root) => walk(join(APP, root))).map((path) => relative(APP, path))
const held = files.filter((file) => !PENDING.some((p) => covers(p.path, file)))

describe("the phone's look guard", () => {
  it('finds no system colour, SF Symbol, grouped list, large title, unavailable view, stray glass, bordered button, redaction or shimmer in the files brought over', () => {
    const problems = held.flatMap((file) => findings(file, readFileSync(join(APP, file), 'utf8')))
    expect(problems).toEqual([])
  })

  it('holds the kit itself and the root files', () => {
    expect(held.some((f) => f.startsWith('Sources/Design/'))).toBe(true)
    expect(held).toContain('Sources/Shell/RootView.swift')
    expect(PENDING.some((p) => p.path.startsWith('Sources/Design'))).toBe(false)
  })

  it('names only paths that exist, and every exception has its reason', () => {
    for (const p of PENDING) {
      const target = p.path.replace(/\*$/, '')
      const real = p.path.endsWith('*') ? files.some((f) => f.startsWith(target)) : existsSync(join(APP, target))
      expect(real, `${p.path} (${p.piece}) is gone: delete its line`).toBe(true)
    }
    for (const e of EXCEPTIONS) {
      expect(existsSync(join(APP, e.path)), e.path).toBe(true)
      expect(RULES.map((r) => r.name)).toContain(e.rule)
      expect(e.reason.length).toBeGreaterThan(20)
    }
  })

  it('catches each pattern and lets the kit, a shim and the search form through', () => {
    const hit = (code: string, file = 'Sources/Shell/X.swift') => findings(file, code).map((f) => f.split(' ')[1].replace(':', ''))
    expect(hit('Text("x").foregroundStyle(Color(.secondaryLabel))')).toEqual(['colour'])
    expect(hit('Rectangle().fill(Color.blue)')).toEqual(['colour'])
    expect(hit('Image(systemName: "folder")')).toEqual(['symbol'])
    expect(hit('Image(systemName: "keyboard.chevron.compact.down")')).toEqual([])
    expect(hit('List {}.listStyle(.insetGrouped)')).toEqual(['grouped'])
    expect(hit('x.navigationBarTitleDisplayMode(.large)')).toEqual(['title'])
    expect(hit('ContentUnavailableView("No", systemImage: "x")')).toEqual(['symbol', 'unavailable'])
    expect(hit('ContentUnavailableView.search(text: q)')).toEqual([])
    expect(hit('x.background(.ultraThinMaterial)')).toEqual(['glass'])
    expect(hit('x.background(.ultraThinMaterial)', 'Sources/Design/Glass.swift')).toEqual([])
    expect(hit('Button("x") {}.buttonStyle(.borderedProminent)')).toEqual(['bordered'])
    expect(hit('row.redacted(reason: .placeholder)')).toEqual(['redacted'])
    expect(hit('row.redacted(reason: .placeholder)', 'Sources/Design/Bones.swift')).toEqual([])
    expect(hit('Shimmer(height: 40)')).toEqual(['shimmer'])
    expect(hit('init(_ s: String, systemImage: String?) {} // shim: goes at the Hold')).toEqual([])
    expect(hit('// Image(systemName: "folder") in a comment')).toEqual([])
    expect(hit('Glyph(.folder).foregroundStyle(Ink.muted)')).toEqual([])
  })

  it('reads folders, prefixes and files in the pending list', () => {
    expect(covers('Sources/Work/Mail/', 'Sources/Work/Mail/MailScreen.swift')).toBe(true)
    expect(covers('Sources/Work/Outbox*', 'Sources/Work/OutboxScreen.swift')).toBe(true)
    expect(covers('Sources/MediaImage.swift', 'Sources/MediaImage.swift')).toBe(true)
    expect(covers('Sources/Shell/HomeView.swift', 'Sources/Shell/HomeViewModel.swift')).toBe(false)
  })
})
