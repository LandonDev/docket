import {
  AWAY_OFF_STATE,
  AwayDecidedSchema,
  AwayStateSchema,
  anyAway,
  awayKindsChanged,
  awayKindsOf,
  awayStampsOf,
  awayWritersOf,
  awayStateOf,
  mergeAway,
  type AwayDecided,
  type AwayKind,
  type AwayKinds,
  type AwayState
} from '@shared/away'
import type { AwaySnapshot } from '@shared/contract-away'

export const AWAY_SETTING = 'away'
export const AWAY_DECIDED_SETTING = 'away:decided'
/** Set once another host has applied its Away state here: from then on the state saved here may be behind at a boot. */
export const AWAY_SYNCED_SETTING = 'away:synced'
/** How long a saved "on" this host wrote stays in doubt on a linked host with no peer state yet (the constructor). */
export const AWAY_DOUBT_MS = 2 * 60_000
/** Set at the first boot of a build that keeps `away:synced`: that boot cannot tell a host linked before it from one never linked. */
export const AWAY_MARKS_SETTING = 'away:marks'
/** The tally's write waits this long after its last count. */
export const AWAY_TALLY_MS = 1_000

export interface AwayDeps {
  getSetting(key: string): string | null
  setSetting(key: string, value: string | null): void
  environmentId: string
  now?: () => number
}

const parse = <T>(raw: string | null, schema: { safeParse(v: unknown): { success: boolean; data?: T } }): T | null => {
  if (!raw) return null
  try {
    const parsed = schema.safeParse(JSON.parse(raw))
    return parsed.success ? (parsed.data as T) : null
  } catch {
    return null
  }
}

/** What a flip asks for: `code` and `work` each set their own kind and leave the other; `enabled` (an older client's) sets both, and only when neither kind is named. */
export interface AwayFlip {
  enabled?: boolean
  code?: boolean
  work?: boolean
}

/** The kinds a flip leaves on, from the kinds on now. */
export const flipKinds = (now: AwayKinds, flip: AwayFlip): AwayKinds => {
  if (flip.code === undefined && flip.work === undefined) return flip.enabled === undefined ? now : { code: flip.enabled, work: flip.enabled }
  return { code: flip.code ?? now.code, work: flip.work ?? now.work }
}

/** The kinds a flip names: `code`, `work`, or both for an older client's `enabled`. */
const flipNames = (flip: AwayFlip): AwayKind[] =>
  flip.code === undefined && flip.work === undefined ? (flip.enabled === undefined ? [] : ['code', 'work']) : (['code', 'work'] as const).filter((k) => flip[k] !== undefined)

/** A listener hears the snapshot and the kinds whose switch changed (none: a tally write). */
export type AwayListener = (snapshot: AwaySnapshot, changed: AwayKind[]) => void

/**
 * Away from computer on this host: the state (`away`, one switch per kind
 * of thread) and the stretch's tally of decisions per thread
 * (`away:decided`), both in the settings table. `set` is the person's flip,
 * stamped here; `apply` is a peer's, taken only when newer
 * (remote/awaySync.ts). Every change, and every tally write, reaches the
 * listeners: the sockets' `away` push and the registry. A row written by an
 * older build (`enabled` alone) reads as both kinds at that value.
 */
export class AwayService {
  private state: AwayState
  private decided: AwayDecided
  private readonly listeners = new Set<AwayListener>()
  /** Per kind, whether the saved state is known current since this boot. A kind another host may have turned off
   *  while this one was down (the state was synced, or last set elsewhere) is not away until a peer's state arrives
   *  or he flips that kind here: every decision Away makes reads `on`, so none is made from a stale "on". */
  private readonly fresh: Record<AwayKind, boolean>
  private tallyTimer: ReturnType<typeof setTimeout> | null = null
  private readonly now: () => number

  constructor(private readonly deps: AwayDeps) {
    this.now = deps.now ?? Date.now
    const stored = parse<AwayState>(deps.getSetting(AWAY_SETTING), AwayStateSchema) ?? AWAY_OFF_STATE
    this.state = awayStateOf(awayKindsOf(stored), stored.at, stored.by, awayStampsOf(stored), awayWritersOf(stored))
    this.decided = parse<AwayDecided>(deps.getSetting(AWAY_DECIDED_SETTING), AwayDecidedSchema) ?? { since: 0, threads: [] }
    // A saved "on" may be one he turned off on another host while this one was down, and each kind is judged by its
    // own writer (he turns Code on at the Mac and Work off at the box: one writer for both let a host pass the
    // other's Code for its own). A kind another host wrote: not away until a peer's state or his press confirms it.
    // A kind written here, on a host with a linked peer (one has synced its state here, or this is the first boot
    // of the build that keeps these marks and cannot tell): in doubt until the first peer state arrives, which a
    // live link brings in seconds, or AWAY_DOUBT_MS pass with none; then it stands, so a box deployed at night
    // while his Mac sleeps still answers for him. No linked peer: it stands now.
    const first = deps.getSetting(AWAY_MARKS_SETTING) === null
    if (first) deps.setSetting(AWAY_MARKS_SETTING, '1')
    const saved = awayKindsOf(stored)
    const writers = awayWritersOf(stored)
    const linked = deps.getSetting(AWAY_SYNCED_SETTING) !== null || first
    const elsewhere = (kind: AwayKind): boolean => !!writers[kind] && writers[kind] !== deps.environmentId
    const doubted = (kind: AwayKind): boolean => saved[kind] && (elsewhere(kind) || linked)
    this.fresh = { code: !doubted('code'), work: !doubted('work') }
    // The kinds whose doubt ends by itself: written here, so only a linked peer's newer word could differ.
    const own = (['code', 'work'] as const).filter((kind) => doubted(kind) && !elsewhere(kind))
    if (own.length) {
      this.doubtTimer = setTimeout(() => {
        this.doubtTimer = null
        this.change(() => {
          for (const kind of own) this.fresh[kind] = true
          return false
        })
      }, AWAY_DOUBT_MS)
      this.doubtTimer.unref?.()
    }
  }

  /** The end of a doubt about a saved "on" this host wrote (see the constructor). */
  private doubtTimer: ReturnType<typeof setTimeout> | null = null

  /** Whether every kind's state is known current since this boot. */
  confirmed(): boolean {
    return this.fresh.code && this.fresh.work
  }

  /** The kinds as threads read them: on, and known current. */
  private effective(): AwayKinds {
    const raw = awayKindsOf(this.state)
    return { code: raw.code && this.fresh.code, work: raw.work && this.fresh.work }
  }

  /** A change of the state or of what is known current: the listeners hear the kinds whose effect moved (a kind
   *  confirmed on is a flip to them, and the registry answers what waited), else a plain push when the state moved. */
  private change(fn: () => boolean): boolean {
    const before = this.effective()
    const moved = fn()
    const after = this.effective()
    const changed = (['code', 'work'] as const).filter((k) => before[k] !== after[k])
    if (changed.length || moved) this.emit(changed)
    return moved
  }

  /** Whether threads of this kind are away. There is no "is he away" without a kind: ask per thread (`awayKindOf` its scope). */
  on(kind: AwayKind): boolean {
    return this.effective()[kind]
  }

  kinds(): AwayKinds {
    return awayKindsOf(this.state)
  }

  get(): AwaySnapshot {
    return { state: this.state, decided: this.decided }
  }

  /** The person's flip. A flip that leaves every kind as it was changes nothing. */
  set(flip: AwayFlip): AwayState {
    this.change(() => {
      // His own word on a kind, the same value again included, is the newest there is: that kind is current.
      for (const kind of flipNames(flip)) this.fresh[kind] = true
      const next = flipKinds(this.kinds(), flip)
      const now = this.kinds()
      if (next.code === now.code && next.work === now.work) return false
      const at = this.now()
      const stamps = awayStampsOf(this.state)
      const writers = awayWritersOf(this.state)
      for (const kind of awayKindsChanged(this.state, awayStateOf(next, at, ''))) {
        stamps[kind] = at
        writers[kind] = this.deps.environmentId
      }
      this.take(awayStateOf(next, at, this.deps.environmentId, stamps, writers))
      return true
    })
    return this.state
  }

  /** A peer's state, merged kind by kind: each kind taken when its stamp is newer than this host's (`mergeAway`). An older peer's `enabled` alone is both kinds, stamped `at`. It confirms both kinds. */
  apply(incoming: AwayState): boolean {
    if (this.deps.getSetting(AWAY_SYNCED_SETTING) === null) this.deps.setSetting(AWAY_SYNCED_SETTING, '1')
    return this.change(() => {
      this.fresh.code = true
      this.fresh.work = true
      return this.merge(incoming)
    })
  }

  private merge(incoming: AwayState): boolean {
    const state = mergeAway(this.state, incoming)
    if (state.at === this.state.at && state.codeAt === this.state.codeAt && state.workAt === this.state.workAt) return false
    if (!awayKindsChanged(this.state, state).length) {
      // Same value, newer stamp: keep the stamp so the hosts agree, tell nobody.
      this.state = state
      this.deps.setSetting(AWAY_SETTING, JSON.stringify(state))
      return false
    }
    this.take(state)
    return true
  }

  /** One decision (an away notice) on `sessionId`, written within a second. */
  count(sessionId: string): void {
    const threads = this.decided.threads.map((t) => (t.sessionId === sessionId ? { ...t, count: t.count + 1 } : t))
    if (!threads.some((t) => t.sessionId === sessionId)) threads.push({ sessionId, count: 1 })
    this.decided = { since: this.decided.since, threads }
    if (this.tallyTimer) return
    this.tallyTimer = setTimeout(() => {
      this.tallyTimer = null
      this.writeTally()
      this.emit([])
    }, AWAY_TALLY_MS)
  }

  onChange(listener: AwayListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  dispose(): void {
    if (this.doubtTimer) clearTimeout(this.doubtTimer)
    this.doubtTimer = null
    if (this.tallyTimer) {
      clearTimeout(this.tallyTimer)
      this.tallyTimer = null
      this.writeTally()
    }
    this.listeners.clear()
  }

  private take(state: AwayState): void {
    const wasAway = anyAway(this.state)
    this.state = state
    this.deps.setSetting(AWAY_SETTING, JSON.stringify(state))
    // A stretch runs while any kind is away: the first kind on starts its own
    // tally, a second kind joins it, and the last one off keeps it for the
    // return toast.
    if (!wasAway && anyAway(state)) {
      if (this.tallyTimer) clearTimeout(this.tallyTimer)
      this.tallyTimer = null
      this.decided = { since: state.at, threads: [] }
      this.writeTally()
    }
  }

  private writeTally(): void {
    this.deps.setSetting(AWAY_DECIDED_SETTING, JSON.stringify(this.decided))
  }

  private emit(changed: AwayKind[]): void {
    const snapshot = this.get()
    for (const listener of this.listeners) listener(snapshot, changed)
  }
}
