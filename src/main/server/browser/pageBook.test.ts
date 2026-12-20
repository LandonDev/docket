import { describe, expect, it } from 'vitest'
import { PageBook } from './pageBook'

const at = (): { now: () => number; go: (ms: number) => void } => {
  let t = 0
  return { now: () => t, go: (ms) => void (t += ms) }
}
const LIMITS = { maxPages: 3, maxPerThread: 4, maxMemoryMb: 1_536, sleepMs: 10_000, closeMs: 60_000 }

describe('the page book', () => {
  it('numbers pages once and picks the one a thread used last, never another thread\'s', () => {
    const clock = at()
    const book = new PageBook(clock.now, LIMITS)
    const a = book.add('t1', 'http://localhost:5173/', 5173)
    clock.go(1)
    const b = book.add('t1', 'http://localhost:6006/', 6006)
    const c = book.add('t2', 'http://localhost:3000/', 3000)
    expect([a.id, b.id, c.id]).toEqual(['p1', 'p2', 'p3'])
    expect(book.pick('t1')?.id).toBe('p2')
    clock.go(1)
    book.touch('p1')
    expect(book.pick('t1')?.id).toBe('p1')
    expect(book.pick('t1', 'p3')).toBeUndefined()
    book.remove('p2')
    expect(book.add('t1', 'http://localhost:5173/', 5173).id).toBe('p4')
    // a refused open leaves no trace: its number is the next page's
    book.retract('p4')
    expect(book.add('t2', 'http://localhost:3000/', 3000).id).toBe('p4')
  })

  it('puts a hidden, unused page to sleep, closes one unseen for the hour, and never touches a shown one', () => {
    const clock = at()
    const book = new PageBook(clock.now, LIMITS)
    book.add('t1', 'u', 1)
    const shown = book.add('t1', 'u', 2)
    book.setShown(shown.id, true)
    clock.go(10_000)
    expect(book.sweep()).toEqual({ sleep: ['p1'], close: [] })
    book.get('p1')!.state = 'asleep'
    expect(book.sweep()).toEqual({ sleep: [], close: [] })
    clock.go(50_000)
    expect(book.sweep()).toEqual({ sleep: [], close: ['p1'] })
  })

  it('names the page to sleep for room as one opens: the least recently used that holds a view and is not on screen', () => {
    const clock = at()
    const book = new PageBook(clock.now, LIMITS)
    for (let i = 0; i < 3; i++) {
      book.add('t1', 'u', i + 1)
      clock.go(10)
    }
    book.setShown('p1', true)
    expect(book.spare('p3', () => true)?.id).toBe('p2')
    expect(book.spare('p3', (id) => id !== 'p2')).toBeUndefined()
    expect(book.max).toEqual({ pages: 3, perThread: 4, memoryMb: 1_536 })
  })

  it('over the ceiling, sleeps the least recently used hidden pages until it holds', () => {
    const clock = at()
    const book = new PageBook(clock.now, LIMITS)
    for (let i = 0; i < 5; i++) {
      book.add('t1', 'u', i + 1).state = 'live'
      clock.go(10)
    }
    book.setShown('p1', true)
    book.touch('p2')
    expect(book.sweep()).toEqual({ sleep: ['p3', 'p4'], close: [] })
  })
})
