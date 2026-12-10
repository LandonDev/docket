import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDb, Store } from './db'
import { boundRows, PageRows, projectRow, type EventWindow } from './wire'
import { meta, rng, streamedRows } from './wireWorkload'
import { HISTORY_PAGE_ROWS, RESUME_ROWS, TAIL_ROWS } from '@shared/wireBudgets'
import type { EventsPage } from '@shared/wire'
import type { EventRow } from '@shared/events'

/**
 * A remote page leaves out the streamed pieces a whole row in it replaces (wire.ts PageRows). The promise it has
 * to keep: a window that folds the pages it was sent draws what it would have drawn from every row of the log.
 * Seeded streamed threads go through the store's own page read at random cuts, and the renderer's fold of the
 * pages is held equal to its fold of the whole rows over the same stretch (`sameFold` names the one field that may
 * differ). The phone folds text by rules of its own (`phoneText`), held to the same.
 */

/** As much of the renderer's fold as these tests read. It is loaded by a path the compiler does not follow: the
 *  node project's typecheck must not pull the renderer's files in. */
interface FoldState {
  blocks: { id: string; role: string; doneTs?: number }[]
}
const FOLD = '../../renderer/src/lib/tcserver/fold'
let emptyFold: () => FoldState
let foldPage: (state: FoldState, rows: EventRow[], cwd: string) => FoldState

const CWD = '/repo'
const THREADS = [
  { id: 'a', seed: 11, rows: 3000, pieces: 40 },
  { id: 'b', seed: 12, rows: 3000, pieces: 6 },
  { id: 'c', seed: 13, rows: 1500, pieces: 200 }
]

let db: ReturnType<typeof openDb>
let store: Store
const logs = new Map<string, EventRow[]>()
/** Per thread, the time of each thought's whole row by the fold's block id. */
const thoughtEnds = new Map<string, Map<string, number>>()

beforeAll(async () => {
  ;({ emptyFold, foldPage } = await import(FOLD))
  db = openDb(':memory:')
  store = new Store(db)
  for (const t of THREADS) {
    store.insertSession(meta(t.id, {}))
    for (const event of streamedRows(rng(t.seed), t.rows, t.pieces)) store.appendEvent(t.id, event)
    store.flushEvents()
    // The whole log as the remote wire shows a row: large bodies off.
    logs.set(t.id, store.eventsAfter(t.id, 0).map(projectRow))
    const ends = new Map<string, number>()
    for (const { event: e, ts } of logs.get(t.id)!) if (e.type === 'thinking' && !e.delta && !e.parentCallId) ends.set(`${e.msgId}:${e.blockIndex}`, ts)
    thoughtEnds.set(t.id, ends)
  }
})
afterAll(() => db.close())

const fold = (rows: readonly EventRow[], state: FoldState = emptyFold()): FoldState => foldPage(state, rows as EventRow[], CWD)
/** The log's rows above `after`, up to and with `last`. */
const span = (id: string, after: number, last = Infinity): EventRow[] => logs.get(id)!.filter((row) => row.seq > after && row.seq <= last)
const remote = (id: string, page: EventWindow): Promise<EventsPage> => store.eventsAsync(id, { remotePage: page })

/**
 * The page's fold against the log's. They may differ in one field. Claude Code writes a message's whole rows after
 * every block's pieces, so the block after a thought closes it; its whole row then changes nothing in a fold that
 * holds all its pieces, and stamps no end. With the pieces left out the whole row brings the text and stamps the end,
 * as it does for a thought whose whole row comes straight after its pieces. Such an end must be the whole row's time.
 */
function sameFold(id: string, got: FoldState, want: FoldState): void {
  const blocks = got.blocks.map((block, i) => {
    const other = want.blocks[i]
    if (block.role !== 'reasoning' || block.doneTs === undefined || other?.id !== block.id || other.doneTs !== undefined) return block
    expect(block.doneTs).toBe(thoughtEnds.get(id)!.get(block.id))
    const { doneTs: _end, ...rest } = block
    return rest
  })
  expect({ ...got, blocks }).toEqual(want)
}
const isPiece = (row: EventRow): boolean => (row.event.type === 'assistant-text' || row.event.type === 'thinking') && row.event.delta === true

/**
 * The phone's fold of a thread's text (ios ThreadFold.swift `mergeText`), where it parts from the renderer's: a
 * block sits at its first row even when that piece is empty, it is keyed by message, block and kind with no regard
 * for a subagent's call, and a piece adds text only while the block streams.
 */
function phoneText(rows: readonly EventRow[]): object[] {
  type Block = { seq: number; ts: number; text: string; streaming: boolean; doneTs: number | null }
  const byKey = new Map<string, Block>()
  const out: Block[] = []
  for (const row of rows) {
    const e = row.event
    if (e.type !== 'assistant-text' && e.type !== 'thinking') continue
    const key = e.msgId === undefined ? null : `${e.msgId}/${e.blockIndex ?? 0}/${e.type}`
    const block = key ? byKey.get(key) : undefined
    if (!block) {
      const made = { seq: row.seq, ts: row.ts, text: e.text, streaming: !!e.delta, doneTs: e.delta ? null : row.ts }
      out.push(made)
      if (key) byKey.set(key, made)
    } else if (!e.delta) Object.assign(block, { text: e.text, streaming: false, doneTs: row.ts })
    else if (block.streaming) block.text += e.text
  }
  return out
}

describe('a page with replaced pieces left out folds as the whole log does', () => {
  it('a cold open, then older pages up to the head', async () => {
    for (const t of THREADS) {
      const rand = rng(t.seed * 7)
      const log = logs.get(t.id)!
      let page = await remote(t.id, { afterSeq: 0, tail: 1 + Math.floor(rand() * TAIL_ROWS) })
      let loaded = page.rows
      expect(loaded[loaded.length - 1].seq).toBe(log.length)
      for (;;) {
        // Every row sent is a row of the log, in order, and the cursors are the rows at the page's ends.
        expect(loaded.map((row) => row.seq)).toEqual([...loaded.map((row) => row.seq)].sort((x, y) => x - y))
        sameFold(t.id, fold(loaded), fold(span(t.id, loaded[0].seq - 1)))
        expect(phoneText(loaded)).toEqual(phoneText(span(t.id, loaded[0].seq - 1)))
        if (!page.moreBefore) break
        page = await remote(t.id, { afterSeq: 0, beforeSeq: loaded[0].seq, tail: 1 + Math.floor(rand() * HISTORY_PAGE_ROWS) })
        expect(page.rows[page.rows.length - 1].seq).toBe(loaded[0].seq - 1)
        loaded = [...page.rows, ...loaded]
      }
      expect(loaded[0].seq).toBe(1)
      // The walk left pieces out: the whole thread came in fewer rows than the log holds.
      expect(loaded.length).toBeLessThan(log.length)
      expect(loaded.filter((row) => !isPiece(row))).toEqual(log.filter((row) => !isPiece(row)))
    }
  })

  it('a resume from any row', async () => {
    for (const t of THREADS) {
      const rand = rng(t.seed * 13)
      const log = logs.get(t.id)!
      let inPlace = 0
      for (let i = 0; i < 60; i++) {
        // Half the cursors sit near the end, where a gap is replayed in place.
        const cursor = i % 2 ? 1 + Math.floor(rand() * (log.length - 1)) : log.length - Math.floor(rand() * 400)
        const page = await remote(t.id, { afterSeq: cursor, afterTs: log[cursor - 1].ts })
        if (page.reset) {
          sameFold(t.id, fold(page.rows), fold(span(t.id, page.rows[0].seq - 1)))
          expect(phoneText(page.rows)).toEqual(phoneText(span(t.id, page.rows[0].seq - 1)))
          continue
        }
        inPlace++
        expect(page.rows.length).toBeLessThanOrEqual(RESUME_ROWS)
        if (cursor < log.length) expect(page.rows[page.rows.length - 1].seq).toBe(log.length)
        // The window saw every row up to its cursor as it was pushed, from some row on.
        const from = Math.floor(rand() * cursor)
        const held = fold(span(t.id, from, cursor))
        sameFold(t.id, fold(page.rows, held), fold(span(t.id, cursor), held))
        expect(phoneText([...span(t.id, from, cursor), ...page.rows])).toEqual(phoneText(span(t.id, from)))
      }
      expect(inPlace).toBeGreaterThan(0)
    }
  })

  it('pages read forward from any row', async () => {
    for (const t of THREADS) {
      const rand = rng(t.seed * 17)
      const log = logs.get(t.id)!
      for (let i = 0; i < 6; i++) {
        const start = Math.floor(rand() * log.length)
        const before = rand() < 0.5 ? undefined : start + 1 + Math.floor(rand() * (log.length - start))
        let state = fold(span(t.id, Math.floor(rand() * (start + 1)), start))
        let whole = state
        let after = start
        for (;;) {
          const page = await remote(t.id, { afterSeq: after, beforeSeq: before, limit: 1 + Math.floor(rand() * HISTORY_PAGE_ROWS) })
          if (!page.rows.length) break
          const last = page.rows[page.rows.length - 1].seq
          state = fold(page.rows, state)
          whole = fold(span(t.id, after, last), whole)
          sameFold(t.id, state, whole)
          after = last
          if (!page.moreAfter) break
        }
        expect(after).toBe(before === undefined ? log.length : before - 1)
      }
    }
  })

  it('a page cut by its bytes in the middle of a block', () => {
    // The store's walk over a stretch (db.ts eventPageQueries), under a budget small enough to end inside a block.
    const walk = (rows: EventRow[], newestFirst: boolean, maxBytes: number, limit: number): EventRow[] => {
      const page = new PageRows(maxBytes, newestFirst)
      for (const row of newestFirst ? [...rows].reverse() : rows) if (page.count >= limit || !page.add(row)) break
      return boundRows(page.done(), maxBytes, newestFirst ? 'newest' : 'oldest').rows
    }
    for (const t of THREADS) {
      const rand = rng(t.seed * 19)
      const log = logs.get(t.id)!
      for (let i = 0; i < 400; i++) {
        const newestFirst = i % 2 === 0
        const at = 1 + Math.floor(rand() * log.length)
        const stretch = newestFirst ? span(t.id, 0, at) : span(t.id, at - 1)
        const rows = walk(stretch, newestFirst, 300 + Math.floor(rand() * 6000), 2 + Math.floor(rand() * 200))
        const whole = span(t.id, rows[0].seq - 1, rows[rows.length - 1].seq)
        expect(rows[newestFirst ? rows.length - 1 : 0].seq).toBe(at)
        sameFold(t.id, fold(rows), fold(whole))
        expect(phoneText(rows)).toEqual(phoneText(whole))
      }
    }
  })
})
