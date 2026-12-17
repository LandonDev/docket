import { DatabaseSync } from 'node:sqlite'
import { EtaReportSchema } from '@shared/contract-eta'
import { reportTable } from '@shared/etaReportTable'
import { reportWords } from '@shared/etaReportWords'
import { etaReport } from './report'
import { expect, it } from 'vitest'
import { drift } from './drift'

const week = 7 * 86_400_000
const at = 3 * week
function jobs(miss: number, ago: number, tier = 'high', count = 5) {
  const end = at - ago * week
  return Array.from({ length: count }, (_, i) => ({
    family: 'opus', tier, ended_at: end, first_eta: end + (i === 0 ? 99 : -miss) * 60_000
  }))
}

it('flags only the tier whose median absolute opening miss doubled and rose five minutes', () => {
  const steady = [...jobs(6, 2, 'low'), ...jobs(11, 1, 'low')]
  expect(drift(steady, at)).toEqual([])
  expect(drift([...steady, ...jobs(5, 2), ...jobs(10, 1)], at)).toEqual([
    { family: 'opus', tier: 'high', was: 5, now: 10, jobs: 5 }
  ])
})

it('needs five readings in each week for the same family and tier and ignores small rises', () => {
  const older = jobs(3, 1.5)
  expect(drift([...older, ...jobs(6, 0)], at)).toEqual([])
  expect(drift([...older.slice(1), ...jobs(12, 0), ...jobs(3, 3)], at)).toEqual([])
  expect(drift([...older, ...jobs(12, 0).slice(1), ...jobs(12, 0).map(j => ({ ...j, family: 'gpt' })),
    ...jobs(12, 0).map(j => ({ ...j, first_eta: null })), ...jobs(12, -1)], at)).toEqual([])
})

it('counts first batch plans and event replies once per family, inside the report window', () => {
  const db = new DatabaseSync(':memory:')
  try {
    expect(etaReport(db, at).plans).toBeUndefined()
    db.exec(`
      CREATE TABLE eta_runs(session_id, started_at, ended_at, tier, family, harness, words, worked, said, level, type, first, clean, batch);
      INSERT INTO eta_runs VALUES ('a', 1, 2, null, 'opus', null, 4, 1, 1, 1, 'implementation', 1, 1, 1);
      CREATE TABLE eta_plans(session_id, run_started, at, family, kind, review_min, fix_min, land_min);
      INSERT INTO eta_plans VALUES ('a', 1, ${at}, 'opus', 'first', 0, 0, 4), ('a', 1, ${at}, 'opus', 'restate', 1, 1, 1);
      CREATE TABLE eta_asks(at, family, harness, why, answered_at);
      INSERT INTO eta_asks VALUES (${at}, 'opus', null, 'scope', ${at}), (${at}, 'opus', null, 'resumed', null),
        (${at}, 'opus', null, 'stale', null), (1, 'opus', null, 'findings', null);
    `)
    const report = EtaReportSchema.parse(etaReport(db, at))
    report.drift = drift([...jobs(5, 2), ...jobs(10, 1)], at)
    const { sections } = reportTable([report, { ...report, days: 30, plans: undefined, drift: undefined }])
    expect(sections[0].groups[0].rows[0].cells).toEqual(['5.0 min', '10.0 min'])
    expect(sections.find(s => s.key === 'plans')?.groups[0].rows.map(r => r.cells)).toEqual([['1 of 1', null], ['1 of 2', null]])
    expect(reportWords(report).join(' ')).toContain('Opus answered 1 of 2 event prompts')
    expect(reportWords(report).join(' ')).toContain('rose from 5.0 min')
    expect(report.plans).toEqual([{ family: 'opus', plans: 1, staged: 1, asks: 2, answered: 1 }])
  } finally {
    db.close()
  }
})

it('uses prior jobs only for the comparison and sends the flag once', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`CREATE TABLE eta_jobs(session_id, scope, started_at, ended_at, closed, end, source, family, tier,
      first_eta, first_at, quarter_eta, half_eta, three_quarter_eta, last_eta, silent)`)
    const insert = db.prepare(`INSERT INTO eta_jobs VALUES (?, 'solo', ?, ?, 1, 'turn', 'history', ?, ?, ?, ?, ?, ?, ?, ?, 0)`)
    for (const [i, j] of [...jobs(5, 1.5), ...jobs(10, 0.5)].entries()) {
      const end = j.ended_at
      const start = end - 3_600_000
      insert.run(String(i), start, end, j.family, j.tier, j.first_eta, start, end, end, end, end)
    }
    const report = EtaReportSchema.parse(etaReport(db, at))
    expect(report.drift).toEqual([{ family: 'opus', tier: 'high', was: 5, now: 10, jobs: 5 }])
    expect(report.jobs?.[0].jobs).toBe(5)
    const month = etaReport(db, at, 30)
    expect(month.drift).toBeUndefined()
    expect(month.jobs?.[0].jobs).toBe(10)
  } finally {
    db.close()
  }
})
