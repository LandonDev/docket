import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { allIcons } from './lib/ios-icons'

/**
 * Work's LifeOS screens on the phone (s6 of "The phone wears the desktop's look"): what the kit's screens and
 * sheets are given from the host side. A presentation does not inherit the root's styles, so the two sheets that
 * hold LifeKitUI's content set the root look again; an item chip's kind glyphs are the desktop's chip table's, by
 * the names the icon table draws, and stay names (`ItemChip.symbol` is read as a String by ComposerMentions).
 */
const WORK = resolve(import.meta.dirname, '../ios/TempCode/Sources/Work')
const read = (path: string) => readFileSync(resolve(WORK, path), 'utf8')

/** The lines from a kit sheet's `LifeSheetView` to the end of its modifiers. */
function kitSheet(source: string): string {
  const start = source.indexOf('LifeSheetView(presented.sheet)')
  expect(start, 'the kit sheet').toBeGreaterThan(-1)
  return source.slice(start, source.indexOf('}', start))
}

describe("Work's LifeOS screens", () => {
  it.each(['Life/LifeViewScreen.swift', 'People/PersonScreen.swift'])('%s sets the root look on its kit sheet', (path) => {
    const sheet = kitSheet(read(path))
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
    expect(control).toContain('.background(host.waitingOn ? Surface.muted : Color.clear, in: Circle())')
    expect(control).toContain('.foregroundStyle(host.waitingOn ? Ink.foreground : Ink.muted)')
    expect(control).toContain('.accessibilityAddTraits(host.waitingOn ? .isSelected : [])')
  })

  it.each([
    ['Messages/MessagesScreen.swift', 'Image(icon: ChatGlyph.icon(row.source))'],
    ['Messages/ChatScreen.swift', 'Image(icon: failed ? .exclamationmarkTriangle : .doc)'],
  ])('%s draws its repeated row glyph as a plain, hidden image', (path, image) => {
    const source = read(path)
    const site = source.slice(source.indexOf(image), source.indexOf(image) + 400)
    expect(site).toContain('.accessibilityHidden(true)')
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
