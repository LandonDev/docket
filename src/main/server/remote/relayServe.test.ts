import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrowserEndpoints } from '@shared/browserEndpoints'
import type { Principal } from '@shared/capabilities'
import type { MacBridgePush } from '@shared/contract-macbridge'
import { CONTRACT_VERSION } from '@shared/capabilities'
import { givenHost } from '../devices/hostRules'
import { RelayNoticeSchema, type RelayCallParams } from '@shared/contract-relay'
import { resetHostLabelForTests, setChosenHostName } from '../../hostLabel'
import type { HostFacts } from '@shared/hostFacts'
import { MacPresenceWatcher } from '../../presence'
import type { FacadeContext } from './facade'
import { RelaySocket, RelayServer, relayOffers, type RelayServerDeps } from './relayServe'

type Call = Extract<MacBridgePush, { push: 'peer.call' }>
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

afterEach(() => vi.useRealTimers())

describe('RelaySocket', () => {
  function make(opts: { flush?: (frames: string[]) => Promise<void>; frameBytes?: number; maxBytes?: number; retryMs?: number } = {}) {
    const flushed: string[][] = []
    const overflow = vi.fn()
    const socket = new RelaySocket(
      's1',
      opts.flush ??
        (async (frames) => {
          flushed.push(frames)
        }),
      overflow,
      { frameBytes: opts.frameBytes, maxBytes: opts.maxBytes, retryMs: opts.retryMs ?? 0 }
    )
    return { socket, flushed, overflow }
  }

  it('looks open to attach(), swallows the hello and flushes the rest in order, one request in flight', async () => {
    const { socket, flushed } = make()
    expect(socket.readyState).toBe(socket.OPEN)
    socket.send(JSON.stringify({ push: 'hello', environmentId: 'env_mac', contract: 1, caps: [] }))
    expect(socket.bufferedAmount).toBe(0)
    const a = JSON.stringify({ id: '1', ok: true, result: null })
    const b = JSON.stringify({ push: 'sessions', sessions: [] })
    socket.send(a)
    socket.send(b)
    // the first frame went alone (nothing was queued when it arrived); b waits for its answer
    expect(flushed).toEqual([[a]])
    expect(socket.bufferedAmount).toBe(Buffer.byteLength(a) + Buffer.byteLength(b))
    await tick()
    expect(flushed).toEqual([[a], [b]])
    await tick()
    expect(socket.bufferedAmount).toBe(0)
  })

  it('keeps a first frame that is not a hello', async () => {
    const { socket, flushed } = make()
    socket.send('{"id":"1","ok":true,"result":1}')
    await tick()
    expect(flushed).toEqual([['{"id":"1","ok":true,"result":1}']])
  })

  it('batches queued frames under the byte limit; a single larger frame goes alone', async () => {
    let release: () => void = () => {}
    const flushed: string[][] = []
    const socket = new RelaySocket(
      's1',
      (frames) => {
        flushed.push(frames)
        return new Promise<void>((r) => (release = r))
      },
      () => {},
      { frameBytes: 25, retryMs: 0 }
    )
    socket.send('{"push":"hello"}')
    socket.send('a'.repeat(10)) // goes out alone, in flight
    socket.send('b'.repeat(10))
    socket.send('c'.repeat(10))
    socket.send('d'.repeat(10)) // b, c and d would be 30 bytes, past the 25 limit: d waits
    socket.send('e'.repeat(50)) // bigger than the limit: alone
    socket.send('f')
    expect(flushed.length).toBe(1)
    release()
    await tick()
    expect(flushed[1]).toEqual(['b'.repeat(10), 'c'.repeat(10)])
    release()
    await tick()
    expect(flushed[2]).toEqual(['d'.repeat(10)])
    release()
    await tick()
    expect(flushed[3]).toEqual(['e'.repeat(50)])
    release()
    await tick()
    expect(flushed[4]).toEqual(['f'])
  })

  it('closes itself past the buffer cap and tells the overflow hook', () => {
    const { socket, overflow } = make({ flush: () => new Promise(() => {}), maxBytes: 20 })
    const closed = vi.fn()
    socket.on('close', closed)
    socket.send('{"push":"hello"}')
    socket.send('x'.repeat(15))
    expect(overflow).not.toHaveBeenCalled()
    socket.send('y'.repeat(10))
    expect(overflow).toHaveBeenCalledTimes(1)
    expect(socket.readyState).toBe(3)
    expect(closed).toHaveBeenCalledTimes(1)
    expect(socket.bufferedAmount).toBe(0)
  })

  it('receive emits message with the frame text; close emits close once and drops later sends', () => {
    const { socket, flushed } = make()
    const got: string[] = []
    socket.on('message', (data: Buffer | string) => got.push(String(data)))
    socket.receive({ id: '7', method: 'session.list', params: {} })
    expect(got).toEqual(['{"id":"7","method":"session.list","params":{}}'])
    const closed = vi.fn()
    socket.on('close', closed)
    socket.close('client closed')
    socket.close('again')
    expect(closed).toHaveBeenCalledTimes(1)
    expect(closed.mock.calls[0][1].toString()).toBe('client closed')
    socket.send('{"id":"8","ok":true,"result":null}')
    socket.receive({ id: '9' })
    expect(flushed).toEqual([])
    expect(got.length).toBe(1)
  })

  it('an unknown-socket refusal closes the lane as carrier closed; another failure retries once, then closes', async () => {
    const unknown = make({ flush: async () => Promise.reject(new Error('unknown socket s1')) })
    const closedA = vi.fn()
    unknown.socket.on('close', closedA)
    unknown.socket.send('{"push":"hello"}')
    unknown.socket.send('{"id":"1","ok":true,"result":1}')
    await tick()
    expect(closedA).toHaveBeenCalledTimes(1)
    expect(closedA.mock.calls[0][1].toString()).toBe('carrier closed')

    let attempts = 0
    const flaky = make({
      flush: async (frames) => {
        attempts++
        if (attempts === 1) throw new Error('the Mac did not answer relay.frames within 30 s')
        expect(frames).toEqual(['{"id":"1","ok":true,"result":1}'])
      }
    })
    flaky.socket.send('{"push":"hello"}')
    flaky.socket.send('{"id":"1","ok":true,"result":1}')
    await tick()
    await tick()
    await tick()
    expect(attempts).toBe(2)
    expect(flaky.socket.readyState).toBe(1)

    const dead = make({ flush: async () => Promise.reject(new Error('timeout')) })
    const closedC = vi.fn()
    dead.socket.on('close', closedC)
    dead.socket.send('{"push":"hello"}')
    dead.socket.send('{"id":"1","ok":true,"result":1}')
    await tick()
    await tick()
    await tick()
    expect(closedC).toHaveBeenCalledTimes(1)
    expect(closedC.mock.calls[0][1].toString()).toBe('carrier failed')
  })
})

describe('RelayServer', () => {
  function make(opts: {
    deliversNotices?: boolean
    heartbeatMs?: number
    links?: string[]
    browserEndpoints?: () => BrowserEndpoints
    onBrowserEndpoints?: (id: string, endpoints: BrowserEndpoints) => void
    exchangeBrowserEndpoints?: RelayServerDeps['exchangeBrowserEndpoints']
    features?: readonly string[]
    facts?: RelayServerDeps['facts']
    rawFrames?: boolean
  } = {}) {
    const presence = new MacPresenceWatcher({ initial: { screen: 'unlocked' }, now: () => 500 })
    const requests: { to: string; method: string; params: unknown }[] = []
    const answers = new Map<string, (params: unknown) => unknown>()
    const attached: { socket: RelaySocket; principal: Principal & { kind: 'remote' } }[] = []
    const up = new Set(opts.links ?? ['env_box'])
    const registry = {
      listProjects: () => [],
      listWorkspaces: () => [{ id: 'w1', name: 'repo', path: '/tmp/repo', githubRepo: null }]
    }
    const server = new RelayServer({
      environmentId: 'env_mac',
      attach: (socket, principal) => {
        attached.push({ socket, principal })
        // what attach() does first: its own hello
        socket.send(JSON.stringify({ push: 'hello', environmentId: 'env_mac', contract: CONTRACT_VERSION, caps: principal.caps }))
        socket.on('message', (data: Buffer | string) => {
          const req = JSON.parse(String(data)) as { id: string; method: string }
          socket.send(JSON.stringify({ id: req.id, ok: true, result: `answered ${req.method} as ${principal.name}` }))
        })
      },
      link: (envId) =>
        up.has(envId)
          ? async (method, params) => {
              requests.push({ to: envId, method, params })
              const answer = answers.get(method)
              if (answer) return answer(params)
              return { ok: true }
            }
          : null,
      environments: () => [{ id: 'env_box', name: 'The box' }, { id: 'env_other', name: 'Other' }],
      presence,
      facade: () => ({ registry: registry as unknown as FacadeContext['registry'], origin: null, environmentId: 'env_mac', hostName: 'Studio' }),
      deliversNotices: () => opts.deliversNotices ?? false,
      build: { release: 300, version: '1.0.300', sha: 'abc', platform: 'darwin' },
      hostname: 'Studio',
      heartbeatMs: opts.heartbeatMs,
      browserEndpoints: opts.browserEndpoints,
      onBrowserEndpoints: opts.onBrowserEndpoints,
      exchangeBrowserEndpoints: opts.exchangeBrowserEndpoints,
      features: opts.features,
      facts: opts.facts,
      rawFrames: () => opts.rawFrames ?? false,
      retryMs: 0,
      log: () => {}
    })
    const principal = { keyId: 'k1', name: 'Phone', audience: 'client' as const, caps: ['read', 'operate'] as ('read' | 'operate')[] }
    const call = (method: Call['method'], args: unknown, from = 'env_box'): Promise<unknown> =>
      server.handle(method as never, { from, args } as RelayCallParams, { from })
    return { server, presence, requests, answers, attached, up, call, principal }
  }

  it('registration names the host, its build and its presence; the offer is relay', () => {
    const { server } = make()
    expect(server.registration()).toEqual({
      name: 'Studio',
      presence: { screen: 'unlocked', power: 'awake', at: 500, name: 'Studio' },
      build: { release: 300, version: '1.0.300', sha: 'abc', platform: 'darwin' }
    })
    expect(relayOffers()).toEqual(['relay'])
  })

  it('relay.open attaches a lane under the box key with a via name and answers the contract; a second open of the id is refused', async () => {
    const { server, call, attached, principal, requests } = make()
    expect(await call('relay.open', { socketId: 's1', principal })).toEqual({ ok: true, contract: CONTRACT_VERSION })
    expect(attached).toHaveLength(1)
    expect(attached[0].principal).toEqual({ kind: 'remote', keyId: 'k1', name: 'Phone via The box', audience: 'client', caps: ['read', 'operate'], via: 'env_box' })
    // attach()'s hello was swallowed: nothing went back yet
    await tick()
    expect(requests.filter((r) => r.method === 'relay.frames')).toEqual([])
    await expect(call('relay.open', { socketId: 's1', principal })).rejects.toThrow('socket s1 is already open')
    expect(server.laneCount()).toBe(1)
  })

  it("a lane from one of his own computers: its computer and mark always, `own` only where this host is one of his own too", async () => {
    try {
      const giver = make()
      await giver.call('relay.open', { socketId: 's1', principal: { ...giver.principal, caps: ['approve', 'device', 'operate', 'read'], own: 'env_mini' } })
      expect(giver.attached[0].principal).toMatchObject({ caps: ['approve', 'device', 'operate', 'read'], provedEnv: 'env_mini', ownLane: true })
      givenHost.current = () => true
      givenHost.own = () => true
      const own = make()
      await own.call('relay.open', { socketId: 's1', principal: { ...own.principal, caps: ['approve', 'device', 'operate', 'read'], own: 'env_mini' } })
      expect(own.attached[0].principal).toMatchObject({ caps: ['approve', 'device', 'operate', 'read', 'own'], provedEnv: 'env_mini', ownLane: true })
      // A plain lane carries neither.
      const plain = make()
      await plain.call('relay.open', { socketId: 's1', principal: plain.principal })
      expect(plain.attached[0].principal).not.toHaveProperty('ownLane')
    } finally {
      givenHost.current = () => false
      givenHost.own = () => false
    }
  })

  it('relay.frame hands the frame to attach() and the answer comes back as relay.frames; a missing socket is refused', async () => {
    const { call, principal, requests } = make()
    await call('relay.open', { socketId: 's1', principal })
    expect(await call('relay.frame', { socketId: 's1', frame: { id: '1', method: 'session.list', params: {} } })).toEqual({ ok: true })
    await tick()
    const frames = requests.filter((r) => r.method === 'relay.frames')
    expect(frames).toEqual([
      { to: 'env_box', method: 'relay.frames', params: { from: 'env_mac', socketId: 's1', batchSeq: 1, frames: [{ id: '1', ok: true, result: 'answered session.list as Phone via The box' }] } }
    ])
    await expect(call('relay.frame', { socketId: 'nope', frame: {} })).rejects.toThrow('unknown socket nope')
  })

  it('to a carrier that takes raw frames, each frame goes as the text attach() wrote, never parsed here', async () => {
    const { call, principal, requests } = make({ rawFrames: true })
    await call('relay.open', { socketId: 's1', principal })
    await call('relay.frame', { socketId: 's1', frame: { id: '1', method: 'session.list', params: {} } })
    await tick()
    expect(requests.filter((r) => r.method === 'relay.frames').map((r) => (r.params as { frames: unknown[] }).frames)).toEqual([
      [JSON.stringify({ id: '1', ok: true, result: 'answered session.list as Phone via The box' })]
    ])
  })

  it('relay.close closes the lane once (attach() hears close) and forgets it', async () => {
    const { server, call, principal, attached } = make()
    await call('relay.open', { socketId: 's1', principal })
    const closed = vi.fn()
    attached[0].socket.on('close', closed)
    expect(await call('relay.close', { socketId: 's1', reason: 'client closed' })).toEqual({ ok: true })
    expect(closed).toHaveBeenCalledTimes(1)
    expect(server.laneCount()).toBe(0)
    expect(await call('relay.close', { socketId: 's1', reason: 'again' })).toEqual({ ok: true })
    // the lane's id is free again
    expect(await call('relay.open', { socketId: 's1', principal })).toEqual({ ok: true, contract: CONTRACT_VERSION })
  })

  it('an overflow on a lane tells the box relay.closed backpressure', async () => {
    const { call, principal, attached, requests } = make()
    await call('relay.open', { socketId: 's1', principal })
    const socket = attached[0].socket as unknown as { opts: { maxBytes?: number } }
    socket.opts.maxBytes = 10
    attached[0].socket.send('x'.repeat(20))
    await tick()
    expect(requests.filter((r) => r.method === 'relay.closed')).toEqual([
      { to: 'env_box', method: 'relay.closed', params: { from: 'env_mac', socketId: 's1', reason: 'backpressure' } }
    ])
  })

  it('refuses a call from an unknown host or one that names another carrier', async () => {
    const { call, principal } = make()
    await expect(call('relay.open', { socketId: 's1', principal }, 'env_stranger')).rejects.toThrow('does not know that host')
    const { server } = make()
    await expect(server.handle('relay.open', { from: 'env_other', args: { socketId: 's1', principal } }, { from: 'env_box' })).rejects.toThrow('another host as its carrier')
  })

  it('linkDown closes the host of that link lanes only', async () => {
    const { server, call, principal, attached, up } = make({ links: ['env_box', 'env_other'] })
    await call('relay.open', { socketId: 's1', principal })
    await call('relay.open', { socketId: 's1', principal }, 'env_other')
    const closed = attached.map(() => vi.fn())
    attached.forEach((a, i) => a.socket.on('close', closed[i]))
    up.delete('env_box')
    server.linkDown('env_box')
    expect(closed[0]).toHaveBeenCalledTimes(1)
    expect(closed[0].mock.calls[0][1].toString()).toBe('link down')
    expect(closed[1]).not.toHaveBeenCalled()
    expect(server.laneCount()).toBe(1)
  })

  // The carrier composes a relayed lane's hello, so it must know what this host takes before any lane opens: the
  // features ride the presence, in peer.register and in every peer.presence (J round 5).
  it('publishes what this host takes with its presence: in the registration and in each peer.presence', async () => {
    vi.useFakeTimers()
    const { server, presence, requests } = make({ heartbeatMs: 1_000, features: ['forward', 'queue.order'] })
    expect(server.registration().presence).toEqual({ screen: 'unlocked', power: 'awake', at: 500, name: 'Studio', features: ['forward', 'queue.order'] })
    server.linkUp('env_box')
    presence.set({ screen: 'locked' })
    await vi.advanceTimersByTimeAsync(0)
    expect(requests.filter((r) => r.method === 'peer.presence').map((r) => r.params)).toEqual([
      { from: 'env_mac', presence: { screen: 'locked', power: 'awake', at: 500, name: 'Studio', features: ['forward', 'queue.order'] } }
    ])
    server.close()
  })

  it('a rename of this computer goes out with the presence at once, not at the next heartbeat', async () => {
    resetHostLabelForTests()
    const { server, requests } = make({ heartbeatMs: 60_000 })
    server.linkUp('env_box')
    setChosenHostName('Mac Studio')
    await tick()
    expect(requests.filter((r) => r.method === 'peer.presence').map((r) => r.to)).toEqual(['env_box'])
    server.close()
    setChosenHostName(null)
    await tick()
    expect(requests.filter((r) => r.method === 'peer.presence')).toHaveLength(1)
  })

  // Host facts (hostFacts.ts): peer.register carries every part, peer.presence only the parts that moved since.
  it('sends its facts whole in the registration and then only the parts that moved', async () => {
    vi.useFakeTimers()
    let facts: HostFacts = { threads: { at: 1, running: 1, waiting: 0, cap: 8, free: 7 }, docket: { at: 1, version: '1.0.300', sha: 'abc' } }
    const listeners = new Set<() => void>()
    const source = {
      snapshot: (envId?: string) => (envId === 'env_box' && facts.threads ? { ...facts, threads: { ...facts.threads, free: 2 } } : facts),
      onChange: (fn: () => void) => (listeners.add(fn), () => listeners.delete(fn))
    }
    const { server, requests } = make({ heartbeatMs: 1_000, facts: source })
    expect(server.registration('env_box').facts?.threads?.free).toBe(2)
    server.linkUp('env_box')
    const sent = (): unknown[] => requests.filter((r) => r.method === 'peer.presence').map((r) => (r.params as { facts?: unknown }).facts)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sent()).toEqual([undefined])
    facts = { ...facts, threads: { at: 2, running: 3, waiting: 1, cap: 8, free: 5 } }
    for (const fn of listeners) fn()
    await vi.advanceTimersByTimeAsync(0)
    expect(sent()).toEqual([undefined, { threads: { at: 2, running: 3, waiting: 1, cap: 8, free: 2 } }])
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sent()).toHaveLength(3)
    expect(sent()[2]).toBeUndefined()
    server.close()
  })

  it("sends one link its free slots again when that computer's limits moved, and only then", async () => {
    vi.useFakeTimers()
    let room = 2
    const facts: HostFacts = { threads: { at: 1, running: 1, waiting: 0, cap: 8, free: 7 } }
    const source = {
      snapshot: (envId?: string) => (envId && facts.threads ? { ...facts, threads: { ...facts.threads, free: Math.min(room, 7) } } : facts),
      onChange: () => () => {}
    }
    const { server, requests } = make({ heartbeatMs: 60_000, links: ['env_box', 'env_other'], facts: source })
    server.registration('env_box')
    server.registration('env_other')
    server.linkUp('env_box')
    server.linkUp('env_other')
    const sent = (): unknown[] => requests.filter((r) => r.method === 'peer.presence').map((r) => [r.params && (r.params as { facts?: unknown }).facts])
    const before = sent().length
    server.limitsMoved('env_box')
    await vi.advanceTimersByTimeAsync(0)
    expect(sent()).toHaveLength(before)
    room = 4
    server.limitsMoved('env_box')
    await vi.advanceTimersByTimeAsync(0)
    expect(sent().slice(before)).toEqual([[{ threads: { at: 1, running: 1, waiting: 0, cap: 8, free: 4 } }]])
    server.close()
  })

  it('sends every part with the next presence when the register failed', async () => {
    vi.useFakeTimers()
    const facts: HostFacts = { docket: { at: 1, version: '1.0.300', sha: 'abc' } }
    const { server, requests } = make({ heartbeatMs: 1_000, facts: { snapshot: () => facts, onChange: () => () => {} } })
    server.registration('env_box')
    server.registerFailed('env_box')
    server.linkUp('env_box')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(requests.filter((r) => r.method === 'peer.presence').map((r) => (r.params as { facts?: unknown }).facts)).toEqual([facts])
    server.close()
  })

  it('sends a link that came back every part again', async () => {
    vi.useFakeTimers()
    const facts: HostFacts = { docket: { at: 1, version: '1.0.300', sha: 'abc' } }
    const { server, requests } = make({ heartbeatMs: 1_000, facts: { snapshot: () => facts, onChange: () => () => {} } })
    server.registration('env_box')
    server.linkUp('env_box')
    server.linkDown('env_box')
    server.linkUp('env_box')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(requests.filter((r) => r.method === 'peer.presence').map((r) => (r.params as { facts?: unknown }).facts)).toEqual([facts])
    server.close()
  })

  it('publishes presence on change and every heartbeat to each link that is up', async () => {
    vi.useFakeTimers()
    const { server, presence, requests } = make({ heartbeatMs: 1_000, links: ['env_box', 'env_other'] })
    server.linkUp('env_box')
    const presenceFrames = (): { to: string; params: unknown }[] => requests.filter((r) => r.method === 'peer.presence').map(({ to, params }) => ({ to, params }))
    expect(presenceFrames()).toEqual([])
    presence.set({ screen: 'locked' })
    await vi.advanceTimersByTimeAsync(0)
    expect(presenceFrames()).toEqual([{ to: 'env_box', params: { from: 'env_mac', presence: { screen: 'locked', power: 'awake', at: 500, name: 'Studio' } } }])
    await vi.advanceTimersByTimeAsync(1_000)
    expect(presenceFrames()).toHaveLength(2)
    server.linkUp('env_other')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(presenceFrames().map((f) => f.to).sort()).toEqual(['env_box', 'env_box', 'env_box', 'env_other'])
    server.linkDown('env_other')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(presenceFrames().filter((f) => f.to === 'env_other')).toHaveLength(1)
    server.close()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(presenceFrames()).toHaveLength(5)
  })

  it('exchanges current browser endpoints on the peer heartbeat', async () => {
    vi.useFakeTimers()
    let localPort = 7677
    const peer = { listenerPorts: [8765], lanAddresses: ['box.local'], remoteRoutes: [] }
    const received = vi.fn()
    const { server, requests, answers } = make({
      heartbeatMs: 1_000,
      browserEndpoints: () => ({ listenerPorts: [localPort], lanAddresses: ['studio.local'], remoteRoutes: [] }),
      onBrowserEndpoints: received
    })
    answers.set('peer.presence', () => ({ ok: true, browserEndpoints: peer }))
    expect(server.registration().browserEndpoints?.listenerPorts).toEqual([7677])
    server.linkUp('env_box')
    localPort = 7678

    await vi.advanceTimersByTimeAsync(1_000)
    expect(requests).toContainEqual({
      to: 'env_box',
      method: 'peer.presence',
      params: {
        from: 'env_mac',
        presence: { screen: 'unlocked', power: 'awake', at: 500, name: 'Studio' },
        browserEndpoints: { listenerPorts: [7678], lanAddresses: ['studio.local'], remoteRoutes: [] }
      }
    })
    expect(received).toHaveBeenCalledWith('env_box', peer)

    server.close()
  })

  it('acknowledges a linked host move on the reverse link and returns the current local list', async () => {
    const host = { listenerPorts: [8765], lanAddresses: ['box.local'], remoteRoutes: [] }
    const local = { listenerPorts: [7677], lanAddresses: ['studio.local'], remoteRoutes: [] }
    const exchangeBrowserEndpoints = vi.fn(() => ({ ack: true as const, browserEndpoints: local }))
    const { server, call } = make({ exchangeBrowserEndpoints })
    expect(await call('relay.browserEndpoints', { browserEndpoints: host })).toEqual({ ack: true, browserEndpoints: local })
    expect(exchangeBrowserEndpoints).toHaveBeenCalledWith('env_box', host)
    await expect(call('relay.browserEndpoints', { browserEndpoints: host }, 'unknown')).rejects.toThrow('does not know that host')
    server.close()
  })

  it('relay.facade runs the tool as the box key and maps FacadeError and ZodError', async () => {
    const { call, principal } = make()
    expect(await call('relay.facade', { principal, name: 'list_projects', arguments: {} })).toEqual({
      ok: true,
      result: {
        hosts: [expect.objectContaining({ environmentId: 'env_mac', name: 'Studio', self: true, state: 'available' })],
        repos: [{ id: 'w1', name: 'repo', path: '/tmp/repo', github: null, host: 'env_mac', projects: [] }]
      }
    })
    expect(await call('relay.facade', { principal, name: 'no_such_tool', arguments: {} })).toEqual({ ok: false, code: 'not_found', message: 'unknown tool "no_such_tool"' })
    expect(await call('relay.facade', { principal: { ...principal, caps: ['read'] }, name: 'stop_session', arguments: { session: 'x' } })).toMatchObject({ ok: false, code: 'forbidden' })
    const invalid = (await call('relay.facade', { principal, name: 'list_sessions', arguments: { limit: 'many' } })) as { ok: false; code: string; message: string }
    expect(invalid.ok).toBe(false)
    expect(invalid.code).toBe('invalid')
    expect(invalid.message).toMatch(/^invalid arguments: limit: /)
  })

  it('a notice goes to every link as relay.notice only when the host delivers nothing itself', async () => {
    const own = make({ deliversNotices: true, links: ['env_box'] })
    own.server.linkUp('env_box')
    const notice = { event: 'needs_you' as const, kind: 'approval' as const, threadId: 't1', title: 'T', subtitle: 'proj', body: 'B', url: 'http://x', ts: 5, seq: 9, requestId: 'r1', hostName: 'Studio' }
    own.server.onNotice(notice)
    await tick()
    expect(own.requests.filter((r) => r.method === 'relay.notice')).toEqual([])

    const relayed = make({ links: ['env_box', 'env_other'] })
    relayed.server.linkUp('env_box')
    relayed.server.linkUp('env_other')
    relayed.server.onNotice(notice)
    await tick()
    const sent = relayed.requests.filter((r) => r.method === 'relay.notice')
    expect(sent.map((r) => r.to).sort()).toEqual(['env_box', 'env_other'])
    // url stays home: the box's /ui cannot open a Mac thread
    expect(sent[0].params).toEqual({
      from: 'env_mac',
      notice: { event: 'needs_you', kind: 'approval', threadId: 't1', title: 'T', subtitle: 'proj', body: 'B', ts: 5, seq: 9, requestId: 'r1', hostName: 'Studio' }
    })
    // A thread its person is looking at on this Mac still goes, marked, for the box's webhooks.
    relayed.server.onNotice({ ...notice, onScreen: true })
    await tick()
    const marked = relayed.requests.filter((r) => r.method === 'relay.notice').slice(2)
    expect(marked.map((r) => (r.params as { notice: { onScreen?: true } }).notice.onScreen)).toEqual([true, true])
    // A computer step held for this Mac keeps its Run now and Skip on the way through the box, and the box's schema takes it.
    relayed.server.onNotice({ ...notice, requestId: 'h1', choices: 'run-skip' })
    await tick()
    const held = relayed.requests.filter((r) => r.method === 'relay.notice').slice(4)
    expect(held.map((r) => (r.params as { notice: { choices?: string } }).notice.choices)).toEqual(['run-skip', 'run-skip'])
    expect(RelayNoticeSchema.parse((held[0].params as { notice: unknown }).notice)).toMatchObject({ choices: 'run-skip' })
    expect(RelayNoticeSchema.safeParse({ ...(held[0].params as { notice: object }).notice, choices: 'later' }).success).toBe(false)
    // A held act keeps its item on the way through the box, so the phone's tap opens it in the Outbox.
    relayed.server.onNotice({ ...notice, kind: 'waiting', requestId: undefined, held: { at: 'host', id: 'h9' } })
    await tick()
    const outbox = relayed.requests.filter((r) => r.method === 'relay.notice').slice(6)
    expect(outbox.map((r) => (r.params as { notice: { held?: unknown } }).notice.held)).toEqual([{ at: 'host', id: 'h9' }, { at: 'host', id: 'h9' }])
    expect(RelayNoticeSchema.parse((outbox[0].params as { notice: unknown }).notice)).toMatchObject({ held: { at: 'host', id: 'h9' } })
    // A master's needs-you item keeps its id on the way through the box: the phone opens the board at its row.
    relayed.server.onNotice({ ...notice, kind: 'waiting', requestId: undefined, need: 'n_7' })
    await tick()
    const raised = relayed.requests.filter((r) => r.method === 'relay.notice').slice(8)
    expect(raised.map((r) => (r.params as { notice: { need?: string } }).notice.need)).toEqual(['n_7', 'n_7'])
    expect(RelayNoticeSchema.parse((raised[0].params as { notice: unknown }).notice)).toMatchObject({ need: 'n_7' })
    // So does an act on a server that waits: the phone's Allow and Deny answer it.
    relayed.server.onNotice({ ...notice, kind: 'waiting', requestId: undefined, serverAsk: 'wait_1' })
    await tick()
    const asked = relayed.requests.filter((r) => r.method === 'relay.notice').slice(10)
    expect(RelayNoticeSchema.parse((asked[0].params as { notice: unknown }).notice)).toMatchObject({ serverAsk: 'wait_1' })
  })

  it("a notice of Work's has no thread and goes through whole: a Mac's interrupt and a Mac's digest both pass the box's schema with what a tap opens", async () => {
    const relayed = make({ links: ['env_box'] })
    relayed.server.linkUp('env_box')
    const open = { view: 'agenda', workspaceId: 'w1', at: 'ev1' }
    relayed.server.onNotice({ event: 'needs_you', kind: 'waiting', title: 'Purdue', body: 'Budget review starts at 2:00 PM', ts: 5, seq: 0, hostName: 'Studio', work: { key: 'now', tell: 'prep:ev1', by: 99, open } })
    relayed.server.onNotice({ event: 'finished', kind: 'finished', title: 'Work', body: 'Digest: 2 things in Cosmic', ts: 6, seq: 0, work: { key: 'digest:2026-11-24', digest: '2026-11-24' } })
    await tick()
    const sent = relayed.requests.filter((r) => r.method === 'relay.notice').map((r) => r.params as { from: string; notice: Record<string, unknown> })
    expect(sent.map((p) => p.notice)).toEqual([
      { event: 'needs_you', kind: 'waiting', title: 'Purdue', body: 'Budget review starts at 2:00 PM', ts: 5, seq: 0, hostName: 'Studio', work: { key: 'now', tell: 'prep:ev1', by: 99, open } },
      { event: 'finished', kind: 'finished', title: 'Work', body: 'Digest: 2 things in Cosmic', ts: 6, seq: 0, work: { key: 'digest:2026-11-24', digest: '2026-11-24' } }
    ])
    for (const p of sent) {
      expect(p.notice).not.toHaveProperty('threadId')
      expect(RelayNoticeSchema.parse(p.notice)).toEqual(p.notice)
    }
    // the schema refuses a target it does not know rather than carry it
    expect(RelayNoticeSchema.safeParse({ ...sent[0]!.notice, work: { key: 'now', tell: 'x', open: { nowhere: true } } }).success).toBe(false)
    expect(RelayNoticeSchema.safeParse({ ...sent[0]!.notice, work: { digest: '2026-11-24' } }).success).toBe(false)
  })

  it('onPeerPush serves relay.* pushes and leaves every other push alone', async () => {
    const { server, principal, requests } = make()
    expect(server.onPeerPush('env_box', { push: 'sessions', sessions: [] })).toBe(false)
    expect(server.onPeerPush('env_box', { push: 'peer.call', callId: 'c1', method: 'mac.readFile', params: { thread: { id: 't' }, args: {} }, deadlineMs: 1000 } as Call)).toBe(false)
    expect(
      server.onPeerPush('env_box', { push: 'peer.call', callId: 'c2', method: 'relay.open', params: { from: 'env_box', args: { socketId: 's9', principal } }, deadlineMs: 1000 } as Call)
    ).toBe(true)
    await tick()
    await tick()
    expect(requests.find((r) => r.method === 'peer.reply')).toEqual({ to: 'env_box', method: 'peer.reply', params: { callId: 'c2', ok: true, result: { ok: true, contract: CONTRACT_VERSION } } })
    expect(server.laneCount()).toBe(1)
  })
})
