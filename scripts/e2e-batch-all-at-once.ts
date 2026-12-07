/**
 * A batch that lands all at once lands every branch it held
 * (src/main/server/batch.ts `finish`, mergeReview.ts `landHeld`). No model
 * and no window: the real registry, batch engine, merge_branch landing and
 * gate queue in this process, on a scratch repo with a bare origin and
 * three branches in worktrees. The landing's typecheck is stubbed green
 * (TEMP_CODE_GATE_STUB); it is counted by the gate rows it leaves.
 *
 * Three threads call merge_branch and each is HELD on the same master.
 * feat-a and feat-c edit the same line; feat-b touches a file of its own.
 * With every thread done the end runs. Proves:
 *   1. feat-a merges as it was held; feat-b, no longer a fast-forward, is
 *      rebased onto the new master, typechecked again on the rebased
 *      commit, and merged; origin holds both;
 *   2. feat-c, which conflicts, is reported by name with its files, stays
 *      held and untouched, and nothing is gated over a branch left out;
 *   3. its thread rebases by hand and calls merge_branch again: held
 *      again, the end lands it, and the gate and the smoke step run once,
 *      on the head that holds all three.
 * Before the fix the end stopped at feat-b ("not a fast-forward").
 *
 * Nothing here touches the installed app or the user's data: its own
 * database, repo and threads.
 * Run: bun run script:e2e-batch-all-at-once
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, Store } from '../src/main/server/db'
import { SessionRegistry } from '../src/main/server/sessions'
import { setOrchestrationRegistry } from '../src/main/server/orchestration'
import { setAppToolsRegistry } from '../src/main/server/apptools'
import { GateQueue } from '../src/main/server/gateQueue'
import { Batches, setBatches, spawnShellStep } from '../src/main/server/batch'
import { MergeReviews, setMergeReviews } from '../src/main/server/mergeReview'
import type { GateRunOptions, GateRunResult } from '../src/main/server/gateRun'
import type { AgentEvent } from '../src/shared/events'

process.env.TEMP_CODE_GATE_STUB = JSON.stringify([{ step: 'typecheck', ok: true, log: 'stub: typecheck passed' }])

let failures = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function until(name: string, read: () => boolean, timeoutMs = 60_000): Promise<boolean> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (read()) return true
    await sleep(50)
  }
  console.log(`      (gave up waiting for ${name})`)
  return false
}

// ── the scratch repo: origin, master, three branches in worktrees ──────
const root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-all-at-once-')))
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_AUTHOR_NAME: 'proof', GIT_AUTHOR_EMAIL: 'proof@example.invalid', GIT_COMMITTER_NAME: 'proof', GIT_COMMITTER_EMAIL: 'proof@example.invalid', GIT_EDITOR: 'true' }
  }).trim()
const work = join(root, 'work')
mkdirSync(work)
const origin = join(work, 'origin.git')
const repo = join(work, 'repo')
git(work, 'init', '-q', '--bare', '-b', 'master', origin)
git(work, 'clone', '-q', origin, repo)
git(repo, 'checkout', '-q', '-b', 'master')
git(repo, 'config', 'user.name', 'proof')
git(repo, 'config', 'user.email', 'proof@example.invalid')
writeFileSync(join(repo, 'shared.js'), 'export const shared = 1\n')
git(repo, 'add', '.')
git(repo, 'commit', '-q', '-m', 'init')
git(repo, 'push', '-q', '-u', 'origin', 'master')
const base = git(repo, 'rev-parse', 'HEAD')
const branchIn = (name: string, file: string, text: string): string => {
  const wt = join(work, name)
  git(repo, 'worktree', 'add', '-q', '-b', name, wt, 'master')
  writeFileSync(join(wt, file), text)
  git(wt, 'add', '.')
  git(wt, 'commit', '-q', '-m', `${name}: ${file}`)
  return wt
}
const wtA = branchIn('feat-a', 'shared.js', 'export const shared = 2\n')
const wtB = branchIn('feat-b', 'b.js', 'export const b = true\n')
const wtC = branchIn('feat-c', 'shared.js', 'export const shared = 3\n')
const heldB = git(wtB, 'rev-parse', 'HEAD')
const heldC = git(wtC, 'rev-parse', 'HEAD')
// The box's git refuses a bare repo found by -C (safe.bareRepository): name it.
const originMaster = (): string => execFileSync('git', ['--git-dir', origin, 'rev-parse', 'master'], { encoding: 'utf8' }).trim()
const order = join(root, 'order')
writeFileSync(order, '')
const lines = (): string[] => readFileSync(order, 'utf8').split('\n').filter(Boolean)

// ── the registry, the landing and the batch, on one gate queue ─────────
const store = new Store(openDb(join(root, 'app.db')))
const registry = new SessionRegistry(store)
setOrchestrationRegistry(registry)
setAppToolsRegistry(registry)
registry.hostName = () => 'e2e-host'
const told: string[] = []
const deliver = registry.deliverAgentReport.bind(registry)
registry.deliverAgentReport = (id, report) => {
  told.push(report.text)
  deliver(id, report)
}
const queue = new GateQueue()
const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
  writeFileSync(order, `${readFileSync(order, 'utf8')}gate ${git(repo, 'rev-parse', 'HEAD')}\n`)
  const log = '✓ typecheck 1s passed'
  for (const line of log.split('\n')) o.onLine?.(line)
  return { ok: true, log, ms: 1000, exitCode: 0 }
}
const batches = new Batches({
  registry,
  store,
  queue,
  runGate,
  shell: (run, cwd, onLine) => spawnShellStep(run, cwd, onLine, '/bin/sh'),
  // As the server wires it (index.ts): a child whose landing still runs is not done, and a held branch lands as a landing does.
  landing: (id) => reviews.landing(id),
  landHeld: (thread, hold) => reviews.landHeld(thread, hold)
})
const reviews = new MergeReviews({
  registry,
  store,
  queue,
  treesRoot: join(root, 'trees'),
  onLanded: (l) => batches.landed(l),
  hold: (s, l) => batches.hold(s, l),
  onFlightEnd: (s) => {
    if (s.masterId && !s.parentId) batches.schedule(s.masterId)
  }
})
batches.attach()
setBatches(batches)
setMergeReviews(reviews)

const ws = await registry.createWorkspace(repo, 'all-at-once')
const project = await registry.createProject(ws.id, 'Proof', 'local')
const thread = (title: string, extra: Record<string, unknown> = {}) =>
  registry.create({ provider: 'claude', model: 'claude-sonnet-5-5', reasoning: 'low', agentType: 'implementer', permission: 'auto', projectId: project.id, threadType: 'implementation', parentId: null, title, ...extra })
const master = await thread('All at once master', { threadType: 'chat', agentType: 'orchestrator' })
registry.setMaster(master.id, true)
const a = await thread('Thread A', { masterId: master.id, cwd: wtA })
const b = await thread('Thread B', { masterId: master.id, cwd: wtB })
const c = await thread('Thread C', { masterId: master.id, cwd: wtC })
batches.setRules(master.id, {
  land: 'all-at-once',
  steps: [
    { id: 'land', name: 'Land', kind: 'land' },
    { id: 'gate', name: 'Gate', kind: 'gate' },
    { id: 'smoke', name: 'Smoke', kind: 'shell', run: `echo "smoke $(git rev-parse HEAD)" >> ${order}` }
  ],
  then: 'notify'
})
const all = [a, b, c]
const gateRows = (id: string): string[] =>
  registry
    .eventsAfter(id, 0)
    .map((r) => r.event)
    .filter((e): e is Extract<AgentEvent, { type: 'notice' }> => e.type === 'notice' && e.kind === 'gate')
    .map((e) => e.message)
const step = (id: string) => batches.get(master.id).steps.find((s) => s.id === id)!
const landLog = (): string => step('land').log.join('\n')

// ── every thread's landing is held ─────────────────────────────────────
console.log('\n[1] three threads call merge_branch: each is held on the same master')
for (const t of all) registry.markStatusForProof(t.id, 'running')
const answers = [
  await reviews.mergeBranch(registry.get(a.id)!, { branch: 'feat-a' }),
  await reviews.mergeBranch(registry.get(b.id)!, { branch: 'feat-b' }),
  await reviews.mergeBranch(registry.get(c.id)!, { branch: 'feat-c' })
]
check('all three were held for the end', answers.every((t) => t.includes('HELD: the batch lands all at once')), answers.map((t) => t.slice(0, 40)).join(' | '))
check('master and origin have not moved', git(repo, 'rev-parse', 'master') === base && originMaster() === base)
check('each was typechecked once at its hold', all.every((t) => gateRows(t.id).length === 1), all.map((t) => gateRows(t.id).length).join(','))

// ── the end: a as held, b rebased and checked again, c reported ────────
console.log('\n[2] every thread is done: the end lands what applies')
for (const t of all) registry.markStatusForProof(t.id, 'done')
await until('the land step to settle', () => step('land').status === 'failed' || batches.get(master.id).finishedAt !== null)
const afterFirst = git(repo, 'rev-parse', 'master')
check('feat-a and feat-b are on master, feat-b on top', git(repo, 'log', '--format=%s', 'master') === 'feat-b: b.js\nfeat-a: shared.js\ninit', git(repo, 'log', '--format=%s', 'master').replace(/\n/g, ' | '))
check('origin holds them', originMaster() === afterFirst, `${originMaster().slice(0, 10)} vs ${afterFirst.slice(0, 10)}`)
check('feat-b was rebased: what merged is a new commit, and its branch and worktree are at it', afterFirst !== heldB && git(wtB, 'rev-parse', 'HEAD') === afterFirst && git(wtB, 'status', '--porcelain') === '', `${heldB.slice(0, 10)} → ${afterFirst.slice(0, 10)}`)
check('feat-b was typechecked again on the rebased commit', gateRows(b.id).length === 2, gateRows(b.id).join(' | '))
check('the land log says it', landLog().includes(`feat-b was rebased onto master and checked again before it merged, at ${afterFirst.slice(0, 10)}`))
check('feat-c is named with its conflict', /✗ feat-c: rebasing feat-c onto master \([0-9a-f]{10}\) hit conflicts in shared\.js/.test(landLog()), landLog().split('\n').find((l) => l.startsWith('✗')) ?? landLog())
check('feat-c stays held and untouched', batches.get(master.id).held.join() === c.id && git(wtC, 'rev-parse', 'HEAD') === heldC && git(wtC, 'status', '--porcelain') === '', `held: ${batches.get(master.id).held.length}`)
check('the land step failed and the master was told which branch', step('land').status === 'failed' && told.some((t) => t.includes("The batch's merge of feat-c failed") && t.includes('hit conflicts in shared.js')), told.map((t) => t.slice(16, 110)).join(' | '))
check('nothing was gated over a branch left out', lines().length === 0 && step('gate').status === 'pending', `${lines().length} runs, gate ${step('gate').status}`)

// ── its thread fixes it and lands again ────────────────────────────────
console.log('\n[3] the thread rebases feat-c by hand and calls merge_branch again')
registry.markStatusForProof(c.id, 'running')
try {
  git(wtC, 'rebase', 'master')
} catch {
  writeFileSync(join(wtC, 'shared.js'), 'export const shared = 3\n')
  git(wtC, 'add', 'shared.js')
  git(wtC, 'rebase', '--continue')
}
const again = await reviews.mergeBranch(registry.get(c.id)!, { branch: 'feat-c' })
check('held again', again.includes('HELD: the batch lands all at once'), again.slice(0, 60))
registry.markStatusForProof(c.id, 'done')
await until('the batch to finish', () => batches.get(master.id).finishedAt !== null)
const head = git(repo, 'rev-parse', 'master')
check('master holds all three', git(repo, 'log', '--format=%s', 'master') === 'feat-c: shared.js\nfeat-b: b.js\nfeat-a: shared.js\ninit', git(repo, 'log', '--format=%s', 'master').replace(/\n/g, ' | '))
check('origin holds the head', originMaster() === head)
check('the file says what the last landing wrote', readFileSync(join(repo, 'shared.js'), 'utf8') === 'export const shared = 3\n')
const state = batches.get(master.id)
check('every step passed, the land step counting three', state.steps.every((s) => s.status === 'passed') && state.steps[0].detail === '3 of 3 landed', state.steps.map((s) => `${s.id}:${s.status}`).join(' ') + ` (${state.steps[0].detail})`)
check('the gate and the smoke step ran once, on the head that holds all three', lines().map((l) => l.split(' ')[0]).join(' ') === 'gate smoke' && lines().every((l) => l.endsWith(head)), lines().map((l) => l.slice(0, 16)).join(' | '))
check('nothing is held, and the batch is closed', state.held.length === 0 && !batches.open(master.id))
check('the master was told once that the batch is done', told.filter((t) => t.includes('The batch is done')).length === 1)

batches.dispose()
await registry.close()
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
