import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { createPageTitles, titlesIn } from './pageTitles'

/** A tool result as Claude's app tools leave it: the reference JSON inside a text part inside the output string. */
const result = (pageId: string, title: string): string =>
  JSON.stringify({ type: 'tool-result', callId: 'c', output: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ htmlRender: { sessionId: 's1', pageId, title, height: 400 } }) }] }) })

describe('titlesIn', () => {
  it('reads a title through every layer of escaping, quotes and accents too', () => {
    expect(titlesIn(result('p1', 'Plan · the “house” kit'))).toEqual([['p1', 'Plan · the “house” kit']])
    expect(titlesIn(JSON.stringify({ htmlRender: { pageId: 'p2', title: 'Plain' } }))).toEqual([['p2', 'Plain']])
    expect(titlesIn('{"type":"assistant-text","text":"no page here"}')).toEqual([])
  })
})

describe('createPageTitles', () => {
  function filled() {
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE events (session_id TEXT NOT NULL, seq INTEGER NOT NULL, ts INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (session_id, seq))')
    const put = db.prepare('INSERT INTO events VALUES (?, ?, 0, ?)')
    for (let seq = 1; seq <= 4500; seq++) put.run('s1', seq, seq === 3000 ? result('p1', 'First') : '{"type":"x"}')
    put.run('s2', 1, result('p9', 'Elsewhere'))
    return { db, put }
  }
  /** A clock on which every slice of the read takes `ms`. */
  const clockOf = (ms: number) => {
    let now = 0
    let calls = 0
    return () => (calls++ % 2 === 0 ? now : (now += ms))
  }

  it('reads a session once, then only what is newer', async () => {
    const { db, put } = filled()
    let yields = 0
    // Quick slices: the run grows 200, 400, 800, 1600, then 2000 at most, and 4,500 rows take five of them.
    const titles = createPageTitles(db, async () => void yields++, clockOf(0))
    expect([...(await titles.of('s1'))]).toEqual([['p1', 'First']])
    expect(yields).toBe(5)
    put.run('s1', 4501, result('p2', 'Second'))
    put.run('s1', 4502, result('p1', 'First, renamed'))
    expect(Object.fromEntries(await titles.of('s1'))).toEqual({ p1: 'First, renamed', p2: 'Second' })
    expect(yields).toBe(6)
  })

  it('reads fewer rows a slice when a slice ran long, and gives the loop back after each', async () => {
    const { db } = filled()
    let yields = 0
    // Every slice runs 20 ms, over the 8 it may: the run halves 200, 100, 50, then holds at 25 rows.
    const titles = createPageTitles(db, async () => void yields++, clockOf(20))
    expect([...(await titles.of('s1'))]).toEqual([['p1', 'First']])
    expect(yields).toBe(3 + (4500 - 350) / 25)
  })
})
