// Away, a switch per workspace: the records behind an AwayState and every rule that reads or joins them. No zod,
// so the window's first paint reads them without the wire shapes (away.ts re-exports them).
//
// Two layers, each record with its own stamp and writer:
//   all.code, all.work   every workspace of that kind at once: the "all workspaces" press, an older client's
//                        Code or Work switch, and the value each workspace starts from at the update
//   spaces[key]          one workspace's own switch (a key of src/shared/workspaceKey.ts)
// A workspace reads its own record while that is newer than its kind's, else its kind's. A key with no kind, or
// no key at all, is never away.
import type { AwayState } from './away'
import { awayKindsOf, awayStampsOf, awayWritersOf, type AwayKind } from './awayKinds'
import { kindOfKey } from './workspaceKey'

export interface AwayMark {
  on: boolean
  /** When it was pressed (epoch ms); 0 for a record nobody ever wrote. */
  at: number
  /** The environment id of the host where it was pressed. */
  by: string
}

export interface AwayRecords {
  all: Record<AwayKind, AwayMark>
  spaces: Record<string, AwayMark>
}

/** How many workspaces may hold a record of their own. One more turns every workspace off (`pruned`). */
export const MAX_AWAY_SPACES = 512

/**
 * The writer of an old reader's `code` or `work` when it is worked out from several records ("every workspace of
 * this kind is away"): no press of anyone's. Worked out as ON it is never taken: an older peer sending it back
 * would turn on a workspace he turned off. Worked out as OFF it is taken as the kind's off where it is newer than
 * what this host itself tells older readers (`joinKind`): an older hub between two current computers passes on
 * nothing else of a workspace he turned off, and the other computer must never stay more away than he set. That
 * is coarse (the whole kind turns off there) and safe; this host's own told value coming back changes nothing.
 */
export const AWAY_DERIVED_WRITER = 'derived'

const NEVER: AwayMark = { on: false, at: 0, by: '' }
const KINDS = ['code', 'work'] as const

/** Of two records for one thing, the newer; at one stamp, off. */
const newer = (a: AwayMark, b: AwayMark): AwayMark => (b.at > a.at || (b.at === a.at && a.on && !b.on) ? b : a)

/** Whether a workspace's own record still says something its kind's does not: it is newer, or as new and off under an on. */
const stands = (own: AwayMark, wide: AwayMark): boolean => own.at > wide.at || (own.at === wide.at && !own.on && wide.on)

const spacesOf = (records: AwayRecords, kind: AwayKind): AwayMark[] =>
  Object.keys(records.spaces)
    .filter((key) => kindOfKey(key) === kind)
    .map((key) => records.spaces[key])

/**
 * The records with every workspace record dropped that its kind's has overtaken, or whose key names no kind. Past
 * MAX_AWAY_SPACES nothing can be dropped safely (an off under an on would turn on), so every workspace turns off.
 */
function pruned(records: AwayRecords): AwayRecords {
  const spaces: Record<string, AwayMark> = {}
  for (const key of Object.keys(records.spaces)) {
    const kind = kindOfKey(key)
    if (kind && stands(records.spaces[key], records.all[kind])) spaces[key] = records.spaces[key]
  }
  if (Object.keys(spaces).length <= MAX_AWAY_SPACES) return { all: records.all, spaces }
  const top = (kind: AwayKind): number => Math.max(records.all[kind].at, ...spacesOf({ all: records.all, spaces }, kind).map((m) => m.at))
  return { all: { code: { on: false, at: top('code') + 1, by: '' }, work: { on: false, at: top('work') + 1, by: '' } }, spaces: {} }
}

/**
 * A state's records. One saved or sent before workspaces had switches holds `code` and `work` alone: each is its
 * kind's record, so every workspace starts from its kind's value and no thread changes at the update. A kind an
 * older host holds as worked out (AWAY_DERIVED_WRITER) is nobody's press: on, it reads as never written; off, it
 * is an off of that kind at its stamp, which a join takes only where it is news (`joinKind`).
 */
export function awayRecordsOf(state: AwayState): AwayRecords {
  if (state.all) return pruned({ all: { code: state.all.code, work: state.all.work }, spaces: state.spaces ?? {} })
  const on = awayKindsOf(state)
  const at = awayStampsOf(state)
  const by = awayWritersOf(state)
  const mark = (kind: AwayKind): AwayMark =>
    by[kind] !== AWAY_DERIVED_WRITER ? { on: on[kind], at: at[kind], by: by[kind] } : on[kind] ? NEVER : { on: false, at: at[kind], by: AWAY_DERIVED_WRITER }
  return { all: { code: mark('code'), work: mark('work') }, spaces: {} }
}

/** Which record answers for a workspace: `id` names it (`kind:code`, `kind:work`, or the key). None for a key with no kind. */
export function awayRecordFor(records: AwayRecords, key: string | null | undefined): { id: string; mark: AwayMark } | null {
  const kind = key ? kindOfKey(key) : undefined
  if (!key || !kind) return null
  const own = Object.hasOwn(records.spaces, key) ? records.spaces[key] : null
  return own && stands(own, records.all[kind]) ? { id: key, mark: own } : { id: `kind:${kind}`, mark: records.all[kind] }
}

/** Whether this workspace's switch is on. No key, or one that names no workspace, is off. */
export const awayOnFor = (state: AwayState, key: string | null | undefined): boolean => awayRecordFor(awayRecordsOf(state), key)?.mark.on ?? false

/** Whether any workspace of a kind is away: its kind's record, or one of its own. */
export const anyKindAway = (records: AwayRecords, kind: AwayKind): boolean => records.all[kind].on || spacesOf(records, kind).some((m) => m.on)

/** Whether any workspace's switch is on: a stretch runs while this holds. */
export function anySpaceAway(records: AwayRecords): boolean {
  return records.all.code.on || records.all.work.on || Object.keys(records.spaces).some((key) => records.spaces[key].on)
}

/**
 * What a reader one release behind is told for a kind: on only while every workspace of it is away. With no
 * workspace record the kind's own record goes out as it is. Else the value is worked out, and its stamp is one an
 * older host takes: past every record when on, and past every on record when off, so "off" is never refused for
 * being as old as the "on" it replaces.
 */
export function awayKindSeen(records: AwayRecords, kind: AwayKind): AwayMark {
  const spaces = spacesOf(records, kind)
  if (!spaces.length) return records.all[kind]
  const marks = [records.all[kind], ...spaces]
  const top = (on: boolean): number => Math.max(-1, ...marks.filter((m) => m.on === on).map((m) => m.at))
  const on = marks.every((m) => m.on)
  return { on, at: on ? top(true) : Math.max(top(false), top(true) + 1), by: AWAY_DERIVED_WRITER }
}

/** The state these records make: the records, and beside them the fields a reader one release behind understands. */
export function awayStateFrom(given: AwayRecords): AwayState {
  const records = pruned(given)
  const code = awayKindSeen(records, 'code')
  const work = awayKindSeen(records, 'work')
  const last = work.at > code.at ? work : code
  return {
    enabled: code.on && work.on,
    code: code.on,
    work: work.on,
    codeAt: code.at,
    workAt: work.at,
    at: last.at,
    by: last.by,
    codeBy: code.by,
    workBy: work.by,
    all: records.all,
    spaces: records.spaces
  }
}

const workedOut = (mark: AwayMark): boolean => mark.by === AWAY_DERIVED_WRITER

/**
 * One kind's record of two hosts' as one. Two presses, or two worked-out values: the newer, off at a tie. A
 * worked-out value against the other side's own records: an on is never taken; an off is taken only when it is
 * newer than what those records themselves tell an older reader for the kind. So a host's own told value coming
 * back through an older hub changes nothing, a second current computer behind that hub turns the kind off (never
 * more away than he set), and once the two exchange records directly the worked-out off gives way to the records
 * it stood for.
 */
function joinKind(a: AwayRecords, b: AwayRecords, kind: AwayKind): AwayMark {
  const x = a.all[kind]
  const y = b.all[kind]
  if (workedOut(x) === workedOut(y)) return newer(x, y)
  const [told, records] = workedOut(x) ? [x, b] : [y, a]
  return !told.on && told.at > awayKindSeen(records, kind).at ? told : records.all[kind]
}

/** Two hosts' records as one: each kind and each workspace by its own stamp, newest wins, off at a tie (a worked-out kind by `joinKind`). */
export function mergeAwayRecords(mine: AwayRecords, theirs: AwayRecords): AwayRecords {
  const spaces: Record<string, AwayMark> = { ...mine.spaces }
  for (const key of Object.keys(theirs.spaces)) spaces[key] = Object.hasOwn(spaces, key) ? newer(spaces[key], theirs.spaces[key]) : theirs.spaces[key]
  return pruned({ all: { code: joinKind(mine, theirs, 'code'), work: joinKind(mine, theirs, 'work') }, spaces })
}

/** A stamp for a press now: past everything this host holds for the kind, the stamp older readers were told included. */
const stampFor = (records: AwayRecords, kind: AwayKind, now: number): number => Math.max(now, awayKindSeen(records, kind).at + 1)

/**
 * Every workspace of the named kinds set at once: the kind's record takes the value and the workspaces' own
 * records go. Null when every one of them already reads that value.
 */
export function setAwayKinds(records: AwayRecords, kinds: Partial<Record<AwayKind, boolean>>, now: number, by: string): AwayRecords | null {
  const all = { ...records.all }
  let spaces = records.spaces
  let moved = false
  for (const kind of KINDS) {
    const on = kinds[kind]
    if (on === undefined) continue
    if (all[kind].on === on && spacesOf(records, kind).every((m) => m.on === on)) continue
    all[kind] = { on, at: stampFor(records, kind, now), by }
    spaces = Object.fromEntries(Object.entries(spaces).filter(([key]) => kindOfKey(key) !== kind))
    moved = true
  }
  return moved ? pruned({ all, spaces }) : null
}

/** One workspace's switch, written as its own record. `force` writes it though the value reads the same. Null: nothing to write, or no such kind of key. */
export function setAwaySpace(records: AwayRecords, key: string, on: boolean, now: number, by: string, force = false): AwayRecords | null {
  const kind = kindOfKey(key)
  const current = awayRecordFor(records, key)
  if (!kind || !current || (current.mark.on === on && !force)) return null
  return pruned({ all: records.all, spaces: { ...records.spaces, [key]: { on, at: stampFor(records, kind, now), by } } })
}

/** Whether two sets of records say the same: values and stamps, whoever wrote them. */
export function sameAwayRecords(a: AwayRecords, b: AwayRecords): boolean {
  const same = (x: AwayMark, y: AwayMark | undefined): boolean => !!y && x.on === y.on && x.at === y.at
  const keys = Object.keys(a.spaces)
  return (
    same(a.all.code, b.all.code) &&
    same(a.all.work, b.all.work) &&
    keys.length === Object.keys(b.spaces).length &&
    keys.every((key) => Object.hasOwn(b.spaces, key) && same(a.spaces[key], b.spaces[key]))
  )
}
