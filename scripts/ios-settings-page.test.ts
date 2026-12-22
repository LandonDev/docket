import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Settings, a project's settings, Diagnostics and the Computers pages on the phone wear the desktop's Page
 * anatomy (docs/IOS-DESIGN.md "Visual system", rule 5): plain lists on the column's ground, each row a
 * `PageRow` (its title, one muted line, one control) with a hairline from the text edge, a `SectionHeader`
 * over each group, and a group's closing sentence as a `SectionNote` row, never a plain list's footer (which
 * pins to the screen's foot). The app has no unit test target on the box, so this reads the Swift.
 */
const SRC = resolve(import.meta.dirname, '../ios/TempCode/Sources')
const read = (path: string) => readFileSync(resolve(SRC, path), 'utf8')

const PAGES = [
  'Shell/SettingsView.swift',
  'Shell/PlanSettings.swift',
  'Shell/ReviewSettings.swift',
  'Shell/ProjectSettingsSheet.swift',
  'Shell/DiagnosticsScreen.swift',
  'Shell/HostsView.swift',
  'Shell/AddEnvironmentSheet.swift',
  'Shell/Hosts/HostBuildRow.swift',
  'Shell/Hosts/MacBridgeRows.swift',
  'Shell/Hosts/MacDevicesSection.swift',
  'Shell/Hosts/RelayedHostRow.swift',
  'Shell/Hosts/PresenceLine.swift',
]

/** Code with comments cut, so a sentence about a footer does not count as one. */
const code = (path: string) =>
  read(path)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')

describe("the phone's settings pages", () => {
  it('have no grouped list, Form, LabeledContent or section footer', () => {
    for (const page of PAGES) {
      const text = code(page)
      expect(text, page).not.toMatch(/\.listStyle\(/)
      expect(text, page).not.toMatch(/\bForm\s*\{/)
      expect(text, page).not.toMatch(/\bLabeledContent\b/)
      expect(text, page).not.toMatch(/\}\s*footer:\s*\{/)
    }
  })

  it('put every List on the kit ground and every screen title in the title recipe', () => {
    for (const page of ['Shell/SettingsView.swift', 'Shell/ProjectSettingsSheet.swift', 'Shell/DiagnosticsScreen.swift', 'Shell/HostsView.swift', 'Shell/AddEnvironmentSheet.swift', 'Shell/Hosts/RelayedHostRow.swift']) {
      const text = code(page)
      const lists = text.match(/\bList\s*\{/g)?.length ?? 0
      expect(text.match(/\.tcList\(\)/g)?.length ?? 0, page).toBeGreaterThanOrEqual(lists)
      expect(text, page).not.toMatch(/navigationBarTitleDisplayMode/)
    }
  })

  it("lays Settings out as the comps' page: three groups under headings, the version as Diagnostics' value", () => {
    const text = code('Shell/SettingsView.swift')
    const headings = [...text.matchAll(/SectionHeader\("([^"]+)"\)/g)].map((m) => m[1])
    expect(headings).toEqual(['Notifications', 'Appearance', 'About'])
    // The registration word and the sentence are the row's line, so the switch's combined element reads them.
    // The device is named through ThisDevice: "this phone" on a phone, "this iPad" on one.
    expect(text).toMatch(/PageRow\("Notify \\\(ThisDevice\.thisPhone\)", detail: \[pushWord\(push\), pushDetail\(push\)\]/)
    expect(text).toMatch(/PageRow\(choice\.label, checked: appearance == choice\)/)
    expect(text).toMatch(/PageRow\("Diagnostics", value: AppVersion\.line\)/)
    // The bones stand for Away's value while a computer has not answered; never a redaction.
    expect(text).not.toMatch(/\.redacted\(/)
  })

  it('closes a group with a SectionNote row that pads itself onto the text edge', () => {
    const styles = code('Shell/SettingsStyles.swift')
    expect(styles).toMatch(/struct SectionNote: View/)
    expect(styles).toMatch(/\.textStep\(\.meta, tint: tint\)[\s\S]*?\.tcRow\(\.full\)/)
  })

  it('keeps amber for what waits on him and the swipes neutral but for the destructive ones', () => {
    // A paused bridge call is a muted mark in the status table, not amber.
    expect(code('Shell/Hosts/MacBridgeRows.swift')).not.toMatch(/Tint\.warning/)
    const hosts = code('Shell/HostsView.swift')
    expect(hosts).toMatch(/Button\("Sign In Again", icon: \.key\) \{ pairingAgain = client\.environment \}\s*\.tcSwipe\(\)/)
    expect(hosts).not.toMatch(/Tint\.warning/)
    expect(code('Shell/Hosts/MacDevicesSection.swift')).toMatch(/Button\("Shut Down", icon: \.power\) \{ shutDown\(sim\) \}\s*\.tcSwipe\(\)/)
  })

  it('keeps each act a row of its own and reads the connecting spinner and the fix apart', () => {
    const detail = code('Shell/HostsView.swift')
    // A link connecting again after a failed try still offers Retry Now: no `else` ties the fix to the spinner.
    expect(detail).toMatch(/if status\.transport == \.connecting \{[\s\S]*?\n\s*\}\s*\}[\s\S]*?\.accessibilityIdentifier\("host-status"\)[\s\S]*?if let fix = HostFix\.fix\(for: status\)/)
    expect(detail).not.toMatch(/\} else if let fix = HostFix\.fix/)
    expect(code('Shell/Hosts/HostBuildRow.swift')).toMatch(/Button\("Update…"\) \{ confirming = true \}\s*\.tcButton\(\.secondary, fill: true\)/)
    const diagnostics = code('Shell/DiagnosticsScreen.swift')
    for (const run of ['Run Scroll Check', 'Run Typing Check', 'Run List Check']) {
      expect(diagnostics).toMatch(new RegExp(`Button\\("${run}"\\)[^\\n]*\\n\\s*\\.tcButton\\(\\.secondary, fill: true\\)`))
    }
    expect(diagnostics).not.toMatch(/SectionHeader\("[^"]+"\) \{/)
    // Run List Check keeps its place after the launch marks.
    expect(diagnostics.indexOf('Cached Row')).toBeLessThan(diagnostics.indexOf('Run List Check'))
  })

  it('draws a loading section as one Bones region', () => {
    const styles = code('Shell/SettingsStyles.swift')
    const placeholder = styles.slice(styles.indexOf('struct SettingsPlaceholderRows'), styles.indexOf('struct SectionNote'))
    expect(placeholder.match(/\bBones\b/g)?.length).toBe(1)
    expect(placeholder).toMatch(/Bones \{\s*ForEach/)
  })

  it("draws a computer row in Home's anatomy, and a locked Mac quiet", () => {
    const hosts = code('Shell/HostsView.swift')
    const row = hosts.slice(hosts.indexOf('var body', hosts.indexOf('struct ComputerRow')), hosts.indexOf('struct HostDetailView'))
    // The host glyph leads, the name and its line, what trails, the state dot at the end.
    const order = ['Glyph(Icon(named: HostKind', 'client.environment.name', 'subline', 'trailing', 'HostDot(state: client.hostState)']
    const at = order.map((piece) => row.indexOf(piece))
    expect(at.every((i) => i >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(row).toMatch(/\.textStep\(\.title, tint: client\.hostState\.isQuiet \? Ink\.muted : nil\)/)
    const state = code('../../TempCodeClient/Sources/TempCodeClient/Shell/HostState.swift')
    expect(state).toContain('var isQuiet: Bool { !link.takesWork }')
    expect(hosts).toMatch(/struct HostRow[\s\S]*?ComputerRow\(client: client\)/)
    expect(code('Shell/Hosts/RelayedHostRow.swift')).toMatch(/ComputerRow\(client: client\)/)
    // Amber means he is needed: a locked relayed Mac answers every call, so its dot is the quiet one.
    expect(state).toMatch(/case \.locked:\s*return HostWords\([^\n]*tone: \.quiet\)/)
    expect(code('Hosts/HostDot.swift')).toContain('case .quiet: Tint.quiet')
  })

  it('uses the shared connection tones and gives the pairing field its focus and refusal edges', () => {
    const state = code('../../TempCodeClient/Sources/TempCodeClient/Shell/HostState.swift')
    expect(state).toMatch(/case \.trying[^:]*:\s*if first \{ return HostWords\([^\n]*tone: \.amber\)/)
    const dot = code('Hosts/HostDot.swift')
    expect(dot).toContain('case .amber: Tint.warning')
    expect(dot).toContain('case .faint: Ink.faint')
    expect(code('Shell/Hosts/HostExtrasStyles.swift')).toMatch(/case \.between: Tint\.quiet/)
    const sheet = code('Shell/AddEnvironmentSheet.swift')
    expect(sheet).toMatch(/\.tcField\(focused: focus == \.link, invalid: linkInvalid\)/)
    expect(sheet).toMatch(/\.tcField\(focused: focus == \.origin, invalid: error != nil\)/)
    expect(sheet).toMatch(/\.tcField\(focused: focus == \.key, invalid: error != nil\)/)
    // The refusal's glyph sits on its first line.
    expect(code('Shell/SettingsStyles.swift')).toMatch(/struct InlineFieldError[\s\S]*?HStack\(alignment: \.firstTextBaseline/)
  })

  it("wraps a device's line to three lines at most and lets Computers' value follow the kit's one rule", () => {
    const devices = code('Shell/Hosts/MacDevicesSection.swift')
    expect(devices).toMatch(/\.lineLimit\(stacked \? 3 : 1\)/)
    expect(devices).toMatch(/holder\.map\(DeviceWords\.holder\)[\s\S]*?\.lineLimit\(3\)/)
    expect(code('Shell/SettingsView.swift')).not.toMatch(/isAccessibilitySize/)
  })
})
