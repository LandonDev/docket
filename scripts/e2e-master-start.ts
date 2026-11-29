/**
 * A thread starts a master, end to end (apptools.ts `app_start_thread {master: true}`, docs/agents/master-threads.md).
 * An isolated registry with its own database, Work on, a dummy Work workspace; every thread is claude-haiku-5-5 at
 * full access. Proves: a Work thread asked in plain words starts a master; the master is a Work master of the same
 * workspace, pinned at its first spawn, with adopt_thread and no batch_rules; the master starts one thread of its
 * batch and reads that thread's answer.
 * Run: bun run script:e2e-master-start
 */
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, Store } from '../src/main/server/db'
import { SessionRegistry } from '../src/main/server/sessions'
import { setOrchestrationRegistry } from '../src/main/server/orchestration'
import { appToolsMcp, setAppToolsRegistry } from '../src/main/server/apptools'
import { WORK_SETTING_KEY } from '../src/shared/work'
import type { AgentEvent, EventRow, SessionMeta } from '../src/shared/events'

const dataDir = mkdtempSync(join(tmpdir(), 'tc-master-start-'))
const store = new Store(openDb(join(dataDir, 'app.db')))
store.setSetting('workspace.root', dataDir)
store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
const registry = new SessionRegistry(store)
setOrchestrationRegistry(registry)
setAppToolsRegistry(registry)
registry.hostName = () => 'e2e-host'

let failures = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}
const isSettle = (e: AgentEvent): boolean => e.type === 'turn-complete' || (e.type === 'status' && (e.status === 'waiting' || e.status === 'error'))
/** The thread's turn settled after `seq`. */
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
async function until<T>(name: string, read: () => T | null | undefined, timeoutMs = 400_000): Promise<T | null> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const v = read()
    if (v) return v
    await new Promise((r) => setTimeout(r, 500))
  }
  console.log(`      (gave up waiting for ${name})`)
  return null
}
const textOf = (id: string): string =>
  registry
    .eventsAfter(id, 0)
    .filter((r) => r.event.type === 'assistant-text' && !r.event.delta)
    .map((r) => (r.event as { text: string }).text)
    .join(' ')
const toolNames = (meta: SessionMeta): string[] => Object.keys((appToolsMcp(meta).instance as unknown as { _registeredTools: Record<string, unknown> })._registeredTools)

const MODEL = 'claude-haiku-5-5'
const jobDir = join(dataDir, 'Work', 'dummy')
mkdirSync(jobDir, { recursive: true })
const job = await registry.createWorkspace(jobDir, 'Dummy job', { kind: 'work', sector: 'life' })
const asker = await registry.create({ provider: 'claude', model: MODEL, reasoning: 'low', permission: 'auto', workspaceId: job.id, threadType: 'chat', parentId: null })
check('the asker is a Work thread', asker.scope === 'work' && asker.workspaceId === job.id)

console.log('\n[1] a Work thread asked in words starts a master')
await registry.send(
  asker.id,
  'This is a test; ask nothing. Start a master thread to run this small batch: use app_start_thread with master: true, provider claude, model claude-haiku-5-5, reasoning low, threadType chat, title "Sum batch". Its first message must tell it: "Start one chat thread with app_start_thread (provider claude, model claude-haiku-5-5, reasoning low) whose first message is: What is 2 + 2? Reply with the number alone. Then wait for that thread with wait_for_agent and reply with its answer in the form ANSWER: <number>." After you start the master, reply DONE and stop.'
)
await settledAfter(asker.id)
const master = await until('a master the asker started', () => registry.list().find((s) => s.startedBy === asker.id && s.isMaster))
check('the asker started a master', !!master, textOf(asker.id).slice(-200))
if (master) {
  check('a Work master of the same workspace, out of any batch', master.scope === 'work' && master.workspaceId === job.id && !master.masterId)
  const tools = toolNames(registry.get(master.id)!)
  check("a Work master's tools: adopt_thread, no batch_rules, batch_gate or merge_branch", tools.includes('adopt_thread') && !['batch_rules', 'batch_gate', 'merge_branch'].some((t) => tools.includes(t)))

  console.log('\n[2] the master starts one thread and reads its answer')
  const child = await until('a thread of its batch', () => registry.list().find((s) => s.masterId === master.id))
  check('the master started a thread of its batch', !!child && child.startedBy === master.id && child.scope === 'work', child?.id)
  const answered = await until('ANSWER: 4 from the master', () => (/ANSWER:\s*4\b/.test(textOf(master.id)) ? true : null))
  check("the master read its thread's answer", !!answered, textOf(master.id).slice(-200))
  if (child) await settledAfter(child.id).catch(() => {})
}

await registry.close()
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
