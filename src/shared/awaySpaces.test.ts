import { describe, expect, it } from 'vitest'
import { AwayStateSchema, anyAway, mergeAway, type AwayState } from './away'
import { awayKindsOf, awayStampsOf, awayStateOf, awayWritersOf } from './awayKinds'
import {
  AWAY_DERIVED_WRITER,
  MAX_AWAY_SPACES,
  awayOnFor,
  awayRecordFor,
  awayRecordsOf,
  awayStateFrom,
  mergeAwayRecords,
  sameAwayRecords,
  setAwayKinds,
  setAwaySpace,
  type AwayRecords
} from './awaySpaces'

const REPO = 'code:wl_app'
const SOLO = 'code:env_a:ws_notes'
const JOB = 'job:acme'
const OTHER_JOB = 'job:env_a:ws_side'
const CODE_KEYS = [REPO, SOLO, 'chats']
const WORK_KEYS = [JOB, OTHER_JOB, 'workChats']
const KEYS = [...CODE_KEYS, ...WORK_KEYS]

const NONE: AwayRecords = { all: { code: { on: false, at: 0, by: '' }, work: { on: false, at: 0, by: '' } }, spaces: {} }
const on = (records: AwayRecords): string[] => KEYS.filter((key) => awayOnFor(awayStateFrom(records), key))
const space = (records: AwayRecords, key: string, value: boolean, now: number, by = 'env_a'): AwayRecords => setAwaySpace(records, key, value, now, by) ?? records
const kinds = (records: AwayRecords, flip: { code?: boolean; work?: boolean }, now: number, by = 'env_a'): AwayRecords => setAwayKinds(records, flip, now, by) ?? records

describe('one switch per workspace', () => {
  it('turns one workspace on and leaves every other off', () => {
    for (const key of KEYS) expect(on(space(NONE, key, true, 10)), key).toEqual([key])
  })

  it('turns one workspace off and leaves every other on', () => {
    const all = kinds(NONE, { code: true, work: true }, 10)
    expect(on(all)).toEqual(KEYS)
    for (const key of KEYS) expect(on(space(all, key, false, 20)), key).toEqual(KEYS.filter((k) => k !== key))
  })

  it('reads no key, an unknown shape of key and a prototype name as not away, whatever is on', () => {
    const all = kinds(NONE, { code: true, work: true }, 10)
    const state = awayStateFrom(all)
    for (const key of [undefined, null, '', 'code', 'code:', 'job:', 'job', 'work', 'repo:x', 'toString', '__proto__', 'constructor', 'Chats', ' chats'])
      expect(awayOnFor(state, key), String(key)).toBe(false)
    expect(awayRecordFor(all, 'hasOwnProperty')).toBeNull()
  })

  it('reads a workspace nobody ever flipped by its kind: a new workspace joins its kind', () => {
    const state = awayStateFrom(kinds(NONE, { code: true }, 10))
    expect(awayOnFor(state, 'code:wl_new')).toBe(true)
    expect(awayOnFor(state, 'job:new')).toBe(false)
  })

  it('writes nothing for a value a workspace already reads', () => {
    expect(setAwaySpace(NONE, REPO, false, 10, 'env_a')).toBeNull()
    expect(setAwaySpace(kinds(NONE, { code: true }, 10), REPO, true, 20, 'env_a')).toBeNull()
    expect(setAwaySpace(NONE, 'nonsense', true, 10, 'env_a')).toBeNull()
  })

  it('all workspaces: one press sets every one and clears their own records', () => {
    let records = space(space(NONE, REPO, true, 10), JOB, true, 11)
    records = kinds(records, { code: true, work: true }, 20)
    expect(on(records)).toEqual(KEYS)
    expect(records.spaces).toEqual({})
    records = space(records, SOLO, false, 30)
    records = kinds(records, { code: false, work: false }, 40)
    expect(on(records)).toEqual([])
    expect(records.spaces).toEqual({})
  })

  it('all of one kind leaves the other kind as it is', () => {
    const records = kinds(space(NONE, JOB, true, 10), { code: true }, 20)
    expect(on(records)).toEqual([...CODE_KEYS, JOB])
    expect(on(kinds(records, { code: false }, 30))).toEqual([JOB])
  })

  it('a press here is always the newest this host holds, though its clock stands still or runs behind', () => {
    let records = kinds(NONE, { code: true }, 1_000)
    records = space(records, REPO, false, 5)
    expect(awayOnFor(awayStateFrom(records), REPO)).toBe(false)
    records = space(records, REPO, true, 5)
    expect(awayOnFor(awayStateFrom(records), REPO)).toBe(true)
    records = kinds(records, { code: false }, 5)
    expect(on(records)).toEqual([])
  })
})

describe('the update: each workspace starts from its kind', () => {
  const before = (code: boolean, work: boolean): AwayState => awayStateOf({ code, work }, 200, 'env_box', { code: 100, work: 200 }, { code: 'env_mac', work: 'env_box' })

  it('Code alone on: every repo and Chats are away, no job and no Work chat', () => {
    const state = AwayStateSchema.parse(before(true, false))
    expect(KEYS.filter((key) => awayOnFor(state, key))).toEqual(CODE_KEYS)
  })

  it('Work alone on: every job and the Work chats are away, no repo and no chat', () => {
    const state = AwayStateSchema.parse(before(false, true))
    expect(KEYS.filter((key) => awayOnFor(state, key))).toEqual(WORK_KEYS)
  })

  it('both on, and both off', () => {
    expect(KEYS.filter((key) => awayOnFor(before(true, true), key))).toEqual(KEYS)
    expect(KEYS.filter((key) => awayOnFor(before(false, false), key))).toEqual([])
  })

  it('a far older state with `enabled` alone is both kinds at that value', () => {
    expect(KEYS.filter((key) => awayOnFor({ enabled: true, at: 5, by: 'env_mac' }, key))).toEqual(KEYS)
    expect(KEYS.filter((key) => awayOnFor({ enabled: false, at: 5, by: 'env_mac' }, key))).toEqual([])
  })

  it('keeps each kind its stamp and writer, and writes the same old fields back', () => {
    const state = awayStateFrom(awayRecordsOf(before(true, false)))
    expect(state).toMatchObject({ enabled: false, code: true, work: false, codeAt: 100, workAt: 200, codeBy: 'env_mac', workBy: 'env_box' })
    expect(state.all).toEqual({ code: { on: true, at: 100, by: 'env_mac' }, work: { on: false, at: 200, by: 'env_box' } })
  })
})

describe('what a reader one release behind is told', () => {
  it('`enabled` only while every workspace is away, each kind only while all of that kind are', () => {
    let records = kinds(NONE, { code: true, work: true }, 10)
    expect(awayStateFrom(records)).toMatchObject({ enabled: true, code: true, work: true })
    records = space(records, JOB, false, 20)
    expect(awayStateFrom(records)).toMatchObject({ enabled: false, code: true, work: false })
    records = space(records, JOB, true, 30)
    expect(awayStateFrom(records)).toMatchObject({ enabled: true, code: true, work: true })
  })

  it('one workspace on does not read as its kind on', () => {
    expect(awayStateFrom(space(NONE, REPO, true, 10))).toMatchObject({ enabled: false, code: false, work: false })
  })

  it('every change of a kind this host makes goes out under a newer stamp, so an older host takes it', () => {
    let records = kinds(NONE, { code: true }, 10)
    let last = awayStateFrom(records)
    const steps: [string, boolean][] = [[REPO, false], [SOLO, false], [REPO, true], [SOLO, true], ['chats', false], ['chats', true]]
    for (const [key, value] of steps) {
      records = space(records, key, value, 10)
      const next = awayStateFrom(records)
      expect(next.codeAt!, `${key} ${value}`).toBeGreaterThan(last.codeAt!)
      last = next
    }
    expect(last.code).toBe(true)
  })

  it('an older host that merges the told state follows it: off when one workspace turns off, on when all are on again', () => {
    // The older host's own merge: per kind, newest stamp wins.
    const older = (mine: AwayState, theirs: AwayState): AwayState => {
      const k = awayKindsOf(mine), at = awayStampsOf(mine), by = awayWritersOf(mine)
      const tk = awayKindsOf(theirs), tat = awayStampsOf(theirs), tby = awayWritersOf(theirs)
      for (const kind of ['code', 'work'] as const) if (tat[kind] > at[kind]) { k[kind] = tk[kind]; at[kind] = tat[kind]; by[kind] = tby[kind] }
      return awayStateOf(k, Math.max(mine.at, theirs.at), theirs.at > mine.at ? theirs.by : mine.by, at, by)
    }
    let records = kinds(NONE, { code: true }, 10)
    let peer = older({ enabled: false, at: 0, by: '' }, awayStateFrom(records))
    expect(peer.code).toBe(true)
    records = space(records, REPO, false, 20)
    peer = older(peer, awayStateFrom(records))
    expect(peer.code).toBe(false)
    records = space(records, REPO, true, 20)
    peer = older(peer, awayStateFrom(records))
    expect(peer.code).toBe(true)
  })

  it('marks a worked-out kind as nobody\'s press, and a plain kind record with its true writer', () => {
    expect(awayStateFrom(kinds(NONE, { code: true }, 10, 'env_a')).codeBy).toBe('env_a')
    expect(awayStateFrom(space(kinds(NONE, { code: true }, 10), REPO, false, 20)).codeBy).toBe(AWAY_DERIVED_WRITER)
  })
})

describe('an older peer or client', () => {
  it('its Code or Work press sets every workspace of that kind, and no workspace of the other', () => {
    const mine = awayStateFrom(space(space(NONE, JOB, true, 10), REPO, false, 11))
    const theirs = awayStateOf({ code: true, work: false }, 50, 'env_old', { code: 50, work: 0 }, { code: 'env_old', work: '' })
    expect(KEYS.filter((key) => awayOnFor(mergeAway(mine, theirs), key))).toEqual([...CODE_KEYS, JOB])
    const off = awayStateOf({ code: false, work: false }, 60, 'env_old', { code: 60, work: 60 }, { code: 'env_old', work: 'env_old' })
    expect(KEYS.filter((key) => awayOnFor(mergeAway(mergeAway(mine, theirs), off), key))).toEqual([])
  })

  it('its echo of what this host told it changes nothing: one workspace off stays the only one off', () => {
    const mine = awayStateFrom(space(kinds(NONE, { code: true }, 10), REPO, false, 20))
    // What the older host now holds for Code: off, as told, written by nobody.
    const echo: AwayState = { enabled: false, code: mine.code, work: mine.work, codeAt: mine.codeAt, workAt: mine.workAt, at: mine.at, by: mine.by, codeBy: mine.codeBy, workBy: mine.workBy }
    expect(sameAwayRecords(awayRecordsOf(mergeAway(mine, echo)), awayRecordsOf(mine))).toBe(true)
    // Even under a later stamp, and even when it says on: a worked-out value is nobody's press.
    for (const code of [true, false]) {
      const later = { ...echo, code, codeAt: 9_999, at: 9_999 }
      expect(KEYS.filter((key) => awayOnFor(mergeAway(mine, later), key)), String(code)).toEqual(CODE_KEYS.filter((k) => k !== REPO))
    }
  })

  it('an older host that updates holding a worked-out kind starts that kind from nothing and takes the records', () => {
    const truth = space(kinds(NONE, { code: true }, 10, 'env_box'), REPO, false, 20, 'env_box')
    const told = awayStateFrom(truth)
    const saved: AwayState = { enabled: false, code: told.code, work: told.work, codeAt: told.codeAt, workAt: told.workAt, at: told.at, by: told.by, codeBy: told.codeBy, workBy: told.workBy }
    expect(awayRecordsOf(saved).all.code).toEqual({ on: false, at: 0, by: '' })
    const joined = mergeAwayRecords(awayRecordsOf(saved), truth)
    expect(sameAwayRecords(joined, truth)).toBe(true)
    // and the other way round, the box keeps every workspace as it was
    expect(sameAwayRecords(mergeAwayRecords(truth, awayRecordsOf(saved)), truth)).toBe(true)
  })

  it('an older press after a newer workspace flip leaves that flip standing', () => {
    const mine = awayStateFrom(space(NONE, REPO, false, 100))
    const press = awayStateOf({ code: true, work: false }, 50, 'env_old', { code: 50, work: 0 }, { code: 'env_old', work: '' })
    // REPO was never written (it read off already), so the kind's press at 50 turns it on with the rest.
    expect(awayOnFor(mergeAway(mine, press), REPO)).toBe(true)
    const flipped = awayStateFrom(space(kinds(NONE, { code: true }, 10), REPO, false, 100))
    expect(awayOnFor(mergeAway(flipped, press), REPO)).toBe(false)
    expect(awayOnFor(mergeAway(flipped, press), SOLO)).toBe(true)
  })
})

describe('two computers', () => {
  const a = space(kinds(NONE, { work: true }, 10, 'env_a'), REPO, true, 30, 'env_a')
  const b = space(space(kinds(NONE, { work: true }, 5, 'env_b'), JOB, false, 20, 'env_b'), SOLO, true, 25, 'env_b')

  it('join to the same records whichever way round, and a second join changes nothing', () => {
    const ab = mergeAwayRecords(a, b)
    const ba = mergeAwayRecords(b, a)
    expect(sameAwayRecords(ab, ba)).toBe(true)
    expect(sameAwayRecords(mergeAwayRecords(ab, b), ab)).toBe(true)
    expect(sameAwayRecords(mergeAwayRecords(ab, a), ab)).toBe(true)
    expect(on(ab)).toEqual([REPO, SOLO, OTHER_JOB, 'workChats'])
  })

  it('a flip of one workspace on one computer reaches the other and moves no other workspace there', () => {
    const before = on(b)
    const flipped = space(b, REPO, true, 40, 'env_a')
    const after = on(mergeAwayRecords(b, { all: NONE.all, spaces: { [REPO]: flipped.spaces[REPO] } }))
    expect(after).toEqual([...before, REPO].sort((x, y) => KEYS.indexOf(x) - KEYS.indexOf(y)))
  })

  it('takes an older record for nothing', () => {
    const newer: AwayRecords = { all: NONE.all, spaces: { [REPO]: { on: false, at: 50, by: 'env_a' } } }
    const stale = space(NONE, REPO, true, 40)
    expect(awayOnFor(awayStateFrom(mergeAwayRecords(newer, stale)), REPO)).toBe(false)
    expect(awayOnFor(awayStateFrom(mergeAwayRecords(stale, newer)), REPO)).toBe(false)
  })

  it('at one stamp, off wins: for a workspace, for a kind, and for a workspace against its kind', () => {
    const mark = (value: boolean) => ({ on: value, at: 7, by: 'x' })
    const one = (value: boolean): AwayRecords => ({ all: NONE.all, spaces: { [REPO]: mark(value) } })
    expect(awayOnFor(awayStateFrom(mergeAwayRecords(one(true), one(false))), REPO)).toBe(false)
    expect(awayOnFor(awayStateFrom(mergeAwayRecords(one(false), one(true))), REPO)).toBe(false)
    const wide = (value: boolean): AwayRecords => ({ all: { ...NONE.all, code: mark(value) }, spaces: {} })
    expect(on(mergeAwayRecords(wide(true), wide(false)))).toEqual([])
    expect(on(mergeAwayRecords(wide(false), wide(true)))).toEqual([])
    expect(on(mergeAwayRecords(wide(true), one(false)))).toEqual(CODE_KEYS.filter((k) => k !== REPO))
    expect(on(mergeAwayRecords(wide(false), one(true)))).toEqual([])
  })

  it('all workspaces on one computer overtakes an older workspace flip on another, not a newer one', () => {
    const allOn = kinds(NONE, { code: true }, 50, 'env_a')
    expect(on(mergeAwayRecords(allOn, space(NONE, REPO, false, 40, 'env_b')))).toEqual(CODE_KEYS)
    const later = space(kinds(NONE, { code: true }, 10, 'env_b'), REPO, false, 60, 'env_b')
    expect(on(mergeAwayRecords(allOn, later))).toEqual(CODE_KEYS.filter((k) => k !== REPO))
  })
})

describe('the wire', () => {
  it('carries the records through the schema and reads the same switches back', () => {
    const records = space(space(kinds(NONE, { work: true }, 10), REPO, true, 20), JOB, false, 30)
    const state = AwayStateSchema.parse(JSON.parse(JSON.stringify(awayStateFrom(records))))
    expect(KEYS.filter((key) => awayOnFor(state, key))).toEqual(on(records))
    expect(anyAway(state)).toBe(true)
  })

  it('refuses a key that names no workspace, and a window\'s own name for this computer', () => {
    const state = awayStateFrom(NONE)
    for (const key of ['repo:x', 'code:local:ws_1', 'job:web:ws_1', 'code:', 'toString'])
      expect(AwayStateSchema.safeParse({ ...state, spaces: { [key]: { on: true, at: 1, by: 'x' } } }).success, key).toBe(false)
    const proto = AwayStateSchema.safeParse(JSON.parse(`{"enabled":false,"at":0,"by":"","all":${JSON.stringify(state.all)},"spaces":{"__proto__":{"on":true,"at":1,"by":"x"}}}`))
    expect(proto.success ? Object.keys(proto.data.spaces ?? {}) : []).toEqual([])
  })

  it('a state whose records were tampered to name no kind reads those keys as not away', () => {
    const state = { ...awayStateFrom(NONE), spaces: { nonsense: { on: true, at: 1, by: 'x' } } } as AwayState
    expect(awayOnFor(state, 'nonsense')).toBe(false)
    expect(anyAway(state)).toBe(false)
  })

  it('anyAway: one workspace on is a stretch, none is not', () => {
    expect(anyAway(awayStateFrom(space(NONE, 'chats', true, 10)))).toBe(true)
    expect(anyAway(awayStateFrom(space(kinds(NONE, { code: true }, 10), REPO, false, 20)))).toBe(true)
    expect(anyAway(awayStateFrom(kinds(space(NONE, 'chats', true, 10), { code: false }, 20)))).toBe(false)
    expect(anyAway({ enabled: false, code: true, work: false, at: 1, by: 'x' })).toBe(true)
  })

  it('past the cap every workspace turns off rather than any turning on', () => {
    let records = kinds(NONE, { code: true }, 10)
    for (let i = 0; i <= MAX_AWAY_SPACES; i++) records = space(records, `code:env_a:ws_${i}`, false, 20 + i)
    expect(records.spaces).toEqual({})
    expect(on(records)).toEqual([])
    expect(AwayStateSchema.safeParse(awayStateFrom(records)).success).toBe(true)
  })
})
