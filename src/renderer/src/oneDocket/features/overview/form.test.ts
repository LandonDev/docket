import { afterEach, expect, it, vi } from 'vitest'
import { formOf, gridOf, gridTarget, holdChange, slots } from './form'

for (const view of ['Workspaces', 'Catch-up'] as const) {
  for (const width of [420, 679, 680, 900, 1019, 1020, 1359, 1360, 1440]) {
    it(view + ' at ' + width, () => {
      const layouts = Array.from({ length: 13 }, (_, n) => formOf(n, width, 640, view))
      const small = width < 680 ? 'briefs' : 'panels'
      const medium = width < 1360 ? 'briefs' : 'lead'
      expect(layouts).toEqual([
        'empty',
        'panels',
        'panels',
        small,
        small,
        medium,
        medium,
        medium,
        medium,
        'rows',
        'rows',
        'rows',
        'rows'
      ])
      for (const n of [5, 6, 7, 8]) expect(formOf(n, width, 639, view)).toBe('briefs')
      expect([1, 2, 3, 4].map((n) => gridOf(n, width, 800, layouts[n]).cols)).toEqual(
        width < 680 ? [1, 1, 1, 1] : width < 1020 ? [1, 2, 2, 2] : width < 1360 ? [1, 2, 3, 2] : [1, 2, 3, 4]
      )
      expect(gridOf(6, width, 639, 'briefs').cols).toBe(Math.min(4, Math.floor(width / 340)))
      for (const table of ['Inspector', 'Timeline'] as const)
        for (let n = 1; n < 13; n++) expect(formOf(n, width, 800, table)).toBe('rows')
    })
  }
}
it('spans one remaining tile and never compresses a panel below 300', () => {
  expect(gridOf(3, 900, 501, 'panels')).toEqual({ cols: 2, rows: 2, rowHeight: 300, spanLast: true })
  expect(gridOf(4, 1200, 900, 'panels')).toEqual({ cols: 2, rows: 2, rowHeight: 450, spanLast: false })
  expect(gridOf(5, 1440, 800, 'lead').spanLast).toBe(false)
  expect(gridOf(7, 1100, 800, 'briefs').spanLast).toBe(false)
  expect(gridOf(5, 900, 800, 'briefs').spanLast).toBe(false)
})
it('holds places through pushes, appends newcomers and releases moved and missing threads', () => {
  const list = (...pairs: string[]) => pairs.map(([section, key]) => ({ section, key }))
  expect(slots(list('a1', 'a2', 'a3', 'b4', 'b5'), list('b3', 'b5', 'a2', 'a6', 'a1'))).toEqual(
    list('a1', 'a2', 'a6', 'b5', 'b3')
  )
  expect(slots(list('b1'), list('a2', 'b1'))).toEqual(list('a2', 'b1'))
})
afterEach(() => {
  vi.useRealTimers()
})
it('cancels a transient count, defers a press and applies a denser form on time', () => {
  vi.useFakeTimers()
  const apply = vi.fn()
  const start = (denser = false) => holdChange(denser, () => true, apply)
  const first = start()
  vi.advanceTimersByTime(1499)
  first.cancel()
  const second = start()
  vi.advanceTimersByTime(1500)
  expect(apply).not.toHaveBeenCalled()
  second.release()
  second.release()
  start(true)
  vi.advanceTimersByTime(1499)
  expect(apply).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(1)
  expect(apply).toHaveBeenCalledTimes(2)
})
it('moves by column, clamps to the spanning last cell and stops at edges', () => {
  expect(gridTarget(1, 3, 2, 'ArrowDown')).toBe(2)
  expect(gridTarget(1, 3, 2, 'ArrowRight')).toBe(1)
  expect(gridTarget(3, 4, 2, 'ArrowUp')).toBe(1)
  expect(gridTarget(3, 4, 2, 'ArrowLeft')).toBe(2)
  expect(gridTarget(1, 3, 2, 'Home')).toBe(0)
  expect(gridTarget(1, 3, 2, 'End')).toBe(2)
})
