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

})
