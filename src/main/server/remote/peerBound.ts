/**
 * The methods one computer's main process sends another as that computer: its accounts, harness files, memory,
 * catalog, code, the giver's letters, a thread's move, Away. Each answers only on the socket that registered as the
 * computer (`peer.register`, remote/peerCalls.ts), as `ports.*` and `relay.*` do in their own handlers: a key alone
 * names no computer, and an id a caller writes in `from` proves nothing.
 *
 * A miss is refused only while the box enforces identities (`peers.identity.enforce`, remote/peerIdentity.ts). Off,
 * the call runs as before and the miss is counted and logged, so `identity.check` can say which computers still
 * call from a link that never registered: an older build starts its sync legs as its link opens, whether its
 * registration was taken or not, and it cannot be told to wait.
 *
 * docs/agents/several-computers.md "The box refuses a second machine".
 */

import type { IdentityBoundMiss } from '@shared/hardware'

/** One line per method. A lane that adds a peer method adds its line here, and nothing else. */
export const BOUND_PEER_METHODS: readonly string[] = [
  'accounts.pull',
  'accounts.push',
  'accounts.confirm',
  'accounts.released',
  'accounts.removed',
  'accounts.headroom',
  'harness.manifest',
  'harness.file',
  'harness.commit',
  'harness.pull',
  'harness.pull.file',
  'memory.exchange',
  'memory.files',
  'catalog.link',
  'catalog.exchange',
  'code.latest',
  'code.chunk',
  'release.announce',
  'devices.claimGiver',
  'devices.post',
  'session.import.begin',
  'session.import.part',
  'session.import.branch.chunk',
  'session.import.branch.commit',
  'session.import.commit',
  'session.import.release',
  'session.import.abort',
  'session.export.begin',
  'session.export.branch.begin',
  'session.export.branch.chunk',
  'session.export.part',
  'session.export.commit',
  'session.export.abort',
  'away.apply',
  'wip.put',
  // What waits on this computer for an answer from afar (D1a): its handler takes the socket's computer, never a name.
  'macBridge.asks.report',
  // A server's pushes and a thread's call from the computer that runs them (servers/far.ts): `<computer>:` is written from the socket.
  'peer.servers'
]

const BOUND = new Set(BOUND_PEER_METHODS)

export function isBound(method: string): boolean {
  return BOUND.has(method)
}

export interface BoundCall {
  method: string
  /** The request's params: `from`, where the method names its caller. */
  params: unknown
  /** The host's own loopback socket, which is exempt. */
  local: boolean
  connection: number
  /** The socket an env id registered on (PeerCalls.connectionOf). */
  connectionOf: (envId: string) => number | null | undefined
  /** The env id a socket registered as (PeerCalls.environmentOf). */
  environmentOf: (connection: number) => string | null
}

/** A bound call on a socket that is not its computer's: who it came as, and the words of its refusal. */
export interface BoundMiss {
  method: string
  /** The computer the call names, else the one its socket registered as; null when neither says. */
  from: string | null
  words: string
}

/**
 * Null when the call may run. A method that names `from` needs that id's registered socket; one that names none
 * needs a socket registered as some computer. A mismatch is a miss, never an id rewritten to fit.
 */
export function boundMiss(call: BoundCall): BoundMiss | null {
  if (call.local || !isBound(call.method)) return null
  const named = (call.params as { from?: unknown } | null | undefined)?.from
  if (typeof named === 'string') {
    if (call.connectionOf(named) === call.connection) return null
    return { method: call.method, from: named, words: `forbidden: ${call.method} came as ${named} on a link that is not registered as that computer` }
  }
  if (call.environmentOf(call.connection) !== null) return null
  return { method: call.method, from: null, words: `forbidden: ${call.method} is for a computer's registered link, and this link registered as none` }
}

/** One log line per kind of miss in this long. */
const LOG_EVERY_MS = 10 * 60_000
const KINDS_MAX = 200

/** The misses since this process started, by method, computer and key: counted always, logged now and then. */
export class BoundWatch {
  private readonly seen = new Map<string, IdentityBoundMiss & { loggedAt: number }>()

  constructor(
    readonly since: number,
    private readonly log: (line: string) => void
  ) {}

  note(miss: BoundMiss, key: string | null, refused: boolean, now: number): void {
    const id = `${miss.method}\n${miss.from ?? ''}\n${key ?? ''}`
    let row = this.seen.get(id)
    if (!row) {
      // Past the cap the oldest kind goes: the newest is what a reader of the check needs.
      if (this.seen.size >= KINDS_MAX) this.seen.delete(this.seen.keys().next().value as string)
      row = { method: miss.method, from: miss.from, key, count: 0, firstAt: now, lastAt: now, refused, loggedAt: 0 }
      this.seen.set(id, row)
    }
    row.count += 1
    row.lastAt = now
    const turned = row.refused !== refused
    row.refused = refused
    if (!turned && row.loggedAt && now - row.loggedAt < LOG_EVERY_MS) return
    row.loggedAt = now
    const who = `${miss.from ?? 'no computer named'}, key ${key ? `"${key}"` : 'unnamed'}`
    const why = miss.from ? 'the link is not registered as that computer' : 'the link registered as no computer'
    this.log(
      refused
        ? `${miss.method} refused (${who}): ${why} (${row.count} so far)`
        : `${miss.method} would be refused (${who}): ${why}; it ran, since peers.identity.enforce is off (${row.count} so far)`
    )
  }

  list(): IdentityBoundMiss[] {
    return [...this.seen.values()].map(({ loggedAt: _loggedAt, ...row }) => row)
  }
}
