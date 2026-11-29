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
    expect(control).toContain('.background(host.waitingOn ? Surface.press : Color.clear, in: Circle())')
    expect(control).toContain('.foregroundStyle(host.waitingOn ? Ink.foreground : Ink.muted)')
    expect(control).toContain('.accessibilityAddTraits(host.waitingOn ? .isSelected : [])')
  })

  it.each([
    ['Messages/MessagesScreen.swift', 'Image(icon: ChatGlyph.icon(row.source))'],
    ['Messages/ChatScreen.swift', 'Image(icon: failed ? .exclamationmarkCircle : .doc)'],
  ])('%s draws its repeated row glyph as a plain, hidden image', (path, image) => {
    const source = read(path)
    const site = source.slice(source.indexOf(image), source.indexOf(image) + 400)
    expect(site).toContain('.accessibilityHidden(true)')
  })

  it("draws the kit screen's own title at the leading edge, inside the kit's chrome", () => {
    const source = read('Life/LifeViewScreen.swift')
    expect(source).toContain('case .mail: host.waitingOn ? "Waiting on" : scene.mail.box.title')
    expect(source).toContain('case .agenda: AgendaCalendar.title(for: scene.agenda.day, now: Date(), calendar: .autoupdatingCurrent)')
    const ready = source.slice(source.indexOf('case .ready:'), source.indexOf('.lifeChrome(store: store, scene: scene)', source.indexOf('case .ready:')))
    expect(ready).toContain('.tcTitle(kitTitle(scene))')
    // One title: none drawn over the kit's from outside it.
    expect(source).not.toContain('.navigationTitle(view.title)\n        .tcTitle(view.title)')
  })

  it("keeps a job's dot out of the mark column in Messages and People", () => {
    const messages = read('Messages/MessagesScreen.swift')
    const row = messages.slice(messages.indexOf('struct ChatRowView'), messages.indexOf('enum ChatGlyph'))
    expect(row).not.toContain('Layout.markWidth')
    const trail = row.slice(row.indexOf('private var trail'))
    expect(trail).toContain('if let job { SectorDot(sector: job) }')
    const people = read('People/PeopleScreen.swift')
    const person = people.slice(people.indexOf('private struct PersonRow'))
    expect(person).not.toContain('FirstLineMark')
    expect(person.indexOf('if let job { SectorDot(sector: job) }')).toBeGreaterThan(person.indexOf('Spacer(minLength: 0)'))
  })

  it("heads a person's sections in sentence case and gives a stamp its own line at large sizes", () => {
    const source = read('People/PersonScreen.swift')
    expect(source).toContain('SectionHeader(PersonHeading.sentence(section.title))')
    expect(source).toContain('if large, let trail { Text(trail).textStep(.stamp).lineLimit(1) }')
    expect(source).toContain('if !large, let trail { Text(trail).textStep(.stamp).lineLimit(1) }')
  })

  it("breaks a chat's fact at its comma at large sizes", () => {
    expect(read('Messages/ChatScreen.swift')).toContain('Text(large ? fact.replacingOccurrences(of: ", ", with: ",\\n") : fact)')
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
