import { createHash, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Server, ServersMethod, ServersParams, ServerTransfer, TransferPlace } from '@shared/contract-servers'
import type { StreamFrame } from '@shared/servers/wire'
import { delayProxy, hasSshd, startTestSshd, type DelayProxy, type TestSshd } from '../../../../scripts/lib/testSshd'
import { openDoor, type Door } from '../../servers/door'
import { ServersEngine } from '../../servers/engine/service'
import { boxProtection, openSecretStore } from '../../servers/keys/secretStore'
import { writeTar, type Entry } from '../../servers/files/tar'
import { pipeFile } from './files'
import { ServersHost, type ServersCaller, type ServersHostDeps } from './host'
import { streamHost } from './streams.testkit'
import { judgeFile } from './threads'

/** Two computers with real services, a real server, and his files on both: what drag and download go through. */
const HOME = 'env_box'
const MAC = 'env_mac'
const until = async (ok: () => unknown, ms = 20_000): Promise<void> => void (await expect.poll(() => !!ok(), { timeout: ms, interval: 10 }).toBe(true))
const sha = (f: string): string => createHash('sha256').update(readFileSync(f)).digest('hex')
const print = (root: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(root, { recursive: true, encoding: 'utf8' }).sort().map((f) => {
      const s = lstatSync(join(root, f))
      return [f, s.isSymbolicLink() ? `-> ${readlinkSync(join(root, f))}` : s.isDirectory() ? `${(s.mode & 0o777).toString(8)} folder` : `${(s.mode & 0o777).toString(8)} ${Math.floor(s.mtimeMs / 1000)} ${sha(join(root, f))}`]
    })
  )

describe.skipIf(!hasSshd)('files between his computers and a server', () => {
  let root: string
  let sshd: TestSshd
  let line: DelayProxy
  let linked = true
  const closing: (() => unknown)[] = []
  interface Side {
    host: ServersHost
    engine: ServersEngine
    door: Door
    net: Awaited<ReturnType<typeof streamHost>>
    socket: string
  }
  let box: Side
  let mac: Side

  async function side(env: string, deps: Partial<ServersHostDeps>): Promise<Side> {
    const dir = join(root, `service-${env}`)
    const engine = new ServersEngine({ dir, build: 'test', secrets: (at) => openSecretStore({ ...at, protection: boxProtection(at.dir, userInfo().username) }) })
    const socket = join(root, `${env}.sock`)
    const door = await openDoor(engine, socket)
    const net = await streamHost(env === HOME ? 'remote' : 'local')
    const host = new ServersHost({
      env, build: '1.0.2', runtime: { place: { by: 'unit', socket, dir }, carried: () => null }, home: () => null,
      far: { mayServe: () => false, online: () => false, name: (id) => id, call: () => Promise.reject(new Error('no')) },
      threads: { root: (id) => id, barred: () => false, wake: () => {}, raise: () => {}, mark: () => {} },
      streams: net.streams,
      judgeFile: (real, by) => judgeFile({ managed: () => [], threadRoots: (id) => [join(realpathSync(root), env, id)], fenced: () => true, denied: [join(realpathSync(root), 'denied')], secret: (p) => /secret|\.env$/.test(p), holds: () => false }, real, by),
      log: () => {},
      ...deps
    })
    const out = { host, engine, door, net, socket }
    closing.push(async () => {
      out.host.close()
      await net.stop()
      await out.door.close()
      await engine.stop()
    })
    return out
  }
  const caller = (): ServersCaller => ({ press: () => ({ via: 'window' }), wide: () => true, connection: {}, holder: { local: '1' }, push: () => {}, alive: () => true })
  const me = <M extends ServersMethod>(method: M, params: ServersParams<M>): Promise<any> => box.host.call(method, params, caller())
  const mine = (env: string, ...p: string[]): string => join(root, env, ...p)
  const on = (s: Server, file: string): TransferPlace => ({ at: 'server', serverId: s.id, file })
  const at = (env: string, ...p: string[]): TransferPlace => ({ at: 'computer', env, file: mine(env, ...p) })
  const row = (id: string): ServerTransfer | undefined => box.host.state().transfers.find((t) => t.id === id)
  const copy = async (from: TransferPlace[], to: TransferPlace, clash?: ServerTransfer['clash']): Promise<ServerTransfer> => {
    const t = await me('servers.transfers.start', { from, to, ...(clash ? { clash } : {}) })
    await until(() => row(t.id) && !['queued', 'running'].includes(row(t.id)!.state), 40_000)
    return row(t.id)!
  }
  /** a server the box reaches, or one the Mac does with a key of its own */
  const server = async (reachFrom: string | null, port = sshd.port): Promise<Server> => {
    const key = await me('servers.keys.import', { name: 'k', privateKey: sshd.userKey, heldAt: reachFrom })
    const s = await me('servers.save', { patch: { name: 'web', host: '127.0.0.1', port, user: sshd.user, auth: { by: 'key', keyId: key.id }, reachFrom } })
    if (reachFrom) await until(() => mac.engine.state().servers.some((r) => r.id === s.id && r.auth.by === 'key'))
    return s
  }
  const fill = (dir: string): void => {
    mkdirSync(join(dir, 'a/b'), { recursive: true })
    writeFileSync(join(dir, 'a/b/new\nline'), 'x')
    writeFileSync(join(dir, 'a/run'), randomBytes(700_000), { mode: 0o755 })
    writeFileSync(join(dir, 'large'), randomBytes(9_000_000), { mode: 0o600 })
    writeFileSync(join(dir, 'none'), '')
    symlinkSync('a/run', join(dir, 'link'))
    mkdirSync(join(dir, 'shut'))
    writeFileSync(join(dir, 'shut/in'), 'in')
    chmodSync(join(dir, 'shut'), 0o555)
  }

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'dsf-'))
    for (const d of [HOME, MAC, 'web', 'denied']) mkdirSync(join(root, d))
    linked = true
    sshd = await startTestSshd()
    // slow enough that 50 MB are still on their way when a test cuts them
    line = await delayProxy(sshd.port, 10, 40_000_000)
    const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? null)) as T
    const words = (e: Error): Promise<never> => Promise.reject(new Error(e.message))
    // eslint-disable-next-line prefer-const
    let b: Side
    const m = await side(MAC, { home: () => ({ env: HOME, name: 'Box', url: b.net.url, request: linked ? (_m, params) => b.host.peer(MAC, wire(params) as never).then(wire, words) : null }) })
    b = await side(HOME, { far: { mayServe: () => true, online: () => linked, name: () => 'MacBook', call: (_env, args) => m.host.serveFar(HOME, wire({ from: HOME, args })).then(wire, words) } })
    box = b
    mac = m
    await me('servers.state', {})
    await mac.host.serveFar(HOME, { from: HOME, args: { op: 'state' } })
    box.host.farUp(MAC)
  })
  afterEach(async () => {
    for (const c of closing.splice(0)) await c()
    await line.stop()
    await sshd.stop()
    execFileSync('chmod', ['-R', 'u+rwx', root])
    rmSync(root, { recursive: true, force: true })
  })

  it('go both ways whole, from the computer that reaches it and from one far away', async () => {
    fill(mine(HOME))
    fill(mine(MAC))
    const near = await server(null)
    const far = await server(MAC)
    for (const [s, env] of [[near, HOME], [near, MAC], [far, MAC], [far, HOME]] as const) {
      const web = join(root, 'web', `${s.id}-${env}`)
      mkdirSync(web)
      const up = await copy([at(env, 'a'), at(env, 'large'), at(env, 'none'), at(env, 'shut')], on(s, web))
      expect(up, `${env} up`).toMatchObject({ state: 'done', error: null })
      const back = mine(env, `back-${s.id}`)
      mkdirSync(back)
      const down = await copy(['a', 'large', 'none', 'shut'].map((n) => on(s, join(web, n))), { at: 'computer', env, file: back })
      expect(down, `${env} down`).toMatchObject({ state: 'done', error: null, bytes: up.bytes, files: up.files })
      for (const n of ['a', 'shut']) expect(print(join(back, n))).toEqual(print(mine(env, n)))
      for (const n of ['large', 'none']) expect([sha(join(back, n)), statSync(join(back, n)).mode & 0o777]).toEqual([sha(mine(env, n)), statSync(mine(env, n)).mode & 0o777])
    }
  }, 60_000)

  it('go on after the line, the far computer and Docket itself went away and came back', async () => {
    const s = await server(null, line.port)
    writeFileSync(mine(MAC, 'big'), randomBytes(50_000_000))
    fill(mine(MAC))
    const t = await me('servers.transfers.start', { from: [at(MAC, 'big')], to: on(s, join(root, 'web')) })
    await until(() => (row(t.id)?.bytes ?? 0) > 2_000_000)
    line.cut()
    await new Promise((r) => setTimeout(r, 100))
    line.heal()
    await until(() => row(t.id)!.error === null && row(t.id)!.bytes > 8_000_000)
    linked = false
    box.host.farDown(MAC)
    for (const c of mac.net.streams['dialed']) c.terminate()
    await until(() => row(t.id)!.error !== null)
    expect(row(t.id)).toMatchObject({ state: 'running', error: expect.stringMatching(/not connected to Docket|not answering/) })
    linked = true
    await until(() => row(t.id)!.state === 'done', 30_000)
    expect(sha(join(root, 'web/big'))).toBe(sha(mine(MAC, 'big')))
    // and the other way, with Docket on the box gone in the middle
    mkdirSync(mine(HOME, 'in'))
    const u = await me('servers.transfers.start', { from: [on(s, join(root, 'web/big')), on(s, mine(MAC))], to: at(HOME, 'in') })
    await until(() => (row(u.id)?.bytes ?? 0) > 3_000_000)
    const { socket } = box
    await box.door.close()
    expect(readdirSync(mine(HOME, 'in')).filter((f) => !f.startsWith('.'))).toEqual([])
    box.door = await openDoor(box.engine, socket)
    await until(() => row(u.id)?.state === 'done', 40_000)
    expect(sha(mine(HOME, 'in/big'))).toBe(sha(mine(MAC, 'big')))
    expect(print(mine(HOME, 'in', MAC))).toEqual(print(mine(MAC)))
    expect(readdirSync(mine(HOME, 'in')).sort()).toEqual(['big', MAC].sort())
  }, 100_000)

  it('ask at a clash, join folders when told, and take the part away when stopped', async () => {
    const s = await server(null, line.port)
    mkdirSync(join(root, 'web/site/new'), { recursive: true })
    writeFileSync(join(root, 'web/site/index'), 'new')
    writeFileSync(join(root, 'web/site/new/p'), 'p')
    mkdirSync(mine(MAC, 'site'))
    writeFileSync(mine(MAC, 'site/index'), 'old', { mode: 0o600 })
    writeFileSync(mine(MAC, 'site/mine'), 'mine')
    const t = await copy([on(s, join(root, 'web/site'))], at(MAC))
    expect(t).toMatchObject({ state: 'clash', clashes: ['site'] })
    await me('servers.transfers.act', { id: t.id, act: 'answer', clash: 'replace' })
    await until(() => row(t.id)?.state === 'done')
    expect(['index', 'mine', 'new/p'].map((f) => readFileSync(mine(MAC, 'site', f), 'utf8'))).toEqual(['new', 'mine', 'p'])
    expect((await copy([on(s, join(root, 'web/site'))], at(MAC), 'both')).state).toBe('done')
    expect(readFileSync(mine(MAC, 'site 2/index'), 'utf8')).toBe('new')
    writeFileSync(join(root, 'web/big'), randomBytes(60_000_000))
    const u = await me('servers.transfers.start', { from: [on(s, join(root, 'web/big'))], to: at(MAC) })
    await until(() => (row(u.id)?.bytes ?? 0) > 2_000_000)
    expect(readdirSync(mine(MAC)).some((f) => f.endsWith('.docket-part'))).toBe(true)
    await me('servers.transfers.act', { id: u.id, act: 'clear' })
    await until(() => !readdirSync(mine(MAC)).some((f) => f.endsWith('.docket-part')))
    expect(existsSync(mine(MAC, 'big'))).toBe(false)
  }, 60_000)

  it('leave a key where it is, and say so; and what no copy may touch is refused', async () => {
    const s = await server(null)
    mkdirSync(mine(MAC, 'project'))
    writeFileSync(mine(MAC, 'project/code'), 'code')
    writeFileSync(mine(MAC, 'project/.env'), 'TOKEN=1')
    expect(await copy([at(MAC, 'project')], on(s, join(root, 'web')))).toMatchObject({ state: 'done', error: expect.stringMatching(/^One item was left out: \.env \(a key/) })
    expect(readdirSync(join(root, 'web/project'))).toEqual(['code'])
    expect(await copy([{ at: 'computer', env: MAC, file: join(root, 'denied') }], on(s, join(root, 'web')))).toMatchObject({ state: 'failed', error: expect.stringContaining('may not open') })
    writeFileSync(join(root, 'web/project/.env'), 'theirs')
    expect(await copy([on(s, join(root, 'web/project'))], at(MAC), 'replace')).toMatchObject({ state: 'failed', error: expect.stringContaining('a key') })
    expect(readFileSync(mine(MAC, 'project/.env'), 'utf8')).toBe('TOKEN=1')
  }, 60_000)
})

describe("a hostile server's folder", () => {
  let dir: string
  beforeEach(() => void (dir = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-')))))
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  /** what a server sends, straight to this host's writer */
  const take = async (list: (Partial<Entry> & { path: string; text?: string })[]): Promise<string | null> => {
    const archive: Buffer[] = []
    const items = async function* () {
      for (const { text = '', ...e } of list) yield { entry: { kind: 'file' as const, size: text.length, mode: 0o644, modifiedAt: 1000, ...e }, body: (async function* () { if (text) yield Buffer.from(text) })() }
    }
    for await (const b of writeTar(items())) archive.push(b)
    let error: string | null = null
    let listening!: (hear: (f: StreamFrame) => void) => void
    const heard = new Promise<(f: StreamFrame) => void>((r) => (listening = r))
    const done = pipeFile({ push: 'file', ask: 'x', file: join(dir, 'in'), write: true, offset: 0, what: 'tar', part: 'p' }, { kind: 'file', send: (f) => (f.type === 'end' && (error = f.end.error), true), onFrame: (fn) => listening(fn), onDrain: () => {}, onClose: () => {}, close: () => {} }, { root: () => join(dir, 'in'), entry: () => {} })
    // one refused before it listens hears nothing
    const hear = await Promise.race([heard, done.then(() => () => {})])
    hear({ type: 'data', offset: 0, bytes: Buffer.concat(archive) })
    hear({ type: 'end', end: { code: 0, error: null, words: null } })
    await done
    return error
  }

  it('writes nothing outside it, not through a link of the same stream, nor of one that was cut before', async () => {
    const out = join(dir, 'out')
    mkdirSync(out)
    for (const list of [[{ path: '../out/x', text: 'x' }], [{ path: 'l', kind: 'link', target: out }, { path: 'l/x', text: 'x' }], [{ path: 'h', kind: 'hard', target: '../out/x' }]] as Parameters<typeof take>[0][]) expect(await take(list)).toBe('failed')
    expect([readdirSync(out), existsSync(join(dir, 'in'))]).toEqual([[], false])
    // a part an earlier stream left, with a link where this one writes
    rmSync(join(dir, '.p.docket-part'), { recursive: true, force: true })
    mkdirSync(join(dir, '.p.docket-part'))
    symlinkSync(out, join(dir, '.p.docket-part/l'))
    expect(await take([{ path: 'l/x', text: 'x' }])).toBeNull()
    expect([readdirSync(out), readFileSync(join(dir, 'in/l/x'), 'utf8')]).toEqual([[], 'x'])
  })
})
