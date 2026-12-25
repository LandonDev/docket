import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Server, ServerPair } from '@shared/contract-servers'
import { engineRig, thread, until, type EngineRig } from '../../../../scripts/lib/serversEngineRig'
import { delayProxy, hasSshd, startTestSshd, type DelayProxy, type TestSshd } from '../../../../scripts/lib/testSshd'
import { linksOf } from './part'

const open: { stop(): Promise<unknown> }[] = []
const keep = <T extends { stop(): Promise<unknown> }>(thing: T): T => (open.push(thing), thing)
let oldAgent: string | undefined
beforeEach(() => {
  oldAgent = process.env.SSH_AUTH_SOCK
  delete process.env.SSH_AUTH_SOCK
})
afterEach(async () => {
  for (const thing of open.splice(0).reverse()) await thing.stop()
  if (oldAgent !== undefined) process.env.SSH_AUTH_SOCK = oldAgent
})

interface Two {
  r: EngineRig
  a: Server
  b: Server
  on: { a: TestSshd; b: TestSshd }
  /** in front of each: what is cut there is a server that is away */
  line: { a: DelayProxy; b: DelayProxy }
}
let now = 0
async function two(): Promise<Two> {
  now = 0
  const [a, b] = await Promise.all([1, 2].map(async () => keep(await startTestSshd())))
  const [la, lb] = await Promise.all([a, b].map(async (s) => keep(await delayProxy(s.port, 0))))
  const r = keep(engineRig({ now: () => Date.now() + now }))
  return { r, on: { a, b }, line: { a: la, b: lb }, a: await r.add('Web 1', { ...a, port: la.port }), b: await r.add('db-1', { ...b, port: lb.port }) }
}
/** `ssh <alias>` as a login on the first server would say it; its settings are named, for the system's home is not the test's. */
const ssh = (on: TestSshd, alias: string, ...command: string[]): Promise<{ ok: boolean; out: string }> =>
  new Promise((resolve) => execFile('ssh', ['-F', join(on.home, '.ssh/config'), '-o', 'BatchMode=yes', alias, ...command], { env: { PATH: process.env.PATH, HOME: on.home }, timeout: 15_000 }, (err, out) => resolve({ ok: !err, out: out.trim() })))
const pair = (r: EngineRig, id: string): ServerPair | undefined => r.state().pairs.find((p) => p.id === id)
const ssher = (on: TestSshd): string[] => readdirSync(join(on.home, '.ssh')).sort()
const tick = (r: EngineRig): Promise<void> => linksOf(r.engine['svc'])!.tick()
const why = async (p: Promise<unknown>): Promise<string> => p.then(() => 'it did it', (e: { words?: string; message: string }) => e.words ?? e.message)

describe.skipIf(!hasSshd)('a lasting link', { timeout: 60_000 }, () => {
  it('is a key made on the first and a line on the second, and one word of ssh', async () => {
    const { r, a, b, on } = await two()
    const mine = '# mine\nServerAliveInterval 30\nHost other\n  User me\n'
    writeFileSync(join(on.a.home, '.ssh/config'), mine, { mode: 0o644 })
    const p = await r.call('servers.pairs.add', { fromId: a.id, toId: b.id })
    expect(p).toMatchObject({ alias: 'db-1', host: '127.0.0.1', port: b.port, onlyFrom: null, command: null, state: 'ready', error: null, checkedAt: expect.any(Number), fingerprint: expect.stringMatching(/^SHA256:/) })
    expect(await ssh(on.a, 'db-1', 'echo in')).toEqual({ ok: true, out: 'in' })
    expect(ssher(on.a)).toEqual(['authorized_keys', 'config', 'docket-db-1', 'docket-db-1.known', 'docket-db-1.pub'])
    expect([statSync(join(on.a.home, '.ssh/docket-db-1')).mode & 0o777, statSync(join(on.a.home, '.ssh/config')).mode & 0o777]).toEqual([0o600, 0o644])
    expect(on.b.allowed().slice(1)).toEqual([readFileSync(join(on.a.home, '.ssh/docket-db-1.pub'), 'utf8').trim()])
    expect(on.b.allowed()[1]).toMatch(/ docket-web-1-to-db-1$/)
    // what stood in his settings holds for every host as before
    const config = readFileSync(join(on.a.home, '.ssh/config'), 'utf8')
    expect(config.endsWith(`Host *\n# docket db-1: end\n${mine}`)).toBe(true)
    // a second to the same server has a name and a key of its own
    const q = await r.call('servers.pairs.add', { fromId: a.id, toId: b.id })
    expect(q.alias).toBe('db-1-2')
    expect(await why(r.call('servers.pairs.add', { fromId: a.id, toId: b.id, alias: 'db-1' }))).toMatch(/exists|already/)
    expect(await why(r.call('servers.pairs.add', { fromId: a.id, toId: b.id, alias: 'other' }))).toBe('Web 1 has a host or a key called other already. Choose another name.')
    expect((await r.call('servers.pairs.test', { id: p.id })).state).toBe('ready')
    await r.call('servers.pairs.remove', { id: p.id })
    expect([(await ssh(on.a, 'db-1', 'echo in')).ok, (await ssh(on.a, 'db-1-2', 'echo in')).ok]).toEqual([false, true])
    await r.call('servers.pairs.remove', { id: q.id })
    expect([ssher(on.a), readFileSync(join(on.a.home, '.ssh/config'), 'utf8'), on.b.allowed().length, r.state().pairs]).toEqual([['authorized_keys', 'config'], mine, 1, []])
    expect((await r.call('servers.record', {})).rows.filter((l) => l.act.startsWith('servers.pairs.')).map((l) => [l.serverId, l.what.split('\n')[0], l.outcome])).toContainEqual([a.id, 'Stop Web 1 signing in to db-1', 'ok'])
  })

  it('is limited to one command, and to the address it comes from', async () => {
    const { r, a, b, on } = await two()
    const command = `printf '%s ' "it's \\"only\\" $((1+1))" 'a\\b' "$SSH_ORIGINAL_COMMAND"`
    const p = await r.call('servers.pairs.add', { fromId: a.id, toId: b.id, onlyFrom: true, command, alias: 'backup' })
    expect(p).toMatchObject({ state: 'ready', onlyFrom: '127.0.0.1', command })
    expect(await ssh(on.a, 'backup', 'rm', '-rf', 'x')).toEqual({ ok: true, out: `it's "only" 2 a\\b rm -rf x` })
    expect(on.b.allowed()).toHaveLength(2)
    expect(on.b.allowed()[1]).toMatch(/^from="127\.0\.0\.1",command=".*",no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty ssh-ed25519 /)
    // from any other address the key is worth nothing
    on.b.setAllowed(on.b.allowed().map((l) => l.replace('from="127.0.0.1"', 'from="10.9.9.9"')))
    expect((await ssh(on.a, 'backup')).ok).toBe(false)
    expect(await r.call('servers.pairs.test', { id: p.id })).toMatchObject({ state: 'failed', error: 'db-1 does not take the key of Web 1.' })
    expect(await why(r.call('servers.pairs.add', { fromId: a.id, toId: b.id, command: 'echo \\' }))).toMatch(/no backslash at its end/)
  })

  it('leaves nothing behind where it could not be made', async () => {
    const { r, a, b, on } = await two()
    // the first does not find the second at that address, and then finds another machine there
    const other = keep(await startTestSshd())
    other.allow(on.b.userPublicKey)
    for (const [port, said] of [[1, /^Web 1 does not reach db-1 at 127\.0\.0\.1:1\.$/], [other.port, /it shows another identity\.$/]] as const) {
      expect(await why(r.call('servers.pairs.add', { fromId: a.id, toId: b.id, port }))).toMatch(said)
      expect([ssher(on.a), on.b.allowed().length, r.state().pairs]).toEqual([['authorized_keys'], 1, []])
    }
    expect(await why(r.call('servers.pairs.add', { fromId: a.id, toId: a.id }))).toMatch(/no link to itself/)
  })

  it('that stops working is noticed, said once, and works again by itself', async () => {
    const { r, a, b, on } = await two()
    const p = await r.call('servers.pairs.add', { fromId: a.id, toId: b.id })
    const acts = async (): Promise<string[]> => (await r.call('servers.record', { limit: 500 })).rows.filter((l) => l.act.startsWith('link-')).map((l) => `${l.act} ${l.what} ${l.why ?? ''}`.trim())
    const had = on.b.allowed()
    on.b.setAllowed(had.slice(0, 1))
    await tick(r)
    expect(pair(r, p.id)!.state).toBe('ready')
    now += 6 * 3_600_000 + 1
    // once may be the line's fault
    await tick(r)
    expect([pair(r, p.id)!.state, await acts()]).toEqual(['ready', []])
    now += 6 * 60_000
    await tick(r)
    expect(pair(r, p.id)).toMatchObject({ state: 'failed', error: 'db-1 does not take the key of Web 1.' })
    now += 7 * 3_600_000
    await tick(r)
    on.b.setAllowed(had)
    now += 7 * 3_600_000
    await tick(r)
    expect(pair(r, p.id)).toMatchObject({ state: 'ready', error: null })
    expect(await acts()).toEqual(['link-works db-1', 'link-failed db-1 db-1 does not take the key of Web 1.'])

    // the second is set up anew, and he accepts what it shows: the first learns of it
    const fresh = await on.b.newHostKey()
    await r.call('servers.disconnect', { id: b.id })
    expect((await r.call('servers.test', { id: b.id })).error?.code).toBe('host-key-changed')
    expect((await ssh(on.a, 'db-1', 'true')).ok).toBe(false)
    await r.call('servers.hostKey.accept', { serverId: b.id, fingerprint: fresh })
    await tick(r)
    expect((await ssh(on.a, 'db-1', 'true')).ok).toBe(true)
  })

  it('goes from both ends with either server, and what could not be reached is cleaned when it is', async () => {
    const { r, a, b, on, line } = await two()
    const add = (): Promise<ServerPair> => r.call('servers.pairs.add', { fromId: a.id, toId: b.id })
    const bare = (): unknown => [ssher(on.a).filter((f) => f.startsWith('docket')), on.b.allowed().length]
    // he removes it while the first is away: it says so, and goes at his second word
    const p = await add()
    line.a.cut()
    await until(() => r.state().live.find((l) => l.serverId === a.id)?.state !== 'ready')
    expect(await why(r.call('servers.pairs.remove', { id: p.id }))).toBe('Docket could not take the key off Web 1.')
    // the way in is shut already
    expect([pair(r, p.id)?.state, on.b.allowed().length]).toEqual(['failed', 1])
    await r.call('servers.pairs.remove', { id: p.id, anyway: true })
    expect([r.state().pairs, ssher(on.a).includes('docket-db-1')]).toEqual([[], true])
    line.a.heal()
    await r.restart()
    await r.call('servers.test', { id: a.id })
    await tick(r)
    expect(bare()).toEqual([[], 1])

    // the second leaves the list
    await add()
    await r.call('servers.remove', { id: b.id })
    expect([bare(), r.state().pairs]).toEqual([[[], 1], []])
  })

  it('goes from both ends when the first is pointed at another machine', async () => {
    const { r, a, b, on } = await two()
    await r.call('servers.pairs.add', { fromId: a.id, toId: b.id })
    await r.call('servers.save', { id: a.id, patch: { host: '10.0.0.9' } })
    expect([ssher(on.a), on.b.allowed().length, r.state().pairs]).toEqual([['authorized_keys'], 1, []])
  })

  it('needs the right on both servers, for a thread', async () => {
    const { r, a, b, on } = await two()
    const access = (id: string, to: 'off' | 'ask' | 'free'): Promise<unknown> => r.call('servers.access.set', { of: { at: 'server', id }, access: to })
    await access(a.id, 'free')
    await access(b.id, 'off')
    await expect(r.ask('servers.pairs.add', { fromId: a.id, toId: b.id }, thread('t1'))).rejects.toThrow(/agents-off/)
    await access(b.id, 'ask')
    const asked = await r.ask('servers.pairs.add', { fromId: a.id, toId: b.id, onlyFrom: true, command: 'uptime' }, thread('t1'))
    if (!('waits' in asked)) throw new Error('it did not wait')
    expect([asked.waits.act, asked.waits.serverIds]).toEqual(['link', [a.id, b.id]])
    expect(asked.waits.exactly).toMatch(/^Let Web 1 \(.*\) sign in to db-1 \(.*\) for good, with a key of its own\nonly from its own address\nonly to run: uptime$/)
    expect(on.b.allowed()).toHaveLength(1)
    await r.call('servers.waits.decide', { waitId: asked.waits.id, allow: true })
    await until(() => r.state().pairs.find((p) => p.state === 'ready'))
    expect(existsSync(join(on.a.home, '.ssh/docket-db-1'))).toBe(true)
  })
})
