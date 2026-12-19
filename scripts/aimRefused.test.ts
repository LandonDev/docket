import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Capture never takes the apps the computer tools refuse to act in (docs/computer-protocol.md §32.6): the Swift
// list in AimKit/Refused.swift holds every bundle of REFUSED_ACT_BUNDLES. Both files are read as text, so the
// check needs neither module's imports.
const read = (path: string): string => readFileSync(resolve(__dirname, '..', path), 'utf8')

describe('capture refused apps', () => {
  it('holds every refused act bundle', () => {
    const policy = read('src/main/server/computer/policy.ts')
    const line = policy.match(/export const REFUSED_ACT_BUNDLES[^=]*=\s*\[([^\]]*)\]/)
    expect(line, 'REFUSED_ACT_BUNDLES is not a literal list in policy.ts').not.toBeNull()
    const bundles = [...(line?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1])
    expect(bundles.length).toBeGreaterThan(0)
    const swift = new Set([...read('native/tc-computer/Sources/AimKit/Refused.swift').matchAll(/"([A-Za-z0-9.-]+)"/g)].map((m) => m[1]))
    for (const bundle of bundles) expect(swift.has(bundle), `${bundle} is missing from Refused.swift`).toBe(true)
  })
})
