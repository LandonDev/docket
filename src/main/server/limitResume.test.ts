import { beforeEach, describe, expect, it } from 'vitest'
import type { Failure } from '@shared/events'
import { CUT_BACKOFF_MS, RESUME_BACKOFF_MS, RESUME_CAP, RESUME_NIGHT_MS, RESUME_STALE_MS } from '@shared/limitResume'
import type { LimitStopRow } from './db'
import { LimitResumer, type ResumerHost } from './limitResume'

/** The two tables, in memory. */
function fakeStore() {
  const stops = new Map<string, LimitStopRow>()
  let resumes: { rootId: string; at: number; sessionId: string | null }[] = []
  const heard = new Map<string, number>()
  return {
    stops,
    putLimitStop: (row: LimitStopRow) => void stops.set(row.sessionId, row),
    listLimitStops: () => [...stops.values()],
    dropLimitStop: (id: string) => void stops.delete(id),
    addLimitResume: (rootId: string, at: number, _keep?: number, ids: readonly string[] = []) => {
      for (const sessionId of ids.length ? ids : [null]) resumes.push({ rootId, at, sessionId })
    },
    countLimitResumes: (rootId: string, since: number, sessionId?: string) => {
      const mine = resumes.filter((r) => r.rootId === rootId && r.at >= since && (sessionId === undefined || r.sessionId === null || r.sessionId === sessionId))
      return sessionId === undefined ? new Set(mine.map((r) => r.at)).size : mine.length
    },
    putLimitHeard: (ids: readonly string[], at: number) => {
      for (const id of ids) heard.set(id, at)
    },
    limitHeardAt: (id: string) => heard.get(id) ?? 0
  }
}

type Thread = { failed: boolean; atRest: boolean; archived: boolean; paused: boolean; room: boolean | null; fallback: boolean; liftsAt: number | null; resetsAt?: number | null; root: string }

const limit: Failure = { kind: 'rate_limited', account: 'a@x.com', summary: 'a@x.com hit its cap for Fable', cause: 'c.', limit: { window: { model: 'Fable' }, resetsAt: null } }
const cut: Failure = { kind: 'network', account: 'a@x.com', summary: 'Could not reach Anthropic', cause: 'c.' }

let now: number
let store: ReturnType<typeof fakeStore>
let threads: Map<string, Thread>
let enabled: boolean
let resumed: { rootId: string; ids: string[]; reason: string; made: number; fallback: string[]; reasons: Record<string, string> }[]
let gaveUp: { id: string; why: string; made: number }[]
let reported: string[]
let released: string[]
/** Threads a resume passes by without a nudge (its claim ended while it ran). */
const passedBy = new Set<string>()
/** Runs inside a resume, while its harness would boot. */
let during: (() => void | Promise<void>) | null
/** The last resume's word on whether a thread's stop is still the one it was claimed for. */
let claim: ((id: string) => boolean) | null
let marks: Map<string, unknown>
let failNext: boolean
let resumer: LimitResumer

const thread = (id: string, patch: Partial<Thread> = {}): void => void threads.set(id, { failed: true, atRest: true, archived: false, paused: false, room: false, fallback: false, liftsAt: null, root: id, ...patch })

function host(): ResumerHost {
  return {
    enabled: () => enabled,
    rootOf: (id) => threads.get(id)?.root ?? id,
    // A root's tree is every thread under it; another thread's is itself.
    treeOf: (id) => [id, ...[...threads.entries()].filter(([k, t]) => k !== id && t.root === id).map(([k]) => k)],
    lineOf: (id) => {
      const root = threads.get(id)?.root ?? id
      return root === id ? [id] : [id, root]
    },
    summaryOf: () => 'Could not reach Anthropic',
    view: (id) => threads.get(id) ?? null,
    mark: (id, resume) => {
      const moved = JSON.stringify(marks.get(id) ?? null) !== JSON.stringify(resume)
      marks.set(id, resume)
      return moved
    },
    resume: async (rootId, ids, reason, made, fallback, still) => {
      claim = still
      await during?.()
      if (failNext) {
        failNext = false
        throw new Error('the harness did not boot')
      }
      const nudged = ids.filter((id) => !passedBy.has(id))
      resumed.push({ rootId, ids: nudged, reason: reason(ids[0]), made: made(ids[0]), fallback, reasons: Object.fromEntries(ids.map((id) => [id, reason(id)])) })
      // The continue clears the failure of the threads it was for, as `errors-cleared` does.
      for (const id of nudged) threads.get(id)!.failed = false
      return nudged
    },
    gaveUp: (id, why, made) => void gaveUp.push({ id, why, made }),
    report: (id) => void reported.push(id),
    released: (id) => void released.push(id)
  }
}

beforeEach(() => {
  now = 10_000_000
  store = fakeStore()
  threads = new Map()
  enabled = true
  resumed = []
  gaveUp = []
  reported = []
  released = []
  during = null
  passedBy.clear()
  marks = new Map()
  failNext = false
  resumer = new LimitResumer(store, host(), { now: () => now, gapMs: 0, log: () => {} })
})

/** A thread fails again after a resume: the failure shows once more and a new stop is made. */
function failAgain(id: string, failure: Failure): void {
  threads.get(id)!.failed = true
  resumer.stopped(id, failure)
}

describe('a usage limit', () => {
  it('hits three threads, the window resets, and all three go on with no input', async () => {
    for (const id of ['a', 'b', 'c']) {
      thread(id)
      expect(resumer.stopped(id, limit)).toMatchObject({ made: 0, state: 'owed' })
    }
    await resumer.tick()
    expect(resumed).toEqual([])
    for (const t of threads.values()) t.room = true
    await resumer.tick()
    expect(resumed.map((r) => r.rootId).sort()).toEqual(['a', 'b', 'c'])
    expect(resumed[0].reason).toContain('a usage limit that has room again')
    expect(resumer.list()).toEqual([])
    expect(store.stops.size).toBe(0)
  })

  it('room on another account resumes it the same way', async () => {
    thread('a', { room: true })
    resumer.stopped('a', limit)
    await resumer.tick()
    expect(resumed).toHaveLength(1)
  })

  it(`the ${RESUME_CAP + 1}th resume of a night is refused, and the thread says why once`, async () => {
    thread('a', { room: true })
    resumer.stopped('a', limit)
    for (let n = 1; n <= RESUME_CAP; n++) {
      now += RESUME_BACKOFF_MS[RESUME_BACKOFF_MS.length - 1]
      await resumer.tick()
      expect(resumed).toHaveLength(n)
      expect(resumed[n - 1].made).toBe(n)
      failAgain('a', limit)
    }
    // The fourth stop is told at the failure itself: the stamp says spent, and no report doubles the settle's own.
    expect(resumer.owes('a')).toBe(false)
    await new Promise((r) => setTimeout(r, 5))
    // No report of the resumer's own: the settle's goes out, since nothing was held back.
    expect(gaveUp).toEqual([{ id: 'a', why: 'cap', made: RESUME_CAP }])
    expect(reported).toEqual([])
    now += RESUME_BACKOFF_MS[2]
    await resumer.tick()
    await resumer.tick()
    expect(resumed).toHaveLength(RESUME_CAP)
    expect(gaveUp).toHaveLength(1)
    expect(resumer.list()).toHaveLength(1)
  })

  it('a stamp that was owed turns to spent with a report when the cap runs out under it', async () => {
    thread('a', { room: false })
    thread('b', { root: 'a', room: false })
    resumer.stopped('a', limit)
    resumer.stopped('b', limit)
    for (let n = 0; n < RESUME_CAP; n++) expect(resumer.take('a')).toBe(true)
    await resumer.tick()
    expect(gaveUp.map((g) => [g.id, g.why])).toEqual([['a', 'cap'], ['b', 'cap']])
    expect(reported).toEqual(['a', 'b'])
    expect(marks.get('a')).toMatchObject({ made: RESUME_CAP, state: 'spent' })
    // What was parked stays parked for his own message: nothing wakes a thread whose night is spent.
    expect(released).toEqual([])
    expect(resumer.holds('a')).toBe(true)
  })

  it('the count is by root tree, lasts a night, and starts over when he speaks', async () => {
    thread('root', { room: true })
    thread('kid', { root: 'root', room: true })
    for (let n = 0; n < RESUME_CAP; n++) expect(resumer.take('root')).toBe(true)
    expect(resumer.take('root')).toBe(false)
    expect(resumer.stopped('kid', limit)).toMatchObject({ made: RESUME_CAP, state: 'spent', why: 'cap' })
    resumer.heard('root')
    expect(marks.get('kid')).toMatchObject({ made: 0, state: 'owed' })
    expect(resumer.owes('kid')).toBe(true)
    now += 1
    for (let n = 0; n < RESUME_CAP; n++) resumer.take('root')
    expect(resumer.take('root')).toBe(false)
    now += RESUME_NIGHT_MS + 1
    expect(resumer.take('root')).toBe(true)
  })

  it('his word to one thread starts the count over for it and what is under it, never for a sibling (R1-S5)', async () => {
    thread('root', { room: true })
    thread('kid', { root: 'root', room: true })
    thread('sib', { root: 'root', room: true })
    for (let n = 0; n < RESUME_CAP; n++) expect(resumer.take('root')).toBe(true)
    expect(resumer.stopped('kid', limit)).toMatchObject({ made: RESUME_CAP, state: 'spent', why: 'cap' })
    // He presses Continue on a sibling, or writes to it: the spent child stays spent, tonight and after a restart.
    now += 1
    resumer.heard('sib')
    expect(resumer.owes('kid')).toBe(false)
    expect(resumer.made('kid')).toBe(RESUME_CAP)
    expect(resumer.made('sib')).toBe(0)
    const again = new LimitResumer(store, host(), { now: () => now, gapMs: 0, log: () => {} })
    expect(again.owes('kid')).toBe(false)
    await again.tick()
    expect(resumed).toEqual([])
    // He writes to the parent above it: its night starts over.
    resumer.heard('root')
    expect(resumer.owes('kid')).toBe(true)
  })

  it('a subagent started after his word to its parent shares the count that word started (R2-O4)', async () => {
    thread('root', { room: true })
    for (let n = 0; n < RESUME_CAP; n++) expect(resumer.take('root')).toBe(true)
    now += 1
    resumer.heard('root')
    now += 1
    // Started after his word: no row of its own.
    thread('late', { root: 'root', room: false })
    expect(resumer.made('late')).toBe(0)
    expect(resumer.stopped('late', limit)).toMatchObject({ made: 0, state: 'owed' })
  })

  it('a try is charged to the thread it tried, never to a sibling (R2-S6)', async () => {
    thread('r', { room: false })
    thread('a', { root: 'r', room: true })
    thread('b', { root: 'r', room: true })
    resumer.stopped('a', cut)
    for (let n = 0; n < RESUME_CAP; n++) expect(resumer.take('r', ['a'])).toBe(true)
    expect(resumer.made('a')).toBe(RESUME_CAP)
    // b's first stop of the night has its own three.
    expect(resumer.made('b')).toBe(0)
    expect(resumer.stopped('b', limit)).toMatchObject({ made: 0, state: 'owed' })
    await resumer.tick()
    expect(resumed.find((r) => r.ids.includes('b'))?.made).toBe(1)
    // A try from before tries were per thread (no thread named) still counts for every thread of its root.
    resumer.take('r')
    expect(resumer.made('b')).toBe(2)
  })

  it('his Resume of a paused tree tells nothing twice: a stop given up before stays so, and one owed nothing reports no more (R2-O7)', async () => {
    thread('spent', { room: true })
    for (let n = 0; n < RESUME_CAP; n++) resumer.take('spent')
    resumer.stopped('spent', limit)
    await new Promise((r) => setTimeout(r, 5))
    await resumer.tick()
    expect(gaveUp.map((g) => g.id)).toEqual(['spent'])
    enabled = false
    thread('off', { room: false })
    resumer.stopped('off', limit)
    const before = { gaveUp: gaveUp.length, reported: reported.length }
    resumer.halted(['spent', 'off'], { pause: true })
    resumer.unpaused(['spent', 'off'])
    await resumer.tick()
    expect(gaveUp).toHaveLength(before.gaveUp)
    expect(reported).toHaveLength(before.reported)
    expect(marks.get('spent')).toMatchObject({ made: RESUME_CAP, state: 'spent' })
    expect(resumer.rowOf('spent')?.told).toBe(true)
  })

  it('stops of one tree resume as one', async () => {
    thread('root', { room: true })
    thread('kid', { root: 'root', room: true })
    resumer.stopped('root', limit)
    resumer.stopped('kid', limit)
    await resumer.tick()
    expect(resumed).toEqual([expect.objectContaining({ rootId: 'root', ids: ['root', 'kid'], made: 1 })])
  })

  it('only the stops whose time has come are continued: a sibling still on its clock is left', async () => {
    thread('root', { room: true })
    thread('kid', { root: 'root', room: null })
    resumer.stopped('root', limit)
    resumer.stopped('kid', cut)
    await resumer.tick()
    expect(resumed).toEqual([expect.objectContaining({ rootId: 'root', ids: ['root'] })])
    expect(threads.get('kid')!.failed).toBe(true)
    expect(resumer.list().map((s) => s.sessionId)).toEqual(['kid'])
  })

  it('a Fable thread with no room goes on as Opus 5.5, with the resume switch off too', async () => {
    enabled = false
    thread('a', { room: false, fallback: true })
    expect(resumer.stopped('a', limit)).toMatchObject({ made: 0, state: 'owed' })
    expect(resumer.owes('a')).toBe(true)
    await resumer.tick()
    expect(resumed).toEqual([expect.objectContaining({ rootId: 'a', ids: ['a'], fallback: ['a'] })])
    expect(resumed[0].reason).toContain('moved this thread to Opus 5.5')
  })
})

describe('one resume of a tree at a time', () => {
  it('a Stop between the look and the resume wins', async () => {
    for (const id of ['a', 'b', 'c', 'd']) {
      thread(id, { room: true })
      resumer.stopped(id, limit)
    }
    // The fourth tree waits behind the first three: he stops it while they boot.
    during = () => resumer.halted(['d'])
    await resumer.tick()
    expect(resumed.map((r) => r.rootId).sort()).toEqual(['a', 'b', 'c'])
    expect(resumer.made('d')).toBe(0)
  })

  it('a resume is claimed for the very stop it found: a Stop, or a newer failure, ends the claim', async () => {
    thread('a', { room: true })
    thread('b', { room: true })
    resumer.stopped('a', limit)
    resumer.stopped('b', limit)
    const seen: boolean[] = []
    during = () => {
      if (!claim) return
      seen.push(claim('a'), claim('b'))
      resumer.halted(['a'])
      resumer.stopped('b', limit)
      seen.push(claim('a'), claim('b'))
    }
    await resumer.tick()
    expect(seen.slice(0, 2).filter(Boolean).length).toBeGreaterThanOrEqual(1)
    expect(seen.slice(-2)).toEqual([false, false])
  })

  it('a thread the resume passed by keeps its stop: the switch turned back on finds it', async () => {
    thread('a', { room: true })
    resumer.stopped('a', limit)
    passedBy.add('a')
    await resumer.tick()
    expect(resumer.list().map((s) => s.sessionId)).toEqual(['a'])
    passedBy.clear()
    now += RESUME_BACKOFF_MS[1]
    await resumer.tick()
    expect(resumed.at(-1)).toMatchObject({ rootId: 'a', ids: ['a'], made: 2 })
    expect(resumer.list()).toEqual([])
  })

  it('held at boot, it looks at nothing until the server starts it', async () => {
    thread('a', { room: true })
    resumer.stopped('a', limit)
    resumer.hold()
    resumer.kick(0)
    await resumer.tick()
    await new Promise((r) => setTimeout(r, 20))
    expect(resumed).toEqual([])
    resumer.start(60_000)
    await resumer.tick()
    expect(resumed).toHaveLength(1)
    resumer.close()
  })

  it('a second look while the tree resumes starts no second resume and counts once', async () => {
    thread('a', { room: true })
    resumer.stopped('a', limit)
    let second: Promise<void> | null = null
    during = () => {
      second = resumer.tick()
    }
    await resumer.tick()
    await second
    expect(resumed).toHaveLength(1)
    expect(resumer.made('a')).toBe(1)
  })

  it('what is parked for a thread stays parked while its resume is owed or out, and once its tree has spent the night', async () => {
    thread('spent', { room: false })
    resumer.stopped('spent', limit)
    for (let n = 0; n < RESUME_CAP; n++) resumer.take('spent')
    // Not told yet: nothing slips in before it is.
    expect(resumer.owes('spent')).toBe(false)
    expect(resumer.holds('spent')).toBe(true)
    thread('a', { room: false })
    resumer.stopped('a', limit)
    expect(resumer.holds('a')).toBe(true)
    threads.get('a')!.room = true
    let held: boolean | null = null
    during = () => {
      held = resumer.holds('a')
    }
    await resumer.tick()
    expect(held).toBe(true)
    expect(resumer.holds('a')).toBe(false)
    expect(resumer.holds('nobody')).toBe(false)
  })
})

describe('a turn the provider cut', () => {
  it('resumes on its clock, under the same cap', async () => {
    thread('a', { room: null })
    expect(resumer.stopped('a', cut)).toMatchObject({ made: 0, state: 'owed' })
    await resumer.tick()
    expect(resumed).toEqual([])
    now += CUT_BACKOFF_MS[0]
    await resumer.tick()
    expect(resumed).toHaveLength(1)
    expect(resumed[0].reason).toContain('the provider cutting the turn (Could not reach Anthropic)')
    failAgain('a', cut)
    now += CUT_BACKOFF_MS[1] - 1
    await resumer.tick()
    expect(resumed).toHaveLength(1)
    now += 1
    await resumer.tick()
    expect(resumed).toHaveLength(2)
  })

  it('a resume that could not start is tried again later, and still counts', async () => {
    thread('a', { room: null })
    resumer.stopped('a', cut)
    now += CUT_BACKOFF_MS[0]
    failNext = true
    await resumer.tick()
    expect(resumed).toEqual([])
    expect(resumer.made('a')).toBe(1)
    now += CUT_BACKOFF_MS[1]
    await resumer.tick()
    expect(resumed).toHaveLength(1)
    expect(resumed[0].made).toBe(2)
  })
})

describe('what the host never resumes', () => {
  it('a failure asking again would not change, and a limit it cannot watch', () => {
    thread('a')
    expect(resumer.stopped('a', { kind: 'oauth_expired', account: null, summary: 's', cause: 'c.' })).toBeNull()
    expect(resumer.stopped('a', limit, { limitKnown: false })).toBeNull()
    expect(resumer.list()).toEqual([])
  })

  it('an unresumable failure ends an older stop', () => {
    thread('a')
    resumer.stopped('a', limit)
    resumer.stopped('a', { kind: 'context_overflow', account: null, summary: 's', cause: 'c.' })
    expect(resumer.list()).toEqual([])
  })

  it('a thread he stopped, one that moved on, an archived one', async () => {
    for (const id of ['stopped', 'moved', 'archived']) {
      thread(id, { room: true })
      resumer.stopped(id, limit)
    }
    resumer.halted(['stopped'])
    threads.get('moved')!.failed = false
    threads.get('archived')!.archived = true
    await resumer.tick()
    expect(resumed).toEqual([])
    // The stopped one stays on the books as his: never resumed, its parked reports held for his message.
    expect(resumer.list()).toEqual([expect.objectContaining({ sessionId: 'stopped', halted: true })])
    expect(resumer.owes('stopped')).toBe(false)
    expect(resumer.holds('stopped')).toBe(true)
    expect(marks.get('stopped')).toBeNull()
    // Hearing from him on the tree does not hand it back to the host.
    resumer.heard('stopped')
    expect(resumer.owes('stopped')).toBe(false)
    // Once it moves, the row goes.
    threads.get('stopped')!.failed = false
    await resumer.tick()
    expect(resumer.list()).toEqual([])
    expect(released).toContain('stopped')
  })

  it('a paused thread, and one still mid-turn, wait', async () => {
    thread('paused', { room: true, paused: true })
    thread('busy', { room: true, atRest: false })
    resumer.stopped('paused', limit)
    resumer.stopped('busy', limit)
    await resumer.tick()
    expect(resumed).toEqual([])
    expect(resumer.list()).toHaveLength(2)
  })

  it('anything, with the switch off; turned on, the stop is still there', async () => {
    enabled = false
    thread('a', { room: true })
    expect(resumer.stopped('a', limit)).toBeNull()
    expect(resumer.owes('a')).toBe(false)
    expect(resumer.holds('a')).toBe(false)
    await resumer.tick()
    expect(resumed).toEqual([])
    expect(resumer.made('a')).toBe(0)
    enabled = true
    await resumer.tick()
    expect(resumed).toHaveLength(1)
  })

  it('the switch turned off lets go of what a waiting stop held back; turned on, the stop is stamped again', () => {
    thread('a', { room: false })
    marks.set('a', resumer.stopped('a', limit))
    enabled = false
    resumer.switched()
    expect(marks.get('a')).toBeNull()
    expect(reported).toEqual(['a'])
    expect(released).toEqual(['a'])
    // A second write with the switch already off says nothing twice.
    resumer.switched()
    expect(reported).toEqual(['a'])
    enabled = true
    resumer.switched()
    expect(marks.get('a')).toMatchObject({ made: 0, state: 'owed' })
    resumer.close()
  })

  it('a stop a day old: it waits for him and says so', async () => {
    thread('a', { room: false })
    resumer.stopped('a', limit)
    now += RESUME_STALE_MS + 1
    threads.get('a')!.room = true
    await resumer.tick()
    expect(resumed).toEqual([])
    expect(gaveUp).toEqual([{ id: 'a', why: 'stale', made: 0 }])
    expect(reported).toEqual(['a'])
  })
})

describe('across a restart', () => {
  it('a stopped thread is still owed its resume, and the night keeps its count', async () => {
    thread('a')
    resumer.stopped('a', limit)
    resumer.take('a')
    resumer.close()
    const next = new LimitResumer(store, host(), { now: () => now, gapMs: 0, log: () => {} })
    expect(next.list()).toHaveLength(1)
    expect(next.made('a')).toBe(1)
    threads.get('a')!.room = true
    now += RESUME_BACKOFF_MS[1]
    await next.tick()
    expect(resumed).toEqual([expect.objectContaining({ rootId: 'a', made: 2 })])
  })
})

describe('a weekly stop waits to its reset (GPT-6.3 Astra audit, G5)', () => {
  const DAY = 24 * 60 * 60_000
  it('three days on, the reset its row shows is still owed, stamped with when the host gives it up, and resumed once room is read', async () => {
    const stoppedAt = now
    const resetsAt = stoppedAt + 3 * DAY + 8 * 3_600_000
    thread('week')
    // At the failure itself no reset is on the row yet: a day.
    expect(resumer.stopped('week', limit)).toEqual({ made: 0, state: 'owed', until: stoppedAt + RESUME_STALE_MS })
    threads.get('week')!.resetsAt = resetsAt
    expect(resumer.owed('week')).toEqual({ made: 0, state: 'owed', until: resetsAt + RESUME_NIGHT_MS })
    now = stoppedAt + 2 * DAY
    await resumer.tick()
    expect(gaveUp).toEqual([])
    expect(resumer.owes('week')).toBe(true)
    // The reset passes and a read vouches for room: the thread goes on by itself.
    now = resetsAt + 5 * 60_000
    threads.get('week')!.room = true
    await resumer.tick()
    expect(resumed.map((r) => r.rootId)).toEqual(['week'])
    expect(gaveUp).toEqual([])
  })

  it('a night past the reset with no room it is given up; with no reset on its row, a day after the stop as ever', async () => {
    const stoppedAt = now
    const resetsAt = stoppedAt + 3 * DAY
    thread('week', { resetsAt })
    thread('blank')
    resumer.stopped('week', limit)
    resumer.stopped('blank', limit)
    now = stoppedAt + RESUME_STALE_MS + 1
    await resumer.tick()
    expect(gaveUp).toEqual([{ id: 'blank', why: 'stale', made: 0 }])
    now = resetsAt + RESUME_NIGHT_MS + 1
    await resumer.tick()
    expect(gaveUp.map((g) => g.id)).toEqual(['blank', 'week'])
  })
})
