/**
 * Landings that do not wait in line, end to end, with times (docs/agents/review-before-merge.md "Conflicts are found
 * at the call", "A landing in line frees its call", "Landings that wait share one check").
 *
 * The real registry, the real merge_branch tool, the host's real gate queue and real git, on scratch repos with a bare
 * origin and one worktree per branch, in an isolated instance: its own database, its own Aliax folder, its own
 * checkouts, no key of the live app's. No model runs: each thread's merge_branch is called as its harness would call
 * it, and what a landing hands the thread afterwards is recorded and never delivered (a report would wake a model).
 * Each landing is a batch thread's, so it runs two steps side by side in the app's own checkout of the commit, as a
 * landing here does: a stand-in for the typecheck (a real process that waits CHECK_MS, the box's median being 3.6 min,
 * and fails on any .js file that holds the word BROKEN), and, where the code has it, the repo's real `guards` script,
 * run by the real runner (`bun run guards`, gateRun.ts): it fails on any .js file that holds the word FORBIDDEN.
 *
 * Each case starts with the repo's line held by another run, so every landing has a line to wait in; the clock starts
 * when that run lets go.
 *   1. Five clean branches.
 *   2. Three branches; the middle one conflicts with a commit already on master.
 *   3. Three branches; the middle one fails its check.
 *   4. Three branches; the middle one breaks a guard.
 *
 * It runs the same on master's code from before this change (the "before" times): run it there from a checkout of
 * that commit. Run: bun --preload scripts/lib/electron-stub.ts scripts/e2e-landing-queue.ts [--json out.json]
 */
import { execFile, execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { openDb, Store } from '../src/main/server/db'
import { SessionRegistry } from '../src/main/server/sessions'
import { setOrchestrationRegistry } from '../src/main/server/orchestration'
import { setAppToolsRegistry } from '../src/main/server/apptools'
import { GateQueue, lineOf } from '../src/main/server/gateQueue'
import * as gateRun from '../src/main/server/gateRun'
import type { GateRunOptions, GateRunResult } from '../src/main/server/gateRun'
import { MergeReviews } from '../src/main/server/mergeReview'
import type { SessionMeta } from '../src/shared/events'

for (const key of Object.keys(process.env)) {
  if (/^TEMP_CODE_(HUB|APNS)_/.test(key) || ['TEMP_CODE_THREAD', 'TEMP_CODE_INSTANCE', 'TEMP_CODE_CALL'].includes(key)) delete process.env[key]
}
const CHECK_MS = Number(process.env.CHECK_MS ?? 15_000)
const root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-landing-queue-')))
process.env.WINVM_DIR = join(root, 'winvm')
process.env.TEMP_CODE_ALIAX_DATA_DIR = join(root, 'aliax')
process.env.TEMP_CODE_USER_DATA = join(root, 'userData')
const store = new Store(openDb(join(root, 'app.db')))
const registry = new SessionRegistry(store)
setOrchestrationRegistry(registry)
setAppToolsRegistry(registry)
registry.hostName = () => 'proof-host'

/** What each thread was handed after its call let go: recorded, never delivered (no model runs here). */
const reports = new Map<string, { text: string; at: number }>()
registry.deliverAgentReport = (id, report) => {
  reports.set(id, { text: report.text, at: Date.now() })
  return true
}
registry.whisper = () => {}

const pexec = promisify(execFile)
const CHECK = `import { readdirSync, readFileSync } from 'node:fs'
await new Promise((r) => setTimeout(r, ${CHECK_MS}))
const bad = readdirSync('.').filter((f) => f.endsWith('.js') && readFileSync(f, 'utf8').includes('BROKEN'))
if (bad.length) { console.error('error: BROKEN in ' + bad.join(', ')); process.exit(1) }
console.log('checked ' + readdirSync('.').filter((f) => f.endsWith('.js')).sort().join(' '))
`
const GUARDS = `import { readdirSync, readFileSync } from 'node:fs'
const bad = readdirSync('.').filter((f) => f.endsWith('.js') && readFileSync(f, 'utf8').includes('FORBIDDEN'))
if (bad.length) { console.error('error: FORBIDDEN in ' + bad.join(', ')); process.exit(1) }
console.log('guards held')
`
const checks: { at: number; files: string; ok: boolean }[] = []
const guardRuns: { ok: boolean }[] = []
const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
  // The repo's own guards, by the real runner (the code before the guards step has none to ask for).
  if ((o.step as string) === 'guards') {
    const r = await gateRun.runGateStep(o)
    guardRuns.push({ ok: r.ok })
    return r
  }
  const began = Date.now()
  let ok = true
  let log = ''
  try {
    const r = await pexec(process.execPath, ['check.mjs'], { cwd: o.cwd, signal: o.signal })
    log = `${r.stdout}${r.stderr}`.trim()
  } catch (err) {
    ok = false
    log = String((err as { stderr?: string }).stderr ?? err).trim()
  }
  checks.push({ at: began, files: log.replace(/^checked /, ''), ok })
  return { ok, log, ms: Date.now() - began, exitCode: ok ? 0 : 1, firstError: ok ? null : log.split('\n')[0] }
}

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 'proof', GIT_AUTHOR_EMAIL: 'proof@example.invalid', GIT_COMMITTER_NAME: 'proof', GIT_COMMITTER_EMAIL: 'proof@example.invalid' }
  }).trim()
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
let failures = 0
const expect = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

interface Branch {
  name: string
  file: string
  value?: string
}
interface Outcome {
  name: string
  /** from the call to its answer */
  answerMs: number
  answer: string
  /** from the line's release to the landing's last word (its answer, or the report after a call let go) */
  doneMs: number
  word: string
  /** the landing's last word in full */
  text: string
}

async function scenario(title: string, branches: Branch[], onMaster?: { file: string; text: string }) {
  console.log(`\n── ${title}`)
  const dir = join(root, title.replace(/\W+/g, '-').toLowerCase())
  mkdirSync(dir)
  const origin = join(dir, 'origin.git')
  const repo = join(dir, 'repo')
  git(dir, 'init', '--bare', '-b', 'master', origin)
  git(dir, 'clone', origin, repo)
  git(repo, 'checkout', '-b', 'master')
  writeFileSync(join(repo, 'base.js'), 'export const base = 1\n')
  writeFileSync(join(repo, 'check.mjs'), CHECK)
  writeFileSync(join(repo, 'guards.mjs'), GUARDS)
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'proof', private: true, scripts: { guards: `node guards.mjs` } }, null, 2))
  git(repo, 'add', '.')
  git(repo, 'commit', '-m', 'init')
  git(repo, 'push', '-u', 'origin', 'master')
  for (const b of branches) {
    const wt = join(dir, b.name)
    git(repo, 'worktree', 'add', '-b', b.name, wt, 'master')
    writeFileSync(join(wt, b.file), b.value ?? `export const ${b.name.replace(/\W/g, '_')} = true\n`)
    git(wt, 'add', '.')
    git(wt, 'commit', '-m', `${b.name}: add ${b.file}`)
  }
  if (onMaster) {
    writeFileSync(join(repo, onMaster.file), onMaster.text)
    git(repo, 'add', '.')
    git(repo, 'commit', '-m', 'master moved')
    git(repo, 'push', 'origin', 'master')
  }
  const ws = await registry.createWorkspace(repo, title)
  const project = await registry.createProject(ws.id, title, 'local')
  const queue = new GateQueue()
  const reviews = new MergeReviews({ registry, store, queue, runGate, treesRoot: join(root, 'trees') })
  checks.length = 0
  guardRuns.length = 0
  // Another run holds the repo's line, as a landing or a batch's gate ahead would.
  let free!: () => void
  const ahead = queue.run('land ahead', () => new Promise<void>((r) => (free = r)), undefined, 'ahead', undefined, undefined, { what: 'land', line: await lineOf(repo) })
  const threads: SessionMeta[] = []
  for (const b of branches) threads.push(await registry.create({ provider: 'claude', model: 'claude-sonnet-5-5', reasoning: 'low', agentType: 'implementer', permission: 'auto', projectId: project.id, threadType: 'implementation', parentId: null, title: b.name }))
  const asked = new Map<string, { at: number; answer?: string; answeredAt?: number }>()
  for (const [i, t] of threads.entries()) {
    const call = { at: Date.now() } as { at: number; answer?: string; answeredAt?: number }
    asked.set(t.id, call)
    // A batch thread's landing: its typecheck, with the repo's guards beside it. A batch that holds nothing is asked
    // nothing (no `hold`), so each lands as it finishes.
    void reviews.mergeBranch({ ...t, masterId: 'proof-master' }, { branch: branches[i].name }).then((answer) => {
      call.answer = answer
      call.answeredAt = Date.now()
    })
    // In line (or answered) before the next one calls: the line's order is the order of the calls.
    for (let n = 0; n < 200 && !call.answer && !/gate queue/.test(reviews.landing(t.id) ?? ''); n++) await sleep(25)
  }
  await sleep(300)
  const answeredInLine = threads.map((t) => asked.get(t.id)!).filter((c) => c.answer).length
  const released = Date.now()
  free()
  await ahead
  const word = (t: SessionMeta): { text: string; at: number } | null => {
    const call = asked.get(t.id)!
    if (!call.answer) return null
    if (!call.answer.startsWith('NOT LANDED YET')) return { text: call.answer, at: call.answeredAt! }
    return reports.get(t.id) ?? null
  }
  for (let n = 0; n < 2400 && threads.some((t) => !word(t)); n++) await sleep(250)
  const outcomes: Outcome[] = threads.map((t, i) => {
    const call = asked.get(t.id)!
    const w = word(t)
    const text = w?.text ?? '(no outcome)'
    const verdict = /LANDED\. |^Merged/.test(text) && !/NOT LANDED\. /.test(text) ? 'landed' : /HELD/.test(text) ? 'held' : /conflicts/.test(text) ? 'conflict' : 'other'
    return { name: branches[i].name, answerMs: (call.answeredAt ?? Date.now()) - call.at, answer: (call.answer ?? '').slice(0, 90), doneMs: (w?.at ?? Date.now()) - released, word: verdict, text }
  })
  const master = git(repo, 'ls-tree', '--name-only', 'master').split('\n').filter((f) => f.endsWith('.js'))
  const originMaster = execFileSync('git', ['--git-dir', origin, 'rev-parse', 'master'], { encoding: 'utf8' }).trim()
  for (const o of outcomes) console.log(`  ${o.name.padEnd(8)} answered in ${(o.answerMs / 1000).toFixed(1)} s, ${o.word} ${(o.doneMs / 1000).toFixed(1)} s after the line let go — ${o.answer}`)
  console.log(`  checks run: ${checks.length} (${checks.map((c) => `${c.ok ? 'green' : 'red'}: ${c.files || 'BROKEN'}`).join('; ')}); guards runs: ${guardRuns.length} (${guardRuns.filter((g) => !g.ok).length} red)`)
  console.log(`  master holds: ${master.join(' ')}; origin at master: ${originMaster === git(repo, 'rev-parse', 'master')}`)
  return { title, outcomes, checks: checks.length, guards: guardRuns.length, answeredInLine, master, pushed: originMaster === git(repo, 'rev-parse', 'master'), lastMs: Math.max(...outcomes.map((o) => o.doneMs)) }
}

const results = []
const five = await scenario('five clean branches', ['a', 'b', 'c', 'd', 'e'].map((n) => ({ name: `br-${n}`, file: `${n}.js` })))
expect('every one of the five landed', five.outcomes.every((o) => o.word === 'landed'))
expect('master holds all five and origin has it', ['a', 'b', 'c', 'd', 'e'].every((n) => five.master.includes(`${n}.js`)) && five.pushed)
results.push(five)
const conflict = await scenario('a conflict in the middle', [
  { name: 'cf-a', file: 'a.js' },
  { name: 'cf-b', file: 'shared.js', value: 'export const shared = "branch"\n' },
  { name: 'cf-c', file: 'c.js' }
], { file: 'shared.js', text: 'export const shared = "master"\n' })
expect('the conflicting branch is refused with its file', conflict.outcomes[1].word === 'conflict' && /conflicts in shared\.js/.test(conflict.outcomes[1].text))
expect('the other two landed', conflict.outcomes[0].word === 'landed' && conflict.outcomes[2].word === 'landed')
results.push(conflict)
const red = await scenario('a failing check in the middle', [
  { name: 'rd-a', file: 'a.js' },
  { name: 'rd-b', file: 'b.js', value: "export const b = 'BROKEN'\n" },
  { name: 'rd-c', file: 'c.js' }
])
expect('the broken branch alone is held', red.outcomes[1].word === 'held' && red.outcomes[0].word === 'landed' && red.outcomes[2].word === 'landed')
expect('master never holds the broken file', !red.master.includes('b.js'))
results.push(red)
const guard = await scenario('a broken guard in the middle', [
  { name: 'gd-a', file: 'a.js' },
  { name: 'gd-b', file: 'b.js', value: "export const b = 'FORBIDDEN'\n" },
  { name: 'gd-c', file: 'c.js' }
])
expect('the guards ran at each landing', guard.guards > 0)
expect('the branch that breaks the guard alone is held', guard.outcomes[1].word === 'held' && /guards failed on gd-b/i.test(guard.outcomes[1].text) && guard.outcomes[0].word === 'landed' && guard.outcomes[2].word === 'landed')
expect('master never holds the forbidden file', !guard.master.includes('b.js'))
results.push(guard)

const out = process.argv.indexOf('--json')
if (out > 0) writeFileSync(process.argv[out + 1], JSON.stringify({ checkMs: CHECK_MS, results }, null, 2))
console.log(failures ? `\n${failures} FAILED` : '\nall passed')
process.exit(failures ? 1 : 0)
