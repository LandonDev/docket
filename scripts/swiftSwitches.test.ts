import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CAPABILITIES } from '../src/shared/capabilities'
import { ACT_KINDS, HELD_STATES } from '../src/shared/work/acts'
import { CHIP_KINDS } from '../src/shared/work/canvas'
import { PILLAR_IDS } from '../src/shared/work/ids'

/**
 * The phone's switches over the contract's names, and its type names, held on the box. A build that adds a capability, a held act kind,
 * a chip kind or a pillar regenerates the Swift contract, and every Swift `switch` over that enum with no `default` stops compiling;
 * only the Mac's publish gate would notice. This reads each such switch as text and names the case it lacks and the
 * file to add it to.
 *
 * A switch counts as one over a set when it has no `default`, and every case it names at its own level (but
 * `.unknown`) is a name of the set, at least half of them: a switch over another enum that shares a few names (the
 * Life view's `.mail`, `.agenda`) names too few to count.
 */

const ROOT = join(__dirname, '..')
const IOS = join(ROOT, 'ios')

/** `office.calendar.op` → `officeCalendarOp`, as scripts/gen-swift-contract.ts names an enum case. */
const swiftCase = (raw: string): string => raw.split('.').map((part, i) => (i === 0 ? part : part[0]!.toUpperCase() + part.slice(1))).join('')

/** The cases of a generated Swift enum but `unknown`, read from the contract itself: what the phone compiles against. */
export function generatedCases(name: string): string[] {
  const source = readFileSync(join(IOS, 'TempCodeContract', 'Sources', 'TempCodeContract', 'Generated', 'Enums.swift'), 'utf8')
  const body = source.split(new RegExp(`\\benum ${name}\\b[^{]*\\{`))[1]?.split(/\n\s*public init/)[0] ?? ''
  return [...body.matchAll(/^\s*case\s+([a-z]\w*)\s*$/gm)].map((m) => m[1]!)
}

/**
 * Every enum the generated contract declares, nested ones too (`Methods.SessionBatch.Params.Action`), with its cases but
 * `unknown`, payload cases included (`AgentEvent`). 1.0.457's ios-client row failed when `session.batch` gained the limits
 * strip's two actions and `AgentEvent` gained `statusUpdate`, neither a set named below.
 */
export function contractEnums(): { name: string; cases: string[] }[] {
  const dir = join(IOS, 'TempCodeContract', 'Sources', 'TempCodeContract', 'Generated')
  const found = new Map<string, { name: string; cases: string[] }>()
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.swift'))) {
    const source = readFileSync(join(dir, file), 'utf8')
    for (const m of source.matchAll(/\benum (\w+):[^{\n]*\{/g)) {
      // a type's own private keys: no switch elsewhere is over them
      if (m[1] === 'CodingKeys') continue
      const body = source.slice(m.index + m[0].length).split(/\n\s*(?:public init|init\(|public var|private enum|public static)/)[0]!
      const cases = [...body.matchAll(/^\s*case\s+([a-z]\w*)\s*(?:\(|$)/gm)].map((c) => c[1]!).filter((c) => c !== 'unknown')
      if (cases.length) found.set(cases.join(','), { name: `${m[1]} (Generated/${file})`, cases })
    }
  }
  return [...found.values()]
}

const SETS: { name: string; cases: string[] }[] = [
  ...contractEnums(),
  { name: 'act kinds (ACT_KINDS, src/shared/work/acts.ts)', cases: ACT_KINDS.map(swiftCase) },
  { name: 'chip kinds (CHIP_KINDS, src/shared/work/canvas.ts)', cases: CHIP_KINDS.map(swiftCase) },
  { name: 'pillar ids (PILLAR_IDS, src/shared/work/ids.ts)', cases: PILLAR_IDS.map(swiftCase) },
  // 1.0.381's ios-client row failed when `scheduled` joined the held states and OutboxModel.waits had no branch for it.
  { name: 'held states (HELD_STATES, src/shared/work/acts.ts)', cases: HELD_STATES.map(swiftCase) }
]

/** The enums a phone file declares for itself, by their cases: a switch that names all of one is whole, whatever contract enum shares its words. */
export function ownEnums(source: string): Set<string> {
  const own = new Set<string>()
  for (const m of source.matchAll(/\benum \w+[^{\n]*\{/g)) {
    const body = source.slice(m.index + m[0].length).split('}')[0]!
    const cases = [...body.matchAll(/^\s*case\s+([a-z][\w, ]*)$/gm)].flatMap((c) => c[1]!.split(',').map((n) => n.trim()))
    if (cases.length) own.add(cases.sort().join(','))
  }
  return own
}

function swiftFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === 'Generated' || e.name.startsWith('.') || e.name === 'build' || e.name === 'DerivedData') return []
    const p = join(dir, e.name)
    return e.isDirectory() ? swiftFiles(p) : e.name.endsWith('.swift') ? [p] : []
  })
}

/** Each `switch … {` block's own cases (not a nested switch's), whether it has a `default`, and its line. */
export function switchesOf(source: string): { line: number; cases: string[]; bare: string[]; defaulted: boolean }[] {
  const found: { line: number; cases: string[]; bare: string[]; defaulted: boolean }[] = []
  const re = /\bswitch\b[^{\n]*\{/g
  for (let m = re.exec(source); m; m = re.exec(source)) {
    let depth = 1
    let i = m.index + m[0].length
    const start = i
    for (; i < source.length && depth > 0; i++) {
      if (source[i] === '{') depth++
      else if (source[i] === '}') depth--
    }
    // the block's own level: nested braces (a nested switch, a closure) taken out
    let body = source.slice(start, i - 1)
    for (let prev = ''; prev !== body; ) {
      prev = body
      body = body.replace(/\{[^{}]*\}/g, '')
    }
    // a pattern's own names: `.notice(let event)` and `.chat?` name `notice` and `chat`; `bare`, those with no payload
    const names = (pattern: string, payloads: boolean): string[] => {
      for (let prev = ''; payloads && prev !== pattern; ) {
        prev = pattern
        pattern = pattern.replace(/\([^()]*\)/g, '')
      }
      return [...pattern.matchAll(/(?:^|,)\s*\.([A-Za-z_]\w*)\??\s*(?=,|$)/g)].map((x) => x[1]!)
    }
    const patterns = [...body.matchAll(/^\s*case\s+([^:]+):/gm)].map((c) => c[1]!)
    found.push({
      line: source.slice(0, m.index).split('\n').length,
      cases: patterns.flatMap((p) => names(p, true)),
      bare: patterns.flatMap((p) => names(p, false)),
      defaulted: /^\s*default\s*:/m.test(body)
    })
  }
  return found
}

describe('the phone switches over the contract stay whole', () => {
  it('names every capability, act kind, chip kind, pillar id and held state in each Swift switch over them that has no default', () => {
    const missing: string[] = []
    for (const file of swiftFiles(IOS)) {
      const source = readFileSync(file, 'utf8')
      const own = ownEnums(source)
      for (const sw of switchesOf(source)) {
        if (sw.defaulted) continue
        const named = [...new Set(sw.cases.filter((c) => c !== 'unknown'))]
        const bare = sw.bare.filter((c) => c !== 'unknown')
        // two builds adding the same case each: the second is dead code that Swift only warns about
        for (const c of new Set(bare.filter((x, i) => bare.indexOf(x) !== i))) missing.push(`${relative(ROOT, file)}:${sw.line} names .${c} twice`)
        if (own.has([...named].sort().join(','))) continue
        const over = SETS.filter((set) => named.length >= Math.max(3, Math.ceil(set.cases.length / 2)) && named.every((c) => set.cases.includes(c)))
        // the tightest fit is the switch's enum: one over `Reasoning` also fits `ImplementReasoning`, which adds `none`
        const fit = Math.min(...over.map((set) => set.cases.length))
        for (const set of over.filter((set) => set.cases.length === fit)) {
          for (const c of set.cases) if (!named.includes(c)) missing.push(`${relative(ROOT, file)}:${sw.line} lacks .${c} of the ${set.name}`)
        }
      }
    }
    expect(missing, `Add each case to its switch, once:\n${missing.join('\n')}`).toEqual([])
  })

  it("holds the capability words to the contract's whole enum", () => {
    // 1.0.371 and 1.0.372 failed the Mac's ios-client row when `give` and `device` joined the enum.
    expect(generatedCases('Capability')).toEqual([...CAPABILITIES])
    const file = join(IOS, 'TempCodeClient', 'Sources', 'TempCodeClient', 'Shell', 'HostPresentation.swift')
    const over = switchesOf(readFileSync(file, 'utf8')).filter((sw) => !sw.defaulted && CAPABILITIES.every((c) => sw.cases.includes(c)))
    expect(over.length).toBe(2)
  })

  it('reads every enum of the generated contract, nested and payload ones too', () => {
    const cases = (name: string) => contractEnums().find((e) => e.name.startsWith(`${name} `))?.cases
    expect(cases('Action')).toEqual(['pause', 'resume', 'stop', 'unqueue', 'archive', 'continueLimit', 'continueAsFallback'])
    expect(cases('AgentEvent')).toContain('statusUpdate')
    expect(cases('AgentEvent')).not.toContain('unknown')
  })

  it('names no top-level type twice in one Swift target', () => {
    // Two builds each adding a `struct FileRow` to the app stops it compiling, which only the Mac's build would see.
    const twice: string[] = []
    for (const target of [join(IOS, 'TempCode'), join(IOS, 'TempCodeClient', 'Sources'), join(IOS, 'TempCodeContract', 'Sources')]) {
      const seen = new Map<string, string>()
      for (const file of swiftFiles(target)) {
        for (const m of readFileSync(file, 'utf8').matchAll(/^(?:public |internal |final |@MainActor )*(?:struct|class|enum|actor|protocol)\s+([A-Z]\w*)/gm)) {
          const at = `${relative(ROOT, file)}`
          const was = seen.get(m[1]!)
          if (was && was !== at) twice.push(`${m[1]} in ${was} and ${at}`)
          else seen.set(m[1]!, at)
        }
      }
    }
    expect(twice, `Rename one of each pair:\n${twice.join('\n')}`).toEqual([])
  })

  it("knows a file's own enum from the contract's", () => {
    expect([...ownEnums('enum Phase { \n  case running\n  case stopped, failed, done\n}\nswitch p {\ncase .running: 1\n}')]).toEqual(['done,failed,running,stopped'])
  })

  it('reads a switch at its own level, and its default', () => {
    const src = 'switch kind {\ncase .mailSend, .officeMailSend: "a"\ncase .x:\n  switch y {\n  case .inner: 1\n  default: 2\n  }\ncase .unknown: "c"\n}'
    expect(switchesOf(src)[0]).toEqual({ line: 1, cases: ['mailSend', 'officeMailSend', 'x', 'unknown'], bare: ['mailSend', 'officeMailSend', 'x', 'unknown'], defaulted: false })
    expect(switchesOf(src)[1]).toMatchObject({ cases: ['inner'], defaulted: true })
    const payloads = 'switch row.event {\ncase .notice(let e), .steer(let e): 1\ncase .push(.a): 2\ncase .push(.b): 3\ncase .chat?: 4\n}'
    expect(switchesOf(payloads)[0]).toMatchObject({ cases: ['notice', 'steer', 'push', 'push', 'chat'], bare: ['chat'] })
    expect(swiftCase('office.calendar.op')).toBe('officeCalendarOp')
    expect(swiftCase('share.guestLink')).toBe('shareGuestLink')
  })
})
