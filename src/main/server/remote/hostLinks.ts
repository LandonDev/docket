import type { MacBridgePush } from '@shared/contract-macbridge'
import type { MacPeerMethod } from '@shared/contract-macjobs'
import { FORWARD_FEATURE } from '@shared/forwarding'
import type { HostKind } from '@shared/computerKind'
import { CROSS_HOST_PRESS } from '@shared/moveFeature'
import { PeerOfflineError, PeerRefusal, answerLost, type LinkRequest, type PeerCalls } from './peerCalls'

/**
 * One way to call another host's main process, whichever way the socket
 * between them runs (docs/box.md "Threads across hosts"). A host is reached
 *
 *  - `registered`: it dialed this host and registered with `peer.register`
 *    (the Mac on the box); the call is a `peer.call` push down that socket
 *    (remote/peerCalls.ts), answered with `peer.reply`;
 *  - `link`: this host dialed it and holds a PeerLink (the box, from the
 *    Mac); the call is an ordinary request on its listener, under the admin
 *    key the link authenticated with;
 *  - `relay`: neither, but the box this host links to lists it up, as one of
 *    his own computers that takes forwards: the call goes to the box as
 *    `thread.forward {target, method, params}` (shared/forwarding.ts), and
 *    the box carries it. Macs never link to each other.
 *
 * The same pair is never both of the first two at once (the box cannot dial
 * the Mac), and a host reached either way is never relayed, so a host is one
 * of the three. Callers name the method and the host and never
 * know which way it went; a host out of reach is `PeerOfflineError` either
 * way, so the callers' "linkDown" rule holds on both.
 */

export type HostVia = 'registered' | 'link' | 'relay'

export interface HostTransport {
  /** Every host reachable now, with how. */
  reachable(): { id: string; via: HostVia }[]
  /** How a host is reached, or null when it is not. */
  via(id: string): HostVia | null
  /** Why a host is not reachable for threads: null when it is. */
  refusal(id: string): string | null
  call<T>(id: string, method: string, params: unknown, deadlineMs: number): Promise<T>
  /** Whether a host says it does `what`: its registration's offers, or its hello's features over a link. */
  offers(id: string, what: string): boolean
}

export interface HostLinksDeps {
  /** The sockets other hosts registered on this one. */
  calls: Pick<PeerCalls, 'online' | 'registeredIds' | 'call'>
  /** The offer a registration must carry to count (`threads`). */
  offer: string
  /** The link this host holds to a saved host, while it is up. */
  link: (id: string) => LinkRequest | null
  /** Every saved host this process keeps a link to, up or not. */
  linkIds: () => string[]
  /** The features a linked host named in its last hello; null before one. */
  features?: (id: string) => readonly string[] | null
  /** This host's own environment id: never relayed to. */
  self?: string
  /** The computers a linked box lists, as this host last heard them (`hosts.facts`, its presence pushes); absent: no relay. */
  listed?: (box: string) => readonly RelayRow[]
}

/** What the relay reads of a computer in the box's list. */
export interface RelayRow {
  environmentId: string
  name?: string
  link: 'up' | 'down'
  features?: readonly string[]
  kind?: HostKind
}

/** How long past a forwarded call's own deadline its answer may take to come back over the box. */
const RELAY_SLACK_MS = 5_000
const RELAY_OFFLINE = /^host offline\b/

export class HostLinks implements HostTransport {
  constructor(private readonly deps: HostLinksDeps) {}

  reachable(): { id: string; via: HostVia }[] {
    const out: { id: string; via: HostVia }[] = this.deps.calls.registeredIds(this.deps.offer).map((id) => ({ id, via: 'registered' as const }))
    for (const id of this.deps.linkIds()) if (!out.some((r) => r.id === id) && this.deps.link(id)) out.push({ id, via: 'link' })
    const box = this.relayBox()
    if (box) for (const row of this.deps.listed?.(box) ?? []) if (!out.some((r) => r.id === row.environmentId) && this.relayRow(row.environmentId)) out.push({ id: row.environmentId, via: 'relay' })
    return out
  }

  via(id: string): HostVia | null {
    if (this.deps.calls.online(id, this.deps.offer)) return 'registered'
    if (this.deps.link(id)) return 'link'
    if (this.relayRow(id)) return 'relay'
    return null
  }

  refusal(id: string): string | null {
    if (this.via(id)) return null
    if (this.deps.calls.online(id)) return `host offline for threads: ${id} is linked but offers no threads (an older app there)`
    const box = this.relayBox()
    const row = box ? this.deps.listed?.(box).find((r) => r.environmentId === id) : undefined
    if (row && row.link === 'down') return `host offline: ${id} has no live link to the box`
    if (row && !row.features?.includes(FORWARD_FEATURE)) return `host offline for threads: ${id} takes no threads through the box (an older app there)`
    if (row) return `${id} takes no threads from this computer: only his own computers start threads on each other`
    return `host offline: ${id} has no live link to this host`
  }

  offers(id: string, what: string): boolean {
    if (this.deps.calls.online(id, this.deps.offer)) return this.deps.calls.online(id, what)
    if (this.deps.link(id)) return !!this.deps.features?.(id)?.includes(what)
    return !!this.relayRow(id)?.features?.includes(what)
  }

  /** The box that carries forwards: a host linked from here, up, that names the feature. */
  private relayBox(): string | null {
    if (!this.deps.listed) return null
    return this.deps.linkIds().find((id) => !!this.deps.link(id) && !!this.deps.features?.(id)?.includes(FORWARD_FEATURE)) ?? null
  }

  /** A computer the box lists up, one of his own that takes forwards, reached no other way. */
  private relayRow(id: string): RelayRow | null {
    if (id === this.deps.self || this.deps.calls.online(id, this.deps.offer) || this.deps.link(id)) return null
    const box = this.relayBox()
    if (!box || id === box) return null
    const row = this.deps.listed?.(box).find((r) => r.environmentId === id)
    if (!row || row.link !== 'up' || !row.features?.includes(FORWARD_FEATURE)) return null
    return row.kind === 'own' || row.kind === 'giver' ? row : null
  }

  async call<T>(id: string, method: string, params: unknown, deadlineMs: number): Promise<T> {
    // Check the current socket as well as the caller's last view. This runs
    // again on the box, including for a report parked until reconnection.
    const write = params as { caller?: { projectPress?: boolean }; projectPress?: boolean } | null
    if ((method.startsWith('thread.') && write?.caller?.projectPress) || (method === 'crossHost.settled' && write?.projectPress)) {
      const box = this.relayRow(id) && this.relayBox()
      if (box && !this.offers(box, CROSS_HOST_PRESS)) throw new PeerRefusal(`Update Docket on ${box} to forward messages that require approval.`)
      if (this.via(id) && !this.offers(id, CROSS_HOST_PRESS)) throw new PeerRefusal(`Update Docket on ${id} to receive messages that require approval.`)
    }
    if (this.relayRow(id)) return this.callRelayed<T>(id, method, params, deadlineMs)
    if (this.deps.calls.online(id, this.deps.offer))
      return this.deps.calls.call<T>(id, method as MacPeerMethod, params as Extract<MacBridgePush, { push: 'peer.call' }>['params'], deadlineMs)
    const request = this.deps.link(id)
    if (!request) throw new PeerOfflineError(id)
    try {
      return (await request(method, params, { timeoutMs: deadlineMs })) as T
    } catch (err) {
      // A call that went out and lost its answer stays so (Sol R17-S1): the link's own deadline, or its socket
      // closing under the call. Any other failure with the link gone reads as the host out of reach.
      if (answerLost(err)) throw err
      if (!this.deps.link(id)) throw new PeerOfflineError(id)
      throw err
    }
  }

  /** Through the box: its refusal of a target out of reach reads as that host offline, so the callers' "linkDown" holds. */
  private async callRelayed<T>(id: string, method: string, params: unknown, deadlineMs: number): Promise<T> {
    const box = this.relayBox()
    const request = box ? this.deps.link(box) : null
    if (!box || !request) throw new PeerOfflineError(id)
    try {
      return (await request('thread.forward', { target: id, method, params, deadlineMs }, { timeoutMs: deadlineMs + RELAY_SLACK_MS })) as T
    } catch (err) {
      if (answerLost(err)) throw err
      if (!this.deps.link(box) || (err instanceof Error && RELAY_OFFLINE.test(err.message))) throw new PeerOfflineError(id)
      throw err
    }
  }
}

/**
 * The computers each linked box lists, as this host heard them (lane E4): its `hosts.facts` answer when the link comes
 * up, then its presence pushes (the whole list) and its `hosts` pushes (one computer). The relay reads it; nothing else.
 */
export class RelayRoster {
  private readonly byBox = new Map<string, Map<string, RelayRow>>()

  rows(box: string): RelayRow[] {
    return [...(this.byBox.get(box)?.values() ?? [])]
  }

  /** A computer's name as a box lists it, for words. */
  nameOf(envId: string): string | null {
    for (const rows of this.byBox.values()) {
      const name = rows.get(envId)?.name
      if (name) return name
    }
    return null
  }

  /** The whole list from a box, replacing what was heard before. */
  set(box: string, rows: readonly RelayRow[]): void {
    this.byBox.set(box, new Map(rows.map((r) => [r.environmentId, pick(r)])))
  }

  /** A push from a linked host: its presence list, or one computer's entry. Never consumed. */
  onPush(box: string, push: { push: string; hosts?: unknown; host?: unknown }): void {
    if (push.push === 'presence' && Array.isArray(push.hosts)) this.set(box, push.hosts.filter(isRow))
    else if (push.push === 'hosts' && isRow(push.host)) {
      const rows = this.byBox.get(box) ?? new Map<string, RelayRow>()
      rows.set(push.host.environmentId, pick(push.host))
      this.byBox.set(box, rows)
    }
  }

  /** Ask a box that just linked for its list; a box that does not answer keeps what was heard. */
  async ask(box: string, request: LinkRequest | null): Promise<void> {
    if (!request) return
    const answer = (await request('hosts.facts', {}, { timeoutMs: 10_000 }).catch(() => null)) as { hosts?: unknown } | null
    if (answer && Array.isArray(answer.hosts)) this.set(box, answer.hosts.filter(isRow))
  }
}

const isRow = (r: unknown): r is RelayRow =>
  !!r && typeof r === 'object' && typeof (r as RelayRow).environmentId === 'string' && ((r as RelayRow).link === 'up' || (r as RelayRow).link === 'down')

const pick = (r: RelayRow): RelayRow => ({
  environmentId: r.environmentId,
  ...(typeof r.name === 'string' ? { name: r.name } : {}),
  link: r.link,
  ...(Array.isArray(r.features) ? { features: r.features.filter((f): f is string => typeof f === 'string') } : {}),
  ...(r.kind ? { kind: r.kind } : {})
})
