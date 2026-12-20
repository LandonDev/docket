/**
 * bun scripts/playbook-learning-proof.ts /path/to/docket.db
 * Read both files in mode=ro. In memory, copy just what this slice counts. Never print ids, names or messages.
 */
import { strict as assert } from 'node:assert'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Ledger } from '../src/main/server/playbook/ledger'
import { PlaybookSuggestions } from '../src/main/server/playbook/suggestions'
import { storeWorkspaceKeys } from '../src/main/server/workspaceKeys'
import { allLinks } from '../src/main/server/work/links/rows'
import { readPage } from '../src/shared/playbook/page'
import type { KeyRow } from '../src/shared/workspaceKey'

const file = process.argv[2]
if (!file?.endsWith('.db')) throw new Error('Pass the path to the host database.')
const host = JSON.parse(readFileSync(join(dirname(file), 'environment.json'), 'utf8')).id
const db = new DatabaseSync(':memory:')
const now = Date.now()
const day = 86_400_000
db.prepare('ATTACH DATABASE ? AS hot').run(pathToFileURL(file).href + '?mode=ro')
db.prepare('ATTACH DATABASE ? AS archive').run(pathToFileURL(file.replace(/\.db$/, '-cold.db')).href + '?mode=ro')
db.exec(`
  BEGIN;
  CREATE TABLE sessions AS SELECT id, workspace_id, project_id, scope, link_from, thread_type, parent_id, master_id,
    is_master, plan_thread_id, created_at, provider, context_1m, thread_rules FROM hot.sessions WHERE parent_id IS NULL;
  CREATE UNIQUE INDEX by_id ON sessions(id);
  CREATE INDEX by_master ON sessions(master_id);
  CREATE TABLE projects AS SELECT id,workspace_id FROM hot.projects;
  CREATE TABLE settings AS SELECT key,value FROM hot.settings WHERE key LIKE 'batch:%' OR key LIKE 'playbook%';
  CREATE TABLE eta_jobs AS SELECT * FROM hot.eta_jobs WHERE closed=1;
  CREATE TABLE events(session_id TEXT,seq INTEGER,ts INTEGER,payload TEXT,PRIMARY KEY(session_id,seq));
  CREATE TABLE turn_index AS SELECT * FROM hot.turn_index WHERE ready=1;
  CREATE VIRTUAL TABLE events_fts USING fts5(text);
  CREATE TABLE work_links_rows AS SELECT * FROM hot.work_links_rows;
`)
for (const table of ['work_folded_jobs', 'his_changes']) {
  if (db.prepare('SELECT 1 FROM hot.sqlite_master WHERE name=?').get(table)) db.exec(`CREATE TABLE ${table} AS SELECT * FROM hot.${table}`)
}
const rows = db.prepare('SELECT id,kind,sector,link_id AS linkId,created_at AS createdAt FROM hot.workspaces').all() as unknown as KeyRow[]
const keys = storeWorkspaceKeys(
  {
    listWorkspaces: () => rows,
    getProject: (id) =>
      db.prepare('SELECT workspace_id AS workspaceId FROM projects WHERE id=?').get(id) as { workspaceId: string } | undefined
  },
  host,
  () => allLinks(db)
).sweep()
const keyOf = (id: string) => {
  const s = db.prepare('SELECT workspace_id AS workspaceId,project_id AS projectId,scope,link_from FROM sessions WHERE id=?').get(id)
  return s ? keys({ ...s, linkFrom: s.link_from ? JSON.parse(String(s.link_from)) : null }) : undefined
}
const ledger = new Ledger(db, { environmentId: host, keyOf })
const filled = ledger.fillNow(now - 90 * day, now)
const busiest = db
  .prepare(
    `SELECT coalesce(p.workspace_id,s.workspace_id) AS ws, COUNT(*) AS jobs
  FROM batch_ledger l JOIN sessions s ON s.id=l.master_id LEFT JOIN projects p ON p.id=s.project_id
  WHERE s.is_master AND s.master_id IS NULL GROUP BY ws ORDER BY jobs DESC LIMIT 2`
  )
  .all() as { ws: string; jobs: number }[]
for (const { ws } of busiest) {
  const masters = db
    .prepare(
      `SELECT DISTINCT s.id,t.ordinal FROM sessions s JOIN turn_index t ON s.id=t.session_id
    JOIN batch_ledger l ON l.master_id=s.id LEFT JOIN projects p ON p.id=s.project_id
    WHERE coalesce(p.workspace_id,s.workspace_id)=? AND s.master_id IS NULL`
    )
    .all(ws)
  for (const { id, ordinal } of masters) {
    for (const file of ['hot', 'archive']) {
      db.prepare(
        `INSERT OR IGNORE INTO events SELECT e.session_id,e.seq,e.ts,e.payload FROM ${file}.events_fts f
        CROSS JOIN ${file}.events e ON e.session_id=? AND e.seq=(f.rowid & 4294967295)
        WHERE f.rowid BETWEEN (? << 32) AND ((? << 32) | 4294967295) AND json_extract(e.payload,'$.type')='user-text'`
      ).run(id, ordinal, ordinal)
    }
    db.prepare(
      "INSERT INTO events_fts(rowid,text) SELECT (? << 32) | seq,json_extract(payload,'$.text') FROM events WHERE session_id=?"
    ).run(ordinal, id)
  }
}
db.exec('COMMIT')
const pages = {
  getPlaybook: (id: string | null) => {
    const row = db.prepare('SELECT value FROM settings WHERE key=?').get(id ? 'playbook:' + id : 'playbook')
    return row ? readPage(JSON.parse(String(row.value))) : null
  },
  setPlaybook: () => {
    throw new Error('A read wrote the page.')
  }
}
const service = new PlaybookSuggestions(
  db,
  pages,
  (workspaceId) => keys({ workspaceId }),
  () => now
)
console.log('Jobs copied', filled)
for (const [index, { ws, jobs }] of busiest.entries()) {
  const start = performance.now()
  const { suggestions } = await service.handle(
    { id: 'proof', method: 'playbook.suggestions.list', params: { workspaceId: ws } },
    { kind: 'remote', keyId: 'proof', name: 'proof', audience: 'client', caps: ['admin'] },
    { desktop: false, peer: false },
    { forwardSuggestion: async () => null }
  )
  console.log('Workspace', index + 1, 'jobs', jobs, 'read ms', Math.round(performance.now() - start))
  // A separate count directly from the original job rows. No proposal or ledger row supplies a count or a batch id.
  const sourceRows = db
    .prepare(
      `SELECT t.master_id AS batch, j.tier, t.context_1m
    FROM eta_jobs j JOIN sessions t ON t.id=j.session_id JOIN sessions m ON t.master_id=m.id
    LEFT JOIN projects p ON p.id=m.project_id
    WHERE coalesce(p.workspace_id,m.workspace_id)=? AND m.is_master AND m.master_id IS NULL AND t.is_master=0
    AND j.harness='claude' AND j.ended_at BETWEEN ? AND ?
    AND j.started_at=(SELECT MIN(j2.started_at) FROM eta_jobs j2 WHERE j2.session_id=j.session_id AND j2.ended_at BETWEEN ? AND ?)`
    )
    .all(ws, now - 60 * day, now, now - 60 * day, now)
  const matched = sourceRows.filter((r) => String(r.tier).startsWith('high/') && r.context_1m === 1)
  for (const { source, evidence } of suggestions) {
    console.log(source, evidence.count, 'in', evidence.masterIds.length, 'batches')
    if (source !== 'effort') {
      console.log('Needs a separate check against the source rows.')
      process.exitCode = 1
      continue
    }
    const ids = new Set(matched.map((r) => r.batch))
    assert(evidence.count === matched.length && evidence.text.includes(`${matched.length} of ${sourceRows.length} Claude threads`))
    assert(ids.size === evidence.masterIds.length && evidence.masterIds.every((id) => ids.has(id)))
    console.log('Verified', matched.length, 'of', sourceRows.length, 'and all supporting batch ids.')
  }
}
db.close()
