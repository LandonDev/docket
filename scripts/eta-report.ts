/**
 * How good the expected times are, from what the host kept (docs/agents/
 * etas.md "The report"): threads' own minutes against what their runs
 * took, by model; forecasts against job acceptance and turn ends; how
 * often the host started. Read only; numbers alone, no word of a thread.
 *
 * Run:  bun scripts/eta-report.ts [--db <docket.db>] [--days 7]
 */
import { option, readOnly } from './eta-job-replay'
import { etaReport } from '../src/main/server/eta/report'
import { reportWords } from '../src/shared/etaReportWords'

const db = readOnly()
const now = Date.parse(option('at', new Date().toISOString()))
for (const days of [...new Set([Number(option('days', '7')), 30])]) {
  for (const line of reportWords(etaReport(db, now, days))) console.log(line)
  console.log('')
}
db.close()
