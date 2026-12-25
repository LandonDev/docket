import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ANSI } from '../src/renderer/src/lib/terminalPalette'

/** A server's terminal has the desktop's sixteen colours on the phone (Servers/TerminalKeys.swift `TerminalPalette`). */
const swift = readFileSync(join(__dirname, '../ios/TempCodeClient/Sources/TempCodeClient/Servers/TerminalKeys.swift'), 'utf8')

it.each(['dark', 'light'] as const)("a phone's terminal has the desktop's colours in %s", (scheme) => {
  const block = swift.match(new RegExp(`static let ${scheme}: \\[UInt32\\] = \\[([^\\]]*)\\]`))![1]!
  expect([...block.matchAll(/0x([0-9a-f]{6})/g)].map((m) => `#${m[1]}`)).toEqual(Object.values(ANSI[scheme]))
})
