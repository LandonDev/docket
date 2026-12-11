import { randomBytes } from 'node:crypto'
import type { HostKind } from '@shared/computerKind'
import {
  docketBefore,
  targetOf,
  wantRefusal,
  type FleetItem,
  type FleetPush,
  type FleetWants,
  type Hold,
  type Want,
  type WantAsker,
  type WantTarget,
  type WantView
} from '@shared/fleetWant'

/**
 * Update all on the box (shared/fleetWant.ts; docs/agents/releases.md "Update all"). The box keeps every computer's
 * want and every held version in one setting, so both outlive a restart. A press is judged target by target with
 * `mayAct` (all or nothing), replaces that computer's want and lifts the holds on what it names; the computer hears
 * `fleet.want` and reads its want again. Each computer brings itself to the newest (fleet/converge.ts) and reports how
 * each item ended: met or skipped drops the item, failed drops it and holds that version on every other computer. Docket
 * goes in order: the other computers first, then the box, then the one he pressed in; a computer before it that is
 * offline, or has not settled in `GATE_MS`, holds nobody. Remove drops the computer's want and every want it asked for.
 */

export const WANTS_SETTING = 'fleet.wants'
/** A computer before another in the order holds it no longer than this. */
export const GATE_MS = 30 * 60_000

interface Store {
  getSetting(key: string): string | null
  setSetting(key: string, value: string | null): void
}

interface Kept {
  wants: Record<string, Want>
  holds: Hold[]
}

export interface FleetWantsDeps {
  store: Store
  /** The box's own id: its want is its deploy. */
  self: string
  /** Each computer's kind as the box knows it; null for one it does not. */
  kindOf: (envId: string) => HostKind | null
  /** Its link is up now. */
  online: (envId: string) => boolean
  /** A frame down a computer's link, when it is up. */
  push: (envId: string, frame: FleetPush) => void
  /** The box's own want moved: its converge looks again. */
  selfMoved?: () => void
  now?: () => number
  log?: (line: string) => void
}

/** A report of one item of a computer's own want. */
export interface WantReport {
  wantId: string
  item: FleetItem
  outcome: 'met' | 'failed' | 'skipped'
  version?: string
  why?: string
}

export class FleetWantsBook {
  constructor(private readonly deps: FleetWantsDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[fleet] ${l}`)))(line)
  }

  private kept(): Kept {
    try {
      const raw = JSON.parse(this.deps.store.getSetting(WANTS_SETTING) ?? '{}') as Partial<Kept>
      return { wants: raw.wants && typeof raw.wants === 'object' ? raw.wants : {}, holds: Array.isArray(raw.holds) ? raw.holds : [] }
    } catch {
      return { wants: {}, holds: [] }
    }
  }

  private write(k: Kept): void {
    for (const [id, w] of Object.entries(k.wants)) if (!w.docket && !w.apps?.length) delete k.wants[id]
    const empty = !Object.keys(k.wants).length && !k.holds.length
    this.deps.store.setSetting(WANTS_SETTING, empty ? null : JSON.stringify(k))
  }

  private targetKind(envId: string): HostKind | 'box' | null {
    return envId === this.deps.self ? 'box' : this.deps.kindOf(envId)
  }

  /** Tell every computer with a want to read it again: an order may have let one go. The box's own looks in place. */
  private tell(envIds: Iterable<string>): void {
    for (const id of new Set(envIds)) {
      if (id === this.deps.self) this.deps.selfMoved?.()
      else this.deps.push(id, { push: 'fleet.want' })
    }
  }

  /** Whether Docket's part of `envId`'s want still waits on a computer before it in the order. */
  private gated(envId: string, wants: Record<string, Want>): boolean {
    const now = this.now()
    return docketBefore(envId, wants, this.deps.self).some((id) => {
      const w = wants[id]
      return !!w && (id === this.deps.self || this.deps.online(id)) && now - w.at < GATE_MS
    })
  }

  private view(wants: Record<string, Want>, envId: string): WantView {
    const w = wants[envId]
    return w.docket && this.gated(envId, wants) ? { ...w, gated: true } : w
  }

  /**
   * What a caller may read: the giver's window and his phone every want; one of his own computers its own and other
   * `own` computers' (the ones it may press for); any other computer its own alone. Every hold, since a held version
   * is said on every row.
   */
  list(caller: WantAsker['caller'] | null, callerEnv: string | null): FleetWants {
    const { wants, holds } = this.kept()
    const may = (id: string): boolean => {
      if (caller === null || caller === 'giver' || caller === 'phone') return true
      if (id === callerEnv) return true
      return caller === 'own' && this.targetKind(id) === 'own'
    }
    const out: Record<string, WantView> = {}
    for (const id of Object.keys(wants)) if (may(id)) out[id] = this.view(wants, id)
    return { wants: out, holds }
  }

  /** His press: each target judged first, then each written as a new want; holds on what it names are lifted. */
  run(asker: WantAsker, targets: readonly WantTarget[]): FleetWants {
    for (const t of targets) {
      const kind = this.targetKind(t.environmentId)
      const refused = wantRefusal(asker.caller, kind ? targetOf(kind) : null, t)
      if (refused) throw new Error(refused)
    }
    const k = this.kept()
    const at = this.now()
    for (const t of targets) {
      const want: Want = { id: randomBytes(6).toString('hex'), asker, at }
      if (t.docket) want.docket = { when: t.docket.when }
      if (t.apps?.length) want.apps = [...new Set(t.apps)]
      k.wants[t.environmentId] = want
      const named = new Set<FleetItem>([...(t.docket ? (['docket'] as const) : []), ...(want.apps ?? [])])
      k.holds = k.holds.filter((h) => !named.has(h.item))
      this.log(`${t.environmentId}: want ${[...named].join(', ')}${t.docket ? ` (${t.docket.when})` : ''}`)
    }
    this.write(k)
    this.tell(targets.map((t) => t.environmentId))
    return this.list(asker.caller, asker.env)
  }

  /** He cancels a computer's want, or one item of it, with the same right he needs to want it. */
  cancel(asker: WantAsker, envId: string, item?: FleetItem): FleetWants {
    const kind = this.targetKind(envId)
    const refused = wantRefusal(asker.caller, kind ? targetOf(kind) : null, { docket: { when: 'idle' } })
    if (refused) throw new Error(refused)
    const k = this.kept()
    const w = k.wants[envId]
    if (w) {
      if (!item) delete k.wants[envId]
      else if (item === 'docket') delete w.docket
      else w.apps = w.apps?.filter((a) => a !== item)
      this.write(k)
      this.tell([envId, ...Object.keys(k.wants)])
    }
    return this.list(asker.caller, asker.env)
  }

  /** A computer's word on one item of its own want; a report of an older press is ignored. */
  report(fromEnv: string, r: WantReport): void {
    const k = this.kept()
    const w = k.wants[fromEnv]
    if (!w || w.id !== r.wantId) return
    if (r.item === 'docket') delete w.docket
    else w.apps = w.apps?.filter((a) => a !== r.item)
    if (r.outcome === 'failed' && r.version) {
      k.holds = k.holds.filter((h) => !(h.item === r.item && h.version === r.version))
      k.holds.push({ item: r.item, version: r.version, failedOn: fromEnv, ...(r.why ? { why: r.why } : {}), at: this.now() })
    }
    this.log(`${fromEnv}: ${r.item} ${r.outcome}${r.version ? ` ${r.version}` : ''}${r.why ? ` (${r.why})` : ''}`)
    this.write(k)
    // Docket settling may let the next in the order go.
    if (r.item === 'docket') this.tell(Object.keys(k.wants).filter((id) => k.wants[id].docket))
  }

  /** A computer came back or went: the order may have moved for the rest. */
  presenceMoved(): void {
    const { wants } = this.kept()
    this.tell(Object.keys(wants).filter((id) => wants[id].docket))
  }

  /** Remove (devices/farewell.ts): the computer's want, every want it asked for, and what it held. */
  drop(envId: string): void {
    const k = this.kept()
    const before = JSON.stringify(k)
    delete k.wants[envId]
    for (const [id, w] of Object.entries(k.wants)) if (w.asker.env === envId) delete k.wants[id]
    k.holds = k.holds.filter((h) => h.failedOn !== envId)
    if (JSON.stringify(k) === before) return
    this.log(`${envId} removed: its wants dropped`)
    this.write(k)
  }
}
