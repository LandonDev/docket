import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { EtaReportResultSchema, EtaReportSchema } from '@shared/contract-eta'
import { reportTable } from '@shared/etaReportTable'
import { reportWords } from '@shared/etaReportWords'
import { jobAccuracy } from './accuracy'
import { readJobs, replayJob, type JobTrace } from './jobReplay'
import { Jobs, jobsOf, type JobRun } from './jobs'
import { etaReport } from './report'

const m = 60_000
const run = (start: number): JobRun => ({
  session_id: 's',
  scope: 'lands',
  started_at: start * m,
  ended_at: (start + 30) * m,
  worked: 30 * m,
  turned: true,
  family: 'opus',
  tier: 'high',
  type: 'implementation',
  harness: 'claude',
  parent_id: null,
  master_id: 'm'
})
const runs = [run(0), run(70)]
const job = jobsOf(runs, [{ session_id: 's', at: 100 * m }], [])[0]
const trace: JobTrace = {
  job,
  runs,
  rows: [
    { kind: 'sample', at: 0, started: 0, eta: 20 * m, pct: 0, worked: 0 },
    { kind: 'sample', at: 25 * m, started: 0, eta: 40 * m, pct: 70, worked: 25 * m },
    { kind: 'first', at: 70 * m, started: 0, eta: 110 * m, pct: 30, worked: null },
    { kind: 'move', at: 93 * m, started: 0, eta: 97 * m, pct: 90, worked: null }
  ]
}
it('scores the wall span through a silent gap and keeps the final forecast apart from 75%', () => {
  const result = replayJob(trace)
  expect(result.source).toBe('observations')
  expect(result.record.silent).toBe(40 * m)
  expect(jobAccuracy([result])).toMatchObject([
    {
      jobs: 1,
      ratio: 0.2,
      silent: 0.4,
      first: { miss: 80, withinTen: 0, onTime: 0 },
      quarter: { miss: 60 },
      half: { miss: 50 },
      threeQuarter: { miss: 10, withinTen: 1, onTime: 1 },
      last: { miss: 3, onTime: 0 }
    }
  ])
  expect(result.progress[0].miss).toBeCloseTo(70 - (100 * 25) / 60)
})
it('lets a new forecaster speak between turns without leaking the end', () => {
  const result = replayJob(trace, (state) => {
    expect(state).not.toHaveProperty('ended_at')
    return { left: state.between ? 70 * m : 0, percent: 50 }
  })
  expect(result.forecasts.half).toBe(100 * m)
  expect(result.record.silent).toBe(0)
  expect(jobAccuracy([result])[0].percent).toBe(0)
})
it('requires five jobs per detail, switches to review counts and omits missing openings', () => {
  const five = Array.from({ length: 5 }, () => replayJob(trace))
  expect(jobAccuracy(five)).toMatchObject([{ jobs: 5 }, { family: 'opus', tier: 'high' }, { turns: 2 }])
  expect(jobAccuracy(five.map((r) => ({ ...r, reviews: ['master', 'master'] })))[2]).toMatchObject({ by: 'master', rounds: 2 })
  expect(jobAccuracy([replayJob({ ...trace, rows: trace.rows.slice(2) })])).toEqual([])
})

function past() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE sessions(id PRIMARY KEY, master_id, parent_id, is_master, scope, archived, updated_at, implementation_id, created_at);
    CREATE TABLE eta_runs(id INTEGER PRIMARY KEY, session_id, started_at, ended_at, worked, family, tier, type, harness, clean, words, said, level, first);
    CREATE TABLE eta_history(id INTEGER PRIMARY KEY, session_id, at, eta, pct, kind);
    CREATE TABLE eta_landed(session_id, turn);
    CREATE TABLE batch_timeline(session_id, at, kind);
    CREATE TABLE eta_observations(id INTEGER PRIMARY KEY, session_id, started_at, ended_at, at, eta, batch, shown, worked, total);
    INSERT INTO sessions VALUES ('s','m',NULL,0,NULL,1,120,NULL,0), ('lost','m',NULL,0,NULL,1,110,NULL,0);
    INSERT INTO eta_runs VALUES (1,'s',5,30,25,'gpt','high','implementation','codex',1,3,NULL,NULL,1),
      (2,'s',70,110,40,'gpt','high','implementation','codex',1,3,NULL,NULL,0),
      (3,'lost',5,90,85,'gpt','high','implementation','codex',1,3,NULL,NULL,1);
    INSERT INTO eta_history VALUES (1,'s',72,111,10,'first'),(2,'s',110,NULL,NULL,'finish');
    INSERT INTO eta_observations VALUES (1,'s',5,30,6,24,0,1,1,25);
    INSERT INTO batch_timeline VALUES ('s',100,'landed');
    INSERT INTO eta_landed VALUES ('s',1), ('lost',0);
  `)
  return db
}
it('backfills in the background, counts untimed landings and gives Settings and the CLI the same job and turn', async () => {
  const db = past()
  const before = readJobs(db, 0, 150)
  expect(before).toMatchObject({ untimed: 1, abandoned: 1 })
  expect(before.traces).toHaveLength(1)
  const store = new Jobs(db, () => 150)
  await new Promise((resolve) => setImmediate(resolve))
  expect(store.jobAt('s', 40)).toMatchObject({ first_eta: 24, runs: 2, end: 'landed', silent: 43, backfilled: 1 })
  expect(readJobs(db, 0, 150).traces.map((t) => replayJob(t).forecasts)).toEqual(before.traces.map((t) => replayJob(t).forecasts))
  db.exec(`CREATE TABLE eta_rounds(session_id, began_at, "by", how);
    INSERT INTO eta_rounds VALUES ('s',30,'master','order'),('s',32,'master','reviewer'),('s',108,'merge','merge')`)
  expect(readJobs(db, 0, 150).traces[0].reviews).toEqual(['master'])
  const report = EtaReportSchema.parse(etaReport(db, 150, 30))
  expect(report.jobs?.[0]).toMatchObject({ scope: 'lands', jobs: 1, first: { miss: 76 / m } })
  db.exec('DELETE FROM eta_observations')
  expect(etaReport(db, 150, 30).jobs).toEqual(report.jobs)
  expect(report.board?.runs).toBe(1)
  expect(report.baseline?.days).toBe(30)
  const phone = EtaReportResultSchema.parse({ reports: [report] }).reports[0]
  expect(phone.board).toEqual(report.board)
  expect(phone).not.toHaveProperty('jobs')
  const table = reportTable([report])
  expect(table.sections.slice(0, 2).map((s) => s.title)).toEqual(['Jobs', 'Turns'])
  expect(table.sections[0].groups[0].rows.map((r) => r.label)).toContain('Time without a forecast')
  expect(reportWords(report)[0]).toContain('Jobs')
  expect(reportWords(report)).toContain('Turns')
  db.close()
})

it('keeps later scores, fixes and master returns out of earlier readings',async()=>{
 const {visibleRounds}=await import('./jobTrial')
 const row={by:'own' as const,began_at:1,ended_at:3,fixed_at:6,review_ms:2,fix_ms:3,passed:0,low:7,gap:2}
 const rows=[row,{...row,by:'master' as const}]
 expect(visibleRounds(rows,0)).toEqual([])
 expect(visibleRounds(rows,2)).toEqual([{...row,ended_at:null,fixed_at:null,review_ms:null,fix_ms:null,passed:null,low:null,gap:null}])
 expect(visibleRounds(rows,3)).toEqual(rows.map(r=>({...r,fixed_at:null,fix_ms:null})))
 expect(visibleRounds(rows,6)).toEqual(rows)
})

it('keeps the same review start and worked clock across board samples at rest', () => {
  const seen: number[] = []
  const timed: JobTrace = {
    ...trace,
    rows: [...trace.rows, { kind: 'sample', at: 45 * m, started: 0, worked: null, eta: 95 * m, pct: 50 }]
  }
  const result = replayJob(timed, s => {
    if (s.between) {
      seen.push(s.betweenSince!)
      expect(s.worked).toBe(30 * m)
    }
    return s.left === null ? null : { left: s.left, percent: s.percent, total: 60 * m }
  })
  expect(seen).toEqual([30 * m, 30 * m])
  expect(result.forecasts.half).toBe(95 * m)
  expect(result.progress.find(p => p.point === 50)?.miss).toBe(0)
  replayJob({ ...timed, runs: [{ ...runs[0], turned: false }, runs[1]] }, s => {
    expect(s.between).toBe(false)
    return null
  })
})
