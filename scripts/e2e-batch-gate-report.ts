/**
 * batch_gate never holds the master's turn (src/main/server/batch.ts
 * `gate`, `gateRun`). An isolated registry with its own database (no
 * Electron, no window), a scratch repo, a master pinned on the project and
 * one landed child. The gate is a stub held open until the proof lets it go.
 * Proves, with a real claude-sonnet-5-5 master:
 *   1. the master calls batch_gate: the answer is "Started: …" and its turn
 *      ends while the gate step still runs;
 *   2. a second call in a new turn answers "Already running …" and starts no
 *      second gate;
 *   3. the gate let go: the release runs, a <batch-report> reaches the idle
 *      master as an agent-report row, and that report wakes it into a turn
 *      that settles.
 * Run: bun run script:e2e-batch-gate-report
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, Store } from '../src/main/server/db'
import { SessionRegistry } from '../src/main/server/sessions'
import { setOrchestrationRegistry } from '../src/main/server/orchestration'
import { setAppToolsRegistry } from '../src/main/server/apptools'
import { Batches, setBatches } from '../src/main/server/batch'
import type { GateRunOptions, GateRunResult } from '../src/main/server/gateRun'
import type { AgentEvent, EventRow } from '../src/shared/events'

let failures = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

// ── the scratch repo ─────────────────────────────────────────────────────
const root = mkdtempSync(join(tmpdir(), 'tc-gate-report-'))
const repo = join(root, 'repo')
mkdirSync(repo)
const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 'proof', GIT_AUTHOR_EMAIL: 'proof@example.invalid', GIT_COMMITTER_NAME: 'proof', GIT_COMMITTER_EMAIL: 'proof@example.invalid' }
execFileSync('git', ['init', '-q', '-b', 'master', repo])
writeFileSync(join(repo, 'README.md'), 'gate report proof\n')
execFileSync('git', ['-C', repo, 'add', '.'], { env: gitEnv })
execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'init'], { env: gitEnv })

// ── the registry and a batch whose gate waits for the proof ──────────────
const dataDir = mkdtempSync(join(tmpdir(), 'tc-gate-report-data-'))
const store = new Store(openDb(join(dataDir, 'app.db')))
const registry = new SessionRegistry(store)
setOrchestrationRegistry(registry)
setAppToolsRegistry(registry)
registry.hostName = () => 'e2e-host'
const started: string[] = []
let letGo = (): void => {}
const held = new Promise<void>((r) => (letGo = r))
const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
  started.push(o.step)
  if (o.step === 'gate') await held
  const log = o.step === 'gate' ? '✓ typecheck 1s passed\n✓ vitest 2s passed' : 'released v1 (tag release-1, package.json 1.0.1)'
  for (const line of log.split('\n')) o.onLine?.(line)
  return { ok: true, log, ms: 3000, exitCode: 0 }
}
// The texts the master is handed (sessions.ts deliverAgentReport): the row keeps only the title and status.
const delivered: string[] = []
const deliver = registry.deliverAgentReport.bind(registry)
registry.deliverAgentReport = (id, r) => {
  delivered.push(r.text)
  return deliver(id, r)
}
const batches = new Batches({ registry, store, runGate })
batches.attach()
setBatches(batches)

const isSettle = (e: AgentEvent): boolean => e.type === 'turn-complete' || (e.type === 'status' && (e.status === 'waiting' || e.status === 'error'))
const rows = (id: string): EventRow[] => registry.eventsAfter(id, 0)
const lastSeq = (id: string): number => rows(id).at(-1)?.seq ?? 0
function until(id: string, pred: () => boolean, timeoutMs = 300_000): Promise<void> {
  return new Promise((resolve, reject) => {
    if (pred()) return resolve()
    const timer = setTimeout(() => {
      off()
      reject(new Error(`timeout waiting on ${id}`))
    }, timeoutMs)
    const off = registry.subscribe(id, () => {
      if (!pred()) return
      clearTimeout(timer)
      off()
      resolve()
    })
  })
}
const settledAfter = (id: string, seq: number): Promise<void> => until(id, () => registry.eventsAfter(id, seq).some((r) => isSettle(r.event)))
async function turn(id: string, text: string): Promise<void> {
  const seq = lastSeq(id)
  await registry.send(id, text)
  await settledAfter(id, seq)
}
const toolResults = (id: string): string[] =>
  rows(id)
    .map((r) => r.event)
    .filter((e): e is Extract<AgentEvent, { type: 'tool-result' }> => e.type === 'tool-result')
    .map((e) => (typeof e.output === 'string' ? e.output : JSON.stringify(e.output)))
const gateStep = () => batches.get(master.id).steps.find((s) => s.id === 'gate')!

const ws = await registry.createWorkspace(repo, 'gate-report-ws')
const project = await registry.createProject(ws.id, 'Gate report', 'local')
const MODEL = 'claude-sonnet-5-5'
const master = await registry.create({ provider: 'claude', model: MODEL, reasoning: 'low', agentType: 'orchestrator', permission: 'auto', projectId: project.id, threadType: 'chat', parentId: null, title: 'Gate report proof' })
registry.setMaster(master.id, true)
const child = await registry.create({ provider: 'claude', model: MODEL, reasoning: 'low', agentType: 'implementer', permission: 'auto', projectId: project.id, threadType: 'implementation', parentId: null, masterId: master.id, title: 'child a' })
batches.landed({ session: registry.get(child.id)!, branch: 'child-a', target: 'master', sha: 'abc', subjects: ['child a: did it'] })

// ── 1. the call answers at once; the turn ends with the gate running ─────
console.log('\n[1] batch_gate, then the turn ends')
const t0 = Date.now()
await turn(master.id, 'This is a test. Call the batch_gate tool ONCE with no arguments, quote its answer in one sentence, then end your turn. Do nothing else.')
const first = toolResults(master.id).find((t) => t.startsWith('Started:') || t.startsWith('refused'))
check('the answer is "Started: …"', !!first && first.startsWith('Started: Gate'), first?.slice(0, 160))
check('the turn settled while the gate step still runs', gateStep().status === 'running' && started.join() === 'gate', `${gateStep().status}: ${gateStep().detail}; ran ${started.join()}; ${Math.round((Date.now() - t0) / 1000)}s`)
check('the master is not running', registry.get(master.id)?.status !== 'running', registry.get(master.id)?.status)

// ── 2. a second call answers the first one's state ───────────────────────
console.log('\n[2] a second call')
await turn(master.id, 'This is a test. Call the batch_gate tool ONCE more with no arguments, quote its answer in one sentence, then end your turn.')
const second = toolResults(master.id).at(-1) ?? ''
check('the second call answers "Already running …"', second.startsWith('Already running, nothing new started: Gate running'), second.slice(0, 160))
check('no second gate started', started.join() === 'gate', started.join())

// ── 3. the gate ends: the report wakes the master ────────────────────────
console.log('\n[3] the gate let go')
const before = lastSeq(master.id)
letGo()
await until(master.id, () => registry.eventsAfter(master.id, before).some((r) => r.event.type === 'agent-report'))
const report = registry.eventsAfter(master.id, before).find((r) => r.event.type === 'agent-report')!
check('an agent-report row from the Batch reached the master', (report.event as { title?: string }).title === 'Batch' && (report.event as { status?: string }).status === 'done', JSON.stringify(report.event))
await settledAfter(master.id, report.seq)
const woke = registry.eventsAfter(master.id, report.seq).map((r) => r.event)
check('the report woke the master into a turn of its own', woke.some((e) => e.type === 'turn-complete') && woke.some((e) => e.type === 'assistant-text'), woke.map((e) => e.type).join(','))
check('the master was handed the batch_gate outcome', delivered.includes('<batch-report>\nbatch_gate: passed in 3s, release-1 tagged\n</batch-report>'), JSON.stringify(delivered))
check('gate and release passed', started.join() === 'gate,release' && gateStep().status === 'passed' && batches.get(master.id).steps.find((s) => s.id === 'release')?.detail === 'release-1 tagged')

await registry.close()
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`)
console.log(`      scratch: ${root}`)
process.exit(failures === 0 ? 0 : 1)
