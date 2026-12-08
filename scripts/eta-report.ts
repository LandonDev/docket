/**
 * How good the expected times are, from what the host kept (docs/agents/
 * etas.md "The report"): threads' own minutes against what their runs
 * took, by model; the board's times against when threads finished; how
 * often the host started. Read only; numbers alone, no word of a thread.
 *
 * Run:  bun scripts/eta-report.ts [--db <docket.db>] [--days 7]
 */
import { Database } from 'bun:sqlite'
import { etaReport } from '../src/main/server/eta/report'
import { reportWords } from '../src/shared/etaReportWords'

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

const db = new Database(arg('db', '/srv/agents/temp-code-data/docket.db'), { readonly: true })
const now = Date.now()
for (const days of [...new Set([Number(arg('days', '7')), 30])]) {
  for (const line of reportWords(etaReport(db, now, days))) console.log(line)
  console.log('')
}
