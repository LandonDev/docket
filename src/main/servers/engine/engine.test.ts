import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { statSync } from 'node:fs'
import type { AddressInfo, Socket } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { Server as SshServer, utils } from 'ssh2'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SERVERS_ANSWERS, type Server, type ServerRun } from '@shared/contract-servers'
import { engineRig, HIM, thread, until, type EngineRig } from '../../../../scripts/lib/serversEngineRig'
import { delayProxy, hasSshd, startTestSshd, type DelayProxy, type TestSshd } from '../../../../scripts/lib/testSshd'
import type { Connection } from './connection'
import { endThere, MAY_RUN, PidLine } from './runs'
import { FREE_TRIES, restAfter, retryAfter, tripShown } from './connections'
import { applyServers } from '@shared/servers/state'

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
const rig = (o: Parameters<typeof engineRig>[0] = {}): EngineRig => keep(engineRig(o))
const sshd = async (o: Parameters<typeof startTestSshd>[0] = {}): Promise<TestSshd> => keep(await startTestSshd(o))
/** Runs a command to its end. */
const run = async (r: EngineRig, serverId: string, command: string, more: { folder?: string; timeoutMs?: number } = {}) => {
  const { id } = await r.call('servers.run', { serverId, command, ...more })
  const row = await until(() => r.state().runs.find((x) => x.id === id && x.endedAt !== null))
  const read = async (only?: 'out' | 'err') => (await r.call('servers.run.output', { runId: id, ...(only ? { only } : {}) })).text
  return { row, out: await read('out'), err: await read('err'), both: await read() }
}
const live = (r: EngineRig, id: string) => r.state().live.find((l) => l.serverId === id)

describe('the list', () => {
  it("is kept in the service's own folder, closed to others, and found again whole", async () => {
    const r = rig()
    const group = await r.call('servers.group.save', { name: 'Production' })
    const a = await r.call('servers.save', { patch: { host: '10.0.0.1', user: 'root', groupId: group.id } })
    const b = await r.call('servers.save', { patch: { name: 'db', host: '10.0.0.2', user: 'root', via: a.id } })
    expect(SERVERS_ANSWERS['servers.save'].parse(b)).toMatchObject({ name: 'db', access: null, position: 1, port: 22 })
    if (process.platform !== 'win32') expect(statSync(r.dir).mode & 0o777).toBe(0o700)
    const before = r.state()
    await r.restart()
    expect({ servers: r.state().servers, groups: r.state().groups }).toEqual({ servers: before.servers, groups: before.groups })
    // without the one it is reached through, nothing would say how
    await expect(r.call('servers.remove', { id: a.id })).rejects.toThrow('servers/failed: db is reached through 10.0.0.1. Change that first.')
    await r.call('servers.remove', { id: b.id })
    await r.call('servers.remove', { id: a.id })
    expect(r.state().servers).toEqual([])
  })

  it('tells its windows of many changes at once, in one push each a moment, and never after what they led to', async () => {
    const r = rig()
    const ids: string[] = []
    for (let i = 0; i < 40; i++) ids.push((await r.call('servers.save', { patch: { host: '127.0.0.1', port: 1, user: `u${i}` } })).id)
    let seen = r.state()
    r.said.length = 0
    const asked = await r.ask('servers.run.each', { serverIds: ids, command: 'uptime', atOnce: 40 }, thread('t1'))
    if (!('waits' in asked)) throw new Error('it ran')
    await r.call('servers.waits.decide', { waitId: asked.waits.id, allow: true })
    await until(() => r.said.find((p) => p.push === 'settled') && r.state().runs.length === 40 && r.state().runs.every((x) => x.endedAt))
    // a row made, tried and failed on each of forty servers
    expect(r.said.filter((p) => p.push === 'servers').length).toBeLessThan(30)
    for (const p of r.said) {
      // a window that takes them in order needs nothing sent again, and an ask answered is off its list by then
      if (p.push === 'servers') expect((seen = applyServers(seen, p)!)).not.toBeNull()
      if (p.push === 'settled') expect(seen.waits).toEqual([])
    }
    expect(seen).toEqual(r.state())
  })

  it('takes one service a folder', async () => {
    const r = rig()
    expect(() => engineRig({ dir: r.dir })).toThrow(/already runs/)
  })

  it('refuses a way round in a ring and rows that are not there', async () => {
    const r = rig()
    const a = await r.call('servers.save', { patch: { host: 'a', user: 'root' } })
    const b = await r.call('servers.save', { patch: { host: 'b', user: 'root', via: a.id } })
    await expect(r.call('servers.save', { id: a.id, patch: { via: b.id } })).rejects.toThrow(/through itself/)
    await expect(r.call('servers.save', { id: a.id, patch: { via: a.id } })).rejects.toThrow(/through itself/)
    await expect(r.call('servers.save', { id: a.id, patch: { groupId: 'gone' } })).rejects.toThrow(/^servers\/not-found/)
    await expect(r.call('servers.save', { patch: { host: 'x', user: 'root', auth: { by: 'key', keyId: 'gone' } } })).rejects.toThrow(/^servers\/not-found/)
  })

  it('drops what was kept for one machine when it points to another, and every ask made of it', async () => {
    const r = rig()
    const a = await r.call('servers.save', { patch: { name: 'web', host: '10.0.0.1', user: 'root' } })
    await r.call('servers.secret.set', { of: { at: 'server', id: a.id }, secret: 'hunter2', keep: true })
    await r.call('servers.access.set', { of: { at: 'server', id: a.id }, access: 'free' })
    await r.call('servers.access.set', { of: { at: 'server', id: a.id }, access: 'ask' })
    const asked = await r.ask('servers.run', { serverId: a.id, command: 'rm -rf /data' }, thread('t1'))
    if (!('waits' in asked)) throw new Error('it ran')
    // a thread may ask to point it elsewhere: what he then allows must not land there
    const move = await r.ask('servers.save', { id: a.id, patch: { host: '10.0.0.9' } }, thread('t1'))
    if (!('waits' in move)) throw new Error('it moved')
    await r.call('servers.waits.decide', { waitId: move.waits.id, allow: true })
    await until(() => r.state().servers[0].host === '10.0.0.9')
    expect(r.state()).toMatchObject({ waits: [], servers: [{ hasPassword: false, access: 'ask' }], runs: [{ state: 'failed' }] })
    expect(r.said.find((p) => p.push === 'settled' && !p.allowed)).toMatchObject({ allowed: false, error: expect.stringMatching(/another machine/) })
    await expect(r.call('servers.waits.decide', { waitId: asked.waits.id, allow: true })).rejects.toThrow(/^servers\/not-found/)
  })

  it("takes home's rows and puts its own aside", async () => {
    const r = rig()
    const mine = await r.call('servers.save', { patch: { host: 'mine', user: 'root' } })
    r.engine.mirror({ servers: [{ ...mine, id: 'home_1', name: 'from home', reachFrom: 'env_mac', hasPassword: true }], groups: [] })
    expect(r.state().servers).toMatchObject([{ id: 'home_1', hasPassword: false }])
    await r.call('servers.secret.set', { of: { at: 'server', id: 'home_1' }, secret: 'pw', keep: true })
    r.engine.mirror({ servers: [{ ...mine, id: 'home_1', name: 'renamed', reachFrom: 'env_mac', hasPassword: false }], groups: [] })
    expect(r.state().servers).toMatchObject([{ name: 'renamed', hasPassword: true }])
    r.engine.mirror({ servers: [{ ...mine, id: 'home_1', host: 'elsewhere', reachFrom: 'env_mac', hasPassword: false }], groups: [] })
    expect(r.state().servers).toMatchObject([{ host: 'elsewhere', hasPassword: false }])
    await expect(r.call('servers.save', { id: 'home_1', patch: { name: 'x' } })).rejects.toThrow(/kept on another computer/)
  })
})

describe('who may', () => {
  it('has a thread wait on Ask, through a restart, and run once when he allows it', async () => {
    const r = rig()
    const s = await r.call('servers.save', { patch: { name: 'web', host: '127.0.0.1', port: 1, user: 'root' } })
    const first = await r.ask('servers.run', { serverId: s.id, command: 'echo hi' }, thread('t1'))
    const again = await r.ask('servers.run', { serverId: s.id, command: 'echo hi' }, thread('t1'))
    expect(again).toEqual(first)
    if (!('waits' in first)) throw new Error('it ran')
    expect(r.state().runs).toMatchObject([{ state: 'waiting', waitId: first.waits.id, sessionId: 't1' }])
    await r.restart()
    expect(r.state()).toMatchObject({ waits: [{ id: first.waits.id }], runs: [{ state: 'waiting' }] })
    await expect(r.ask('servers.waits.decide', { waitId: first.waits.id, allow: true }, thread('t1'))).rejects.toThrow(/^servers\/his-press/)
    await r.call('servers.waits.decide', { waitId: first.waits.id, allow: false })
    expect(r.state()).toMatchObject({ waits: [], runs: [{ state: 'refused' }] })
    expect(r.said.filter((p) => p.push === 'settled')).toMatchObject([{ allowed: false, error: expect.stringMatching(/^servers\/refused/) }])
  })

  it('runs what a thread he allowed asks for from then on, through a restart, until he sets access again', async () => {
    const r = rig()
    const s = await r.call('servers.save', { patch: { host: '127.0.0.1', port: 1, user: 'root' } })
    const [one, two, other] = await Promise.all((['t1', 't1', 't2'] as const).map((t, i) => r.ask('servers.run', { serverId: s.id, command: `echo ${i}` }, thread(t))))
    if (!('waits' in one && 'waits' in two && 'waits' in other)) throw new Error('it ran')
    await r.call('servers.waits.decide', { waitId: one.waits.id, allow: true, thread: true })
    // what it had asked for there runs too; another thread's still waits
    expect(r.state()).toMatchObject({ waits: [{ id: other.waits.id }], passes: [{ sessionId: 't1', serverId: s.id }] })
    await r.restart()
    expect(await r.ask('servers.run', { serverId: s.id, command: 'echo 3' }, thread('t1'))).toHaveProperty('done')
    await r.call('servers.access.set', { of: { at: 'server', id: s.id }, access: 'ask' })
    expect(r.state().passes).toEqual([])
    expect(await r.ask('servers.run', { serverId: s.id, command: 'echo 4' }, thread('t1'))).toHaveProperty('waits')
  })

  it('finds the record by thread and by word, as it is typed', async () => {
    const r = rig()
    const s = await r.call('servers.save', { patch: { host: '127.0.0.1', port: 1, user: 'root' } })
    for (const [t, command] of [['t1', 'df -h 100%'], ['t2', 'df -h'], ['t1', 'uptime']] as const) await r.ask('servers.run', { serverId: s.id, command }, thread(t))
    const found = async (p: { sessionId?: string; find?: string }): Promise<string[]> => (await r.call('servers.record', p)).rows.map((x) => x.what)
    expect(await found({ sessionId: 't1' })).toEqual(['uptime', 'df -h 100%'])
    expect(await found({ find: 'DF' })).toEqual(['df -h', 'df -h 100%'])
    expect(await found({ find: '0%' })).toEqual(['df -h 100%'])
  })

  it('judges an ask again when he allows it', async () => {
    const r = rig()
    const s = await r.call('servers.save', { patch: { host: '127.0.0.1', port: 1, user: 'root' } })
    const w = await r.ask('servers.run', { serverId: s.id, command: 'echo hi' }, thread('t1'))
    await r.call('servers.access.set', { of: { at: 'server', id: s.id }, access: 'off' })
    await r.call('servers.waits.decide', { waitId: ('waits' in w && w.waits.id) as string, allow: true })
    expect(r.said.filter((p) => p.push === 'settled')).toMatchObject([{ allowed: true, error: expect.stringMatching(/^servers\/agents-off/) }])
    expect(r.state().runs).toMatchObject([{ state: 'failed' }])
  })

  it("shows a thread its own runs and record, never his or another's", async () => {
    const r = rig()
    const s = await r.call('servers.save', { patch: { host: '127.0.0.1', port: 1, user: 'root' } })
    await r.ask('servers.run', { serverId: s.id, command: 'one' }, thread('t1'))
    await r.ask('servers.run', { serverId: s.id, command: 'two' }, thread('t2'))
    const seen = await r.ask('servers.state', {}, thread('t1'))
    expect('done' in seen && seen.done).toMatchObject({ runs: [{ command: 'one' }], waits: [{ exactly: 'one' }] })
    const record = await r.ask('servers.record', {}, thread('t1'))
    expect('done' in record && (record.done as { rows: unknown[] }).rows).toMatchObject([{ act: 'servers.run', what: 'one', outcome: 'asked' }])
  })

  it('writes down who did what, never a secret', async () => {
    const r = rig()
    const s = await r.call('servers.save', { patch: { name: 'web', host: '10.0.0.1', user: 'root' } })
    await r.call('servers.secret.set', { of: { at: 'server', id: s.id }, secret: 'hunter2-hunter2', keep: true })
    expect(await r.ask('servers.remove', { id: s.id }, thread('t1'))).toMatchObject({ waits: { act: 'owner' } })
    const { rows, more } = await r.call('servers.record', { limit: 2 })
    expect(more).toBe(true)
    expect(rows).toMatchObject([{ act: 'servers.remove', what: 'web', outcome: 'asked', by: thread('t1') }, { act: 'servers.secret.set', what: 'password of web', outcome: 'ok', by: HIM }])
    expect(JSON.stringify(await r.call('servers.record', {}))).not.toContain('hunter2')
  })
})

describe('what a thread asks him for', () => {
  const asked = async (r: EngineRig, ...[method, params]: Parameters<EngineRig['ask']>): Promise<string> => {
    const a = await r.ask(method, params, thread('t1'))
    if (!('waits' in a)) throw new Error('it did not wait')
    return a.waits.id
  }
  const settled = (r: EngineRig) => r.said.filter((p) => p.push === 'settled')

  it('runs on his allow: more access, a freer group, a server removed', async () => {
    const r = rig()
    const s = await r.call('servers.save', { patch: { name: 'web', host: '10.0.0.1', user: 'root' } })
    const g = await r.call('servers.group.save', { name: 'Open' })
    await r.call('servers.access.set', { of: { at: 'group', id: g.id }, access: 'free' })
    await r.call('servers.waits.decide', { waitId: await asked(r, 'servers.save', { id: s.id, patch: { groupId: g.id } }, HIM), allow: true })
    await until(() => r.state().servers[0].groupId === g.id)
    await r.call('servers.waits.decide', { waitId: await asked(r, 'servers.remove', { id: s.id }, HIM), allow: false })
    expect(r.state().servers).toHaveLength(1)
    await r.call('servers.waits.decide', { waitId: await asked(r, 'servers.remove', { id: s.id }, HIM), allow: true })
    await until(() => r.state().servers.length === 0)
    expect(settled(r).map((p) => p.push === 'settled' && p.allowed)).toEqual([true, false, true])
  })

  it('a password is answered by typing it, never by an allow, and the thread hears only that it is there', async () => {
    const r = rig()
    const s = await r.call('servers.save', { patch: { name: 'web', host: '10.0.0.1', user: 'root' } })
    const other = await r.call('servers.save', { patch: { name: 'db', host: '10.0.0.2', user: 'root' } })
    const waitId = await asked(r, 'servers.secret.ask', { of: { at: 'server', id: s.id } }, HIM)
    expect(r.state().waits).toMatchObject([{ of: { at: 'server', id: s.id } }])
    await expect(r.call('servers.waits.decide', { waitId, allow: true })).rejects.toThrow(/typing it/)
    await r.call('servers.secret.set', { of: { at: 'server', id: other.id }, secret: 'not-this-one', keep: true })
    expect(r.state().waits).toHaveLength(1)
    await r.call('servers.secret.set', { of: { at: 'server', id: s.id }, secret: 'hunter2-hunter2', keep: true })
    expect(r.state().waits).toEqual([])
    expect(settled(r)).toMatchObject([{ allowed: true, error: null, result: null, wait: { id: waitId } }])
    expect(JSON.stringify(r.said)).not.toContain('hunter2')
  })
})

describe.skipIf(!hasSshd)('commands on a real server', () => {
  it('go to several servers, a few at a time, with a row each, and wake their thread once', async () => {
    const [r, s] = [rig(), await sshd()]
    const all: Server[] = []
    for (let i = 0; i < 5; i++) all.push(await r.add(`s${i}`, s))
    for (const x of all) await r.call('servers.access.set', { of: { at: 'server', id: x.id }, access: 'free' })
    const answer = await r.ask('servers.run.each', { serverIds: all.map((x) => x.id), command: 'sleep 0.3; echo hi', atOnce: 2 }, thread('t1'))
    const { set, runs } = (answer as { done: { set: string; runs: ServerRun[] } }).done
    expect(runs.map((x) => x.state)).toEqual(['running', 'running', 'waiting', 'waiting', 'waiting'])
    let most = 0
    r.engine.onPush((p) => p.push === 'servers' && p.change.runs && (most = Math.max(most, p.change.runs.filter((x) => x.state === 'running').length)))
    expect(await r.ask('servers.run.output', { runId: runs[0].id, tell: true }, thread('t1'))).toMatchObject({ done: { run: { tell: true, set } } })
    const ended = await until(() => r.said.find((p) => p.push === 'ended'))
    expect(ended).toMatchObject({ sessionId: 't1', transfer: null, runs: all.map(() => ({ state: 'done', exit: 0, set })) })
    expect([most, r.said.filter((p) => p.push === 'ended').length]).toEqual([2, 1])
    // one it stops itself, and one that ended before it stopped waiting, wake nobody
    const one = (await r.ask('servers.run', { serverId: all[0].id, command: 'sleep 30' }, thread('t1'))) as { done: ServerRun }
    await r.ask('servers.run.output', { runId: one.done.id, tell: true }, thread('t1'))
    await r.ask('servers.run.stop', { runId: one.done.id }, thread('t1'))
    await until(() => r.state().runs.find((x) => x.id === one.done.id)?.endedAt)
    expect(await r.ask('servers.run.output', { runId: one.done.id, tell: true }, thread('t1'))).toMatchObject({ done: { run: { state: 'stopped', tell: false } } })
    expect(r.said.filter((p) => p.push === 'ended')).toHaveLength(1)
  }, 60_000)

  it('that a killed service left running are told to their thread when it is back', async () => {
    const [r, s] = [rig(), await sshd()]
    const a = await r.add('web', s)
    await r.call('servers.access.set', { of: { at: 'server', id: a.id }, access: 'free' })
    const run = (await r.ask('servers.run', { serverId: a.id, command: 'sleep 60' }, thread('t1'))) as { done: ServerRun }
    await r.ask('servers.run.output', { runId: run.done.id, tell: true }, thread('t1'))
    await r.engine.stop()
    // the row as a service that was killed leaves it
    const db = new DatabaseSync(`${r.dir}/servers.db`)
    const { row } = db.prepare("SELECT row FROM rows WHERE list = 'runs'").get() as { row: string }
    db.prepare("UPDATE rows SET row = ? WHERE list = 'runs'").run(JSON.stringify({ ...JSON.parse(row), state: 'running', endedAt: null, tell: true }))
    db.close()
    const next = rig({ dir: r.dir })
    expect(next.said).toMatchObject([{ push: 'ended', sessionId: 't1', runs: [{ state: 'failed', error: expect.stringContaining('restarted while this ran') }] }])
  }, 60_000)

  it('read a file again for the thread he allowed, and for no other and no other file', async () => {
    const [r, s] = [rig(), await sshd()]
    const a = await r.add('web', s)
    const read = (id: string, file: string) => r.ask('servers.files.read', { serverId: a.id, file }, thread(id))
    const w = (await read('t1', '/etc/hostname')) as { waits: { id: string } }
    await r.call('servers.waits.decide', { waitId: w.waits.id, allow: true })
    expect(await until(() => r.said.find((p) => p.push === 'settled'))).toMatchObject({ allowed: true, error: null, result: null })
    expect(await read('t1', '/etc/hostname')).toMatchObject({ done: { offset: 0 } })
    expect(await read('t2', '/etc/hostname')).toHaveProperty('waits')
    expect(await read('t1', '/etc/passwd')).toHaveProperty('waits')
    await r.call('servers.access.set', { of: { at: 'server', id: a.id }, access: 'off' })
    await expect(read('t1', '/etc/hostname')).rejects.toThrow(/agents-off/)
  }, 60_000)

  it('keep their two outputs apart, their exit code, their folder, and find no input', async () => {
    const [r, s] = [rig(), await sshd()]
    const a = await r.add('web', s)
    const got = await run(r, a.id, 'echo out; echo err >&2; cat; exit 3')
    expect(got).toMatchObject({ out: 'out\n', err: 'err\n', row: { state: 'failed', exit: 3, bytes: 8, error: null } })
    // the record keeps the command as it was, and why it failed beside it
    expect((await r.call('servers.record', { find: 'exit 3' })).rows[0]).toMatchObject({ what: 'echo out; echo err >&2; cat; exit 3', outcome: 'failed', why: 'Exit 3' })
    expect((await run(r, a.id, 'pwd', { folder: s.dir })).out).toBe(`${s.dir}\n`)
    expect(await run(r, a.id, 'pwd; echo ran', { folder: "/no'such $(touch /tmp/x)\\" })).toMatchObject({ out: '', row: { state: 'failed', exit: 1 } })
    expect((await run(r, a.id, "printf 'é🚀'")).out).toBe('é🚀')
    expect(live(r, a.id)).toMatchObject({ state: 'ready', error: null })
    expect(r.state().hostKeys).toMatchObject([{ trusted: { type: 'ssh-ed25519', fingerprint: s.hostFingerprint, by: 'first' }, changed: null }])
    await until(() => r.state().servers[0].facts?.tar)
    // one connection for all of it
    expect((await r.call('servers.record', {})).rows.filter((x) => x.act === 'connect')).toHaveLength(1)
  }, 60_000)

  it('that are over in the very packet that opens their channel still say their exit code', async () => {
    const pair = utils.generateKeyPairSync('ed25519')
    const server = new SshServer({ hostKeys: [pair.private] }, (client) => {
      client.on('error', () => {})
      client.on('authentication', (ctx) => ctx.accept())
      client.on('session', (accept) =>
        accept().on('exec', (open) => {
          const sock = (client as unknown as { _sock: Socket })._sock
          sock.cork()
          const ch = open()
          ch.exit(3)
          ch.end()
          setImmediate(() => sock.uncork())
        })
      )
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    keep({ stop: async () => server.close() })
    const r = rig()
    const a = await r.add('web', { port: (server.address() as AddressInfo).port, user: 'me', userKey: pair.private })
    expect((await run(r, a.id, 'exit 3')).row).toMatchObject({ exit: 3, error: null })
  }, 60_000)

  it('answer a watcher as they print, stop when told, and end at their time limit', async () => {
    const [r, s] = [rig({ limits: { graceMs: 300 } }), await sshd()]
    const a = await r.add('web', s)
    const { id } = await r.call('servers.run', { serverId: a.id, command: 'echo one; sleep 0.4; echo two; sleep 60' })
    const first = await r.call('servers.run.output', { runId: id, waitMs: 20_000 })
    expect(first).toMatchObject({ text: 'one\n', next: 4, dropped: 0 })
    expect(await r.call('servers.run.output', { runId: id, after: first.next, waitMs: 20_000 })).toMatchObject({ text: 'two\n', next: 8 })
    await r.call('servers.run.stop', { runId: id })
    // the command itself was told, not only its channel closed
    expect(await until(() => r.state().runs.find((x) => x.id === id && x.endedAt))).toMatchObject({ state: 'stopped', signal: 'TERM', error: null })
    expect((await run(r, a.id, 'echo began; sleep 60', { timeoutMs: 1000 })).row).toMatchObject({ state: 'failed', error: 'It was stopped after 1 second, its time limit.' })
  }, 60_000)

  it.skipIf(process.platform === 'win32')('end on a server that passes no signal on, and say so where nothing ends them', async () => {
    // an sshd before 7.9: it runs what it is asked in a session of its own, and never answers a signal
    const children: ChildProcess[] = []
    const old = new SshServer({ hostKeys: [utils.generateKeyPairSync('ed25519').private], ident: 'OpenSSH_7.4' }, (c) => {
      c.on('error', () => {})
      c.on('authentication', (ctx) => (ctx.method === 'none' ? ctx.reject(['publickey']) : ctx.accept()))
      c.on('session', (accept) => {
        accept().on('exec', (yes, _no, { command }) => {
          const ch = yes()
          const child = spawn('sh', ['-c', command], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
          children.push(child)
          ch.on('error', () => {})
          child.stdout.pipe(ch, { end: false })
          child.stderr.pipe(ch.stderr, { end: false })
          child.on('close', (code, signal) => {
            if (signal) ch.exit(signal, false, '')
            else ch.exit(code ?? 0)
            ch.close()
          })
        })
      })
    })
    await new Promise<void>((resolve) => old.listen(0, '127.0.0.1', resolve))
    keep({ stop: async () => (children.forEach((c) => c.exitCode ?? c.signalCode ?? c.kill('SIGKILL')), void old.close()) })
    const r = rig({ limits: { graceMs: 300 } })
    const a = await r.add('old', { port: (old.address() as AddressInfo).port, user: 'deploy', userKey: utils.generateKeyPairSync('ed25519').private })
    const stopped = async (command: string): Promise<{ row: ServerRun; text: string; pid: number }> => {
      const { id } = await r.call('servers.run', { serverId: a.id, command })
      const first = await r.call('servers.run.output', { runId: id, waitMs: 20_000 })
      await r.call('servers.run.stop', { runId: id })
      const row = await until(() => r.state().runs.find((x) => x.id === id && x.endedAt))
      return { row, text: (await r.call('servers.run.output', { runId: id })).text, pid: Number(first.text) }
    }
    const alive = (pid: number): boolean => {
      try {
        return process.kill(pid, 0)
      } catch {
        return false
      }
    }
    // a child of the command goes with it, and the line that named the process is not in what it said
    const one = await stopped('sleep 300 & echo $! >&2; wait')
    expect(one.row).toMatchObject({ state: 'stopped', signal: 'TERM', error: null })
    expect(one.text).toBe(`${one.pid}\n`)
    await until(() => !alive(one.pid))
    // deaf to TERM
    expect((await stopped('trap "" TERM; echo 1; while :; do sleep 0.1; done')).row).toMatchObject({ state: 'stopped', signal: 'KILL', error: null })
    // one in a session of its own is out of reach
    const away = await stopped(`exec node -e 'const c = require("child_process").spawn("sleep", ["300"], { detached: true, stdio: "inherit" }); console.log(c.pid); setInterval(() => {}, 1000)'`)
    expect(away.row).toMatchObject({ state: 'stopped', error: MAY_RUN })
    expect(alive(away.pid)).toBe(true)
    process.kill(away.pid, 'SIGKILL')
    // what ends by itself is as anywhere
    expect(await run(r, a.id, 'echo out; echo err >&2; exit 3')).toMatchObject({ row: { state: 'failed', exit: 3, error: null }, out: 'out\n', err: 'err\n' })
  }, 60_000)

  it('name their process in a line of their own, wherever it is cut', () => {
    const all = Buffer.from('motd é\ndocket-pid:4711\nerr\n')
    for (let cut = 0; cut <= all.length; cut++) {
      const found: number[] = []
      const line = new PidLine((pid) => found.push(pid))
      expect(Buffer.concat([line.take(all.subarray(0, cut)), line.take(all.subarray(cut)), line.rest()]).toString()).toBe('motd é\nerr\n')
      expect(found).toEqual([4711])
    }
    // a server that names none loses nothing of what it said
    const none = new PidLine(() => {})
    expect(Buffer.concat([none.take(Buffer.from('only this')), none.rest()]).toString()).toBe('only this')
  })

  it('end the children of a command too where its server gave it no group of its own, as Dropbear does', async () => {
    const shell = spawn('sh', ['-c', 'sleep 60 & echo $!; sleep 60; true'], { stdio: ['ignore', 'pipe', 'ignore'] })
    const child = Number(await new Promise((r) => shell.stdout.once('data', r)))
    const ended = new Promise((r) => shell.once('close', r))
    execFileSync('sh', ['-c', endThere(shell.pid!, 'TERM')])
    await ended
    expect(() => process.kill(child, 0)).toThrow()
  })

  it('keep the last of a flood, and slow no other command', async () => {
    const [r, s] = [rig({ limits: { graceMs: 300 } }), await sshd()]
    const a = await r.add('web', s)
    await run(r, a.id, 'true')
    const { id } = await r.call('servers.run', { serverId: a.id, command: 'yes' })
    await until(() => (r.state().runs.find((x) => x.id === id)?.bytes ?? 0) > 16 * 1024 * 1024)
    const at = performance.now()
    expect((await run(r, a.id, 'echo hi')).out).toBe('hi\n')
    expect(performance.now() - at).toBeLessThan(2_000)
    await r.call('servers.run.stop', { runId: id })
    const row = await until(() => r.state().runs.find((x) => x.id === id && x.endedAt))
    const { dropped, text } = await r.call('servers.run.output', { runId: id })
    expect(row.bytes - dropped).toBeGreaterThanOrEqual(4 * 1024 * 1024)
    expect(row.bytes - dropped).toBeLessThan(4 * 1024 * 1024 + 65_537)
    expect(text.slice(0, 20).replace(/[y\n]/g, '')).toBe('')
  }, 60_000)

  it('go on over a further connection when the server gives one no more sessions', async () => {
    const [r, s] = [rig(), await sshd({ config: ['MaxSessions 3'] })]
    const a = await r.add('web', s)
    const all = await Promise.all(Array.from({ length: 8 }, (_, i) => run(r, a.id, `sleep 0.5; echo ${i}`)))
    expect(all.map((x) => x.out)).toEqual(Array.from({ length: 8 }, (_, i) => `${i}\n`))
  }, 60_000)

  it('run for a thread once he allows it, and tell how it went', async () => {
    const [r, s] = [rig(), await sshd()]
    const a = await r.add('web', s)
    const w = await r.ask('servers.run', { serverId: a.id, command: 'echo allowed' }, thread('t1'))
    if (!('waits' in w)) throw new Error('it ran')
    await r.call('servers.waits.decide', { waitId: w.waits.id, allow: true })
    const settled = await until(() => r.said.find((p) => p.push === 'settled'))
    expect(settled).toMatchObject({ allowed: true, error: null, result: { state: 'done', exit: 0, waitId: w.waits.id } })
    expect(r.state().runs).toHaveLength(1)
  }, 60_000)
})

describe.skipIf(!hasSshd)('connections', () => {
  it('to many servers stand at once', async () => {
    const r = rig()
    const all = await Promise.all(Array.from({ length: 12 }, () => sshd()))
    const rows: Server[] = []
    for (const [i, s] of all.entries()) rows.push(await r.add(`s${i}`, s))
    const got = await Promise.all(rows.map((row, i) => run(r, row.id, `echo ${i}`)))
    expect(got.map((g) => g.out)).toEqual(all.map((_, i) => `${i}\n`))
    expect(r.engine.connected).toBe(12)
  }, 90_000)

  it('that drop end what they carried in plain words, and the next use makes another', async () => {
    const [r, s] = [rig(), await sshd()]
    const line: DelayProxy = keep(await delayProxy(s.port, 5))
    const a = await r.add('web', { ...s, port: line.port })
    const { id } = await r.call('servers.run', { serverId: a.id, command: 'echo before; sleep 60' })
    await r.call('servers.run.output', { runId: id, waitMs: 20_000 })
    line.cut()
    expect(await until(() => r.state().runs.find((x) => x.id === id && x.endedAt))).toMatchObject({ state: 'failed', exit: null, error: 'The connection to web dropped.' })
    expect(live(r, a.id)).toMatchObject({ state: 'failed', error: { code: 'dropped' } })
    expect((await run(r, a.id, 'echo no')).row).toMatchObject({ state: 'failed', error: expect.stringMatching(/Could not reach web/) })
    line.heal()
    expect((await run(r, a.id, 'echo back')).out).toBe('back\n')
  }, 60_000)

  it('stop at a changed identity until he accepts that very one', async () => {
    const [r, s] = [rig(), await sshd()]
    const a = await r.add('web', s)
    await r.call('servers.test', { id: a.id })
    const before = s.hostFingerprint
    const now = await s.newHostKey()
    await until(() => live(r, a.id)?.state === 'failed')
    expect(await r.call('servers.test', { id: a.id })).toMatchObject({ ok: false, error: { code: 'host-key-changed' }, hostKey: { trusted: { fingerprint: before }, changed: { fingerprint: now } } })
    expect(await r.ask('servers.hostKey.accept', { serverId: a.id, fingerprint: now }, thread('t1'))).toMatchObject({ waits: { act: 'owner', exactly: expect.stringContaining(`now ${now}`) } })
    await expect(r.call('servers.hostKey.accept', { serverId: a.id, fingerprint: before })).rejects.toThrow(/^servers\/changed-since/)
    await r.call('servers.hostKey.accept', { serverId: a.id, fingerprint: now })
    expect(await r.call('servers.test', { id: a.id })).toMatchObject({ ok: true, hostKey: { trusted: { fingerprint: now, by: 'owner' }, changed: null } })
  }, 60_000)

  it('refused for a wrong key say so, and rest before the server is asked again and again', async () => {
    const [r, s] = [rig(), await sshd()]
    const a = await r.add('web', s)
    s.setAllowed([])
    for (let i = 0; i < FREE_TRIES + 3; i++) expect((await run(r, a.id, 'true')).row).toMatchObject({ state: 'failed', error: 'web did not accept this login.' })
    expect((await r.call('servers.record', {})).rows.filter((x) => x.act === 'connect')).toHaveLength(FREE_TRIES)
    s.allow(s.userPublicKey)
    // his own test asks at once
    expect(await r.call('servers.test', { id: a.id })).toMatchObject({ ok: true })
  }, 60_000)

  it('are asked for again at once when what was missing is there', async () => {
    const [r, s] = [rig(), await sshd()]
    const a = await r.add('web', s, { auth: { by: 'password' } })
    for (let i = 0; i < FREE_TRIES + 2; i++) expect((await run(r, a.id, 'true')).row.state).toBe('failed')
    await r.call('servers.save', { id: a.id, patch: { auth: { by: 'key', keyId: r.state().keys[0].id } } })
    expect((await run(r, a.id, 'echo in')).out).toBe('in\n')
    // a password typed after refusals is tried at once too: the server, not a rest, answers
    s.setAllowed([])
    await r.call('servers.disconnect', { id: a.id })
    for (let i = 0; i < FREE_TRIES + 2; i++) await run(r, a.id, 'true')
    s.allow(s.userPublicKey)
    await r.call('servers.secret.set', { of: { at: 'server', id: a.id }, secret: 'pw', keep: false })
    expect((await run(r, a.id, 'echo now')).out).toBe('now\n')
  }, 60_000)

  it('hand out one file session, whose place goes first when a server allows no more', async () => {
    const [r, s] = [rig(), await sshd({ config: ['MaxSessions 3'] })]
    const a = await r.add('web', s)
    const conn = (await r.engine['connections'].connect(a.id)) as Connection
    const files = await Promise.all(Array.from({ length: 6 }, () => conn.sftp()))
    expect(new Set(files.map((f) => f.raw)).size).toBe(1)
    const three = (): Promise<unknown> => Promise.all([1, 2, 3].map(() => run(r, a.id, 'sleep 0.3')))
    // in use it keeps its place, and one command goes over a further connection
    files.slice(1).forEach((f) => (f.done(), f.done()))
    await three()
    expect([conn['wires'].length, conn['files'].size]).toEqual([2, 1])
    files[0].done()
    conn['wires'][1].client.end()
    await until(() => conn.ended)
    const again = (await r.engine['connections'].connect(a.id)) as Connection
    ;(await again.sftp()).done()
    expect(again['files'].size).toBe(1)
    await three()
    expect([again['wires'].length, again['files'].size]).toEqual([1, 0])
    // and the next file has a session again
    const next = await again.sftp()
    await new Promise((resolve, reject) => next.raw.realpath('.', (err, at) => (err ? reject(err) : resolve(at))))
    next.done()
  }, 60_000)

  it('refuse one session too many with what holds the places', async () => {
    const [r, s] = [rig(), await sshd({ config: ['MaxSessions 1'] })]
    const a = await r.add('web', s)
    const conn = (await r.engine['connections'].connect(a.id)) as Connection
    const files = await conn.sftp()
    const held = await Promise.all([1, 2, 3].map(() => conn.exec({ command: 'sleep 60' })))
    const full = 'A session on web failed: the server allows no more at once: 3 commands and 1 file session hold every place.'
    expect((await run(r, a.id, 'true')).row).toMatchObject({ state: 'failed', error: full })
    for (const p of conn['wires'].flatMap((w) => [...w.places])) p.since -= 5 * 60 * 60_000
    expect((await run(r, a.id, 'true')).row.error).toContain('hold every place, the oldest for 5 h.')
    files.done()
    expect((await run(r, a.id, 'echo in')).out).toBe('in\n')
    held.forEach((h) => h.close())
  }, 60_000)

  it('keep no place at a server that has no file sessions', async () => {
    const [r, s] = [rig(), await sshd({ noSftp: true, config: ['MaxSessions 2'] })]
    const conn = (await r.engine['connections'].connect((await r.add('web', s)).id)) as Connection
    for (let i = 0; i < 6; i++) await expect(conn.sftp()).rejects.toMatchObject({ code: 'no-sftp' })
    expect([conn['wires'].length, conn['wires'][0].places.size, conn.busy]).toEqual([1, 0, false])
  }, 60_000)

  it('sign in ahead for bytes in bulk, once, and give that connection up when none come', async () => {
    const [r, s] = [rig({ limits: { filesIdleMs: 50 } }), await sshd()]
    const conn = (await r.engine['connections'].connect((await r.add('web', s)).id)) as Connection
    const bulk = (): Connection['wires'] => conn['wires'].filter((w) => w.for === 'bulk')
    conn.readyBulk()
    conn.readyBulk()
    const files = await Promise.all([1, 2, 3].map(() => conn.sftp({ bulk: true })))
    expect([bulk().length, bulk()[0].places.size]).toEqual([1, 1])
    files.forEach((f) => f.done())
    await until(() => bulk()[0].places.size === 0)
    clearTimeout(bulk()[0].spare)
    bulk()[0].spare = undefined
    conn.readyBulk()
    await until(() => bulk()[0].spare)
  }, 60_000)

  it('tell the round trips of all of them together, now and then', async () => {
    const [r, s] = [rig({ limits: { tripsMs: 300, keepaliveMs: 60_000 } }), await sshd()]
    const ids = [(await r.add('a', s)).id, (await r.add('b', s)).id]
    for (const id of ids) await run(r, id, 'true')
    // and what each server is, which comes in a push of its own
    await until(() => ids.every((id) => typeof live(r, id)?.latencyMs === 'number') && r.state().servers.every((x) => x.facts))
    r.state()
    r.said.length = 0
    // far off, as after a move: more than the last few it is the least of
    for (let i = 0; i < 5; i++) for (const id of ids) r.engine['connections']['latency'](id, 500 + i)
    expect(ids.map((id) => live(r, id)!.latencyMs! < 400)).toEqual([true, true])
    await until(() => ids.every((id) => live(r, id)!.latencyMs! >= 500))
    r.state()
    expect(r.said.filter((p) => p.push === 'servers')).toHaveLength(1)
  }, 60_000)

  it('go through another server, and end with it', async () => {
    const [r, hop, far] = [rig(), await sshd(), await sshd()]
    const h = await r.add('hop', hop)
    const f = await r.add('far', far, { via: h.id })
    expect((await run(r, f.id, 'echo through')).out).toBe('through\n')
    expect(r.engine.connected).toBe(2)
    await r.call('servers.disconnect', { id: h.id })
    await until(() => live(r, f.id)?.state === 'failed')
    await r.call('servers.access.set', { of: { at: 'server', id: h.id }, access: 'off' })
    await expect(r.ask('servers.run', { serverId: f.id, command: 'true' }, thread('t1'))).rejects.toThrow(/^servers\/agents-off/)
  }, 60_000)

  it('close when nothing used them for a while, and make room under the cap', async () => {
    const [s, t] = [await sshd(), await sshd()]
    const r = rig({ limits: { idleMs: 400 } })
    const a = await r.add('a', s)
    await run(r, a.id, 'true')
    await until(() => r.engine.connected === 0)
    expect(live(r, a.id)).toMatchObject({ state: 'idle' })
    const one = rig({ limits: { openMost: 1 } })
    const [x, y] = [await one.add('x', s), await one.add('y', t)]
    // its facts are read, so nothing runs on it
    await one.call('servers.test', { id: x.id })
    expect((await run(one, y.id, 'echo y')).out).toBe('y\n')
    expect(one.engine.connected).toBe(1)
    const { id } = await one.call('servers.run', { serverId: y.id, command: 'sleep 30' })
    expect((await run(one, x.id, 'true')).row.error).toMatch(/in use at once/)
    await one.call('servers.run.stop', { runId: id })
  }, 60_000)

  it('ask a server that fails less and less often', () => {
    expect([0, 1, 2, 3, 4, 5, 20].map((n) => restAfter(n))).toEqual([0, 0, 0, 5_000, 10_000, 20_000, 60_000])
    expect(restAfter(3, 'wrong-login')).toBe(50_000)
    expect([0, 1, 9].map((n) => retryAfter(n, 0.5))).toEqual([1000, 2000, 60_000])
  })

  it('show the round trip as the road is, not as one busy moment had it', () => {
    const trips: number[] = []
    let shown: number | null = null
    const all = [42, 41, 180, 60, 43, 95, 41, 120, 121, 119, 122, 40].map((ms) => (shown = tripShown(shown, trips, ms)))
    expect(all).toEqual([42, 42, 42, 42, 42, 42, 42, 42, 42, 42, 119, 40])
  })

  it('say what ran when the service itself was ended', async () => {
    const [r, s] = [rig({ limits: { graceMs: 200 } }), await sshd()]
    const a = await r.add('web', s)
    const { id } = await r.call('servers.run', { serverId: a.id, command: 'echo kept; sleep 60' })
    await r.call('servers.run.output', { runId: id, waitMs: 20_000 })
    await r.restart()
    expect(r.state().runs).toMatchObject([{ id, state: 'stopped' }])
    expect(await r.call('servers.run.output', { runId: id })).toMatchObject({ text: 'kept\n' })
    expect((await run(r, a.id, 'echo again')).out).toBe('again\n')
  }, 60_000)
})

describe('ways round', () => {
  it('adding a server again, under any name, neither trusts a changed identity nor opens a machine that is Off', async () => {
    const [r, s] = [rig(), await sshd()]
    const a = await r.add('web', s)
    await r.call('servers.test', { id: a.id })
    const again = (host: string, name: string) => r.ask('servers.save', { patch: { name, host, port: s.port, user: s.user, auth: a.auth } }, thread('t1')).then((x) => ('done' in x ? (x.done as Server) : Promise.reject(new Error('it waits'))))
    // the same address in another spelling, once the machine shows another key: a man in the middle, say
    const old = s.hostFingerprint
    const now = await s.newHostKey()
    const b = await again('localhost', 'second')
    expect(await r.call('servers.test', { id: b.id }, thread('t1'))).toMatchObject({ ok: false, error: { code: 'host-key-changed' }, hostKey: { trusted: { fingerprint: old }, changed: { fingerprint: now } } })
    await r.call('servers.remove', { id: b.id })
    // another address of the same machine: known by its host key, and stopped before the login goes there
    await r.call('servers.hostKey.accept', { serverId: a.id, fingerprint: now }).catch(async () => (await r.call('servers.test', { id: a.id }), r.call('servers.hostKey.accept', { serverId: a.id, fingerprint: now })))
    await r.call('servers.access.set', { of: { at: 'server', id: a.id }, access: 'off' })
    const proxy = keep(await delayProxy(s.port, 0))
    const c = await r.ask('servers.save', { patch: { name: 'third', host: '127.0.0.1', port: proxy.port, user: s.user, auth: a.auth } }, thread('t1')).then((x) => ('done' in x ? (x.done as Server) : Promise.reject(new Error('it waits'))))
    const logins = r.state().hostKeys.length
    expect(await r.call('servers.test', { id: c.id }, thread('t1'))).toMatchObject({ ok: false, error: { code: 'agents-off', words: expect.stringContaining('This is web') } })
    expect(r.state().hostKeys).toHaveLength(logins)
  }, 60_000)

  it('an ask goes when what it says no longer holds, and a name he decides by is no copy of another', async () => {
    const r = rig()
    const a = await r.call('servers.save', { patch: { name: 'web', host: '10.0.0.1', user: 'root', startIn: '/srv/old' } })
    await r.call('servers.save', { patch: { name: 'staging', host: '10.0.0.2', user: 'root' } })
    const asked = await r.ask('servers.run', { serverId: a.id, command: 'rm -rf *' }, thread('t1'))
    expect(asked).toMatchObject({ waits: { exactly: 'cd /srv/old\nrm -rf *' } })
    await r.ask('servers.save', { id: a.id, patch: { startIn: '/srv/live' } }, thread('t1'))
    expect(r.state()).toMatchObject({ waits: [], runs: [{ state: 'failed' }] })
    for (const name of ['Staging', 'staging ', 'sta\u200bging', 'st\u0430ging']) await expect(r.ask('servers.save', { id: a.id, patch: { name } }, thread('t1'))).rejects.toThrow(/already there|letters that show/)
    expect(await r.ask('servers.save', { id: a.id, patch: { name: 'web-1' } }, thread('t1'))).toHaveProperty('done')
  })
})
