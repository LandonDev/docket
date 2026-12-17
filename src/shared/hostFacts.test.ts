import { describe, expect, it } from 'vitest'
import type { SyncStatus } from './syncStatus'
import { factsMoved, HostFactsSchema, SLOW_FACTS_MS, inHisOrder, mergeFacts, threadsWords, type HostFacts, type LoadFact } from './hostFacts'

const load = (over: Partial<LoadFact> = {}): LoadFact => ({ at: 1, cores: 8, cpu: 2, memUsed: 8e9, memTotal: 16e9, tight: [], ...over })

describe('factsMoved', () => {
  it('sends every part the first time', () => {
    const now: HostFacts = { load: load(), docket: { at: 1, version: '1.0.1', sha: 'abc' } }
    expect(factsMoved({}, now)).toEqual(now)
  })

  it('sends nothing when only the stamps moved', () => {
    const sent: HostFacts = { threads: { at: 1, running: 3, waiting: 0, cap: 8, free: 4 }, load: load() }
    const now: HostFacts = { threads: { at: 9, running: 3, waiting: 0, cap: 8, free: 4 }, load: load({ at: 9 }) }
    expect(factsMoved(sent, now)).toBeNull()
  })

  it('holds a load until it moves past the step', () => {
    expect(factsMoved({ load: load() }, { load: load({ at: 2, cpu: 2.5, memUsed: 8.5e9 }) })).toBeNull()
    expect(factsMoved({ load: load() }, { load: load({ at: 2, cpu: 3 }) })).toEqual({ load: load({ at: 2, cpu: 3 }) })
    expect(factsMoved({ load: load() }, { load: load({ at: 2, memUsed: 9e9 }) })).not.toBeNull()
    expect(factsMoved({ load: load() }, { load: load({ at: 2, tight: ['memory'] }) })).not.toBeNull()
  })

  it('holds a sync record or a checkout whose own stamps alone moved, until they are ten minutes past the sent', () => {
    const rec: SyncStatus = { kind: 'memory', host: 'mac', state: 'in-step', at: 1_000, tried: 1_000, pending: null, detail: null }
    const sync = (over: Partial<SyncStatus>) => ({ at: 1, records: [{ ...rec, ...over }] })
    // A no-op round: synced again, nothing else changed.
    expect(factsMoved({ sync: sync({}) }, { sync: sync({ at: 300_000, tried: 300_000 }) })).toBeNull()
    expect(factsMoved({ sync: sync({}) }, { sync: sync({ at: 1_000 + SLOW_FACTS_MS, tried: 1_000 + SLOW_FACTS_MS }) })).not.toBeNull()
    expect(factsMoved({ sync: sync({}) }, { sync: sync({ at: 300_000, state: 'behind', pending: 2 }) })).not.toBeNull()
    const row = { project: 'p1', name: 'x', branch: 'main', ahead: 0, behind: 0, uncommitted: 0, fetchedAt: 1_000 }
    expect(factsMoved({ checkouts: { at: 1, rows: [row] } }, { checkouts: { at: 2, rows: [{ ...row, fetchedAt: 300_000 }] } })).toBeNull()
    expect(factsMoved({ checkouts: { at: 1, rows: [row] } }, { checkouts: { at: 2, rows: [{ ...row, behind: 1, fetchedAt: 900_000 }] } })).not.toBeNull()
  })

  it('sends only the part that moved', () => {
    const sent: HostFacts = { threads: { at: 1, running: 3, waiting: 0, cap: 8, free: 4 }, load: load() }
    const now: HostFacts = { threads: { at: 2, running: 4, waiting: 0, cap: 8, free: 3 }, load: load({ at: 2 }) }
    expect(factsMoved(sent, now)).toEqual({ threads: now.threads })
  })
})

describe('mergeFacts', () => {
  it('keeps the newer stamp of each part', () => {
    const old: HostFacts = { load: load({ at: 5 }), here: { at: 1, here: true } }
    const next: HostFacts = { load: load({ at: 3, cpu: 7 }), here: { at: 2, here: false } }
    expect(mergeFacts(old, next)).toEqual({ load: load({ at: 5 }), here: { at: 2, here: false } })
  })

  it('takes the same stamp with another body, and keeps the old object when nothing differs', () => {
    const old = { threads: { at: 2, running: 1, waiting: 0, cap: 8, free: 2 } }
    expect(mergeFacts(old, { threads: { ...old.threads, free: 4 } }).threads?.free).toBe(4)
    expect(mergeFacts(old, { threads: { ...old.threads } }).threads).toBe(old.threads)
  })
})

describe('HostFactsSchema', () => {
  it('keeps Work on the wire and leaves an older computer’s answer unknown', () => {
    const has = { at: 1, display: true, computer: false }
    const old = HostFactsSchema.parse({ has })
    expect(old.has).toEqual(has)
    expect(old.has?.work).toBeUndefined()
    const ready = HostFactsSchema.parse({ has: { ...has, at: 2, work: true } })
    const off = HostFactsSchema.parse({ has: { ...has, at: 3, work: false } })
    expect(ready.has?.work).toBe(true)
    expect(factsMoved(old, off)).toEqual(off)
    expect(mergeFacts(ready, off).has?.work).toBe(false)
  })

  it('keeps a part a later lane adds', () => {
    const parsed = HostFactsSchema.parse({ kind: { at: 1, kind: 'own' }, here: { at: 1, here: true } })
    expect(parsed).toEqual({ kind: { at: 1, kind: 'own' }, here: { at: 1, here: true } })
  })

  it('drops a part that does not read, alone, and keeps the rest', () => {
    const parsed = HostFactsSchema.parse({ kind: { kind: 'own' }, threads: { at: 1, running: 'three' }, here: { at: 1, here: true } })
    expect(parsed).toEqual({ here: { at: 1, here: true } })
  })
})

describe('the checkouts part (L4)', () => {
  it('reads its rows and drops one that does not read, alone', () => {
    const good = { project: 'p1', name: 'a', branch: null, ahead: null, behind: null, uncommitted: 2, fetchedAt: null }
    const parsed = HostFactsSchema.parse({ checkouts: { at: 1, rows: [good, { project: 'p2', behind: 'three' }] } })
    expect(parsed).toEqual({ checkouts: { at: 1, rows: [good] } })
  })
})

describe('threadsWords', () => {
  it('says running of the cap, and waiting only when some wait', () => {
    expect(threadsWords({ running: 3, waiting: 2, cap: 8 })).toBe('3 of 8 threads running, 2 waiting')
    expect(threadsWords({ running: 3, waiting: 0, cap: 8 })).toBe('3 of 8 threads running')
    expect(threadsWords({ running: 0, waiting: 0, cap: 8 })).toBe('No threads running')
    expect(threadsWords({ running: 0, waiting: 1, cap: 8 })).toBe('0 of 8 threads running, 1 waiting')
  })
})

describe('inHisOrder', () => {
  it('puts his placed computers first, the rest after as they came', () => {
    expect(inHisOrder(['a', 'b', 'c', 'd'], (x) => x, ['c', 'a'])).toEqual(['c', 'a', 'b', 'd'])
    expect(inHisOrder(['a', 'b'], (x) => x, [])).toEqual(['a', 'b'])
  })
})
