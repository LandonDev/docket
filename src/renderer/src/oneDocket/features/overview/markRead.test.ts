import { afterEach, expect, it, vi } from 'vitest'
import * as marks from '../../../lib/sessionSeen'
import { sessionStore } from '../../../lib/tcserver/store'
import { markAllRead, unreadToMark } from './markRead'

type Row = Parameters<typeof unreadToMark>[0][number]
function row(id: string, updatedAt: number, extra: Partial<Row> = {}): Row {
  return {
    row: { ref: { host: 'box', sessionId: id }, environmentId: 'env', updatedAt } as Row['row'],
    unread: true,
    host: { state: 'online' },
    ...extra
  }
}
/** What this window holds of each thread: its update, on the row's computer unless named. */
function held(metas: Record<string, { updatedAt: number; environmentId?: string }>) {
  vi.spyOn(sessionStore, 'metaOf').mockImplementation(id => metas[id] && ({ environmentId: 'env', ...metas[id], id }) as never)
  vi.spyOn(sessionStore, 'get').mockReturnValue(undefined)
  vi.spyOn(sessionStore, 'hostIdOf').mockReturnValue('box')
}
afterEach(() => vi.restoreAllMocks())

it('takes each unread thread the list shows, stamped with the newest update', () => {
  held({ a: { updatedAt: 10 }, b: { updatedAt: 30 } })
  expect(unreadToMark([row('a', 10), row('b', 30)])).toEqual({ ids: ['a', 'b'], at: 30 })
})
it('leaves a thread that changed since it was listed', () => {
  held({ a: { updatedAt: 10 }, b: { updatedAt: 31 } })
  expect(unreadToMark([row('a', 10), row('b', 30)])).toEqual({ ids: ['a'], at: 10 })
})
it('leaves a read thread, one out of reach, one this window does not hold and one on another computer', () => {
  held({ read: { updatedAt: 10 }, far: { updatedAt: 10 }, other: { updatedAt: 10, environmentId: 'elsewhere' } })
  expect(unreadToMark([
    row('read', 10, { unread: false }),
    row('far', 10, { host: { state: 'offline' } }),
    row('far', 10, { host: undefined }),
    row('gone', 10),
    row('other', 10)
  ])).toEqual({ ids: [], at: 0 })
})
it('takes the unread threads under a listed master, whose mark it holds, each once', () => {
  held({ m: { updatedAt: 10 }, kid: { updatedAt: 40 }, deep: { updatedAt: 20 }, quiet: { updatedAt: 50 } })
  const kid = row('kid', 40, { children: [row('deep', 20), row('quiet', 50, { unread: false })] })
  expect(unreadToMark([row('m', 10, { children: [kid] }), kid])).toEqual({ ids: ['m', 'kid', 'deep'], at: 40 })
})
it('writes the marks once, and not at all with nothing to mark', () => {
  const seen = vi.spyOn(marks, 'markSessionsSeen').mockImplementation(() => {})
  held({ a: { updatedAt: 10 }, b: { updatedAt: 30 } })
  expect(markAllRead([row('a', 10), row('b', 30)])).toBe(2)
  expect(seen).toHaveBeenCalledOnce()
  expect(seen).toHaveBeenCalledWith(['a', 'b'], 30)
  expect(markAllRead([row('gone', 10)])).toBe(0)
  expect(seen).toHaveBeenCalledOnce()
})
