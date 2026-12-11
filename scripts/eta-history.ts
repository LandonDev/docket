/**
 * The history the estimator learns from (docs/agents/etas.md "History"):
 * every finished root thread of this host's database as the few rows the
 * ETA fold reads (src/main/server/eta/track.ts), one line of JSON a thread.
 *
 * Read only (`readonly: true`, both files), and by session id alone: the
 * events table is never scanned across threads. A row's text never leaves
 * the database: a message is its length and three facts about reviews
 * (track.ts REVIEW_ASK_SQL), a tool result its first 40 characters (a TaskCreate result
 * names its "#N" there), a status line its first 80.
 *
 * Run:  bun scripts/eta-history.ts [--db <docket.db>] [--out <traces.jsonl>] [--limit N] [--subagents]
 * Then: bun scripts/eta-replay.ts --traces <traces.jsonl> [--subagents <sub-traces.jsonl>] [--write]
 *
 * `--subagents` reads the finished subagents instead (every session with a
 * parent, at any depth), the same rows of each: its type is its role
 * (`agent-explorer`, kinds.ts `whoOf`), and `parentId` says it is one.
 */
import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { REVIEW_ASK_SQL, prevWorkSql } from '../src/main/server/eta/track'

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

const dbPath = arg('db', '/srv/agents/temp-code-data/docket.db')
const coldPath = dbPath.replace(/\.db$/, '-cold.db')
const subagents = process.argv.includes('--subagents')
const outPath = arg('out', subagents ? '/srv/agents/tmp/t2-eta/sub-traces.jsonl' : '/srv/agents/tmp/t2-eta/traces.jsonl')
const limit = Number(arg('limit', '0'))

const rowsSql = (table: string): string => `SELECT seq, ts,
  CASE json_extract(payload, '$.type')
    WHEN 'tool-result' THEN json_object('type', 'tool-result', 'callId', json_extract(payload, '$.callId'), 'output', substr(json_extract(payload, '$.output'), 1, 40))
    WHEN 'user-text' THEN json_object('type', 'user-text', 'newPass', json_extract(payload, '$.newPass'), 'by', json_extract(payload, '$.by.kind'), 'chars', length(json_extract(payload, '$.text')),
      'asks', ${REVIEW_ASK_SQL.asks}, 'noLimit', ${REVIEW_ASK_SQL.noLimit}, 'capped', ${REVIEW_ASK_SQL.capped})
    WHEN 'status-update' THEN json_object('type', 'status-update', 'line', substr(json_extract(payload, '$.line'), 1, 80))
    WHEN 'turn-complete' THEN '{"type":"turn-complete"}'
    WHEN 'status' THEN json_set(payload, '$.prev', ${prevWorkSql(table)})
    ELSE payload
  END AS payload
FROM ${table}
WHERE session_id = ? AND json_valid(payload) AND (
  json_extract(payload, '$.type') IN ('status', 'turn-complete', 'user-text', 'status-update', 'agent-spawned', 'tool-result')
  OR (json_extract(payload, '$.type') = 'tool-call' AND json_extract(payload, '$.partial') IS NULL AND json_extract(payload, '$.parentCallId') IS NULL
      AND (json_extract(payload, '$.name') IN ('TodoWrite', 'update_plan', 'TaskCreate', 'TaskUpdate') OR json_extract(payload, '$.name') LIKE '%merge_branch'))
)
ORDER BY seq`

interface SessionRow {
  id: string
  provider: string
  model: string
  reasoning: string
  thread_type: string | null
  status: string
  cold: number
  created_at: number
  master_id: string | null
  after_id: string | null
  is_master: number
  plan_path: string | null
  context_1m: number
  parent_id: string | null
  agent_type: string | null
}

const hot = new Database(dbPath, { readonly: true })
const cold = existsSync(coldPath) ? new Database(coldPath, { readonly: true }) : null
const sessions = hot
  .query(
    `SELECT id, provider, model, reasoning, thread_type, status, cold, created_at, master_id, after_id, is_master, plan_path, context_1m, parent_id, agent_type FROM sessions
     WHERE ${subagents ? `parent_id IS NOT NULL` : `parent_id IS NULL AND thread_type IN ('implementation', 'planning', 'research', 'chat', 'prototype', 'project-plan')`}
       AND status IN ('idle', 'done') ORDER BY created_at${limit ? ` LIMIT ${limit}` : ''}`
  )
  .all() as SessionRow[]
/** Which words asked each thread for its minutes, where the host noted it (host.ts `eta_words`): a thread with no row was asked with the first. */
const wordsOf = new Map<string, { words: number; at: number }>()
try {
  for (const r of hot.query(`SELECT session_id, words, at FROM eta_words`).all() as { session_id: string; words: number; at: number }[]) wordsOf.set(r.session_id, r)
} catch {
  // A database from before the table: every thread was asked with the first words.
}
const reviewers = hot.query(`SELECT created_at, updated_at FROM sessions WHERE parent_id = ? AND agent_type = 'reviewer' ORDER BY created_at`)
const rowsOf = { hot: hot.query(rowsSql('events')), cold: cold?.query(rowsSql('events')) ?? null }

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, '')
let written = 0
const started = Date.now()
for (const [n, s] of sessions.entries()) {
  const rows = ((s.cold ? rowsOf.cold : rowsOf.hot)?.all(s.id) ?? []) as { seq: number; ts: number; payload: string }[]
  // Only the tool results a TaskCreate or a merge_branch call waits for are kept.
  const wanted = new Set<string>()
  const events: [number, unknown][] = []
  for (const row of rows) {
    let e: { type: string; callId?: string; name?: string }
    try {
      e = JSON.parse(row.payload)
    } catch {
      continue
    }
    if (e.type === 'tool-call' && e.callId && (e.name === 'TaskCreate' || e.name?.endsWith('merge_branch'))) wanted.add(e.callId)
    if (e.type === 'tool-result' && !(e.callId && wanted.has(e.callId))) continue
    events.push([row.ts, e])
  }
  if (!events.some(([, e]) => (e as { type: string }).type === 'turn-complete')) continue
  const reviews = (reviewers.all(s.id) as { created_at: number; updated_at: number }[]).map((r) => [r.created_at, r.updated_at - r.created_at])
  appendFileSync(
    outPath,
    `${JSON.stringify({
      id: s.id,
      provider: s.provider,
      model: s.model,
      reasoning: s.reasoning,
      type: s.thread_type,
      ...(s.parent_id ? { parentId: s.parent_id, agentType: s.agent_type ?? 'implementer' } : {}),
      batch: !!s.master_id,
      masterId: s.master_id,
      after: s.after_id,
      master: !!s.is_master,
      plan: !!s.plan_path,
      ctx1m: !!s.context_1m,
      ...(wordsOf.has(s.id) ? { words: wordsOf.get(s.id)!.words, wordsAt: wordsOf.get(s.id)!.at } : {}),
      createdAt: s.created_at,
      reviews,
      events
    })}\n`
  )
  written++
  if (n % 200 === 0) console.log(`${n}/${sessions.length} threads read, ${written} kept, ${Math.round((Date.now() - started) / 1000)}s`)
}
console.log(`done: ${written} threads → ${outPath} in ${Math.round((Date.now() - started) / 1000)}s`)
