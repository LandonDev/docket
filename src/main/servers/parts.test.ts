import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SERVERS_METHODS } from '@shared/contract-servers'
import { handlerFor, HOST_METHODS, PARTS } from './parts'

describe("the service's parts", () => {
  it('own every method once between them and the host', () => {
    const owned = [...PARTS.flatMap((p) => p.methods), ...HOST_METHODS]
    expect(owned.slice().sort()).toEqual([...SERVERS_METHODS].sort())
    expect(new Set(PARTS.map((p) => p.id)).size).toBe(PARTS.length)
  })

  it('handle only what they own, and say so in words where nothing is built yet', () => {
    for (const part of PARTS) {
      expect(existsSync(join(__dirname, part.id, 'part.ts'))).toBe(true)
      for (const method of Object.keys(part.handlers)) expect(part.methods).toContain(method)
      for (const method of part.methods) if (!part.handlers[method]) expect(() => handlerFor(method)({} as never, {} as never, {} as never)).toThrow(/^servers\/not-built: Docket cannot do this yet/)
    }
  })

  it("import no Electron and nothing of Docket's server, whose keys and database the service must not lean on", () => {
    const files = readdirSync(__dirname, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    const wrong = files.flatMap((f) =>
      [...readFileSync(join(__dirname, f), 'utf8').matchAll(/(?:from|import\(|require\()\s*['"]([^'"]+)['"]/g)]
        .map((m) => m[1])
        .filter((spec) => spec === 'electron' || (spec.startsWith('.') && !resolve(__dirname, f, '..', spec).startsWith(__dirname)))
        .map((spec) => `${f}: ${spec}`)
    )
    expect(wrong).toEqual([])
  })
})
