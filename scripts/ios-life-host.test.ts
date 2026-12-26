import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { allIcons } from './lib/ios-icons'

/**
 * Work's LifeOS screens on the phone (s6 of "The phone wears the desktop's look"): what the kit's screens and
 * sheets are given from the host side. A presentation does not inherit the root's styles, so the sheet that
 * holds LifeKitUI's content sets the root look again; an item chip's kind glyphs are the desktop's chip table's, by
 * the names the icon table draws, and stay names (`ItemChip.symbol` is read as a String by ComposerMentions).
 */
const WORK = resolve(import.meta.dirname, '../ios/TempCode/Sources/Work')
const SHELL_SPLIT = resolve(import.meta.dirname, '../ios/TempCode/Sources/Shell/ShellSplit.swift')
const read = (path: string) => readFileSync(resolve(WORK, path), 'utf8')

/** The lines from a kit sheet's `LifeSheetView` to the end of its modifiers. */
function kitSheet(source: string): string {
  const start = source.indexOf('LifeSheetView(presented.sheet)')
  expect(start, 'the kit sheet').toBeGreaterThan(-1)
  const sheet = source.slice(start)
  // Ignore braces in comments and strings. Only a brace outside every modifier closes the sheet.
  let depth = 0
  for (const token of sheet.matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|[{}]/g)) {
    if (token[0] === '{') depth++
    if (token[0] === '}') {
      if (depth === 0) return sheet.slice(0, token.index)
      depth--
    }
  }
  throw new Error('Missing closing brace for the kit sheet')
}

describe("Work's LifeOS screens", () => {
  it('reads past nested callbacks but excludes the next view’s modifiers', () => {
    const sheet = kitSheet(`
      if ready {
        LifeSheetView(presented.sheet)
          .onAppear { if active { log("}") } } // }
          .onDisappear { clear() }
          .lifeHostLook()
      }
      OtherView().rootLook()
    `)
    expect(sheet).toContain('.lifeHostLook()')
    expect(sheet).not.toContain('.rootLook()')
  })

  it('sets the root look on the one kit sheet', () => {
    const sheet = kitSheet(read('Life/LifeViewScreen.swift'))
    expect(sheet).toContain('.lifeChrome(store: store, scene: scene)')
    expect(sheet).toContain('.rootLook()')
    // Outside lifeChrome, so the kit's own tint stays the nearer one.
    expect(sheet.indexOf('.rootLook()')).toBeGreaterThan(sheet.indexOf('.lifeChrome('))
  })

  it('shows Waiting On to the eye with one drawing', () => {
    const source = read('Life/LifeViewScreen.swift')
    const control = source.slice(source.indexOf('host.waitingOn.toggle()'), source.indexOf('"mail-waiting-on"'))
    expect(control).toContain('Image(icon: .hourglass)')
    expect(control).not.toContain('hourglassCircleFill')
    // A plain image with the kit's chosen disc: a Label's icon loses its disc in the bar.
    expect(control).toContain('.tcChosen(host.waitingOn)')
    expect(control).not.toContain('Label {')
  })

  it('paints the kit sheet with the look', () => {
    expect(kitSheet(read('Life/LifeViewScreen.swift'))).toContain('.lifeHostLook()')
  })

  // Two sheets on one session's state raise neither well: every screen goes through `lifeSheets`, which lets the last up present.
  it('raises the session’s sheets in one place, which each of its screens carries', () => {
    const screens = ['Life/LifeViewScreen.swift', 'People/PersonScreen.swift', 'Messages/ChatScreen.swift', 'Messages/MessagesScreen.swift', 'Prep/PrepScreen.swift']
    for (const path of screens) expect(read(path), path).toMatch(/\.lifeSheets\((?:host|life)\)/)
    for (const path of screens.slice(1)) expect(read(path), path).not.toMatch(/LifeSheetView\(|StartThreadSheet\(/)
  })

  it("sets the look beside the host's environment, outside both navigators", () => {
    const split = readFileSync(SHELL_SPLIT, 'utf8')
    expect(split).toContain('.lifeHostEnvironment()\n        .lifeHostLook()\n')
    // After the split view's closing brace: the sidebar's and the detail's stacks both sit inside it.
    expect(split.indexOf('.lifeHostLook()')).toBeGreaterThan(split.indexOf('} detail: {'))
  })

  it("draws an item chip's kinds with the desktop's chip glyphs, kept as names", () => {
    const source = read('Life/LifeViewScreen.swift')
    expect(source).toContain('static func symbol(_ kind: ContextChip.Kind) -> String {')
    const table = source.slice(source.indexOf('static func symbol(_ kind: ContextChip.Kind)'))
    const names = [...table.slice(0, table.indexOf('\n    }\n')).matchAll(/case [^:]+: "([^"]+)"/g)].map((m) => m[1])
    // work/canvas/ComposerChips.tsx CHIP_GLYPH: TaskDone01, Doc01, Layers01 and Message01 for task, doc, item and chat.
    for (const name of ['tc.kind.task', 'tc.kind.doc', 'tc.kind.template', 'tc.kind.chat']) expect(names).toContain(name)
    const drawn = allIcons().map(([name]) => name)
    for (const name of names) expect(drawn, name).toContain(name)
  })
})
