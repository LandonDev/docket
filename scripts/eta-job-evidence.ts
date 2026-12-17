/** Add dated inputs to the job fixture. Run with vite-node (node:sqlite). No message text leaves the fold. */
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { replayRounds } from '../src/main/server/eta/rounds'
import { foldTrack, newTrack, reviewAsk } from '../src/main/server/eta/track'
import { stageOf } from '../src/main/server/eta/staged'
import { capIn } from '../src/main/server/eta/scores'
import { DEFAULT_STANDING } from '../src/shared/standingRules'
import { jobsOf, type Landing, type JobRun } from '../src/main/server/eta/jobs'
import { whoOf } from '../src/main/server/eta/kinds'
import type { JobTrace } from '../src/main/server/eta/jobReplay'

const path = new URL('../src/main/server/eta/jobReplay.fixture.json.gz', import.meta.url)
const fixture: { at: number; days: number; traces: JobTrace[] } = JSON.parse(
  gunzipSync(readFileSync(path)).toString()
)
const file = process.env.ETA_DB ?? '/srv/agents/temp-code-data/docket.db'
const uri = (s: string) => pathToFileURL(s).href + '?mode=ro'
const db = new DatabaseSync(uri(file), { readOnly: true })
db.prepare('ATTACH DATABASE ? AS cold').run(uri(file.replace(/\.db$/, '-cold.db')))
db.exec('PRAGMA query_only=ON')
const memory = new DatabaseSync(':memory:')
const runs: JobRun[] = []
const cutoff = fixture.at - 7 * 86400000
const rounds = await replayRounds(
  db,
  memory,
  fixture.at,
  fixture.days,
  (m, started_at, ended_at, worked) => {
    if (
      m.parentId ||
      m.isMaster ||
      m.threadType !== 'implementation' ||
      m.scope === 'work' ||
      ended_at > cutoff
    )
      return
    const { family, type, tier, harness } = whoOf(m)
    runs.push({
      session_id: m.id,
      master_id: m.masterId ?? null,
      parent_id: null,
      scope: m.masterId ? 'lands' : 'solo',
      type,
      family,
      tier: tier ?? null,
      harness: harness ?? null,
      started_at,
      ended_at,
      worked,
      turned: true
    })
  }
)
const meta = db.prepare(`SELECT s.cold, s.project_id, s.workspace_id,
  CASE WHEN json_valid(m.thread_rules) THEN json_extract(m.thread_rules,'$.standing.review.rounds') END AS cap
  FROM sessions s LEFT JOIN sessions m ON m.id=s.master_id WHERE s.id=?`)
for (const trace of fixture.traces) {
  const j = trace.job
  if (j.scope !== 'lands') continue
  const m = meta.get(j.session_id)
  if (!m) continue
  trace.project = String(m.project_id ?? m.workspace_id ?? 'unknown')
  trace.cap = Number(m.cap ?? DEFAULT_STANDING.review.rounds)
  trace.rounds = rounds
    .of(j.session_id, j.started_at, j.ended_at!)
    .filter((r) => r.how !== 'order')
    .map(({ by, began_at, ended_at, fixed_at, review_ms, fix_ms, low, gap, passed }) => ({
      by,
      began_at,
      ended_at,
      fixed_at,
      review_ms,
      fix_ms,
      low,
      gap,
      passed
    }))
  trace.reviews = trace.rounds.map((r) => r.by)
  const t = newTrack()
  let asks = false
  trace.words = Number(
    db
      .prepare('SELECT words FROM eta_runs WHERE session_id=? AND started_at=?')
      .get(j.session_id, j.started_at)?.words ?? 1
  )
  trace.inputs = []
  const table = m.cold ? 'cold.events' : 'events'
  for (const row of db
    .prepare(
      `SELECT ts,CASE WHEN substr(payload,1,17)='{"type":"tool-res'
    THEN json_object('type','tool-result','callId',json_extract(payload,'$.callId'),'output',substr(json_extract(payload,'$.output'),1,40))
    ELSE payload END AS payload FROM ${table} WHERE session_id=? AND ts BETWEEN ? AND ?
    AND substr(payload,1,17) IN ('{"type":"user-tex','{"type":"status",','{"type":"turn-com','{"type":"tool-cal','{"type":"tool-res')
    AND json_valid(payload) AND (json_extract(payload,'$.type') != 'tool-call' OR
    (json_extract(payload,'$.partial') IS NULL AND (json_extract(payload,'$.name') IN ('TodoWrite','TaskCreate','TaskUpdate','update_plan') OR json_extract(payload,'$.name') LIKE '%merge_branch'))) ORDER BY seq`
    )
    .iterate(j.session_id, j.started_at, j.ended_at!)) {
    const e = JSON.parse(String(row.payload))
    const at = Number(row.ts)
    if (e.type === 'user-text') asks ||= reviewAsk({ text: e.text }).asks
    const landed = e.type === 'tool-result' && t.landing?.callId === e.callId
    foldTrack(t, e, at)
    if (e.type === 'user-text' && at === j.started_at) trace.cap = capIn(e.text ?? '') ?? trace.cap
    if (!t.run || (!landed && e.type !== 'tool-call' && e.type !== 'user-text')) continue
    const stages = stageOf(t.steps)
    trace.inputs.push({
      at,
      asks,
      landing: !!t.landing,
      steps: t.steps.map(({ kind, status, began, took, est }, i) => ({
        name: stages[i] === 'review' && kind !== 'review' ? 'findings' : '',
        kind,
        status,
        began,
        took,
        est
      }))
    })
  }
}
// Include earlier completed turns even if they have no surviving board forecasts.
const landed = db
  .prepare("SELECT session_id, at FROM batch_timeline WHERE kind='landed' AND at BETWEEN ? AND ?")
  .all(fixture.at - fixture.days * 86400000, cutoff)
const training = jobsOf(runs, landed as unknown as Landing[], [], cutoff).flatMap((j) => {
  const end = j.ended_at ?? cutoff
  const rs = rounds
    .of(j.session_id, j.started_at, end)
    .filter((r) => r.how !== 'order' && r.ended_at !== null && r.ended_at <= end)
  if (!rs.length) return []
  const m = meta.get(j.session_id)
  return [
    {
      type: j.type,
      family: j.family,
      tier: j.tier,
      project: String(m?.project_id ?? m?.workspace_id ?? 'unknown'),
      rounds: rs.map(({ by, review_ms, fix_ms, fixed_at, low, gap, passed }) => ({
        by,
        review_ms,
        fix_ms: fixed_at && fixed_at <= end ? fix_ms : null,
        low,
        gap,
        passed
      }))
    }
  ]
})
console.log(training.length, 'reviewed jobs before cutoff')
writeFileSync(path, gzipSync(JSON.stringify({ ...fixture, training })))
memory.close()
db.close()
