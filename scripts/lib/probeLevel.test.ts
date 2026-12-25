import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(resolve('scripts/mac/computer-probe-app.swift'), 'utf8')
const classBody = (name: string): string => {
  const at = source.indexOf(`final class ${name}: NSWindow {`)
  return source.slice(at, source.indexOf('\n}\n', at))
}

describe("TC Probe's windows", () => {
  it('every window class the probe opens floats, and the inert ones still never become key', () => {
    for (const name of ['InertWindow', 'SideWindow', 'KeyableWindow']) expect(classBody(name)).toContain('ProbeLevel.float(self)')
    expect(classBody('InertWindow')).toContain('override var canBecomeKey: Bool { false }')
    expect(classBody('SideWindow')).toContain('override var canBecomeKey: Bool { false }')
    // no window class of its own outside the three
    expect(source.match(/final class \w+: NSWindow \{/g)).toHaveLength(3)
  })

})
