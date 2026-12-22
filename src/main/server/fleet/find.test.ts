import { expect, it } from 'vitest'
import { FLEET_HITS_MAX } from '@shared/contract-crosshost'
import { cappedHits, fittedList, hitsOf, liveFirst, olderNote, titleRanker, titlesFirst } from './find'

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

it('a common word in titles never hides what was said, in a thread so titled or not', () => {
  const threads = [...Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, title: `Proof ${i}`, updatedAt: 100 - i })), ...Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, title: `Said ${i}`, updatedAt: 50 - i }))]
  // The index finds the words in the oldest titled thread, in two that hold a title place already, and in the others.
  const found = [{ sessionId: 'p29', snippet: 'proof', ts: 1 }, ...['p0', 'p1', ...Array.from({ length: 30 }, (_, i) => `s${i}`)].map((sessionId) => ({ sessionId, snippet: 'a proof', ts: 2 }))]
  const out = hitsOf('proof', threads, found)
  expect(out).toHaveLength(FLEET_HITS_MAX * 2)
  expect(out.slice(0, FLEET_HITS_MAX).map((h) => h.thread.id)).toEqual(threads.slice(0, FLEET_HITS_MAX).map((t) => t.id))
  expect(out.slice(FLEET_HITS_MAX, FLEET_HITS_MAX + 3).map((h) => h.thread.id)).toEqual(['p29', 's0', 's1'])
  // The box lays the computers' answers together by the same rule.
  expect(cappedHits('proof', [...out, ...out.map((h) => ({ ...h }))])).toHaveLength(FLEET_HITS_MAX * 2)
})

it('one hit a thread: a title hit keeps the first row the index found in it, one with none has its last change for a time', () => {
  const threads = [{ id: 'a', title: 'Invoice', updatedAt: 9 }, { id: 'b', title: 'Invoice', updatedAt: 8 }, { id: 'c', title: 'Other', updatedAt: 7 }]
  const found = [{ sessionId: 'c', snippet: 'the invoice', ts: 3 }, { sessionId: 'b', snippet: 'an invoice', ts: 2 }, { sessionId: 'not-read', snippet: 'invoice', ts: 1 }, { sessionId: 'c', snippet: 'its notes: invoice', ts: 6 }]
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

it('holds a list to what the harness hands its model whole, notes and all', () => {
  const rows = Array.from({ length: 300 }, (_, i) => ({ threadId: `t${i}`, title: 'Überprüfung der Karte '.repeat(5), status: 'idle', transcript: `.temp-code/threads/t${i}.md` }))
  const kept = ['1 thread left out: each is in Purdue.']
  for (const [provider, max] of [['codex', 11_000], ['claude', 40_000]] as const) {
    const beside = { notReached: ['Mac: offline'] }
    const list = fittedList(provider, rows, kept, false, beside)
    expect(Buffer.byteLength(JSON.stringify({ threads: list, ...beside }))).toBeLessThanOrEqual(max)
    const listed = list.filter((r) => r.threadId).length
    expect(listed).toBe(provider === 'codex' ? listed : 100)
    expect(listed).toBeGreaterThan(30)
    expect(list.slice(listed)).toEqual([{ note: `${300 - listed} older threads not listed: search with query, by title or words.` }, { note: kept[0] }])
  }
  expect(fittedList('codex', rows.slice(0, 3), [])).toEqual(rows.slice(0, 3))
})
