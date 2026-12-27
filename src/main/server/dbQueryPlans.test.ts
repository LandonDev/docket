import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { openDb, Store } from './db'
import type { EventReader, SqlParam } from './dbWorkers'
import type { SessionMeta } from '@shared/events'

/**
 * The plans of the hot reads, pinned. A new index or a reworded WHERE can
 * turn a seek into a walk of `events` with every test still green (T3 Code's
 * cold open went 3.5 s to 0.6 s once a plan was pinned), so each read here
 * says which index it seeks, what it scans and whether it sorts.
 *
 * The SQL is the Store's own: `prepare` on the connection and a stand-in
 * reader record every statement a call makes, and `EXPLAIN QUERY PLAN` is
 * asked of the one that matches. Nothing is ANALYZEd, as in the app. Where a
 * read scans or sorts today, the case says so and why that is bounded; a
 * change there fails the test and is looked at, not waved through.
 */

let root: string
let db: ReturnType<typeof openDb>
let prepare: ReturnType<typeof openDb>['prepare']
const seen: string[] = []
/** The reader's part of a read (thread pages, searches, backfills): the same SQL, run here and recorded. */
const reader = {
  available: true,
  query: async (sql: string, params: SqlParam[]) => {
    seen.push(sql)
    return prepare(sql).all(...params)
  }
} as unknown as EventReader

const meta = (id: string, over: Partial<SessionMeta> = {}): SessionMeta =>
  ({
    id, parentId: null, projectId: null, workspaceId: 'w1', threadType: 'chat', planPath: null,
    provider: 'claude', model: 'm', reasoning: 'medium', agentType: 'implementer', title: id, cwd: '/tmp',
    status: 'idle', pinned: false, archived: false, fast: false, ultrafast: false, context1m: false,
    busySince: null, pausedAt: null, frozenActiveElapsed: null, threadRules: null, permission: 'edits',
    nativeId: null, createdAt: 1, updatedAt: 1, ...over
  }) as unknown as SessionMeta

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-plans-'))
  db = openDb(join(root, 'test.db'))
  const store = new Store(db)
  store.insertSession(meta('a', { projectId: 'p1' }))
  store.insertSession(meta('b', { parentId: 'a' }))
  store.insertSession(meta('c', { archived: true }))
  for (const id of ['a', 'b', 'c']) {
    for (let i = 0; i < 40; i++) {
      store.appendEvent(id, { type: 'user-text', text: `question ${i} zebra` })
      store.appendEvent(id, { type: 'assistant-text', text: `answer ${i} zebra`, delta: false })
    }
  }
  store.flushEvents()
  store.moveToCold('c')
  store.addBatchFact('a', 5, 'started', 'b', '{"text":"started"}')
  prepare = db.prepare.bind(db)
  db.prepare = ((sql: string) => {
    seen.push(sql)
    return prepare(sql)
  }) as typeof db.prepare
})
afterAll(() => {
  db.close()
  rmSync(root, { recursive: true, force: true })
})

interface Plan {
  /** Each `SEARCH` step: the table or alias, its index and the columns sought. */
  seeks: string[]
  /** Each `SCAN` step: every row of a table, an index or a subquery. */
  scans: string[]
  /** Whether a temp b-tree sorts the rows. */
  sorts: boolean
}

/** The plan of the one statement matching `like` among those `run` makes on a fresh Store. */
async function planOf(run: (store: Store) => unknown, like: RegExp): Promise<Plan> {
  const store = new Store(db, { reader })
  const from = seen.length
  await run(store)
  const made = [...new Set(seen.slice(from))].filter((sql) => like.test(sql))
  expect(made, `one statement like ${like}`).toHaveLength(1)
  const steps = (prepare(`EXPLAIN QUERY PLAN ${made[0]}`).all() as unknown as { detail: string }[]).map((row) => row.detail)
  const after = (word: string): string[] => steps.filter((step) => step.startsWith(word)).map((step) => step.slice(word.length))
  return { seeks: after('SEARCH '), scans: after('SCAN '), sorts: steps.some((step) => step.includes('TEMP B-TREE')) }
}

const PK = 'sqlite_autoindex_events_1'
const seek = (seeks: string[]): Plan => ({ seeks, scans: [], sorts: false })

// ── a thread's rows ─────────────────────────────────────────────────────

it.each([
  ['a', 'events'],
  ['c', 'cold.events']
])('session.events: the tail scan and the page seek the primary key (%s in %s)', async (id, table) => {
  const tail = /json_extract\(payload, '\$\.callId'\)/
  const page = /WITH RECURSIVE page/
  const range = `${table} USING INDEX ${PK} (session_id=? AND seq>? AND seq<?)`
  expect(await planOf((s) => s.eventsAsync(id, { tail: 10 }), tail)).toEqual(seek([range]))
  // The page walks row by row from its first: that row, then each next seq from the covering key and its row by
  // (session_id, seq). Its scans are of its own rows (the first, the step's queue, the page), never of the table,
  // and the sort puts the page's rows back in seq order: a page's worth at most.
  const paged: Plan = {
    seeks: [range, `e USING INDEX ${PK} (session_id=? AND seq=?)`, `${table} USING COVERING INDEX ${PK} (session_id=? AND seq>? AND seq<?)`],
    scans: ['(subquery-1)', 'p', 'page'],
    sorts: true
  }
  expect(await planOf((s) => s.eventsAsync(id, { tail: 10 }), page)).toEqual(paged)
  expect(await planOf((s) => s.eventsAsync(id, { afterSeq: 3, limit: 5 }), page)).toEqual(paged)
  // The local, unbounded read (`events`): one range of the key, in key order.
  expect(await planOf((s) => s.events(id, { afterSeq: 3 }), /SELECT seq, ts, payload FROM \S+ WHERE session_id = \? AND seq >= \?/)).toEqual(seek([range]))
})

it('a thread\'s rows by seq: every read is a range or a point of the primary key, in key order', async () => {
  const events = (columns: string): Plan => seek([`events USING INDEX ${PK} (${columns})`])
  expect(await planOf((s) => s.lastEvents('a', 5), /ORDER BY seq DESC LIMIT \?/)).toEqual(events('session_id=?'))
  expect(await planOf((s) => s.eventsRange('a', 0, 5), /seq > \? ORDER BY seq LIMIT/)).toEqual(events('session_id=? AND seq>?'))
  expect(await planOf((s) => s.eventAt('a', 5), /seq = \?/)).toEqual(events('session_id=? AND seq=?'))
  expect(await planOf((s) => s.readRows('a', { afterSeq: 0, limit: 5 }), /seq > \? AND seq <= \?/)).toEqual(events('session_id=? AND seq>? AND seq<?'))
  expect(await planOf((s) => s.lastSeq('a'), /MAX\(seq\)/)).toEqual(seek([`events USING COVERING INDEX ${PK} (session_id=?)`]))
})

it('maxSeqs: one key seek a session, never a walk of events', async () => {
  expect(await planOf((s) => s.maxSeqs(), /MAX\(e\.seq\)/)).toEqual(seek(['s USING INDEX sessions_list (archived=?)', `e USING COVERING INDEX ${PK} (session_id=?)`]))
})

it('lastUserTurnSeq: the fold row; with none kept, the thread\'s own rows from the end', async () => {
  expect(await planOf((s) => s.lastUserTurnSeq('a'), /FROM session_folds/)).toEqual(seek(['session_folds USING INDEX sqlite_autoindex_session_folds_1 (session_id=?)']))
  // No index names a row's type, so this reads one thread's rows backwards until two user rows are found:
  // the whole thread when it has none. Once per thread; the answer is kept on the fold row.
  db.exec(`DELETE FROM session_folds WHERE session_id = 'b'`)
  expect(await planOf((s) => s.lastUserTurnSeq('b'), /'user-text' ORDER BY seq DESC/)).toEqual(seek([`events USING INDEX ${PK} (session_id=?)`]))
})

it('the status-fact backfill reads one thread from its end, on the reader', async () => {
  // As above: a row's type is in no index, so each walks the thread's rows backwards to its newest match,
  // all of them when it has none. A bulk read on a reader worker, once a thread.
  const fill = (like: RegExp): Promise<Plan> =>
    planOf((s) => {
      db.exec(`DELETE FROM status_facts WHERE session_id = 'b'`)
      return s.backfillStatusFacts('b')
    }, like)
  expect(await fill(/= 'status-update' ORDER BY seq DESC LIMIT 1/)).toEqual(seek([`events USING INDEX ${PK} (session_id=?)`]))
  expect(await fill(/= 'status' AND .* ORDER BY seq DESC LIMIT 1/)).toEqual(seek([`events USING INDEX ${PK} (session_id=?)`]))
})

// ── sessions ────────────────────────────────────────────────────────────

it('the sessions list and the lookups by project, workspace and parent', async () => {
  // Every session is wanted, so the table is read whole and sorted: bounded by the count of sessions.
  expect(await planOf((s) => s.listSessions(), /FROM sessions/)).toEqual({ seeks: [], scans: ['sessions'], sorts: true })
  // One side of `archived`: sessions_list gives the rows already in created_at order.
  expect(await planOf((s) => s.listSessions({ archived: false }), /FROM sessions/)).toEqual(seek(['sessions USING INDEX sessions_list (archived=?)']))
  expect(await planOf((s) => s.sessionsOfProject('p1'), /project_id = \?/)).toEqual(seek(['sessions USING INDEX sessions_project (project_id=?)']))
  // Never sessions_parent: every root of every project is under its one null key.
  expect(await planOf((s) => s.rootsOfProject('p1'), /project_id = \?/)).toEqual(seek(['sessions USING INDEX sessions_project (project_id=?)']))
  expect(await planOf((s) => s.sessionsOfWorkspace('w1'), /workspace_id = \?/)).toEqual(seek(['sessions USING INDEX sessions_workspace (workspace_id=?)']))
  // The sort is of one parent's children.
  expect(await planOf((s) => s.childrenOf('a'), /parent_id = \?/)).toEqual({ seeks: ['sessions USING INDEX sessions_parent (parent_id=?)'], scans: [], sorts: true })
  expect(await planOf((s) => s.getSession('a'), /FROM sessions WHERE id = \?/)).toEqual(seek(['sessions USING INDEX sqlite_autoindex_sessions_1 (id=?)']))
})

it('a master\'s sisters and a project by its id: asked on every push, so a seek, never a walk', async () => {
  // Newest first straight from the index, archived ones too: no row of an ordinary thread is read.
  expect(await planOf((s) => s.sistersOf('a'), /sister_of = \? ORDER BY/)).toEqual(seek(['sessions USING INDEX sessions_sisters (sister_of=?)']))
  expect(await planOf((s) => s.sisterFor('a'), /sister_of = \? AND archived = 0/)).toEqual(seek(['sessions USING INDEX sessions_sister (sister_of=?)']))
  expect(await planOf((s) => s.getProject('p1'), /FROM projects/)).toEqual(seek(['projects USING INDEX sqlite_autoindex_projects_1 (id=?)']))
})

// ── a master's facts ────────────────────────────────────────────────────

it('batch_timeline: every read starts at the master\'s own facts', async () => {
  const facts = 'batch_timeline USING INDEX batch_timeline_master'
  // The master's facts, then the host's ('') Away flips, each a range of the index in its own order: a page reads a
  // page's worth of facts and sorts nothing.
  const range = seek([`${facts} (master_id=? AND at>? AND at<?)`])
  const page = (s: Store): unknown => s.batchFacts('a', 10, 0, 5, ['code:l_a', 'code'])
  expect(await planOf(page, /FROM batch_timeline WHERE master_id = \?/)).toEqual(range)
  expect(await planOf(page, /FROM batch_timeline\s+WHERE master_id = ''/)).toEqual(range)
  // The index is by time, so "after the fact numbered n" reads all of one master's facts and sorts them by number,
  // each call: bounded by one batch. An index on master_id alone would make it a seek with no sort.
  expect(await planOf((s) => s.batchFactsAfter('a', 0, 5), /rowid > \?/)).toEqual({ seeks: [`${facts} (master_id=?)`], scans: [], sorts: true })
  expect(await planOf((s) => s.lastBatchFactId('a'), /MAX\(rowid\)/)).toEqual(seek(['batch_timeline USING COVERING INDEX batch_timeline_master (master_id=?)']))
  // Kind and child are tested on each of the master's facts until one matches.
  expect(await planOf((s) => s.hasBatchFact('a', 'started', 'b'), /kind = \?/)).toEqual(seek([`${facts} (master_id=?)`]))
})

it('batch_timeline: read back page by page, a fact is read once, not once a page', () => {
  const own = openDb(':memory:')
  try {
    // The rows as the read takes them from the table, counted: a sort takes every row in the span before its first answer.
    let read = 0
    own.function('counted', (payload) => (read++, payload))
    const facts = 1_000, size = 50
    const add = own.prepare(`INSERT INTO batch_timeline (master_id, at, kind, payload) VALUES (?, ?, 'step', ?)`)
    // Two facts share each time, and a flip shares one in twenty: of one time, the last recorded comes first.
    for (let i = 0; i < facts; i++) {
      add.run('m', i >> 1, JSON.stringify({ n: i }))
      if (i % 40 === 0) add.run('', i >> 1, JSON.stringify({ text: i % 80 ? 'code' : 'code:l_a' }))
      if (i % 40 === 20) add.run('', i >> 1, JSON.stringify({ text: 'another workspace' }))
    }
    const all = own
      .prepare(
        `SELECT at, payload FROM batch_timeline WHERE master_id = 'm' OR json_extract(payload, '$.text') IN ('code:l_a', 'code') ORDER BY at DESC, rowid DESC`
      )
      .all()
    own.exec(`ALTER TABLE batch_timeline RENAME TO facts; CREATE VIEW batch_timeline AS SELECT rowid AS rowid, master_id, at, counted(payload) AS payload FROM facts`)
    const store = new Store(own)
    const pages: { at: number; payload: string }[] = []
    let calls = 0
    for (let before = facts; ; calls++) {
      const page = store.batchFacts('m', before, 0, size, ['code:l_a', 'code'])
      // On above the page's oldest time, which may go on past it, as `mergePage` reads.
      const oldest = page.at(-1)?.at ?? -1
      pages.push(...(page.length < size ? page : page.filter((f) => f.at > oldest)))
      if (page.length < size) break
      before = oldest + 1
    }
    expect(pages).toEqual(all)
    // Each fact once, the few a page reads past its cut, and the host's own flips.
    expect(read).toBeLessThan(facts * 3)
  } finally {
    own.close()
  }
})

it('batch_timeline: a page is the newest facts of the master and its own Away flips, whatever shares a time', () => {
  // Made-up timelines, many facts to a time, from a fixed seed: each page against the rule worked out in plain code.
  let seed = 7
  const pick = (n: number): number => ((seed = (seed * 48_271) % 2_147_483_647), seed % n)
  for (let round = 0; round < 40; round++) {
    const own = openDb(':memory:')
    try {
      const add = own.prepare(`INSERT INTO batch_timeline (master_id, at, kind, payload) VALUES (?, ?, ?, ?)`)
      const rows: { id: number; master: string; at: number; text: string; payload: string }[] = []
      const times = 1 + pick(12)
      for (let i = pick(80); i > 0; i--) {
        const master = ['m', 'm', 'm', 'other', '', ''][pick(6)]!
        const text = ['code:l_a', 'code', 'code:l_b', 'work'][pick(4)]!
        const [at, payload] = [pick(times), JSON.stringify({ text, n: i })]
        rows.push({ id: Number(add.run(master, at, 'step', payload).lastInsertRowid), master, at, text, payload })
      }
      const store = new Store(own)
      for (const names of [['code:l_a', 'code'], ['code'], ['code', 'code'], []])
        for (let before = 0; before <= times + 1; before++)
          for (const since of [0, pick(times)])
            for (const limit of [1, 3, 7, 200]) {
              const expected = rows
                .filter((r) => r.at < before && r.at >= since && (r.master === 'm' || (r.master === '' && names.includes(r.text))))
                .sort((a, b) => b.at - a.at || b.id - a.id)
                .slice(0, limit)
                .map(({ at, payload }) => ({ at, payload }))
              expect(store.batchFacts('m', before, since, limit, names)).toEqual(expected)
            }
    } finally {
      own.close()
    }
  }
})

// ── the turn index ──────────────────────────────────────────────────────

it('the turn index: a search matches in FTS and reaches each hit\'s row by key', async () => {
  // From a match: its session by ordinal, its row by (session_id, seq), its session's row by id (read, not covered: a
  // sister's hits are left out by `s.sister_of`, 660c579c5).
  const hit = ['ti USING INTEGER PRIMARY KEY (rowid=?)', `e USING INDEX ${PK} (session_id=? AND seq=?)`, 's USING INDEX sqlite_autoindex_sessions_1 (id=?)']
  // The first two `SCAN`s are FTS5's MATCH, one a file; the third is one rowid asked of the hot index for a cold hit
  // of a thread not marked cold (a row a killed move left in both); the sort ranks the hits.
  expect(await planOf((s) => s.searchEvents({ query: 'zebra', archived: true }), /events_fts MATCH/)).toEqual({
    seeks: [...hit, ...hit],
    scans: ['events_fts VIRTUAL TABLE INDEX 0:M1', 'cold.events_fts VIRTUAL TABLE INDEX 0:M1', 'h VIRTUAL TABLE INDEX 0:='],
    sorts: true
  })
})

it('the turn index: what is not indexed yet is found by a walk of the sessions, and read by key', async () => {
  // Both walk `sessions` asking the index for each: every session when none is left to do. Bounded by their count.
  const walk = 'sqlite_autoindex_turn_index_1 (session_id=?) LEFT-JOIN'
  expect(await planOf((s) => s.turnIndex.hasPending(), /LIMIT 1/)).toEqual({ seeks: [`ti USING INDEX ${walk}`], scans: ['s USING COVERING INDEX sqlite_autoindex_sessions_1'], sorts: false })
  expect(await planOf((s) => s.turnIndex.pending(), /ORDER BY s\.updated_at/)).toEqual({ seeks: [`ti USING INDEX ${walk}`], scans: ['s'], sorts: true })
  // The backfill of one session: its rows by key range, a batch at a time.
  const index = (like: RegExp): Promise<Plan> =>
    planOf((s) => {
      s.turnIndex.forget(['b'])
      return s.turnIndex.indexSession('b', () => 'events')
    }, like)
  expect(await index(/SELECT MAX\(seq\) AS last/)).toEqual({ seeks: [`events USING COVERING INDEX ${PK} (session_id=? AND seq>?)`, '(subquery-1)'], scans: [], sorts: false })
  expect(await index(/INSERT OR REPLACE INTO events_fts/)).toEqual(seek([`e USING INDEX ${PK} (session_id=? AND seq>? AND seq<?)`]))
  expect(await index(/SELECT 1 AS x FROM events/)).toEqual(seek([`events USING COVERING INDEX ${PK} (session_id=? AND seq>?)`]))
})

it('search with sessions not indexed yet scans only their rows; with no FTS5 it scans events whole', async () => {
  const pendingRows = ['s USING INDEX sqlite_autoindex_sessions_1 (id=?)', 'ti USING INDEX sqlite_autoindex_turn_index_1 (session_id=?) LEFT-JOIN', `e USING INDEX ${PK} (session_id=?)`]
  const some = await planOf((s) => {
    s.turnIndex.forget(['b'])
    return s.searchEvents({ query: 'zebra', archived: true })
  }, /events_fts MATCH/)
  // After the two FTS parts: for each file, the sessions not ready (a walk of `sessions`), then their rows by key.
  expect(some.seeks.slice(6)).toEqual([...pendingRows, ...pendingRows, `h USING COVERING INDEX ${PK} (session_id=? AND seq=?)`])
  expect(some.scans.slice(3)).toEqual(['p USING COVERING INDEX sqlite_autoindex_sessions_1', 'p USING COVERING INDEX sqlite_autoindex_sessions_1'])
  // The search of before the index: every row of both files, 0.2–9 s on a 4 GB file, which is why it runs on a
  // reader worker and only where this SQLite has no FTS5.
  const none = await planOf((s) => {
    ;(s.turnIndex as unknown as { available: boolean }).available = false
    return s.searchEvents({ query: 'zebra', archived: true })
  }, /FROM events e JOIN sessions s/)
  expect(none).toEqual({ seeks: ['s USING INDEX sqlite_autoindex_sessions_1 (id=?)', 's USING INDEX sqlite_autoindex_sessions_1 (id=?)', `h USING COVERING INDEX ${PK} (session_id=? AND seq=?)`], scans: ['e', 'e'], sorts: true })
})
