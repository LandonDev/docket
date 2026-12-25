import { createServer } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocketServer, type WebSocket } from 'ws'
import { ENVIRONMENTS_PREFIX } from './environments'
import { answerLost, replyOverLink } from './peerCalls'
import { PEER_MISSED_PONGS, PEER_PING_MS, PeerLink, Peers, connectedLine, type PeerEvents } from './peers'

/** A host: hello first, then every request echoed back as its result, plus whatever the test pushes. */
async function fakeHost(environmentId: string, onRequest?: (method: string, params: unknown) => boolean | void) {
  const server = createServer()
  const wss = new WebSocketServer({ server })
  const sockets = new Set<WebSocket>()
  const tickets: string[] = []
  wss.on('connection', (ws, req) => {
    const ticket = new URL(req.url ?? '/', 'http://x').searchParams.get('ticket')
    if (!ticket) return ws.close(4003, 'no ticket')
    tickets.push(ticket)
    sockets.add(ws)
    ws.on('close', () => sockets.delete(ws))
    ws.send(JSON.stringify({ push: 'hello', environmentId, contract: 1, caps: ['admin'], build: { release: 270, version: '1.0.270', sha: 'f'.repeat(40), platform: 'linux' } }))
    ws.on('message', (data) => {
      const req = JSON.parse(String(data)) as { id: string; method: string; params?: unknown }
      if (onRequest?.(req.method, req.params) === false) return
      if (req.method === 'fail') ws.send(JSON.stringify({ id: req.id, ok: false, error: 'nope' }))
      else ws.send(JSON.stringify({ id: req.id, ok: true, result: { method: req.method, params: req.params } }))
    })
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const port = (server.address() as { port: number }).port
  return {
    port,
    tickets,
    push: (frame: unknown) => {
      for (const ws of sockets) ws.send(JSON.stringify(frame))
    },
    dropAll: () => {
      for (const ws of sockets) ws.close(1012, 'restart')
    },
    closeAll: (code: number, reason: string) => {
      for (const ws of sockets) ws.close(code, reason)
    },
    close: async () => {
      for (const ws of sockets) ws.terminate()
      wss.close()
      await new Promise<void>((ok) => server.close(() => ok()))
    }
  }
}

const storeWith = (rows: Record<string, string>) => ({
  getSetting: (key: string) => rows[key] ?? null,
  setSetting: (key: string, value: string | null) => {
    if (value === null) delete rows[key]
    else rows[key] = value
  },
  settingsWithPrefix: (prefix: string) => new Map(Object.entries(rows).filter(([k]) => k.startsWith(prefix)))
})

/** The ticket POST answered without a listener: the fake host does not serve /api/ticket. */
const ticketFetch = vi.fn(async (url: string) => {
  if (!url.endsWith('/api/ticket')) throw new Error(`unexpected ${url}`)
  return new Response(JSON.stringify({ ticket: `t-${ticketFetch.mock.calls.length}`, expiresIn: 30_000 }), { status: 200, headers: { 'content-type': 'application/json' } })
})

let cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const c of cleanup.reverse()) await c()
  cleanup = []
  ticketFetch.mockClear()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('PeerLink', () => {
  it('connects with a ticket, checks the hello, round-trips requests, hears pushes and reconnects after a drop', async () => {
    const hostA = await fakeHost('env_a')
    cleanup.push(hostA.close)
    const env = { id: 'env_a', name: 'A', routes: [{ url: `ws://127.0.0.1:${hostA.port}/ws`, kind: 'loopback' as const }], addedAt: 1, caps: ['admin' as const], keyName: 'k' }
    const store = storeWith({ [`${ENVIRONMENTS_PREFIX}env_a`]: JSON.stringify({ ...env, key: 'tc_x.secret' }) })
    const events = { onOpen: vi.fn(), onClose: vi.fn(), onPush: vi.fn() }
    const link = new PeerLink(env, { store, environmentId: 'env_me', fetch: ticketFetch as unknown as typeof fetch }, events)
    cleanup.push(async () => link.close())
    await link.connect()
    expect(link.connected).toBe(true)
    expect(events.onOpen).toHaveBeenCalledWith('env_a', expect.any(Function))
    expect(hostA.tickets).toEqual(['t-1'])
    expect(await link.request('accounts.pull', { from: 'env_me' })).toEqual({ method: 'accounts.pull', params: { from: 'env_me' } })
    await expect(link.request('fail')).rejects.toThrow('nope')
    hostA.push({ push: 'account', from: 'env_a', transfer: { service: 'codex' } })
    await vi.waitFor(() => expect(events.onPush).toHaveBeenCalledWith('env_a', expect.objectContaining({ push: 'account' })))
    // The hello's build facts ride on the state (the deploy-drift mark reads them).
    expect(link.state()).toEqual({ name: 'A', connected: true, lastSyncAt: null, error: null, build: { release: 270, version: '1.0.270', sha: 'f'.repeat(40), platform: 'linux' } })
    // …and the platform is remembered on the saved row, for the next launch's host glyph.
    expect(JSON.parse(store.getSetting(`${ENVIRONMENTS_PREFIX}env_a`)!).platform).toBe('linux')
    hostA.dropAll()
    await vi.waitFor(() => expect(events.onClose).toHaveBeenCalledWith('env_a', expect.any(Number)))
    expect(link.connected).toBe(false)
    await expect(link.request('x')).rejects.toThrow('not connected')
    // Backoff is armed; an explicit retry connects again with a fresh ticket.
    expect(link.attempts).toBe(1)
    link.retry()
    await vi.waitFor(() => expect(link.connected).toBe(true), { timeout: 5_000 })
    expect(hostA.tickets).toEqual(['t-1', 't-2'])
  })

  it('reconnects after a three-second cut without replaying a held call', async () => {
    const methods: string[] = []
    let heldReceived!: () => void
    const held = new Promise<void>((resolve) => { heldReceived = resolve })
    const host = await fakeHost('env_a', (method) => {
      methods.push(method)
      if (method === 'work.outbox.send') {
        heldReceived()
        return false
      }
      return true
    })
    cleanup.push(host.close)
    const env = { id: 'env_a', name: 'A', routes: [{ url: `ws://127.0.0.1:${host.port}/ws`, kind: 'loopback' as const }], addedAt: 1, caps: ['admin' as const], keyName: 'k' }
    const store = storeWith({ [`${ENVIRONMENTS_PREFIX}env_a`]: JSON.stringify({ ...env, key: 'tc_x.secret' }) })
    vi.useFakeTimers({ now: 0, toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.spyOn(Math, 'random').mockReturnValue(0.8)
    const stamps: [string, number][] = []
    const stamp = (name: string) => stamps.push([name, Date.now()])
    const fetch = vi.fn(async (url: string) => {
      stamp('ticket start')
      if (Date.now() > 0) await new Promise((resolve) => setTimeout(resolve, 60))
      if (Date.now() < 3_000 && Date.now() > 0) throw new Error('link cut')
      stamp('ticket end')
      return ticketFetch(url)
    })
    let markDown!: () => void
    const down = new Promise<void>((resolve) => { markDown = resolve })
    let markRegistered!: () => void
    const registered = new Promise<void>((resolve) => { markRegistered = resolve })
    const link = new PeerLink(env, { store, environmentId: 'env_me', fetch: fetch as unknown as typeof globalThis.fetch }, {
      onOpen: () => {
        stamp('hello')
        void link.request('peer.register').then(() => {
          stamp('registered')
          markRegistered()
        })
      },
      onClose: () => { stamp('close'); markDown() }
    })
    cleanup.push(async () => link.close())
    await link.connect()
    await registered
    const reregistered = new Promise<void>((resolve) => { markRegistered = resolve })
    const out = link.request('work.outbox.send').catch((e: unknown) => e)
    await held
    host.dropAll()
    await down
    // The call was out when the socket closed: an answer lost, not a refusal (Sol R17-S1).
    const dropped = await out
    expect((dropped as Error).message).toContain('closed the socket')
    expect(answerLost(dropped)).toBe(true)
    await vi.advanceTimersByTimeAsync(3_000)
    stamp('carrier restored')
    expect(fetch).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(1_030)
    await reregistered
    expect(stamps.map(([phase]) => phase)).toEqual([
      'ticket start', 'ticket end', 'hello', 'registered', 'close',
      'ticket start', 'ticket start', 'carrier restored', 'ticket start', 'ticket end', 'hello', 'registered'
    ])
    expect(methods).toEqual(['peer.register', 'work.outbox.send', 'peer.register'])
  })

  it('a request past its deadline is an answer lost; one asked of a link that is not connected was never sent (Sol R17-S1)', async () => {
    const host = await fakeHost('env_a', (method) => method !== 'work.files.move')
    cleanup.push(host.close)
    const env = { id: 'env_a', name: 'A', routes: [{ url: `ws://127.0.0.1:${host.port}/ws`, kind: 'loopback' as const }], addedAt: 1, caps: ['admin' as const], keyName: 'k' }
    const store = storeWith({ [`${ENVIRONMENTS_PREFIX}env_a`]: JSON.stringify({ ...env, key: 'tc_x.secret' }) })
    const link = new PeerLink(env, { store, environmentId: 'env_me', fetch: ticketFetch as unknown as typeof globalThis.fetch }, {})
    cleanup.push(async () => link.close())
    const before = await link.request('work.files.move').catch((e: unknown) => e)
    expect(answerLost(before)).toBe(false)
    await link.connect()
    const late = await link.request('work.files.move', {}, { timeoutMs: 50 }).catch((e: unknown) => e)
    expect((late as Error).message).toContain('timed out')
    expect(answerLost(late)).toBe(true)
  })

  it('a caller that must not wait is refused at once by a link quiet past heardWithinMs; the ping keeps a live one heard', async () => {
    const host = await fakeHost('env_a')
    cleanup.push(host.close)
    const env = { id: 'env_a', name: 'A', routes: [{ url: `ws://127.0.0.1:${host.port}/ws`, kind: 'loopback' as const }], addedAt: 1, caps: ['admin' as const], keyName: 'k' }
    const store = storeWith({ [`${ENVIRONMENTS_PREFIX}env_a`]: JSON.stringify({ ...env, key: 'tc_x.secret' }) })
    const link = new PeerLink(env, { store, environmentId: 'env_me', fetch: ticketFetch as unknown as typeof globalThis.fetch }, {})
    cleanup.push(async () => link.close())
    await link.connect()
    expect(link.heardAt).toBeGreaterThan(0)
    await expect(link.request('remote.ticket', {}, { heardWithinMs: 60_000 })).resolves.toMatchObject({ method: 'remote.ticket' })
    // Heard 30 s ago and nothing since (a socket sleep or Wi-Fi took): refused at once, nothing sent.
    link.heardAt = Date.now() - 30_000
    const quiet = await link.request('remote.ticket', {}, { heardWithinMs: 20_000 }).catch((e: unknown) => e)
    expect((quiet as Error).message).toMatch(/^unavailable: A has been quiet 30 s/)
    expect(answerLost(quiet)).toBe(false)
    // A call that names no limit still goes.
    await expect(link.request('echo')).resolves.toMatchObject({ method: 'echo' })
    // The ping's pong marks the link heard again.
    vi.useFakeTimers({ toFake: ['setInterval'] })
    link.close()
    const pinged = new PeerLink(env, { store, environmentId: 'env_me', fetch: ticketFetch as unknown as typeof globalThis.fetch }, {})
    cleanup.push(async () => pinged.close())
    await pinged.connect()
    pinged.heardAt = 1
    vi.advanceTimersByTime(PEER_PING_MS)
    vi.useRealTimers()
    await new Promise((r) => setTimeout(r, 50))
    expect(Date.now() - pinged.heardAt).toBeLessThan(1_000)
  })

  it('a link closed here with a call out (a route or key change replaces it) loses the answer too, never a refusal (R1-S7)', async () => {
    const host = await fakeHost('env_a', (method) => method !== 'work.files.rename')
    cleanup.push(host.close)
    const env = { id: 'env_a', name: 'A', routes: [{ url: `ws://127.0.0.1:${host.port}/ws`, kind: 'loopback' as const }], addedAt: 1, caps: ['admin' as const], keyName: 'k' }
    const store = storeWith({ [`${ENVIRONMENTS_PREFIX}env_a`]: JSON.stringify({ ...env, key: 'tc_x.secret' }) })
    const link = new PeerLink(env, { store, environmentId: 'env_me', fetch: ticketFetch as unknown as typeof globalThis.fetch }, {})
    await link.connect()
    const out = link.request('work.files.rename').catch((e: unknown) => e)
    await new Promise((r) => setTimeout(r, 20))
    link.close()
    const dropped = await out
    expect(answerLost(dropped)).toBe(true)
    expect((dropped as Error).name).toBe('PeerOfflineError')
    // A call asked after the close was never sent.
    expect(answerLost(await link.request('work.files.rename').catch((e: unknown) => e))).toBe(false)
  })

  it('shares one workspace list per hello and refreshes it after a catalog push', async () => {
    const methods: string[] = []
    const host = await fakeHost('env_a', (method) => { methods.push(method) })
    cleanup.push(host.close)
    const env = { id: 'env_a', name: 'A', routes: [{ url: `ws://127.0.0.1:${host.port}/ws`, kind: 'loopback' as const }], addedAt: 1, caps: ['admin' as const], keyName: 'k' }
    const store = storeWith({ [`${ENVIRONMENTS_PREFIX}env_a`]: JSON.stringify({ ...env, key: 'tc_x.secret' }) })
    const onOpen = vi.fn<NonNullable<PeerEvents['onOpen']>>()
    const onPush = vi.fn()
    const link = new PeerLink(env, { store, environmentId: 'env_me', fetch: ticketFetch as unknown as typeof fetch }, { onOpen, onPush })
    cleanup.push(async () => link.close())
    await link.connect()
    const workspaces = onOpen.mock.calls[0]![1]
    await Promise.all([workspaces(), workspaces(), workspaces()])
    await workspaces()
    expect(methods).toEqual(['workspace.list'])

    host.push({ push: 'workspaces', workspaces: [] })
    await vi.waitFor(() => expect(onPush).toHaveBeenCalledOnce())
    await Promise.all([workspaces(), workspaces()])
    expect(methods).toEqual(['workspace.list', 'workspace.list'])

    host.dropAll()
    await vi.waitFor(() => expect(link.connected).toBe(false))
    link.retry()
    await vi.waitFor(() => expect(onOpen).toHaveBeenCalledTimes(2))
    await expect(workspaces()).rejects.toThrow('closed the socket')
    await onOpen.mock.calls[1]![1]()
    expect(methods).toEqual(['workspace.list', 'workspace.list', 'workspace.list'])
  })

  it('encodes a small result only once and sends it in the usual peer.reply', async () => {
    const received = vi.fn()
    const host = await fakeHost('env_a', received)
    cleanup.push(host.close)
    const env = { id: 'env_a', name: 'A', routes: [{ url: `ws://127.0.0.1:${host.port}/ws`, kind: 'loopback' as const }], addedAt: 1, caps: ['admin' as const], keyName: 'k' }
    const store = storeWith({ [`${ENVIRONMENTS_PREFIX}env_a`]: JSON.stringify({ ...env, key: 'tc_x.secret' }) })
    const link = new PeerLink(env, { store, environmentId: 'env_me', fetch: ticketFetch as unknown as typeof fetch }, {})
    cleanup.push(async () => link.close())
    await link.connect()
    const value = { files: ['file "one"'] }
    const result = { toJSON: vi.fn(() => value) }
    const stringify = vi.spyOn(JSON, 'stringify')
    await replyOverLink(link.request.bind(link), 'c1', { ok: true, result, away: true })
    expect(stringify.mock.calls.filter(([input]) => input === result)).toHaveLength(1)
    expect(result.toJSON).toHaveBeenCalledOnce()
    expect(received).toHaveBeenCalledWith('peer.reply', { callId: 'c1', ok: true, result: value, away: true })
  })

  it('names the negotiated extensions on its connect line', async () => {
    const host = await fakeHost('env_c')
    cleanup.push(host.close)
    const env = { id: 'env_c', name: 'C', routes: [{ url: `ws://127.0.0.1:${host.port}/ws`, kind: 'loopback' as const }], addedAt: 1, caps: ['admin' as const], keyName: 'k' }
    const store = storeWith({ [`${ENVIRONMENTS_PREFIX}env_c`]: JSON.stringify({ ...env, key: 'tc_x.secret' }) })
    const lines: string[] = []
    const link = new PeerLink(env, { store, environmentId: 'env_me', fetch: ticketFetch as unknown as typeof fetch }, {}, (l) => void lines.push(l))
    cleanup.push(async () => link.close())
    await link.connect()
    // the fake host's ws server agrees to no extension by default
    expect(lines).toEqual(['C: connected over loopback, extensions none'])
    expect(connectedLine('box', 'tunnel', 'permessage-deflate; client_max_window_bits')).toBe('box: connected over tunnel, extensions permessage-deflate; client_max_window_bits')
  })

  it("tells its owner when the host refuses the saved key at /api/ticket (a computer removed while away)", async () => {
    const env = { id: 'env_f', name: 'F', routes: [{ url: 'ws://127.0.0.1:9/ws', kind: 'loopback' as const }], addedAt: 1, caps: ['device' as const], keyName: 'k' }
    const store = storeWith({ [`${ENVIRONMENTS_PREFIX}env_f`]: JSON.stringify({ ...env, key: 'tc_x.secret' }) })
    const refused = vi.fn()
    const forbidden = (async () => new Response('farewell', { status: 403 })) as unknown as typeof fetch
    const link = new PeerLink(env, { store, environmentId: 'env_me', fetch: forbidden }, { onRefused: refused })
    cleanup.push(async () => link.close())
    await link.connect()
    expect(refused).toHaveBeenCalledWith('env_f')
    // The tray says it signed out, and since when it has been down (mastersWatch.ts `awaySaid`).
    expect(link.refused).toBe(true)
    expect(link.downSince).toEqual(expect.any(Number))
    const busy = new PeerLink(env, { store, environmentId: 'env_me', fetch: (async () => new Response('busy', { status: 503 })) as unknown as typeof fetch }, { onRefused: refused })
    cleanup.push(async () => busy.close())
    await busy.connect()
    expect(refused).toHaveBeenCalledTimes(1)
    expect(busy.refused).toBe(false)
    expect(busy.downSince).toEqual(expect.any(Number))
  })

  it('refuses a host that answers under another environment id', async () => {
    const hostB = await fakeHost('env_other')
    cleanup.push(hostB.close)
    const env = { id: 'env_b', name: 'B', routes: [{ url: `ws://127.0.0.1:${hostB.port}/ws`, kind: 'loopback' as const }], addedAt: 1, caps: ['admin' as const], keyName: 'k' }
    const store = storeWith({ [`${ENVIRONMENTS_PREFIX}env_b`]: JSON.stringify({ ...env, key: 'tc_x.secret' }) })
    const link = new PeerLink(env, { store, environmentId: 'env_me', fetch: ticketFetch as unknown as typeof fetch }, {})
    cleanup.push(async () => link.close())
    await link.connect()
    expect(link.connected).toBe(false)
    expect(link.lastError).toMatch(/answered as env_other/)
  })
})

describe('Peers', () => {
  it('keeps one link per saved admin host and drops the rest on refresh', async () => {
    const hostA = await fakeHost('env_a')
    cleanup.push(hostA.close)
    const row = (id: string, caps: string[]) => JSON.stringify({ name: id, routes: [{ url: `ws://127.0.0.1:${hostA.port}/ws`, kind: 'loopback' }], addedAt: 1, caps, keyName: 'k', key: 'tc_x.s' })
    const rows: Record<string, string> = { [`${ENVIRONMENTS_PREFIX}env_a`]: row('env_a', ['read', 'admin']), [`${ENVIRONMENTS_PREFIX}env_r`]: row('env_r', ['read']) }
    const store = storeWith(rows)
    const peers = new Peers({ store, environmentId: 'env_me', fetch: ticketFetch as unknown as typeof fetch }, {}, () => {})
    cleanup.push(async () => peers.close())
    peers.refresh()
    expect(peers.all().map((l) => l.id)).toEqual(['env_a'])
    await vi.waitFor(() => expect(peers.get('env_a')?.connected).toBe(true))
    peers.refresh()
    expect(peers.all()).toHaveLength(1)
    delete rows[`${ENVIRONMENTS_PREFIX}env_a`]
    peers.refresh()
    expect(peers.all()).toEqual([])
    expect(peers.states()).toEqual({})
  })

  it('a re-pair that kept the routes but changed the key rebuilds the link', async () => {
    const hostA = await fakeHost('env_a')
    cleanup.push(hostA.close)
    const row = (key: string) => JSON.stringify({ name: 'A', routes: [{ url: `ws://127.0.0.1:${hostA.port}/ws`, kind: 'loopback' }], addedAt: 1, caps: ['read', 'admin'], keyName: 'k', key })
    const rows: Record<string, string> = { [`${ENVIRONMENTS_PREFIX}env_a`]: row('tc_old.secret') }
    const store = storeWith(rows)
    const lines: string[] = []
    const peers = new Peers({ store, environmentId: 'env_me', fetch: ticketFetch as unknown as typeof fetch }, {}, (l) => lines.push(l))
    cleanup.push(async () => peers.close())
    peers.refresh()
    const first = peers.get('env_a')!
    await vi.waitFor(() => expect(first.connected).toBe(true))
    expect(first.credential).toMatch(/^[0-9a-f]{16}$/)
    expect(first.credential).not.toContain('secret')
    // The key was revoked on the host: the link stops retrying for good.
    hostA.closeAll(4001, 'revoked')
    await vi.waitFor(() => expect(first.connected).toBe(false))
    expect(first.lastError).toBe('key revoked')
    peers.refresh()
    expect(peers.get('env_a')).toBe(first)
    // Paired again: same routes, new key. The stopped link gives way to a fresh one.
    rows[`${ENVIRONMENTS_PREFIX}env_a`] = row('tc_new.secret2')
    peers.refresh()
    const second = peers.get('env_a')!
    expect(second).not.toBe(first)
    expect(second.credential).not.toBe(first.credential)
    await vi.waitFor(() => expect(second.connected).toBe(true))
    expect(hostA.tickets).toEqual(['t-1', 't-2'])
    expect(lines).toContain('A: key changed, reconnecting')
    peers.refresh()
    expect(peers.get('env_a')).toBe(second)
  })
})

it('shares a pending ticket mint and skips minting while the host link is open', async () => {
  const host = await fakeHost('env_a')
  cleanup.push(host.close)
  const env = { id: 'env_a', name: 'A', routes: [{ url: `ws://127.0.0.1:${host.port}/ws`, kind: 'loopback' as const }], addedAt: 1, caps: ['admin' as const], keyName: 'k' }
  const store = storeWith({ [`${ENVIRONMENTS_PREFIX}env_a`]: JSON.stringify({ ...env, key: 'tc_x.secret' }) })
  const link = new PeerLink(env, { store, environmentId: 'env_me', fetch: ticketFetch as unknown as typeof fetch }, {})
  cleanup.push(async () => link.close())
  await Promise.all([link.connect(), link.connect(), link.connect()])
  expect(link.connected).toBe(true)
  await link.connect()
  link.retry()
  expect(ticketFetch).toHaveBeenCalledTimes(1)
  expect(host.tickets).toEqual(['t-1'])
})

it('closing during ticket mint leaves the host link closed', async () => {
  const host = await fakeHost('env_a')
  cleanup.push(host.close)
  const env = { id: 'env_a', name: 'A', routes: [{ url: `ws://127.0.0.1:${host.port}/ws`, kind: 'loopback' as const }], addedAt: 1, caps: ['admin' as const], keyName: 'k' }
  const store = storeWith({ [`${ENVIRONMENTS_PREFIX}env_a`]: JSON.stringify({ ...env, key: 'tc_x.secret' }) })
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  const fetch = vi.fn(async () => { await held; return new Response(JSON.stringify({ ticket: 'late', expiresIn: 30_000 })) })
  const link = new PeerLink(env, { store, environmentId: 'env_me', fetch: fetch as unknown as typeof globalThis.fetch }, {})
  const connecting = link.connect()
  link.close()
  release()
  await connecting
  expect(link.connected).toBe(false)
  expect(host.tickets).toEqual([])
})

it('terminates a silent half-open peer socket after PEER_MISSED_PONGS missed pings, while incoming ping resets the count', async () => {
  const host = await fakeHost('env_a')
  cleanup.push(host.close)
  const env = { id: 'env_a', name: 'A', routes: [{ url: `ws://127.0.0.1:${host.port}/ws`, kind: 'loopback' as const }], addedAt: 1, caps: ['admin' as const], keyName: 'k' }
  const store = storeWith({ [`${ENVIRONMENTS_PREFIX}env_a`]: JSON.stringify({ ...env, key: 'tc_x.secret' }) })
  const closed: number[] = []
  const link = new PeerLink(env, { store, environmentId: 'env_me', fetch: ticketFetch as unknown as typeof fetch }, { onClose: (_id, code) => closed.push(code) })
  cleanup.push(async () => link.close())
  vi.useFakeTimers({ toFake: ['setInterval'] })
  try {
    await link.connect()
    expect(link.connected).toBe(true)
    const ws = (link as unknown as { ws: { ping: () => void; emit: (ev: string) => void } }).ws
    // Silence outgoing pings so no pong comes back (simulating a half-open dead TCP socket).
    ws.ping = () => {}
    // Two missed pings do not drop yet; an incoming ping resets the counter and refreshes heardAt.
    vi.advanceTimersByTime(PEER_PING_MS * (PEER_MISSED_PONGS - 1))
    expect(link.connected).toBe(true)
    link.heardAt = 1
    ws.emit('ping')
    expect(Date.now() - link.heardAt).toBeLessThan(1_000)
    // Now miss PEER_MISSED_PONGS in a row (3 pings + 1 check tick = 4 intervals): the dead socket is terminated so recovery can dial fresh.
    vi.advanceTimersByTime(PEER_PING_MS * (PEER_MISSED_PONGS + 1))
  } finally {
    vi.useRealTimers()
  }
  await vi.waitFor(() => expect(link.connected).toBe(false))
  expect(closed.length).toBeGreaterThanOrEqual(1)
})

it('at a wake a link that answers its ping is left alone, and one whose socket is gone is dialled again', async () => {
  const host = await fakeHost('env_a')
  cleanup.push(host.close)
  const env = { id: 'env_a', name: 'A', routes: [{ url: `ws://127.0.0.1:${host.port}/ws`, kind: 'loopback' as const }], addedAt: 1, caps: ['admin' as const], keyName: 'k' }
  const store = storeWith({ [`${ENVIRONMENTS_PREFIX}env_a`]: JSON.stringify({ ...env, key: 'tc_x.secret' }) })
  const closed: number[] = []
  const link = new PeerLink(env, { store, environmentId: 'env_me', fetch: ticketFetch as unknown as typeof fetch }, { onClose: (_id, code) => closed.push(code) })
  cleanup.push(async () => link.close())
  await link.connect()
  expect(await link.wake()).toMatchObject({ as: 'alive' })
  expect(host.tickets).toHaveLength(1)
  expect(closed).toEqual([])

  const ws = (link as unknown as { ws: { ping: () => void } }).ws
  ws.ping = () => {}
  const woke = await link.wake()
  expect(woke.as).toBe('redialled')
  expect(woke.ms).toBeLessThan(5_000)
  expect(closed).toHaveLength(1)
  expect(link.connected).toBe(true)
  await expect(link.request('hi')).resolves.toMatchObject({ method: 'hi' })
}, 15_000)

it('at a wake a link waiting out a long backoff dials now', async () => {
  const host = await fakeHost('env_a')
  cleanup.push(host.close)
  const env = { id: 'env_a', name: 'A', routes: [{ url: `ws://127.0.0.1:${host.port}/ws`, kind: 'loopback' as const }], addedAt: 1, caps: ['admin' as const], keyName: 'k' }
  const store = storeWith({ [`${ENVIRONMENTS_PREFIX}env_a`]: JSON.stringify({ ...env, key: 'tc_x.secret' }) })
  let up = false
  const fetch = async (url: string) => {
    if (!up) throw new Error('no network')
    return ticketFetch(url)
  }
  const link = new PeerLink(env, { store, environmentId: 'env_me', fetch: fetch as unknown as typeof globalThis.fetch }, {})
  cleanup.push(async () => link.close())
  await link.connect()
  expect(link.connected).toBe(false)
  up = true
  const woke = await link.wake()
  expect(woke.as).toBe('reset')
  expect(woke.ms).toBeLessThan(1_500)
})
