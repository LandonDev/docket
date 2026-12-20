import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { Ledger } from './ledger'
import { evidenceFor } from './evidence'
import { DAY } from './suggest'

const now = 100 * DAY
let db: DatabaseSync
let ledger: Ledger
beforeEach(() => {
  db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, workspace_id TEXT, master_id TEXT, parent_id TEXT, is_master INTEGER,
      thread_type TEXT, created_at INTEGER, thread_rules TEXT, project_id TEXT, plan_thread_id TEXT, context_1m INTEGER, provider TEXT);
    CREATE TABLE projects (id TEXT PRIMARY KEY, workspace_id TEXT);
    INSERT INTO projects VALUES ('project','local');
    INSERT INTO sessions VALUES ('a','old',NULL,NULL,1,'orchestration',1,NULL,'project',NULL,0,'claude'),
      ('b','other',NULL,NULL,1,'orchestration',2,NULL,NULL,NULL,0,'claude'),
      ('one',NULL,'a',NULL,0,'implementation',3,NULL,NULL,NULL,1,'claude'),
      ('two',NULL,'b',NULL,0,'implementation',4,NULL,NULL,NULL,1,'claude');
    CREATE TABLE events (session_id TEXT, seq INTEGER, ts INTEGER, payload TEXT, PRIMARY KEY (session_id,seq));
    ATTACH ':memory:' AS cold;
    CREATE TABLE cold.events AS SELECT * FROM events;
    INSERT INTO settings VALUES ('batch:a','{"steps":[{"kind":"land"},{"kind":"shell","run":"private"}]}');
  `)
  ledger = new Ledger(db, { environmentId: 'host', keyOf: () => 'job:one' })
  for (const [i, id] of ['one', 'one', 'two'].entries()) {
    ledger.record({
      session_id: id,
      started_at: now - DAY + i,
      ended_at: now,
      closed: 1,
      end: 'landed',
      type: 'implementation',
      harness: 'claude',
      family: 'opus',
      tier: 'high/opus-5-5'
    })
  }
})
afterEach(() => db.close())

it('matches both the ledger key and the master’s own page, and counts each thread once after a reversal', async () => {
  for (const [before, after] of [
    ['first', 'second'],
    ['second', 'first']
  ])
    ledger.hisChange({ sessionId: 'one', kind: 'model', before, after, at: now })
  const rows = await evidenceFor(db, 'local', 'job:one', now, true)
  expect(rows).toMatchObject([
    {
      id: 'a',
      changes: [{ before: 'second', after: 'first' }],
      steps: ['as-they-finish', 'a shell step'],
      claude: [{ at: now, high1m: 1 }]
    }
  ])
  expect(await evidenceFor(db, 'old', 'job:one', now, true)).toEqual([])
  expect(await evidenceFor(db, 'local', 'job:two', now, true)).toEqual([])
  expect(await evidenceFor(db, 'local', 'job:one', now + 61 * DAY, true)).toEqual([])
})

it.each([true, false])('reads only his own stamped messages once across the hot and cold files (indexed %s)', async (indexed) => {
  if (indexed)
    db.exec(`
    CREATE TABLE turn_index (ordinal INTEGER, session_id TEXT, ready INTEGER);
    INSERT INTO turn_index VALUES (7,'a',1);
    CREATE VIRTUAL TABLE events_fts USING fts5(text);
    CREATE VIRTUAL TABLE cold.events_fts USING fts5(text);`)
  const owner = { kind: 'owner' }
  for (const [seq, data] of [
    { by: owner },
    { by: { kind: 'key', keyId: 'k', owner: true } },
    { by: owner, forward: true },
    { by: owner, text: 'x'.repeat(2001) },
    { by: owner, attachments: ['x'.repeat(20000)] },
    { by: owner, ask: true },
    { by: owner, order: true },
    { by: { kind: 'app' } },
    { by: { kind: 'thread', sessionId: 't' } },
    {},
    { by: { kind: 'key', keyId: 'k', owner: false } }
  ].entries()) {
    for (const file of seq === 0 ? ['main', 'cold'] : ['cold']) {
      db.prepare(`INSERT INTO ${file}.events VALUES ('a',?,?,?)`).run(
        seq,
        now,
        JSON.stringify({ type: 'user-text', text: String(seq), ...data })
      )
      if (indexed) db.prepare(`INSERT INTO ${file}.events_fts (rowid,text) VALUES ((7 << 32) | ?,?)`).run(seq, String(seq))
    }
  }
  const [a] = await evidenceFor(db, 'local', 'job:one', now, true)
  expect(a.messages.map((m) => m.text).sort()).toEqual(['0', '1'])
  const [box] = await evidenceFor(db, 'local', 'job:one', now, false)
  expect(box.messages.map((m) => m.text)).toEqual(['1'])
})
