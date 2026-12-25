import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServersMethod, ServersParams, ServersPush, ServersState, StreamOpenAnswer } from '@shared/contract-servers'
import { FakeServers, sampleServers, type FakeOptions } from '@shared/servers/fake'
import { applyServers } from '@shared/servers/state'
import type { ServerUse } from '@shared/servers/used'
import type { StreamFrame } from '@shared/servers/wire'
import { openDoor, type Door } from '../../servers/door'
import { PeerCallDropped } from '../remote/peerCalls'
import { ServersHost, type ServersCaller, type ServersHostDeps } from './host'
import { serviceProcesses } from './serviceProcess.testkit'
import { STREAM_CLOSE } from './streams'
import { streamHost, Window } from './streams.testkit'
import { judgeFile } from './threads'

/** Two computers of his, each with a host and a service of its own on a real socket: the box is home, the Mac is reached by its link. */
const HOME = 'env_box'
const MAC = 'env_mac'
let root: string
const closing: (() => unknown)[] = []

interface Side {
  env: string
  host: ServersHost
  fake: FakeServers
  door: Door
  net: Awaited<ReturnType<typeof streamHost>>
  woke: string[]
  raised: string[]
  marked: string[][]
  used: [sessionId: string, uses: ServerUse[]][]
}
let linked = true
let drop: ((env: string) => boolean) | null = null
let kind = 'own'
let box: Side
let mac: Side

const until = async (ok: () => unknown): Promise<void> => void (await expect.poll(() => !!ok(), { timeout: 5_000 }).toBe(true))

async function side(env: string, o: FakeOptions, deps: Partial<ServersHostDeps>): Promise<Side> {
  const dir = join(root, env)
  mkdirSync(dir)
  const fake = new FakeServers({ ids: `${env}_`, ...o })
  const socket = join(dir, 's.sock')
  const door = await openDoor(fake, socket)
  // the box is dialed on its listener by key holders; each has its stream sockets on a port of its own
  const net = await streamHost(env === HOME ? 'remote' : 'local')
  const out = { env, fake, door, net, woke: [] as string[], raised: [] as string[], marked: [] as string[][], used: [] as [string, ServerUse[]][] }
  const host = new ServersHost({
    env, build: '1.0.2', runtime: { place: { by: 'unit', socket, dir }, carried: () => null }, home: () => null,
    far: { mayServe: () => false, online: () => false, name: (id) => id, call: () => Promise.reject(new Error('no')) },
    threads: {
      root: (id) => (id === 'gone' ? null : id.replace(/\.child$/, '')), barred: (id) => id.startsWith('barred'),
      jobs: (id) => (id === 'jobbed' ? ['job_a'] : []),
      wake: (id, line) => void out.woke.push(`${id}: ${line}`), raise: (id, line) => void out.raised.push(`${id}: ${line}`), mark: (ids) => void out.marked.push(ids),
      used: (id, uses) => void out.used.push([id, uses])
    },
    streams: net.streams,
    judgeFile: (real, by) => judgeFile({ managed: () => [realpathSync(root) + '/managed'], threadRoots: (id) => [`${realpathSync(root)}/${id}`], fenced: (id) => id.startsWith('job'), denied: [], secret: (p) => p.includes('secret'), holds: () => false }, real, by),
    log: () => {},
    ...deps
  })
  closing.push(() => host.close(), () => net.stop(), () => door.close())
  return { ...out, host }
}
const caller = (o: Partial<ServersCaller> = {}): ServersCaller => ({ press: () => ({ via: 'window' }), wide: () => true, connection: {}, holder: { local: '1' }, isAt: (env) => env === MAC && JSON.stringify(o.holder ?? {}).includes('mac-window'), push: () => {}, alive: () => true, ...o })
const me = <M extends ServersMethod>(s: Side, method: M, params: ServersParams<M>): Promise<any> => s.host.call(method, params, caller())

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'dsh-'))
  linked = true
  drop = null
  kind = 'own'
  const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? null)) as T
  // eslint-disable-next-line prefer-const
  let b: Side
  const m = await side(MAC, {}, {
    home: () => ({
      env: HOME, name: 'Box', url: b.net.url,
      request: linked ? (_m, params) => b.host.peer(MAC, wire(params) as never).then(wire, (e: Error) => Promise.reject(new Error(e.message))) : null
    })
  })
  b = await side(HOME, { state: sampleServers() }, {
    far: {
      mayServe: () => kind === 'own', online: () => linked, name: () => 'MacBook Pro',
      call: (env, args) => {
        const answer = m.host.serveFar(HOME, wire({ from: HOME, args })).then(wire, (e: Error) => Promise.reject(new Error(e.message)))
        if (!drop?.(args.op)) return answer
        void answer.catch(() => {})
        b.host.farDown(env)
        return Promise.reject(new PeerCallDropped(env))
      }
    }
  })
  box = b
  mac = m
  await me(box, 'servers.state', {})
  await me(mac, 'servers.state', {})
  await mac.host.serveFar(HOME, { from: HOME, args: { op: 'state' } })
  box.host.farUp(MAC)
})
afterEach(async () => {
  for (const c of closing.splice(0)) await c()
  rmSync(root, { recursive: true, force: true })
})
const onMac = async (access?: 'free' | 'ask'): Promise<string> => {
  const s = await me(box, 'servers.save', { patch: { host: '10.0.0.7', user: 'root', name: 'studio', reachFrom: MAC, auth: { by: 'openssh', configHost: null } } })
  if (access) await me(box, 'servers.access.set', { of: { at: 'server', id: s.id }, access })
  await until(() => mac.fake.state().servers.find((r) => r.id === s.id && (!access || r.access === access)))
  return s.id
}

describe('who asked', () => {
  it('passes a proved press as his and refuses any call with none', async () => {
    const no = caller({ press: () => ({ refused: 'forbidden: not him' }) })
    for (const [m, p] of [['servers.state', {}], ['servers.run', { serverId: 'server_a', command: 'id' }], ['servers.remove', { id: 'server_a' }]] as const) await expect(box.host.call(m, p, no)).rejects.toThrow('forbidden: not him')
    expect(await me(box, 'servers.run', { serverId: 'server_c', command: 'whoami' })).toMatchObject({ state: 'done', by: { who: 'owner', via: 'window' } })
  })

  it('passes a thread as its root, whatever it says of itself, and none of his presses', async () => {
    const ran = await box.host.agent('t1.child', 'servers.run', { serverId: 'server_c', command: 'whoami', sessionId: 'another' })
    expect(ran).toMatchObject({ done: { by: { who: 'agent', sessionId: 't1' }, sessionId: 't1' } })
    await expect(box.host.agent('t1', 'servers.waits.decide', { waitId: 'w', allow: true })).rejects.toMatchObject({ code: 'his-press' })
    await expect(box.host.agent('t1', 'servers.secret.set', { of: { at: 'server', id: 'server_a' }, secret: 'x', keep: true })).rejects.toMatchObject({ code: 'his-press' })
    // those it may ask him for wait, and nothing of them is done
    expect(await box.host.agent('t1', 'servers.remove', { id: 'server_c' })).toMatchObject({ waits: { act: 'owner' } })
    expect(await box.host.agent('t1', 'servers.access.set', { of: { at: 'server', id: 'server_a' }, access: 'free' })).toMatchObject({ waits: { act: 'owner' } })
    expect(box.fake.state().servers.map((s) => s.access)).toEqual([null, 'off', null, null])
    for (const id of ['barred1', 'gone']) await expect(box.host.agent(id, 'servers.state', {})).rejects.toMatchObject({ code: 'refused' })
  })

  it('tells the thread’s own host which servers it used, under the very thread that called, there and on another computer', async () => {
    const ran = (await box.host.agent('t1.child', 'servers.run', { serverId: 'server_c', command: 'whoami' })) as { done: { id: string } }
    await box.host.agent('t1', 'servers.state', {})
    await expect(box.host.agent('t1', 'servers.run', { serverId: 'nowhere', command: 'id' })).rejects.toThrow()
    expect(box.used).toEqual([['t1.child', [{ id: 'server_c', made: [ran.done.id] }]]])
    await mac.host.agent('m1', 'servers.run', { serverId: 'server_c', command: 'whoami' })
    expect(mac.used.map(([id, uses]) => [id, uses[0].id])).toEqual([['m1', 'server_c']])
    expect(box.used).toHaveLength(1)
    expect([await box.host.nameFor('t1', 'server_c'), await mac.host.nameFor('m1', 'server_c'), await mac.host.nameFor('m1', 'nowhere')]).toEqual(['staging', 'staging', 'Server'])
  })

  it('keeps a server to the jobs he picked: a thread of no such job neither sees nor uses it, here or from another computer', async () => {
    await me(box, 'servers.jobs.set', { of: { at: 'server', id: 'server_c' }, jobs: ['job_a'] })
    const names = async (s: Side, id: string): Promise<string[]> => ((await s.host.agent(id, 'servers.state', {})) as { done: ServersState }).done.servers.map((x) => x.name)
    expect(await names(box, 't1')).not.toContain('staging')
    await expect(box.host.agent('t1', 'servers.run', { serverId: 'server_c', command: 'id' })).rejects.toMatchObject({ code: 'agents-off' })
    expect(await names(box, 'jobbed')).toContain('staging')
    expect(await names(mac, 'jobbed')).toContain('staging')
    expect(await names(mac, 't1')).not.toContain('staging')
  })

  it('shows a thread no server that is Off, and no other thread’s commands', async () => {
    await me(box, 'servers.run', { serverId: 'server_c', command: 'echo his' })
    await box.host.agent('t1', 'servers.run', { serverId: 'server_c', command: 'echo mine' })
    const { done } = (await box.host.agent('t1', 'servers.state', {})) as { done: ServersState }
    expect(done.servers.map((s) => s.name)).toEqual(['web-1', 'staging', 'nas'])
    expect(done.runs.map((r) => r.command)).toEqual(['echo mine'])
    expect(done.keys[0].installs.map((i) => i.serverId)).toEqual(['server_a', 'server_c'])
  })
})

describe('the state', () => {
  it('sends a watcher only the lists that changed, joined without a gap, and nothing once its socket went', async () => {
    const pushes: ServersPush[] = []
    const w = caller({ push: (p) => pushes.push(p) })
    let state = (await box.host.call('servers.state', { watch: true }, w)) as ServersState
    await me(box, 'servers.keys.make', { name: 'new' })
    await until(() => pushes.length)
    expect(pushes.map((p) => Object.keys(p.change))).toEqual([['keys']])
    for (const p of pushes) state = applyServers(state, p)!
    expect(state).toEqual(box.host.state())
    box.host.dropConnection(w.connection)
    await me(box, 'servers.keys.make', { name: 'again' })
    await new Promise((r) => setTimeout(r, 50))
    expect(pushes).toHaveLength(1)
  })

  it('keeps the list in view and says the service is away when it goes', async () => {
    await box.door.close()
    await until(() => box.host.state().service.state === 'away')
    expect(box.host.state().servers).toHaveLength(4)
    await expect(me(box, 'servers.test', { id: 'server_a' })).rejects.toMatchObject({ code: expect.stringMatching(/service-away|not-set-up/) })
  })

  it('replaces a service of other code as the call that closed the last thing answers, and waits for no news', async () => {
    const kit = serviceProcesses()
    closing.push(() => kit.stop())
    const hostOver = (code: string): ServersHost => {
      const host = new ServersHost({
        env: HOME, build: '1.0.2', runtime: kit.runtime({ code }), home: () => null,
        far: { mayServe: () => false, online: () => false, name: (id) => id, call: () => Promise.reject(new Error('no')) },
        threads: { root: (id) => id, barred: () => false, wake: () => {}, raise: () => {}, mark: () => {} },
        streams: box.net.streams, judgeFile: () => {}, log: () => {}
      })
      closing.unshift(() => host.close())
      return host
    }
    const old = hostOver('one')
    await old.call('servers.state', {}, caller())
    const t = (await old.call('servers.terminal.open', { serverId: 'server_a', cols: 80, rows: 24 }, caller())) as { id: string }
    const pid = kit.pid()
    old.close()
    const next = hostOver('two')
    await expect.poll(() => next.call('servers.state', {}, caller()).then(() => next.service()), { timeout: 10_000 }).toMatchObject({ state: 'ready', updateWaits: true })
    expect(kit.pid()).toBe(pid)
    await next.call('servers.terminal.close', { terminalId: t.id }, caller())
    await expect.poll(() => kit.pid() !== pid && next.service(), { timeout: 5_000 }).toMatchObject({ state: 'ready', updateWaits: false })
  }, 30_000)
})

describe('an act that waits', () => {
  it('is raised once, marks its thread until he decides, and wakes it with one line', async () => {
    const w = await box.host.agent('t1', 'servers.run', { serverId: 'server_a', command: 'echo\n<b>hi</b>' })
    if (!('waits' in w)) throw new Error('it ran')
    await until(() => box.raised.length)
    expect(box.raised).toEqual(['t1: Run on web-1: echo b hi /b'])
    expect([box.host.waitsFor('t1'), box.host.waitsFor('t2'), box.marked]).toEqual([true, false, [['t1']]])
    await me(box, 'servers.waits.decide', { waitId: w.waits.id, allow: true })
    await until(() => box.woke.length && !box.host.waitsFor('t1'))
    expect(box.woke).toHaveLength(1)
    expect(box.woke[0]).toMatch(/^t1: The owner allowed "echo b hi \/b" on web-1 \(wait_\S+\)\. It ended as run_\S+ with exit code 0\. Its output: server_run_read run_\S+\.$/)
    const no = await box.host.agent('t1', 'servers.run', { serverId: 'server_a', command: 'reboot' })
    if (!('waits' in no)) throw new Error()
    await me(box, 'servers.waits.decide', { waitId: no.waits.id, allow: false })
    await until(() => box.woke.length === 2)
    expect(box.woke[1]).toContain('The owner refused "reboot" on web-1')
  })

  it('that waited before this Docket started marks its thread and rings nothing', async () => {
    await box.host.agent('t1', 'servers.run', { serverId: 'server_a', command: 'reboot' })
    box.host.close()
    await until(() => !box.door.held())
    const next = await sideOn(box)
    await until(() => next.host.waitsFor('t1'))
    await next.host.agent('t2', 'servers.run', { serverId: 'server_a', command: 'ls' })
    await until(() => next.raised.length)
    expect(next.raised).toEqual(['t2: Run on web-1: ls'])
  })
})
/** The next Docket of a computer, on the service that kept running. */
async function sideOn(was: Side): Promise<{ host: ServersHost; raised: string[] }> {
  const raised: string[] = []
  const host = new ServersHost({
    env: was.env, build: '1.0.3', runtime: { place: { by: 'unit', socket: join(root, was.env, 's.sock'), dir: join(root, was.env) }, carried: () => null }, home: () => null,
    far: { mayServe: () => false, online: () => false, name: (id) => id, call: () => Promise.reject(new Error('no')) },
    threads: { root: (id) => id, barred: () => false, wake: () => {}, raise: (id, line) => void raised.push(`${id}: ${line}`), mark: () => {} },
    streams: { offer: (a) => a, expect: () => Promise.reject(new Error('no')) as never, dial: () => Promise.reject(new Error('no')), drop: () => {}, end: () => {} }, judgeFile: () => {}, log: () => {}
  })
  closing.push(() => host.close())
  host.start()
  await until(() => host.state().service.state === 'ready')
  return { host, raised }
}

describe('a server another computer reaches', () => {
  it('runs there and shows here, its access from home, its facts from there', async () => {
    const id = await onMac('free')
    expect(mac.fake.state().servers).toEqual([expect.objectContaining({ id, access: 'free', groupId: null })])
    expect(await me(box, 'servers.test', { id })).toMatchObject({ ok: true })
    const run = await me(box, 'servers.run', { serverId: id, command: 'whoami' })
    expect([mac.fake.state().runs.map((r) => r.id), box.fake.state().runs]).toEqual([[run.id], []])
    await until(() => box.host.state().runs.some((r) => r.id === run.id) && box.host.state().servers.find((s) => s.id === id)?.facts)
    expect(await me(box, 'servers.run.output', { runId: run.id })).toMatchObject({ text: 'root\n' })
    expect(box.host.state().live.find((l) => l.serverId === id)?.state).toBe('ready')
    // the rows sent again keep what is that service's own
    await me(box, 'servers.save', { id, patch: { name: 'studio 2' } })
    await until(() => mac.fake.state().servers[0].name === 'studio 2')
    expect(mac.fake.state().servers[0].facts).not.toBeNull()
  })

  it('takes a key made there into use at home, and says where one is kept otherwise', async () => {
    const id = await onMac()
    const here = await me(box, 'servers.keys.make', { name: 'box key' })
    await expect(me(box, 'servers.keys.install', { id: here.id, serverId: id })).rejects.toMatchObject({ code: 'key-elsewhere' })
    const key = await me(box, 'servers.keys.make', { name: 'mac key', heldAt: MAC })
    expect(mac.fake.state().keys.map((k) => k.id)).toEqual([key.id])
    await until(() => box.host.state().keys.some((k) => k.id === key.id && k.heldAt === MAC))
    await me(box, 'servers.keys.install', { id: key.id, serverId: id, use: true })
    await until(() => box.fake.state().servers.find((s) => s.id === id)?.auth.by === 'key')
    expect(box.fake.state().servers.find((s) => s.id === id)?.auth).toEqual({ by: 'key', keyId: key.id })
  })

  it('fails its servers with the reason while that computer is away, and has them back with its link', async () => {
    const id = await onMac('free')
    linked = false
    box.host.farDown(MAC)
    await until(() => box.host.state().live.find((l) => l.serverId === id)?.state === 'failed')
    expect(box.host.state().live.find((l) => l.serverId === id)?.error).toEqual({ code: 'unreachable', words: 'Could not reach MacBook Pro: it is not connected to Docket.' })
    await expect(me(box, 'servers.run', { serverId: id, command: 'ls' })).rejects.toMatchObject({ code: 'unreachable' })
    // home's own go on
    expect(await me(box, 'servers.run', { serverId: 'server_c', command: 'ls' })).toMatchObject({ state: 'done' })
    linked = true
    box.host.farUp(MAC)
    await until(() => box.host.state().live.find((l) => l.serverId === id)?.state !== 'failed')
  })

  it('says that what a call did is not known when the link drops under it', async () => {
    const id = await onMac('free')
    drop = (op) => op === 'call'
    await expect(me(box, 'servers.run', { serverId: id, command: 'ls' })).rejects.toMatchObject({ code: 'dropped', message: expect.stringContaining('What this did there is not known.') })
    drop = null
    box.host.farUp(MAC)
    // it did run: the state says so once the link is back
    await until(() => box.host.state().runs.some((r) => r.serverId === id && r.state === 'done'))
  })

  it('sends rows to none but his own computers, and answers none but its home', async () => {
    kind = 'managed'
    const s = await me(box, 'servers.save', { patch: { host: '10.0.0.8', user: 'root', reachFrom: MAC } })
    await until(() => box.host.state().live.find((l) => l.serverId === s.id)?.error)
    expect(box.host.state().live.find((l) => l.serverId === s.id)?.error?.words).toContain('not one of your own computers')
    expect(mac.fake.state().servers).toEqual([])
    await expect(box.host.peer(MAC, { op: 'call', method: 'servers.state', params: {}, sessionId: 't' })).rejects.toMatchObject({ code: 'refused' })
    await expect(mac.host.serveFar('env_other', { from: HOME, args: { op: 'state' } })).rejects.toMatchObject({ code: 'refused' })
    await expect(box.host.serveFar(MAC, { from: MAC, args: { op: 'state' } })).rejects.toMatchObject({ code: 'refused' })
  })

  it('refuses a window that asks a computer that is not home, and says where home is', async () => {
    expect((await me(mac, 'servers.state', {})).service).toMatchObject({ state: 'absent', why: 'Servers is kept on Box.' })
    await expect(me(mac, 'servers.run', { serverId: 'server_a', command: 'ls' })).rejects.toThrow('servers/not-set-up: Servers is kept on Box.')
  })

  it("carries a Mac thread's call to home as that Mac's, raises its wait there, and wakes it there, though the link was down when he decided", async () => {
    const w = await mac.host.agent('m1', 'servers.run', { serverId: 'server_a', command: 'uptime' })
    if (!('waits' in w)) throw new Error('it ran')
    expect(w.waits.sessionId).toBe(`${MAC}:m1`)
    await until(() => mac.raised.length)
    expect([mac.raised, box.raised, mac.host.waitsFor('m1')]).toEqual([['m1: Run on web-1: uptime'], [], true])
    linked = false
    box.host.farDown(MAC)
    await me(box, 'servers.waits.decide', { waitId: w.waits.id, allow: false })
    await new Promise((r) => setTimeout(r, 50))
    expect(mac.woke).toEqual([])
    linked = true
    box.host.farUp(MAC)
    await until(() => mac.woke.length && !mac.host.waitsFor('m1'))
    expect(mac.woke).toEqual([expect.stringMatching(/^m1: The owner refused "uptime" on web-1/)])
  })

  it('asks no older service for what came with the links: it would lend nothing, and not say so', async () => {
    const had = box.fake.welcome()
    box.fake.welcome = () => ({ ...had, features: had.features.filter((f) => f !== 'links') })
    await me(box, 'servers.service.restart', {}).catch(() => {})
    await expect(me(box, 'servers.terminal.open', { serverId: 'server_a', cols: 80, rows: 24, lend: ['server_c'] })).rejects.toThrow(/^servers\/service-old/)
    await expect(me(box, 'servers.pairs.add', { fromId: 'server_a', toId: 'server_c' })).rejects.toThrow(/^servers\/service-old/)
    expect(await me(box, 'servers.terminal.open', { serverId: 'server_a', cols: 80, rows: 24 })).toMatchObject({ state: 'open' })
  })

  it('refuses in words what spans two computers', async () => {
    const id = await onMac('free')
    await expect(me(box, 'servers.pairs.add', { fromId: id, toId: 'server_a' })).rejects.toThrow('reached from different computers')
    await expect(me(box, 'servers.save', { id, patch: { via: 'server_a' } })).rejects.toThrow('reached from the same computer')
    // a file of another computer is for his own desktop, or a thread that runs there
    const mine = { from: [{ at: 'computer' as const, env: MAC, file: '/x' }], to: { at: 'server' as const, serverId: 'server_c', file: '~' } }
    await expect(box.host.call('servers.transfers.start', mine, caller({ wide: () => false }))).rejects.toMatchObject({ code: 'no-permission' })
    await expect(box.host.agent('t1', 'servers.transfers.start', mine)).rejects.toMatchObject({ code: 'no-permission' })
    expect(await mac.host.agent('m1', 'servers.transfers.start', mine)).toMatchObject({ done: { by: { who: 'agent', sessionId: `${MAC}:m1` } } })
  })
})

describe('a file of this computer', () => {
  const at = (...p: string[]): string => join(root, ...p)
  const copy = (from: string): Partial<ServersState> => ({ transfers: [{ id: 'x', from: [{ at: 'computer', env: HOME, file: from }], to: { at: 'computer', env: HOME, file: at('managed') }, route: null, shape: null, state: 'running', waitId: null, clash: 'ask', clashes: [], bytes: 0, totalBytes: null, files: 0, totalFiles: null, now: null, bytesPerSecond: null, error: null, by: { who: 'agent', sessionId: 'job1' }, startedAt: 1, endedAt: null }] })
  const put = (rows: Partial<ServersState>): void => (box.fake as unknown as { put(c: unknown): void }).put(rows)
  const ask = async (o: { file: string; write?: boolean; offset?: number; env?: string; replace?: boolean }): Promise<{ frames: StreamFrame[]; send(f: StreamFrame): void; closed(): boolean }> => {
    const near = await box.fake.askFile({ ask: `ask_${Math.random()}`, write: false, offset: 0, ...o })
    const frames: StreamFrame[] = []
    let closed = false
    near.onClose(() => (closed = true))
    near.onFrame((f) => {
      frames.push(f.type === 'data' ? { ...f, bytes: Uint8Array.from(f.bytes) } : f)
      if (f.type === 'data') near.send({ type: 'ack', upTo: f.offset + f.bytes.length })
    })
    return { frames, send: (f) => void near.send(f), closed: () => closed }
  }
  beforeEach(() => {
    for (const d of ['managed', 'job1', 'other']) mkdirSync(at(d))
    writeFileSync(at('job1', 'a.txt'), 'hello file')
    writeFileSync(at('job1', 'secret.key'), 'no')
    writeFileSync(at('other', 'b.txt'), 'other')
    symlinkSync(at('other', 'b.txt'), at('job1', 'link.txt'))
  })

  it('is judged before the service hears of a copy that names it', async () => {
    const start = (file: string) => box.host.agent('job1', 'servers.transfers.start', { from: [{ at: 'computer', env: HOME, file }], to: { at: 'server', serverId: 'server_c', file: '~' } })
    for (const file of [at('job1', 'secret.key'), at('other', 'b.txt'), at('job1', 'link.txt'), at('managed', 'x'), `${at('job1')}/../other/b.txt`]) await expect(start(file), file).rejects.toMatchObject({ code: 'no-permission' })
    expect(box.fake.record).toEqual(expect.not.arrayContaining([expect.objectContaining({ act: 'servers.transfers.start' })]))
    expect(await start(at('job1', 'a.txt'))).toMatchObject({ done: { state: 'done' } })
    // a thread of another computer has no reach here
    await expect(mac.host.agent('job1', 'servers.transfers.start', { from: [{ at: 'computer', env: HOME, file: at('job1', 'a.txt') }], to: { at: 'server', serverId: 'server_c', file: '~' } })).rejects.toMatchObject({ code: 'no-permission' })
  })

  it('is piped from the place asked for, and refused when no copy names it, by a link out, or for another computer', async () => {
    put(copy(at('job1')))
    const ok = await ask({ file: at('job1', 'a.txt'), offset: 6 })
    await until(ok.closed)
    expect(ok.frames).toEqual([{ type: 'data', offset: 6, bytes: new TextEncoder().encode('file') }, { type: 'end', end: { code: 0, error: null, words: null } }])
    for (const [o, code] of [[{ file: at('other', 'b.txt') }, 'no-permission'], [{ file: at('job1', 'link.txt') }, 'no-permission'], [{ file: at('job1', 'secret.key') }, 'no-permission'], [{ file: at('job1', 'none') }, 'no-file'], [{ file: at('job1') }, 'failed'], [{ file: at('job1', 'a.txt'), env: MAC }, 'no-permission']] as const) {
      const no = await ask(o)
      await until(no.closed)
      expect(no.frames, JSON.stringify(o)).toEqual([{ type: 'end', end: expect.objectContaining({ error: code }) }])
    }
  })

  it('is written whole or left as it was, goes on from a part, and is never written over unasked', async () => {
    put(copy(at('job1')))
    put({ transfers: box.fake.state().transfers.map((t) => ({ ...t, to: { at: 'computer' as const, env: HOME, file: at('job1') } })) })
    const file = at('job1', 'in.txt')
    const cut = await ask({ file, write: true })
    cut.send({ type: 'data', offset: 0, bytes: new TextEncoder().encode('one ') })
    cut.send({ type: 'end', end: { code: null, error: 'dropped', words: 'x' } })
    await until(cut.closed)
    expect(readdirSync(at('job1')).filter((n) => n.includes('in.txt'))).toEqual(['.in.txt.docket-part'])
    const rest = await ask({ file, write: true, offset: 4 })
    rest.send({ type: 'data', offset: 4, bytes: new TextEncoder().encode('two') })
    rest.send({ type: 'end', end: { code: 0, error: null, words: null } })
    await until(rest.closed)
    expect(readFileSync(file, 'utf8')).toBe('one two')
    const over = await ask({ file, write: true })
    await until(over.closed)
    expect(over.frames).toEqual([{ type: 'end', end: expect.objectContaining({ error: 'exists' }) }])
    const yes = await ask({ file, write: true, replace: true })
    yes.send({ type: 'data', offset: 0, bytes: new TextEncoder().encode('new') })
    yes.send({ type: 'end', end: { code: 0, error: null, words: null } })
    await until(yes.closed)
    expect(readFileSync(file, 'utf8')).toBe('new')
  })
})

describe('a terminal’s stream', () => {
  const phone = (): ServersCaller => caller({ holder: { keyId: 'phone' } })
  const attach = (s: Side, terminalId: string, drive = true): Promise<StreamOpenAnswer> => s.host.call('servers.terminal.attach', { terminalId, drive }, phone()) as Promise<StreamOpenAnswer>
  const openAt = async (serverId: string): Promise<string> => (await me(box, 'servers.terminal.open', { serverId, cols: 80, rows: 24 })).id

  it("is opened with this host's ticket, once, and never with the service's", async () => {
    const id = await openAt('server_c')
    const a = await attach(box, id)
    expect(a).toMatchObject({ on: null, drive: true })
    expect(a.ticket).toMatch(/^ticket-/)
    const w = new Window(box.net.port, a)
    await until(() => w.frames.length > 1)
    w.type('echo here\r')
    await until(() => w.text.includes('\r\nhere'))
    await expect(box.host.joinStream(a.stream)).rejects.toMatchObject({ code: 'ended' })
    // the socket that asked went before the stream was joined
    const gone = phone()
    const b = (await box.host.call('servers.terminal.attach', { terminalId: id }, gone)) as StreamOpenAnswer
    box.host.dropConnection(gone.connection)
    const late = new Window(box.net.port, b)
    await until(() => late.closed !== null)
    expect(late.frames).toEqual([])
  })

  it('of a server the Mac reaches opens through home, and comes back after the Mac dropped with nothing lost or twice', async () => {
    const id = await openAt(await onMac('free'))
    await until(() => box.host.state().terminals.some((t) => t.id === id))
    const a = await attach(box, id)
    expect(a).toMatchObject({ on: MAC, drive: true })
    let w = new Window(box.net.port, a)
    await until(() => w.frames.length > 1)
    expect(w.frames[0].type).toBe('screen')
    w.type('echo far\r')
    await until(() => w.text.includes('\r\nfar'))
    const have = w.have
    // the Mac's Docket goes mid-stream; its service and the shell go on
    mac.net.streams.close()
    linked = false
    box.host.farDown(MAC)
    await until(() => w.closed !== null)
    expect(w.closed).toBe(STREAM_CLOSE.away)
    mac.fake.print(id, 'while it was away\n')
    await expect(attach(box, id)).rejects.toMatchObject({ code: 'unreachable' })
    linked = true
    box.host.farUp(MAC)
    await until(() => box.host.state().live.every((l) => l.error?.code !== 'unreachable' || l.serverId === 'server_b'))
    w = new Window(box.net.port, await attach(box, id))
    await until(() => w.frames.length > 1)
    expect(w.have).toBeGreaterThan(have)
    for (const word of ['\r\nfar', 'while it was away']) expect(w.text.split(word)).toHaveLength(2)
    w.type('echo again\r')
    await until(() => w.text.includes('\r\nagain'))
    expect(w.gaps).toBe(0)
    w.ws.close()
    await until(() => mac.fake.state().terminals.find((t) => t.id === id)?.viewers === 0)
  })

  it('of a server the Mac reaches is given straight to a window on that Mac, on his press proved at home', async () => {
    const id = await openAt(await onMac('free'))
    await until(() => box.host.state().terminals.some((t) => t.id === id))
    const ask = (near: string, press: ServersCaller['press'] = () => ({ via: 'window' })): Promise<StreamOpenAnswer> => box.host.call('servers.terminal.attach', { terminalId: id, drive: true, near }, caller({ press, holder: { keyId: 'mac-window' } })) as Promise<StreamOpenAnswer>
    await expect(ask(MAC, () => ({ refused: 'forbidden: not him' }))).rejects.toThrow('forbidden: not him')
    // the Mac answers nobody but home, whoever asks for a stream there
    await expect(mac.host.serveFar('env_other', { from: 'env_other', args: { op: 'call', call: { method: 'servers.terminal.attach', params: { terminalId: id }, by: { who: 'owner', via: 'window' } }, near: true } })).rejects.toMatchObject({ code: 'refused' })
    await expect(mac.host.call('servers.terminal.attach', { terminalId: id }, caller())).rejects.toMatchObject({ code: 'not-set-up' })
    const a = await ask(MAC)
    expect(a).toMatchObject({ on: MAC, drive: true, ticket: '', near: { ticket: expect.stringMatching(/^ticket-/) } })
    // the ticket opens the Mac's own socket, once, and nothing at home
    const wrong = new Window(box.net.port, a.near!)
    await until(() => wrong.refused !== null)
    const w = new Window(mac.net.port, a.near!)
    await until(() => w.frames.length > 1)
    const twice = new Window(mac.net.port, a.near!)
    await until(() => twice.refused !== null)
    w.type('echo near\r')
    await until(() => w.text.includes('\r\nnear'))
    // who drives is still decided at home, by the same stream
    await me(box, 'servers.terminal.drive', { terminalId: id, stream: a.stream, take: false })
    await until(() => w.frames.some((f) => f.type === 'driver' && !f.mine))
    // a window anywhere else comes through home
    const b = await ask(HOME)
    expect(b.near).toBeUndefined()
    const other = new Window(box.net.port, b)
    await until(() => other.text.includes('near'))
  })

  it('carries a stream of any kind between home and another computer', async () => {
    const leg = await box.host.farLeg(MAC, 'file', async (up) => void mac.host.legHome(up, 'file').then((s) => s.send({ type: 'data', offset: 0, bytes: new Uint8Array([7]) })))
    const here = await leg.stream
    const got = await new Promise<StreamFrame>((r) => here.onFrame(r))
    expect(got).toMatchObject({ type: 'data', offset: 0 })
    here.close()
    await expect(box.host.farLeg(MAC, 'file', () => Promise.reject(new Error('no')))).rejects.toThrow('no')
  })

  it('a thread is listed the tools while a server is open to it, on whichever computer it runs', async () => {
    // the sample's: two on Ask or free, one Off
    expect([box.host.offersTo('t1'), box.host.offersTo('barred1'), box.host.offersTo('jobbed')]).toEqual(['all', 'none', 'all'])
    let told = 0
    const end = box.host.onOffers(() => told++)
    for (const s of box.host.state().servers) await me(box, 'servers.jobs.set', { of: { at: 'server', id: s.id }, jobs: ['job_a'] })
    await until(() => box.host.offersTo('t1') === 'none')
    expect(box.host.offersTo('jobbed')).toBe('all')
    expect(told).toBeGreaterThan(0)
    await until(() => mac.host.offersTo('t1') === 'all')
    for (const s of box.host.state().servers) await me(box, 'servers.access.set', { of: { at: 'server', id: s.id }, access: 'off' })
    await until(() => box.host.offersTo('jobbed') === 'none' && mac.host.offersTo('t1') === 'none')
    end()
  })

  it('that he took from a thread and hands back is told to that thread in one line, wherever it runs', async () => {
    const far = await onMac('free')
    const ask = async (s: Side, serverId: string): Promise<string> => ((await s.host.agent('t1', 'servers.terminal.open', { serverId, cols: 80, rows: 24 })) as { done: { id: string } }).done.id
    for (const [s, serverId, said] of [[box, 'server_c', box.woke], [mac, far, mac.woke]] as const) {
      const id = await ask(s, serverId)
      await until(() => box.host.state().terminals.some((t) => t.id === id))
      const a = await attach(box, id, false)
      const w = new Window(box.net.port, a)
      await until(() => w.frames.length > 1)
      const drive = (take: boolean): Promise<unknown> => me(box, 'servers.terminal.drive', { terminalId: id, stream: a.stream, take })
      // a press that changes nothing says nothing
      await drive(false)
      await drive(true)
      await until(() => box.host.state().terminals.find((t) => t.id === id)?.driver?.who === 'owner')
      expect(said).toEqual([])
      await drive(false)
      await until(() => said.length)
      expect(said).toEqual([expect.stringMatching(new RegExp(`^t1: The owner handed the terminal ".+" on .+ \\(${id}\\) back to you\\. Read its screen before you type`))])
    }
  })
})

describe('a sign-in that waits for him', () => {
  it('is told in the thread whose act brought it on, here and on another computer, and is over once answered', async () => {
    const ask = (id: string, on: boolean): void => box.fake['put']({ live: [...box.fake.state().live.filter((l) => l.serverId !== 'server_c'), { serverId: 'server_c', state: on ? 'connecting' : 'ready', error: null, latencyMs: null, since: 1, ...(on ? { asks: { id, kind: 'touch' as const, what: '', until: 9e12 } } : {}) }] })
    // nobody's act: no thread hears of it
    ask('ask_0', true)
    await new Promise((r) => setTimeout(r, 30))
    expect(box.raised).toEqual([])
    ask('ask_0', false)
    box.host['calling'].add({ serverId: 'server_c', sessionId: 't1' })
    box.host['calling'].add({ serverId: 'server_c', sessionId: `${MAC}:m1` })
    ask('ask_1', true)
    const name = box.host.state().servers.find((s) => s.id === 'server_c')!.name
    await until(() => box.raised.length && mac.raised.length)
    expect([box.raised, mac.raised]).toEqual([[`t1: Touch your security key to sign in to ${name}`], [`m1: Touch your security key to sign in to ${name}`]])
    expect([box.host.waitsFor('t1'), mac.host.waitsFor('m1'), box.host.waitsFor('t2')]).toEqual([true, true, false])
    // no thread answers it for him
    await expect(box.host.agent('t1', 'servers.signIn.answer', { serverId: 'server_c', ask: 'ask_1', secret: '' })).rejects.toMatchObject({ code: 'his-press' })
    await me(box, 'servers.signIn.answer', { serverId: 'server_c', ask: 'ask_1', secret: '' })
    await until(() => !box.host.waitsFor('t1') && !mac.host.waitsFor('m1'))
  })

  it('of a server another computer reaches is seen at home, and his answer goes there', async () => {
    const id = await onMac('free')
    mac.fake['put']({ live: [{ serverId: id, state: 'connecting', error: null, latencyMs: null, since: 1, asks: { id: 'ask_9', kind: 'touch', what: '', until: 9e12 } }] })
    await until(() => box.host.state().live.find((l) => l.serverId === id)?.asks)
    await me(box, 'servers.signIn.answer', { serverId: id, ask: 'ask_9', secret: null })
    await until(() => box.host.state().live.find((l) => l.serverId === id)?.error?.code === 'not-answered')
  })
})

describe('a terminal straight from the Mac, read as an attacker', () => {
  const openMac = async (): Promise<string> => {
    const id = (await me(box, 'servers.terminal.open', { serverId: await onMac('free'), cols: 80, rows: 24 })).id as string
    await until(() => box.host.state().terminals.some((t) => t.id === id))
    return id
  }
  const ask = (id: string, near: string, o: Partial<ServersCaller> = {}): Promise<StreamOpenAnswer> => box.host.call('servers.terminal.attach', { terminalId: id, drive: true, near }, caller({ holder: { keyId: 'mac-window' }, ...o })) as Promise<StreamOpenAnswer>
  const live = async (port: number, a: Pick<StreamOpenAnswer, 'stream' | 'ticket'>): Promise<Window> => {
    const w = new Window(port, a)
    await until(() => w.frames.length > 1)
    return w
  }

  /** What revoking a key does to its computer: its streams and its link here close, and the Mac hears that its link did. */
  const revoke = (keyId: string): void => {
    for (const fn of box.net.auth.listeners) fn(keyId)
    if (keyId !== 'mac-window') return
    linked = false
    box.host.farDown(MAC)
    mac.host.homeDown(HOME)
  }

  it('a phone that says it runs on the Mac is given no stream there', async () => {
    const a = await ask(await openMac(), MAC, { holder: { keyId: 'phone' } })
    expect(a.near).toBeUndefined()
  })

  it('a revoked key ends a terminal that came through home', async () => {
    const w = await live(box.net.port, await ask(await openMac(), HOME))
    revoke('mac-window')
    await until(() => w.closed !== null)
  })
  it('a revoked key ends a terminal that came straight', async () => {
    const id = await openMac()
    const w = await live(mac.net.port, (await ask(id, MAC)).near!)
    revoke('mac-window')
    await until(() => w.closed !== null)
    expect(w.closed).toBe(STREAM_CLOSE.away)
  })
  it('one not taken yet ends with that key too', async () => {
    const a = await ask(await openMac(), MAC)
    revoke('mac-window')
    const w = new Window(mac.net.port, a.near!)
    await until(() => w.refused !== null)
  })

  it('a ticket goes with the socket that asked for it', async () => {
    const connection = {}
    const id = await openMac()
    const a = await ask(id, MAC, { connection })
    box.host.dropConnection(connection)
    await new Promise((r) => setTimeout(r, 50))
    const w = new Window(mac.net.port, a.near!)
    await until(() => w.refused !== null)
    expect(w.frames).toEqual([])
    // one that was taken goes on, as one through home does
    const other = {}
    const b = await ask(id, MAC, { connection: other })
    const x = await live(mac.net.port, b.near!)
    box.host.dropConnection(other)
    x.type('echo still\r')
    await until(() => x.text.includes('\r\nstill'))
  })

  it('one nobody comes for is forgotten', async () => {
    const id = await openMac()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      for (let i = 0; i < 20; i++) await ask(id, MAC)
      await vi.advanceTimersByTimeAsync(60_000)
    } finally {
      vi.useRealTimers()
    }
    expect((mac.host as unknown as { grants: Map<string, unknown> }).grants.size).toBe(0)
  })

  it('ends with the link to home, and comes back when that does', async () => {
    const id = await openMac()
    const w = await live(mac.net.port, (await ask(id, MAC)).near!)
    linked = false
    box.host.farDown(MAC)
    // another of its links is no matter
    mac.host.homeDown('env_other')
    w.type('echo on\r')
    await until(() => w.text.includes('\r\non'))
    mac.host.homeDown(HOME)
    await until(() => w.closed !== null)
    await expect(ask(id, MAC)).rejects.toMatchObject({ code: 'unreachable' })
    await expect(mac.host.call('servers.terminal.attach', { terminalId: id, near: MAC }, caller())).rejects.toMatchObject({ code: 'not-set-up' })
    linked = true
    box.host.farUp(MAC)
    await until(() => box.host.state().terminals.some((t) => t.id === id))
    const again = await live(mac.net.port, (await ask(id, MAC)).near!)
    expect(again.text).toContain('\r\non')
  })
  it('Off, Take over, Hand back and its line to the thread', async () => {
    const server = await onMac('free')
    const opened = await box.host.agent('t1', 'servers.terminal.open', { serverId: server, cols: 80, rows: 24 }) as { done: { id: string } }
    const id = opened.done.id
    await until(() => box.host.state().terminals.some((t) => t.id === id))
    const a = await ask(id, MAC)
    const w = await live(mac.net.port, a.near!)
    expect(a.drive).toBe(false)
    w.type('echo watcher\r')
    await new Promise((r) => setTimeout(r, 200))
    await me(box, 'servers.terminal.drive', { terminalId: id, stream: a.stream, take: true })
    await expect(box.host.agent('t1', 'servers.terminal.type', { terminalId: id, text: 'x' })).rejects.toMatchObject({ code: 'someone-drives' })
    w.type('echo mine\r')
    await until(() => w.text.includes('\r\nmine'))
    expect(w.text).not.toContain('watcher')
    await until(() => box.host.state().terminals.find((t) => t.id === id)?.driver?.who === 'owner')
    await me(box, 'servers.terminal.drive', { terminalId: id, stream: a.stream, take: false })
    await until(() => box.woke.length)
    await box.host.agent('t1', 'servers.terminal.type', { terminalId: id, text: 'y' })
    await me(box, 'servers.access.set', { of: { at: 'server', id: server }, access: 'off' })
    await until(() => mac.fake.state().servers.find((s) => s.id === server)?.access === 'off')
    await expect(box.host.agent('t1', 'servers.terminal.type', { terminalId: id, text: 'z' })).rejects.toMatchObject({ code: 'agents-off' })
    // a thread is given no stream, whatever it says of itself
    await expect(box.host.agent('t1', 'servers.terminal.attach', { terminalId: id, near: MAC })).rejects.toMatchObject({ code: 'his-press' })
  })
})
