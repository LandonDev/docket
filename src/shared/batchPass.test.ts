import { describe, expect, it } from 'vitest'
import { passOf, passThread, type PassThread } from './batchPass'

const HOUR = 3_600_000
const yesterday = 1_000 * HOUR
const tonight = yesterday + 24 * HOUR

const done = (id: string, startedAt: number, restedAt: number): PassThread => ({ id, live: false, done: true, startedAt, restedAt })
const live = (id: string, startedAt: number | null): PassThread => ({ id, live: true, done: false, startedAt, restedAt: null })
const old = (n: number): PassThread[] => Array.from({ length: n }, (_, i) => done(`old${i}`, yesterday + i * 60_000, yesterday + HOUR + i * 60_000))

describe('passOf', () => {
  // The owner's example: 52 threads done yesterday, 5 started tonight and 1 of them finished.
  const example = [...old(52), done('a', tonight, tonight + HOUR), live('b', tonight + 1), live('c', tonight + 2), live('d', tonight + 3), live('e', tonight + 4)]

  it('counts tonight\'s five, not the batch\'s 57, by the threads\' own times', () => {
    const pass = passOf(example)
    expect({ done: pass.done, total: pass.total, all: pass.all }).toEqual({ done: 1, total: 5, all: 57 })
    expect(pass.since).toBe(tonight)
    expect([...pass.ids].sort()).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('counts the same five from the batch\'s own word of when it was last all done', () => {
    const pass = passOf(example, yesterday + 3 * HOUR)
    expect({ done: pass.done, total: pass.total, all: pass.all, since: pass.since }).toEqual({ done: 1, total: 5, all: 57, since: yesterday + 3 * HOUR })
  })

  it('has no pass with nothing live: the whole count alone', () => {
    expect(passOf(old(52))).toMatchObject({ since: null, done: 0, total: 0, all: 52 })
    expect(passOf([])).toMatchObject({ since: null, done: 0, total: 0, all: 0 })
  })

  it('ends a pass when the last thread rests and begins the next at the next live thread', () => {
    const first = [done('a', yesterday, yesterday + HOUR), live('b', yesterday + 1)]
    expect(passOf(first)).toMatchObject({ done: 1, total: 2 })
    const rest = [done('a', yesterday, yesterday + HOUR), done('b', yesterday + 1, yesterday + 2 * HOUR)]
    expect(passOf(rest).total).toBe(0)
    const next = [...rest, live('c', tonight)]
    expect(passOf(next)).toMatchObject({ done: 0, total: 1, all: 3 })
    expect(passOf(next, yesterday + 2 * HOUR)).toMatchObject({ done: 0, total: 1, all: 3 })
  })

  it('keeps a thread sent back for fixes in the same pass as one thread, no longer done', () => {
    const before = [done('a', tonight, tonight + HOUR), live('b', tonight + 1)]
    expect(passOf(before)).toMatchObject({ done: 1, total: 2 })
    const sentBack = [live('a', tonight), live('b', tonight + 1)]
    expect(passOf(sentBack)).toMatchObject({ done: 0, total: 2 })
  })

  it('does not bring an earlier pass back when one of its threads is woken, by the batch\'s word', () => {
    const woken = [...old(51), live('old-woken', yesterday), live('new', tonight)]
    expect(passOf(woken, yesterday + 3 * HOUR)).toMatchObject({ done: 0, total: 2, all: 53 })
    // With no word from the batch the woken thread's start is all there is to go by: the earlier pass counts again.
    expect(passOf(woken).total).toBe(53)
  })

  it('counts a thread that failed or was stopped in the pass, never as done, and drops one from an earlier pass', () => {
    const failed: PassThread = { id: 'f', live: false, done: false, startedAt: tonight, restedAt: tonight + HOUR }
    const failedBefore: PassThread = { id: 'g', live: false, done: false, startedAt: yesterday, restedAt: yesterday + HOUR }
    expect(passOf([failed, failedBefore, live('b', tonight + 1)])).toMatchObject({ done: 0, total: 2, all: 3 })
  })

  it('counts a sub-master as one thread, live while its own batch is', () => {
    // The reader says whether a sub-master is live (its batch at work); its own threads are its own pass.
    expect(passOf([{ id: 'sub', live: true, done: false, startedAt: tonight, restedAt: tonight + HOUR }, done('a', tonight + 1, tonight + 2 * HOUR)])).toMatchObject({ done: 1, total: 2 })
    expect(passOf([done('sub', tonight, tonight + HOUR), done('a', tonight + 1, tonight + 2 * HOUR)]).total).toBe(0)
  })

  it('counts a thread the reader holds no row of (another host\'s, not yet read) as live, pulling nothing back', () => {
    const pass = passOf([...old(3), live('far', null)])
    expect(pass).toMatchObject({ since: null, done: 0, total: 1, all: 4 })
    expect(passOf([...old(3), live('far', null), live('here', tonight), done('a', tonight + 1, tonight + HOUR)])).toMatchObject({ done: 1, total: 3 })
  })
})

describe('passThread', () => {
  const meta = (status: string) => ({ id: 't', status, createdAt: 5, updatedAt: 9 })

  it('reads live from the status as the batch does, and done only from a thread at rest with its result', () => {
    expect(passThread(meta('running'))).toEqual({ id: 't', live: true, done: false, startedAt: 5, restedAt: 9 })
    expect(passThread(meta('queued')).live).toBe(true)
    expect(passThread(meta('paused')).live).toBe(true)
    expect(passThread(meta('done'))).toMatchObject({ live: false, done: true })
    expect(passThread(meta('idle'))).toMatchObject({ live: false, done: true })
    expect(passThread(meta('error'))).toMatchObject({ live: false, done: false })
    expect(passThread(meta('stopped'))).toMatchObject({ live: false, done: false })
  })

  it('takes the caller\'s word that a thread at rest is still at work (a landing, a subagent)', () => {
    expect(passThread(meta('idle'), true)).toMatchObject({ live: true, done: false })
  })
})
