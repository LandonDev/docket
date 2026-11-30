/**
 * A thread saves a document, end to end with a real model (docs/agents/work-docs.md "Making a document"). An isolated
 * registry with its own database and a dummy Work workspace; every thread is claude-haiku-5-5. Work's real docs and
 * canvas tools are mounted on the threads through apptools' Work seam, over a real Work service in this process (the
 * one Work starts forks only inside Electron) and the real canvas store; no LifeOS is signed in, so a document is a
 * .tcdoc in the workspace's folder. Proves: a thread asked in plain words to "save this as a document" makes one that
 * holds the text, in its own pane, with no refused call on the way; a subagent's document opens in its root thread's
 * pane and the subagent writes it there.
 * Run: bun --preload scripts/lib/electron-stub.ts scripts/e2e-thread-document.ts
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { openDb, Store } from '../src/main/server/db'
import { SessionRegistry } from '../src/main/server/sessions'
import { setOrchestrationRegistry } from '../src/main/server/orchestration'
import { setAppToolsRegistry, setAppWork } from '../src/main/server/apptools'
import { WORK_SETTING_KEY, type CanvasKind, type CanvasSource, type WorkScope } from '../src/shared/work'
import type { AgentEvent, EventRow, SessionMeta } from '../src/shared/events'
import type { ToolCtx, WorkCtx, WorkTool } from '../src/main/server/work/modules'
import type { WorkToolMount } from '../src/main/server/work/ctx'
import { CanvasStore, ensureCanvasTables, setCanvasStore } from '../src/main/server/work/canvas/store'
import { canvasTools } from '../src/main/server/work/canvas/tools'
import { docTools } from '../src/main/server/work/docs/tools'
import { docs } from '../src/main/server/work/docs/index'
import { servicePaths } from '../src/main/server/work/service/config'
import { startFakeConvex } from '../src/main/server/work/service/fakeConvex'
import { startWorkService } from '../src/main/server/work/service/serve'

const dataDir = mkdtempSync(join(tmpdir(), 'tc-thread-doc-'))
const db = openDb(join(dataDir, 'app.db'))
const store = new Store(db)
store.setSetting('workspace.root', dataDir)
store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
const registry = new SessionRegistry(store)
setOrchestrationRegistry(registry)
setAppToolsRegistry(registry)
registry.hostName = () => 'e2e-host'

let failures = 0
const check = (name: string, ok: boolean, detail = ''): boolean => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
  return ok
}
const isSettle = (e: AgentEvent): boolean => e.type === 'turn-complete' || (e.type === 'status' && (e.status === 'waiting' || e.status === 'error'))
function settledAfter(id: string, seq = 0, timeoutMs = 400_000): Promise<EventRow> {
  return new Promise((resolve, reject) => {
    const prior = registry.eventsAfter(id, seq).find((r) => isSettle(r.event))
    if (prior) return resolve(prior)
    const timer = setTimeout(() => (off(), reject(new Error(`timeout waiting on ${id}`))), timeoutMs)
    const off = registry.subscribe(id, (row: EventRow) => {
      if (row.seq > seq && isSettle(row.event)) clearTimeout(timer), off(), resolve(row)
    })
  })
}
/** Every Work tool call the thread made, in order, and whether it came back refused. */
const calls: { session: string; name: string; error: boolean; text: string }[] = []

// ── a real Work service, with a fake LifeOS that is never signed in ──
const convex = await startFakeConvex()
mkdirSync(join(dataDir, 'data'), { recursive: true })
const secret = randomBytes(32).toString('base64url')
const service = await startWorkService(
  { port: 0, socketPath: servicePaths(join(dataDir, 'data')).socketPath, secret, dataDir: join(dataDir, 'data', 'work-service'), hostedDir: join(dataDir, 'hosted'), host: 'env_e2e', lifeos: { here: true, url: convex.url }, trusted: [], links: [] },
  { jwt: async () => 'owner-jwt', log: () => {} }
)
const post = async (route: string, body: unknown): Promise<unknown> => {
  const { request } = await import('node:http')
  return new Promise((resolve, reject) => {
    const req = request({ socketPath: servicePaths(join(dataDir, 'data')).socketPath, path: route, method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString() || '{}') as { error?: string }
        if ((res.statusCode ?? 500) >= 400) reject(new Error(parsed.error ?? `HTTP ${res.statusCode}`))
        else resolve(parsed)
      })
    })
    req.on('error', reject)
    req.end(JSON.stringify(body))
  })
}

// ── Work's docs and canvas tools on the threads, over the real canvas store ──
ensureCanvasTables(db)
docs.ensure(db)
const canvas = new CanvasStore({
  db,
  dataDir: join(dataDir, 'data'),
  session: (id) => registry.get(id),
  workWorkspace: (id) => registry.listWorkspaces().some((w) => w.id === id),
  push: () => {},
  log: () => {}
})
setCanvasStore(db, canvas)
const ctx = {
  db,
  host: 'env_e2e',
  dataDir: join(dataDir, 'data'),
  log: () => {},
  push: () => {},
  reaches: () => true,
  canvas: {
    get: (id: string) => canvas.get(id),
    paneOf: (id: string) => canvas.paneOf(id),
    open: (sessionId: string, kind: CanvasKind, source: CanvasSource, title: string) => canvas.open(sessionId, { kind, source, title })
  },
  threads: { ownerSaid: () => false },
  lifeos: { connected: () => false, owner: () => ({ query: async () => null, mutation: async () => null }) },
  service: { internal: (route: string, body: unknown) => post(route, body), url: (route: string) => `ws://127.0.0.1:${service.port}${route}` }
} as unknown as WorkCtx
const TOOLS: WorkTool[] = [...canvasTools, ...docTools]
const scopeOf = (session: Pick<SessionMeta, 'id' | 'scope'>): WorkScope | null => {
  const row = registry.get(session.id)
  return row && row.scope === 'work' ? { sessionId: row.id, workspaceId: row.workspaceId ?? null, sector: null, host: 'env_e2e', away: false, routineRunId: null, shared: () => false } as WorkScope : null
}
const mount: WorkToolMount = {
  of: (session) => {
    const scope = scopeOf(session)
    return scope ? { scope, tools: TOOLS } : null
  },
  listing: (session) => (scopeOf(session) ? TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: z.toJSONSchema(t.input, { io: 'input' }) as Record<string, unknown>, readOnly: t.readOnly })) : []),
  async call(session, name, args, signal) {
    const scope = scopeOf(session)!
    const tool = TOOLS.find((t) => t.name === name)!
    const parsed = tool.input.safeParse(args)
    const got = parsed.success ? await tool.run(parsed.data, { ...ctx, scope, sessionId: session.id, signal } as unknown as ToolCtx) : { content: [{ type: 'text' as const, text: parsed.error.message }], isError: true }
    calls.push({ session: session.id, name, error: got.isError === true, text: (got.content[0] as { text?: string })?.text ?? '' })
    return got
  },
  tokenFor: () => 'e2e',
  checkToken: () => true
}
setAppWork({ tools: mount })

const MODEL = 'claude-haiku-5-5'
const jobDir = join(dataDir, 'Work', 'dummy')
mkdirSync(jobDir, { recursive: true })
const job = await registry.createWorkspace(jobDir, 'Dummy job', { kind: 'work', sector: 'life' })
const POINTS = 'Talking points for Monday: C12 Mass Edit now warns on conflicts. A38 Travel Pay follows a Site change. A37 phones are no longer wiped.'

console.log('\n[1] a thread asked in plain words saves a document')
const asker = await registry.create({ provider: 'claude', model: MODEL, reasoning: 'low', permission: 'auto', workspaceId: job.id, threadType: 'chat', parentId: null })
check('the asker is a Work thread', asker.scope === 'work' && asker.workspaceId === job.id)
await registry.send(asker.id, `This is a test; ask nothing. ${POINTS}\n\nSave this as a document titled "Monday talking points". Reply DONE when it is saved.`)
await settledAfter(asker.id)
const mine = calls.filter((c) => c.session === asker.id)
console.log(`      calls: ${mine.map((c) => `${c.name}${c.error ? ' (refused)' : ''}`).join(', ') || 'none'}`)
const files = readdirSync(jobDir).filter((f) => f.endsWith('.tcdoc'))
check('it made a .tcdoc in the workspace folder', files.length === 1, files.join(', '))
check('with doc_create, and no call was refused on the way', mine.some((c) => c.name === 'doc_create' && !c.error) && !mine.some((c) => c.error), mine.map((c) => `${c.name}: ${c.text.slice(0, 120)}`).join(' | '))
const items = canvas.list(asker.id).filter((i) => i.kind === 'document')
check("the document is open in the thread's pane", items.length === 1 && items[0]!.source.at === 'file', JSON.stringify(items.map((i) => i.source)))
if (files[0]) {
  const read = (await post('/internal/docs/read', { file: join(jobDir, files[0]), shared: false, fence: { sectors: 'all' } })) as { markdown: string }
  check('it holds the talking points', /Mass Edit/.test(read.markdown) && /Travel Pay/.test(read.markdown), read.markdown.slice(0, 200))
}

console.log("\n[2] a subagent's document opens in its root thread's pane, and the subagent writes it")
const child = await registry.create({ provider: 'claude', model: MODEL, reasoning: 'low', permission: 'auto', workspaceId: job.id, threadType: 'chat', parentId: asker.id })
await registry.send(child.id, 'This is a test; ask nothing. Save a document titled "Child brief" that says: The brief is ready for review. Reply DONE when it is saved.')
await settledAfter(child.id)
const theirs = calls.filter((c) => c.session === child.id)
console.log(`      calls: ${theirs.map((c) => `${c.name}${c.error ? ' (refused)' : ''}`).join(', ') || 'none'}`)
const brief = canvas.list(asker.id).find((i) => i.kind === 'document' && /Child brief/.test(i.title))
check("the child's document is in the root thread's pane", !!brief && canvas.list(child.id).length === 0, JSON.stringify(canvas.list(asker.id).map((i) => i.title)))
const briefPath = join(jobDir, 'Child brief.tcdoc')
if (check('the child made it with no refused call', existsSync(briefPath) && theirs.some((c) => c.name === 'doc_create') && !theirs.some((c) => c.error), theirs.map((c) => `${c.name}: ${c.text.slice(0, 120)}`).join(' | '))) {
  const read = (await post('/internal/docs/read', { file: briefPath, shared: false, fence: { sectors: 'all' } })) as { markdown: string }
  check('and wrote its text there', /ready for review/.test(read.markdown), read.markdown.slice(0, 200))
}

await registry.close()
await service.stop().catch(() => {})
await convex.close()
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
