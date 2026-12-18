import { beforeEach, describe, expect, it } from 'vitest'
import { noteOpened, noteWrote, seen, takeSeen } from './seen'

describe('what the service saw of a link', () => {
  beforeEach(() => seen.clear())

  it('keeps each person under a gate apart: when they last opened it and last changed it', () => {
    noteOpened('l1', 'p1', 100)
    noteOpened('l1', 'p2', 200)
    noteWrote('l1', 'p1', 300)
    expect(seen.get('l1')).toEqual({ at: 200, open: 0, wrote: 300, by: { p1: { at: 100, first: 100, wrote: 300, wroteFirst: 300 }, p2: { at: 200, first: 200 } } })
  })

  it('a second open moves when they were last in it and keeps their first, for the tell of a first open', () => {
    noteOpened('l3', 'p1', 100)
    noteOpened('l3', 'p1', 500)
    noteWrote('l3', 'p1', 600)
    expect(seen.get('l3')!.by).toEqual({ p1: { at: 500, first: 100, wrote: 600, wroteFirst: 600 } })
  })

  it('a plain link holds no one by name', () => {
    noteOpened('l2', undefined, 100)
    noteWrote('l2', undefined, 150)
    expect(seen.get('l2')).toEqual({ at: 100, open: 0, wrote: 150 })
  })
  it('one who changes it again before main asks keeps their first change for the day’s order, forgotten once main has it', () => {
    noteWrote('l4', 'p1', 100)
    noteWrote('l4', 'p1', 400)
    expect(seen.get('l4')!.by!.p1).toEqual({ at: 100, wrote: 400, wroteFirst: 100 })
    // Main is given the first change with the last one, then the service starts counting again.
    expect(takeSeen().l4!.by!.p1).toEqual({ at: 100, wrote: 400, wroteFirst: 100 })
    expect(seen.get('l4')!.by!.p1).toEqual({ at: 100, wrote: 400 })
    noteWrote('l4', 'p1', 900)
    expect(seen.get('l4')!.by!.p1).toEqual({ at: 100, wrote: 900, wroteFirst: 900 })
  })
})
