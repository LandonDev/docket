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

  it('rejects a sheet with only the callback closed', () => {
    expect(() => kitSheet('if ready { LifeSheetView(presented.sheet).onAppear { load() }'))
      .toThrow('Missing closing brace for the kit sheet')
  })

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
    // A plain image with the kit's chosen disc: a Label's icon loses its disc in the bar.
    expect(control).toContain('.tcChosen(host.waitingOn)')
    expect(control).not.toContain('Label {')
  })

  it.each([
    ['Messages/MessagesScreen.swift', 'Image(icon: ChatGlyph.icon(row.source))'],
    ['Messages/ChatScreen.swift', 'Image(icon: failed ? .exclamationmarkCircle : .doc)'],
  ])('%s draws its repeated row glyph as a plain, hidden image', (path, image) => {
    const source = read(path)
    const site = source.slice(source.indexOf(image), source.indexOf(image) + 600)
    expect(site).toContain('.accessibilityHidden(true)')
  })

  it("draws the kit screen's own title at the leading edge, inside the kit's chrome", () => {
    const source = read('Life/LifeViewScreen.swift')
    expect(source).toContain('case .mail: host.waitingOn ? "Waiting on" : scene.mail.box.title')
    expect(source).toContain('case .agenda: AgendaCalendar.title(for: scene.agenda.day, now: Date(), calendar: .autoupdatingCurrent)')
    const ready = source.slice(source.indexOf('case .ready:'), source.indexOf('.lifeChrome(store: store, scene: scene)', source.indexOf('case .ready:')))
    expect(ready).toContain('.modifier(KitTitle(title: kitTitle(scene), mailbox: view == .mail && !host.waitingOn, beside: view == .tasks))')
    // Beside the kit's Today and All, the title keeps the bar's item gap.
    expect(source).toContain('.padding(.trailing, KitTitleGap.beside)')
    // The kit hangs no title menu of its own: Mail's pickers sit under this title.
    expect(ready).toContain('.environment(\\.lifeHostTitles, true)')
    expect(source).toContain('content.tcTitle(title) { MailboxMenu() }')
    // One title: none drawn over the kit's from outside it.
    expect(source).not.toContain('.navigationTitle(view.title)\n        .tcTitle(view.title)')
  })

  it("keeps a job's dot out of the mark column in Messages and People", () => {
    const messages = read('Messages/MessagesScreen.swift')
    const row = messages.slice(messages.indexOf('struct ChatRowView'), messages.indexOf('enum ChatGlyph'))
    // The mark column holds the unread dot (the desktop's gutter); the job's dot comes before the time.
    expect(row).toContain('.fill(row.unread ? Ink.foreground : Color.clear)')
    expect(row).toContain('.centredOnFirstLine(side: glyphSide, base: GlyphMetrics.small)')
    const trail = row.slice(row.indexOf('private var trail'))
    expect(trail.indexOf('if let job { SectorDot(sector: job) }')).toBeLessThan(trail.indexOf('Text(TimeFormat.stamp('))
    expect(trail).not.toContain('row.unread')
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

  it("leads a chat's failed send with the failure mark and its reason in red, not the state word", () => {
    const source = read('Messages/ChatScreen.swift')
    const failed = source.slice(source.indexOf('if state.retry {'), source.indexOf('} else if large {', source.indexOf('if state.retry {')))
    expect(failed).toContain('Glyph(.exclamationmarkCircle, size: .small)')
    expect(failed).toContain('Text(state.reason ?? state.words)')
    expect(failed).toContain('.textStep(.meta, tint: Tint.destructiveText)')
  })

  it('passes the Start Thread prompt its focus and keeps its footer on the ground', () => {
    const source = read('Life/LifeViewScreen.swift')
    expect(source).toContain('.tcField(focused: focused)')
    expect(source).toContain('Text(error).textStep(.meta, tint: Tint.destructiveText).tcFooter()')
  })

  it("breaks a chat's fact at its comma at large sizes", () => {
    expect(read('Messages/ChatScreen.swift')).toContain('Text(large ? fact.replacingOccurrences(of: ", ", with: ",\\n") : fact)')
  })

  it.each(['Life/LifeViewScreen.swift', 'People/PersonScreen.swift'])('%s paints its kit sheet with the look', (path) => {
    expect(kitSheet(read(path))).toContain('.lifeHostLook()')
  })

  it("sets the look beside the host's environment, outside both navigators", () => {
    const split = readFileSync(SHELL_SPLIT, 'utf8')
    expect(split).toContain('.lifeHostEnvironment()\n        .lifeHostLook()\n')
    // After the split view's closing brace: the sidebar's and the detail's stacks both sit inside it.
    expect(split.indexOf('.lifeHostLook()')).toBeGreaterThan(split.indexOf('} detail: {'))
  })

  it("gives every role of the kit's look a desktop token", () => {
    const host = read('Life/WorkLifeHost.swift')
    const look = host.slice(host.indexOf('static let docket = LifeLook('))
    const roles = {
      page: 'Surface.background',
      row: 'Surface.card',
      raised: 'Surface.popover',
      hairline: 'Edge.border',
      late: 'Tint.destructive',
      warningText: 'Tint.warning',
      switchOn: 'Tint.switchOn',
      selection: 'Surface.muted',
      foreground: 'Ink.foreground',
      mutedInk: 'Ink.muted',
      faintInk: 'Ink.muted',
      accent: 'Tint.primary',
      shell: 'Surface.sidebar',
      pressed: 'Surface.muted',
    }
    for (const [role, token] of Object.entries(roles)) expect(look).toContain(`${role}: ${token}`)
    // The ledger's own tokens take the same look, once, before the first kit screen draws.
    expect(host).toContain('private static let docketInstalled: Void = LifeLook.use(docket)')
    expect(host).toContain('LifeLook.installDocket()\n        return lifeLook(LifeLook.docket)')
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
