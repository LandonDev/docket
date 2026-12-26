import { afterEach, describe, expect, it, vi } from 'vitest'
import { HOST_FEATURES, type Capability, type Principal } from '@shared/capabilities'
import { ClientRequestSchema, type ServerFrame, type ServerPush } from '@shared/contract'
import { RELAY_HOSTS_MAX, relayRefusal, type HostPresence, type RelayFacadeResult, type RelayOpenResult, type RelayPrincipal } from '@shared/contract-relay'
import { PeerOfflineError, type PeerInfo } from './peerCalls'
import { RelaySocket } from './relayServe'
import { HostRelay, RELAY_STALE_MS, SEEN_PERSIST_MS, frameIdOf, withoutCleanup, type LaneSocket, type RelayTransport } from './relay'

const UTC = 'UTC'
const T0 = Date.UTC(2026, 2, 4, 9, 14)
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

/** A fake PeerCalls: registrations by hand, with the info a peer.register carries. */
class FakeCalls {
  private readonly registered = new Map<string, { offers: Set<string>; info: PeerInfo }>()
  private readonly onReg = new Set<(id: string, offers: ReadonlySet<string>) => void>()
  private readonly onDr = new Set<(id: string, offers: ReadonlySet<string>) => void>()
  onRegister(l: (id: string, offers: ReadonlySet<string>) => void): () => void {
    this.onReg.add(l)
    return () => this.onReg.delete(l)
  }
  onDrop(l: (id: string, offers: ReadonlySet<string>) => void): () => void {
    this.onDr.add(l)
    return () => this.onDr.delete(l)
  }
  info(id: string): PeerInfo | null {
    return this.registered.get(id)?.info ?? null
  }
  registeredIds(offer?: string): string[] {
    return [...this.registered.entries()].filter(([, r]) => !offer || r.offers.has(offer)).map(([id]) => id)
  }
  register(id: string, info: Partial<PeerInfo> = {}, offers = ['mac-bridge', 'relay'], at = T0): void {
    this.registered.set(id, { offers: new Set(offers), info: { name: null, hardware: null, build: null, presence: null, at, lastSeenAt: at, ...info } })
    for (const l of this.onReg) l(id, new Set(offers))
  }
  drop(id: string): void {
    const reg = this.registered.get(id)
    if (!reg) return
    this.registered.delete(id)
    for (const l of this.onDr) l(id, reg.offers)
  }
}

class FakeTransport implements RelayTransport {
  opens: { envId: string; socketId: string; principal: RelayPrincipal }[] = []
  frames: { envId: string; socketId: string; frame: unknown }[] = []
  closes: { envId: string; socketId: string; reason: string }[] = []
  facades: { envId: string; principal: RelayPrincipal; name: string; args: unknown }[] = []
  openAnswer: () => Promise<RelayOpenResult> = async () => ({ ok: true, contract: 1 })
  frameAnswer: (frame: unknown) => Promise<void> = async () => {}
  facadeAnswer: () => Promise<RelayFacadeResult> = async () => ({ ok: true, result: { fine: true } })
  constructor(private readonly calls: FakeCalls) {}
  online(envId: string): boolean {
    return this.calls.registeredIds('relay').includes(envId)
  }
  open(envId: string, socketId: string, principal: RelayPrincipal): Promise<RelayOpenResult> {
    this.opens.push({ envId, socketId, principal })
    return this.openAnswer()
  }
  frame(envId: string, socketId: string, frame: unknown): Promise<void> {
    this.frames.push({ envId, socketId, frame })
    return this.frameAnswer(frame)
  }
  async close(envId: string, socketId: string, reason: string): Promise<void> {
    this.closes.push({ envId, socketId, reason })
  }
  facade(envId: string, principal: RelayPrincipal, name: string, args: unknown): Promise<RelayFacadeResult> {
    this.facades.push({ envId, principal, name, args })
    return this.facadeAnswer()
  }
}

class FakeWs implements LaneSocket {
  readonly OPEN = 1
  readyState = 1
  sent: ServerFrame[] = []
  closed: { code: number; reason: string } | null = null
  private readonly handlers = new Map<string, ((...args: unknown[]) => void)[]>()
  send(text: string): void {
    this.sent.push(JSON.parse(text) as ServerFrame)
  }
  close(code: number, reason: string): void {
    if (this.closed) return
    this.closed = { code, reason }
    this.readyState = 3
    for (const h of this.handlers.get('close') ?? []) h()
  }
  on(event: string, listener: (...args: unknown[]) => void): unknown {
    const list = this.handlers.get(event) ?? []
    list.push(listener)
    this.handlers.set(event, list)
    return this
  }
  /** The phone sends a request. */
  request(id: string, method: string, params: unknown = {}): void {
    for (const h of this.handlers.get('message') ?? []) h(JSON.stringify({ id, method, params }))
  }
  /** The phone hangs up. */
  hangUp(): void {
    this.readyState = 3
    for (const h of this.handlers.get('close') ?? []) h()
  }
  answers(): ServerFrame[] {
    return this.sent.filter((f) => 'id' in f)
  }
}

const principal = (caps: ('read' | 'operate' | 'approve' | 'admin')[] = ['read', 'operate']): Principal & { kind: 'remote' } => ({
  kind: 'remote',
  keyId: 'k1',
  name: 'Phone',
  audience: 'client',
  caps
})
const build = { release: 300, version: '1.0.300', sha: 'abc', platform: 'darwin' }

function make(opts: { store?: Map<string, string>; now?: { t: number } } = {}) {
  const now = opts.now ?? { t: T0 }
  const calls = new FakeCalls()
  const transport = new FakeTransport(calls)
  const store = opts.store ?? new Map<string, string>()
  const broadcasts: Extract<ServerPush, { push: 'presence' }>[] = []
  const pushLocal = vi.fn(async (req: { method: string }, p: Principal) => ({ answered: req.method, by: (p as { keyId: string }).keyId }))
  const delivered: { from: string; notice: unknown }[] = []
  const video = vi.fn(async (req: { method: string; params?: unknown }, lane: { envId: string; principal: Principal; connection: object; alive: () => boolean }) =>
    req.method === 'video.open' ? { handled: true, result: { ok: true, stream: 'st_1', for: lane.envId, by: (lane.principal as { keyId: string }).keyId } } : { handled: true, result: null }
  )
  const videoGone = vi.fn()
  const relay = new HostRelay({
    environmentId: 'env_box',
    transport,
    calls,
    store: { getSetting: (k) => store.get(k) ?? null, setSetting: (k, v) => (v === null ? store.delete(k) : store.set(k, v)) },
    broadcast: (push) => broadcasts.push(push),
    pushLocal: pushLocal as never,
    video: video as never,
    videoGone,
    deliverNotice: async (from, notice) => {
      delivered.push({ from, notice })
    },
    contract: 1,
    now: () => now.t,
    timeZone: UTC,
    log: () => {}
  })
  return { relay, calls, transport, store, broadcasts, pushLocal, delivered, now, video, videoGone }
}

afterEach(() => vi.useRealTimers())

describe('HostRelay presence rows', () => {
  it('a registration with the relay offer makes a row up; its drop makes it down with since; both broadcast', () => {
    const { relay, calls, broadcasts, now } = make()
    expect(relay.hosts()).toEqual([])
    calls.register('env_mac', { name: 'Studio', build, presence: { screen: 'unlocked', power: 'awake', at: T0 - 5 } })
    expect(relay.hosts()).toEqual([
      { environmentId: 'env_mac', name: 'Studio', platform: 'darwin', link: 'up', since: T0, screen: 'unlocked', power: 'awake', lastSeenAt: T0, build }
    ])
    expect(broadcasts).toHaveLength(1)
    // a registration without the relay offer is not a relayed host
    calls.register('env_old', {}, ['mac-bridge'])
    expect(relay.hosts().map((h) => h.environmentId)).toEqual(['env_mac'])
    now.t = T0 + 60_000
    calls.drop('env_mac')
    expect(relay.presenceOf('env_mac')).toMatchObject({ link: 'down', since: T0 + 60_000, name: 'Studio', build })
    expect(broadcasts).toHaveLength(2)
    expect(broadcasts[1].hosts[0].link).toBe('down')
  })

  it('an older host that said nothing is "Mac" on an unknown platform, screen unknown, power awake', () => {
    const { relay, calls } = make()
    calls.register('env_mac')
    expect(relay.presenceOf('env_mac')).toMatchObject({ name: 'Mac', platform: 'unknown', screen: 'unknown', power: 'awake', build: null })
  })

  it('peer.presence updates screen, power and lastSeenAt, and broadcasts only on a change', () => {
    const { relay, calls, broadcasts, now } = make()
    calls.register('env_mac', { presence: { screen: 'unlocked', power: 'awake', at: T0 } })
    expect(broadcasts).toHaveLength(1)
    now.t = T0 + 1_000
    relay.onPeerPresence('env_mac', { screen: 'unlocked', power: 'awake', at: T0 + 900 })
    expect(relay.presenceOf('env_mac')).toMatchObject({ lastSeenAt: T0 + 1_000 })
    expect(broadcasts).toHaveLength(1)
    relay.onPeerPresence('env_mac', { screen: 'locked', power: 'awake', at: T0 + 950 })
    expect(broadcasts).toHaveLength(2)
    expect(broadcasts[1].hosts[0]).toMatchObject({ screen: 'locked', lastSeenAt: T0 + 1_000 })
    // a passwordless screen saver: unlocked, the saver said, and the screen method still runs
    relay.onPeerPresence('env_mac', { screen: 'unlocked', power: 'awake', at: T0 + 960, saver: true })
    expect(broadcasts).toHaveLength(3)
    expect(broadcasts[2].hosts[0]).toMatchObject({ screen: 'unlocked', saver: true })
    expect(relayRefusal(relay.presenceOf('env_mac')!, 'screen', T0)).toBeNull()
    relay.onPeerPresence('env_mac', { screen: 'unlocked', power: 'awake', at: T0 + 970 })
    expect(broadcasts).toHaveLength(4)
    expect(relay.presenceOf('env_mac')?.saver).toBeUndefined()
    // a host with no row is ignored
    relay.onPeerPresence('env_nobody', { screen: 'locked', power: 'awake', at: 0 })
    expect(relay.hosts()).toHaveLength(1)
  })

  it('drops a down row once the same machine registers under a new id, by its stamp and never by name', () => {
    const { relay, calls, now } = make()
    calls.register('env_old', { name: 'Mac', hardware: 'stamp_a', build })
    // another machine of the same name: its row stays whatever happens to the first
    calls.register('env_twin', { name: 'Mac', hardware: 'stamp_b', build })
    now.t = T0 + 60_000
    calls.drop('env_old')
    expect(relay.hosts().map((h) => h.environmentId)).toEqual(['env_twin', 'env_old'])
    now.t = T0 + 120_000
    // the same machine back under a new id and a new name: the stamp folds it
    calls.register('env_new', { name: "Landon's MacBook Pro", hardware: 'stamp_a', build })
    expect(relay.hosts().map((h) => h.environmentId)).toEqual(['env_new', 'env_twin'])
    expect(relay.presenceOf('env_new')?.hardware).toBe('stamp_a')
  })

  it("carries each host's kind as the box holds it, for words, and says the list again when it changes", () => {
    const { relay, calls, broadcasts } = make()
    calls.register('env_pc', { name: 'Purdue PC' })
    calls.register('env_mac', { name: 'Studio' })
    expect(relay.presenceOf('env_pc')?.kind).toBeUndefined()
    const kinds = new Map<string, { kind: 'managed' | 'given' | 'admin'; managed: { by: string; sector: string } | null }>([
      ['env_pc', { kind: 'managed', managed: { by: 'Purdue', sector: 'purdue' } }],
      ['env_mac', { kind: 'admin', managed: null }]
    ])
    relay.setKindOf((envId) => kinds.get(envId) ?? null)
    expect(relay.presenceOf('env_pc')).toMatchObject({ kind: 'managed', managed: { by: 'Purdue', sector: 'purdue' } })
    expect(relay.presenceOf('env_mac')).toMatchObject({ kind: 'admin' })
    expect(relay.presenceOf('env_mac')).not.toHaveProperty('managed')
    kinds.set('env_pc', { kind: 'given', managed: null })
    const before = broadcasts.length
    relay.broadcast()
    expect(broadcasts).toHaveLength(before + 1)
    expect(broadcasts.at(-1)?.hosts.find((h) => h.environmentId === 'env_pc')).toMatchObject({ kind: 'given' })
  })

  it('a host renamed on itself says so with its next presence, and every client hears it', () => {
    const { relay, calls, broadcasts } = make()
    calls.register('env_mac', { name: 'Mac', presence: { screen: 'unlocked', power: 'awake', at: T0 } })
    relay.onPeerPresence('env_mac', { screen: 'unlocked', power: 'awake', at: T0 + 1, name: 'Studio' })
    expect(relay.presenceOf('env_mac')?.name).toBe('Studio')
    expect(broadcasts.at(-1)?.hosts[0]).toMatchObject({ name: 'Studio' })
    // an older host's presence says no name: the row keeps the one it has
    relay.onPeerPresence('env_mac', { screen: 'unlocked', power: 'awake', at: T0 + 2 })
    expect(relay.presenceOf('env_mac')?.name).toBe('Studio')
  })

  it('keeps a down row with another stamp or none, and drops any row down past RELAY_STALE_MS', () => {
    const store = new Map<string, string>()
    const old = T0 - RELAY_STALE_MS - 1
    store.set(
      'relay.hosts',
      JSON.stringify([
        { environmentId: 'env_gone', name: 'tempcode-box', platform: 'linux', link: 'down', since: old, screen: 'unknown', power: 'awake', lastSeenAt: old, build: null },
        { environmentId: 'env_studio', name: 'Studio', platform: 'darwin', link: 'down', since: T0 - 1_000, screen: 'unknown', power: 'awake', lastSeenAt: null, build: null },
        { environmentId: 'env_unknown', name: 'Mac', platform: 'unknown', link: 'down', since: T0 - 1_000, screen: 'unknown', power: 'awake', lastSeenAt: null, build: null }
      ])
    )
    const { relay, calls } = make({ store })
    expect(relay.hosts().map((h) => h.environmentId)).toEqual(['env_studio', 'env_unknown'])
    // the same name with no stamp on the down row proves nothing
    calls.register('env_mac', { name: 'Mac', hardware: 'stamp_a', build })
    expect(relay.hosts().map((h) => h.environmentId)).toEqual(['env_mac', 'env_studio', 'env_unknown'])
  })

  it('keeps the newest registration first and at most RELAY_HOSTS_MAX rows', () => {
    const { relay, calls } = make()
    for (let i = 0; i < RELAY_HOSTS_MAX + 3; i++) calls.register(`env_h${i}`)
    const ids = relay.hosts().map((h) => h.environmentId)
    expect(ids).toHaveLength(RELAY_HOSTS_MAX)
    expect(ids[0]).toBe(`env_h${RELAY_HOSTS_MAX + 2}`)
    expect(ids).not.toContain('env_h0')
  })

  it('persists the rows (debounced) and a new HostRelay on the same store lists a down host with its old since', () => {
    vi.useFakeTimers()
    const store = new Map<string, string>()
    const a = make({ store })
    a.calls.register('env_mac', { name: 'Studio', build, presence: { screen: 'locked', power: 'awake', at: T0 } })
    expect(store.has('relay.hosts')).toBe(false)
    vi.advanceTimersByTime(1_000)
    expect(store.has('relay.hosts')).toBe(true)
    a.now.t = T0 + 5_000
    a.calls.drop('env_mac')
    a.relay.close()
    const b = make({ store, now: { t: T0 + 3_600_000 } })
    expect(b.relay.hosts()).toEqual([
      { environmentId: 'env_mac', name: 'Studio', platform: 'darwin', link: 'down', since: T0 + 5_000, screen: 'locked', power: 'awake', lastSeenAt: T0, build }
    ])
    // a row that was up when persisted is down after a boot, until it registers again
    const c = make({ store })
    c.calls.register('env_mac', { name: 'Studio', build })
    vi.advanceTimersByTime(1_000)
    const d = make({ store })
    expect(d.relay.presenceOf('env_mac')?.link).toBe('down')
    expect(d.relay.presenceOf('env_mac')?.name).toBe('Studio')
    // a host already registered when the relay is built is up at once
    expect(c.relay.presenceOf('env_mac')?.link).toBe('up')
    const e = make({ store })
    expect(e.relay.presenceOf('env_mac')?.link).toBe('down')
  })

  it('a corrupt relay.hosts row starts empty', () => {
    const store = new Map<string, string>([['relay.hosts', '{nope']])
    expect(make({ store }).relay.hosts()).toEqual([])
  })
})

describe('HostRelay lanes', () => {
  function lane(opts: { caps?: ('read' | 'operate' | 'approve' | 'admin')[]; register?: boolean; presence?: Partial<HostPresence> } = {}) {
    const ctx = make()
    if (opts.register !== false)
      ctx.calls.register('env_mac', { name: 'Studio', build, presence: { screen: 'unlocked', power: 'awake', at: T0 } })
    if (opts.presence) ctx.relay.onPeerPresence('env_mac', { screen: opts.presence.screen ?? 'unlocked', power: opts.presence.power ?? 'awake', at: T0 })
    const ws = new FakeWs()
    ctx.relay.attachRelayed(ws, principal(opts.caps), 'env_mac')
    return { ...ctx, ws }
  }

  it('composes the hello under the Mac id with via, the key, its build and presence, then opens the lane on the Mac', async () => {
    const { ws, transport, relay } = lane()
    expect(ws.sent[0]).toEqual({
      push: 'hello',
      environmentId: 'env_mac',
      name: 'Studio',
      contract: 1,
      caps: ['read', 'operate'],
      key: { id: 'k1', name: 'Phone' },
      build,
      via: 'env_box',
      presence: { environmentId: 'env_mac', name: 'Studio', platform: 'darwin', link: 'up', since: T0, screen: 'unlocked', power: 'awake', lastSeenAt: T0, build }
    })
    await tick()
    expect(transport.opens).toHaveLength(1)
    expect(transport.opens[0]).toMatchObject({ envId: 'env_mac', principal: { keyId: 'k1', name: 'Phone', audience: 'client', caps: ['read', 'operate'] } })
    expect(relay.laneCount()).toBe(1)
  })

  // The far host swallows its own hello (relayServe.ts SWALLOW_HELLO), so the lane's hello is composed here: it must say
  // what that host takes, or a current host reads as old and every board order is refused (J round 5).
  it("a current host's relayed hello carries the features it published with its presence, from its register on", () => {
    const ctx = make()
    ctx.calls.register('env_mac', { name: 'Studio', build, presence: { screen: 'unlocked', power: 'awake', at: T0, features: [...HOST_FEATURES] } })
    const first = new FakeWs()
    ctx.relay.attachRelayed(first, principal(), 'env_mac')
    expect((first.sent[0] as { features?: string[] }).features).toContain('queue.order')
    // Non-JSON `#parts`/`#ack` control lines are not forwarded on relayed lanes, so `answer.parts` is omitted.
    expect((first.sent[0] as { features?: string[] }).features).not.toContain('answer.parts')
    // A host registered before it said them says them with its next presence; the next lane's hello carries them.
    const later = make()
    later.calls.register('env_mac', { name: 'Studio', build, presence: { screen: 'unlocked', power: 'awake', at: T0 } })
    later.relay.onPeerPresence('env_mac', { screen: 'unlocked', power: 'awake', at: T0, features: ['queue.order'] })
    const ws = new FakeWs()
    later.relay.attachRelayed(ws, principal(), 'env_mac')
    expect(ws.sent[0]).toMatchObject({ push: 'hello', features: ['queue.order'] })
  })

  it("an older host's presence, without the field, gives a hello without features: it reads as old", () => {
    const { ws } = lane({ presence: { screen: 'unlocked' } })
    expect(ws.sent[0]).toMatchObject({ push: 'hello', environmentId: 'env_mac' })
    expect('features' in (ws.sent[0] as object)).toBe(false)
    // A host that said them and now says none (an older build put back) reads as old again.
    const ctx = make()
    ctx.calls.register('env_mac', { name: 'Studio', build, presence: { screen: 'unlocked', power: 'awake', at: T0, features: ['queue.order'] } })
    ctx.relay.onPeerPresence('env_mac', { screen: 'unlocked', power: 'awake', at: T0 })
    const again = new FakeWs()
    ctx.relay.attachRelayed(again, principal(), 'env_mac')
    expect('features' in (again.sent[0] as object)).toBe(false)
  })

  it('a contract mismatch on open closes 4012; an open failure closes 4010 after failing what waited', async () => {
    const mismatch = make()
    mismatch.calls.register('env_mac')
    mismatch.transport.openAnswer = async () => ({ ok: true, contract: 2 })
    const ws1 = new FakeWs()
    mismatch.relay.attachRelayed(ws1, principal(), 'env_mac')
    // A press queued while the open is in flight never left the box: a plain refusal before the close (R1-S10).
    ws1.request('1', 'session.list', {})
    await tick()
    expect(ws1.answers()).toEqual([{ id: '1', ok: false, error: 'unavailable: the Mac runs another version of Docket' }])
    expect(mismatch.transport.frames).toEqual([])
    expect(ws1.closed).toEqual({ code: 4012, reason: 'contract' })

    const failing = make()
    failing.calls.register('env_mac')
    failing.transport.openAnswer = () => Promise.reject(new PeerOfflineError('env_mac'))
    const ws2 = new FakeWs()
    failing.relay.attachRelayed(ws2, principal(), 'env_mac')
    ws2.request('1', 'session.list', {})
    await tick()
    // Queued for an open that never came, it never left the box: a refusal, not linkDown, and nothing was forwarded (J R32-S1).
    expect(ws2.answers()).toEqual([{ id: '1', ok: false, error: 'unavailable: the Mac is unreachable' }])
    expect(failing.transport.frames).toEqual([])
    expect(ws2.closed).toEqual({ code: 4010, reason: 'host unreachable' })
    expect(failing.relay.laneCount()).toBe(0)
  })

  it('requests before open answers queue in order and go after it', async () => {
    const ctx = make()
    ctx.calls.register('env_mac')
    let open: (r: RelayOpenResult) => void = () => {}
    ctx.transport.openAnswer = () => new Promise((r) => (open = r))
    const ws = new FakeWs()
    ctx.relay.attachRelayed(ws, principal(), 'env_mac')
    ws.request('1', 'session.list', {})
    ws.request('2', 'workspace.list', {})
    expect(ctx.transport.frames).toEqual([])
    open({ ok: true, contract: 1 })
    await tick()
    expect(ctx.transport.frames.map((f) => (f.frame as { id: string }).id)).toEqual(['1', '2'])
  })

  it("runs the box's gate first: local-only, a missing cap, and a method that does not relay", async () => {
    const { ws, transport } = lane({ caps: ['read'] })
    await tick()
    ws.request('1', 'app.listThreads', { sessionId: 's' })
    ws.request('2', 'session.send', { sessionId: 's', text: 'hi' })
    ws.request('3', 'hosts.facts', {})
    ws.request('4', 'remote.keys.list', {})
    ws.request('5', 'nonsense.method', {})
    await tick()
    expect(ws.answers()).toEqual([
      { id: '1', ok: false, error: 'forbidden: app.listThreads is local-only' },
      { id: '2', ok: false, error: 'forbidden: session.send needs operate' },
      { id: '3', ok: false, error: 'forbidden: hosts.facts does not relay to another host' },
      // the gate runs before the relay table: a cap the key lacks is named first
      { id: '4', ok: false, error: 'forbidden: remote.keys.list needs admin' },
      { id: '5', ok: false, error: expect.stringMatching(/^bad request: /) }
    ])
    expect(transport.frames).toEqual([])
  })

  it("a lane from one of his own computers reaches nothing on a computer the box binds as given, and goes to an own one with `own` beside the caps", async () => {
    const ctx = make()
    ctx.calls.register('env_mac', { name: 'Studio', build, presence: { screen: 'unlocked', power: 'awake', at: T0 } })
    const kinds = new Map<string, { kind: 'own' | 'given'; managed: null }>([['env_mac', { kind: 'given', managed: null }]])
    ctx.relay.setKindOf((envId) => kinds.get(envId) ?? null)
    const ws = new FakeWs()
    const ownKey = { ...principal(['read', 'operate', 'approve']), caps: ['approve', 'device', 'operate', 'read', 'own'] as Capability[], provedEnv: 'env_mini' }
    ctx.relay.attachRelayed(ws, ownKey, 'env_mac')
    await tick()
    expect(ctx.transport.opens[0].principal).toEqual({ keyId: 'k1', name: 'Phone', audience: 'client', caps: ['approve', 'device', 'operate', 'read'], own: 'env_mini' })
    ws.request('1', 'session.list', {})
    await tick()
    expect(ws.answers()).toEqual([{ id: '1', ok: false, error: 'forbidden: session.list is not for one of his own computers there' }])
    expect(ctx.transport.frames).toEqual([])
    kinds.set('env_mac', { kind: 'own', managed: null })
    ws.request('2', 'session.list', {})
    await tick()
    expect(ctx.transport.frames).toHaveLength(1)
  })

  it("carries plan one's manage table by the caller's column and the computer's kind, in place of the key's own row (D1b)", async () => {
    const ctx = make()
    ctx.calls.register('env_mac', { name: 'Studio', build, presence: { screen: 'unlocked', power: 'awake', at: T0 } })
    const kinds = new Map<string, { kind: 'own' | 'given' | 'managed' | 'giver'; managed: null }>([['env_mac', { kind: 'own', managed: null }]])
    ctx.relay.setKindOf((envId) => kinds.get(envId) ?? null)
    ctx.relay.setCallerOf((p) => (p.keyId === 'k_giver' ? 'giver' : p.keyId === 'k_phone' ? 'phone' : 'admin'))
    const giver = { ...principal(['read', 'admin']), keyId: 'k_giver' }
    const ws = new FakeWs()
    ctx.relay.attachRelayed(ws, giver, 'env_mac')
    await tick()
    // The far computer hears who asks, and asks the table again itself.
    expect(ctx.transport.opens[0].principal).toMatchObject({ keyId: 'k_giver', caller: 'giver' })
    ws.request('1', 'admission.set', { cap: 3 })
    // `local` for every other caller: the Mac bridge's rows cross only here.
    ws.request('2', 'macBridge.limits.set', { environmentId: 'env_box', maxThreads: 2 })
    await tick()
    expect(ctx.transport.frames.map((f) => (f.frame as { id: string }).id)).toEqual(['1', '2'])
    kinds.set('env_mac', { kind: 'managed', managed: null })
    ws.request('3', 'admission.set', { cap: 3 })
    await tick()
    expect(ws.answers()).toEqual([{ id: '3', ok: false, error: 'forbidden: admission.set is not for one of his own computers there' }])
    kinds.set('env_mac', { kind: 'giver', managed: null })
    ws.request('4', 'macBridge.policy.set', { environmentId: 'env_box', policy: 'full' })
    await tick()
    expect(ws.answers().at(-1)).toEqual({ id: '4', ok: false, error: "forbidden: macBridge.policy.set is set at that computer's own screen" })

    // One of his own: another own computer's rows, past the deny list that keeps the box's own; the giver's is the giver's to judge.
    kinds.set('env_mac', { kind: 'own', managed: null })
    const own = new FakeWs()
    ctx.relay.attachRelayed(own, { ...principal(['read']), keyId: 'k_mini', caps: ['device', 'own', 'read'] as Capability[], provedEnv: 'env_mini' }, 'env_mac')
    await tick()
    expect(ctx.transport.opens[1].principal).not.toHaveProperty('caller')
    own.request('5', 'keeper.set', { on: true })
    own.request('6', 'macBridge.policy.set', { environmentId: 'env_mini', policy: 'full' })
    await tick()
    expect(own.answers()).toEqual([{ id: '6', ok: false, error: 'forbidden: macBridge.policy.set cannot widen what that computer lets this one do' }])
    kinds.set('env_mac', { kind: 'giver', managed: null })
    own.request('7', 'keeper.set', { on: true })
    await tick()
    expect(ctx.transport.frames.map((f) => (f.frame as { id: string }).id)).toEqual(['1', '2', '5', '7'])

    // An old full key, or the phone with no admin, takes none.
    kinds.set('env_mac', { kind: 'own', managed: null })
    for (const p of [{ ...principal(['read', 'admin']), keyId: 'k_old' }, { ...principal(['read', 'operate']), keyId: 'k_phone' }]) {
      const other = new FakeWs()
      ctx.relay.attachRelayed(other, p, 'env_mac')
      await tick()
      other.request('8', 'admission.set', { cap: 3 })
      await tick()
      expect(other.answers()).toEqual([{ id: '8', ok: false, error: 'forbidden: admission.set is set there from his own computers and his phone alone' }])
    }
  })

  it('carries to a managed computer only reads that give no file away (devices/managedFence.ts)', async () => {
    const { ws, transport, relay } = lane({ caps: ['read', 'operate'] })
    relay.setKindOf((envId) => (envId === 'env_mac' ? { kind: 'managed', managed: { by: 'Purdue', sector: 'purdue' } } : null))
    await tick()
    ws.request('1', 'session.send', { sessionId: 's', text: 'hi' })
    ws.request('2', 'fs.list', { projectId: 'p', dir: '' })
    ws.request('3', 'session.list', {})
    await tick()
    expect(ws.answers()).toEqual([
      { id: '1', ok: false, error: 'refused: this computer is managed by Purdue, and session.send does not reach it from afar' },
      { id: '2', ok: false, error: 'refused: this computer is managed by Purdue, and fs.list does not reach it from afar' }
    ])
    expect(transport.frames.map((f) => (f.frame as { id: string }).id)).toEqual(['3'])
  })

  it('answers the key\'s own remote.push.* rows on the box, and activity with null', async () => {
    const { ws, transport, pushLocal } = lane()
    await tick()
    ws.request('1', 'remote.push.status', {})
    ws.request('2', 'remote.push.activity', { sessionId: 's1', token: 'a'.repeat(64), bundleId: 'dev.landon.tempcode', environment: 'sandbox' })
    await tick()
    // the box's own answer waits on pushLocal; the null needs no call and lands first
    expect([...ws.answers()].sort((a, b) => (a as { id: string }).id.localeCompare((b as { id: string }).id))).toEqual([
      { id: '1', ok: true, result: { answered: 'remote.push.status', by: 'k1' } },
      { id: '2', ok: true, result: null }
    ])
    expect(pushLocal).toHaveBeenCalledTimes(1)
    expect(transport.frames).toEqual([])
  })

  it('answers a lane\'s video.open and video.close on the box: the phone cannot reach the Mac, so the stream comes here; and ends them with the lane', async () => {
    const { ws, transport, video, videoGone } = lane({ caps: ['read', 'operate', 'approve'] })
    await tick()
    ws.request('1', 'video.open', { threadId: 't1', maxEdge: 1280 })
    ws.request('2', 'video.close', { stream: 'st_1' })
    await tick()
    expect([...ws.answers()].sort((a, b) => (a as { id: string }).id.localeCompare((b as { id: string }).id))).toEqual([
      { id: '1', ok: true, result: { ok: true, stream: 'st_1', for: 'env_mac', by: 'k1' } },
      { id: '2', ok: true, result: null }
    ])
    // neither crossed to the Mac
    expect(transport.frames).toEqual([])
    const connection = video.mock.calls[0][1].connection
    expect(video.mock.calls[1][1].connection).toBe(connection)
    expect(video.mock.calls[0][1].alive()).toBe(true)
    ws.close(1000, '')
    expect(videoGone).toHaveBeenCalledWith(connection)
    expect(video.mock.calls[0][1].alive()).toBe(false)
  })

  it('refuses video.open on a lane whose key may not watch, before anything is asked', async () => {
    const { ws, video } = lane({ caps: ['read', 'operate'] })
    await tick()
    ws.request('1', 'video.open', { threadId: 't1', maxEdge: 1280 })
    await tick()
    expect(ws.answers()).toEqual([{ id: '1', ok: false, error: 'forbidden: video.open needs approve' }])
    expect(video).not.toHaveBeenCalled()
  })

  it('a locked Mac refuses only the screen method; an asleep one refuses everything; awake again forwards', async () => {
    const { ws, transport, relay } = lane({ presence: { screen: 'locked' } })
    await tick()
    ws.request('1', 'host.device.openXcode', { udid: 'U' })
    ws.request('2', 'session.list', {})
    await tick()
    expect(ws.answers()).toEqual([{ id: '1', ok: false, error: 'unavailable: the Mac is locked' }])
    expect(transport.frames.map((f) => (f.frame as { id: string }).id)).toEqual(['2'])
    relay.onPeerPresence('env_mac', { screen: 'locked', power: 'asleep', at: T0 })
    // the lane itself hears the change, as the box's own frame
    expect(ws.sent.filter((f) => 'push' in f && f.push === 'presence').at(-1)).toMatchObject({ push: 'presence', hosts: [{ environmentId: 'env_mac', power: 'asleep' }] })
    ws.request('3', 'session.list', {})
    await tick()
    expect(ws.answers()[1]).toEqual({ id: '3', ok: false, error: 'unavailable: the Mac is asleep' })
    expect(ws.closed).toBeNull()
    relay.onPeerPresence('env_mac', { screen: 'unlocked', power: 'awake', at: T0 })
    ws.request('4', 'session.list', {})
    await tick()
    expect(transport.frames.map((f) => (f.frame as { id: string }).id)).toEqual(['2', '4'])
  })

  it('frames from the Mac go to the phone verbatim and clear pending; an unknown socket is refused', async () => {
    const { ws, transport, relay } = lane()
    await tick()
    ws.request('1', 'session.list', {})
    await tick()
    const socketId = transport.frames[0].socketId
    const page = { id: '1', ok: true, result: { sessions: [], cursor: null } }
    const push = { push: 'sessions', sessions: [{ id: 'x' }] }
    expect(relay.onFrames('env_mac', socketId, [push, page])).toEqual({ ok: true })
    expect(ws.sent.slice(1)).toEqual([push, page])
    expect(() => relay.onFrames('env_mac', 'nope', [page])).toThrow('unknown socket nope')
    expect(() => relay.onFrames('env_other', socketId, [page])).toThrow('unknown socket')
  })

  it('raw frames go to the phone as the host wrote them, and an answer among them clears pending', async () => {
    const { ws, transport, relay, calls } = lane()
    await tick()
    ws.request('1', 'session.list', {})
    ws.request('2', 'session.list', {})
    await tick()
    const socketId = transport.frames[0].socketId
    const text: string[] = []
    const send = ws.send.bind(ws)
    ws.send = (t: string) => (text.push(t), send(t))
    const page = JSON.stringify({ id: '1', ok: true, result: { sessions: [], cursor: null } })
    const push = JSON.stringify({ push: 'sessions', sessions: [{ id: 'x' }] })
    expect(relay.onFrames('env_mac', socketId, [push, page])).toEqual({ ok: true })
    expect(text).toEqual([push, page])
    // The link gone: only the request still waiting hears linkDown; the answered one is not answered twice.
    calls.drop('env_mac')
    expect(ws.answers().map((f) => (f as { id: string }).id)).toEqual(['1', '2'])
  })

  it('reads a raw frame’s answer id with no parse where it leads, and parses only what does not', () => {
    expect(frameIdOf('{"push":"event","id":"1"}')).toBeUndefined()
    expect(frameIdOf('{"id":"r\\"7","ok":true}')).toBe('r"7')
    expect(frameIdOf('{"ok":false,"id":"r8","error":"x"}')).toBe('r8')
    expect(frameIdOf('{"id":3}')).toBeUndefined()
    expect(frameIdOf('not json')).toBeUndefined()
  })

  it('a presence that moved nothing writes no row until a change, the close, or ten minutes on', () => {
    vi.useFakeTimers()
    const store = new Map<string, string>()
    const { relay, calls, now } = make({ store })
    calls.register('env_mac', { presence: { screen: 'unlocked', power: 'awake', at: T0 } })
    vi.advanceTimersByTime(1_000)
    const written = store.get('relay.hosts')
    now.t = T0 + 60_000
    relay.onPeerPresence('env_mac', { screen: 'unlocked', power: 'awake', at: T0 + 60_000 })
    vi.advanceTimersByTime(60_000)
    expect(store.get('relay.hosts')).toBe(written)
    vi.advanceTimersByTime(SEEN_PERSIST_MS)
    expect(JSON.parse(store.get('relay.hosts')!)[0].lastSeenAt).toBe(T0 + 60_000)
    // A change is written at once; a quiet presence before the close is written by it.
    relay.onPeerPresence('env_mac', { screen: 'locked', power: 'awake', at: T0 + 61_000 })
    vi.advanceTimersByTime(1_000)
    expect(JSON.parse(store.get('relay.hosts')!)[0].screen).toBe('locked')
    now.t = T0 + 120_000
    relay.onPeerPresence('env_mac', { screen: 'locked', power: 'awake', at: T0 + 120_000 })
    relay.close()
    expect(JSON.parse(store.get('relay.hosts')!)[0].lastSeenAt).toBe(T0 + 120_000)
  })

  it('applies a numbered batch once after a lost ACK and accepts legacy batches', async () => {
    vi.useFakeTimers()
    const { ws, transport, relay } = lane()
    await vi.advanceTimersByTimeAsync(0)
    const socketId = transport.opens[0]!.socketId
    const received: number[] = []
    const host = new RelaySocket(socketId, async (text, batchSeq) => {
      const req = ClientRequestSchema.parse({
        id: 'batch', method: 'relay.frames', params: { from: 'env_mac', socketId, batchSeq, frames: text.map((frame) => JSON.parse(frame)) }
      })
      if (req.method !== 'relay.frames') throw new Error('expected relay.frames')
      received.push(batchSeq)
      expect(relay.onFrames(req.params.from, req.params.socketId, req.params.frames, req.params.batchSeq)).toEqual({ ok: true })
      if (received.length === 1) throw new Error('ACK lost')
    }, () => {}, { retryMs: 1 })
    try {
      const a = { push: 'sessions', sessions: [{ id: 'a' }] }
      const b = { push: 'sessions', sessions: [{ id: 'b' }] }
      host.send(JSON.stringify(a))
      host.send(JSON.stringify(b))
      await vi.advanceTimersByTimeAsync(10)
      expect(received).toEqual([1, 1, 2])
      expect(ws.sent.slice(1)).toEqual([a, b])

      const legacy = ClientRequestSchema.parse({
        id: 'legacy', method: 'relay.frames', params: { from: 'env_mac', socketId, frames: [a] }
      })
      if (legacy.method !== 'relay.frames') throw new Error('expected relay.frames')
      const { from, frames, batchSeq } = legacy.params
      relay.onFrames(from, socketId, frames, batchSeq)
      relay.onFrames(from, socketId, frames, batchSeq)
      expect(ws.sent.slice(1)).toEqual([a, b, a, a])
    } finally {
      host.close('test done')
      relay.close()
    }
  })

  it('every failed hand-off answers linkDown, so the phone checks rather than believes; the link gone mid-way too', async () => {
    const { ws, transport, calls, now } = lane()
    await tick()
    // The 30-second deadline: the frame may have reached the Mac and run.
    transport.frameAnswer = () => Promise.reject(new Error('the Mac did not answer relay.frame within 30 s'))
    ws.request('1', 'session.list', {})
    await tick()
    expect(ws.answers()).toEqual([{ id: '1', ok: false, error: 'linkDown: the Mac did not answer relay.frame within 30 s' }])
    // The box's own service closing under a press.
    transport.frameAnswer = () => Promise.reject(new Error('server closing'))
    ws.request('1b', 'session.list', {})
    await tick()
    expect(ws.answers()[1]).toEqual({ id: '1b', ok: false, error: 'linkDown: server closing' })
    transport.frameAnswer = async () => {
      now.t = T0 + 120_000
      calls.drop('env_mac')
      throw new PeerOfflineError('env_mac')
    }
    ws.request('2', 'session.list', {})
    await tick()
    // the drop closed the lane and failed the request first; the rejection finds nothing pending
    expect(ws.answers()[2]).toEqual({ id: '2', ok: false, error: 'linkDown: the Mac is unreachable since 09:16' })
    expect(ws.answers()).toHaveLength(3)
    expect(ws.closed).toEqual({ code: 4010, reason: 'host unreachable' })
  })

  it('does not send a held act again when a dropped lane is opened again', async () => {
    const caps = ['read', 'operate', 'approve'] as const
    const { ws, calls, transport, relay } = lane({ caps: [...caps] })
    try {
      await tick()
      let lost!: (err: Error) => void
      transport.frameAnswer = () => new Promise<void>((_, reject) => { lost = reject })
      const params = { ref: { at: 'host', id: 'held-test' } }
      ws.request('send', 'work.outbox.send', params)
      expect(transport.frames).toHaveLength(1)
      calls.drop('env_mac')
      lost(new PeerOfflineError('env_mac'))
      expect(ws.answers()).toEqual([{ id: 'send', ok: false, error: expect.stringMatching(/^linkDown:/) }])

      calls.register('env_mac')
      const reopened = new FakeWs()
      relay.attachRelayed(reopened, principal([...caps]), 'env_mac')
      await tick()
      expect(transport.opens).toHaveLength(2)
      expect(transport.frames.map(({ frame }) => frame)).toEqual([{ id: 'send', method: 'work.outbox.send', params }])
    } finally {
      relay.close()
    }
  })

  it('a link drop fails every pending request with linkDown and closes every lane of that host with 4010', async () => {
    const { ws, calls, relay, now, transport } = lane()
    const other = new FakeWs()
    relay.attachRelayed(other, principal(), 'env_mac')
    await tick()
    ws.request('1', 'session.list', {})
    ws.request('2', 'workspace.list', {})
    other.request('9', 'session.list', {})
    await tick()
    // the drop is now, so `since` is today's clock
    now.t = Date.UTC(2026, 2, 5, 1, 0)
    calls.drop('env_mac')
    expect(ws.answers()).toEqual([
      { id: '1', ok: false, error: 'linkDown: the Mac is unreachable since 01:00' },
      { id: '2', ok: false, error: 'linkDown: the Mac is unreachable since 01:00' }
    ])
    expect(other.answers()).toEqual([{ id: '9', ok: false, error: 'linkDown: the Mac is unreachable since 01:00' }])
    expect(ws.closed).toEqual({ code: 4010, reason: 'host unreachable' })
    expect(other.closed).toEqual({ code: 4010, reason: 'host unreachable' })
    expect(relay.laneCount()).toBe(0)
    // nothing is asked of a host that is gone
    expect(transport.closes).toEqual([])
  })

  it('a host that links again with no drop said closes the lanes of its old link, and a new one opens', async () => {
    const { ws, calls, relay, transport } = lane()
    calls.register('env_pc')
    const pc = new FakeWs()
    relay.attachRelayed(pc, principal(), 'env_pc')
    await tick()
    ws.request('1', 'session.list', {})
    await tick()
    calls.register('env_mac')
    expect(ws.answers()).toEqual([{ id: '1', ok: false, error: 'linkDown: the Mac linked again' }])
    expect(ws.closed).toEqual({ code: 4010, reason: 'host unreachable' })
    // another host's lane stands
    expect(pc.closed).toBeNull()
    expect(relay.presenceOf('env_mac')).toMatchObject({ link: 'up' })
    const again = new FakeWs()
    relay.attachRelayed(again, principal(), 'env_mac')
    await tick()
    expect(transport.opens.filter((o) => o.envId === 'env_mac')).toHaveLength(2)
    const socketId = transport.opens[transport.opens.length - 1].socketId
    relay.onFrames('env_mac', socketId, [{ push: 'sessions' }])
    expect(again.closed).toBeNull()
    expect(again.sent[again.sent.length - 1]).toEqual({ push: 'sessions' })
  })

  it('a lane to a host that is down closes 4010 at once; the Mac closing its end closes 4011; the phone hanging up closes the Mac side', async () => {
    const down = make()
    down.calls.register('env_mac')
    down.calls.drop('env_mac')
    const ws0 = new FakeWs()
    down.relay.attachRelayed(ws0, principal(), 'env_mac')
    expect(ws0.sent[0]).toMatchObject({ push: 'hello', presence: { link: 'down' } })
    expect(ws0.closed).toEqual({ code: 4010, reason: 'host unreachable' })
    expect(down.transport.opens).toEqual([])

    const { ws, transport, relay } = lane()
    await tick()
    const socketId = transport.opens[0].socketId
    expect(relay.onClosed('env_mac', socketId, 'backpressure')).toEqual({ ok: true })
    expect(ws.closed).toEqual({ code: 4011, reason: 'backpressure' })
    expect(transport.closes).toEqual([])

    const second = lane()
    await tick()
    second.ws.hangUp()
    expect(second.transport.closes).toEqual([{ envId: 'env_mac', socketId: second.transport.opens[0].socketId, reason: 'client closed' }])
    expect(second.relay.laneCount()).toBe(0)
  })

  it('a notice from a known host goes to the sinks under its id; an unknown host is ignored', async () => {
    const { relay, delivered } = lane()
    const notice = { event: 'needs_you' as const, threadId: 't1', title: 'T', body: 'B', ts: 5, seq: 9 }
    expect(relay.onNotice('env_mac', notice)).toEqual({ ok: true })
    expect(relay.onNotice('env_nobody', notice)).toEqual({ ok: true })
    await tick()
    expect(delivered).toEqual([{ from: 'env_mac', notice }])
  })

})

describe('HostRelay.facadeHosts', () => {
  const p: RelayPrincipal = { keyId: 'b1', name: 'Bot', audience: 'mcp', caps: ['read', 'operate'] }

  it('lists the rows and calls the host when it is available', async () => {
    const { relay, calls, transport } = make()
    calls.register('env_mac', { name: 'Studio' })
    const hosts = relay.facadeHosts()
    expect(hosts.list().map((h) => h.name)).toEqual(['Studio'])
    expect(await hosts.call('env_mac', p, 'list_sessions', { limit: 5 })).toEqual({ ok: true, result: { fine: true } })
    expect(transport.facades).toEqual([{ envId: 'env_mac', principal: p, name: 'list_sessions', args: { limit: 5 } }])
  })

  it('applies the refusal first (asleep, unreachable), never for a locked host, and maps a drop mid-call', async () => {
    const { relay, calls, transport, now } = make()
    calls.register('env_mac', { presence: { screen: 'locked', power: 'awake', at: T0 } })
    const hosts = relay.facadeHosts()
    expect(await hosts.call('env_mac', p, 'get_session', { session: 'x' })).toEqual({ ok: true, result: { fine: true } })
    relay.onPeerPresence('env_mac', { screen: 'locked', power: 'asleep', at: T0 })
    expect(await hosts.call('env_mac', p, 'get_session', { session: 'x' })).toEqual({ ok: false, code: 'unavailable', message: 'unavailable: the Mac is asleep' })
    relay.onPeerPresence('env_mac', { screen: 'unlocked', power: 'awake', at: T0 })
    transport.facadeAnswer = () => {
      now.t = T0 + 60_000
      calls.drop('env_mac')
      return Promise.reject(new PeerOfflineError('env_mac'))
    }
    expect(await hosts.call('env_mac', p, 'get_session', { session: 'x' })).toEqual({
      ok: false,
      code: 'unavailable',
      message: 'linkDown: the Mac is unreachable since 09:15'
    })
    expect(await hosts.call('env_mac', p, 'get_session', { session: 'x' })).toEqual({
      ok: false,
      code: 'unavailable',
      message: 'unavailable: the Mac is unreachable since 09:15'
    })
    expect(await hosts.call('env_nobody', p, 'get_session', { session: 'x' })).toMatchObject({ ok: false, code: 'not_found' })
    transport.facadeAnswer = () => Promise.reject(new Error('the Mac did not answer relay.facade within 60 s'))
    calls.register('env_mac')
    expect(await hosts.call('env_mac', p, 'get_session', { session: 'x' })).toEqual({
      ok: false,
      code: 'unavailable',
      message: 'unavailable: the Mac did not answer relay.facade within 60 s'
    })
  })
})

describe('a batch archive through the relay never deletes anything (I R16-S1)', () => {
  it("drops an older client's cleanup flags before the frame goes to the Mac, and leaves every other request alone", () => {
    const batch = { id: '1', method: 'session.batch', params: { action: 'archive', ids: ['a'], cleanup: true } } as never
    expect(withoutCleanup(batch)).toEqual({ id: '1', method: 'session.batch', params: { action: 'archive', ids: ['a'] } })
    const archive = { id: '2', method: 'batch.archive', params: { masterId: 'm', which: 'done', removeResources: true } } as never
    expect(withoutCleanup(archive)).toEqual({ id: '2', method: 'batch.archive', params: { masterId: 'm', which: 'done' } })
    const other = { id: '3', method: 'session.get', params: { sessionId: 's', cleanup: true } } as never
    expect(withoutCleanup(other)).toBe(other)
    const direct = { id: '4', method: 'session.archive', params: { sessionId: 'm', archived: true, removeResources: true, confirmBatch: 'stamp' } } as const
    expect(withoutCleanup(direct)).toEqual({ id: '4', method: 'session.archive', params: { sessionId: 'm', archived: true, confirmBatch: 'stamp' } })
  })
})
