/**
 * The menu bar item's masters, end to end on a real server
 * (docs/agents/menu-bar-masters.md): a database seeded with two masters
 * (scripts/lib/trayMastersSeed.ts), the server started on it, and the watch
 * the tray reads. Proves: the first fill lists both in order with the words
 * the menu says; `batch.masters` answers the same briefs over a socket; a
 * needs-you item cleared and raised, a status line rewritten, a batch
 * thread leaving and coming back, and a master archived each reach the rows
 * by this host's own listeners, with no second ask; and a second socket,
 * which asks once and then only folds the pushes the server sends it (as
 * another host's peer link does), ends with the same rows. It also proves
 * the read changes nothing: no batch is loaded into the engine by it.
 * Run: bun run script:e2e-tray-masters
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configure } from 'aliax-core'
import { WebSocket } from 'ws'
import { asOwner, ownerKey } from './lib/ownerKey'
import { adoptBrief, foldMasterPush, masterRows, trayMenu, type MasterPush, type MastersByHost } from '../src/shared/mastersMenu'
import type { MasterBriefs } from '../src/shared/contract-batch'
import { TRAY_SEED, seedTrayMasters } from './lib/trayMastersSeed'

const root = mkdtempSync(join(tmpdir(), 'tc-tray-'))
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude-config')
process.env.ALIAX_CREDENTIAL_BACKEND = 'file'
process.env.CODEX_HOME = join(root, 'codex-home')
mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true })
mkdirSync(process.env.CODEX_HOME, { recursive: true })

let failures = 0
const check = (name: string, ok: boolean, detail = ''): boolean => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
  return ok
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

// An empty vault of our own, sealed by a key file.
const vaultDir = join(root, 'aliax')
mkdirSync(join(vaultDir, 'secrets'), { recursive: true, mode: 0o700 })
writeFileSync(join(vaultDir, 'vault.key'), `${randomBytes(32).toString('hex')}\n`, { mode: 0o600 })
writeFileSync(join(vaultDir, 'profiles.json'), '{}')
configure({
  dataDir: vaultDir,
  fetch: async () => {
    throw new Error('no network in this proof')
  },
  secrets: { mode: 'fileKey' },
  appName: 'temp-code-e2e'
})

const dbPath = join(root, 'app.db')
seedTrayMasters(dbPath, root)

const { startServer } = await import('../src/main/server/index')
const server = await startServer(dbPath, { claimShim: false, remotePort: 0, dataDir: root, ownerKey: ownerKey() })
const { needs, works, needId } = TRAY_SEED

let changes = 0
server.masters.onChange(() => changes++)
server.masters.start()
await sleep(300)

const rows = (): { title: string; says: string; needsHim: boolean }[] => server.masters.snapshot().rows.map(({ title, says, needsHim }) => ({ title, says, needsHim }))
const first = rows()
check('the first fill lists the master that needs him first, then the one at work', first.length === 2 && first[0].title === needs.title && first[1].title === works.title, JSON.stringify(first))
check('the one that needs him says what he must do', first[0]?.needsHim === true && first[0]?.says === needs.says, first[0]?.says)
check('the one at work says its own status line and its age', first[1]?.needsHim === false && first[1]?.says === works.says, first[1]?.says)
const menu = trayMenu(server.masters.snapshot().rows, { app: 'Docket' })
check('the menu is the two rows, a rule between, a rule, the door', menu.map((i) => i.kind).join(' ') === 'master separator master separator open', menu.map((i) => i.kind).join(' '))
check('the idle thread outside every batch and the queued batch thread are no rows', !first.some((r) => /Design pass|Lane C/.test(r.title)))

// `batch.masters` over a socket, as another host's link asks it; the socket then stays open and only folds pushes.
const ws = asOwner(new WebSocket(`ws://127.0.0.1:${server.port}/`))
const HOST = server.environmentId
const far: MastersByHost = new Map([[HOST, new Map()]])
const heard: Record<string, number> = {}
let answered: (frame: { ok: boolean; result?: MasterBriefs; error?: string }) => void = () => {}
const hello = await new Promise<{ features?: string[] }>((resolve, reject) => {
  ws.on('error', reject)
  ws.on('message', (data) => {
    const frame = JSON.parse(String(data)) as { id?: string; push?: string; features?: string[]; ok: boolean; result?: MasterBriefs }
    if (frame.push === 'hello') return resolve(frame)
    if (frame.id === 'm1') return answered(frame)
    if (frame.push && ['session', 'sessions', 'notes', 'batch', 'session-removed'].includes(frame.push)) {
      heard[frame.push] = (heard[frame.push] ?? 0) + 1
      foldMasterPush(far, HOST, frame as unknown as MasterPush, Date.now())
    }
  })
})
check('the hello offers the read', hello.features?.includes('masters') === true)
const engineRows = (): number => (server.batches as unknown as { rows: Map<string, unknown> }).rows.size
const loadedBefore = engineRows()
const answer = await new Promise<{ ok: boolean; result?: MasterBriefs; error?: string }>((resolve) => {
  answered = resolve
  ws.send(JSON.stringify({ id: 'm1', method: 'batch.masters' }))
})
const briefs = answer.result?.masters ?? []
far.set(HOST, new Map(briefs.map((b) => [b.id, adoptBrief(b)])))
check('batch.masters answers a brief per unarchived master, and no thread of a far batch', answer.ok && answer.result?.out.length === 0 && briefs.map((b) => b.id).sort().join() === [needs.id, works.id].sort().join(), answer.error ?? JSON.stringify(briefs.map((b) => b.id)))
const worksBrief = briefs.find((b) => b.id === works.id)
check('a brief carries the line, its time and the batch thread still out', worksBrief?.line === 'Landing the last three lanes, then the gate' && typeof worksBrief.lineAt === 'number' && worksBrief.threads.map((t) => `${t.id} ${t.status}`).join() === 'tray-child queued', JSON.stringify(worksBrief))
check('a brief carries the needs-you item', briefs.find((b) => b.id === needs.id)?.needs[0]?.title === needs.says)
check('the read loads no batch into the engine', engineRows() === loadedBefore, `${loadedBefore} → ${engineRows()}`)

// From here on nothing asks: this host's own listeners move the rows.
const master = server.registry.get(needs.id)!
const before = changes
const cleared = server.batches.needsYouTool(master, { clear: needId })
await sleep(400)
check('a cleared needs-you item takes the master off the list (it is idle and needs nothing)', rows().length === 1 && rows()[0].title === works.title, `${cleared} → ${JSON.stringify(rows())}`)
check('the watch said it changed', changes > before)

server.batches.needsYouTool(master, { title: 'Enter the code Apple sent' })
await sleep(400)
check('a raised item puts it back first, in its words', rows()[0]?.says === 'Enter the code Apple sent' && rows()[0]?.needsHim === true, JSON.stringify(rows()))

server.registry.notes.write(works.id, '## State\n\nGate running, two lanes left\n')
await sleep(400)
check('a rewritten State line is the row’s words, timed now', rows()[1]?.says === 'Gate running, two lanes left (just\u00A0now)', rows()[1]?.says)

await server.registry.setArchived('tray-child', true)
await sleep(400)
check('its last batch thread gone, an idle master that needs nothing leaves', rows().length === 1 && rows()[0].title === needs.title, JSON.stringify(rows()))
await server.registry.setArchived('tray-child', false)
await sleep(400)
check('the thread back in its batch, the master is at work again', rows().length === 2 && rows()[1].title === works.title, JSON.stringify(rows()))

// The second socket asked once and folded only what the server pushed it: the same rows.
const farRows = (): string => JSON.stringify(masterRows(far, Date.now()).map(({ title, says, needsHim }) => ({ title, says, needsHim })))
check('a socket that only folds pushes holds the same rows', farRows() === JSON.stringify(rows()), `${farRows()} — pushes heard: ${JSON.stringify(heard)}`)
check('it heard the batch whole, the notes and the threads', (heard.batch ?? 0) > 0 && (heard.notes ?? 0) > 0 && (heard.session ?? 0) + (heard.sessions ?? 0) > 0, JSON.stringify(heard))

await server.registry.setArchived(works.id, true)
await sleep(400)
check('an archived master leaves', rows().length === 1 && rows()[0].title === needs.title, JSON.stringify(rows()))
check('and leaves the folding socket too', farRows() === JSON.stringify(rows()), farRows())
ws.close()

server.masters.stop()
check('off, the watch holds nothing', server.masters.snapshot().rows.length === 0 && !server.masters.running)

await server.close()
console.log(failures ? `\n${failures} FAILED` : '\nall passed')
process.exit(failures ? 1 : 0)
