import { expect, it } from 'vitest'
import { FLEET_HITS_MAX } from '@shared/contract-crosshost'
import { cappedHits, hitsOf, liveFirst, olderNote, titleRanker, titlesFirst } from './find'

it('ranks a title by its words: itself, its start, every word asked in any order, else no answer', () => {
  const rank = titleRanker('Update 42  master!')
  expect(rank('update 42 — Master')).toBe(0)
  expect(rank('Update 42 master, part two')).toBe(1)
  expect(rank('Master of update 42')).toBe(2)
  expect(rank('Update 43 master')).toBe(3)
  expect(titleRanker('upd mas')('Update 42 Master')).toBe(2)
  // a word is matched from its start, never inside another
  expect(titleRanker('date')('Update 42 Master')).toBe(3)
  for (const nothing of ['', '  ', '#!']) expect(titleRanker(nothing)('#!')).toBe(3)
  expect(titleRanker('CAFÉ')('café plan')).toBe(1)
})

it('puts titles first, best answer first, and keeps the order given inside each rank', () => {
  const hits = ['said one', 'plan b for maps', 'Maps', 'said two', 'maps old', 'maps new'].map((title) => ({ title }))
  expect(titlesFirst('maps', hits).map((h) => h.title)).toEqual(['Maps', 'maps old', 'maps new', 'plan b for maps', 'said one', 'said two'])
})

it('a common word in titles never hides what was said', () => {
  const hits = [...Array.from({ length: 30 }, (_, i) => ({ title: `Said ${i}` })), ...Array.from({ length: 30 }, (_, i) => ({ title: `Proof ${i}` }))]
  const out = cappedHits('proof', hits)
  expect(out).toHaveLength(FLEET_HITS_MAX * 2)
  expect(out[0]!.title).toBe('Proof 0')
  expect(out[FLEET_HITS_MAX]!.title).toBe('Said 0')
})

it('one hit a thread: a title hit keeps the row its words found, one with none has its last change for a time', () => {
  const threads = [{ id: 'a', title: 'Invoice', updatedAt: 9 }, { id: 'b', title: 'Invoice', updatedAt: 8 }, { id: 'c', title: 'Other', updatedAt: 7 }]
  const found = [{ sessionId: 'c', snippet: 'the invoice', ts: 3 }, { sessionId: 'b', snippet: 'an invoice', ts: 2 }, { sessionId: 'not-read', snippet: 'invoice', ts: 1 }]
  expect(hitsOf('invoice', threads, found).map(({ thread, snippet, ts }) => [thread.id, snippet, ts])).toEqual([['a', '', 9], ['b', 'an invoice', 2], ['c', 'the invoice', 3]])
})

it('lists live threads first, then the newest, and says what it left out', () => {
  const rows = [['idle', 9], ['running', 1], ['queued', 3], ['done', 8], ['watching', 2]].map(([status, updatedAt]) => ({ status, updatedAt }) as never)
  expect(rows.sort(liveFirst).map((r: { status: string }) => r.status)).toEqual(['queued', 'watching', 'running', 'idle', 'done'])
  expect(olderNote(0)).toEqual([])
  expect(olderNote(1)).toEqual(['1 older thread not listed: search with query, by title or words.'])
  expect(olderNote(5, true)[0]).toMatch(/^At least 5 older threads not listed/)
  expect(olderNote(0, true)[0]).toMatch(/^Some older threads not listed/)
})
