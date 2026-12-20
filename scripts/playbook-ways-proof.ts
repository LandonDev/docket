/**
 * His playbook page's proof on a copy of real data (r7-playbook.md, slice 2): a new master and a batch thread read a
 * line of his, and what it costs a master's prompt. Prints booleans and byte counts only: never the line, a title, a
 * path or a name.
 *
 *   bun --preload ./scripts/lib/electron-stub.ts scripts/playbook-ways-proof.ts [--db <live.db>] [--copy <copy.db>]
 *
 * Then two computers: a second copy follows the first, which plays the box, through RulesSync itself and a link that
 * answers as the box's handlers do. A line of his is pressed on each side close together (the follower has not heard
 * the box's), and both copies, and a new master on the follower, keep both.
 *
 * The live file is opened read-only and copied with `VACUUM main INTO`; everything written goes to the copies. No
 * harness starts: prompts are built, never sent. Delete the copies when done.
 */
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { openDb, Store } from '../src/main/server/db'
import { SessionRegistry } from '../src/main/server/sessions'
import { chatSpawnPrompt, masterMechanicsFor, setOrchestrationRegistry } from '../src/main/server/orchestration'
import { addLine } from '../src/shared/playbook/page'
import { RulesSync } from '../src/main/server/remote/rulesSync'
import { HOST_FEATURES } from '../src/shared/capabilities'
import { DEFAULT_RULES } from '../src/shared/rulesValues'
import { UserTextBySchema, writtenByOwner, type SessionMeta } from '../src/shared/events'

const option = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : fallback
}
const live = option('db', '/srv/agents/temp-code-data/docket.db')
const copy = option('copy', join(process.env.HOME ?? '/tmp', '.r7-ways-proof', 'copy.db'))

const followerCopy = copy.replace(/\.db$/, '-follower.db')
for (const path of [copy, followerCopy]) {
  if (existsSync(path)) continue
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const t = performance.now()
  const source = new DatabaseSync(live, { readOnly: true })
  source.prepare('VACUUM main INTO ?').run(path)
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
const lines: string[] = []
for (const { payload } of rows) {
  const row = JSON.parse(payload) as { text?: string; by?: unknown }
  const by = UserTextBySchema.safeParse(row.by)
  const text = row.text?.replace(/\s+/g, ' ').trim() ?? ''
  if (by.success && writtenByOwner(by.data) && text.length >= 20 && text.length <= 500 && !text.includes('?') && !text.startsWith('<') && !lines.includes(text)) lines.push(text)
  if (lines.length === 3) break
}
if (lines.length < 3) throw new Error('fewer than three lines of his found')
const [his, onBox, onFollower] = lines as [string, string, string]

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

const one = {
  masterPrompt: { emptyPageFloorOff: off, emptyPageFloorHigh: floorHigh, withHisLine: bytes(withLine) },
  newMasterReadsHisLine: withLine.includes(his) && withLine.includes('## His playbook'),
  codexMasterReadsHisLine: masterMechanicsFor(codex).includes(his),
  batchThread: child ? { readsHisLine: childAfter.includes(his), before: bytes(childBefore), after: bytes(childAfter) } : null,
  lineChars: his.length
}
registry.setPlaybook(workspaceId, null)

// ── two computers ──────────────────────────────────────────────────────
const fdb = openDb(followerCopy)
const fstore = new Store(fdb)
const follower = new SessionRegistry(fstore)
const box = registry
const answer = (method: string, p: Record<string, any>): unknown => {
  switch (method) {
    case 'workspace.list':
      return box.listWorkspaces()
    case 'rules.get': {
      const scoped = box.getOrchestrationRules(p.workspaceId)
      return { rules: scoped ?? box.getOrchestrationRules(null) ?? DEFAULT_RULES, overridden: scoped !== null }
    }
    case 'defaults.get': {
      const scoped = box.getThreadDefaults(p.workspaceId)
      return { defaults: scoped, overridden: scoped !== null }
    }
    case 'plans.get': {
      const settings = box.getPlanSettings(null)
      return { settings, overridden: settings !== null }
    }
    case 'review.get':
      return { override: null, global: box.getReviewSettings(null), ...box.effectiveReview(null) }
    case 'hosts.get': {
      const settings = box.getHostSettings()
      return { settings, overridden: settings !== null, computers: [] }
    }
    case 'playbook.get': {
      const page = box.getPlaybook(p.workspaceId)
      return { page, overridden: page !== null }
    }
    case 'playbook.addLine': {
      const added = addLine(box.getPlaybook(p.workspaceId), p as never, { id: `pl_${Date.now()}`, now: Date.now() })
      if (typeof added === 'string') throw new Error(added)
      return box.setPlaybook(p.workspaceId, added)
    }
  }
  // The follower sends nothing else the proof needs: a seed of a setting the copy already shares is not wanted here.
  throw new Error(`unknown method ${method}`)
}
const link = {
  id: 'env_proof_box',
  env: { id: 'env_proof_box', name: 'box' },
  connected: true,
  build: { platform: 'linux', headless: true },
  features: [...HOST_FEATURES],
  request: async <T>(method: string, params?: unknown): Promise<T> => answer(method, (params ?? {}) as Record<string, any>) as T
}
const sync = new RulesSync({
  environmentId: 'env_proof_follower',
  platform: 'darwin',
  registry: follower,
  store: fstore,
  peers: { get: (id: string) => (id === link.id ? link : undefined), all: () => [link] } as never,
  log: () => {}
})
await sync.syncWith(link.id)
const followerWs = follower.listWorkspaces().find((w) => w.linkId && w.linkId === box.listWorkspaces().find((b) => b.id === workspaceId)?.linkId)?.id ?? workspaceId
// Another computer's press reaches the box; the follower has not followed it when its own press comes.
const boxed = addLine(box.getPlaybook(workspaceId), { text: onBox }, { id: 'pl_other', now: Date.now() })
if (typeof boxed === 'string') throw new Error(boxed)
box.setPlaybook(workspaceId, boxed)
const forwarded = await sync.forwardAddLine(followerWs, { text: onFollower })
const texts = (page: ReturnType<SessionRegistry['getPlaybook']>): string[] => (page?.lines ?? []).map((l) => l.text)
setOrchestrationRegistry(follower)
const followerMaster = follower.get(master.id) ?? master
const followerPrompt = chatSpawnPrompt({ ...followerMaster, id: 'proof-follower-master', threadRules: null })
const two = {
  forwardedToTheBox: forwarded,
  boxKeepsBoth: texts(box.getPlaybook(workspaceId)).join('|') === [onBox, onFollower].join('|'),
  followerKeepsBoth: texts(follower.getPlaybook(followerWs)).join('|') === [onBox, onFollower].join('|'),
  newMasterOnFollowerReadsBoth: followerPrompt.includes(onBox) && followerPrompt.includes(onFollower)
}
console.log(JSON.stringify({ ...one, twoComputers: two }, null, 2))
sync.close()
box.setPlaybook(workspaceId, null)
await follower.close()
fdb.close()
await registry.close()
db.close()
process.exit(0)
