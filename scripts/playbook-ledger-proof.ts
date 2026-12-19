/**
 * The batch ledger's proof on a copy of real data (r7-playbook.md, slice 5): copy the database, fill the ledger on the
 * copy as a boot would, and print per workspace key its row count and, for the busiest, each fact. Counts and keys
 * only: no title, message, path or name is printed.
 *
 *   bun scripts/playbook-ledger-proof.ts [--db <live.db>] [--copy <copy.db>] [--days 60] [--top 2] [--fresh] [--repo <name>]
 *
 * The live file is opened read-only and copied with `VACUUM main INTO`; its cold file is attached read-only for the
 * notices of archived threads. Everything written goes to the copy. Delete the copy when done.
 */
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { FILLED_KEY, Ledger, type FillResult } from '../src/main/server/playbook/ledger'
import { storeWorkspaceKeys } from '../src/main/server/workspaceKeys'
import { allLinks } from '../src/main/server/work/links/rows'
import type { KeyRow } from '../src/shared/workspaceKey'

const option = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : fallback
}
const live = option('db', '/srv/agents/temp-code-data/docket.db')
const copy = option('copy', join(process.env.HOME ?? '/tmp', '.r7-ledger-proof', 'copy.db'))
const days = Number(option('days', '60'))
const top = Number(option('top', '2'))
const DAY = 86_400_000

if (!existsSync(copy)) {
  mkdirSync(dirname(copy), { recursive: true, mode: 0o700 })
  const t = performance.now()
  const source = new DatabaseSync(live, { readOnly: true })
  source.prepare('VACUUM main INTO ?').run(copy)
  source.close()
  console.log(`copy made in ${Math.round((performance.now() - t) / 1000)} s`)
}

const db = new DatabaseSync(copy)
const cold = live.replace(/\.db$/, '-cold.db')
if (existsSync(cold)) db.prepare('ATTACH DATABASE ? AS cold').run(`${pathToFileURL(cold).href}?mode=ro`)
// The environment id, read and never written: the loader would make one where none is.
const environmentId = (JSON.parse(readFileSync(join(dirname(live), 'environment.json'), 'utf8')) as { id: string }).id

const workspaces = (): KeyRow[] =>
  (db.prepare('SELECT id, kind, link_id, sector, created_at FROM workspaces').all() as { id: string; kind: string; link_id: string | null; sector: string | null; created_at: number }[]).map(
    (r) => ({ id: r.id, kind: r.kind, linkId: r.link_id, sector: r.sector, createdAt: r.created_at })
  )
const keys = storeWorkspaceKeys(
  {
    listWorkspaces: workspaces,
    getProject: (id) => (db.prepare('SELECT workspace_id AS workspaceId FROM projects WHERE id=?').get(id) as { workspaceId: string } | undefined) ?? null
  },
  environmentId,
  () => allLinks(db)
)
const keyOf = (id: string): string | undefined => {
  const s = db.prepare('SELECT workspace_id, project_id, scope, link_from FROM sessions WHERE id=?').get(id) as
    | { workspace_id: string | null; project_id: string | null; scope: string | null; link_from: string | null }
    | undefined
  if (!s) return undefined
  let linkFrom: { host: string; workspaceId: string } | null = null
  try {
    linkFrom = s.link_from ? JSON.parse(s.link_from) : null
  } catch {
    linkFrom = null
  }
  return keys({ workspaceId: s.workspace_id, projectId: s.project_id, scope: s.scope, linkFrom })
}

const at = Date.now()
const ledger = new Ledger(db, { environmentId, keyOf, now: () => at })
// `--fresh`: the copy's ledger emptied first, so the fill runs as a first boot's.
if (process.argv.includes('--fresh')) db.exec(`DELETE FROM batch_ledger; DELETE FROM settings WHERE key='${FILLED_KEY}'`)
// `--repo <name>`: the key a repo's threads count under, by the folder's last part (the name alone is printed).
const repo = option('repo', '')
if (repo)
  for (const w of db.prepare('SELECT id FROM workspaces WHERE path LIKE ?').all(`%/${repo}`) as { id: string }[])
    console.log(`threads of the ${repo} repo count under ${keys({ workspaceId: w.id, scope: 'code' }) ?? '(none)'}`)
const jobs = db.prepare('SELECT MIN(ended_at) AS first FROM eta_jobs WHERE closed=1').get() as { first: number | null }
console.log(`eta_jobs reach back ${jobs.first ? Math.round((at - jobs.first) / DAY) : 0} days`)
// The host's loop always holds other handles; bun's does not, and runs no unref'd immediate with nothing else to wait on.
const keep = setInterval(() => {}, 1_000)
const began = performance.now()
const filled = await new Promise<FillResult>((resolve) => ledger.fill(resolve))
clearInterval(keep)
console.log(
  `fill: ${filled.rows} rows, ${filled.ms} ms of work in ${Math.round(performance.now() - began)} ms, the longest chunk ${filled.longest} ms (full: ${filled.full})${filled.error ? `, stopped: ${filled.error}` : ''}`
)
const t = performance.now()
console.log(`fill again: ${ledger.fillNow(at - 90 * DAY, at)} rows in ${Math.round(performance.now() - t)} ms`)

const counts = db
  .prepare(`SELECT COALESCE(workspace_key, '(none)') AS key, COUNT(*) AS n FROM batch_ledger WHERE ended_at>=? GROUP BY 1 ORDER BY 2 DESC`)
  .all(at - days * DAY) as { key: string; n: number }[]
console.log(`\nrows per workspace, last ${days} days:`)
for (const c of counts) console.log(`  ${c.key}: ${c.n}`)

const tally = (key: string, column: string): string =>
  (db.prepare(`SELECT ${column} AS v, COUNT(*) AS n FROM batch_ledger WHERE workspace_key=? AND ended_at>=? GROUP BY 1 ORDER BY 2 DESC`).all(key, at - days * DAY) as { v: string; n: number }[])
    .map((r) => `${r.v}=${r.n}`)
    .join(' ')
// A repo linked to a job is the job's (shared/workspaceKey.ts): its threads count under the job's key.
for (const { key } of counts.filter((c) => c.key !== '(none)').slice(0, top)) {
  console.log(`\n${key}`)
  for (const column of ['"end"', 'first_landing', 'type', 'had_look', 'had_plan', 'born_model IS NOT NULL'])
    console.log(`  ${column}: ${tally(key, column)}`)
  const r = db
    .prepare(
      `SELECT COUNT(*) AS jobs, SUM(review_rounds>0) AS reviewed, SUM(review_rounds) AS rounds, SUM(limit_stops) AS stops, COUNT(DISTINCT master_id) AS masters
       FROM batch_ledger WHERE workspace_key=? AND ended_at>=?`
    )
    .get(key, at - days * DAY)
  console.log(`  ${JSON.stringify(r)}`)
  for (const f of ledger.facts(key, { days, at })) console.log(`  [${f.id}, ${f.cases} cases] ${f.text}`)
  console.log(`  before-here: ${Buffer.byteLength(ledger.beforeHere(key, { days, at }), 'utf8')} bytes`)
}
db.close()
