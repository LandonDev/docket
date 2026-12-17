import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { readJobs, recorded, replayJob } from '../src/main/server/eta/jobReplay'
import { jobAccuracy } from '../src/main/server/eta/accuracy'
import { replayRounds } from '../src/main/server/eta/rounds'
import { isWorking } from '../src/main/server/eta/track'

const at = Date.parse('2026-12-17T19:10:00Z')
const min = 60_000
const since = at - 7 * 86400000
const uri = (suffix: string) =>
  pathToFileURL('/srv/agents/temp-code-data/docket' + suffix + '.db').href + '?mode=ro'
const db = new DatabaseSync(uri(''), { readOnly: true })
db.prepare('ATTACH DATABASE ? AS cold').run(uri('-cold'))
db.exec('PRAGMA query_only=ON')
const runs = db
  .prepare(
    `SELECT session_id,started_at,ended_at,worked,cold FROM eta_runs r JOIN sessions s ON r.session_id=s.id
 WHERE r.family='gpt' AND r.type='implementation' AND ended_at BETWEEN ? AND ?`
  )
  .all(since, at) as {
  session_id: string
  started_at: number
  ended_at: number
  worked: number
  cold: number
}[]
const idle = runs.filter((r) => r.ended_at - r.started_at - r.worked > 30 * min)
console.log(runs.length, idle.length)
const boots = db
  .prepare('SELECT at FROM eta_boots WHERE at<=?')
  .all(at)
  .map((r) => Number(r.at))
const rounds = await replayRounds(db, new DatabaseSync(':memory:'), at, 7)
const totals = { limit: 0, slot: 0, restart: 0, answer: 0, review: 0, unknown: 0 }
type Cause = keyof typeof totals
let early = 0
const waits: { id: string; start: number; end: number; cause: Cause; until?: number }[] = []
for (const r of idle) {
  const events = db
    .prepare(
      `SELECT ts,payload, (SELECT ts FROM ${r.cold ? 'cold.' : ''}events p WHERE p.session_id=e.session_id AND p.seq<e.seq ORDER BY seq DESC LIMIT 1) prev
 FROM ${r.cold ? 'cold.' : ''}events e WHERE session_id=? AND ts BETWEEN ? AND ? AND substr(payload,1, instr(payload,',')-1) IN ('{"type":"status"','{"type":"error"','{"type":"question-request"','{"type":"question-resolved"','{"type":"notice"') ORDER BY seq`
    )
    .all(r.session_id, r.started_at, r.ended_at)
  let start = r.started_at,
    status = 'initial',
    reset: number | undefined,
    limited = false,
    question = false
  const spans = rounds
    .of(r.session_id, r.started_at, r.ended_at)
    .filter((x) => x.by === 'master' && x.how !== 'order')
  const gaps: { cause: Cause; ms: number }[] = []
  for (const row of events) {
    const e = JSON.parse(String(row.payload)),
      t = Number(row.ts)
    if (e.type === 'error' && (e.limit || ['quota', 'rate_limited'].includes(e.failure?.kind))) {
      limited = true
      reset = e.failure?.limit?.resetsAt ?? e.limit?.resetsAt
    }
    if (e.type === 'question-request') question = true
    if (e.type === 'question-resolved' && status !== 'waiting') question = false
    if (e.type !== 'status') continue
    const from = isWorking(status) ? Math.max(start, Number(row.prev) + 30 * min) : start
    const boot = boots.find((b) => b >= from && b <= t)
    const review = spans.some((x) => x.began_at < t && (x.ended_at ?? at) > from)
    if (t - from > min) {
      const cause: Cause = limited
        ? 'limit'
        : question
          ? 'answer'
          : status === 'queued'
            ? 'slot'
            : review
              ? 'review'
              : isWorking(status) && boot && t - boot < 5 * min
                ? 'restart'
                : 'unknown'
      gaps.push({ cause, ms: t - from })
      waits.push({ id: r.session_id, start: from, end: t, cause, until: reset })

      if (cause === 'slot' && t - from > 30 * min && from - r.started_at <= min) early++
    }
    start = t
    status = e.status
    if (isWorking(status)) {
      limited = false
      reset = undefined
      question = false
    }
  }
  totals[gaps.sort((a, b) => b.ms - a.ms)[0]?.cause ?? 'unknown']++
}
console.log(totals, { early })

// A resume proves work returned. A second stop or queue entry is no such proof.
// Include every provider with a recorded prediction, even outside the idle cohort.
const errors: number[] = []
const limits = db
  .prepare(
    `SELECT session_id,started_at,at,context FROM eta_observations
 WHERE batch=0 AND at BETWEEN ? AND ? AND context LIKE '%"limit"%' ORDER BY at`
  )
  .all(since, at)
const seen = new Set<string>()
for (const row of limits) {
  const limit = JSON.parse(String(row.context)).waits?.find(
    (w: { kind: string }) => w.kind === 'limit'
  )
  if (!limit?.until || !limit.ms) continue
  const key = [row.session_id, row.started_at, limit.until].join('/')
  if (seen.has(key)) continue
  seen.add(key)
  const end = db
    .prepare(
      `SELECT min(at) resumed FROM eta_observations WHERE batch=0 AND session_id=? AND started_at=? AND at>? AND at<=?
 AND json_extract(context,'$.status') IN ('running','starting','watching')`
    )
    .get(row.session_id, row.started_at, row.at, at)
  if (end?.resumed) errors.push(Math.abs(Number(end.resumed) - limit.until) / min)
}
errors.sort((a, b) => a - b)
console.log('Reset to resume', {
  n: errors.length,
  median: errors.length
    ? (errors[Math.floor(errors.length / 2)] + errors[Math.floor((errors.length - 1) / 2)]) / 2
    : null
})

const { traces } = readJobs(db, since, at)
const held = traces.filter(
  ({ job }) =>
    job.scope === 'lands' &&
    waits.some(
      (w) =>
        w.cause !== 'unknown' &&
        w.id === job.session_id &&
        w.start >= job.started_at &&
        w.end <= job.ended_at!
    )
)
const score = (rows: typeof traces, adjust = false) => {
  const results = rows.map((trace) =>
    replayJob(trace, (state) => {
      const base = recorded(state)
      if (!adjust || !base) return base
      // No hindsight: a boot, return or queue exit is not a known finish.
      const hold = waits.find(
        (w) => w.id === state.sessionId && w.start <= state.at && state.at < w.end && w.until
      )
      return hold?.until ? { ...base, left: Math.max(base.left, hold.until - state.at) } : base
    })
  )
  const group = jobAccuracy(results).find(
    (g) => g.scope === 'lands' && !g.family && !g.tier && !g.by && !g.turns
  )
  return { jobs: group?.jobs, last: group?.last?.miss }
}
console.log({
  all: score(traces.filter((t) => t.job.scope === 'lands')),
  held: score(held),
  withKnownFloors: score(held, true)
})
db.close()
