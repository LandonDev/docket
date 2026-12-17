/**
 * Whether the briefs work, from what the host kept (docs/agents/etas-briefs.md "The report"): per model and
 * version of the words, the builds that gave minutes in their first run, the batch builds whose first plan
 * named a review round or the landing, the event asks answered with minutes, and how said minutes ran.
 * Read only; numbers alone. Set beside the words before: GPT builds gave minutes in 63% of first runs and
 * answered 4 of 18 event asks; levels under words 3 were Opus 0.33, GPT 0.71, Fable 0.77.
 *
 * Run:  bun scripts/eta-plans.ts [--db <docket.db>] [--days 14]
 */
import { Database } from 'bun:sqlite'
import { planShares, type Share } from '../src/main/server/eta/plans'

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const share = (s: Share): string => (s.of ? `${Math.round((100 * s.n) / s.of)}% (${s.n} of ${s.of})` : 'none yet')

const db = new Database(arg('db', '/srv/agents/temp-code-data/docket.db'), { readonly: true })
const days = Number(arg('days', '14'))
const rows = planShares(db, Date.now(), days)
console.log(`The last ${days} days, builds by model and version of the words:`)
if (!rows.length) console.log('nothing kept yet')
for (const r of rows) {
  console.log(`${r.family}, words ${r.words}:`)
  console.log(`  gave minutes in the first run: ${share(r.minutes)}`)
  console.log(`  batch builds that named a review round or the landing: ${share(r.staged)}`)
  console.log(`  event asks answered with minutes: ${share(r.events)}`)
  console.log(`  level (took over said, in the middle): ${r.level === null ? 'none yet' : `${r.level.toFixed(2)} over ${r.runs} runs`}`)
}
