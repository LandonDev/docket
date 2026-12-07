/**
 * The batch's end never starts between two landings' each-landing steps
 * (src/main/server/batch.ts `runLandingSteps`). No model and no window:
 * the real registry, batch engine, merge_branch landing and gate queue in
 * this process, on a scratch repo with a bare origin and two branches in
 * worktrees. The landing's typecheck is stubbed green (TEMP_CODE_GATE_STUB)
 * and the batch's gate is a stub that writes its turn into the same file
 * the shell steps write theirs.
 *
 * The batch: land as they finish; after each landing "Deploy to dev" then
 * "Check dev" (two shell steps, so the second landing's pair is still in
 * line when the first pair ends); at the end the gate, then "Smoke".
 * Both threads call merge_branch back to back. Proves:
 *   1. both branches land, the second rebased onto the first, and origin
 *      holds the head;
 *   2. the four each-landing runs come before the gate and the smoke step,
 *      which both see the final head;
 *   3. the end ran once, every step passed, and the master was told so.
 *
 * Nothing here touches the installed app or the user's data: its own
 * database, repo and threads.
 * Run: bun run script:e2e-batch-landing-order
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

// ── the scratch repo: origin, master, two branches in worktrees ────────
const root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-landing-order-')))
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 'proof', GIT_AUTHOR_EMAIL: 'proof@example.invalid', GIT_COMMITTER_NAME: 'proof', GIT_COMMITTER_EMAIL: 'proof@example.invalid' }
  }).trim()
const work = join(root, 'work')
mkdirSync(work)
const origin = join(work, 'origin.git')
const repo = join(work, 'repo')
git(work, 'init', '--bare', '-b', 'master', origin)
git(work, 'clone', origin, repo)
git(repo, 'checkout', '-b', 'master')
git(repo, 'config', 'user.name', 'proof')
git(repo, 'config', 'user.email', 'proof@example.invalid')
writeFileSync(join(repo, 'sum.js'), 'export const sum = (a, b) => a + b\n')
git(repo, 'add', '.')
git(repo, 'commit', '-m', 'init')
git(repo, 'push', '-u', 'origin', 'master')
const branchIn = (name: string, file: string): void => {
  const wt = join(work, name)
  git(repo, 'worktree', 'add', '-b', name, wt, 'master')
  writeFileSync(join(wt, file), `export const ${name.replace(/-/g, '_')} = true\n`)
  git(wt, 'add', '.')
  git(wt, 'commit', '-m', `${name}: add ${file}`)
}
branchIn('feat-a', 'a.js')
branchIn('feat-b', 'b.js')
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
const gates: string[] = []
const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
  gates.push(o.step)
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
  // As the server wires it: a child whose landing still runs is not done.
  landing: (id) => reviews.landing(id)
})
const reviews = new MergeReviews({
  registry,
  store,
  queue,
  onLanded: (l) => batches.landed(l),
  hold: (s, l) => batches.hold(s, l),
  onFlightEnd: (s) => {
    if (s.masterId && !s.parentId) batches.schedule(s.masterId)
  }
})
batches.attach()
setBatches(batches)
setMergeReviews(reviews)

const ws = await registry.createWorkspace(repo, 'landing-order')
const project = await registry.createProject(ws.id, 'Proof', 'local')
const thread = (title: string, extra: Record<string, unknown> = {}) =>
  registry.create({ provider: 'claude', model: 'claude-sonnet-5-5', reasoning: 'low', agentType: 'implementer', permission: 'auto', projectId: project.id, threadType: 'implementation', parentId: null, title, ...extra })
const master = await thread('Landing order master', { threadType: 'chat', agentType: 'orchestrator' })
registry.setMaster(master.id, true)
const a = await thread('Thread A', { masterId: master.id })
const b = await thread('Thread B', { masterId: master.id })
const say = (name: string): string => `sleep 0.3; echo "${name} $(git rev-parse HEAD)" >> ${order}`
batches.setRules(master.id, {
  land: 'as-they-finish',
  steps: [
    { id: 'land', name: 'Land', kind: 'land' },
    { id: 'dev', name: 'Deploy to dev', kind: 'shell', run: say('dev'), when: 'each-landing' },
    { id: 'check', name: 'Check dev', kind: 'shell', run: say('check'), when: 'each-landing' },
    { id: 'gate', name: 'Gate', kind: 'gate' },
    { id: 'smoke', name: 'Smoke', kind: 'shell', run: say('smoke') }
  ],
  then: 'notify'
})
// Both threads are done with their work; what is left of each is its landing.
registry.markStatusForProof(a.id, 'done')
registry.markStatusForProof(b.id, 'done')

// ── the two landings, back to back ──────────────────────────────────────
console.log('\n[1] two threads call merge_branch back to back')
const [landA, landB] = await Promise.all([
  reviews.mergeBranch(registry.get(a.id)!, { branch: 'feat-a' }),
  reviews.mergeBranch(registry.get(b.id)!, { branch: 'feat-b' })
])
check('feat-a landed', /^LANDED/.test(landA) || landA.includes('master is at'), landA.slice(0, 140))
check('feat-b landed, rebased onto the first', landB.includes('rebased onto master first'), landB.slice(0, 160))
await until('the batch to finish', () => batches.get(master.id).finishedAt !== null)
const head = git(repo, 'rev-parse', 'master')
check('master holds both branches', git(repo, 'log', '--format=%s', 'master').split('\n').slice(0, 2).join(' | ') === 'feat-b: add b.js | feat-a: add a.js', git(repo, 'log', '--oneline', '-3', 'master').replace(/\n/g, ' | '))
check('origin holds the head', originMaster() === head, `${originMaster().slice(0, 10)} vs ${head.slice(0, 10)}`)

// ── the order the steps ran in ──────────────────────────────────────────
console.log('\n[2] the order')
const ran = lines()
console.log(ran.map((l) => `      ${l.slice(0, 20)}`).join('\n'))
check("each landing's two steps ran, then the gate, then the smoke step", ran.map((l) => l.split(' ')[0]).join(' ') === 'dev check dev check gate smoke', ran.map((l) => l.split(' ')[0]).join(' '))
check('the gate and the smoke step ran on the final head', ran.filter((l) => /^(gate|smoke) /.test(l)).every((l) => l.endsWith(head)), head.slice(0, 10))

// ── the end ran once and said so ────────────────────────────────────────
console.log('\n[3] the end')
const state = batches.get(master.id)
check('every step passed', state.steps.every((s) => s.status === 'passed'), state.steps.map((s) => `${s.id}:${s.status}`).join(' '))
check('the land step counts both', state.steps[0].detail === '2 of 2 landed', state.steps[0].detail)
check('the gate ran once', gates.join() === 'gate', gates.join())
const done = told.filter((t) => t.includes('The batch is done'))
check('the master was told once that the batch is done', done.length === 1, JSON.stringify(told.map((t) => t.slice(0, 90))))
check('the batch is closed', !batches.open(master.id))

batches.dispose()
await registry.close()
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
