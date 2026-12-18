import {
  AWAY_OFF_STATE,
  AwayDecidedSchema,
  AwayStateSchema,
  anySpaceAway,
  awayRecordFor,
  awayRecordsOf,
  awayStateFrom,
  mergeAwayRecords,
  sameAwayRecords,
  setAwayKinds,
  setAwaySpace,
  type AwayDecided,
  type AwayKind,
  type AwayMark,
  type AwayRecords,
  type AwayState
} from '@shared/away'
import type { AwaySnapshot } from '@shared/contract-away'
import { kindOfKey } from '@shared/workspaceKey'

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

/**
 * What a flip asks for. `space`: one workspace's switch, by its key. `enabled`: every workspace (the "all
 * workspaces" press, and a client that knows one switch). `code` and `work` (a client one release behind): every
 * workspace of that kind. The narrowest one named is the flip: `space`, else `code`/`work`, else `enabled`.
 */
export interface AwayFlip {
  enabled?: boolean
  code?: boolean
  work?: boolean
  space?: { key: string; on: boolean }
}

/** The kinds a flip sets whole, with their values: `code`, `work`, or both for `enabled`; none for a workspace's flip. */
export const flipKinds = (flip: AwayFlip): Partial<Record<AwayKind, boolean>> => {
  if (flip.space) return {}
  if (flip.code === undefined && flip.work === undefined) return flip.enabled === undefined ? {} : { code: flip.enabled, work: flip.enabled }
  return { ...(flip.code === undefined ? {} : { code: flip.code }), ...(flip.work === undefined ? {} : { work: flip.work }) }
}

/**
 * What a change moved. `has(key)`: whether that workspace's answer (`on`) changed, a workspace confirmed on
 * included. `any`: whether some workspace's did. `moved`: whether the records changed at all (a newer stamp for
 * the same value counts), which is what the other hosts are sent.
 */
export interface AwayChange {
  any: boolean
  moved: boolean
  has(key: string | null | undefined): boolean
}
export const NO_AWAY_CHANGE: AwayChange = { any: false, moved: false, has: () => false }

/** A listener hears the snapshot and what changed (nothing: a tally write). */
export type AwayListener = (snapshot: AwaySnapshot, change: AwayChange) => void

const KINDS = ['code', 'work'] as const
const kindId = (kind: AwayKind): string => `kind:${kind}`

/** A workspace's answer from the records and the records in doubt: on, and known current. */
const answers = (records: AwayRecords, doubt: ReadonlySet<string>, key: string | null | undefined): boolean => {
  const record = awayRecordFor(records, key)
  return !!record && record.mark.on && !doubt.has(record.id)
}

/**
 * Away from computer on this host: the state (`away`, a switch per
 * workspace over one per kind, src/shared/awaySpaces.ts) and the stretch's
 * tally of decisions per thread (`away:decided`), both in the settings
 * table. `set` is the person's flip, stamped here; `apply` is a peer's,
 * each record taken only when newer (remote/awaySync.ts). Every change, and
 * every tally write, reaches the listeners: the sockets' `away` push and
 * the registry. A row written before workspaces had switches (`code` and
 * `work` alone) reads as each kind's record: every workspace starts from
 * its kind's value, so no thread changes at the update.
 */
export class AwayService {
  private records: AwayRecords
  private state: AwayState
  private decided: AwayDecided
  private readonly listeners = new Set<AwayListener>()
  /** The records (`kind:code`, `kind:work`, or a workspace's key) not known current since this boot. A saved "on"
   *  another host may have turned off while this one was down (the state was synced, or last set elsewhere) is
   *  not away until a peer's state arrives or he flips it here: every decision Away makes reads `on`, so none is
   *  made from a stale "on". Doubt only ever turns an answer off. */
  private readonly doubt = new Set<string>()
  private tallyTimer: ReturnType<typeof setTimeout> | null = null
  private readonly now: () => number

  constructor(private readonly deps: AwayDeps) {
    this.now = deps.now ?? Date.now
    const stored = parse<AwayState>(deps.getSetting(AWAY_SETTING), AwayStateSchema) ?? AWAY_OFF_STATE
    this.records = awayRecordsOf(stored)
    this.state = awayStateFrom(this.records)
    this.decided = parse<AwayDecided>(deps.getSetting(AWAY_DECIDED_SETTING), AwayDecidedSchema) ?? { since: 0, threads: [] }
    // A saved "on" may be one he turned off on another host while this one was down, and each record is judged by
    // its own writer (he turns one workspace on at the Mac and another off at the box: one writer for all let a
    // host pass the other's for its own). A record another host wrote: not away until a peer's state or his press
    // confirms it. A record written here, on a host with a linked peer (one has synced its state here, or this is
    // the first boot of the build that keeps these marks and cannot tell): in doubt until the first peer state
    // arrives, which a live link brings in seconds, or AWAY_DOUBT_MS pass with none; then it stands, so a box
    // deployed at night while his Mac sleeps still answers for him. No linked peer: it stands now.
    const first = deps.getSetting(AWAY_MARKS_SETTING) === null
    if (first) deps.setSetting(AWAY_MARKS_SETTING, '1')
    const linked = deps.getSetting(AWAY_SYNCED_SETTING) !== null || first
    const elsewhere = (mark: AwayMark): boolean => !!mark.by && mark.by !== deps.environmentId
    const marks: [string, AwayMark][] = [...KINDS.map((kind): [string, AwayMark] => [kindId(kind), this.records.all[kind]]), ...Object.entries(this.records.spaces)]
    // The records whose doubt ends by itself: written here, so only a linked peer's newer word could differ.
    const own: string[] = []
    for (const [id, mark] of marks) {
      if (!mark.on || !(elsewhere(mark) || linked)) continue
      this.doubt.add(id)
      if (!elsewhere(mark)) own.push(id)
    }
    if (own.length) {
      this.doubtTimer = setTimeout(() => {
        this.doubtTimer = null
        this.change(() => {
          for (const id of own) this.doubt.delete(id)
          return false
        })
      }, AWAY_DOUBT_MS)
      this.doubtTimer.unref?.()
    }
  }

  /** The end of a doubt about a saved "on" this host wrote (see the constructor). */
  private doubtTimer: ReturnType<typeof setTimeout> | null = null

  /** Whether every record is known current since this boot. */
  confirmed(): boolean {
    return this.doubt.size === 0
  }

  /** A change of the records or of what is known current: the listeners hear which workspaces' answers moved (one
   *  confirmed on is a flip to them, and the registry answers what waited), else a plain push when the records moved. */
  private change(fn: () => boolean): boolean {
    const before = this.records
    const doubted = new Set(this.doubt)
    const moved = fn()
    const after = this.records
    const now = new Set(this.doubt)
    const has = (key: string | null | undefined): boolean => answers(before, doubted, key) !== answers(after, now, key)
    const wide = (records: AwayRecords, doubt: ReadonlySet<string>, kind: AwayKind): boolean => records.all[kind].on && !doubt.has(kindId(kind))
    const any =
      KINDS.some((kind) => wide(before, doubted, kind) !== wide(after, now, kind)) ||
      [...Object.keys(before.spaces), ...Object.keys(after.spaces)].some(has)
    if (any || moved) this.emit({ any, moved, has })
    return moved
  }

  /**
   * Whether this workspace is away, by its key (src/shared/workspaceKey.ts; server/workspaceKeys.ts names a
   * thread's). There is no "is he away" without a workspace, and no key, or one that names no workspace, is not
   * away: ask per thread, at the moment of the question.
   */
  on(key: string | null | undefined): boolean {
    return answers(this.records, this.doubt, key)
  }

  /** Whether every workspace of a kind is away: the kind's record is on and out of doubt, and so is each workspace that holds its own. */
  every(kind: AwayKind): boolean {
    if (!this.records.all[kind].on || this.doubt.has(kindId(kind))) return false
    return Object.keys(this.records.spaces).every((key) => kindOfKey(key) !== kind || answers(this.records, this.doubt, key))
  }

  /**
   * Away for a thread of another computer asking here (the Mac bridge): by the workspace key its own host names
   * (`space`). A host one release behind names none: its thread is away only while every workspace of its kind
   * is. A call that names no thread, only while every workspace is. Both err toward asking him.
   */
  forCaller(caller: { scope?: unknown; space?: unknown } | null): boolean {
    if (!caller) return this.every('code') && this.every('work')
    if (typeof caller.space === 'string' && caller.space) return this.on(caller.space)
    return this.every(caller.scope === 'work' ? 'work' : 'code')
  }

  get(): AwaySnapshot {
    return { state: this.state, decided: this.decided, ...(this.spacesHeld ? { spacesHeld: true } : {}) }
  }

  /**
   * A workspace is gone from the one host it lived on: its own record, where it still says on, is written off, so
   * a workspace made later under the same key does not start away and no stretch stays open for nothing. The off
   * travels to the other hosts as any record does. Nobody's press: it confirms nothing and is never held.
   */
  forget(key: string | null | undefined): void {
    if (!key || !Object.hasOwn(this.records.spaces, key) || !this.records.spaces[key].on) return
    this.change(() => {
      const next = setAwaySpace(this.records, key, false, this.now(), this.deps.environmentId, true)
      this.doubt.delete(key)
      return next ? this.take(next) : false
    })
  }

  /** Why one workspace cannot be set alone now, or null while it can (`holdSpaces`). */
  private spacesHeld: string | null = null

  /**
   * AwaySync's word that a host this one sends its state to runs the older build (its `away.get` holds no
   * records), or that none does any more. While one does, a press on one workspace is refused with `reason`: that
   * host would pass on only "all of a kind", and his other computers would read the press coarsely or not at all
   * (awaySpaces.ts `joinKind` keeps them from ever reading MORE away; this keeps them from reading differently).
   */
  holdSpaces(reason: string | null): void {
    if (this.spacesHeld === reason) return
    this.spacesHeld = reason
    // No record moved: the windows hear it so they stop, or start again, offering one workspace alone.
    this.emit(NO_AWAY_CHANGE)
  }

  /** The person's flip. A flip that leaves every workspace it names as it was changes nothing. Throws while one workspace alone is held. */
  set(flip: AwayFlip): AwayState {
    if (flip.space && this.spacesHeld) throw new Error(this.spacesHeld)
    this.change(() => {
      const at = this.now()
      const by = this.deps.environmentId
      if (flip.space) {
        const { key, on } = flip.space
        const record = awayRecordFor(this.records, key)
        if (!record) return false
        // His own word on this workspace is the newest there is for it. Where the record that answers for it is in
        // doubt (another host's, or all of its kind's), his word is written as this workspace's own, the same
        // value again included: it confirms this workspace and no other.
        const next = setAwaySpace(this.records, key, on, at, by, this.doubt.has(record.id))
        this.doubt.delete(key)
        return next ? this.take(next) : false
      }
      const kinds = flipKinds(flip)
      // His own word on a whole kind, the same value again included, is the newest there is: it is current.
      for (const kind of KINDS) {
        if (kinds[kind] === undefined) continue
        this.doubt.delete(kindId(kind))
        for (const key of [...this.doubt]) if (kindOfKey(key) === kind) this.doubt.delete(key)
      }
      const next = setAwayKinds(this.records, kinds, at, by)
      return next ? this.take(next) : false
    })
    return this.state
  }

  /**
   * A peer's state, merged record by record: each kind's and each workspace's taken when its stamp is newer than
   * this host's, off at a tie (`mergeAwayRecords`). A peer one release behind sends `code` and `work` alone: each
   * is its kind's record, and one it only worked out from this side's records is nobody's press and is not taken.
   * It confirms every record.
   */
  apply(incoming: AwayState): boolean {
    if (this.deps.getSetting(AWAY_SYNCED_SETTING) === null) this.deps.setSetting(AWAY_SYNCED_SETTING, '1')
    return this.change(() => {
      this.doubt.clear()
      const next = mergeAwayRecords(this.records, awayRecordsOf(incoming))
      return sameAwayRecords(next, this.records) ? false : this.take(next)
    })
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
      this.emit(NO_AWAY_CHANGE)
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

  private take(records: AwayRecords): true {
    const wasAway = anySpaceAway(this.records)
    this.records = records
    this.state = awayStateFrom(records)
    this.deps.setSetting(AWAY_SETTING, JSON.stringify(this.state))
    // A stretch runs while any workspace is away: the first one on starts its
    // own tally, the next joins it, and the last one off keeps it for the
    // return toast.
    if (!wasAway && anySpaceAway(records)) {
      if (this.tallyTimer) clearTimeout(this.tallyTimer)
      this.tallyTimer = null
      // It starts at the press that began it: the newest record that is on.
      const on = [records.all.code, records.all.work, ...Object.values(records.spaces)].filter((mark) => mark.on)
      this.decided = { since: Math.max(...on.map((mark) => mark.at)), threads: [] }
      this.writeTally()
    }
    return true
  }

  private writeTally(): void {
    this.deps.setSetting(AWAY_DECIDED_SETTING, JSON.stringify(this.decided))
  }

  private emit(change: AwayChange): void {
    const snapshot = this.get()
    for (const listener of this.listeners) listener(snapshot, change)
  }
}
