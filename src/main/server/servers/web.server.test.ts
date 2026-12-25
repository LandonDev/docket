import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { get } from 'node:http'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import type { ServerFrame } from '@shared/contract'
import type { ForwardedPort } from '@shared/contract-ports'
import type { Server, ServersMethod, ServersParams, ServerWeb } from '@shared/contract-servers'
import { hasSshd, startTestSshd, type TestSshd } from '../../../../scripts/lib/testSshd'
import { startWebApp, type WebAppRig } from '../../../../scripts/lib/webAppRig'
import { openDoor } from '../../servers/door'
import { ServersEngine } from '../../servers/engine/service'
import { boxProtection, openSecretStore } from '../../servers/keys/secretStore'
import { MacPortForwards } from '../remote/macPorts'
import { PortForwardHost } from '../remote/portForward'
import { ServersHost, type ServersCaller, type ServersHostDeps } from './host'
import { streamHost } from './streams.testkit'

/**
 * Two computers of his with real services, a real SSH server and a small web app on it: what one press opens where he
 * sits, through the box or through his Mac. No proxy, no tunnel of his own: a browser's asks at 127.0.0.1.
 */
const HOME = 'env_box'
const MAC = 'env_mac'
const until = async (ok: () => unknown, ms = 20_000): Promise<void> => void (await expect.poll(() => !!ok(), { timeout: ms, interval: 10 }).toBe(true))
const page = (port: number, path = '/', host = '127.0.0.1'): Promise<string> =>
  new Promise((resolve, reject) => {
    get({ host, port, path, agent: false }, (res) => {
      let said = ''
      res.on('data', (d) => (said += d)).on('end', () => resolve(said)).on('error', reject)
    }).on('error', reject)
  })

describe.skipIf(!hasSshd)("a server's web app where he sits", () => {
  let root: string
  let sshd: TestSshd
  let app: WebAppRig
  let linked = true
  let forwarding = true
  let box: { host: ServersHost; engine: ServersEngine }
  let mac: { host: ServersHost; engine: ServersEngine }
  let macPorts: MacPortForwards
  let ports: PortForwardHost
  const closing: (() => unknown)[] = []

  async function side(env: string, deps: Partial<ServersHostDeps>): Promise<{ host: ServersHost; engine: ServersEngine; url: string }> {
    const dir = join(root, `service-${env}`)
    const engine = new ServersEngine({ dir, build: 'test', secrets: (at) => openSecretStore({ ...at, protection: boxProtection(at.dir, userInfo().username) }) })
    const socket = join(root, `${env}.sock`)
    const door = await openDoor(engine, socket)
    const net = await streamHost(env === HOME ? 'remote' : 'local')
    const host = new ServersHost({
      env, build: '1.0.2', runtime: { place: { by: 'unit', socket, dir }, carried: () => null }, home: () => null,
      far: { mayServe: () => false, online: () => false, name: (id) => id, call: () => Promise.reject(new Error('no')) },
      threads: { root: (id) => id, barred: () => false, wake: () => {}, raise: () => {}, mark: () => {} },
      streams: net.streams, judgeFile: () => {}, log: () => {},
      ...deps
    })
    closing.push(async () => {
      host.close()
      await net.stop()
      await door.close()
      await engine.stop()
    })
    return { host, engine, url: net.url }
  }
  const caller = (): ServersCaller => ({ press: () => ({ via: 'window' }), wide: () => true, connection: {}, holder: { local: '1' }, push: () => {}, alive: () => true })
  const me = <M extends ServersMethod>(method: M, params: ServersParams<M>): Promise<any> => box.host.call(method, params, caller())
  const server = async (reachFrom: string | null, access: Server['access'] = 'free'): Promise<Server> => {
    const key = await me('servers.keys.import', { name: 'k', privateKey: sshd.userKey, heldAt: reachFrom })
    const s = await me('servers.save', { patch: { name: 'web-1', host: '127.0.0.1', port: sshd.port, user: sshd.user, auth: { by: 'key', keyId: key.id }, reachFrom } })
    await me('servers.access.set', { of: { at: 'server', id: s.id }, access })
    if (reachFrom) await until(() => mac.engine.state().servers.some((r) => r.id === s.id && r.auth.by === 'key' && r.access === access))
    return s
  }
  const row = (id: string): ServerWeb | undefined => box.host.state().web.find((w) => w.id === id)

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'dsw-'))
    for (const d of [HOME, MAC]) mkdirSync(join(root, d))
    linked = forwarding = true
    ;[sshd, app] = [await startTestSshd(), await startWebApp()]
    const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? null)) as T
    const words = (e: Error): Promise<never> => Promise.reject(new Error(e.message))
    let b!: Awaited<ReturnType<typeof side>>
    const m = await side(MAC, { home: () => ({ env: HOME, name: 'Box', url: b.url, request: linked ? (_m, params) => b.host.peer(MAC, wire(params) as never).then(wire, words) : null }) })
    // the forwarding he has for dev servers, both ends of it, over a link that is a function call
    ports = new PortForwardHost({
      environmentId: HOME, offers: () => [], macs: () => (linked ? [MAC] : []), buffered: () => 0, hostName: () => 'MacBook', log: () => {},
      push: (_env, frame: ServerFrame) => {
        const f = frame as unknown as Record<string, never> & { push: string }
        setImmediate(() => {
          if (f.push === 'ports') void macPorts.onPorts(HOME, f.ports as ForwardedPort[])
          if (f.push === 'ports.data') macPorts.onData(HOME, f.streamId, f.seq, f.data)
          if (f.push === 'ports.close') macPorts.onClose(HOME, f.streamId, f.seq, f.error)
        })
        return linked
      },
      only: { offers: (id) => b?.host.webs.offersFor(id) ?? [], dial: (id) => b.host.webs.dialForward(id) }
    })
    macPorts = new MacPortForwards({
      environmentId: MAC, hosts: () => [{ id: HOME, name: 'Box', connected: linked }], enabled: () => forwarding, setEnabled: (_id, on) => (forwarding = on), log: () => {},
      link: () =>
        linked
          ? {
              buffered: () => 0,
              request: async (method, params) => {
                const p = params as Record<string, never>
                if (method === 'ports.bound') return ports.bound(MAC, p.bound)
                if (method === 'ports.open') return ports.open(MAC, p.streamId, p.forwardId)
                if (method === 'ports.data') return ports.data(MAC, p.streamId, p.seq, p.data)
                return ports.close(MAC, p.streamId, p.seq, p.error)
              }
            }
          : null
    })
    b = await side(HOME, {
      far: { mayServe: () => true, online: () => linked, name: () => 'MacBook', call: (_env, args) => m.host.serveFar(HOME, wire({ from: HOME, args })).then(wire, words) },
      ports: { refresh: () => ports.refresh(), seat: (env, id) => ports.forwardsOf(id).find((f) => f.environmentId === env) ?? null, takes: (env) => linked && env === MAC, onSeat: (fn) => void ports.onBound(fn) }
    })
    ;[box, mac] = [b, m]
    closing.push(() => (macPorts.shutdown(), ports.shutdown()))
    await me('servers.state', {})
    await mac.host.serveFar(HOME, { from: HOME, args: { op: 'state' } })
    box.host.farUp(MAC)
  })
  afterEach(async () => {
    for (const c of closing.splice(0).reverse()) await c()
    await app.stop()
    await sshd.stop()
    rmSync(root, { recursive: true, force: true })
  })

  it('opens on the computer he sits at in one call, page and websocket, and on no other', async () => {
    const s = await server(null)
    const web: ServerWeb = await me('servers.web.open', { serverId: s.id, port: app.port, on: MAC })
    const [seat] = web.at
    expect(seat).toMatchObject({ env: MAC, port: expect.any(Number), error: null })
    // its own number is taken here, by the app itself
    expect(seat.port).not.toBe(app.port)
    expect(await page(seat.port!)).toContain('<title>Orders</title>')
    expect((await page(seat.port!, '/big?3000000')).length).toBe(3_000_000)
    const ws = new WebSocket(`ws://127.0.0.1:${seat.port}/live`)
    let heard = ''
    ws.on('message', (d) => (heard = String(d))).on('open', () => ws.send('hello'))
    await until(() => heard === 'Orders heard hello')
    expect(box.host.webs.held()).toEqual([])
    expect(macPorts.held()).toMatchObject([{ macPort: seat.port, sessionId: null, web: { site: expect.stringMatching(/^web-1-[a-z0-9]+\.localhost$/), scheme: 'http' } }])

    await me('servers.web.close', { id: web.id })
    await until(() => ws.readyState === WebSocket.CLOSED && macPorts.held().length === 0)
    await expect(page(seat.port!)).rejects.toThrow()
    expect(row(web.id)).toMatchObject({ open: false, at: [] })
  })

  it('goes through the computer that reaches the server, and listens on loopback alone', async () => {
    const s = await server(MAC)
    const web: ServerWeb = await me('servers.web.open', { serverId: s.id, port: app.port })
    const [seat] = web.at
    expect(seat).toMatchObject({ env: HOME, port: expect.any(Number) })
    expect(box.engine.state().web).toEqual([])
    expect((await page(seat.port!, '/big?3000000')).length).toBe(3_000_000)
    const others = createServer()
    await new Promise<void>((r) => others.listen(0, r))
    closing.push(() => others.close())
    await expect(page(seat.port!, '/', '::1')).rejects.toThrow(/ECONNREFUSED/)
    expect((others.address() as AddressInfo).port).not.toBe(seat.port)
    // the link home drops: the page fails and says so, and is there again after it
    linked = false
    box.host.farDown(MAC)
    await expect(page(seat.port!)).rejects.toThrow()
    linked = true
    box.host.farUp(MAC)
    expect(await page(seat.port!)).toContain('Orders')
  })

  it('is on the same number again after the service or Docket started anew, with no press', async () => {
    const s = await server(null)
    const web: ServerWeb = await me('servers.web.open', { serverId: s.id, port: app.port })
    const was = web.at[0].port!
    box.host.close()
    await expect(page(was)).rejects.toThrow()
    const net = await streamHost('remote')
    closing.push(() => net.stop())
    const again = new ServersHost({
      env: HOME, build: '1.0.3', runtime: { place: { by: 'unit', socket: join(root, `${HOME}.sock`), dir: root }, carried: () => null }, home: () => null,
      far: { mayServe: () => false, online: () => false, name: (id) => id, call: () => Promise.reject(new Error('no')) },
      threads: { root: (id) => id, barred: () => false, wake: () => {}, raise: () => {}, mark: () => {} }, streams: net.streams, judgeFile: () => {}, log: () => {}
    })
    closing.push(() => again.close())
    await again.call('servers.state', {}, caller())
    await until(() => again.state().web[0]?.at[0]?.port)
    expect(await page(again.state().web[0].at[0].port!)).toContain('Orders')
  })

  it("opens a thread's on the thread's own computer, whatever it says, and files it under that thread", async () => {
    const s = await server(null)
    const answer = (await mac.host.agent('t1', 'servers.web.open', { serverId: s.id, port: app.port, on: HOME, sessionId: 't9' })) as { done: ServerWeb }
    expect(answer.done).toMatchObject({ sessionId: `${MAC}:t1`, on: [MAC], at: [{ env: MAC, port: expect.any(Number) }] })
    expect(macPorts.held()).toMatchObject([{ sessionId: 't1' }])
    expect(await page(answer.done.at[0].port!)).toContain('Orders')
    const { done } = (await mac.host.agent('t1', 'servers.state', {})) as { done: { web: ServerWeb[] } }
    expect(done.web).toMatchObject([{ id: answer.done.id, at: [{ env: MAC }] }])
    expect(((await mac.host.agent('t2', 'servers.state', {})) as { done: { web: ServerWeb[] } }).done.web).toEqual([])
    await me('servers.access.set', { of: { at: 'server', id: s.id }, access: 'off' })
    await until(() => macPorts.held().length === 0)
    expect(box.host.state().web).toEqual([])
    await expect(mac.host.agent('t1', 'servers.web.open', { serverId: s.id, port: app.port })).rejects.toThrow()
  })

  it('opens his beside a thread only where the thread may use the server', async () => {
    const s = await server(null, 'off')
    await expect(me('servers.web.open', { serverId: s.id, port: app.port, sessionId: 't1' })).rejects.toThrow(/Off for that thread/)
    await me('servers.access.set', { of: { at: 'server', id: s.id }, access: 'ask' })
    const web: ServerWeb = await me('servers.web.open', { serverId: s.id, port: app.port, sessionId: 't1' })
    expect(box.host.webs.held()).toMatchObject([{ sessionId: 't1' }])
    // it leaves the thread as he turns the server off, and stays open to him
    await me('servers.access.set', { of: { at: 'server', id: s.id }, access: 'off' })
    await until(() => box.host.webs.held()[0]?.sessionId === null)
    expect(await page(web.at[0].port!)).toContain('Orders')
  })

  it('says why it did not open where he sits', async () => {
    const s = await server(null)
    forwarding = false
    const web: ServerWeb = await me('servers.web.open', { serverId: s.id, port: app.port, on: MAC })
    expect(web.at).toEqual([{ env: MAC, port: null, error: expect.stringMatching(/MacBook did not open the port/) }])
    linked = false
    await expect(me('servers.web.open', { serverId: s.id, port: app.port, on: MAC })).rejects.toThrow(/MacBook/)
  }, 20_000)
})
