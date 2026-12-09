import { describe, expect, it } from 'vitest'
import { openDb, Store } from './db'
import type { EventReader } from './dbWorkers'

/** The stale-status watch's facts (db.ts status_facts): kept as rows are written, filled for old threads on the
 *  reader worker alone (G R2-S1 = A R3-S3). */

/** A reader worker that answers from the same database, or is down. */
function fakeReader(db: ReturnType<typeof openDb>, up: () => boolean): EventReader {
  return {
    get available() {
      return up()
    },
    query: async (sql: string, params: unknown[]) => db.prepare(sql).all(...(params as never[]))
  } as unknown as EventReader
}

describe('status facts', () => {
  it("are kept as a thread's rows are written: its newest post and its own newest state, whole from its first row", () => {
    const store = new Store(openDb(':memory:'))
    store.appendEvent('t', { type: 'status', status: 'running' })
    const post = store.appendEvent('t', { type: 'status-update', line: 'Building the parser.' })
    // A subagent's state inside the thread's log is not the thread's.
    store.appendEvent('t', { type: 'status', status: 'idle', parentCallId: 'call-1' } as never)
    store.flushEvents()
    expect(store.statusFacts('t')).toMatchObject({ post: { line: 'Building the parser.', at: post.ts }, state: { status: 'running' }, whole: true })
    const idle = store.appendEvent('t', { type: 'status', status: 'idle' })
    store.flushEvents()
    expect(store.statusFacts('t')?.state).toEqual({ status: 'idle', at: idle.ts })
  })

  it('an old thread is filled from its stored rows on the reader alone: down, it answers false and keeps nothing', async () => {
    const db = openDb(':memory:')
    let up = false
    const store = new Store(db, { reader: fakeReader(db, () => up) })
    const post = store.appendEvent('old', { type: 'status-update', line: 'Two building.' })
    const state = store.appendEvent('old', { type: 'status', status: 'watching' })
    store.flushEvents()
    // Written before the facts were kept.
    db.prepare(`DELETE FROM status_facts`).run()
    expect(await store.backfillStatusFacts('old')).toBe(false)
    expect(store.statusFacts('old')).toBeNull()
    up = true
    expect(await store.backfillStatusFacts('old')).toBe(true)
    expect(store.statusFacts('old')).toEqual({ post: { line: 'Two building.', at: post.ts }, state: { status: 'watching', at: state.ts }, whole: true })
  })

  it('a fill never sets a fact older than one written since', async () => {
    const db = openDb(':memory:')
    const store = new Store(db, { reader: fakeReader(db, () => true) })
    store.appendEvent('t', { type: 'status-update', line: 'First.' })
    store.flushEvents()
    db.prepare(`DELETE FROM status_facts`).run()
    const later = store.appendEvent('t', { type: 'status-update', line: 'Second.' })
    store.flushEvents()
    expect(store.statusFacts('t')?.whole).toBe(false)
    db.prepare(`UPDATE status_facts SET post_at = post_at + 1000`).run()
    expect(await store.backfillStatusFacts('t')).toBe(true)
    expect(store.statusFacts('t')).toMatchObject({ post: { line: 'Second.', at: later.ts + 1000 }, whole: true })
  })

  it('a thread that never posted is known as none only once its rows were read', async () => {
    const db = openDb(':memory:')
    const store = new Store(db, { reader: fakeReader(db, () => true) })
    store.appendEvent('quiet', { type: 'user-text', text: 'hi' } as never)
    store.flushEvents()
    db.prepare(`DELETE FROM status_facts`).run()
    expect(store.statusFacts('quiet')).toBeNull()
    expect(await store.backfillStatusFacts('quiet')).toBe(true)
    expect(store.statusFacts('quiet')).toEqual({ post: null, state: null, whole: true })
  })
})
