/**
 * A landing gives way to a message, end to end (src/main/server/mergeReview.ts).
 * The real registry and the real merge_branch tool in this process, a
 * scratch repo with a bare origin and two branches in worktrees, and real
 * model threads (claude-sonnet-5-5, low). The gate step is stubbed green
 * (TEMP_CODE_GATE_STUB); the host's gate queue is real, and the proof
 * holds it with a job of its own so a landing has somewhere to wait.
 *
 *   1. A thread calls merge_branch and its landing waits in the gate
 *      queue. A steer goes into the turn: the call answers within seconds
 *      with NOT LANDED YET and where the landing stands, origin has not
 *      moved, and the model answers the steer. The queue is then freed:
 *      the branch lands and is pushed, the outcome reaches the thread as a
 *      <merge-report> with no row of its own, and the thread's wake turn
 *      says LANDED with the sha.
 *   2. A second thread's landing waits the same way and the person presses
 *      Stop: the landing is cancelled, nothing is merged when its turn in
 *      the queue comes, no report wakes the thread, and the line held for
 *      its next turn tells the model so.
 *
 * Nothing here touches the installed app or the user's data: its own
 * database, repo and threads.
 * Run: bun run script:e2e-merge-steer
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, Store } from '../src/main/server/db'
import { SessionRegistry } from '../src/main/server/sessions'
import { setOrchestrationRegistry } from '../src/main/server/orchestration'
import { setAppToolsRegistry } from '../src/main/server/apptools'
import { GateQueue } from '../src/main/server/gateQueue'
import { MergeReviews, setMergeReviews } from '../src/main/server/mergeReview'
import type { AgentEvent, EventRow } from '../src/shared/events'

process.env.TEMP_CODE_GATE_STUB = JSON.stringify([{ step: 'gate', ok: true, log: 'stub: the gate passed' }])

const root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-merge-steer-')))
const store = new Store(openDb(join(root, 'app.db')))
const registry = new SessionRegistry(store)
setOrchestrationRegistry(registry)
setAppToolsRegistry(registry)
registry.hostName = () => 'e2e-host'

// What a landing with no call on it hands the thread, seen on its way in.
const delivered: { id: string; text: string; quiet?: boolean }[] = []
const deliver = registry.deliverAgentReport.bind(registry)
registry.deliverAgentReport = (id, report) => {
  delivered.push({ id, text: report.text, quiet: report.quiet })
  deliver(id, report)
}
const queue = new GateQueue()
setMergeReviews(new MergeReviews({ registry, store, queue }))

let failures = 0
const check = (name: string, ok: boolean, detail = ''): boolean => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
  return ok
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function until<T>(name: string, read: () => T | null | undefined | false, timeoutMs = 120_000): Promise<T | null> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const v = read()
    if (v) return v
    await sleep(200)
  }
  console.log(`      (gave up waiting for ${name})`)
  return null
}
const rows = (id: string, after = 0): EventRow[] => registry.eventsAfter(id, after)
const lastSeq = (id: string): number => rows(id).at(-1)?.seq ?? 0
const isSettle = (e: AgentEvent): boolean => e.type === 'turn-complete' || (e.type === 'status' && (e.status === 'waiting' || e.status === 'error'))
const settledAfter = (id: string, seq: number, timeoutMs = 240_000): Promise<EventRow | null> =>
  until(`a settle of ${id} after ${seq}`, () => rows(id, seq).find((r) => isSettle(r.event)), timeoutMs)
const said = (id: string, after = 0): string =>
  rows(id, after)
    .filter((r) => r.event.type === 'assistant-text' && !r.event.delta)
    .map((r) => (r.event as { text: string }).text)
    .join(' ')
/** The merge_branch call a thread made after a row, and its answer once it has one. */
const mergeCall = (id: string, after = 0): { seq: number; output: string | null } | null => {
  const list = rows(id, after)
  const call = list.find((r) => r.event.type === 'tool-call' && !r.event.partial && r.event.name.includes('merge_branch'))
  if (!call || call.event.type !== 'tool-call') return null
  const callId = call.event.callId
  const result = list.find((r) => r.event.type === 'tool-result' && r.event.callId === callId)
  return { seq: call.seq, output: result && result.event.type === 'tool-result' ? result.event.output : null }
}
const notices = (id: string, kind: string): Extract<AgentEvent, { type: 'notice' }>[] =>
  rows(id)
    .map((r) => r.event)
    .filter((e): e is Extract<AgentEvent, { type: 'notice' }> => e.type === 'notice' && e.kind === kind)

// ── the scratch repo: origin, master, two branches in worktrees ────────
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
writeFileSync(join(repo, 'sum.js'), 'export const sum = (a, b) => a + b\n')
git(repo, 'add', '.')
git(repo, 'commit', '-m', 'init')
git(repo, 'push', '-u', 'origin', 'master')
const base = git(repo, 'rev-parse', 'HEAD')
const branchIn = (name: string, file: string): string => {
  const wt = join(work, name)
  git(repo, 'worktree', 'add', '-b', name, wt, 'master')
  writeFileSync(join(wt, file), `export const ${name} = true\n`)
  git(wt, 'add', '.')
  git(wt, 'commit', '-m', `${name}: add ${file}`)
  return git(wt, 'rev-parse', 'HEAD')
}
const featureHead = branchIn('feature', 'feature.js')
branchIn('second', 'second.js')
// The box's git refuses a bare repo found by -C (safe.bareRepository): name it.
const originMaster = (): string => execFileSync('git', ['--git-dir', origin, 'rev-parse', 'master'], { encoding: 'utf8' }).trim()

const ws = await registry.createWorkspace(repo, 'merge-steer')
const project = await registry.createProject(ws.id, 'Proof', 'local')
const MODEL = 'claude-sonnet-5-5'
const thread = (title: string) =>
  registry.create({ provider: 'claude', model: MODEL, reasoning: 'low', agentType: 'implementer', permission: 'auto', projectId: project.id, threadType: 'implementation', parentId: null, title })
const ask = (branch: string): string =>
  `Proof run. Call the merge_branch tool right now with {"branch": "${branch}"} and nothing else: no task list, no command, no file read. If a message arrives while you work, do exactly what it says. Whenever you learn how the landing ended, reply with one line: "LANDED <sha>" or "NOT LANDED: <why>". Then stop.`

/** A job of the proof's own on the gate queue: landings wait behind it until `free`. */
function holdQueue(label: string): () => void {
  let free!: () => void
  void queue.run(label, () => new Promise<void>((r) => (free = r)))
  return () => free()
}

// ── 1. a steer takes the call off its landing; the landing lands and reports ──
console.log('\n[1] a steer into a turn that waits in merge_branch')
{
  const free = holdQueue('gate Proof blocker')
  const impl = await thread('steered lander')
  await registry.send(impl.id, ask('feature'))
  const called = await until('the merge_branch call', () => mergeCall(impl.id))
  check('the thread called merge_branch', !!called)
  check('its landing waits in the gate queue behind the blocker', !!(await until('land feature on the queue', () => queue.labels.includes('land feature'), 30_000)), queue.labels.join(' | '))
  await sleep(1500)
  check('the call is still open before the steer', mergeCall(impl.id)?.output === null)

  const sentAt = Date.now()
  const steered = registry.queueAdd(impl.id, 'Proof steer: reply with the single word PINEAPPLE and end your turn. Call no tool.', { steer: true })
  check('the message went in as a steer', steered.kind === 'steered', steered.kind)
  const answered = await until('the call to answer', () => mergeCall(impl.id)?.output, 30_000)
  const tookMs = Date.now() - sentAt
  check('merge_branch answered within 5 s of the steer', !!answered && tookMs < 5000, `${tookMs} ms`)
  check('it says NOT LANDED YET and where the landing stands', !!answered && /^NOT LANDED YET\. The landing of feature into master is still running: in the gate queue behind 1 \(gate Proof blocker\)/.test(answered), answered?.slice(0, 160))
  check('origin/master has not moved', originMaster() === base)
  check('the landing is still on the queue', queue.labels.includes('land feature'))
  await settledAfter(impl.id, called?.seq ?? 0)
  check('the model answered the steer', /PINEAPPLE/i.test(said(impl.id)), said(impl.id).slice(-160))
  check('no report yet, and origin still has not moved', delivered.length === 0 && originMaster() === base)

  const mark = lastSeq(impl.id)
  free()
  check('the branch landed and was pushed', !!(await until('origin/master at the feature head', () => originMaster() === featureHead, 60_000)), originMaster())
  const report = await until('the report', () => delivered.find((d) => d.id === impl.id), 30_000)
  check('the outcome went to the thread as a quiet <merge-report> that says LANDED', !!report && report.quiet === true && /^<merge-report>\nThe landing merge_branch began \(feature into master\) has ended, and no call was left waiting on it: this is its whole outcome\. LANDED\. Merged feature into master\./.test(report.text), report?.text.slice(0, 200))
  await settledAfter(impl.id, mark)
  const woke = said(impl.id, mark)
  check('the wake turn says LANDED with the sha', /\bLANDED\b/.test(woke) && !/NOT LANDED/.test(woke) && woke.includes(featureHead.slice(0, 7)), woke.slice(-200))
  check('no agent-report row: the landing rows are the record', !rows(impl.id).some((r) => r.event.type === 'agent-report'))
  const review = notices(impl.id, 'review').at(-1)?.review
  check('the merged row and the gate row are in the transcript', review?.merged === true && review.pushed === true && notices(impl.id, 'gate').at(-1)?.gate?.ok === true)
  check('exactly one report, and nothing kept as promised', delivered.length === 1 && store.getSetting(`landing:promised:${impl.id}`) === null)
}

// ── 2. Stop under a landing cancels it before the merge ────────────────
console.log('\n[2] Stop on a turn that waits in merge_branch')
{
  const free = holdQueue('gate Proof blocker two')
  const impl = await thread('stopped lander')
  await registry.send(impl.id, ask('second'))
  check('the thread called merge_branch', !!(await until('the merge_branch call', () => mergeCall(impl.id))))
  check('its landing waits in the gate queue', !!(await until('land second on the queue', () => queue.labels.includes('land second'), 30_000)), queue.labels.join(' | '))
  await sleep(1500)
  await registry.interrupt(impl.id)
  const line = await until('the line held for the next turn', () => registry.heldNotices(impl.id).find((t) => t.includes('<merge-report>')), 40_000)
  check('the thread is owed a line that says CANCELLED before the merge', !!line && /NOT LANDED\. CANCELLED before the merge: .* while it was in the gate queue behind 1 \(gate Proof blocker two\)/.test(line), line?.slice(0, 260))
  check('the turn is over', registry.get(impl.id)?.status === 'idle', registry.get(impl.id)?.status)
  free()
  await sleep(2000)
  check('its turn in the queue ran nothing: origin/master is where the first landing left it', originMaster() === featureHead && !queue.busy)
  check('no gate row, no review row, no report', notices(impl.id, 'gate').length === 0 && notices(impl.id, 'review').length === 0 && !delivered.some((d) => d.id === impl.id))
  check('Stop woke nothing: the thread is still idle', registry.get(impl.id)?.status === 'idle')
  const mark = lastSeq(impl.id)
  await registry.send(impl.id, 'Proof: in one line, what were you told about your landing? Call no tool.')
  await settledAfter(impl.id, mark)
  const heard = said(impl.id, mark)
  check('at its next turn the model knows the landing was cancelled', /cancel|not landed/i.test(heard), heard.slice(-200))
}

await registry.close()
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
