import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { SERVERS_ANSWERS, SERVERS_CAPS, SERVERS_HIS_PRESS, SERVERS_METHODS, SERVERS_SECRET_METHODS, ServerHostSchema, ServerPathSchema, ServersRequestSchemas, ServerUserSchema, emptyServersState, type ServersMethod } from './contract-servers'
import { ClientRequestSchema } from './contract'
import { allows, BARE_LOCAL_CAPS, METHOD_CAPABILITY } from './capabilities'
import { RELAY_METHODS, RELAY_NOT_CARRIED } from './contract-relay'
import { METHOD_ACT } from './servers/rules'

/** Every property name a schema holds, at any depth. */
function names(schema: z.ZodType): Set<string> {
  const out = new Set<string>()
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!node || typeof node !== 'object') return
    for (const [key, value] of Object.entries(node)) {
      if (key === 'properties') Object.keys(value as object).forEach((k) => out.add(k))
      walk(value)
    }
  }
  walk(z.toJSONSchema(schema, { unrepresentable: 'any' }))
  return out
}

describe('the Servers contract', () => {
  it('is mounted whole: every method in the request union, with a capability, an answer and an act', () => {
    const all = ServersRequestSchemas.map((s) => s.shape.method.value)
    expect(new Set(all).size).toBe(all.length)
    for (const method of all) expect(METHOD_CAPABILITY[method]).toBe(SERVERS_CAPS[method])
    expect(ClientRequestSchema.safeParse({ id: '1', method: 'servers.state', params: {} }).success).toBe(true)
    expect(Object.keys(SERVERS_ANSWERS).sort()).toEqual([...SERVERS_METHODS].sort())
    expect(Object.keys(METHOD_ACT).sort()).toEqual([...SERVERS_METHODS].sort())
  })

  it("gives a thread's shell on the local socket nothing", () => {
    for (const method of SERVERS_METHODS) {
      const need = SERVERS_CAPS[method]
      expect([method, need !== 'local' && allows([...BARE_LOCAL_CAPS], need)]).toEqual([method, false])
    }
  })

  it('answers no secret: no password, passphrase or private key in any answer', () => {
    const secret = /^(password|passphrase|privateKey|secret|private)$/i
    for (const [method, answer] of Object.entries(SERVERS_ANSWERS)) expect([method, [...names(answer)].filter((n) => secret.test(n))]).toEqual([method, []])
  })

  it('names every method whose params carry a secret, and each is his press', () => {
    const carrying = ServersRequestSchemas.filter((s) => [...names(s.shape.params)].some((n) => /^(passphrase|privateKey|secret)$/.test(n))).map((s) => s.shape.method.value)
    expect([...SERVERS_SECRET_METHODS].sort()).toEqual([...carrying].sort())
    for (const method of SERVERS_SECRET_METHODS) expect(SERVERS_HIS_PRESS.has(method)).toBe(true)
  })

  it('names no param path or cwd, which the fence reads as a path of this computer', () => {
    for (const s of ServersRequestSchemas) expect([s.shape.method.value, [...names(s.shape.params)].filter((n) => n === 'path' || n === 'cwd')]).toEqual([s.shape.method.value, []])
  })

  it('is never carried by the phone relay: home is reached itself', () => {
    for (const method of SERVERS_METHODS) {
      expect(RELAY_NOT_CARRIED).toContain(method)
      expect(RELAY_METHODS[method as ServersMethod]).toBeUndefined()
    }
  })

  it('takes addresses and logins, and nothing OpenSSH would read as an option', () => {
    for (const host of ['10.0.0.4', 'web-1.example.com', 'fe80::1%eth0', '[2001:db8::1]', 'db_1']) expect([host, ServerHostSchema.safeParse(host).success]).toEqual([host, true])
    for (const host of ['', '-oProxyCommand=x', 'a b', 'root@host', 'host;id', 'a/b']) expect([host, ServerHostSchema.safeParse(host).success]).toEqual([host, false])
    for (const user of ['root', 'ubuntu', 'svc-web', 'DOMAIN.user', 'web$']) expect([user, ServerUserSchema.safeParse(user).success]).toEqual([user, user !== 'web$'])
    for (const user of ['-l', 'a b', 'a@b', 'a`id`']) expect([user, ServerUserSchema.safeParse(user).success]).toEqual([user, false])
    expect(ServerPathSchema.safeParse('/a\0b').success).toBe(false)
  })

  it('answers a whole state while nothing is set up', () => {
    const state = emptyServersState({ state: 'absent', why: 'Servers is not set up on this computer.', build: null, updateWaits: false, startedAt: null })
    expect(SERVERS_ANSWERS['servers.state'].parse(state)).toEqual(state)
  })

  it('has a fake service that no shipped file imports', () => {
    const src = resolve(__dirname, '..')
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !/\.(test|preview|fixtures|testkit|test-support)\./.test(f))
    expect(files.filter((f) => /from ['"][^'"]*servers\/fake['"]/.test(readFileSync(join(src, f), 'utf8')))).toEqual([])
  })
})
