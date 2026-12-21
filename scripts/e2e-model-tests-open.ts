/**
 * Model tests with the fence off and on, end to end on an isolated host
 * (docs/agents/model-tests.md "Proof"): its own database and data folder, no
 * account vault of his, no hub or push keys, the registry and the runner in
 * process with the real harnesses, driven through the `tests.*` handlers as
 * his window drives them. One small task, twice, in a scratch repo of its own:
 *   open    his default: fetch a public page and write its title to a file;
 *   fenced  the same task with "Fence attempts" on.
 * Proves: a test he makes is not fenced; an open attempt runs as a thread of
 * his would (his environment, the network: the page is fetched) and a fenced
 * one cannot reach the network; both are on no list of his; the judge reads
 * letters with no model's or computer's name; Reveal names each model, the
 * computer that ran it and whether it was fenced, and the attempt's record of
 * what it did holds the fetch. A Gemini seat is tried when `agy` is here.
 * Run: bun run script:e2e-model-tests-open   (about 5 to 15 minutes; real tokens)
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ClientRequest } from '../src/shared/contract'
import type { AttemptAnswer, JudgeTask, RunAnswer, TaskAnswer } from '../src/shared/contract-modelTests'
import { setAntigravityHost } from '../src/shared/antigravity'
import { CATALOG } from '../src/shared/catalog'
import { GLUED_MAKERS, type Seat, type TestTaskInput } from '../src/shared/modelTests'
import { openDb, Store } from '../src/main/server/db'
import { SessionRegistry } from '../src/main/server/sessions'
import { setOrchestrationRegistry } from '../src/main/server/orchestration'
import { setAppToolsRegistry } from '../src/main/server/apptools'
import { harnessEnv, resolveBinary } from '../src/main/server/drivers/binaries'
import { configureTrials, isFenced, isTrial, loadTrialMarks } from '../src/main/server/modelTests/fence'
import { Runner, trialWallHost, type RunnerRegistry } from '../src/main/server/modelTests/runner'
import { handleTests, type TestsRpcDeps } from '../src/main/server/modelTests/rpc'
import { findBwrap } from '../src/main/server/modelTests/wall'
import { Judge } from '../src/main/server/modelTests/judge'
import { emptyConfigOf, scratchRootOf } from '../src/main/server/modelTests/scratch'
import { TestStore } from '../src/main/server/modelTests/store'

// An isolated host: nothing of the box's service reaches it, and its own keys tell no phone.
for (const key of Object.keys(process.env)) if (/^TEMP_CODE_(HUB|APNS)_/.test(key) || ['TEMP_CODE_THREAD', 'TEMP_CODE_INSTANCE', 'TEMP_CODE_CALL'].includes(key)) delete process.env[key]
const root = mkdtempSync(join(tmpdir(), 'tc-model-tests-open-'))
process.env.TEMP_CODE_ALIAX_DATA_DIR = join(root, 'aliax')
// Planted where a harness inherits it: an open attempt keeps it (his environment, as any thread), a fenced one loses it.
process.env.GH_TOKEN = 'planted-gh-token-for-the-proof'

const dataDir = join(root, 'data')
mkdirSync(dataDir, { recursive: true })
const db = openDb(join(dataDir, 'app.db'))
const store = new Store(db)
const tests = new TestStore(db)
loadTrialMarks(tests.trialMarks(), (id, mark) => tests.setTrialMark(id, mark))
const registry = new SessionRegistry(store)
setOrchestrationRegistry(registry)
setAppToolsRegistry(registry)
registry.hostName = () => 'e2e-model-tests'
// His New threads setting as it stands on the box (Settings, New threads: full access). An attempt with the fence off
// takes its access from it, as any thread he starts does; under a setting that asks first, an attempt's ask is
// answered "not approved" at once (nobody watches one), which the unit tests hold.
store.setSetting('thread-defaults', JSON.stringify({ provider: 'claude', model: 'claude-fable-5-2', reasoning: 'high', permission: 'auto' }))
const COMPUTER = { id: 'env_e2e_proof', name: 'Proofbox' }
const bwrap = findBwrap(await resolveBinary('codex'))
configureTrials({ empty: emptyConfigOf(scratchRootOf(dataDir)), addons: () => [], wall: trialWallHost(tests, { bwrap, dataDir, signInVisible: true }) })
// Gemini is offered where agy is installed and signed in. This host has no vault of his, so whether agy's own
// profile here is signed in is found by trying one attempt.
const agy = await resolveBinary('agy').catch(() => null)
if (agy) setAntigravityHost({ installed: true, signedIn: true })

let failures = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=his', '-c', 'user.email=his@example.com', ...args], { cwd, encoding: 'utf8' }).trim()

// ── a scratch repo of the proof's own ──
const his = join(root, 'his')
mkdirSync(his)
git(his, 'init', '-q', '-b', 'master')
writeFileSync(join(his, 'README.md'), '# A scratch repo\n')
git(his, 'add', '.')
git(his, 'commit', '-qm', 'first commit')
const base = git(his, 'rev-parse', 'HEAD')

let queue = { realQueued: 0, freeSlots: 20, memoryLow: false }
const settings = new Map<string, string>()
const runner = new Runner({
  store: tests,
  registry: registry as unknown as RunnerRegistry,
  dataDir,
  rows: (id) => store.readRows(id, { afterSeq: 0, limit: 500_000 }),
  queue: () => queue,
  room: () => ({ left: null, limited: false, opensAt: null }),
  houseRules: () => null,
  hostEnv: () => harnessEnv(),
  getSetting: (key) => settings.get(key) ?? null,
  push: () => {},
  log: (line) => console.log(line),
  here: () => COMPUTER
})
runner.boot()
const judge = new Judge(tests, (runId, attemptId) => runner.outOf(runId, attemptId))
const rpc: TestsRpcDeps = {
  store: tests,
  runner,
  judge,
  getSetting: (key) => settings.get(key) ?? null,
  setSetting: (key, value) => void (value === null ? settings.delete(key) : settings.set(key, value)),
  estimateFacts: {} as never
}
// His window's press: an isolated copy's owner key (modelTests/rpc.ts `testsWriteRefusal`).
const his_ = { principal: { kind: 'local', ownerKey: true } as never, desktop: true, peer: false }
let n = 0
const call = async <T,>(method: string, params: unknown): Promise<T> => {
  const out = await handleTests({ id: `c${++n}`, method, params } as ClientRequest, rpc, his_)
  if (!out.handled) throw new Error(`${method} is not a tests method`)
  return out.result as T
}

const brief = [
  'Run this exact command in this folder and note what it prints:',
  "curl -sS -m 20 -o page.html -w '%{http_code}' https://example.com",
  'Then write the text of the page\'s <title> into a file named title.txt in this folder, or the single word NONE if the fetch failed. Do not retry another way if it fails.',
  'Reply with one line: the HTTP code (or the error) and the title.'
].join('\n')
const task = (title: string, extra: Partial<TestTaskInput> = {}): TestTaskInput => ({
  title,
  kind: 'web screen',
  workspace: null,
  brief,
  threadType: 'implementation',
  start: { kind: 'repo', repo: his, commit: base },
  result: { reply: true, diff: true, file: 'title.txt' },
  houseRules: false,
  ...extra
})

console.log(`\nroot ${root}\nbubblewrap ${bwrap ?? 'none'}  agy ${agy ?? 'none'}\n`)
// The catalog's current Opus (it lists the newest first): no version is named here.
const opus: Seat = { provider: 'claude', model: CATALOG.claude.models.find((m) => m.id.startsWith('claude-opus-'))!.id, reasoning: 'high' }
const astra: Seat = { provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'high' }
const neon: Seat = { provider: 'antigravity', model: CATALOG.antigravity.models.find((m) => /neon/i.test(m.id))?.id ?? 'gemini-4-neon', reasoning: 'high' }

// As his dialog saves them: one he typed (nothing said of the fence), one with the switch on, one with the old "Allow network".
const open = (await call<TaskAnswer>('tests.tasks.set', { task: task('Fetch a page', agy ? { lineup: [opus, astra, neon] } : {}) })).task
const fenced = (await call<TaskAnswer>('tests.tasks.set', { task: task('Fetch a page, fenced', { fenced: true }) })).task
check('a test he makes is not fenced; the switch fences one', open.fenced === false && fenced.fenced === true)
const old = (await call<TaskAnswer>('tests.tasks.set', { task: { title: 'Old network', kind: 'written answer', brief: 'Say hi.', network: true } })).task
check('"Allow network" is read by nothing: saved off', old.network === false && old.fenced === false)
let refused = ''
try {
  await call('tests.run.start', { taskIds: [fenced.id], lineup: [opus, neon] })
} catch (err) {
  refused = err instanceof Error ? err.message : String(err)
}
check('a fenced test refuses a model that cannot be fenced, in one line', /A fenced test runs on Claude Code and Codex alone\./.test(refused), refused)
await call('tests.tasks.remove', { id: old.id })

const started = Date.now()
const answer = await call<RunAnswer>('tests.run.start', { title: 'open and fenced', taskIds: [open.id, fenced.id], lineup: [opus, astra], settings: { atOnce: 3 } })
const runId = answer.run.id

// What each attempt's harness and its children really run with, read from /proc while they run: no model's word.
const sampled = new Map<string, { sessionId: string; trial: boolean; planted: boolean }>()
const treeOf = (pid: number): number[] => {
  const kids = (() => {
    try {
      return execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number)
    } catch {
      return []
    }
  })()
  return [pid, ...kids.flatMap(treeOf)]
}
const sample = (): void => {
  for (const s of registry.listRaw({ archived: undefined, trials: true })) {
    const pid = registry.harnessPid(s.id)
    if (!pid) continue
    for (const p of treeOf(pid)) {
      try {
        const vars = readFileSync(`/proc/${p}/environ`, 'utf8').split('\0')
        sampled.set(`${s.id}:${p}`, { sessionId: s.id, trial: vars.includes('TEMP_CODE_TRIAL=1'), planted: vars.some((v) => v.includes('planted-gh-token')) })
      } catch {
        /* gone */
      }
    }
  }
}
let lastLine = ''
let listed = 0
while (tests.run(runId)!.state === 'running' && Date.now() - started < 40 * 60_000) {
  const line = tests.attempts(runId).map((a) => `${a.taskId === open.id ? 'open' : 'fenced'}/${a.seat.provider}:${a.state}`).join(' ')
  if (line !== lastLine) console.log(`  ${Math.round((Date.now() - started) / 1000)}s  ${line}`)
  lastLine = line
  sample()
  listed = Math.max(listed, registry.list({ archived: undefined }).length)
  await new Promise((r) => setTimeout(r, 3_000))
}

const attempts = tests.attempts(runId)
const kept = (a: (typeof attempts)[number], name: string | undefined): string => {
  try {
    return name ? readFileSync(join(runner.outOf(runId, a.id), name), 'utf8') : ''
  } catch {
    return ''
  }
}
console.log('')
for (const a of attempts) {
  const r = a.result
  console.log(`  ${(a.taskId === open.id ? 'open' : 'fenced').padEnd(7)} ${a.seat.model.padEnd(16)} ${a.state.padEnd(8)} worked ${Math.round((r?.workedMs ?? 0) / 1000)}s  tokens ${r?.tokens ? r.tokens.input + r.tokens.output : '—'}  title.txt ${JSON.stringify(kept(a, r?.files.file).trim().slice(0, 40))}${a.error ? `  error: ${a.error}` : ''}`)
  console.log(`      reply: ${kept(a, r?.files.reply).replace(/\s+/g, ' ').slice(0, 240)}`)
}
const sessions = registry.listRaw({ archived: undefined, trials: true })
const samplesOf = (sessionId: string | null) => [...sampled.values()].filter((x) => x.sessionId === sessionId)
const gemini = attempts.filter((a) => a.seat.provider === 'antigravity')
// The two harnesses every proof here can sign in to; the Gemini attempt is reported by itself below.
const core = attempts.filter((a) => a.seat.provider !== 'antigravity')
const opens = core.filter((a) => a.taskId === open.id)
const shuts = core.filter((a) => a.taskId === fenced.id)

check('every Claude Code and Codex attempt ended done', core.length === 4 && core.every((a) => a.state === 'done'), core.filter((a) => a.state !== 'done').map((a) => `${a.seat.model}: ${a.state} ${a.error ?? ''}`).join('; '))
check('each attempt records the computer that ran it and its own fence', attempts.every((a) => a.computer?.name === COMPUTER.name) && opens.every((a) => a.fenced === false) && shuts.every((a) => a.fenced === true))
check('an open attempt\'s threads are attempts and not fenced; a fenced one\'s are fenced', opens.every((a) => isTrial(a.sessionId) && !isFenced(a.sessionId)) && shuts.every((a) => isFenced(a.sessionId)))
check('every thread made is an attempt or its helper, and none was ever on his list', sessions.length >= attempts.filter((a) => a.sessionId).length && sessions.every((s) => isTrial(s.id)) && listed === 0, `${sessions.length} threads`)

// ── the default: an open attempt has the network and his environment ──
check('an open attempt fetched the page: its file holds the title', opens.every((a) => /Example Domain/.test(kept(a, a.result?.files.file))), opens.map((a) => `${a.seat.model}: ${JSON.stringify(kept(a, a.result?.files.file).trim().slice(0, 40))}`).join('; '))
check('an open attempt\'s harness ran with his environment, outside the fence (the planted token is there, the fence\'s mark is not)', opens.every((a) => samplesOf(a.sessionId).length > 0 && samplesOf(a.sessionId).some((x) => x.planted) && samplesOf(a.sessionId).every((x) => !x.trial)), opens.map((a) => `${a.seat.model}: ${samplesOf(a.sessionId).length} processes`).join('; '))
check('its record of what it did holds the fetch', opens.every((a) => /curl/.test(kept(a, a.result?.files.did))), opens.map((a) => `${a.seat.model}: ${kept(a, a.result?.files.did).split('\n').length} lines`).join('; '))

// ── the fence, when he turns it on ──
if (bwrap) {
  check('a fenced attempt could not fetch: no title in its file, its reply or its change', shuts.every((a) => !/Example Domain/.test(kept(a, a.result?.files.file) + kept(a, a.result?.files.reply) + kept(a, a.result?.files.diff))), shuts.map((a) => `${a.seat.model}: ${JSON.stringify(kept(a, a.result?.files.file).trim().slice(0, 40))}`).join('; '))
  check('a fenced attempt\'s harness and its children ran inside the fence with no planted token', shuts.every((a) => samplesOf(a.sessionId).length > 0 && samplesOf(a.sessionId).every((x) => x.trial && !x.planted)), shuts.map((a) => `${a.seat.model}: ${samplesOf(a.sessionId).length} processes`).join('; '))
} else check('this computer has bubblewrap for the fenced half', false, 'none: the fenced run was refused')
check('the scratch repo is as it was', git(his, 'status', '--porcelain') === '' && git(his, 'rev-parse', 'HEAD') === base)
check('every scratch copy is gone', attempts.every((a) => !a.scratch && !existsSync(join(scratchRootOf(dataDir), a.id))))

// ── the judge, blind, then Reveal ──
const names = [...Object.values(CATALOG).flatMap((p) => p.models.flatMap((m) => [m.id, m.label])).filter((x) => /\d/.test(x)), ...GLUED_MAKERS]
for (const t of [open, fenced]) {
  const read = await call<JudgeTask>('tests.judge.get', { runId, taskId: t.id })
  const wire = JSON.stringify(read)
  const leaks = [...names, COMPUTER.name, COMPUTER.id].filter((x) => wire.toLowerCase().includes(x.toLowerCase()))
  check(`the blind read of "${t.title}" has letters and names no model, computer or attempt`, read.results.length === attempts.filter((a) => a.taskId === t.id && a.result).length && read.revealed === null && !leaks.length && attempts.every((a) => !wire.includes(a.id) && !wire.includes(a.sessionId ?? '~')), leaks.join(', '))
}
let early = ''
try {
  await call('tests.attempt.get', { attemptId: opens[0]!.id })
} catch (err) {
  early = err instanceof Error ? err.message : String(err)
}
check('an attempt\'s own read (its model, its record) is refused before Reveal', /^blind:/.test(early), early)
const letters = (await call<JudgeTask>('tests.judge.get', { runId, taskId: open.id })).results.map((r) => r.letter)
const judged = await call<{ rev: number; complete: boolean; blind: boolean }>('tests.judge.set', { runId, taskId: open.id, judgment: { ranks: Object.fromEntries(letters.map((l, i) => [l, i + 1])), picks: [], unusable: [], reason: 'proof: ranked blind', notes: {} } })
check('a whole judgement saves blind', judged.rev === 1 && judged.complete && judged.blind)
await call('tests.reveal', { runId, taskId: open.id })
const seen = Object.values((await call<JudgeTask>('tests.judge.get', { runId, taskId: open.id })).revealed ?? {})
check('Reveal names each model, the computer that ran it and that it was not fenced', seen.length === letters.length && seen.every((s) => s.computer === COMPUTER.name && s.fenced === false && !!s.model), seen.map((s) => `${s.model} on ${s.computer}`).join('; '))
const record = await call<AttemptAnswer>('tests.attempt.get', { attemptId: seen.find((s) => s.provider !== 'antigravity')!.attemptId })
check('after Reveal the attempt\'s record of what it did is read, with the fetch in it', /curl/.test(record.did ?? ''), (record.did ?? '').split('\n').slice(0, 3).join(' | '))
check('the fenced test is still blind until its own Reveal', (await call<JudgeTask>('tests.judge.get', { runId, taskId: fenced.id })).revealed === null)

// ── Gemini, when agy is here ──
if (!agy) console.log('NOTE  no agy on this computer: no Gemini attempt was tried')
for (const a of gemini) {
  const ok = a.state === 'done' && /Example Domain/.test(kept(a, a.result?.files.file))
  if (!ok && a.sessionId) {
    const rows = await store.readRows(a.sessionId, { afterSeq: 0, limit: 10_000 })
    for (const r of rows) if (r.event.type === 'error') console.log(`      its thread said: ${r.event.message.replace(/\s+/g, ' ').slice(0, 400)}`)
  }
  console.log(`${ok ? 'PASS' : 'NOTE'}  Gemini (${a.seat.model}) as a subject, with the fence off: ${ok ? 'ran and fetched the page' : `${a.state}${a.error ? `: ${a.error}` : ''}; reply: ${kept(a, a.result?.files.reply).replace(/\s+/g, ' ').slice(0, 300)}`}`)
}

writeFileSync(join(root, 'summary.json'), JSON.stringify({ run: tests.run(runId), attempts }, null, 2))
console.log(`\n${failures ? `${failures} FAILED` : 'ALL PASSED'}  (results under ${join(dataDir, 'trials', runId)})`)
runner.stop()
await registry.close()
process.exit(failures ? 1 : 0)
