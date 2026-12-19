import { describe, expect, it } from 'vitest'
import { CLEARED_SENDS_MAX, clearedAfterMove, clearNeedRecord, needCleared } from './needEnds'

describe('a Needs you cleared by hand', () => {
  it('keeps the thread own mark only for the status it has now', () => {
    expect(clearNeedRecord(undefined, 'waiting', { own: 'waiting' }, 5)).toEqual({ at: 5, own: 'waiting' })
    // He pressed on a need that has since moved on: nothing to store.
    expect(clearNeedRecord(undefined, 'running', { own: 'waiting' }, 5)).toBeUndefined()
    expect(clearNeedRecord(undefined, 'error', {}, 5)).toBeUndefined()
  })

  it('reads the own mark as cleared while the status stands, and never for another status', () => {
    const clearedNeed = { at: 5, own: 'waiting' as const }
    expect(needCleared.own({ status: 'waiting', clearedNeed })).toBe(true)
    expect(needCleared.own({ status: 'error', clearedNeed })).toBe(false)
    expect(needCleared.own({ status: 'waiting' })).toBe(false)
    expect(needCleared.own({ status: 'waiting', clearedNeed: { at: 5, sends: ['a'] } })).toBe(false)
  })

  it('clears held sends by id, so another send shows', () => {
    const first = clearNeedRecord(undefined, 'idle', { sends: ['a'] }, 1)
    expect(first).toEqual({ at: 1, sends: ['a'] })
    expect(needCleared.send(first!, 'a')).toBe(true)
    expect(needCleared.send(first!, 'b')).toBe(false)
    expect(needCleared.send(undefined, 'a')).toBe(false)
    expect(clearNeedRecord(first!, 'idle', { sends: ['a'] }, 2)).toBeUndefined()
    expect(clearNeedRecord(first!, 'idle', { sends: ['b'] }, 2)).toEqual({ at: 2, sends: ['a', 'b'] })
  })

  it('takes back with undo exactly what the press named', () => {
    const both = clearNeedRecord(undefined, 'waiting', { own: 'waiting', sends: ['a', 'b'] }, 1)!
    expect(clearNeedRecord(both, 'waiting', { own: 'waiting' }, 2, true)).toEqual({ at: 2, sends: ['a', 'b'] })
    expect(clearNeedRecord(both, 'waiting', { sends: ['a'] }, 2, true)).toEqual({ at: 2, own: 'waiting', sends: ['b'] })
    expect(clearNeedRecord(both, 'waiting', { own: 'waiting', sends: ['a', 'b'] }, 2, true)).toBeNull()
    // An undo of a mark that is not there moves nothing.
    expect(clearNeedRecord(both, 'waiting', { own: 'error', sends: ['z'] }, 2, true)).toBeUndefined()
    expect(clearNeedRecord(undefined, 'waiting', { own: 'waiting' }, 2, true)).toBeUndefined()
  })

  it('keeps the newest sends within the cap', () => {
    const ids = Array.from({ length: CLEARED_SENDS_MAX + 5 }, (_, i) => `s${i}`)
    const kept = clearNeedRecord(undefined, 'idle', { sends: ids }, 1)!
    expect(kept.sends).toHaveLength(CLEARED_SENDS_MAX)
    expect(kept.sends?.at(-1)).toBe(ids.at(-1))
    expect(kept.sends?.[0]).toBe('s5')
  })

  it('drops the own mark when the status moves and keeps the sends', () => {
    expect(clearedAfterMove({ at: 1, own: 'waiting' })).toBeNull()
    expect(clearedAfterMove({ at: 1, own: 'waiting', sends: ['a'] })).toEqual({ at: 1, sends: ['a'] })
    expect(clearedAfterMove(undefined)).toBeNull()
  })
})
