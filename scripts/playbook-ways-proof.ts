/**
 * His playbook page's proof on a copy of real data (r7-playbook.md, slice 2): a new master and a batch thread read a
 * line of his, and what it costs a master's prompt. Prints booleans and byte counts only: never the line, a title, a
 * path or a name.
 *
 *   bun --preload ./scripts/lib/electron-stub.ts scripts/playbook-ways-proof.ts [--db <live.db>] [--copy <copy.db>]
 *
 * The live file is opened read-only and copied with `VACUUM main INTO`; everything written goes to the copy. No
 * harness starts: prompts are built, never sent. Delete the copy when done.
 */
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { openDb, Store } from '../src/main/server/db'
import { SessionRegistry } from '../src/main/server/sessions'
import { chatSpawnPrompt, masterMechanicsFor, setOrchestrationRegistry } from '../src/main/server/orchestration'
import { addLine } from '../src/shared/playbook/page'
import { UserTextBySchema, writtenByOwner, type SessionMeta } from '../src/shared/events'

const option = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : fallback
}
const live = option('db', '/srv/agents/temp-code-data/docket.db')
const copy = option('copy', join(process.env.HOME ?? '/tmp', '.r7-ways-proof', 'copy.db'))

if (!existsSync(copy)) {
  mkdirSync(dirname(copy), { recursive: true, mode: 0o700 })
  const t = performance.now()
  const source = new DatabaseSync(live, { readOnly: true })
  source.prepare('VACUUM main INTO ?').run(copy)
  source.close()
  console.log(`copy made in ${Math.round((performance.now() - t) / 1000)} s`)
}

const db = openDb(copy)
const store = new Store(db)
const registry = new SessionRegistry(store)
setOrchestrationRegistry(registry)
const bytes = (s: string): number => Buffer.byteLength(s)

// The newest top master of the temp-code repo's workspace, and one of its batch threads.
const masters = store.listSessions().filter((s) => s.isMaster && !s.parentId && !s.masterId)
const inRepo = (s: SessionMeta): boolean => {
  const ws = s.projectId ? store.getProject(s.projectId)?.workspaceId : s.workspaceId
  return !!ws && /temp-code$/.test(store.listWorkspaces().find((w) => w.id === ws)?.path ?? '')
}
const master = masters.filter(inRepo).sort((a, b) => b.createdAt - a.createdAt)[0]
if (!master) throw new Error('no master of the repo in the copy')
const child = store.listSessions().find((s) => s.masterId === master.id && !s.parentId && !s.isMaster)
const workspaceId = master.projectId ? store.getProject(master.projectId)!.workspaceId : master.workspaceId!

// A line of his: the newest message he wrote himself into a master, 20 to 500 characters, not a question.
const rows = db
  .prepare(`SELECT e.payload FROM events e JOIN sessions s ON s.id = e.session_id WHERE s.is_master = 1 AND json_extract(e.payload, '$.type') = 'user-text' ORDER BY e.ts DESC LIMIT 4000`)
  .all() as { payload: string }[]
let his: string | null = null
for (const { payload } of rows) {
  const row = JSON.parse(payload) as { text?: string; by?: unknown }
  const by = UserTextBySchema.safeParse(row.by)
  const text = row.text?.replace(/\s+/g, ' ').trim() ?? ''
  if (by.success && writtenByOwner(by.data) && text.length >= 20 && text.length <= 500 && !text.includes('?') && !text.startsWith('<')) {
    his = text
    break
  }
}
if (!his) throw new Error('no line of his found')

// A new master: the real one's row as a fresh thread would have it, with no rules of its own.
const fresh: SessionMeta = { ...master, id: 'proof-new-master', threadRules: null, createdAt: Date.now() }
const codex: SessionMeta = { ...fresh, id: 'proof-new-codex-master', provider: 'codex', model: 'gpt-6.3-astra' }

registry.setPlaybook(null, { lines: [], floor: 'off' })
const off = bytes(chatSpawnPrompt(fresh))
registry.setPlaybook(null, null)
const floorHigh = bytes(chatSpawnPrompt(fresh))
const childBefore = child ? registry.masterRules.blockFor(child) ?? '' : ''

// His press, as playbook.addLine does it: his words at the end of this workspace's page, reaching batch threads too.
const page = addLine(registry.getPlaybook(workspaceId), { text: his }, { id: 'pl_proof', now: Date.now() })
if (typeof page === 'string') throw new Error(page)
registry.setPlaybook(workspaceId, page)
const withLine = chatSpawnPrompt(fresh)
const childAfter = child ? registry.masterRules.blockFor(child) ?? '' : ''

console.log(JSON.stringify({
  masterPrompt: { emptyPageFloorOff: off, emptyPageFloorHigh: floorHigh, withHisLine: bytes(withLine) },
  newMasterReadsHisLine: withLine.includes(his) && withLine.includes('## His playbook'),
  codexMasterReadsHisLine: masterMechanicsFor(codex).includes(his),
  batchThread: child ? { readsHisLine: childAfter.includes(his), before: bytes(childBefore), after: bytes(childAfter) } : null,
  lineChars: his.length
}, null, 2))
registry.setPlaybook(workspaceId, null)
await registry.close()
db.close()
process.exit(0)
