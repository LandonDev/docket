import { randomBytes } from 'node:crypto'
import type { ServerFrame } from '@shared/contract'
import { PEER_CHUNK_CHARS, PEER_MAX_CHUNKS, type MacBridgePush } from '@shared/contract-macbridge'
import type { MacPeerMethod } from '@shared/contract-macjobs'
import type { MacPresence } from '@shared/contract-relay'
import type { BuildFacts } from '@shared/deployDrift'
import type { IdentityShared } from '@shared/hardware'
import type { HostFacts } from '@shared/hostFacts'
import { IDENTITY_TWIN, type PeerIdentities, type Sighting } from './peerIdentity'
import { ProgressOrder, progressSender, type ProgressFrame } from './peerStreams'

/**
 * Reverse RPC over the peer link (docs/box.md "The Mac bridge"). The Mac's
 * main process holds a socket open to the box's /ws (remote/peers.ts); the
 * box cannot dial the Mac, so the box asks over that same socket:
 *
 *   Mac → box  peer.register { from, offers, home? } the socket becomes the Mac's
 *   box → Mac  { push: 'peer.call', callId, method, params, deadlineMs }
 *   Mac → box  peer.progress { callId, seq, chunk }  × n, while it runs (mac.run; peerStreams.ts)
 *   Mac → box  peer.chunk { callId, index, data }    × n, when the reply is long
 *   Mac → box  peer.reply { callId, ok, result | error, chunks?, away? }
 *
 * A reply is taken only from the socket the call went out on. Every call has
 * its own deadline (a command may run for minutes), and a socket that closes
 * fails its calls at once. The box side is `PeerCalls`; the Mac side is
 * `replyOverLink` and `servePeerCall`, which speak through PeerLink.request.
 */

/** One socket that registered: the connection the attach() loop numbered, and how to send on it. */
export interface PeerSocket {
  connection: number
  /** The remote key it authenticated with, for the log line. */
  keyId: string | null
  /** That key's name ("Landon Mac"): what this host calls the peer, which it never saved as an environment. */
  keyName?: string | null
  send: (frame: ServerFrame) => void
  /** The socket's unsent bytes (a forwarded port pauses its reads while they pile up). */
  buffered?: () => number
  /** Whether the far end answers a ping within `withinMs`; absent, the socket counts as dead (register's twin check). */
  alive?: (withinMs: number) => Promise<boolean>
  /** Close the socket from this end (a registration the same machine replaced, while the box enforces identities). */
  close?: () => void
}

/** How long a socket has to answer the ping that tells a live twin from the dead socket a wake leaves behind. */
export const TWIN_PING_MS = 2_000

interface Registration {
  hasReleaseCheckout?: boolean
  /** a "Developer ID Application" identity is in its Keychain (macPublish.ts `canSign`); absent from an older Mac */
  canSign?: boolean
  socket: PeerSocket
  offers: Set<string>
  /** The Mac's home directory, as it said in peer.register (an older Mac says nothing). */
  home?: string
  /** The host's hostname, build and presence as it said in peer.register (the relay's host row; an older host says nothing). */
  name?: string
  build?: BuildFacts
  presence?: MacPresence
  /** The machine's stamp as it said in peer.register (remote/peerIdentity.ts; an older host says none). */
  hardware?: string
  at: number
  /** The last frame this socket carried (register, presence, reply, chunk, progress). */
  lastSeenAt: number
}

/** What the box knows of a registered peer besides its socket (remote/relay.ts reads it). */
export interface PeerInfo {
  hasReleaseCheckout?: boolean
  /** a "Developer ID Application" identity is in its Keychain (macPublish.ts `canSign`); absent from an older Mac */
  canSign?: boolean
  name: string | null
  /** The machine's stamp as it said in peer.register; null from an older host. */
  hardware: string | null
  build: BuildFacts | null
  presence: MacPresence | null
  at: number
  lastSeenAt: number
}

/** peer.register's params. */
export interface PeerRegisterParams {
  hasReleaseCheckout?: boolean
  /** a "Developer ID Application" identity is in its Keychain (macPublish.ts `canSign`); absent from an older Mac */
  canSign?: boolean
  from: string
  offers: string[]
  home?: string
  name?: string
  build?: BuildFacts
  presence?: MacPresence
  /** A device key's proof (devices/given.ts makes it; the box checks it before it registers the socket). */
  proof?: string
  /** The machine it runs on (src/main/hardwareId.ts): its stamp, whether that is a fresh read, and its model. */
  hardware?: string
  hardwareUnverified?: true
  model?: string
  /** The signed bundle's version, which a code-only update never changes (`build` is the code that runs). */
  bundle?: string
  /** Every part of its facts (hostFacts.ts); peer.presence then carries the parts that moved. */
  facts?: HostFacts
}

/** peer.register's answer: this host's id, and the other computer under the caller's id while there is one. */
export interface PeerRegisterResult {
  environmentId: string
  identity?: IdentityShared
}

/** Down a registered socket when another machine registers under its id (remote/peerIdentity.ts). */
export const PEER_IDENTITY_PUSH = 'peer.identity'

interface PendingCall {
  envId: string
  method: string
  connection: number
  chunks: (string | undefined)[]
  /** peer.progress frames, handed on in seq order (absent: the caller did not ask for them). */
  progress?: ProgressOrder
  /** The reply said the Mac allowed the call because the person is away. */
  onAway?: () => void
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout
}

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
  a.size === b.size && [...a].every((x) => b.has(x))

/** The far host answered, and its answer was an error: a refusal it made, never a call lost on the way. */
export class PeerRefusal extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PeerRefusal'
  }
}

export class PeerOfflineError extends Error {
  constructor(envId: string) {
    super(`Mac offline: ${envId} has no live link to this host`)
    this.name = 'PeerOfflineError'
  }
}

/** The call was sent and no answer came within its deadline: the outcome there is unknown, not refused — a dispatched Work file change keeps its record under the op id it sent (Sol R16-S1). */
export class PeerAnswerLost extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PeerAnswerLost'
  }
}

/**
 * The socket closed with the call already out (Sol R17-S1): still the host gone offline for every reader of
 * `PeerOfflineError` (the relay, the bridge, archive), and also an answer lost — the far side may have done the work.
 * A host that was offline before the call goes out stays a plain `PeerOfflineError`.
 */
export class PeerCallDropped extends PeerOfflineError {
  readonly answerLost = true
  constructor(envId: string, message?: string) {
    super(envId)
    if (message) this.message = message
    // Its name and its "offline" words stay the offline error's: readers that match either (copies.ts's save retry
    // and Keep Both) still see a drop; only a reader that asks `answerLost` learns the call was out (E R18-S1).
  }
}

/** Whether a peer call's error means it went out and no answer came: the deadline, or the socket closing under it. */
export const answerLost = (err: unknown): boolean => err instanceof PeerAnswerLost || err instanceof PeerCallDropped

export class PeerCalls {
  private readonly registered = new Map<string, Registration>()
  private readonly calls = new Map<string, PendingCall>()
  private readonly registerListeners = new Set<(envId: string, offers: ReadonlySet<string>) => void>()
  private readonly dropListeners = new Set<(envId: string, offers: ReadonlySet<string>) => void>()
  private readonly offersListeners = new Set<(envId: string, offers: ReadonlySet<string>) => void>()
  /** Whether calls may route to a host: a given computer's only while its binding is live (devices/binding.ts `mayRoute`). */
  private routable: (envId: string) => boolean = () => true
  /** The managed fence (devices/managedFence.ts): a call refused before it is sent, in words. */
  private callFence: (envId: string, method: string, params: unknown) => string | null = () => null
  /** Which machine each id belongs to (remote/peerIdentity.ts); absent, nothing is kept or said. */
  private identities: PeerIdentities | null = null
  /** Sockets whose registration waits on the twin ping; `gone` once the socket closed under it. */
  private readonly judging = new Map<number, { gone: boolean; done: Promise<void> }>()

  constructor(
    readonly environmentId: string,
    private readonly log: (line: string) => void = (line) => console.log(`[peer-calls] ${line}`)
  ) {}

  /**
   * peer.register: the latest socket under an environment id wins. The machine it names is kept and compared
   * (remote/peerIdentity.ts): the caller hears of another machine under its id in the answer, and a socket this one
   * replaces hears of it in a push.
   *
   * While the box enforces identities (`peers.identity.enforce`; off, none of this runs and the answer is never a
   * promise): another machine under a held id is refused, as is a registration with no stamp once the id holds one.
   * The same machine on a new socket wins and its old socket is closed, since a computer that wakes leaves a dead
   * one behind; only an old socket that still answers a ping makes the new one a twin, which is refused. That ping
   * is the one wait here; the socket's later calls wait behind its registration in the server's own handler.
   */
  register(socket: PeerSocket, params: PeerRegisterParams): PeerRegisterResult | Promise<PeerRegisterResult> {
    const waiting = this.judging.get(socket.connection)
    if (waiting) return waiting.done.then(() => this.register(socket, params))
    const prior = this.registered.get(params.from)
    const said = { ...params, name: params.name ?? socket.keyName ?? undefined }
    const refusal = this.identities?.refusal(params.from, said) ?? null
    if (refusal) {
      // The computer turned away is still noted, and the holder's live socket still hears of it.
      const now = Date.now()
      this.tellPrior(prior, socket, this.identities?.seen(params.from, said, now), now)
      this.log(`${params.from} refused (key ${socket.keyId ?? 'local'}): ${refusal}`)
      throw new Error(refusal)
    }
    const enforcing = this.identities?.enforcing() === true
    if (enforcing && prior && prior.socket.connection !== socket.connection && params.hardware && prior.hardware === params.hardware) {
      const judging = { gone: false, done: Promise.resolve() }
      const answer = this.twinOrAdmit(socket, params, prior, judging).finally(() => this.judging.delete(socket.connection))
      judging.done = answer.then(
        () => undefined,
        () => undefined
      )
      this.judging.set(socket.connection, judging)
      return answer
    }
    return this.admit(socket, params, prior, enforcing)
  }

  /** The same machine registers on a second socket: a twin when the first still answers, else the newest wins. */
  private async twinOrAdmit(socket: PeerSocket, params: PeerRegisterParams, prior: Registration, judging: { gone: boolean }): Promise<PeerRegisterResult> {
    const alive = await (prior.socket.alive?.(TWIN_PING_MS) ?? Promise.resolve(false)).catch(() => false)
    if (judging.gone) throw new Error('the link closed before it registered')
    const now = this.registered.get(params.from)
    if (alive && now?.socket.connection === prior.socket.connection) {
      this.log(`${params.from} refused on a second link (key ${socket.keyId ?? 'local'}): its first link still answers`)
      throw new Error(`${IDENTITY_TWIN}: this computer is already linked as ${params.from}, on a link that still answers. Two copies of Docket on one computer cannot share an identity.`)
    }
    return this.admit(socket, params, now, true)
  }

  /** The socket becomes `params.from`'s. `closePrior`: the box enforces identities, so the socket it replaces is closed. */
  private admit(socket: PeerSocket, params: PeerRegisterParams, prior: Registration | undefined, closePrior: boolean): PeerRegisterResult {
    const now = Date.now()
    this.registered.set(params.from, {
      socket,
      offers: new Set(params.offers),
      hasReleaseCheckout: params.hasReleaseCheckout,
      canSign: params.canSign,
      ...(params.home ? { home: params.home } : {}),
      ...(params.name ? { name: params.name } : {}),
      ...(params.build ? { build: params.build } : {}),
      ...(params.presence ? { presence: params.presence } : {}),
      ...(params.hardware ? { hardware: params.hardware } : {}),
      at: now,
      lastSeenAt: now
    })
    const sighting = this.identities?.seen(params.from, { ...params, name: params.name ?? socket.keyName ?? undefined }, now)
    const identity = sighting && sighting.kind !== 'unknown' ? this.identities?.sharedFor(params.from, sighting.machine.stamp, now) : null
    this.tellPrior(prior, socket, sighting, now)
    if (prior?.socket.connection !== socket.connection) {
      this.log(
        `${params.from} registered (offers ${params.offers.join(',') || 'none'}, key ${socket.keyId ?? 'local'})`
      )
      const offers = new Set(params.offers)
      for (const l of this.registerListeners) l(params.from, offers)
    }
    const offers = new Set(params.offers)
    if (!sameSet(prior?.offers ?? new Set(), offers)) for (const l of this.offersListeners) l(params.from, offers)
    if (closePrior && prior && prior.socket.connection !== socket.connection) {
      try {
        prior.socket.close?.()
      } catch {
        /* already closed */
      }
    }
    return { environmentId: this.environmentId, ...(identity ? { identity } : {}) }
  }

  /** The socket registered under the id belongs to another machine than the one registering now: it is told who that is. */
  private tellPrior(prior: Registration | undefined, socket: PeerSocket, sighting: Sighting | undefined, now: number): void {
    if (!sighting || sighting.kind === 'unknown' || !prior || prior.socket.connection === socket.connection || !prior.hardware || prior.hardware === sighting.machine.stamp) return
    try {
      prior.socket.send({ push: PEER_IDENTITY_PUSH, from: this.environmentId, shared: { name: sighting.machine.name, model: sighting.machine.model, at: now } })
    } catch {
      /* a socket already gone hears it when it registers again */
    }
  }

  /** Where the machine behind each id is kept and compared (remote/peerIdentity.ts). */
  setIdentities(identities: PeerIdentities): void {
    this.identities = identities
  }

  /**
   * A peer registered with a different set of offers than the one it
   * replaces, on the same socket or a new one (a first registration counts
   * against none): the Mac turned computer use on or off for this host.
   */
  onOffers(listener: (envId: string, offers: ReadonlySet<string>) => void): () => void {
    this.offersListeners.add(listener)
    return () => this.offersListeners.delete(listener)
  }

  /** What a registered peer offers, while it is registered. */
  offersOf(envId: string): ReadonlySet<string> | null {
    return this.registered.get(envId)?.offers ?? null
  }

  /** A peer (re)registered on a new socket: what was waiting on it may go now. */
  onRegister(listener: (envId: string, offers: ReadonlySet<string>) => void): () => void {
    this.registerListeners.add(listener)
    return () => this.registerListeners.delete(listener)
  }

  /** The box's say on which hosts calls may reach (devices/binding.ts): a retired or removing computer is offline to every caller. */
  setRoutable(routable: (envId: string) => boolean): void {
    this.routable = routable
  }

  /** What a computer's kind refuses to be sent (devices/managedFence.ts `managedCallRefusal`). */
  setCallFence(fence: (envId: string, method: string, params: unknown) => string | null): void {
    this.callFence = fence
  }

  /** A key went into farewell or was revoked: every registration on its sockets goes, and their calls fail now. */
  dropKey(keyId: string): void {
    const connections = new Set([...this.registered.values()].filter((r) => r.socket.keyId === keyId).map((r) => r.socket.connection))
    for (const connection of connections) this.drop(connection)
  }

  /** A peer's socket closed and its registration went with it. */
  onDrop(listener: (envId: string, offers: ReadonlySet<string>) => void): () => void {
    this.dropListeners.add(listener)
    return () => this.dropListeners.delete(listener)
  }

  /** The socket closed: its registrations go, and every call still out on it fails now. */
  drop(connection: number): void {
    const judging = this.judging.get(connection)
    if (judging) judging.gone = true
    for (const [envId, reg] of this.registered) {
      if (reg.socket.connection !== connection) continue
      this.registered.delete(envId)
      this.log(`${envId} went offline`)
      for (const l of this.dropListeners) l(envId, reg.offers)
    }
    for (const [callId, call] of this.calls) {
      if (call.connection !== connection) continue
      // The call was out: the host gone offline for every old reader, and an answer lost (Sol R17-S1).
      this.settle(callId, call, new PeerCallDropped(call.envId))
    }
  }

  online(envId: string, offer?: string): boolean {
    if (!this.routable(envId)) return false
    const reg = this.registered.get(envId)
    return !!reg && (!offer || reg.offers.has(offer))
  }

  /** The home directory a registered peer named, while it is registered. */
  homeOf(envId: string): string | null {
    return this.registered.get(envId)?.home ?? null
  }

  /** What a registered peer said of itself and when it was last heard; null while it is not registered. */
  info(envId: string): PeerInfo | null {
    const reg = this.registered.get(envId)
    if (!reg) return null
    return { hasReleaseCheckout: reg.hasReleaseCheckout, canSign: reg.canSign, name: reg.name ?? null, hardware: reg.hardware ?? null, build: reg.build ?? null, presence: reg.presence ?? null, at: reg.at, lastSeenAt: reg.lastSeenAt }
  }

  /** A registered Mac answered a publish that its Keychain holds no signing identity (remote/peerPublish.ts): what
   *  it said when it registered is stale, and it is not chosen again until it registers with another answer. */
  cannotSign(envId: string): void {
    const reg = this.registered.get(envId)
    if (reg) reg.canSign = false
  }

  /** A frame arrived on a registered socket (the attach loop calls it for peer.presence too): the peer is alive. */
  touch(connection: number, presence?: MacPresence): void {
    const now = Date.now()
    for (const reg of this.registered.values()) {
      if (reg.socket.connection !== connection) continue
      reg.lastSeenAt = now
      if (presence) reg.presence = presence
      // A rename (host.name.set) rides the next presence: the row's name follows it.
      if (presence?.name) reg.name = presence.name
    }
  }

  /** The key an env id is registered under now: undefined while it is not registered, null for this host's own socket. */
  registrantOf(envId: string): string | null | undefined {
    const reg = this.registered.get(envId)
    return reg ? reg.socket.keyId : undefined
  }

  /** The stamp an env id's live registration sent: undefined while it is not registered, null when it sent none. */
  hardwareOf(envId: string): string | null | undefined {
    const reg = this.registered.get(envId)
    return reg ? (reg.hardware ?? null) : undefined
  }

  registeredIds(offer?: string): string[] {
    return [...this.registered.entries()]
      .filter(([id, r]) => (!offer || r.offers.has(offer)) && this.routable(id))
      .map(([id]) => id)
  }

  pendingCount(): number {
    return this.calls.size
  }

  /** One frame down every registered peer's socket. */
  notify(frame: ServerFrame): void {
    for (const reg of this.registered.values()) {
      try {
        reg.socket.send(frame)
      } catch {
        /* a closing socket: drop() follows */
      }
    }
  }

  /** A call id the caller may name ahead (opts.callId), so it can cancel the call on the Mac by it. */
  static newCallId(): string {
    return `c${randomBytes(9).toString('base64url')}`
  }

  /** Ask a registered peer; rejects with PeerOfflineError when none, or on the deadline. `onAway` hears a reply's away mark, before the call settles. */
  call<T = unknown>(
    envId: string,
    method: MacPeerMethod,
    params: Extract<MacBridgePush, { push: 'peer.call' }>['params'],
    deadlineMs: number,
    opts: { onProgress?: (frame: ProgressFrame) => void; callId?: string; onAway?: () => void } = {}
  ): Promise<T> {
    const reg = this.registered.get(envId)
    if (!reg || !this.routable(envId)) return Promise.reject(new PeerOfflineError(envId))
    const fenced = this.callFence(envId, method, params)
    if (fenced) return Promise.reject(new Error(fenced))
    const callId = opts.callId ?? PeerCalls.newCallId()
    if (this.calls.has(callId)) return Promise.reject(new Error(`call ${callId} is already out`))
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        const call = this.calls.get(callId)
        if (call)
          this.settle(
            callId,
            call,
            new PeerAnswerLost(`the Mac did not answer ${method} within ${Math.round(deadlineMs / 1000)} s`)
          )
      }, deadlineMs)
      timer.unref()
      this.calls.set(callId, {
        envId,
        method,
        connection: reg.socket.connection,
        chunks: [],
        ...(opts.onProgress ? { progress: new ProgressOrder(opts.onProgress) } : {}),
        ...(opts.onAway ? { onAway: opts.onAway } : {}),
        resolve: resolve as (value: unknown) => void,
        reject,
        timer
      })
      reg.socket.send({ push: 'peer.call', callId, method, params, deadlineMs })
    })
  }

  /**
   * Give up on a call from this side (the thread paused or stopped; macPause.ts):
   * it fails now with `reason`, and the Mac's reply, if one still comes, is
   * dropped as unknown. False when the call already settled.
   */
  cancel(callId: string, reason: string): boolean {
    const call = this.calls.get(callId)
    if (!call) return false
    this.settle(callId, call, new Error(reason))
    return true
  }

  private settle(callId: string, call: PendingCall, outcome: Error | { value: unknown }): void {
    this.calls.delete(callId)
    clearTimeout(call.timer)
    if (outcome instanceof Error) call.reject(outcome)
    else call.resolve(outcome.value)
  }

  /** The call a frame names, only when it came from the socket the call went out on. */
  private own(connection: number, callId: string): PendingCall {
    const call = this.calls.get(callId)
    if (!call || call.connection !== connection) throw new Error('unknown or expired call')
    return call
  }

  chunk(connection: number, params: { callId: string; index: number; data: string }): { ok: true } {
    this.touch(connection)
    const call = this.own(connection, params.callId)
    if (params.index >= PEER_MAX_CHUNKS) throw new Error('too many chunks')
    call.chunks[params.index] = params.data
    return { ok: true }
  }

  reply(
    connection: number,
    params: { callId: string; ok: boolean; result?: unknown; error?: string; chunks?: number; away?: true }
  ): { ok: true } {
    this.touch(connection)
    const call = this.own(connection, params.callId)
    if (params.away) call.onAway?.()
    if (!params.ok) {
      this.settle(
        params.callId,
        call,
        new PeerRefusal(params.error || `${call.method} failed on the Mac`)
      )
      return { ok: true }
    }
    if (params.chunks === undefined) {
      this.settle(params.callId, call, { value: params.result ?? null })
      return { ok: true }
    }
    const parts = call.chunks.slice(0, params.chunks)
    if (
      parts.length !== params.chunks ||
      parts.some((p) => p === undefined) ||
      call.chunks.length > params.chunks
    ) {
      this.settle(params.callId, call, new Error(`${call.method}: the reply arrived incomplete`))
      return { ok: true }
    }
    try {
      this.settle(params.callId, call, { value: JSON.parse(parts.join('')) })
    } catch {
      this.settle(params.callId, call, new Error(`${call.method}: the reply did not parse`))
    }
    return { ok: true }
  }

  /**
   * peer.progress: a running call's output so far. A frame for a call that
   * already settled (or never was) is dropped quietly, since the reply can
   * overtake nothing but a late frame can follow it; a frame for a live call
   * from any socket but the one the call went out on is refused.
   */
  progress(
    connection: number,
    params: { callId: string; seq: number; chunk: string; skipped?: number }
  ): { ok: true } {
    this.touch(connection)
    const call = this.calls.get(params.callId)
    if (!call) return { ok: true }
    if (call.connection !== connection)
      throw new Error('forbidden: progress for a call this socket does not carry')
    call.progress?.take({ seq: params.seq, chunk: params.chunk, skipped: params.skipped ?? 0 })
    return { ok: true }
  }

  /** Every pending call fails; registrations go. */
  close(): void {
    for (const [callId, call] of this.calls) this.settle(callId, call, new Error('server closing'))
    this.registered.clear()
  }

  /** The connection a peer registered on, for a stage only that socket may pull (macWriteStage.ts). */
  connectionOf(envId: string): number | null {
    return this.registered.get(envId)?.socket.connection ?? null
  }

  /** What a registered peer is called here: the name of the key its socket authenticated with, while it is registered. */
  nameOf(envId: string): string | null {
    return this.registered.get(envId)?.socket.keyName ?? null
  }

  /** The environment a socket registered as, while it is registered: the caller of a thread.* request on it (remote/crossHostThreads.ts). */
  environmentOf(connection: number): string | null {
    for (const [envId, reg] of this.registered) if (reg.socket.connection === connection) return envId
    return null
  }

  /** A registered peer's unsent bytes; 0 when unknown. */
  buffered(envId: string): number {
    return this.registered.get(envId)?.socket.buffered?.() ?? 0
  }

  /** One frame down a registered peer's socket; false when it is not registered. */
  push(envId: string, frame: ServerFrame): boolean {
    const reg = this.registered.get(envId)
    if (!reg || !this.routable(envId)) return false
    try {
      reg.socket.send(frame)
      return true
    } catch {
      return false
    }
  }
}

/** The peer.* requests on the box. Remote principals only: the box's own loopback never registers as a Mac. */
export function handlePeerRequest(
  calls: PeerCalls,
  socket: PeerSocket & { remote: boolean },
  req:
    | { method: 'peer.register'; params: PeerRegisterParams }
    | {
        method: 'peer.reply'
        params: { callId: string; ok: boolean; result?: unknown; error?: string; chunks?: number; away?: true }
      }
    | { method: 'peer.chunk'; params: { callId: string; index: number; data: string } }
    | {
        method: 'peer.progress'
        params: { callId: string; seq: number; chunk: string; skipped?: number }
      }
): unknown {
  if (!socket.remote) throw new Error(`forbidden: ${req.method} is for another host's main process`)
  switch (req.method) {
    case 'peer.register':
      return calls.register(socket, req.params)
    case 'peer.reply':
      return calls.reply(socket.connection, req.params)
    case 'peer.chunk':
      return calls.chunk(socket.connection, req.params)
    case 'peer.progress':
      return calls.progress(socket.connection, req.params)
  }
}

// ── the Mac side: answering a call over PeerLink.request ─────────────

export interface LinkRequestOptions {
  timeoutMs?: number
  /** The result JSON already encoded by replyOverLink to measure its size. */
  encodedResult?: string
}

export type LinkRequest = (method: string, params?: unknown, opts?: LinkRequestOptions) => Promise<unknown>

/** Chunks of one reply out at once, unacknowledged. */
export const PEER_CHUNK_WINDOW = 2

/** Send one call's outcome; a result whose JSON passes PEER_CHUNK_CHARS goes as chunks first. */
export async function replyOverLink(
  request: LinkRequest,
  callId: string,
  outcome: ({ ok: true; result: unknown } | { ok: false; error: string }) & { away?: boolean },
  chunkChars: number = PEER_CHUNK_CHARS
): Promise<void> {
  const away = outcome.away ? { away: true as const } : {}
  if (!outcome.ok) {
    await request('peer.reply', { callId, ok: false, error: outcome.error.slice(0, 4_000), ...away })
    return
  }
  const json = JSON.stringify(outcome.result ?? null) ?? 'null'
  if (json.length <= chunkChars) {
    await request('peer.reply', { callId, ok: true, result: outcome.result ?? null, ...away }, { encodedResult: json })
    return
  }
  const chunks = Math.ceil(json.length / chunkChars)
  if (chunks > PEER_MAX_CHUNKS) {
    await request('peer.reply', {
      callId,
      ok: false,
      error: `the answer is too large to send (${json.length} characters)`
    })
    return
  }
  // Two frames out at once: the next chunk uploads while the last one's acknowledgment travels back,
  // so the socket holds at most two chunks; the reply goes only once every chunk is acknowledged.
  const out: Promise<unknown>[] = []
  for (let i = 0; i < chunks; i++) {
    if (out.length >= PEER_CHUNK_WINDOW) await out.shift()
    const sent = request(
      'peer.chunk',
      { callId, index: i, data: json.slice(i * chunkChars, (i + 1) * chunkChars) },
      { timeoutMs: 120_000 }
    )
    // a sibling's failure throws first; this one's own rejection is still awaited, never left unhandled
    sent.catch(() => undefined)
    out.push(sent)
  }
  for (const sent of out) await sent
  await request('peer.reply', { callId, ok: true, chunks, ...away })
}

export type PeerCallHandler = (
  method: MacPeerMethod,
  params: Extract<MacBridgePush, { push: 'peer.call' }>['params'],
  ctx: {
    from: string
    callId: string
    deadlineAt: number
    /** Send output so far as a peer.progress frame (peerStreams.ts progressSender). */
    progress?: (chunk: string, skipped?: number) => void
    /** The call was allowed because the person is away: the reply carries `away: true`. */
    markAway?: () => void
  }
) => Promise<unknown>

/** Run one peer.call push through `handler` and reply; a reply the box refuses (expired) is logged and dropped. */
export async function servePeerCall(
  push: Extract<MacBridgePush, { push: 'peer.call' }>,
  from: string,
  handler: PeerCallHandler,
  request: LinkRequest,
  log: (line: string) => void = () => {}
): Promise<void> {
  const deadlineAt = Date.now() + Math.max(0, push.deadlineMs)
  let outcome: { ok: true; result: unknown } | { ok: false; error: string }
  let away = false
  try {
    outcome = {
      ok: true,
      result: await handler(push.method, push.params, {
        from,
        callId: push.callId,
        deadlineAt,
        progress: progressSender(request, push.callId, log),
        markAway: () => void (away = true)
      })
    }
  } catch (err) {
    outcome = { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
  try {
    await replyOverLink(request, push.callId, { ...outcome, away })
  } catch (err) {
    log(
      `${push.method} reply to ${from} not taken: ${err instanceof Error ? err.message : String(err)}`
    )
  }
}
