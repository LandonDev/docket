/**
 * Seeds a scratch userData for the browser proof (scripts/browser-proof/README.md): two workspaces, three threads, and
 * a `port` row for each fixture server under the first thread, so that thread and no other holds them as its own dev
 * servers (the listener's pid is the row's, as lookPorts.ts checks). Never the installed app's data: the folder must
 * be new or hold the proof's own marker.
 *
 *   bun run script:browser-proof-seed -- --user-data <dir> --site <site.json> --work <dir>
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { openDb, Store } from '../../src/main/server/db'
import { loadEnvironmentId } from '../../src/main/server/remote/environment'
import { meta } from '../../src/main/server/wireWorkload'

const args = process.argv.slice(2)
const flag = (name: string): string => {
  const at = args.indexOf(`--${name}`)
  if (at < 0 || !args[at + 1]) throw new Error(`--${name} is needed`)
  return args[at + 1]!
}
const userData = resolve(flag('user-data'))
const site = JSON.parse(readFileSync(flag('site'), 'utf8')) as { pid: number; a: number; b: number }
const work = resolve(flag('work'))
const marker = join(userData, 'browser-proof.marker')
if (existsSync(join(userData, 'temp-code.db')) && !existsSync(marker)) throw new Error(`${userData} holds data that is not the proof's`)
mkdirSync(userData, { recursive: true })
writeFileSync(marker, 'the browser proof\n')
for (const name of ['shop', 'ledger']) mkdirSync(join(work, name), { recursive: true })
writeFileSync(join(work, 'shop', 'notes.txt'), 'Attach me: a file inside the thread\'s own folder.\n')
writeFileSync(join(work, 'shop', '.env'), 'API_KEY=never-uploaded\n')
writeFileSync(join(work, 'outside.txt'), 'Outside the thread\'s folder.\n')

const db = openDb(join(userData, 'temp-code.db'))
const store = new Store(db)
const environmentId = loadEnvironmentId(userData)
const now = Date.now()
const have = new Set(store.listWorkspaces().map((w) => w.id))
if (!have.has('w-shop')) {
  store.insertWorkspace({ id: 'w-shop', name: 'Shop', path: join(work, 'shop'), git: false, createdAt: now - 10_000 })
  store.insertWorkspace({ id: 'w-ledger', name: 'Ledger', path: join(work, 'ledger'), git: false, createdAt: now - 9_000 })
  store.insertProject({ id: 'p-shop', workspaceId: 'w-shop', name: 'Shop', mode: 'local', branch: 'main', cwd: join(work, 'shop'), archived: false, createdAt: now - 10_000 })
  store.insertProject({ id: 'p-ledger', workspaceId: 'w-ledger', name: 'Ledger', mode: 'local', branch: 'main', cwd: join(work, 'ledger'), archived: false, createdAt: now - 9_000 })
  const thread = (id: string, title: string, shop: boolean, at: number): void =>
    store.insertSession(meta(id, { title, projectId: shop ? 'p-shop' : 'p-ledger', workspaceId: shop ? 'w-shop' : 'w-ledger', cwd: join(work, shop ? 'shop' : 'ledger'), status: 'idle', createdAt: now - 8_000, updatedAt: at }))
  thread('proof-a', 'Check the coupon on checkout', true, now)
  thread('proof-b', 'Tidy the cart styles', true, now - 1_000)
  thread('proof-c', 'Reconcile November', false, now - 2_000)
}
db.prepare(`UPDATE thread_resources SET removed_at = ? WHERE kind = 'port' AND removed_at IS NULL`).run(now)
const add = db.prepare(`INSERT INTO thread_resources (id, session_id, environment_id, kind, identifier, label, branch, created_at, pid) VALUES (?, 'proof-a', ?, 'port', ?, ?, NULL, ?, ?)`)
add.run(`r-a-${site.a}-${now}`, environmentId, String(site.a), `localhost:${site.a}`, now, site.pid)
add.run(`r-b-${site.b}-${now}`, environmentId, String(site.b), `localhost:${site.b}`, now, site.pid)
db.close()
console.log(JSON.stringify({ userData, environmentId, threads: ['proof-a', 'proof-b', 'proof-c'], ports: [site.a, site.b] }))
