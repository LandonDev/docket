import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Server, ServersParams, ServerTransfer } from '@shared/contract-servers'
import { engineRig, HIM, thread, until, type EngineRig } from '../../../../scripts/lib/serversEngineRig'
import { delayProxy, hasSshd, startTestSshd, type DelayProxy, type TestSshd } from '../../../../scripts/lib/testSshd'

const open: { stop(): Promise<unknown> }[] = []
const keep = <T extends { stop(): Promise<unknown> }>(thing: T): T => (open.push(thing), thing)
let oldAgent: string | undefined
let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'docket-straight-'))
  for (const f of ['from', 'to']) mkdirSync(join(dir, f))
  oldAgent = process.env.SSH_AUTH_SOCK
  delete process.env.SSH_AUTH_SOCK
})
afterEach(async () => {
  for (const thing of open.splice(0).reverse()) await thing.stop()
  if (oldAgent !== undefined) process.env.SSH_AUTH_SOCK = oldAgent
  rmSync(dir, { recursive: true, force: true })
})
const same = (a: string, b: string): boolean => {
  execFileSync('diff', ['-r', a, b])
  return true
}
const machine = async (r: EngineRig, name: string, o?: Parameters<typeof startTestSshd>[0]): Promise<{ sshd: TestSshd; line: DelayProxy; server: Server }> => {
  const sshd = keep(await startTestSshd(o))
  const line = keep(await delayProxy(sshd.port, 0))
  // the row says the machine's own port, which the other reaches; Docket's own way there is counted
  return { sshd, line, server: await r.add(name, { ...sshd, port: line.port }) }
}
const copy = async (r: EngineRig, p: ServersParams<'servers.transfers.start'>, by = HIM): Promise<ServerTransfer> => {
  const { id } = await r.call('servers.transfers.start', p, by)
  return until(() => r.state().transfers.find((t) => t.id === id && !['queued', 'running'].includes(t.state)), 60_000)
}
const place = (s: Server, file: string) => ({ at: 'server' as const, serverId: s.id, file })

describe.skipIf(!hasSshd)('a copy from one server to another', { timeout: 90_000 }, () => {
  it('goes straight on a lent key, and is checked like any other', async () => {
    const r = keep(engineRig())
    const [a, b] = [await machine(r, 'web-1'), await machine(r, 'db-1')]
    mkdirSync(join(dir, 'from/site/deep'), { recursive: true })
    writeFileSync(join(dir, 'from/site/deep/x'), randomBytes(12_000_000))
    writeFileSync(join(dir, 'from/site/y'), 'y')
    writeFileSync(join(dir, 'from/dump'), randomBytes(20_000_000))
    const t = await copy(r, { from: [place(a.server, join(dir, 'from/site')), place(a.server, join(dir, 'from/dump'))], to: place(b.server, join(dir, 'to')) })
    expect(t).toMatchObject({ state: 'done', error: null, route: 'direct', bytes: 32_000_001 })
    expect(t.routeWhy ?? null).toBeNull()
    expect(same(join(dir, 'from'), join(dir, 'to'))).toBe(true)
    // none of it came through here: what the first line carried is talk
    expect(a.line.carried.down).toBeLessThan(1_000_000)
    const uses = (await r.call('servers.record', { limit: 500 })).rows.filter((l) => l.act === 'lend')
    // one to see that they meet, one for each thing copied
    expect(uses.map((l) => [l.serverId, l.what])).toEqual([1, 2, 3].map(() => [a.server.id, 'db-1']))
    expect(readdirSync('/tmp').filter((f) => /^docket\.\w{6}$/.test(f))).toEqual([])
    // a small file goes with no meeting of the two
    writeFileSync(join(dir, 'from/note'), 'note')
    expect(await copy(r, { from: [place(a.server, join(dir, 'from/note'))], to: place(b.server, join(dir, 'to')) })).toMatchObject({ state: 'done', route: 'through' })
  })

  it('comes through Docket where the two do not meet, and says why', async () => {
    let now = 0
    const r = keep(engineRig({ now: () => Date.now() + now }))
    const a = await machine(r, 'web-1', { config: ['Match all', 'AllowAgentForwarding no'] })
    const b = await machine(r, 'db-1')
    const c = await machine(r, 'web-2')
    writeFileSync(join(dir, 'from/dump'), randomBytes(3_000_000))
    const go = (from: Server, to: Server, name: string): Promise<ServerTransfer> => (mkdirSync(join(dir, name)), copy(r, { from: [place(from, join(dir, 'from/dump'))], to: place(to, join(dir, name)) }))
    expect(await go(a.server, b.server, 'one')).toMatchObject({ state: 'done', route: 'through', routeWhy: expect.stringMatching(/^web-1 takes no lent key/) })
    await r.call('servers.save', { id: b.server.id, patch: { auth: { by: 'password' } } })
    expect(await go(c.server, b.server, 'two')).toMatchObject({ state: 'done', route: 'through', routeWhy: expect.stringMatching(/^Docket signs in to db-1 with a password/) })
    // the machine that answers the first server at that address is another, which would take the files from anyone
    const other = keep(await startTestSshd())
    other.allow(b.sshd.userPublicKey)
    let at = b.sshd.port
    const turn = createServer((near) => {
      const far = connect(at, '127.0.0.1')
      near.pipe(far).pipe(near)
      for (const s of [near, far]) s.on('error', () => near.destroy())
    })
    await new Promise<void>((done) => turn.listen(0, '127.0.0.1', done))
    keep({ stop: async () => turn.close() })
    // two rows of one machine are not told apart, so none is lent a key that would open the other
    const db2 = await r.add('db-2', { ...b.sshd, port: (turn.address() as { port: number }).port })
    await r.call('servers.test', { id: db2.id })
    expect((await go(c.server, db2, 'twin')).routeWhy).toBe('db-2 and db-1 show the same identity, so a key lent for one could open the other.')
    await r.call('servers.remove', { id: b.server.id })
    await r.call('servers.save', { id: db2.id, patch: { name: 'db-3' } })
    now += 11 * 60_000
    expect(await go(c.server, db2, 'three')).toMatchObject({ state: 'done', route: 'direct' })
    at = other.port
    const web3 = await machine(r, 'web-3')
    expect((await go(web3.server, db2, 'four')).routeWhy).toMatch(/^What answers web-3 at 127\.0\.0\.1:\d+ is not db-3: it shows another identity\.$/)
  })

  it('goes on through Docket when the two lose each other', async () => {
    const r = keep(engineRig())
    const [a, b] = [await machine(r, 'web-1'), await machine(r, 'db-1')]
    // web-1 finds db-1 through a line that takes its time, and falls
    const far = keep(await delayProxy(b.sshd.port, 0, 4_000_000))
    const slow = await r.add('db-slow', { ...b.sshd, port: far.port })
    mkdirSync(join(dir, 'from/site'))
    for (let i = 0; i < 12; i++) writeFileSync(join(dir, `from/site/${i}`), randomBytes(1_000_000))
    const going = copy(r, { from: [place(a.server, join(dir, 'from/site'))], to: place(slow, join(dir, 'to')) })
    await until(() => r.state().transfers[0]?.route === 'direct')
    await until(() => readdirSync(join(dir, 'to')).some((f) => /docket-part/.test(f) && existsSync(join(dir, 'to', f, '1'))))
    far.cut()
    far.heal()
    const t = await going
    expect(t).toMatchObject({ state: 'done', error: null })
    expect(same(join(dir, 'from/site'), join(dir, 'to/site'))).toBe(true)
  })

  it("a thread's copy is lent nothing for a server that is Off to it", async () => {
    const r = keep(engineRig())
    const [a, b] = [await machine(r, 'web-1'), await machine(r, 'db-1')]
    await r.call('servers.access.set', { of: { at: 'server', id: a.server.id }, access: 'free' })
    await r.call('servers.access.set', { of: { at: 'server', id: b.server.id }, access: 'off' })
    await expect(r.call('servers.transfers.start', { from: [place(a.server, dir)], to: place(b.server, dir) }, thread('t1'))).rejects.toThrow(/agents-off/)
  })
})
