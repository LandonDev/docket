import type { HostPresence } from '@shared/contract-relay'
import { parseIds, readMarks, type HostMark } from '@shared/hostOrder'
import { factsMoved, mergeFacts, type HostEntry, type HostFacts, type HostsAnswer } from '@shared/hostFacts'

/**
 * Every computer this host knows with its presence and newest facts (docs/agents/host-load.md "Host facts"): what
 * `hosts.facts` answers, and the `hosts` push of one computer when its presence or facts moved. The presence rows are
 * the relay's (relay.ts); the facts arrive with peer.register (all of them, in place of what was kept) and
 * peer.presence (the parts that moved, merged part by part, the newest stamp winning), and are kept in memory. A
 * computer whose link is down keeps only its slow parts: its load, threads and here are no longer true. One push a
 * computer for what moved together: a presence and the facts it carried go as one. This host's own row is `own`.
 */
export interface HostsTableDeps {
  /** The relay's host rows (HostRelay.hosts). */
  rows: () => HostPresence[]
  /** This host's own row, link up. */
  self: () => HostPresence
  /** This host's own facts (hostFacts.ts), its free slots as its own. */
  selfFacts: () => HostFacts
  /** His order of computers: the setting `hosts.order`, a JSON list of environment ids. */
  order: () => string | null
  /** His mark for each computer: the setting `hosts.marks` (shared/hostOrder.ts), a JSON record by environment id. */
  marks: () => string | null
  /** "Balance across my computers" as stored (`hosts.balance`): when it moves the set is said again, so a window that
   *  drew from it reads it again. */
  balance?: () => string | null
  /** The computers that take no new starts as stored (`hosts.held`). */
  held?: () => string | null
  push: (push: { push: 'hosts'; host: HostEntry } | { push: 'hosts-order'; order: string[]; marks: Record<string, HostMark>; held: string[]; balance: boolean }) => void
}

/** Parts true only while the link is up. */
const QUICK_PARTS = ['load', 'pressure', 'threads', 'here'] as const

/** The presence a client acts on: a row that changed only its last-seen time has not moved. */
const presenceKey = (row: HostPresence): string => JSON.stringify({ ...row, lastSeenAt: 0 })

/** His order of computers (plan two's A4b): a JSON list of environment ids, the giver, every own computer and the box. */
export const HOSTS_ORDER_KEY = 'hosts.order'

export const parseOrder = parseIds

export function parseMarks(raw: string | null): Record<string, HostMark> {
  if (!raw) return {}
  try {
    return readMarks(JSON.parse(raw))
  } catch {
    return {}
  }
}

export class HostsTable {
  private readonly facts = new Map<string, HostFacts>()
  private readonly said = new Map<string, string>()
  /** Computers whose facts moved and that are not pushed yet. */
  private readonly dirty = new Set<string>()
  private flushing = false
  /** The order and marks last answered or pushed, so a save that kept them says nothing. */
  private saidOrder: string | null = null

  constructor(private readonly deps: HostsTableDeps) {}

  /** Facts from a computer: `whole` (peer.register) replaces what was kept, else they are merged. A computer whose
   *  facts moved is pushed once, with its presence if that moves in the same tick. */
  take(envId: string, facts: HostFacts | undefined, whole = false): void {
    if (!facts) return
    const had = this.facts.get(envId) ?? {}
    const next = whole ? facts : mergeFacts(had, facts)
    if (!factsMoved(had, next) && (!whole || Object.keys(had).every((k) => k in next))) return
    this.facts.set(envId, next)
    this.mark(envId)
  }

  /** The relay's rows changed (its presence push): each row whose presence moved is pushed, with any facts that
   *  came in the same tick (peer.presence moves the row, then hands its facts here). */
  presenceMoved(rows: HostPresence[]): void {
    for (const row of rows) {
      const key = presenceKey(row)
      if (this.said.get(row.environmentId) === key) continue
      this.said.set(row.environmentId, key)
      if (row.link !== 'up') this.dropQuick(row.environmentId)
      this.mark(row.environmentId)
    }
  }

  /** This host's own presence or facts moved. */
  selfMoved(): void {
    this.deps.push({ push: 'hosts', host: this.selfEntry() })
  }

  /** His order or marks may have moved (`hosts.set`, or the home's copy taken): both pushed whole when one did. */
  orderMoved(): void {
    const order = parseOrder(this.deps.order())
    const marks = parseMarks(this.deps.marks())
    const held = this.held()
    const key = this.keyOf(order, marks, held)
    if (key === this.saidOrder) return
    this.saidOrder = key
    this.deps.push({ push: 'hosts-order', order, marks, held, balance: this.balanceOn() })
  }

  answer(): HostsAnswer {
    const rows = this.deps.rows()
    const known = new Set(rows.map((r) => r.environmentId))
    for (const id of this.facts.keys()) if (!known.has(id)) this.facts.delete(id)
    const order = parseOrder(this.deps.order())
    const marks = parseMarks(this.deps.marks())
    const held = this.held()
    this.saidOrder = this.keyOf(order, marks, held)
    return { hosts: [this.selfEntry(), ...rows.map((row) => this.entry(row))], order, marks, held, balance: this.balanceOn() }
  }

  private balanceOn(): boolean {
    return this.deps.balance?.() !== 'off'
  }

  private held(): string[] {
    return parseIds(this.deps.held?.() ?? null)
  }

  private keyOf(order: string[], marks: Record<string, HostMark>, held: string[]): string {
    return JSON.stringify({ order, marks, held, balance: this.deps.balance?.() ?? null })
  }

  /** One push a computer per tick, after its presence and its facts have both landed. */
  private mark(envId: string): void {
    this.dirty.add(envId)
    if (this.flushing) return
    this.flushing = true
    queueMicrotask(() => {
      this.flushing = false
      for (const row of this.deps.rows()) if (this.dirty.has(row.environmentId)) this.deps.push({ push: 'hosts', host: this.entry(row) })
      this.dirty.clear()
    })
  }

  private dropQuick(envId: string): void {
    const had = this.facts.get(envId)
    if (!had || !QUICK_PARTS.some((k) => had[k])) return
    const kept = { ...had }
    for (const k of QUICK_PARTS) delete kept[k]
    this.facts.set(envId, kept)
  }

  private entry(row: HostPresence): HostEntry {
    return { ...row, facts: this.facts.get(row.environmentId) ?? {} }
  }

  private selfEntry(): HostEntry {
    return { ...this.deps.self(), facts: this.deps.selfFacts(), own: true }
  }
}
