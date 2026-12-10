import { createHash } from 'node:crypto'
import type { HostKind } from '@shared/computerKind'
import type { BridgeForward } from '@shared/contract-crosshost'
import { MAC_BRIDGE_OFFER, type MacBridgePush, type MacCancelArgs, type MacHeldArgs } from '@shared/contract-macbridge'
import type { MacPeerMethod } from '@shared/contract-macjobs'
import {
  BRIDGE_FORWARD_FEATURE,
  BRIDGE_FORWARD_MAX_MS,
  BRIDGE_FORWARD_OFFER,
  BRIDGE_FORWARDED_METHODS,
  forwardRefusal,
  type BridgeForwardResult,
  type ForwardAsker
} from '@shared/forwarding'
import type { RelayRow } from './hostLinks'
import { PeerCalls, type LinkRequest } from './peerCalls'
import type { ProgressFrame } from './peerStreams'

/**
 * The Mac bridge between his own computers (lane N3, docs/box.md "The Mac bridge", "Through the box"). Macs never link
 * to each other: a thread on one of his computers sends a bridge call (`mac.*`) for another as `bridge.forward` on its
 * own link to the box, and
 *
 *  - the box (`BridgeForwardRelay`) takes the asker to be the computer its socket registered as, judges the call by
 *    kind (`forwardRefusal`, `mayAct`'s `command` row: never a given, managed or unknown asker or target, never the
 *    asker itself or the box), carries one hop, and calls the target with the asker named (`forwarded`), only a target
 *    that offers `BRIDGE_FORWARD_OFFER`: an older one would judge the call as the box's own;
 *  - the target (remote/macBridge.ts) judges it again by its own terms for the asker (shared/forwarding.ts
 *    `forwardTerms`) and then exactly as a call from a host it links to, with the asker in the host's place: the
 *    policy, shared folders, caps and remembered answers it keeps for that computer, off until he sets it there;
 *  - the asker (`BridgeReach`) is what its MacTools calls through: a host registered here directly as before, one the
 *    box lists through the box.
 *
 * The box carries no live output (a command's result comes whole), no staged write and no computer use.
 */

/** The box's name for a carried call: the asker's own id, so its `mac.cancel` reaches the same call and no other asker's. */
export function carriedCallId(asker: string, callId: string): string {
  return `bf_${createHash('sha256').update(`${asker}\n${callId}`).digest('base64url').slice(0, 32)}`
}

export interface BridgeForwardDeps {
  /** The box's own environment id. */
  environmentId: string
  /** A computer's kind on the box's binding (server/index.ts `kindHere`). */
  kindOf: (envId: string) => HostKind | null
  /** The sockets his computers registered on the box. */
  calls: Pick<PeerCalls, 'online' | 'call'>
  log?: (line: string) => void
}

export class BridgeForwardRelay {
  private readonly log: (line: string) => void

  constructor(private readonly deps: BridgeForwardDeps) {
    this.log = deps.log ?? ((line) => console.log(`[bridge-forward] ${line}`))
  }

  /** `bridge.forward` from the computer that registered the socket (`asker`). */
  async forward(asker: string, req: BridgeForward): Promise<BridgeForwardResult> {
    if (!BRIDGE_FORWARDED_METHODS.has(req.method)) throw new Error(`forbidden: ${req.method} is not carried through the box`)
    const params = (req.params ?? {}) as { thread?: { id?: unknown }; args?: Record<string, unknown>; forwarded?: unknown }
    if (params.forwarded !== undefined) throw new Error('forbidden: a call that came through the box goes no further')
    if (!params.thread || typeof params.thread.id !== 'string') throw new Error('the call names no thread')
    const askerKind = this.deps.kindOf(asker)
    const refused = forwardRefusal({ asker, askerKind, target: req.target, targetKind: this.deps.kindOf(req.target), box: this.deps.environmentId, verb: 'command', what: 'commands' })
    if (refused || !askerKind) throw new Error(`forbidden: ${refused ?? 'unknown computer'}`)
    if (req.method === 'mac.writeFile' && params.args?.staged !== undefined)
      throw new Error('a write through the box goes in one piece: this one is too large')
    if (!this.deps.calls.online(req.target, BRIDGE_FORWARD_OFFER))
      throw new Error(
        this.deps.calls.online(req.target)
          ? `host offline for commands: ${req.target} takes no commands through the box (an older app there)`
          : `host offline: ${req.target} has no live link to the box`
      )
    // A cancel names the asker's own call ids, and a held list its own hold ids: the box carries both under names of
    // its own, so one asker never reaches or shadows another's (or the box's own) calls and rows on the target.
    const args = carriedArgs(asker, req.method, params.args)
    const forwarded: ForwardAsker = { environmentId: asker, kind: askerKind }
    const deadline = Math.min(req.deadlineMs ?? BRIDGE_FORWARD_MAX_MS, BRIDGE_FORWARD_MAX_MS)
    let away = false
    const result = await this.deps.calls.call<unknown>(
      req.target,
      req.method as MacPeerMethod,
      { ...params, args, forwarded } as unknown as Extract<MacBridgePush, { push: 'peer.call' }>['params'],
      deadline,
      { ...(req.callId ? { callId: carriedCallId(asker, req.callId) } : {}), onAway: () => (away = true) }
    )
    if (req.method !== 'mac.held' && req.method !== 'mac.jobRead') this.log(`${asker} → ${req.target}: ${req.method}`)
    return away ? { result, away: true } : { result }
  }
}

/** A call's args as the box carries them: a cancel's call ids and a held list's ids under the asker's names. */
function carriedArgs(asker: string, method: string, raw: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (method === 'mac.cancel') {
    const args = raw as unknown as MacCancelArgs
    if (!Array.isArray(args?.callIds)) throw new Error('mac.cancel names its calls in callIds')
    return { ...args, callIds: args.callIds.map((id) => carriedCallId(asker, String(id))) }
  }
  if (method === 'mac.held') {
    const args = raw as unknown as MacHeldArgs
    if (!Array.isArray(args?.held)) throw new Error('mac.held lists its calls in held')
    return { ...args, held: args.held.map((h) => ({ ...h, id: carriedCallId(asker, String(h.id)) })) }
  }
  return raw
}

/** What MacTools, its pause and its writes call a bridge host through (remote/peerCalls.ts's shape). */
export type MacCalls = Pick<PeerCalls, 'online' | 'homeOf' | 'registeredIds' | 'connectionOf' | 'call' | 'cancel'>

/** A computer a thread here may reach through the box: its id and its name as the box lists it. */
export interface BridgeHost {
  id: string
  name: string
}

export interface BridgeReachDeps {
  /** The sockets other hosts registered on this one (the box's side of the bridge). */
  peer: PeerCalls
  /** This host's own environment id. */
  self: string
  /** Whether this computer sends and takes bridge calls through the box: the giver or one of his own. */
  maySend: () => boolean
  /** The box that carries bridge calls: a host linked from here, up, that names the feature; null when none. */
  box: () => { id: string; request: LinkRequest } | null
  /** The computers that box lists, as this host last heard them (hostLinks.ts RelayRoster). */
  listed: (box: string) => readonly RelayRow[]
}

/** How long past a carried call's own deadline its answer may take to come back over the box. */
const RELAY_SLACK_MS = 5_000

/**
 * The asker's side: a bridge host registered here is called as before (`peer.call` down its socket); one of his own
 * computers the box lists up, and says takes bridge calls, is called through the box as `bridge.forward`.
 */
export class BridgeReach implements MacCalls {
  /** Calls out through the box, by the asker's own id: a cancel fails them here at once. */
  private readonly carried = new Map<string, (err: Error) => void>()

  constructor(private readonly deps: BridgeReachDeps) {}

  /** The computers a thread here may reach through the box, now. */
  hosts(): BridgeHost[] {
    if (!this.deps.maySend()) return []
    const box = this.deps.box()
    if (!box) return []
    return this.deps
      .listed(box.id)
      .filter(
        (r) =>
          r.environmentId !== this.deps.self &&
          r.environmentId !== box.id &&
          r.link === 'up' &&
          (r.kind === 'own' || r.kind === 'giver') &&
          !!r.features?.includes(BRIDGE_FORWARD_FEATURE) &&
          !this.deps.peer.online(r.environmentId, MAC_BRIDGE_OFFER)
      )
      .map((r) => ({ id: r.environmentId, name: r.name ?? r.environmentId }))
  }

  /**
   * His computers the box lists that may send this one bridge calls (the target's side): each gets a policy row here,
   * up or not. None on a given or managed computer, which takes none.
   */
  askers(): { id: string; name: string; up: boolean }[] {
    if (!this.deps.maySend()) return []
    const box = this.deps.box()
    if (!box) return []
    return this.deps
      .listed(box.id)
      .filter((r) => r.environmentId !== this.deps.self && r.environmentId !== box.id && (r.kind === 'own' || r.kind === 'giver') && !!r.features?.includes(BRIDGE_FORWARD_FEATURE))
      .map((r) => ({ id: r.environmentId, name: r.name ?? r.environmentId, up: r.link === 'up' }))
  }

  /** The box that carries bridge calls to and from this computer, or null. */
  carrier(): string | null {
    return this.deps.box()?.id ?? null
  }

  /** Whether a host is reached through the box. */
  carriedTo(envId: string): boolean {
    return this.hosts().some((h) => h.id === envId)
  }

  online(envId: string, offer?: string): boolean {
    if (this.deps.peer.online(envId, offer)) return true
    return (offer === undefined || offer === MAC_BRIDGE_OFFER) && this.carriedTo(envId)
  }

  homeOf(envId: string): string | null {
    return this.deps.peer.homeOf(envId)
  }

  registeredIds(offer?: string): string[] {
    return this.deps.peer.registeredIds(offer)
  }

  /** A host reached through the box has no socket here to stage a long write on. */
  connectionOf(envId: string): number | null {
    return this.deps.peer.connectionOf(envId)
  }

  call<T = unknown>(
    envId: string,
    method: MacPeerMethod,
    params: Extract<MacBridgePush, { push: 'peer.call' }>['params'],
    deadlineMs: number,
    opts: { onProgress?: (frame: ProgressFrame) => void; callId?: string; onAway?: () => void } = {}
  ): Promise<T> {
    if (this.deps.peer.online(envId, MAC_BRIDGE_OFFER) || !this.carriedTo(envId)) return this.deps.peer.call<T>(envId, method, params, deadlineMs, opts)
    return this.callCarried<T>(envId, method, params, deadlineMs, opts)
  }

  cancel(callId: string, reason: string): boolean {
    if (this.deps.peer.cancel(callId, reason)) return true
    const fail = this.carried.get(callId)
    if (!fail) return false
    fail(new Error(reason))
    return true
  }

  private async callCarried<T>(
    target: string,
    method: MacPeerMethod,
    params: unknown,
    deadlineMs: number,
    opts: { callId?: string; onAway?: () => void }
  ): Promise<T> {
    const box = this.deps.box()
    if (!box) throw new Error(`Mac offline: ${target} has no live link to this host`)
    const callId = opts.callId ?? PeerCalls.newCallId()
    const deadline = Math.min(deadlineMs, BRIDGE_FORWARD_MAX_MS)
    let fail: (err: Error) => void = () => {}
    const cancelled = new Promise<never>((_, reject) => (fail = reject))
    this.carried.set(callId, fail)
    try {
      // The race takes the box's answer either way, so one that fails after a cancel here is not left unheard.
      const sent = box.request('bridge.forward', { target, method, params, deadlineMs: deadline, callId }, { timeoutMs: deadline + RELAY_SLACK_MS })
      const answer = (await Promise.race([sent, cancelled])) as BridgeForwardResult
      if (answer?.away) opts.onAway?.()
      return answer?.result as T
    } finally {
      this.carried.delete(callId)
    }
  }
}
