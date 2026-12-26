import { randomBytes } from 'node:crypto'
import { capabilityRefusal, type Principal } from '@shared/capabilities'
import { ClientRequestSchema, type ClientRequest, type ServerFrame, type ServerPush } from '@shared/contract'
import { softRequest } from '@shared/softEfforts'
import { REVEAL_INVALID } from '@shared/contract-work-reveal'
import { actingKind, type Caller, type HostKind, type ManagedBy } from '@shared/computerKind'
import { isManageMethod, manageRefusal } from '@shared/manage'
import { pastIdentities } from '@shared/hostNames'
import {
  RELAY_BOX_LOCAL,
  RELAY_CALL_MS,
  RELAY_CLOSE_CONTRACT,
  RELAY_CLOSE_HOST_CLOSED,
  RELAY_CLOSE_UNREACHABLE,
  RELAY_FACADE_MS,
  RELAY_HOSTS_MAX,
  RELAY_METHODS,
  RELAY_OFFER,
  linkDownText,
  relayForbidden,
  relayRefusal,
  type HostPresence,
  type MacPresence,
  type RelayFacadeResult,
  type RelayNotice,
  type RelayOpenResult,
  type RelayPrincipal,
  relayPrincipalOf
} from '@shared/contract-relay'
import { PeerCalls, PeerOfflineError } from './peerCalls'
import { managedLaneRefusal } from '../devices/managedFence'

/**
 * The box side of the relay (docs/box.md "The relay: the phone and the API
 * reach the Mac through the box"). A phone paired with this host opens
 * `/ws?ticket=…&host=<envId>`; `HostRelay.attachRelayed` composes the hello
 * under the Mac's environment id, opens a lane on the Mac over the peer link
 * (`relay.open`), runs this host's own gate on every request frame (a local
 * method or a cap the key lacks never crosses), answers the key's own
 * `remote.push.*` rows itself, refuses what the Mac's state forbids with one
 * typed line, and forwards the rest as `relay.frame`; the Mac's frames come
 * back verbatim in `relay.frames`. The table of hosts and their presence is
 * kept here (persisted as `relay.hosts`), pushed as `presence` to every
 * remote socket on a change, and read by the hello, `/api/hello` and `/mcp`.
 */

const HOSTS_KEY = 'relay.hosts'
const PERSIST_DEBOUNCE_MS = 1_000
/** How long a presence that moved nothing but `lastSeenAt` waits to be written, when no change writes it sooner. */
export const SEEN_PERSIST_MS = 10 * 60_000
/** A host down this long leaves the list: it is not coming back under this id. */
export const RELAY_STALE_MS = 14 * 24 * 60 * 60 * 1000

/** What the lane needs of the phone's socket (ws's WebSocket fits; tests pass a fake). */
export interface LaneSocket {
  readyState: number
  readonly OPEN: number
  send(text: string): void
  close(code: number, reason: string): void
  on(event: 'message', listener: (data: unknown) => void): unknown
  on(event: 'close', listener: () => void): unknown
}

export interface RelayTransport {
  online(envId: string): boolean
  open(envId: string, socketId: string, principal: RelayPrincipal): Promise<RelayOpenResult>
  frame(envId: string, socketId: string, frame: unknown): Promise<void>
  close(envId: string, socketId: string, reason: string): Promise<void>
  facade(envId: string, principal: RelayPrincipal, name: string, args: unknown): Promise<RelayFacadeResult>
}

/** PeerCalls over the link: each call a peer.call of the relay offer. */
export class PeerRelayTransport implements RelayTransport {
  constructor(
    private readonly calls: PeerCalls,
    private readonly environmentId: string
  ) {}
  online(envId: string): boolean {
    return this.calls.online(envId, RELAY_OFFER)
  }
  open(envId: string, socketId: string, principal: RelayPrincipal): Promise<RelayOpenResult> {
    return this.calls.call<RelayOpenResult>(envId, 'relay.open', { from: this.environmentId, args: { socketId, principal } }, RELAY_CALL_MS)
  }
  async frame(envId: string, socketId: string, frame: unknown): Promise<void> {
    await this.calls.call(envId, 'relay.frame', { from: this.environmentId, args: { socketId, frame } }, RELAY_CALL_MS)
  }
  async close(envId: string, socketId: string, reason: string): Promise<void> {
    await this.calls.call(envId, 'relay.close', { from: this.environmentId, args: { socketId, reason } }, RELAY_CALL_MS)
  }
  facade(envId: string, principal: RelayPrincipal, name: string, args: unknown): Promise<RelayFacadeResult> {
    return this.calls.call<RelayFacadeResult>(envId, 'relay.facade', { from: this.environmentId, args: { principal, name, arguments: args } }, RELAY_FACADE_MS)
  }
}

/** The box's view of relayed hosts for /mcp (mcp.ts): the rows, and a facade call with the refusal applied first. */
export interface RelayFacadeHosts {
  list(): HostPresence[]
  call(envId: string, principal: RelayPrincipal, name: string, args: unknown): Promise<RelayFacadeResult>
}

export interface HostRelayDeps {
  environmentId: string
  transport: RelayTransport
  calls: Pick<PeerCalls, 'onRegister' | 'onDrop' | 'info' | 'registeredIds'>
  /** `relay.hosts`: the last picture of every host, so a down one is listed across a restart. */
  store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }
  /** Every direct remote client socket of this host: the presence push (relayed lanes get it from HostRelay itself). */
  broadcast: (push: Extract<ServerPush, { push: 'presence' }>) => void
  /** A relayed lane's remote.push.* (handlers.ts handleRemote with the key as createdBy). */
  pushLocal: (req: ClientRequest, principal: Principal & { kind: 'remote' }) => Promise<unknown>
  /**
   * A relayed lane's `video.open` and `video.close`: the phone cannot reach the host it is relayed to, so this host
   * answers and brings the stream here by the publish leg; and `computer.drive` of that host's whole screen, whose
   * input goes down the streams this host holds. Unhandled, the request is refused like any unrelayed one.
   */
  video?: (req: ClientRequest, lane: { envId: string; principal: Principal & { kind: 'remote' }; connection: object; alive: () => boolean }) => Promise<{ handled: boolean; result?: unknown }>
  /** A lane closed: its streams end with it. */
  videoGone?: (connection: object) => void
  /** A notice from a host: this host's sinks with environmentId = the host's. */
  deliverNotice: (from: string, notice: RelayNotice) => Promise<void>
  contract: number
  now?: () => number
  /** The zone the refusal's `since` is written in (tests); the process zone by default. */
  timeZone?: string
  log?: (line: string) => void
}

interface Lane {
  socketId: string
  envId: string
  ws: LaneSocket
  principal: Principal & { kind: 'remote' }
  opened: boolean
  /** Requests that arrived before relay.open answered, in order. */
  queued: ClientRequest[]
  /** Request ids forwarded and not yet answered. */
  pending: Set<string>
  lastBatchSeq: number
  closed: boolean
}

export class HostRelay {
  private transport: RelayTransport
  private readonly rows = new Map<string, HostPresence>()
  private readonly lanes = new Map<string, Lane>()
  private readonly now: () => number
  private readonly log: (line: string) => void
  private persistTimer: NodeJS.Timeout | null = null
  private seenTimer: NodeJS.Timeout | null = null
  private readonly offRegister: () => void
  private readonly offDrop: () => void
  private closed = false

  constructor(private readonly deps: HostRelayDeps) {
    this.transport = deps.transport
    this.now = deps.now ?? Date.now
    this.log = deps.log ?? ((line) => console.log(`[relay] ${line}`))
    this.load()
    for (const id of deps.calls.registeredIds(RELAY_OFFER)) this.registered(id)
    // A register comes on a new link only, and the newest wins with no drop said for the one it replaces: the lanes
    // opened over that one are dead on the host, so their clients are closed here to dial again.
    this.offRegister = deps.calls.onRegister((id, offers) => {
      this.replaced(id)
      if (offers.has(RELAY_OFFER)) this.registered(id)
    })
    this.offDrop = deps.calls.onDrop((id, offers) => {
      if (offers.has(RELAY_OFFER) || this.rows.has(id)) this.dropped(id)
    })
  }

  /** Whether a lane to the host can open now: the listener's 503 when not. */
  online(envId: string): boolean {
    return this.transport.online(envId)
  }

  /** The iOS test server's seam (relayLoopback.ts): carry lanes in-process instead of over the link. */
  setTransport(transport: RelayTransport): void {
    this.transport = transport
  }

  // ── presence ─────────────────────────────────────────────────────────

  /** Every host that ever registered with the relay offer, newest registration first, at most RELAY_HOSTS_MAX. */
  hosts(): HostPresence[] {
    return [...this.rows.values()].map((row) => this.live(row))
  }

  presenceOf(envId: string): HostPresence | null {
    const row = this.rows.get(envId)
    return row ? this.live(row) : null
  }

  /** The box's say on each host's kind (devices/binding.ts, computerKind.ts `hostKind`), for words only. */
  /**
   * `mayAct` asked on the box as well as on the target (docs/agents/pc-setup.md "The giver's fence"): a lane from one
   * of his own computers reaches nothing on a computer the box binds as given or managed, or holds on an old full key,
   * whatever that computer still believes of itself. The giver's own switch is the giver's to judge.
   */
  private ownLaneRefusal(lane: Lane, method: string): string | null {
    if (!lane.principal.caps.includes('own')) return null
    const target = this.kindOf?.(lane.envId)?.kind
    return target === 'given' || target === 'managed' || target === 'admin' ? `forbidden: ${method} is not for one of his own computers there` : null
  }

  setKindOf(kindOf: (envId: string) => { kind: HostKind; managed: ManagedBy | null } | null): void {
    this.kindOf = kindOf
  }

  private kindOf: ((envId: string) => { kind: HostKind; managed: ManagedBy | null } | null) | null = null

  /** Who asks on a lane as `mayAct` reads callers (index.ts `farWho`): the giver's window, his phone, a computer by its kind. */
  setCallerOf(callerOf: (principal: Principal & { kind: 'remote' }) => Caller | null): void {
    this.callerOf = callerOf
  }

  private callerOf: ((principal: Principal & { kind: 'remote' }) => Caller | null) | null = null

  /** A lane's caller in a column that may manage: the giver's window and his phone with a full key, an `own` computer. */
  private managerOf(principal: Principal & { kind: 'remote' }): Caller | null {
    if (principal.caps.includes('own')) return 'own'
    const caller = this.callerOf?.(principal) ?? null
    return (caller === 'giver' || caller === 'phone') && principal.caps.includes('admin') ? caller : null
  }

  /** The box's word to the computer on a lane from the giver's window or his phone (RelayPrincipal.caller). */
  private farCallerOf(principal: Principal & { kind: 'remote' }): 'giver' | 'phone' | null {
    const caller = this.managerOf(principal)
    return caller === 'giver' || caller === 'phone' ? caller : null
  }

  /**
   * Plan one's manage table on the box (shared/manage.ts): a setter crosses only for a caller and a computer `mayAct`
   * pairs, in place of the key's own row, which keeps these setters on the box itself (`own`) or at the screen
   * (`local`). The giver's switch for an `own` caller is the giver's to judge.
   */
  private manageRefusal(lane: Lane, req: ClientRequest): string | null {
    const kind = this.kindOf?.(lane.envId)?.kind
    return manageRefusal(this.managerOf(lane.principal), kind ? actingKind(kind) : null, req.method as Parameters<typeof manageRefusal>[2], {
      turnedOn: true,
      self: lane.principal.provedEnv ?? null,
      params: (req as { params?: unknown }).params
    })
  }

  /** A row as read now: the link's last frame, and the kind the box holds. */
  private live(row: HostPresence): HostPresence {
    const info = this.deps.calls.info(row.environmentId)
    const kind = this.kindOf?.(row.environmentId)
    return {
      ...row,
      ...(info ? { lastSeenAt: Math.max(row.lastSeenAt ?? 0, info.lastSeenAt) } : {}),
      ...(kind ? { kind: kind.kind, ...(kind.managed ? { managed: kind.managed } : {}) } : {})
    }
  }

  /** The host's own word (the admin request peer.presence): screen, power, and that it is alive. */
  onPeerPresence(from: string, p: MacPresence): { ok: true } {
    const row = this.rows.get(from)
    if (!row) return { ok: true }
    const saver = p.saver === true
    const changed = row.screen !== p.screen || row.power !== p.power || (row.saver === true) !== saver
    // A rename (host.name.set on that computer) rides its presence.
    const renamed = !!p.name && p.name !== row.name
    const featuresMoved = JSON.stringify(row.features) !== JSON.stringify(p.features)
    if (p.name) row.name = p.name
    row.screen = p.screen
    row.power = p.power
    if (saver) row.saver = true
    else delete row.saver
    // What it takes, as it says now: absent from an older host (or one put back to an older build), which reads as old.
    if (p.features) row.features = p.features
    else delete row.features
    row.lastSeenAt = this.now()
    // Every computer says it is alive each minute: that alone waits for the next write (`seenLater`).
    if (changed || renamed || featuresMoved) this.persistLater()
    else this.seenLater()
    if (changed || renamed) {
      this.log(`${row.name} (${from}): ${p.screen}${saver ? ' (screen saver)' : ''}, ${p.power}`)
      this.broadcast()
    }
    return { ok: true }
  }

  /** A test server's seed: a row as if the host had registered (relayLoopback.ts). */
  seedForTests(envId: string, row: Omit<HostPresence, 'environmentId'>): void {
    this.place(envId, { environmentId: envId, ...row })
    this.persistLater()
    this.broadcast()
  }

  private registered(envId: string): void {
    const info = this.deps.calls.info(envId)
    const prior = this.rows.get(envId)
    const now = this.now()
    const row: HostPresence = {
      environmentId: envId,
      name: info?.name ?? prior?.name ?? 'Mac',
      ...(info?.hardware ?? prior?.hardware ? { hardware: info?.hardware ?? prior?.hardware } : {}),
      platform: info?.build?.platform ?? prior?.platform ?? 'unknown',
      link: 'up',
      since: now,
      screen: info?.presence?.screen ?? 'unknown',
      power: info?.presence?.power ?? 'awake',
      ...(info?.presence?.saver ? { saver: true } : {}),
      lastSeenAt: now,
      build: info?.build ?? prior?.build ?? null,
      // What it takes, as its register said; an older host says nothing and reads as old.
      ...(info?.presence?.features ? { features: info.presence.features } : {})
    }
    const changed = !prior || prior.link !== 'up' || prior.screen !== row.screen || prior.power !== row.power || prior.saver !== row.saver || prior.name !== row.name
    this.place(envId, row)
    this.log(`${row.name} (${envId}): link up (${row.screen}, ${row.power})`)
    this.persistLater()
    if (changed) this.broadcast()
  }

  private replaced(envId: string): void {
    for (const lane of [...this.lanes.values()]) if (lane.envId === envId) this.unreachable(lane, this.presenceOf(envId), new Error('the Mac linked again'))
  }

  private dropped(envId: string): void {
    const row = this.rows.get(envId)
    if (!row || row.link === 'down') return
    row.link = 'down'
    row.since = this.now()
    this.log(`${row.name} (${envId}): link down`)
    this.persistLater()
    this.broadcast()
    for (const lane of [...this.lanes.values()]) if (lane.envId === envId) this.unreachable(lane, row)
  }

  /** Newest registration first; the oldest row leaves past the cap, a past identity and a long-gone row at once. */
  private place(envId: string, row: HostPresence): void {
    this.rows.delete(envId)
    const rest = [...this.rows.entries()]
    this.rows.clear()
    this.rows.set(envId, row)
    for (const [id, r] of rest) this.rows.set(id, r)
    this.prune()
    while (this.rows.size > RELAY_HOSTS_MAX) {
      const last = [...this.rows.keys()].pop()
      if (last) this.rows.delete(last)
    }
  }

  /**
   * A down row is dropped when an up host of the same stamp registered after
   * it went down (the same machine under a new environment id: a data dir
   * moved, a reinstall; hostNames.ts `pastIdentities`, never by name), and
   * when it has been down past RELAY_STALE_MS. Either way the phone would
   * list a machine twice, or a dead one forever.
   */
  private prune(): void {
    const now = this.now()
    const past = pastIdentities([...this.rows.values()])
    for (const row of [...this.rows.values()]) {
      if (row.link !== 'down') continue
      if (past.has(row.environmentId) || now - row.since > RELAY_STALE_MS) this.rows.delete(row.environmentId)
    }
  }

  /** To every direct remote socket (deps.broadcast) and every relayed lane here (the box's own frame on it). */
  /** The whole list to every client: on a row's change, and when the giver sets a kind (devices.kind). */
  broadcast(): void {
    const push = { push: 'presence' as const, hosts: this.hosts() }
    this.deps.broadcast(push)
    for (const lane of this.lanes.values()) this.send(lane, push)
  }

  private load(): void {
    const raw = this.deps.store.getSetting(HOSTS_KEY)
    if (!raw) return
    try {
      const rows = JSON.parse(raw) as HostPresence[]
      if (!Array.isArray(rows)) return
      for (const row of rows.slice(0, RELAY_HOSTS_MAX)) {
        if (!row || typeof row.environmentId !== 'string') continue
        // Nothing is up before it registers again; `since` stays what it was so a down host still says since when.
        this.rows.set(row.environmentId, { ...row, link: 'down' })
      }
      this.prune()
    } catch {
      /* a corrupt row set starts empty */
    }
  }

  private persistLater(): void {
    if (this.closed) return
    if (this.persistTimer) return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      this.persist()
    }, PERSIST_DEBOUNCE_MS)
    this.persistTimer.unref?.()
  }

  /** A presence that moved nothing but `lastSeenAt`: written with the next change, at close, or after SEEN_PERSIST_MS. */
  private seenLater(): void {
    if (this.closed || this.seenTimer) return
    this.seenTimer = setTimeout(() => {
      this.seenTimer = null
      this.persistLater()
    }, SEEN_PERSIST_MS)
    this.seenTimer.unref?.()
  }

  private persist(): void {
    if (this.seenTimer) clearTimeout(this.seenTimer)
    this.seenTimer = null
    this.deps.store.setSetting(HOSTS_KEY, JSON.stringify([...this.rows.values()]))
  }

  // ── lanes ────────────────────────────────────────────────────────────

  /** A phone's socket for a host: the hello at once, then the lane on the host. */
  attachRelayed(ws: LaneSocket, principal: Principal & { kind: 'remote' }, envId: string): void {
    const socketId = `l${randomBytes(9).toString('base64url')}`
    const lane: Lane = { socketId, envId, ws, principal, opened: false, queued: [], pending: new Set(), lastBatchSeq: 0, closed: false }
    this.lanes.set(socketId, lane)
    const row = this.presenceOf(envId)
    const features = row?.features?.filter((f) => f !== 'answer.parts')
    this.send(lane, {
      push: 'hello',
      environmentId: envId,
      ...(row ? { name: row.name } : {}),
      contract: this.deps.contract,
      caps: principal.caps,
      key: { id: principal.keyId, name: principal.name },
      ...(row?.build ? { build: row.build } : {}),
      // The far host swallows its own hello (relayServe.ts SWALLOW_HELLO): what it takes is what its presence said,
      // left out when it said nothing, so a client reads an older host as old. Omit `answer.parts` as hygiene so
      // windows do not send `#parts` control lines that `onMessage` discards (non-JSON lines are not forwarded).
      ...(features ? { features } : {}),
      via: this.deps.environmentId,
      ...(row ? { presence: row } : {})
    })
    ws.on('message', (data) => void this.onMessage(lane, data))
    ws.on('close', () => {
      if (lane.closed) return
      lane.closed = true
      this.lanes.delete(socketId)
      this.deps.videoGone?.(lane)
      this.transport.close(envId, socketId, 'client closed').catch(() => {})
    })
    if (!row || row.link !== 'up') {
      this.unreachable(lane, row)
      return
    }
    this.transport
      .open(envId, socketId, relayPrincipalOf(principal, this.farCallerOf(principal)))
      .then((answer) => {
        if (lane.closed) return
        if (answer.contract !== this.deps.contract) {
          this.log(`${envId}: lane ${socketId} speaks contract ${answer.contract}, this host ${this.deps.contract}`)
          // What waited for the open never left the box: a plain refusal that frees his press, before the close (R1-S10).
          for (const r of lane.queued.splice(0)) this.send(lane, { id: r.id, ok: false, error: 'unavailable: the Mac runs another version of Docket' })
          this.end(lane, RELAY_CLOSE_CONTRACT, 'contract')
          return
        }
        lane.opened = true
        const queued = lane.queued.splice(0)
        for (const req of queued) this.forward(lane, req)
      })
      .catch((err: unknown) => {
        if (lane.closed) return
        this.log(`${envId}: lane ${socketId} did not open (${err instanceof Error ? err.message : String(err)})`)
        this.unreachable(lane, this.presenceOf(envId), err)
      })
  }

  /** Frames the host's attach() sent on a lane, verbatim to the phone. */
  onFrames(from: string, socketId: string, frames: unknown[], batchSeq?: number): { ok: true } {
    const lane = this.lanes.get(socketId)
    if (!lane || lane.envId !== from) throw new Error(`unknown socket ${socketId}`)
    // The sender waits for each batch's ACK before starting the next one.
    if (batchSeq !== undefined && batchSeq <= lane.lastBatchSeq) return { ok: true }
    for (const frame of frames) {
      // A host that reads `relay.rawFrames` sends each frame's text as its attach wrote it: on as it is, never parsed
      // and written again here. An older host's frames are objects.
      const raw = typeof frame === 'string'
      const id = raw ? frameIdOf(frame) : (frame as { id?: unknown })?.id
      if (typeof id === 'string') lane.pending.delete(id)
      if (lane.ws.readyState === lane.ws.OPEN) lane.ws.send(raw ? frame : JSON.stringify(frame))
    }
    if (batchSeq !== undefined) lane.lastBatchSeq = batchSeq
    return { ok: true }
  }

  /** The host closed its end of a lane (backpressure, shutdown). */
  onClosed(from: string, socketId: string, reason: string): { ok: true } {
    const lane = this.lanes.get(socketId)
    if (lane && lane.envId === from) this.end(lane, RELAY_CLOSE_HOST_CLOSED, reason.slice(0, 120))
    return { ok: true }
  }

  /** A notice from a host: this host's own sinks, with the host's id. */
  onNotice(from: string, notice: RelayNotice): { ok: true } {
    if (!this.rows.has(from)) return { ok: true }
    void this.deps.deliverNotice(from, notice).catch((err: unknown) =>
      this.log(`${from}: notice not delivered (${err instanceof Error ? err.message : String(err)})`)
    )
    return { ok: true }
  }

  laneCount(): number {
    return this.lanes.size
  }

  private async onMessage(lane: Lane, data: unknown): Promise<void> {
    let raw: unknown
    try {
      raw = JSON.parse(String(data))
    } catch {
      return
    }
    const parsed = ClientRequestSchema.safeParse(softRequest(raw))
    if (!parsed.success) {
      const id = (raw as { id?: string })?.id
      if (id) this.send(lane, { id, ok: false, error: (raw as { method?: unknown })?.method === 'work.reveal' ? REVEAL_INVALID : `bad request: ${parsed.error.message}` })
      return
    }
    const req = parsed.data
    const refused = (isManageMethod(req.method) ? this.manageRefusal(lane, req) : capabilityRefusal(lane.principal.caps, req)) ?? this.ownLaneRefusal(lane, req.method)
    if (refused) return this.send(lane, { id: req.id, ok: false, error: refused })
    if ((RELAY_BOX_LOCAL as readonly string[]).includes(req.method)) {
      if (req.method === 'remote.push.activity') return this.send(lane, { id: req.id, ok: true, result: null })
      try {
        return this.send(lane, { id: req.id, ok: true, result: await this.deps.pushLocal(req, lane.principal) })
      } catch (err) {
        return this.send(lane, { id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) })
      }
    }
    // a whole screen's Take over is the box's to carry too: it holds the streams his input goes down (video/screenWheel.ts)
    if (this.deps.video && (req.method === 'video.open' || req.method === 'video.close' || req.method === 'computer.drive')) {
      try {
        const answer = await this.deps.video(req, { envId: lane.envId, principal: lane.principal, connection: lane, alive: () => !lane.closed })
        if (answer.handled) return this.send(lane, { id: req.id, ok: true, result: answer.result })
      } catch (err) {
        return this.send(lane, { id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) })
      }
    }
    const relayNeed = RELAY_METHODS[req.method]
    if (!relayNeed) return this.send(lane, { id: req.id, ok: false, error: relayForbidden(req.method) })
    // A managed computer takes no order from afar and gives no file away (devices/managedFence.ts); it says so again itself.
    const kind = this.kindOf?.(lane.envId)
    const fenced = kind?.kind === 'managed' ? managedLaneRefusal(req.method, kind.managed) : null
    if (fenced) return this.send(lane, { id: req.id, ok: false, error: fenced })
    const row = this.presenceOf(lane.envId)
    const refusal = row ? relayRefusal(row, relayNeed, this.now(), this.deps.timeZone) : `unavailable: the Mac is unreachable`
    if (refusal) return this.send(lane, { id: req.id, ok: false, error: refusal })
    if (!lane.opened) {
      lane.queued.push(req)
      return
    }
    this.forward(lane, req)
  }

  private forward(lane: Lane, raw: ClientRequest): void {
    const req = withoutCleanup(raw)
    lane.pending.add(req.id)
    this.transport.frame(lane.envId, lane.socketId, req).catch((err: unknown) => {
      if (!lane.pending.delete(req.id)) return
      // Every failed hand-off leaves the frame's fate unknown (a 30-second deadline, the box's service closing, no
      // presence row): it may have reached the Mac and run. Each is `linkDown:`, so the phone checks rather than
      // believes; the Mac's own answers come back through the frame, never this catch.
      const row = this.presenceOf(lane.envId)
      const error = err instanceof PeerOfflineError && row ? linkDownText(row, this.now(), this.deps.timeZone) : `linkDown: ${err instanceof Error ? err.message : String(err)}`
      this.send(lane, { id: req.id, ok: false, error })
    })
  }

  /** The link is gone (or never was): fail what waits with linkDown, then close 4010. */
  private unreachable(lane: Lane, row: HostPresence | null, cause?: unknown): void {
    const since = row?.since ?? this.now()
    const text =
      cause && !(cause instanceof PeerOfflineError) && cause instanceof Error
        ? `linkDown: ${cause.message}`
        : linkDownText({ since }, this.now(), this.deps.timeZone)
    // A request the box tried to forward may have reached the Mac: linkDown, so the phone checks. One still queued for
    // an open that never came never left the box: unavailable, a plain refusal that frees his press (J R32-S1).
    for (const id of lane.pending) this.send(lane, { id, ok: false, error: text })
    for (const r of lane.queued) this.send(lane, { id: r.id, ok: false, error: 'unavailable: the Mac is unreachable' })
    lane.pending.clear()
    lane.queued.length = 0
    this.end(lane, RELAY_CLOSE_UNREACHABLE, 'host unreachable')
  }

  private end(lane: Lane, code: number, reason: string): void {
    if (lane.closed) return
    lane.closed = true
    this.lanes.delete(lane.socketId)
    this.deps.videoGone?.(lane)
    try {
      lane.ws.close(code, reason)
    } catch {
      /* already closing */
    }
    if (lane.opened && code !== RELAY_CLOSE_UNREACHABLE && code !== RELAY_CLOSE_HOST_CLOSED)
      this.transport.close(lane.envId, lane.socketId, reason).catch(() => {})
  }

  private send(lane: Lane, frame: ServerFrame): void {
    if (lane.ws.readyState !== lane.ws.OPEN) return
    lane.ws.send(JSON.stringify(frame))
  }

  // ── mcp ──────────────────────────────────────────────────────────────

  facadeHosts(): RelayFacadeHosts {
    return {
      list: () => this.hosts(),
      call: async (envId, principal, name, args) => {
        const row = this.presenceOf(envId)
        if (!row) return { ok: false, code: 'not_found', message: `no host "${envId}" is known here; list_projects names the hosts` }
        const refusal = relayRefusal(row, 'link', this.now(), this.deps.timeZone)
        if (refusal) return { ok: false, code: 'unavailable', message: refusal }
        try {
          return await this.transport.facade(envId, principal, name, args)
        } catch (err) {
          const current = this.presenceOf(envId) ?? row
          if (err instanceof PeerOfflineError) return { ok: false, code: 'unavailable', message: linkDownText(current, this.now(), this.deps.timeZone) }
          return { ok: false, code: 'unavailable', message: `unavailable: ${err instanceof Error ? err.message : String(err)}` }
        }
      }
    }
  }

  close(): void {
    this.closed = true
    this.offRegister()
    this.offDrop()
    if (this.persistTimer || this.seenTimer) {
      if (this.persistTimer) clearTimeout(this.persistTimer)
      this.persistTimer = null
      this.persist()
    }
    for (const lane of [...this.lanes.values()]) this.end(lane, RELAY_CLOSE_HOST_CLOSED, 'server closing')
  }
}

/**
 * The answer id of a frame's text, read with no parse where the text leads with it (wire.ts frameJson writes an
 * answer's `id` first); a push answers nothing; any other text is parsed for its `id`.
 */
export function frameIdOf(text: string): string | undefined {
  if (text.startsWith('{"push":')) return undefined
  const lead = /^\{"id":("(?:[^"\\]|\\.)*")/.exec(text)
  try {
    const id: unknown = lead ? JSON.parse(lead[1]!) : (JSON.parse(text) as { id?: unknown } | null)?.id
    return typeof id === 'string' ? id : undefined
  } catch {
    return undefined
  }
}

/** A batch archive never deletes anything (I R15): an older client's cleanup flags (`session.batch` `cleanup`,
 *  `batch.archive` and `session.archive` `removeResources`) are dropped here, so an older Mac behind this relay archives and removes
 *  nothing (I R16-S1). */
export function withoutCleanup(req: ClientRequest): ClientRequest {
  if (req.method !== 'session.batch' && req.method !== 'batch.archive' && req.method !== 'session.archive') return req
  const params = req.params as Record<string, unknown> | undefined
  if (!params || !('cleanup' in params || 'removeResources' in params)) return req
  const { cleanup: _cleanup, removeResources: _remove, ...rest } = params
  return { ...req, params: rest } as ClientRequest
}
