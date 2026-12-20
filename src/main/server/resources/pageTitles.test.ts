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
  it('reads a session once, then only what is newer', async () => {
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE events (session_id TEXT NOT NULL, seq INTEGER NOT NULL, ts INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (session_id, seq))')
    const put = db.prepare('INSERT INTO events VALUES (?, ?, 0, ?)')
    for (let seq = 1; seq <= 4500; seq++) put.run('s1', seq, seq === 3000 ? result('p1', 'First') : '{"type":"x"}')
    put.run('s2', 1, result('p9', 'Elsewhere'))
    let yields = 0
    const titles = createPageTitles(db, async () => void yields++)
    expect([...(await titles.of('s1'))]).toEqual([['p1', 'First']])
    expect(yields).toBe(3)
    put.run('s1', 4501, result('p2', 'Second'))
    put.run('s1', 4502, result('p1', 'First, renamed'))
    expect(Object.fromEntries(await titles.of('s1'))).toEqual({ p1: 'First, renamed', p2: 'Second' })
    expect(yields).toBe(4)
  })
})
