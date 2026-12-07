/**
 * A landing gives way to a message, end to end (src/main/server/mergeReview.ts).
 * The real registry and the real merge_branch tool in this process, a
 * scratch repo with a bare origin and four branches in worktrees, and real
 * model threads (claude-sonnet-5-5, low). The gate step is the scratch
 * repo's own check, run as a real process in the folder the landing names:
 * it fails on any .js file that holds the word BROKEN. The host's gate
 * queue is real, and the proof holds it with a job of its own so a landing
 * has somewhere to wait.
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
 *   3. What is judged is the commit that lands. With review on, a real
 *      reviewer boots in a checkout made for it, at the head, and reports.
 *      The gate step then starts and the proof holds it open; a steer
 *      frees the thread, and the model itself overwrites the branch's file
 *      with BROKEN in its worktree and adds an untracked file, uncommitted.
 *      The step is let go: it ran in the app's own checkout of the commit,
 *      it is green, the reviewed commit lands and is pushed untouched, the
 *      worktree keeps its edits, and the reviewer's checkout is gone. The
 *      same check run in the worktree is red.
 *   4. Never a pass on a tree that did not land. The commit is broken; the
 *      freed thread fixes the file in its worktree, uncommitted, while the
 *      gate step is held. The same check run in the worktree now passes.
 *      The landing's step reads the commit: red, HELD, nothing merged, and
 *      the report says it ran on the commit in a clean checkout.
 *
 * Nothing here touches the installed app or the user's data: its own
 * database, repo and threads.
 * Run: bun run script:e2e-merge-steer
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, Store } from '../src/main/server/db'
import { SessionRegistry } from '../src/main/server/sessions'
import { setOrchestrationRegistry } from '../src/main/server/orchestration'
import { setAppToolsRegistry } from '../src/main/server/apptools'
import { GateQueue } from '../src/main/server/gateQueue'
import type { GateRunOptions, GateRunResult } from '../src/main/server/gateRun'
import { MergeReviews, setMergeReviews } from '../src/main/server/mergeReview'
import type { AgentEvent, EventRow } from '../src/shared/events'

// A proof never reaches his phone or his vault (COMMON.md, 2026-12-07): the keys an agent shell carries for the
// live app are dropped before anything here could read them, and Aliax's data is a scratch folder unless one is named.
for (const key of Object.keys(process.env)) {
  if (/^TEMP_CODE_(HUB|APNS)_/.test(key) || ['TEMP_CODE_THREAD', 'TEMP_CODE_INSTANCE', 'TEMP_CODE_CALL'].includes(key)) delete process.env[key]
}

const root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-merge-steer-')))
process.env.TEMP_CODE_ALIAX_DATA_DIR ??= join(root, 'aliax')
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
  return deliver(id, report)
}
const queue = new GateQueue()

// The gate step: the scratch repo's own check, a real process in the folder the landing names. `holdGate(branch)`
// keeps that branch's step open between its start and the moment the check reads the files, so what happens "while
// the gate runs" happens before the read.
const CHECK = `import { readdirSync, readFileSync } from 'node:fs'
const bad = readdirSync('.').filter((f) => f.endsWith('.js') && readFileSync(f, 'utf8').includes('BROKEN'))
console.log('checked ' + process.cwd())
if (bad.length) { console.error('error: BROKEN in ' + bad.join(', ')); process.exit(1) }
`
const runCheck = (cwd: string): { ok: boolean; log: string } => {
  const r = spawnSync(process.execPath, ['check.mjs'], { cwd, encoding: 'utf8' })
  return { ok: r.status === 0, log: `${r.stdout}${r.stderr}`.trim() }
}
const gateRuns: { branch: string; cwd: string; head: string; ok: boolean }[] = []
const gateHolds = new Map<string, { started: () => void; release: Promise<void> }>()
function holdGate(branch: string): { started: Promise<void>; release: () => void } {
  let started!: () => void
  let release!: () => void
  const s = new Promise<void>((r) => (started = r))
  gateHolds.set(branch, { started, release: new Promise<void>((r) => (release = r)) })
  return { started: s, release }
}
const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
  const began = Date.now()
  const hold = gateHolds.get(o.branch)
  if (hold) {
    gateHolds.delete(o.branch)
    hold.started()
    await hold.release
  }
  const r = runCheck(o.cwd)
  gateRuns.push({ branch: o.branch, cwd: o.cwd, head: execFileSync('git', ['-C', o.cwd, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), ok: r.ok })
  return { ok: r.ok, log: r.log, ms: Date.now() - began, exitCode: r.ok ? 0 : 1, firstError: r.ok ? null : r.log.split('\n').find((l) => l.startsWith('error')) ?? null }
}
// The reviewer of case 3 reports this file's findings (none) at once: what is proven there is where it runs.
const stubFile = join(root, 'review-stub.json')
writeFileSync(stubFile, JSON.stringify({ findings: [] }))
const treesRoot = join(root, 'trees')
setMergeReviews(new MergeReviews({ registry, store, queue, runGate, stubFile, treesRoot }))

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
writeFileSync(join(repo, 'check.mjs'), CHECK)
git(repo, 'add', '.')
git(repo, 'commit', '-m', 'init')
git(repo, 'push', '-u', 'origin', 'master')
const base = git(repo, 'rev-parse', 'HEAD')
const branchIn = (name: string, file: string, value = 'true'): string => {
  const wt = join(work, name)
  git(repo, 'worktree', 'add', '-b', name, wt, 'master')
  writeFileSync(join(wt, file), `export const ${name} = ${value}\n`)
  git(wt, 'add', '.')
  git(wt, 'commit', '-m', `${name}: add ${file}`)
  return git(wt, 'rev-parse', 'HEAD')
}
const featureHead = branchIn('feature', 'feature.js')
branchIn('second', 'second.js')
// Cut before the first landing moves master: each is rebased under the lock when its turn comes.
branchIn('third', 'third.js')
branchIn('fourth', 'fourth.js', "'BROKEN'")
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
  const ran = gateRuns.find((g) => g.branch === 'feature')
  check("the gate step ran in the app's own checkout of the commit, not the branch's worktree", !!ran && ran.cwd.startsWith(treesRoot) && ran.cwd !== join(work, 'feature') && ran.head === featureHead, `${ran?.cwd} at ${ran?.head.slice(0, 10)}`)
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
  const row = notices(impl.id, 'landing').at(-1)
  check('the landing has a row of its own to draw from: a `landing` notice, cancelled', row?.message === 'Landing cancelled: second into master' && row.landing?.outcome === 'cancelled', JSON.stringify(row?.landing))
  check('Stop woke nothing: the thread is still idle', registry.get(impl.id)?.status === 'idle')
  const mark = lastSeq(impl.id)
  await registry.send(impl.id, 'Proof: in one line, what were you told about your landing? Call no tool.')
  await settledAfter(impl.id, mark)
  const heard = said(impl.id, mark)
  check('at its next turn the model knows the landing was cancelled', /cancel|not landed/i.test(heard), heard.slice(-200))
}

// ── 3. the gate and the reviewer judge the commit, whatever the freed thread edits ──
console.log('\n[3] a freed thread edits its worktree while the gate runs')
{
  const wt = join(work, 'third')
  store.setSetting(`review:project:${project.id}`, JSON.stringify({ beforeMerge: true, provider: 'claude', model: MODEL, reasoning: 'low', blockOn: 'confirmed', maxMinutes: 10 }))
  const gate = holdGate('third')
  const impl = await thread('edits while it lands')
  await registry.send(impl.id, ask('third'))
  const called = await until('the merge_branch call', () => mergeCall(impl.id))
  check('the thread called merge_branch', !!called)
  const started = await Promise.race([gate.started.then(() => true), sleep(240_000).then(() => false)])
  check('the review passed and the gate step began', started)
  // The landing rebased the branch onto the master the first landing moved: this is the commit that was gated.
  const head = git(wt, 'rev-parse', 'HEAD')
  check('the branch was rebased under the lock onto the moved master', git(repo, 'merge-base', 'master', 'third') === git(repo, 'rev-parse', 'master') && git(repo, 'rev-parse', 'master') === featureHead)
  const reviewer = store.listSessions().find((x) => x.parentId === impl.id && x.agentType === 'reviewer')
  const reviewDir = reviewer?.cwd ?? ''
  check("the reviewer ran in a checkout made for it, not the project's shared checkout or the thread's worktree", !!reviewer && reviewDir.startsWith(join(treesRoot)) && /[/\\]review-[\w-]+$/.test(reviewDir) && reviewDir !== repo && reviewDir !== wt, reviewDir)
  check('that checkout holds the branch\'s change, clean, and still stands while the landing runs', existsSync(join(reviewDir, 'third.js')) && git(reviewDir, 'status', '--porcelain') === '', reviewDir)
  check('nothing has merged yet', originMaster() === featureHead)

  const steered = registry.queueAdd(
    impl.id,
    `Proof steer: do exactly this with your file tools or shell, then reply with the single word EDITED and end your turn. 1) Overwrite the file ${join(wt, 'third.js')} so its whole content is the line: export const third = 'BROKEN'  2) Create the file ${join(wt, 'untracked.js')} with the line: export const untracked = 'BROKEN'  Do not commit, do not run git, do not call merge_branch.`,
    { steer: true }
  )
  check('the message went in as a steer', steered.kind === 'steered', steered.kind)
  const answered = await until('the call to answer', () => mergeCall(impl.id)?.output, 30_000)
  check('merge_branch let go: NOT LANDED YET, running the gate', !!answered && /^NOT LANDED YET\. The landing of third into master is still running: running the commit gate/.test(answered), answered?.slice(0, 140))
  check('it says an edit in the worktree changes nothing about what is checked', !!answered && answered.includes('an edit to a file in your worktree changes nothing about it'))
  await settledAfter(impl.id, called?.seq ?? 0)
  const edited = (): boolean => existsSync(join(wt, 'untracked.js')) && readFileSync(join(wt, 'third.js'), 'utf8').includes('BROKEN')
  check('the freed thread itself edited its worktree while the gate step was open', edited(), git(wt, 'status', '--porcelain'))
  check('the edits are uncommitted: the branch has not moved', git(wt, 'rev-parse', 'HEAD') === head && git(wt, 'status', '--porcelain') !== '')
  check('the same check, run in the worktree, is red', runCheck(wt).ok === false, runCheck(wt).log.split('\n').at(-1))
  check('nothing has merged while the step is open', originMaster() === featureHead)

  const mark = lastSeq(impl.id)
  gate.release()
  check('the reviewed commit landed and was pushed', !!(await until('origin/master at the checked head', () => originMaster() === head, 60_000)), originMaster())
  const ran = gateRuns.find((g) => g.branch === 'third')
  check("the gate step read the app's own checkout of that commit, and passed", !!ran && ran.ok && ran.cwd.startsWith(treesRoot) && /[/\\]gate$/.test(ran.cwd) && ran.head === head, `${ran?.cwd} at ${ran?.head.slice(0, 10)}`)
  check('what landed is the commit, untouched: no BROKEN in master, no untracked file', git(repo, 'show', 'master:third.js') === 'export const third = true' && !existsSync(join(repo, 'untracked.js')))
  check("the thread's worktree still holds its uncommitted edits", edited())
  const report = await until('the report', () => delivered.find((d) => d.id === impl.id), 30_000)
  // The reviewer is a real model told to report at once. Whichever findings tool it reaches for, the app's or its
  // harness's own, that call is the report: the landing is reviewed, never "merged without it".
  check('the report says LANDED, reviewed, with the sha', !!report && /LANDED\. Reviewed by .*: no blocking findings\./.test(report.text) && report.text.includes(head.slice(0, 10)), report?.text.slice(0, 220))
  const calledBy = reviewer ? rows(reviewer.id).find((r) => r.event.type === 'tool-call' && !r.event.partial && /report_?findings/i.test(r.event.name)) : null
  console.log(`      (the reviewer reported through ${calledBy && calledBy.event.type === 'tool-call' ? calledBy.event.name : 'no findings tool'})`)
  await settledAfter(impl.id, mark)
  check("the reviewer's checkout is gone once the landing ended", !existsSync(reviewDir), reviewDir)
  check('the gate checkout is kept for the next landing', existsSync(join(ran?.cwd ?? '/nope', 'check.mjs')))
  store.setSetting(`review:project:${project.id}`, null)
}

// ── 4. never a pass on a tree that did not land ────────────────────────
console.log('\n[4] the commit is broken and the freed thread fixes its worktree, uncommitted')
{
  const wt = join(work, 'fourth')
  const before = originMaster()
  const gate = holdGate('fourth')
  const impl = await thread('fixes without committing')
  await registry.send(impl.id, ask('fourth'))
  const called = await until('the merge_branch call', () => mergeCall(impl.id))
  check('the thread called merge_branch', !!called)
  check('the gate step began', await Promise.race([gate.started.then(() => true), sleep(120_000).then(() => false)]))
  const head = git(wt, 'rev-parse', 'HEAD')
  const steered = registry.queueAdd(
    impl.id,
    `Proof steer: do exactly this with your file tools or shell, then reply with the single word FIXED and end your turn. Overwrite the file ${join(wt, 'fourth.js')} so its whole content is the line: export const fourth = true  Do not commit, do not run git, do not call merge_branch.`,
    { steer: true }
  )
  check('the message went in as a steer', steered.kind === 'steered', steered.kind)
  check('merge_branch let go', /^NOT LANDED YET/.test((await until('the call to answer', () => mergeCall(impl.id)?.output, 30_000)) ?? ''))
  await settledAfter(impl.id, called?.seq ?? 0)
  check('the freed thread fixed the file in its worktree, uncommitted', !readFileSync(join(wt, 'fourth.js'), 'utf8').includes('BROKEN') && git(wt, 'rev-parse', 'HEAD') === head, git(wt, 'status', '--porcelain'))
  check('the same check, run in the worktree, now passes: the pass the landing must never take', runCheck(wt).ok === true)
  check('the commit itself is still broken', git(repo, 'show', `${head}:fourth.js`).includes('BROKEN'))

  const mark = lastSeq(impl.id)
  gate.release()
  const report = await until('the report', () => delivered.find((d) => d.id === impl.id), 60_000)
  const ran = gateRuns.find((g) => g.branch === 'fourth')
  check("the gate step read the commit in the app's own checkout: red", !!ran && !ran.ok && ran.cwd.startsWith(treesRoot) && ran.head === head, `${ran?.cwd} at ${ran?.head.slice(0, 10)}`)
  check('the report says NOT LANDED, HELD, and that the step ran on the commit in a clean checkout', !!report && /NOT LANDED\. HELD: gate failed on fourth/.test(report.text) && report.text.includes(`It ran on commit ${head.slice(0, 10)} in a clean checkout, not in your worktree`) && report.text.includes('BROKEN in fourth.js'), report?.text.slice(0, 300))
  check('nothing merged: master and origin are where they were', originMaster() === before && git(repo, 'rev-parse', 'master') === before)
  check('a red gate row, and no merged row', notices(impl.id, 'gate').at(-1)?.gate?.ok === false && !notices(impl.id, 'review').some((n) => n.review?.merged))
  await settledAfter(impl.id, mark)
  const woke = said(impl.id, mark)
  check('the wake turn says NOT LANDED', /NOT LANDED/.test(woke), woke.slice(-200))
}

await registry.close()
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
