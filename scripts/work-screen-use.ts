/**
 * Which Work screens he opened on one host (docs/agents/work.md "Screen use"): counts by screen and device, then by
 * week, from the host's `work_screen_use` table. It opens the database read-only, so it may read the live one.
 *
 * Run: bun scripts/work-screen-use.ts <path to docket.db>
 *   the box: /srv/agents/temp-code-data/docket.db
 *   a Mac:   ~/Library/Application Support/Docket/docket.db
 * The same counts come over the wire as `work.use.counts`.
 */
import { Database } from 'bun:sqlite'
import { resolve } from 'node:path'
import { screenUseCounts } from '../src/main/server/work/screenUse'

const path = process.argv[2]
if (!path) {
  console.error('usage: bun scripts/work-screen-use.ts <path to docket.db>')
  process.exit(2)
}

const db = new Database(resolve(path), { readonly: true })
const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'work_screen_use'").get()
if (!hasTable) {
  console.log('No screen use kept on this host yet.')
  process.exit(0)
}
const counts = screenUseCounts(db)
db.close()

const when = (ms: number) => new Date(ms).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
console.log('By screen')
for (const r of counts.byScreen) console.log(`  ${String(r.count).padStart(5)}  ${r.kind.padEnd(6)} ${r.what.padEnd(12)} ${r.device.padEnd(7)} last ${when(r.last)}`)
console.log('By week (Mondays, UTC)')
for (const r of counts.byWeek) console.log(`  ${r.week}  ${String(r.count).padStart(5)}  ${r.kind.padEnd(6)} ${r.what}`)
