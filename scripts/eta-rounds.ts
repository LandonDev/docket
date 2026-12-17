/**
 * Run with node_modules/.bin/vite-node --config vitest.config.ts scripts/eta-rounds.ts --until 2026-12-17T19:00:00Z
 * Both logs open mode=ro. Only the host's first open can write the backfill.
 */
import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { replayRounds, type RoundRow } from '../src/main/server/eta/rounds'
import { whoOf } from '../src/main/server/eta/kinds'

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf('--' + name)
  return i < 0 ? fallback : process.argv[i + 1]
}
if (process.argv.includes('--write')) throw new Error('Only the host backfills its own store.')
const until = Date.parse(arg('until', new Date().toISOString()))
const days = Number(arg('days', '30'))
const day = 86_400_000
const since = until - days * day
const path = resolve(arg('db', '/srv/agents/temp-code-data/docket.db'))
const uri = (path: string) => pathToFileURL(path).href + '?mode=ro'
const db = new DatabaseSync(uri(path), { readOnly: true })
db.prepare('ATTACH DATABASE ? AS cold').run(uri(path.replace(/\.db$/, '-cold.db')))
db.exec('PRAGMA query_only=ON')
const memory = new DatabaseSync(':memory:')
const master = '674cced4-8fbd-42a8-b18c-4b29cfa6b9be'
type Run = { parent_id: null; turned: boolean; session_id: string; started_at: number; ended_at: number; worked: number; master_id: string | null; scope: string; type: string }
type Job = Run & { runs: number; closed: number }
// Load the job boundary rule before the costly scan. During parallel development
// --jobs can point at the same module in the job thread's checkout.
const modulePath = resolve(arg('jobs', 'src/main/server/eta/jobs.ts'))
const { jobsOf } = await import(/* @vite-ignore */ modulePath)
const runs: Run[] = []
const store = await replayRounds(db, memory, until, days, (m, started_at, ended_at, worked) => {
  if (m.parentId || m.isMaster || m.threadType !== 'implementation' || m.scope === 'work') return
  const who = whoOf(m)
  runs.push({ session_id: m.id, started_at, ended_at, worked, master_id: m.masterId ?? null, scope: m.masterId ? 'lands' : 'solo',
    ...who, parent_id: null, turned: true })
})
const landings = db.prepare("SELECT session_id, at FROM batch_timeline WHERE kind='landed' AND at BETWEEN ? AND ?").all(since, until)
const closes = db.prepare(`SELECT id AS session_id, updated_at AS at, 'archive' AS why FROM sessions WHERE archived=1 AND updated_at BETWEEN ? AND ?
  UNION SELECT session_id,ended_at,'batch' FROM eta_observations WHERE batch=1 AND ended_at BETWEEN ? AND ?`).all(since, until, since, until)
const jobs = jobsOf(runs, landings, closes, until) as Job[]
const totals = memory.prepare("SELECT count(*) AS n, sum(how='order') AS orders FROM eta_rounds").get()!
const pct = (n: number, total: number) => total ? (100 * n / total).toFixed(1) + '%' : '—'
const med = (ns: number[]) => {
  const a = ns.sort((x, y) => x - y)
  return a.length ? ((a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2).toFixed(1) : '—'
}
const records = jobs.map((j) => {
  const rs = store.of(j.session_id, j.started_at, j.ended_at ?? until).filter((r) => r.how !== 'order' && r.ended_at !== null)
  return { j, rs }
})
const samples = records.flatMap(({ j, rs }) => rs.map((r, i) => ({ j, r, again: i + 1 < rs.length })))
const by = (key: (r: RoundRow) => string) => {
  const groups = new Map<string, typeof samples>()
  for (const s of samples) {
    const k = key(s.r)
    const values = groups.get(k) ?? []
    values.push(s)
    groups.set(k, values)
  }
  for (const [k, ss] of [...groups].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))) {
    const count = new Set(ss.map((s) => s.j)).size
    const next = ss.filter((s) => s.again).length
    console.log(`| ${k} | ${count} | ${ss.length} | ${(ss.length/count).toFixed(2)} | ${ss.filter((s) => s.r.low !== null).length} | ${next} | ${pct(next, ss.length)} |`)
  }
}
const table = (title: string, key: (r: RoundRow) => string) => {
  console.log(`\n| ${title} | Jobs | Rounds | Per job | Scored | Another | Share |\n|---|---:|---:|---:|---:|---:|---:|`)
  by(key)
}
console.log('# Review rounds for implementation jobs\n')
console.log(`${days} days through ${new Date(until).toISOString()}. Read-only hot and cold logs. The replay found ${totals.n} rows including ${totals.orders ?? 0} orders across all thread types.`)
console.log(`\n${records.length} jobs had a completed build turn. ${records.filter((x) => x.rs.length).length} had a review. ${samples.filter((x) => x.r.low != null).length} of ${samples.length} completed rounds had a score (${pct(samples.filter((x) => x.r.low != null).length, samples.length)}). Another means a later completed round in that job by the cutoff. Orders do not count. Each row counts only jobs in that group.`)
table('Reviewer', (r) => r.by)
table('Opus / other / cap', (r) => [r.opus, r.sol, r.cap].map((n) => n ?? '—').join(' / '))
table('Lowest score', (r) => String(r.low ?? 'No score'))
table('Largest shortfall', (r) => r.gap === null ? 'Unknown' : r.gap <= 0 ? 'Met' : r.gap < 2 ? 'Under 2' : '2 or more')
table('Source and form', (r) => r.by + ' ' + r.how)
console.log("\n## Reading the record\n\n`roundsFor(db).of(sessionId, from, to)` returns `eta_rounds` in start order. Use the job's bounds from `eta_jobs`, drop `how = 'order'` and count from one. A failed round at the cap still has fixes. `live` reads an open round. `onRound` reports its start, result and end of fixes. The turn counter in `eta_runs.rounds` still counts reviewer spawn bursts.\n\nA thread's own reviewers share a round when they start within three minutes of one another. A new turn for the same reviewer starts another round. Status lines can mark passes and supply missing scores. The master can return a child to work after it rests. A reviewer's first message must name that child’s title or branch for its scores to count there. A plain order carries no review weight. During a landing, only the merge service’s review notice counts. Skips and red checks add no round.\n\n`scores.ts` reads the last 4,000 characters. A missing score stays null, even with a verdict. The widest shortfall is the largest pass mark minus its seat's score. Claude seats use the Opus mark and all others use Sol's. A brief can change the cap. Own reviews and fixes use the worked clock. Master and merge reviews use elapsed time for the wait and worked time for fixes.\n")
console.log('\n## Checks against the turn counts\n')
const weekEnd = Math.min(until, Date.parse('2026-12-17T18:45:00Z'))
const old = db.prepare(`SELECT r.session_id, r.started_at, r.ended_at, r.rounds, r.clean, s.master_id FROM eta_runs r JOIN sessions s ON s.id=r.session_id
  WHERE r.type='implementation' AND s.master_id IS NOT NULL AND r.started_at>=? AND r.ended_at<=? ORDER BY r.started_at`).all(weekEnd - 7 * day, until)
const week = old.filter((r) => Number(r.ended_at) <= weekEnd)
const ids = [...new Set(week.map((r) => String(r.session_id)))]
const one = ids.filter((id) => week.filter((x) => x.session_id === id).length === 1)
const own = (id: string) => {
  const run = week.find((r) => r.session_id === id)!
  return store.of(id, Number(run.started_at), Number(run.ended_at)).some((r) => r.by === 'own')
}
const bursts = one.filter((id) => week.some((r) => r.session_id === id && Number(r.rounds) > 0))
console.log(`In the seven days ending ${new Date(weekEnd).toISOString()}, ${ids.length} batch builds had a full turn in eta_runs. ${one.length} had one turn. The old counter saw reviewer bursts in ${bursts.length} of them. The replay found own rounds in ${bursts.filter(own).length} of those and ${one.filter(own).length} overall, including statuses and untyped delegates.`)
for (const date of ['2026-12-16', '2026-12-17']) {
  const start = Date.parse(date + 'T06:00:00Z')
  const dayTurns = old.filter((x) => x.master_id === master && Number(x.started_at) >= start && Number(x.started_at) < start + day)
  // Match the Dec 16 job baseline, including its requirement for an early forecast.
  const early = db.prepare("SELECT 1 FROM eta_history WHERE session_id=? AND kind='first' AND at BETWEEN ? AND ? LIMIT 1")
  const landed = db.prepare("SELECT 1 FROM batch_timeline WHERE session_id=? AND kind='landed' AND at BETWEEN ? AND ? LIMIT 1")
  const turns = dayTurns.filter((r) => date === '2026-12-17'
    ? dayTurns.some((t) => t.session_id === r.session_id && Number(t.started_at) >= start + 10.75 * 3600000 && Number(t.started_at) < start + 11.75 * 3600000)
    : Number(r.rounds) > 0 && old.filter((t) => t.session_id === r.session_id).length === 1 &&
      early.get(r.session_id, r.started_at, Number(r.started_at) + 300_000) && landed.get(r.session_id, r.started_at, until))
  const threads = [...new Set(turns.map((x) => String(x.session_id)))]
  const group = threads.map((id) => {
    const own = turns.filter((r) => r.session_id === id)
    return store.of(id, Number(own[0].started_at), Number(own.at(-1)!.ended_at))
  })
  const returns = group.map((rs) => rs.filter((r) => r.by === 'master' && r.how !== 'order' && r.ended_at !== r.fixed_at))
  const all = returns.flat()
  console.log(`\n### ${date} Central, master 674cced4\n\n${threads.length} threads, ${turns.length} recorded turns, ${turns.reduce((s,x) => s+Number(x.rounds),0)} old bursts. ${group.filter((rs) => rs.some((r) => r.by === 'own')).length} with own reviews. Medians were ${med(returns.map((rs) => rs.length))} master returns, ${med(all.map((r) => r.review_ms! / 60000))} min waiting and ${med(all.flatMap((r) => r.fix_ms === null ? [] : [r.fix_ms / 60000]))} min fixing.\n`)
  console.log(date === '2026-12-17' ? 'Builds launched 16:45–17:45 UTC. Combine a job with code is vZ70eemIxqib, Tab order and favourites, synced is nfljCgqd0rWD, and Build the real-data proof rig is QV5v2FmRzDbP. Silent passes are excluded from return counts.\n' : 'One-turn builds with a reviewer burst, a landing and a board forecast in the first five minutes.\n')
  console.log('| Thread | Turns | Own | Master | Orders | Merge |\n|---|---:|---:|---:|---:|---:|')
  threads.forEach((id, i) => {
    const rs = group[i]
    console.log(`| ${id} | ${turns.filter((r) => r.session_id === id).length} | ${rs.filter((r) => r.by === 'own').length} | ${returns[i].length} | ${rs.filter((r) => r.how === 'order').length} | ${rs.filter((r) => r.by === 'merge').length} |`)
  })
}
console.log('\nThe replay uses the master’s stored rule where one survives and the batch default otherwise. A brief can override the cap. Earlier rule changes can skew the gap.')
if (!samples.some(({ r }) => r.by === 'merge')) console.log('No merge review appeared in this sample. The tests cover all merge outcomes.')
console.log(`\nReproduce from the project root with\n\n    NODE_ENV=test .temp-code/bin/heavy node_modules/.bin/vite-node --config vitest.config.ts scripts/eta-rounds.ts --days ${days} --until ${new Date(until).toISOString()}`)
memory.close()
db.close()
