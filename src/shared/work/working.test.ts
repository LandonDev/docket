import { describe, expect, it } from 'vitest'
import { BUSY_MS, DWELL_MS, WORKING_MAX, WorkingOnSchema, busyOn, dwell, touched, workingKey, workingOf, type WorkingEffect, type WorkingThing } from './working'

const t = (ref: string, effect: WorkingEffect): WorkingThing => ({ ref, kind: 'sheet', effect })
const run = (...touches: WorkingThing[]): readonly WorkingThing[] => touches.reduce<readonly WorkingThing[]>((list, thing) => touched(list, thing), [])
const refs = (list: readonly WorkingThing[]): string => list.map((x) => `${x.ref}:${x.effect}`).join(' ')

describe("a Work subagent's record", () => {
  it('keeps the newest changed thing first', () => {
    expect(refs(run(t('a', 'write'), t('b', 'write'), t('a', 'write')))).toBe('a:write b:write')
  })

  it(`holds at most ${WORKING_MAX} things and drops the oldest`, () => {
    const list = run(...Array.from({ length: WORKING_MAX + 3 }, (_, i) => t(`r${i}`, 'write')))
    expect(list).toHaveLength(WORKING_MAX)
    expect(list[0].ref).toBe(`r${WORKING_MAX + 2}`)
    expect(list.at(-1)?.ref).toBe('r3')
    expect(WorkingOnSchema.safeParse({ things: list }).success).toBe(true)
  })

  it('lists a read only while nothing was changed or opened, and then alone', () => {
    expect(refs(run(t('a', 'read'), t('b', 'read')))).toBe('b:read')
    expect(refs(run(t('a', 'read'), t('b', 'write')))).toBe('b:write')
    expect(refs(run(t('b', 'write'), t('a', 'read')))).toBe('b:write')
    expect(refs(run(t('b', 'open'), t('a', 'read')))).toBe('b:open')
  })

  it('says a suggestion and a held act as what they are, the newest effect of a thing standing', () => {
    expect(refs(run(t('a', 'suggest'), t('b', 'held')))).toBe('b:held a:suggest')
    expect(refs(run(t('a', 'write'), t('a', 'suggest')))).toBe('a:suggest')
  })

  it('never lets an open undo what a thing says was changed', () => {
    expect(refs(run(t('a', 'write'), t('b', 'write'), t('a', 'open')))).toBe('a:write b:write')
    expect(refs(run(t('a', 'open'), t('a', 'write')))).toBe('a:write')
  })

  it('answers the same list when a touch changes nothing', () => {
    const list = run(t('a', 'write'), t('b', 'write'))
    expect(touched(list, t('b', 'write'))).toBe(list)
    expect(touched(list, t('c', 'read'))).toBe(list)
    const read = run(t('a', 'read'))
    expect(touched(read, t('a', 'read'))).toBe(read)
    expect(touched(list, t('a', 'write'))).not.toBe(list)
  })

  it('keeps what the host carries beside a thing', () => {
    const list = touched([], { ref: 'a', effect: 'write' as const, source: { at: 'thread' } })
    expect(list[0].source).toEqual({ at: 'thread' })
  })

  it('reads back from its one string', () => {
    const things: WorkingThing[] = [{ ref: 'a', kind: 'sheet', item: 'i1', effect: 'write' }, { ref: 'b', kind: 'document', effect: 'suggest' }]
    expect(workingOf(workingKey({ things }))).toEqual(things)
    expect(workingOf(workingKey(null))).toEqual([])
    expect(workingKey(undefined)).toBe('')
  })
})

describe('at work on a thing', () => {
  it('counts an agent for ten seconds after its last touch, newest first', () => {
    const touches = [{ by: 'a', at: 1_000 }, { by: 'b', at: 4_000 }]
    expect(busyOn(touches, 5_000)).toEqual({ by: ['b', 'a'], wait: BUSY_MS - 4_000 })
    expect(busyOn(touches, 1_000 + BUSY_MS)).toEqual({ by: ['b'], wait: 3_000 })
    expect(busyOn(touches, 4_000 + BUSY_MS)).toEqual({ by: [], wait: null })
  })

  it('ends at once for an agent whose row no longer says working', () => {
    expect(busyOn([{ by: 'a', at: 1_000 }, { by: 'b', at: 1_000 }], 2_000, (by) => by === 'b').by).toEqual(['b'])
  })
})

describe("a following pane's dwell", () => {
  const things = [{ ref: 'new' }, { ref: 'old' }]

  it('shows the newest thing when nothing is shown or the shown one is gone', () => {
    expect(dwell(null, things, null, 0)).toEqual({ show: 'new', wait: null })
    expect(dwell('gone', things, 0, 1)).toEqual({ show: 'new', wait: null })
    expect(dwell('old', [], 0, 1)).toEqual({ show: null, wait: null })
  })

  it('holds the shown file for five seconds after its last write, then moves', () => {
    expect(dwell('old', things, 1_000, 3_000)).toEqual({ show: 'old', wait: DWELL_MS - 2_000 })
    expect(dwell('old', things, 1_000, 1_000 + DWELL_MS)).toEqual({ show: 'new', wait: null })
    expect(dwell('old', things, null, 0)).toEqual({ show: 'new', wait: null })
  })

  it('stays on a file that is the newest again', () => {
    expect(dwell('new', things, 1_000, 2_000)).toEqual({ show: 'new', wait: null })
  })
})
