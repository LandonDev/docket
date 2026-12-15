// bun scripts/eta-phase-replay.ts /path/to/docket.db [end UTC]
// Both databases are read-only. Only aggregates leave the process. The
// baseline is the frozen seed, with no samples from later live runs.
import { Database } from 'bun:sqlite'
import { Model, type Stats } from '../src/main/server/eta/model'
import { TRACK_PAYLOAD_SQL, TRACK_ROWS_SQL } from '../src/main/server/eta/host'
import { runsOf, scoreThread, type Trace } from '../src/main/server/eta/replay'
import { remainingKey, type Blend } from '../src/main/server/eta/work'
import seed from '../src/main/server/eta/seed.json'

const end = Date.parse(process.argv[3] ?? '2026-12-15T18:41:00Z')
const db = new Database(process.argv[2], { readonly: true })
const cold = new Database(process.argv[2].replace(/\.db$/, '-cold.db'), { readonly: true })
const rows = [db, cold].map((d) => d.query(`SELECT ts, ${TRACK_PAYLOAD_SQL.replaceAll('{events}', 'events')} AS payload FROM events WHERE session_id = ? AND ts <= ? AND json_valid(payload) AND (${TRACK_ROWS_SQL}) ORDER BY seq`))
const runs = db.query(`SELECT r.*, s.cold, s.master_id, s.parent_id, s.agent_type FROM eta_runs r JOIN sessions s ON s.id=r.session_id
  WHERE r.ended_at BETWEEN ? AND ? AND r.first AND r.clean AND r.worked >= 300000 AND (r.type='implementation' OR r.type LIKE 'agent-%')
  ORDER BY r.started_at`).all(end - 7 * 86400000, end)
const reviewers = db.query("SELECT created_at FROM sessions WHERE parent_id=? AND agent_type='reviewer' ORDER BY created_at")
const file = seed as unknown as { stats: Stats; blend: Blend; subBlend: Blend }
const base = new Model(file.stats)
const trial = new Model(file.stats)
const pending: { at: number; key: string; value: number }[] = []
const results = []
for (const r of runs as any[]) {
  if (r.tier?.startsWith('persistent/')) continue
  const [reasoning, model] = (r.tier ?? '/').split('/')
  const trace: Trace = {
    id: r.session_id, masterId: r.master_id, parentId: r.parent_id, agentType: r.agent_type, words: r.words,
    type: r.type, model, reasoning, provider: r.harness, createdAt: r.started_at,
    reviews: reviewers.all(r.session_id).map((x: any) => [x.created_at, 0]),
    events: rows[Number(!!r.cold)].all(r.session_id, r.ended_at).map((x: any) => [x.ts, JSON.parse(x.payload)])
  }
  const fact = runsOf(trace).facts.find((f) => f.fact === 'run' && f.at === r.ended_at && f.startedAt === r.started_at)
  if (!fact || fact.fact !== 'run' || !fact.clean || !fact.turned || Math.abs(fact.took - r.worked) > 60000) continue
  // No finish of an overlapping run can enter this run's predictions.
  while (pending.length && pending[0].at < r.started_at) {
    const p = pending.shift()!
    trial.add(p.key, p.value)
  }
  const score = (m: Model) => scoreThread(trace, m, r.parent_id ? file.subBlend : file.blend, undefined, [], m === base).shots
  const before = score(base)
  const after = score(trial)
  if (before.length !== 3 || after.length !== 3) continue
  results.push({ r, before, after, resume: fact.milestones?.some(m => m.kind === 'resume') })
  if (!r.parent_id) {
    for (const mark of fact.milestones ?? []) if (mark.worked < fact.took) {
      pending.push({ at: r.ended_at, key: remainingKey(mark, r.family), value: Math.max(5000, fact.took - mark.worked) })
    }
    pending.sort((a, b) => a.at - b.at)
  }
}
function median(xs: number[]) {
  xs.sort((a,b) => a-b)
  return xs.length ? ((xs[Math.floor(xs.length/2)] + xs[Math.floor((xs.length-1)/2)]) / 2).toFixed(2) : '—'
}
function group(label: string, xs: typeof results) {
  const changed = xs.filter(x => x.before.some((s,i) => Math.abs(s.said - x.after[i].said) > 1))
  console.log(label, xs.length, 'changed', changed.length, 'masters', new Set(xs.map(x => x.r.master_id)).size)
  for (const key of ['before','after'] as const) console.log(key, ...[0,1,2].map(i => {
    const shots = xs.map(x => x[key][i])
    return median(shots.map(s => Math.abs(s.truth - s.said) / 60000)) + 'm/' +
      median(shots.map(s => 100 * Math.abs(s.point - (s.total - s.truth)/(s.total - s.truth + s.said)))) + 'pt'
  }))
}
const builds = results.filter(x => !x.r.parent_id)
const astra = builds.filter(x => x.r.tier?.endsWith('-astra'))
group('Build', builds)
group('Astra', astra)
group('Astra ≤1 review', astra.filter(x => x.r.rounds <= 1))
group('Astra multiple', astra.filter(x => x.r.rounds > 1))
group('Astra short', astra.filter(x => x.r.worked < 20*60000))
group('Resumed', builds.filter(x => x.resume))
group('Multiple reviews', builds.filter(x => x.r.rounds > 1))
group('Subagents', results.filter(x => x.r.parent_id))
group('Reviewers', results.filter(x => x.r.agent_type === 'reviewer'))
group('Later builds', builds.filter(x => x.r.started_at >= end - 3*86400000))
