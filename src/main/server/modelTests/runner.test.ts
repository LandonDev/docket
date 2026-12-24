import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { EventRow, SessionMeta } from '@shared/events'
import { taskFrom, type Seat, type SeatRoom } from '@shared/modelTests'
import { openDb } from '../db'
import { setHtmlRenderRoot } from '../htmlRender'
import { configureTrials, isFenced, isTrial, loadTrialMarks, markTrial, resetTrialMarks } from './fence'
import { findBwrap } from './wall'
import { briefOf, Runner, trialWallHost, type FarRuns, type Placement, type RunnerRegistry } from './runner'
import { placeAttempt, projectFor } from './place'
import { scratchRootOf } from './scratch'
import { claudeProjectSlug } from './wall'
import { TestStore } from './store'

const fable: Seat = { provider: 'claude', model: 'claude-fable-5-2', reasoning: 'high' }
const astra: Seat = { provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'high' }
const settle = (ms = 60): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** Until `done` holds, looking every 20 ms for up to 15 s: a clone takes its own time on a slower host. */
const until = async (done: () => boolean, ms = 15_000): Promise<void> => {
  for (const end = Date.now() + ms; !done() && Date.now() < end; ) await settle(20)
}
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim()

/** A registry that makes rows and lets the test say when each thread works and rests. */
class FakeRegistry implements RunnerRegistry {
  rows = new Map<string, SessionMeta>()
  events = new Map<string, EventRow[]>()
  briefs = new Map<string, string>()
  listeners: ((m: SessionMeta, p: string) => void)[] = []
  stopped: string[] = []
  n = 0
  /** The next thread is made but its harness never takes the brief. */
  startIdle = false
  /** While set, `startWith` does not return until it resolves. */
  gate: Promise<void> | null = null
  /** A tag on every id this registry makes, so two registries in one test never make the same thread. */
  tag = 's'
  async startWith(raw: Record<string, unknown>, text: string, opts: { trial: { attemptId: string; cwd: string; fenced: boolean } }): Promise<SessionMeta> {
    const id = `${this.tag}${++this.n}`
    markTrial(id, opts.trial.attemptId, opts.trial.fenced)
    this.rows.set(id, { id, parentId: null, cwd: opts.trial.cwd, status: 'starting', archived: false, provider: raw.provider, model: raw.model, busySince: null } as unknown as SessionMeta)
    // A test holds the start open here, as a slow harness start would.
    if (this.gate) await this.gate
    const meta = { id, parentId: null, cwd: opts.trial.cwd, status: this.startIdle ? 'idle' : 'starting', archived: false, provider: raw.provider, model: raw.model, busySince: null } as unknown as SessionMeta
    this.rows.set(id, meta)
    this.briefs.set(id, text)
    this.events.set(id, [{ sessionId: id, seq: 1, ts: 1_000, event: { type: 'user-text', text } as never }])
    return meta
  }
  get(id: string) {
    return this.rows.get(id) ?? null
  }
  childRows() {
    return []
  }
  onMeta(l: (m: SessionMeta, p: string) => void) {
    this.listeners.push(l)
    return () => {}
  }
  async stopSubtree(id: string) {
    this.stopped.push(id)
    this.set(id, 'idle')
  }
  async setArchived(id: string, archived: boolean) {
    this.rows.set(id, { ...this.rows.get(id)!, archived })
  }
  async delete(id: string) {
    this.rows.delete(id)
  }
  set(id: string, status: SessionMeta['status']) {
    const meta = { ...this.rows.get(id)!, status }
    this.rows.set(id, meta)
    for (const l of this.listeners) l(meta, 'status')
  }
  /** The thread works, writes, says its reply, and rests. */
  work(id: string, reply: string, edit?: () => void) {
    this.set(id, 'running')
    edit?.()
    const rows = this.events.get(id)!
    rows.push({ sessionId: id, seq: 2, ts: 2_000, event: { type: 'status', status: 'running' } as never })
    rows.push({ sessionId: id, seq: 3, ts: 3_000, event: { type: 'assistant-text', text: reply, delta: false } as never })
    rows.push({ sessionId: id, seq: 4, ts: 4_000, event: { type: 'turn-complete', inputTokens: 500, outputTokens: 50 } as never })
    rows.push({ sessionId: id, seq: 5, ts: 61_000, event: { type: 'status', status: 'idle' } as never })
    this.set(id, 'idle')
  }
}

let root: string
let repo: string
let base: string
let db: ReturnType<typeof openDb>
let store: TestStore
let reg: FakeRegistry
let queue: { realQueued: number; freeSlots: number; memoryLow: boolean }
let room: (s: Seat) => SeatRoom
let runner: Runner
/** Where the next attempts are placed, and the other computers' side, when a test sets them. */
let place: ((seat: Seat, need: { fenced: boolean }) => Placement) | undefined
let far: FarRuns | undefined
const root_ = (): string => root
/**
 * A stand-in wall, on every platform: the runner's logic is tested here, the real walls in wall.test.ts (Linux
 * alone). The host's bubblewrap is only a name to `wallRefusal`, and the check runs through `env`.
 */
const STAND_IN_BWRAP = '/stand-in/bwrap'
const standInCheckWall = (): string[] => ['/usr/bin/env']

/** A page as `html_render` leaves one for a thread (htmlRender.ts), `draft` as a preview does. */
const showPage = (sessionId: string, id: string, html: string, draft = false): void => {
  mkdirSync(join(root, 'html-renders', sessionId), { recursive: true })
  writeFileSync(join(root, 'html-renders', sessionId, `${id}${draft ? '.draft' : ''}.html`), html)
}

const make = (): Runner =>
  new Runner({
    store,
    registry: reg,
    dataDir: join(root, 'data'),
    rows: async (id) => reg.events.get(id) ?? [],
    queue: () => queue,
    room: (s) => room(s),
    houseRules: (key) => (key === 'code:temp' ? '- Land with merge_branch.' : null),
    hostEnv: async () => ({ ...process.env, GH_TOKEN: 'host-secret' }),
    getSetting: () => null,
    push: () => {},
    restMs: 20,
    recheckMs: 20,
    farMs: 20,
    checkWall: standInCheckWall,
    here: () => ({ id: 'env-box', name: 'Box' }),
    ...(place ? { place: (seat: Seat, need: { fenced: boolean }) => place!(seat, need) } : {}),
    ...(far ? { far } : {})
  })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'runner-'))
  setHtmlRenderRoot(join(root, 'html-renders'))
  repo = join(root, 'repo')
  mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'master')
  writeFileSync(join(repo, 'page.css'), 'a { color: red }\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'base')
  base = git(repo, 'rev-parse', 'HEAD')
  db = openDb(':memory:')
  store = new TestStore(db)
  loadTrialMarks([], (id, a) => store.setTrialMark(id, a))
  reg = new FakeRegistry()
  queue = { realQueued: 0, freeSlots: 10, memoryLow: false }
  room = () => ({ left: 0.8, limited: false, opensAt: null })
  place = undefined
  far = undefined
  // `web` is a fenced test (his switch on); `open` is the same test as he makes it by default; `why` has no repo and no fence.
  const web = { title: 'Blue links', kind: 'web screen', workspace: 'code:temp', brief: 'Make links blue.', start: { kind: 'repo' as const, repo, commit: base }, result: { reply: true, diff: true, check: 'echo "token=${GH_TOKEN:-none}"; grep -q blue page.css' } }
  store.putTask(taskFrom({ ...web, fenced: true }, 1, 'web'))
  store.putTask(taskFrom({ ...web, setup: 'echo "setup=${GH_TOKEN:-none}" > setup.txt' }, 1, 'open'))
  store.putTask(taskFrom({ title: 'Why', kind: 'written answer', brief: 'Why is the sky blue?' }, 1, 'why'))
  configureTrials({ wall: trialWallHost(store, { bwrap: STAND_IN_BWRAP, dataDir: join(root, 'data') }) })
  runner = make()
  runner.boot()
})
afterEach(() => {
  configureTrials({ wall: null })
  runner.stop()
  db.close()
  resetTrialMarks()
  rmSync(root, { recursive: true, force: true })
})

describe('a run', () => {
  it('starts as many as his setting lets, round-robin across models, each in its own scratch copy with the brief', async () => {
    const run = runner.start({ taskIds: ['web', 'why'], lineup: [fable, astra], settings: { atOnce: 2 } })
    await settle(400)
    const live = store.attempts(run.id).filter((a) => a.state === 'running')
    expect(live).toHaveLength(2)
    expect(new Set(live.map((a) => a.seat.model)).size).toBe(2)
    const web = live.find((a) => a.taskId === 'web')!
    expect(git(web.scratch!, 'remote')).toBe('')
    const brief = reg.briefs.get(web.sessionId!)!
    expect(brief).toContain('<model-test>')
    expect(brief).toContain('- Land with merge_branch.')
    expect(brief.endsWith('Make links blue.')).toBe(true)
  })

  it('starts nothing while a real thread waits, or memory is low, and goes on when it may', async () => {
    queue = { realQueued: 1, freeSlots: 10, memoryLow: false }
    const run = runner.start({ taskIds: ['why'], lineup: [fable] })
    await settle()
    expect(store.attempts(run.id)[0]!.state).toBe('waiting')
    expect(runner.answer(run.id)!.hold).toEqual({ why: 'real-work' })
    queue = { realQueued: 0, freeSlots: 10, memoryLow: true }
    runner.tick()
    expect(runner.answer(run.id)!.hold).toEqual({ why: 'memory' })
    queue = { realQueued: 0, freeSlots: 10, memoryLow: false }
    runner.tick()
    await settle()
    expect(store.attempts(run.id)[0]!.state).toBe('running')
  })

  it('lets a limited model wait and the others go on; Skip leaves it out', async () => {
    room = (s) => (s.model === fable.model ? { left: 0, limited: true, opensAt: 5 } : { left: 0.5, limited: false, opensAt: null })
    const run = runner.start({ taskIds: ['why'], lineup: [fable, astra] })
    await settle()
    const states = Object.fromEntries(store.attempts(run.id).map((a) => [a.seat.model, a.state]))
    expect(states).toEqual({ 'claude-fable-5-2': 'waiting', 'gpt-6.3-astra': 'running' })
    runner.skip(run.id, fable)
    expect(store.attempts(run.id).find((a) => a.seat.model === fable.model)!.state).toBe('skipped')
  })

  it('captures the reply, the diff, the check, time and tokens when the thread rests, then drops the scratch copy', async () => {
    const run = runner.start({ taskIds: ['web'], lineup: [fable] })
    await settle(300)
    const a = store.attempts(run.id)[0]!
    reg.work(a.sessionId!, 'Links are blue now.', () => writeFileSync(join(a.scratch!, 'page.css'), 'a { color: blue }\n'))
    await settle(600)
    const done = store.attempt(a.id)!
    expect(done.state).toBe('done')
    expect(done.result).toMatchObject({ diff: { files: 1, additions: 1, deletions: 1 }, check: { exit: 0 }, workedMs: 59_000, tokens: { input: 500, output: 50 }, stoppedItself: true })
    // The check runs the model's code with no credential of the host's.
    expect(done.result!.check!.tail).toContain('token=none')
    const out = runner.outOf(run.id, a.id)
    expect(readFileSync(join(out, 'reply.md'), 'utf8')).toBe('Links are blue now.')
    expect(readFileSync(join(out, 'change.patch'), 'utf8')).toContain('+a { color: blue }')
    expect(existsSync(a.scratch!)).toBe(false)
    expect(reg.rows.get(a.sessionId!)!.archived).toBe(true)
    expect(store.run(run.id)!.state).toBe('done')
    // His checkout is as it was.
    expect(readFileSync(join(repo, 'page.css'), 'utf8')).toBe('a { color: red }\n')
    expect(git(repo, 'status', '--porcelain')).toBe('')
  })

  it('never captures a thread that has not begun', async () => {
    reg.startIdle = true
    const run = runner.start({ taskIds: ['why'], lineup: [fable] })
    await settle()
    const a = store.attempts(run.id)[0]!
    await settle(200)
    expect(store.attempt(a.id)!.state).toBe('running')
  })

  it('takes its table up again after a restart and captures what ended while it was down', async () => {
    const run = runner.start({ taskIds: ['why'], lineup: [fable] })
    await settle()
    const a = store.attempts(run.id)[0]!
    runner.stop()
    reg.listeners = []
    reg.work(a.sessionId!, 'Rayleigh scattering.')
    runner = make()
    runner.boot()
    await settle(300)
    expect(store.attempt(a.id)!.state).toBe('done')
  })

  it('stops on his Stop: its threads stop, what they did is kept, nothing waiting starts', async () => {
    const run = runner.start({ taskIds: ['why'], lineup: [fable, astra], settings: { atOnce: 1 } })
    await settle()
    const [first] = store.attempts(run.id).filter((a) => a.state === 'running')
    await runner.stopRun(run.id)
    expect(reg.stopped).toEqual([first!.sessionId])
    expect(store.attempts(run.id).map((a) => a.state).sort()).toEqual(['stopped', 'stopped'])
    expect(store.run(run.id)!.state).toBe('stopped')
  })

  it('refuses on a Mac or a PC: no bubblewrap there, so no attempt starts', () => {
    for (const platform of ['darwin', 'win32'] as const) {
      const bwrap = findBwrap('/opt/codex/bin/codex', () => true, platform)
      expect(bwrap, platform).toBeNull()
      configureTrials({ wall: trialWallHost(store, { bwrap, dataDir: join(root, 'data') }) })
      expect(() => runner.start({ taskIds: ['web'], lineup: [fable] }), platform).toThrow(/no bubblewrap/)
    }
    expect(store.runs()).toEqual([])
    // The fence is what needs the sandbox: a test with it off starts on the same computer.
    expect(runner.start({ taskIds: ['why'], lineup: [fable] }).state).toBe('running')
  })

  it('starts a test saved with the old "Allow network" on: nothing reads it, and no run is refused for it', () => {
    // As a row from before the switch stands: "Allow network" on, and no word of the fence.
    const { fenced: _fenced, ...old } = { ...taskFrom({ title: 'Fetch', kind: 'written answer', brief: 'Fetch the page.' }, 1, 'net'), network: true }
    store.putTask(old as never)
    expect(store.task('net')!.fenced).toBe(false)
    expect(store.tasks().find((t) => t.id === 'net')!.fenced).toBe(false)
    // His default for new tests does not reach back to it when he edits it.
    expect(taskFrom({ title: 'Fetch 2', kind: 'written answer', brief: 'x' }, 2, 'x', store.task('net')!, { fenced: true }).fenced).toBe(false)
    expect(runner.start({ taskIds: ['net'], lineup: [fable] }).state).toBe('running')
    expect(taskFrom({ title: 'Fetch', kind: 'written answer', brief: 'x', network: true }, 1, 'n2').network).toBe(false)
  })

  it('refuses a fenced test a model that cannot be fenced, in one line, and a task that cannot run', () => {
    const neon: Seat = { provider: 'antigravity', model: 'gemini-4-neon', reasoning: 'high' }
    expect(() => runner.start({ taskIds: ['web'], lineup: [fable, neon] })).toThrow(`Blue links: A fenced test runs on Claude Code and Codex alone. Take the Antigravity model out of its models, or turn off Fence attempts.`)
    expect(store.runs()).toEqual([])
    expect(() => runner.start({ taskIds: ['nope'], lineup: [fable] })).toThrow(/no task/)
  })

  it('removes the run with its threads and results', async () => {
    const run = runner.start({ taskIds: ['why'], lineup: [fable] })
    await settle()
    const a = store.attempts(run.id)[0]!
    await runner.remove(run.id)
    expect(store.run(run.id)).toBeNull()
    expect(reg.rows.has(a.sessionId!)).toBe(false)
    expect(existsSync(join(root, 'data', 'trials', run.id))).toBe(false)
  })
})

describe('a run never jams the box', () => {
  it('counts attempts in setup against the free slots', async () => {
    store.putTask(taskFrom({ title: 'Slow', kind: 'web screen', brief: 'x', start: { kind: 'repo', repo, commit: base }, setup: 'sleep 0.4' }, 1, 'slow'))
    const live = (): number => [...reg.rows.values()].filter((r) => r.status === 'starting' || r.status === 'running').length
    let most = 0
    queue = { realQueued: 0, freeSlots: 3, memoryLow: false }
    const facts = (): typeof queue => ({ ...queue, freeSlots: 3 - live() })
    runner.stop()
    runner = new Runner({ ...(runner as unknown as { deps: ConstructorParameters<typeof Runner>[0] }).deps, queue: facts })
    runner.boot()
    const run = runner.start({ taskIds: ['slow'], lineup: [fable, astra, { ...fable, reasoning: 'max' }], settings: { atOnce: 3 } })
    for (let i = 0; i < 20; i++) {
      most = Math.max(most, store.attempts(run.id).filter((a) => a.state === 'setup' || a.state === 'running').length)
      await settle(50)
    }
    // Three free slots: one stays free, so two at most between setup and running.
    expect(most).toBe(2)
  })

  it('looks at the rule again after setup: real work that came meanwhile holds it, with no thread made', async () => {
    store.putTask(taskFrom({ title: 'Slow', kind: 'web screen', brief: 'x', start: { kind: 'repo', repo, commit: base }, setup: 'sleep 0.3' }, 1, 'slow'))
    const run = runner.start({ taskIds: ['slow'], lineup: [fable] })
    await settle(100)
    expect(store.attempts(run.id)[0]!.state).toBe('setup')
    queue = { realQueued: 1, freeSlots: 10, memoryLow: false }
    await settle(600)
    expect(store.attempts(run.id)[0]!).toMatchObject({ state: 'setup', sessionId: null })
    expect(reg.rows.size).toBe(0)
    queue = { realQueued: 0, freeSlots: 10, memoryLow: false }
    await settle(300)
    expect(store.attempts(run.id)[0]!.state).toBe('running')
  })
})

describe('briefOf', () => {
  it('opens every brief with the same words, and the house rules only when the task keeps them', () => {
    const t = store.task('web')!
    expect(briefOf(t, '/x', 'RULES')).toMatch(/^<model-test>[\s\S]*<house-rules>\nRULES\n<\/house-rules>\n\nMake links blue\.$/)
    expect(briefOf({ ...t, houseRules: false }, '/x', 'RULES')).not.toContain('RULES')
  })
})

describe('blind before Reveal, and Remove leaves nothing', () => {
  it('a run read says how far each model is and nothing of its time, tokens or failures until every task is revealed', async () => {
    const run = runner.start({ taskIds: ['why'], lineup: [fable] })
    await settle()
    const a = store.attempts(run.id)[0]!
    reg.work(a.sessionId!, 'Because.')
    await settle(300)
    const blind = runner.answer(run.id)!.progress
    expect(blind.blind).toBe(true)
    expect(blind.seats[0]).toMatchObject({ done: 1, failed: 0, workedMs: null, tokens: null, roomUsed: null })
    store.putRun({ ...store.run(run.id)!, revealed: { why: 1 } })
    const seen = runner.answer(run.id)!.progress
    expect(seen.blind).toBe(false)
    expect(seen.seats[0]!.tokens).toBe(550)
    // Its letters were sealed when it ended, by the runner, not by a read.
    expect(Object.values(store.run(run.id)!.letters!.why!)).toEqual([a.id])
  })

  it('Remove takes the transcripts, the harness home, the shell prefix and the host’s records of the clone', async () => {
    const run = runner.start({ taskIds: ['web'], lineup: [fable] })
    // Its thread made: the clone and the host's records of it are written by then, however long git took.
    await until(() => !!store.attempts(run.id)[0]?.sessionId)
    const a = store.attempts(run.id)[0]!
    expect(a.sessionId, 'the attempt started').toBeTruthy()
    const root = scratchRootOf(join(root_(), 'data'))
    const config = join(root_(), 'claude-config')
    const transcripts = join(config, 'projects', claudeProjectSlug(a.scratch!))
    mkdirSync(transcripts, { recursive: true })
    mkdirSync(join(root, '.walls'), { recursive: true })
    writeFileSync(join(root, '.walls', `${a.id}.claude-configs`), config)
    mkdirSync(join(root, 'homes', a.id), { recursive: true })
    expect(existsSync(join(root, '.configs', `${a.id}.gitconfig`))).toBe(true)
    expect(existsSync(join(root, '.configs', `${a.id}.objects`))).toBe(true)
    await runner.remove(run.id)
    for (const path of [transcripts, join(root, 'homes', a.id), join(root, '.configs', `${a.id}.gitconfig`), join(root, '.configs', `${a.id}.objects`), join(root, '.walls', `${a.id}.claude-configs`)]) expect(existsSync(path), path).toBe(false)
  })
})

describe('the default: an attempt is a thread like any he starts', () => {
  it('a test he makes is not fenced, and its attempt starts unfenced on any provider he can start a thread on', async () => {
    expect(store.task('why')!.fenced).toBe(false)
    expect(store.task('web')!.fenced).toBe(true)
    const neon: Seat = { provider: 'antigravity', model: 'gemini-4-neon', reasoning: 'high' }
    const muse: Seat = { provider: 'muse', model: 'muse-wonder-1.0', reasoning: 'high' }
    const run = runner.start({ taskIds: ['why'], lineup: [neon, muse, fable] })
    await until(() => store.attempts(run.id).every((a) => a.state === 'running'))
    const attempts = store.attempts(run.id)
    expect(attempts.map((a) => [a.seat.provider, a.fenced, a.state])).toEqual([['antigravity', false, 'running'], ['muse', false, 'running'], ['claude', false, 'running']])
    for (const a of attempts) {
      // An attempt still (hidden, yields, lands nothing), but not a fenced one: no wall, no fence's tools.
      expect(isTrial(a.sessionId)).toBe(true)
      expect(isFenced(a.sessionId)).toBe(false)
      expect(a.computer).toEqual({ id: 'env-box', name: 'Box' })
    }
  })

  it('a fenced test marks its threads fenced, and the mark is the attempt\'s own: a later edit of the test moves no wall', async () => {
    const run = runner.start({ taskIds: ['web'], lineup: [fable] })
    await until(() => !!store.attempts(run.id)[0]?.sessionId)
    const a = store.attempts(run.id)[0]!
    expect(a.fenced).toBe(true)
    expect(isFenced(a.sessionId)).toBe(true)
    store.putTask({ ...store.task('web')!, fenced: false })
    expect(isFenced(a.sessionId)).toBe(true)
    expect(store.attempt(a.id)!.fenced).toBe(true)
  })

  it('tells an open attempt only what is true of it, and runs its setup and its check as he would run them', async () => {
    const run = runner.start({ taskIds: ['open'], lineup: [fable] })
    await until(() => !!store.attempts(run.id)[0]?.sessionId)
    const a = store.attempts(run.id)[0]!
    const brief = reg.briefs.get(a.sessionId!)!
    expect(brief).toContain('a model test in a scratch copy')
    expect(brief).toContain('Nothing from it lands')
    // The fenced attempt's lines are not said to it: its harness loads the repo's own file, and nothing stops a send.
    expect(brief).not.toContain('CLAUDE.md or AGENTS.md')
    expect(brief).not.toContain('is sent')
    // Its setup ran with the host's own environment (a fenced test's gets no token).
    expect(readFileSync(join(a.scratch!, 'setup.txt'), 'utf8')).toBe('setup=host-secret\n')
    reg.work(a.sessionId!, 'Blue.', () => writeFileSync(join(a.scratch!, 'page.css'), 'a { color: blue }\n'))
    await until(() => store.attempt(a.id)!.state === 'done')
    const done = store.attempt(a.id)!
    expect(done.result!.check).toMatchObject({ exit: 0 })
    expect(done.result!.check!.tail).toContain('token=host-secret')
    // The page, and the file its setup wrote.
    expect(done.result!.diff).toMatchObject({ files: 2 })
  })

  it('keeps a record of what the thread did, a line per tool call', async () => {
    const run = runner.start({ taskIds: ['why'], lineup: [fable] })
    await until(() => !!store.attempts(run.id)[0]?.sessionId)
    const a = store.attempts(run.id)[0]!
    reg.events.get(a.sessionId!)!.push(
      { sessionId: a.sessionId!, seq: 90, ts: 1_500, event: { type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'curl' }, partial: true } as never },
      { sessionId: a.sessionId!, seq: 91, ts: 1_600, event: { type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'curl -s https://example.com\n| head' } } as never },
      { sessionId: a.sessionId!, seq: 92, ts: 1_700, event: { type: 'tool-call', callId: 'c2', name: 'WebFetch', input: { url: 'https://example.com' } } as never },
      // An ask its access made, answered no at once: what it was refused is part of the record.
      { sessionId: a.sessionId!, seq: 93, ts: 1_800, event: { type: 'approval-request', requestId: 'p1', toolName: 'Bash', input: { command: 'rm -rf build' } } as never }
    )
    reg.work(a.sessionId!, 'Scattering.')
    await until(() => store.attempt(a.id)!.state === 'done')
    expect(store.attempt(a.id)!.result!.files.did).toBe('did.md')
    expect(readFileSync(join(runner.outOf(run.id, a.id), 'did.md'), 'utf8')).toBe('Bash: curl -s https://example.com | head\nWebFetch: https://example.com\nNot approved: Bash: rm -rf build')
  })
})

describe('what an attempt made', () => {
  it('keeps every file it left and every page it and its helpers showed, before the folder goes; Remove takes them', async () => {
    const run = runner.start({ taskIds: ['why'], lineup: [fable] })
    await until(() => store.attempts(run.id)[0]!.state === 'running')
    const a = store.attempts(run.id)[0]!
    markTrial('helper1', a.id, false)
    reg.rows.set('helper1', { id: 'helper1', parentId: null, status: 'idle', archived: false, provider: 'claude' } as unknown as SessionMeta)
    reg.events.set('helper1', [])
    reg.work(a.sessionId!, 'Here is the menu.', () => {
      writeFileSync(join(a.scratch!, 'notes.md'), '# Notes\n')
      mkdirSync(join(a.scratch!, '.claude'))
      writeFileSync(join(a.scratch!, '.claude', 'settings.json'), '{}')
      showPage(a.sessionId!, 'p1', '<title>Tower menu</title><p>menu</p>')
      showPage('helper1', 'p2', '<title>By a helper</title>')
      reg.events.get(a.sessionId!)!.push({ sessionId: a.sessionId!, seq: 9, ts: 9, event: { type: 'tool-result', callId: 'c', isError: false, output: JSON.stringify({ htmlRender: { sessionId: 's', pageId: 'p1', title: 'The tower' } }) } as never })
    })
    await until(() => store.attempt(a.id)!.state === 'done')
    const { made } = store.attempt(a.id)!.result!
    expect(made!.files).toEqual([{ path: 'notes.md', size: 8, kind: 'markdown', kept: true }])
    expect(made!.pages.map((p) => p.title)).toEqual(['The tower', 'By a helper'])
    const out = runner.outOf(run.id, a.id)
    expect(existsSync(a.scratch!)).toBe(false)
    expect(readFileSync(join(out, 'files', 'notes.md'), 'utf8')).toBe('# Notes\n')
    await runner.remove(run.id)
    expect(existsSync(out)).toBe(false)
  })

  it('reads back the pages of a run from before they were kept, once, and says its files are gone', async () => {
    const run = runner.start({ taskIds: ['why'], lineup: [fable] })
    await until(() => store.attempts(run.id)[0]!.state === 'running')
    const a = store.attempts(run.id)[0]!
    reg.work(a.sessionId!, 'Here is the menu.')
    await until(() => store.attempt(a.id)!.state === 'done')
    // As release 565 left it: a result with no word of what it made, its record, and its thread's page.
    const { made: _made, ...old } = store.attempt(a.id)!.result!
    store.patchAttempt(a.id, { result: { ...old, files: { ...old.files, did: 'did.md' } } })
    writeFileSync(join(runner.outOf(run.id, a.id), 'did.md'), 'Read: x\nWrite: /x/tower-menu.html\n')
    showPage(a.sessionId!, 'p1', '<title>Tower menu</title>')
    await Promise.all([runner.recover(run.id, 'why'), runner.recover(run.id, 'why')])
    expect(store.attempt(a.id)!.result!.made).toMatchObject({ files: [], pages: [{ file: '1.html', title: 'Tower menu' }], lost: true })
    expect(readFileSync(join(runner.outOf(run.id, a.id), 'pages', '1.html'), 'utf8')).toBe('<title>Tower menu</title>')
    // Read once: what was taken stands, whatever becomes of the thread's own copy.
    rmSync(join(root, 'html-renders'), { recursive: true })
    await runner.recover(run.id, 'why')
    expect(store.attempt(a.id)!.result!.made!.pages).toHaveLength(1)
  })
})

describe('where an attempt runs', () => {
  const neon: Seat = { provider: 'antigravity', model: 'gemini-4-neon', reasoning: 'high' }

  it('refuses a run a seat no computer can take, before anything is made', () => {
    place = (seat) => (seat.provider === 'antigravity' ? { nowhere: 'Antigravity is not set up on Box' } : { here: true })
    runner.stop()
    runner = make()
    runner.boot()
    expect(() => runner.start({ taskIds: ['why'], lineup: [fable, neon] })).toThrow(/Why: Antigravity is not set up on Box/)
    expect(store.runs()).toEqual([])
  })

  it('lets an attempt wait for a computer that is away, says so, and starts it when the computer is back', async () => {
    let away = true
    place = (seat) => (seat.provider === 'antigravity' && away ? { nowhere: 'it waits for Mini, away now', wait: true } : { here: true })
    runner.stop()
    runner = make()
    runner.boot()
    const run = runner.start({ taskIds: ['why'], lineup: [neon] })
    await settle(100)
    expect(store.attempts(run.id)[0]!.state).toBe('waiting')
    expect(runner.answer(run.id)!.hold).toEqual({ why: 'computer' })
    expect(reg.rows.size).toBe(0)
    away = false
    await until(() => store.attempts(run.id)[0]!.state === 'running')
    expect(store.attempts(run.id)[0]!.state).toBe('running')
  })

  it('runs an attempt on another computer through that computer\'s own runner, takes its result and clears it there', async () => {
    // The other computer: its own database, registry and runner, with a checkout of the same workspace.
    const farDb = openDb(':memory:')
    const farStore = new TestStore(farDb)
    const farReg = new FakeRegistry()
    farReg.tag = 'f'
    const farRunner = new Runner({
      store: farStore,
      registry: farReg,
      dataDir: join(root, 'far-data'),
      rows: async (id) => farReg.events.get(id) ?? [],
      queue: () => queue,
      room: (s) => room(s),
      houseRules: () => null,
      hostEnv: async () => ({ ...process.env }),
      getSetting: () => null,
      push: () => {},
      restMs: 20,
      recheckMs: 20,
      checkWall: standInCheckWall,
      here: () => ({ id: 'env-mini', name: 'Mini' }),
      repoHere: () => repo
    })
    farRunner.boot()
    const calls: string[] = []
    let pieces = 0
    far = {
      start: async (host, ask) => {
        calls.push(`start ${host}`)
        farRunner.guestStart(structuredClone(ask), 'env-box')
      },
      get: async (_host, id) => structuredClone(farRunner.guestGet(id, 'env-box')),
      piece: async (_host, id, of, index, from) => {
        // The link drops once, part of the way through.
        if (++pieces === 2) throw new Error('link closed')
        return farRunner.guestPiece(id, of, index, from, 'env-box')
      },
      stop: async (_host, id) => farRunner.guestStop(id, 'env-box'),
      remove: async (_host, id) => {
        calls.push('remove')
        await farRunner.guestRemove(id, 'env-box')
      }
    }
    place = (seat) => (seat.provider === 'antigravity' ? { host: 'env-mini', name: 'Mini' } : { here: true })
    runner.stop()
    runner = make()
    runner.boot()
    try {
      const run = runner.start({ taskIds: ['open'], lineup: [neon] })
      await until(() => farReg.rows.size === 1)
      const home = store.attempts(run.id)[0]!
      expect(home).toMatchObject({ state: 'running', far: true, sessionId: null, computer: { id: 'env-mini', name: 'Mini' } })
      // No thread and no scratch copy here: both are the other computer's.
      expect(reg.rows.size).toBe(0)
      const guest = farStore.attempt(home.id)!
      expect(guest).toMatchObject({ fenced: false, computer: { id: 'env-mini', name: 'Mini' } })
      // Another computer than the one that asked is told nothing of it.
      expect(farRunner.guestGet(home.id, 'env-other')).toBeNull()
      farReg.work(guest.sessionId!, 'Blue on the Mini.', () => {
        writeFileSync(join(guest.scratch!, 'page.css'), 'a { color: blue }\n')
        mkdirSync(join(guest.scratch!, 'shots'))
        writeFileSync(join(guest.scratch!, 'shots', 'big.bin'), Buffer.alloc(5 * 1024 * 1024, 7))
        showPage(guest.sessionId!, 'far1', '<h1>From the Mini</h1>')
      })
      await until(() => store.attempt(home.id)!.state === 'done')
      const done = store.attempt(home.id)!
      expect(done.state).toBe('done')
      expect(done.result).toMatchObject({ diff: { files: 3 }, check: { exit: 0 }, stoppedItself: true })
      const out = runner.outOf(run.id, home.id)
      // Its files and its page came home, in pieces, though the link dropped on the way.
      expect(done.result!.made!.files).toContainEqual({ path: 'page.css', size: 18, kind: 'text', kept: true })
      expect(done.result!.made!.pages).toMatchObject([{ file: '1.html', title: 'Page' }])
      expect(readFileSync(join(out, 'files', 'page.css'), 'utf8')).toBe('a { color: blue }\n')
      expect(readFileSync(join(out, 'files', 'shots', 'big.bin')).equals(Buffer.alloc(5 * 1024 * 1024, 7))).toBe(true)
      expect(readFileSync(join(out, 'pages', '1.html'), 'utf8')).toBe('<h1>From the Mini</h1>')
      expect(readFileSync(join(out, 'reply.md'), 'utf8')).toBe('Blue on the Mini.')
      expect(readFileSync(join(out, 'change.patch'), 'utf8')).toContain('+a { color: blue }')
      expect(store.run(run.id)!.state).toBe('done')
      expect(Object.values(store.run(run.id)!.letters!.open!)).toEqual([home.id])
      // Cleared there once taken, and never on that computer's list of runs.
      await until(() => farStore.runs().length === 0)
      expect(calls).toEqual(['start env-mini', 'remove'])
      expect(farStore.attempt(home.id)).toBeNull()
    } finally {
      farRunner.stop()
      farDb.close()
    }
  })

  it('a guest refuses what this computer cannot do: a fenced attempt with no sandbox, a workspace it has no checkout of', () => {
    const settings = runner.settings()
    configureTrials({ wall: trialWallHost(store, { bwrap: null, dataDir: join(root, 'data') }) })
    expect(() => runner.guestStart({ attemptId: 'g1', task: store.task('why')!, seat: fable, fenced: true, settings }, 'env-mini')).toThrow(/no bubblewrap/)
    expect(() => runner.guestStart({ attemptId: 'g2', task: store.task('open')!, seat: fable, fenced: false, settings }, 'env-mini')).toThrow(/no checkout of that workspace/)
    expect(() => runner.guestStart({ attemptId: 'g3', task: store.task('why')!, seat: { provider: 'antigravity', model: 'gemini-4-neon', reasoning: 'high' }, fenced: true, settings }, 'env-mini')).toThrow(/Claude Code and Codex alone/)
    expect(store.runs()).toEqual([])
  })
})

describe('placeAttempt', () => {
  const neon: Seat = { provider: 'antigravity', model: 'gemini-4-neon', reasoning: 'high' }
  const host = (id: string, name: string, o: { link?: 'up' | 'down'; platform?: string; kind?: string; apps?: Record<string, string> } = {}) =>
    ({ environmentId: id, name, platform: o.platform ?? 'darwin', link: o.link ?? 'up', since: 0, screen: 'on', power: 'awake', kind: o.kind ?? 'own', facts: { apps: { at: 1, versions: o.apps ?? {} } } }) as never
  const facts = (o: { here?: string | null; wall?: string | null; hosts?: unknown[]; order?: string[]; reaches?: (id: string) => boolean }) => ({
    here: { id: 'env-box', name: 'Box' },
    runsHere: () => o.here ?? null,
    wallHere: () => o.wall ?? null,
    hosts: () => ({ hosts: (o.hosts ?? []) as never[], order: o.order ?? [] }),
    reaches: o.reaches ?? (() => true)
  })

  it('runs here when this computer runs the model, fenced only with its sandbox', () => {
    expect(placeAttempt(fable, { fenced: false }, facts({}))).toEqual({ here: true })
    expect(placeAttempt(fable, { fenced: true }, facts({}))).toEqual({ here: true })
    // No sandbox here: an open attempt still runs here; a fenced one does not.
    expect(placeAttempt(fable, { fenced: false }, facts({ wall: 'no bubblewrap' }))).toEqual({ here: true })
    expect(placeAttempt(fable, { fenced: true }, facts({ wall: 'refused: no bubblewrap' }))).toEqual({ nowhere: 'refused: no bubblewrap' })
  })

  it('goes to another of his own computers that has the app, by his order', () => {
    const hosts = [host('env-mini', 'Mini', { apps: { antigravity: '1.5.26' } }), host('env-book', 'Book', { apps: { antigravity: '1.5.26' } }), host('env-pc', 'PC', { apps: { codex: '0.177.0' } })]
    expect(placeAttempt(neon, { fenced: false }, facts({ here: 'Antigravity is not set up on Box', hosts, order: ['env-book', 'env-mini'] }))).toEqual({ host: 'env-book', name: 'Book' })
    // Never a computer that is not his own, whatever it has.
    expect(placeAttempt(neon, { fenced: false }, facts({ here: 'no', hosts: [host('env-given', 'Given', { kind: 'given', apps: { antigravity: '1' } })] }))).toEqual({ nowhere: 'no' })
  })

  it('waits for a computer that could take it but is away, and refuses when none could', () => {
    const away = [host('env-mini', 'Mini', { link: 'down', apps: { antigravity: '1.5.26' } })]
    expect(placeAttempt(neon, { fenced: false }, facts({ here: 'no', hosts: away }))).toEqual({ nowhere: 'it waits for Mini, away now', wait: true })
    expect(placeAttempt(neon, { fenced: false }, facts({ here: 'Antigravity is not set up on Box', hosts: [host('env-pc', 'PC', { apps: { codex: '1' } })] }))).toEqual({ nowhere: 'Antigravity is not set up on Box' })
  })

  it('waits while this computer has not yet looked for its sandbox, and never counts a computer it cannot ask itself', () => {
    expect(placeAttempt(fable, { fenced: true }, { ...facts({}), wallPending: () => true })).toEqual({ nowhere: 'this computer is still starting', wait: true })
    // An open attempt needs no sandbox, so it does not wait for one.
    expect(placeAttempt(fable, { fenced: false }, { ...facts({}), wallPending: () => true })).toEqual({ here: true })
    // A computer reached only through the box is not asked (thread.trial is not carried), and nothing waits for it.
    const hosts = [host('env-mini', 'Mini', { apps: { antigravity: '1' } })]
    expect(placeAttempt(neon, { fenced: false }, facts({ here: 'no', hosts, reaches: () => false }))).toEqual({ nowhere: 'no, and Mini cannot be asked to run it (an older Docket, or no link of its own to this computer)' })
  })

  it('sends a repo\'s test to a computer that has the checkout, and never to one that says it has not', () => {
    const rows = (project: string) => ({ at: 1, rows: [{ project, name: 'p', branch: 'master', ahead: 0, behind: 0, uncommitted: 0, fetchedAt: null }] })
    const withRepo = (h: unknown, checkouts: unknown) => ({ ...(h as object), facts: { ...(h as { facts: object }).facts, checkouts } })
    const silent = host('env-old', 'Old', { apps: { antigravity: '1' } })
    const has = withRepo(host('env-mini', 'Mini', { apps: { antigravity: '1' } }), rows('link-1'))
    const lacks = withRepo(host('env-book', 'Book', { apps: { antigravity: '1' } }), rows('link-other'))
    // His order puts the one without it first; it is passed over.
    expect(placeAttempt(neon, { fenced: false, project: 'link-1' }, facts({ here: 'no', hosts: [lacks, has, silent], order: ['env-book', 'env-old', 'env-mini'] }))).toEqual({ host: 'env-mini', name: 'Mini' })
    // One that does not say is asked only when none says yes (it refuses itself if it has none).
    expect(placeAttempt(neon, { fenced: false, project: 'link-1' }, facts({ here: 'no', hosts: [lacks, silent] }))).toEqual({ host: 'env-old', name: 'Old' })
    expect(placeAttempt(neon, { fenced: false, project: 'link-1' }, facts({ here: 'Antigravity is not set up on Box', hosts: [lacks] }))).toEqual({ nowhere: 'Antigravity is not set up on Box' })
    // A test that starts from nothing goes by his order alone.
    expect(placeAttempt(neon, { fenced: false }, facts({ here: 'no', hosts: [lacks, has], order: ['env-book'] }))).toEqual({ host: 'env-book', name: 'Book' })
  })

  it('never waits for a computer that is online and cannot be asked, and such a one does not shadow one that can', () => {
    const rows = (project: string) => ({ at: 1, rows: [{ project, name: 'p', branch: 'master', ahead: 0, behind: 0, uncommitted: 0, fetchedAt: null }] })
    const old = { ...(host('env-old', 'Old', { apps: { antigravity: '1' } }) as object), facts: { apps: { at: 1, versions: { antigravity: '1' } }, checkouts: rows('link-1') } }
    const fresh = host('env-new', 'New', { apps: { antigravity: '1' } })
    const reaches = (id: string): boolean => id !== 'env-old'
    // The only fitting computer runs an older Docket: refused in words, not a run that waits for good.
    const alone = placeAttempt(neon, { fenced: false }, facts({ here: 'Antigravity is not set up on Box', hosts: [old], reaches }))
    expect(alone).toEqual({ nowhere: 'Antigravity is not set up on Box, and Old cannot be asked to run it (an older Docket, or no link of its own to this computer)' })
    expect('wait' in alone).toBe(false)
    // It says it has the checkout, and still does not take the place of the newer one that can be asked.
    expect(placeAttempt(neon, { fenced: false, project: 'link-1' }, facts({ here: 'no', hosts: [old, fresh], reaches }))).toEqual({ host: 'env-new', name: 'New' })
    // One that is away is still waited for; the reach is asked only of a computer that is online.
    const away = host('env-mini', 'Mini', { link: 'down', apps: { antigravity: '1' } })
    expect(placeAttempt(neon, { fenced: false }, facts({ here: 'no', hosts: [old, away], reaches: () => false }))).toEqual({ nowhere: 'it waits for Mini, away now', wait: true })
  })

  it('takes the workspace\'s own checkout for a test, never an archived project or a worktree before it', () => {
    const ws = { id: 'w1', path: '/repos/app' }
    const p = (cwd: string, mode: string, archived = false, workspaceId = 'w1') => ({ workspaceId, archived, cwd, mode })
    const worktree = p('/repos/app/.wt/a', 'worktree')
    const main = p('/repos/app', 'local')
    expect(projectFor(ws, [p('/repos/app/.wt/old', 'worktree', true), worktree, main], null)).toBe(main)
    // The folder the test starts from wins when a project stands there.
    expect(projectFor(ws, [main, worktree], '/repos/app/.wt/a')).toBe(worktree)
    expect(projectFor(ws, [p('/repos/app', 'local', true), worktree], null)).toBe(worktree)
    expect(projectFor(ws, [p('/repos/app', 'local', true), p('/x', 'local', false, 'w2')], null)).toBeNull()
  })

  it('sends a fenced attempt only where the sandbox can be: a Linux computer of his', () => {
    const hosts = [host('env-mini', 'Mini', { apps: { claude: '2' } }), host('env-rig', 'Rig', { platform: 'linux', apps: { claude: '2' } })]
    expect(placeAttempt(fable, { fenced: true }, facts({ wall: 'refused: no bubblewrap', hosts }))).toEqual({ host: 'env-rig', name: 'Rig' })
    expect(placeAttempt(fable, { fenced: true }, facts({ wall: 'refused: no bubblewrap', hosts: [hosts[0]] }))).toEqual({ nowhere: 'refused: no bubblewrap' })
  })
})

describe('a run on another computer, through restarts, stops and removals', () => {
  const neon: Seat = { provider: 'antigravity', model: 'gemini-4-neon', reasoning: 'high' }
  /** The other computer's side as a fake that keeps what it was asked, and can be away. */
  const fakeFar = () => {
    const state = { away: false, held: new Map<string, { state: string; texts: Record<string, string> }>(), calls: [] as string[] }
    const reach = (): void => {
      if (state.away) throw new Error('the link is down')
    }
    const runs: FarRuns = {
      start: async (host, ask) => {
        state.calls.push(`start ${host} ${ask.attemptId}`)
        reach()
        state.held.set(ask.attemptId, { state: 'running', texts: {} })
      },
      get: async (_host, id) => {
        reach()
        const h = state.held.get(id)
        return h ? { state: h.state as never, error: null, result: h.state === 'running' ? null : { files: { reply: 'reply.md' }, diff: null, check: null, workedMs: 5, wallMs: 9, tokens: null, helpers: 0, compactions: 0, stoppedItself: h.state === 'done' }, texts: h.texts } : null
      },
      piece: async () => null,
      stop: async (_host, id) => {
        state.calls.push(`stop ${id}`)
        reach()
        const h = state.held.get(id)
        if (h && h.state === 'running') state.held.set(id, { state: 'stopped', texts: { 'reply.md': 'cut short' } })
      },
      remove: async (_host, id) => {
        state.calls.push(`remove ${id}`)
        reach()
        state.held.delete(id)
      }
    }
    return { state, runs }
  }
  const withFar = (f: ReturnType<typeof fakeFar>): void => {
    far = f.runs
    place = (seat) => (seat.provider === 'antigravity' ? { host: 'env-mini', name: 'Mini' } : { here: true })
    runner.stop()
    runner = make()
    runner.boot()
  }

  it('asks again after its own restart, and takes what the other computer finished meanwhile', async () => {
    const f = fakeFar()
    withFar(f)
    const run = runner.start({ taskIds: ['why'], lineup: [neon] })
    await until(() => store.attempts(run.id)[0]!.state === 'running')
    const a = store.attempts(run.id)[0]!
    runner.stop()
    f.state.held.set(a.id, { state: 'done', texts: { 'reply.md': 'Done while you were down.', '../escape.md': 'no' } })
    runner = make()
    runner.boot()
    await until(() => store.attempt(a.id)!.state === 'done')
    expect(store.attempt(a.id)!.state).toBe('done')
    const out = runner.outOf(run.id, a.id)
    expect(readFileSync(join(out, 'reply.md'), 'utf8')).toBe('Done while you were down.')
    // Only a capture's own file names are written here, whatever the other computer sent.
    expect(existsSync(join(out, '..', 'escape.md'))).toBe(false)
    await until(() => !f.state.held.has(a.id))
    expect(f.state.held.has(a.id)).toBe(false)
  })

  it('a restart while the ask was on its way tells that computer to clear it before the attempt runs anywhere again', async () => {
    const f = fakeFar()
    withFar(f)
    const run = runner.start({ taskIds: ['why'], lineup: [neon] })
    await until(() => store.attempts(run.id)[0]!.state === 'running')
    const a = store.attempts(run.id)[0]!
    runner.stop()
    // As the row stood between the write of its computer and the answer to the ask.
    store.patchAttempt(a.id, { state: 'setup' })
    f.state.calls.length = 0
    runner = make()
    runner.boot()
    await until(() => store.attempt(a.id)!.state === 'running')
    // Cleared there first, then asked anew: one copy, never two.
    expect(f.state.calls.slice(0, 3)).toEqual([`stop ${a.id}`, `remove ${a.id}`, `start env-mini ${a.id}`])
    expect(store.attempt(a.id)!.farOwes).toBe(false)
  })

  it('his Stop reaches the other computer and keeps what it did; one that is away reads stopped and is told when it is back', async () => {
    const f = fakeFar()
    withFar(f)
    const run = runner.start({ taskIds: ['why'], lineup: [neon] })
    await until(() => store.attempts(run.id)[0]!.state === 'running')
    const a = store.attempts(run.id)[0]!
    await runner.stopRun(run.id)
    expect(store.attempt(a.id)!.state).toBe('stopped')
    expect(readFileSync(join(runner.outOf(run.id, a.id), 'reply.md'), 'utf8')).toBe('cut short')
    await until(() => !f.state.held.has(a.id))
    expect(f.state.held.has(a.id)).toBe(false)

    const again = runner.start({ taskIds: ['why'], lineup: [neon] })
    await until(() => store.attempts(again.id)[0]!.state === 'running')
    const b = store.attempts(again.id)[0]!
    f.state.away = true
    await runner.stopRun(again.id)
    // Away: nothing is thrown away. It stays to be captured, and that computer still holds it.
    expect(store.attempt(b.id)!.state).toBe('capturing')
    expect(f.state.held.has(b.id)).toBe(true)
    f.state.away = false
    // Back: told to stop, its result taken, then cleared there.
    await until(() => store.attempt(b.id)!.state === 'stopped')
    expect(store.attempt(b.id)!.state).toBe('stopped')
    expect(readFileSync(join(runner.outOf(again.id, b.id), 'reply.md'), 'utf8')).toBe('cut short')
    await until(() => !f.state.held.has(b.id))
    expect(f.state.held.has(b.id)).toBe(false)
  })

  it('a stopped attempt whose computer stays away reads stopped with nothing kept after a while, and is still owed a clear', async () => {
    const f = fakeFar()
    withFar(f)
    runner.stop()
    runner = new Runner({ ...(runner as unknown as { deps: ConstructorParameters<typeof Runner>[0] }).deps, farStopMs: 60 })
    runner.boot()
    const run = runner.start({ taskIds: ['why'], lineup: [neon] })
    await until(() => store.attempts(run.id)[0]!.state === 'running')
    const a = store.attempts(run.id)[0]!
    f.state.away = true
    await runner.stopRun(run.id)
    expect(store.attempt(a.id)!.state).toBe('capturing')
    await until(() => store.attempt(a.id)!.state === 'stopped')
    expect(store.attempt(a.id)!).toMatchObject({ state: 'stopped', farOwes: true, result: null })
    expect(store.attempt(a.id)!.error).toMatch(/Mini could not be reached/)
    // Its test can be judged: the letters are sealed without it.
    expect(store.run(run.id)!.letters!.why).toEqual({})
    f.state.away = false
    runner.tick()
    await until(() => !f.state.held.has(a.id))
    expect(f.state.held.has(a.id)).toBe(false)
  })

  it('reads another computer\'s answer as data: a shape that is not a capture\'s fails the attempt, and only a capture\'s own files are written', async () => {
    const f = fakeFar()
    withFar(f)
    const run = runner.start({ taskIds: ['why'], lineup: [neon, { ...neon, reasoning: 'xhigh' }] })
    await until(() => store.attempts(run.id).every((x) => x.state === 'running'))
    const [a, b] = store.attempts(run.id)
    const get = f.runs.get
    f.runs.get = async (host, id) => {
      if (id === a!.id) return { state: 'done', error: null, result: { files: { reply: '../../x' }, workedMs: 'lots' }, texts: { 'reply.md': 7 } } as never
      const good = (await get(host, id))!
      // A name the result does not list, and a text for a part it does not have: neither is written.
      return { ...good, state: 'done', result: { ...good.result!, files: { reply: 'reply.md' }, stoppedItself: true }, texts: { 'reply.md': 'fine', 'change.patch': 'not listed', 'evil.sh': 'no' } } as never
    }
    f.state.held.set(b!.id, { state: 'done', texts: {} })
    await until(() => store.attempts(run.id).every((x) => x.state !== 'running'))
    // A state that is no state at all is not polled for ever either.
    const odd = runner.start({ taskIds: ['why'], lineup: [neon] })
    await until(() => store.attempts(odd.id)[0]!.state === 'running')
    const o = store.attempts(odd.id)[0]!
    f.runs.get = async () => ({ state: 'who-knows', error: null, result: null, texts: {} }) as never
    await until(() => store.attempt(o.id)!.state === 'failed')
    expect(store.attempt(o.id)!.error).toMatch(/does not read/)
    expect(store.attempt(a!.id)!).toMatchObject({ state: 'failed', result: null })
    expect(store.attempt(a!.id)!.error).toMatch(/sent a result that does not read/)
    expect(store.attempt(b!.id)!.state).toBe('done')
    expect(store.attempt(b!.id)!.result!.files).toEqual({ reply: 'reply.md' })
    const out = runner.outOf(run.id, b!.id)
    expect(readFileSync(join(out, 'reply.md'), 'utf8')).toBe('fine')
    expect(existsSync(join(out, 'change.patch'))).toBe(false)
    expect(existsSync(join(out, 'evil.sh'))).toBe(false)
  })

  it('an ask that got no answer fails the attempt and still clears whatever that computer made of it', async () => {
    const f = fakeFar()
    withFar(f)
    // The ask lands there and the answer is lost.
    const start = f.runs.start
    f.runs.start = async (host, ask) => {
      await start(host, ask)
      throw new Error('timed out')
    }
    let owedAtFail = false
    const stop = f.runs.stop
    f.runs.stop = async (host, id) => {
      owedAtFail = store.attempt(id)?.farOwes === true
      return stop(host, id)
    }
    const run = runner.start({ taskIds: ['why'], lineup: [neon] })
    await until(() => store.attempts(run.id)[0]!.state === 'failed')
    const a = store.attempts(run.id)[0]!
    expect(a.error).toMatch(/Mini: timed out/)
    // Owed on disk from the failure on, so a restart before the clear is answered still tells that computer.
    expect(owedAtFail).toBe(true)
    await until(() => !f.state.held.has(a.id))
    expect(f.state.held.has(a.id)).toBe(false)
  })

  it('Remove clears the other computer\'s copy too', async () => {
    const f = fakeFar()
    withFar(f)
    const run = runner.start({ taskIds: ['why'], lineup: [neon] })
    await until(() => store.attempts(run.id)[0]!.state === 'running')
    const a = store.attempts(run.id)[0]!
    await runner.remove(run.id)
    await until(() => !f.state.held.has(a.id))
    expect(f.state.held.has(a.id)).toBe(false)
    expect(store.run(run.id)).toBeNull()
  })

  it('a guest runs here or nowhere: it is never passed on to a third computer, whatever placement would say', async () => {
    const f = fakeFar()
    far = f.runs
    // Placement would send every attempt away; a guest ignores it.
    place = () => ({ host: 'env-third', name: 'Third' })
    runner.stop()
    runner = make()
    runner.boot()
    runner.guestStart({ attemptId: 'guest1', task: store.task('why')!, seat: fable, fenced: false, settings: runner.settings() }, 'env-home')
    await until(() => store.attempt('guest1')?.state === 'running')
    expect(store.attempt('guest1')!).toMatchObject({ state: 'running', computer: { id: 'env-box' } })
    expect(store.attempt('guest1')!.far ?? false).toBe(false)
    expect(f.state.calls).toEqual([])
    expect(reg.rows.size).toBe(1)
  })

  it('just after a boot nothing is failed for want of a computer: it waits for the links and facts to arrive', async () => {
    let known = false
    place = (seat) => (seat.provider !== 'antigravity' ? { here: true } : known ? { host: 'env-mini', name: 'Mini' } : { nowhere: 'Antigravity is not set up on Box' })
    const f = fakeFar()
    far = f.runs
    runner.stop()
    runner = make()
    runner.boot()
    // A run from before the restart: its seat was placeable when it began.
    known = true
    const run = runner.start({ taskIds: ['why'], lineup: [neon] })
    await until(() => store.attempts(run.id)[0]!.state === 'running')
    const a = store.attempts(run.id)[0]!
    runner.stop()
    store.patchAttempt(a.id, { state: 'waiting', far: false, computer: null })
    f.state.held.clear()
    known = false
    runner = make()
    runner.boot()
    await settle(150)
    expect(store.attempt(a.id)!.state).toBe('waiting')
    known = true
    await until(() => store.attempt(a.id)!.state === 'running')
    expect(store.attempt(a.id)!.state).toBe('running')
  })

  it('a fenced attempt waits while this computer has not yet looked for its sandbox, then starts', async () => {
    configureTrials({ wall: trialWallHost(store, { bwrap: null, dataDir: join(root, 'data'), pending: true }) })
    const run = runner.start({ taskIds: ['web'], lineup: [fable] })
    await settle(150)
    expect(store.attempts(run.id)[0]!.state).toBe('waiting')
    expect(runner.answer(run.id)!.hold).toEqual({ why: 'computer' })
    configureTrials({ wall: trialWallHost(store, { bwrap: STAND_IN_BWRAP, dataDir: join(root, 'data') }) })
    await until(() => store.attempts(run.id)[0]!.state === 'running')
    expect(store.attempts(run.id)[0]!.state).toBe('running')
  })
})

describe('every thread that carries an attempt\'s mark is the attempt\'s', () => {
  /** A thread the attempt started by another way than a spawn: no child of its root, marked all the same. */
  const startedBy = (attemptId: string, id: string, status: SessionMeta['status']): void => {
    markTrial(id, attemptId, false)
    reg.rows.set(id, { id, parentId: null, cwd: '/x', status, archived: false, provider: 'claude', model: 'm', busySince: null } as unknown as SessionMeta)
    reg.events.set(id, [{ sessionId: id, seq: 1, ts: 1_000, event: { type: 'tool-call', callId: 'x1', name: 'Bash', input: { command: 'make it' } } as never }])
  }

  it('is not captured while such a thread still works, and its work is in the record', async () => {
    const run = runner.start({ taskIds: ['why'], lineup: [fable] })
    await until(() => !!store.attempts(run.id)[0]?.sessionId)
    const a = store.attempts(run.id)[0]!
    startedBy(a.id, 'side1', 'running')
    reg.work(a.sessionId!, 'Root is done.')
    await settle(200)
    expect(store.attempt(a.id)!.state).toBe('running')
    reg.set('side1', 'idle')
    await until(() => store.attempt(a.id)!.state === 'done')
    const done = store.attempt(a.id)!
    expect(done.state).toBe('done')
    expect(done.result!.helpers).toBe(1)
    expect(readFileSync(join(runner.outOf(run.id, a.id), 'did.md'), 'utf8')).toContain('Bash: make it')
    expect(reg.rows.get('side1')!.archived).toBe(true)
  })

  it('his Stop stops it, and Remove deletes it', async () => {
    const run = runner.start({ taskIds: ['why'], lineup: [fable] })
    await until(() => !!store.attempts(run.id)[0]?.sessionId)
    const a = store.attempts(run.id)[0]!
    startedBy(a.id, 'side2', 'running')
    reg.set(a.sessionId!, 'running')
    await runner.stopRun(run.id)
    expect(reg.stopped.sort()).toEqual([a.sessionId!, 'side2'].sort())
    await runner.remove(run.id)
    expect(reg.rows.has('side2')).toBe(false)
    expect(reg.rows.has(a.sessionId!)).toBe(false)
  })
})

describe('a guest on a computer that is still starting, and a Stop while the ask is on its way', () => {
  it('takes a fenced ask while it has not yet looked for its sandbox, and lets the attempt wait for the answer', async () => {
    configureTrials({ wall: trialWallHost(store, { bwrap: null, dataDir: join(root, 'data'), pending: true }) })
    runner.guestStart({ attemptId: 'gp1', task: { ...store.task('why')!, fenced: true }, seat: fable, fenced: true, settings: runner.settings() }, 'env-home')
    await settle(120)
    expect(store.attempt('gp1')!.state).toBe('waiting')
    configureTrials({ wall: trialWallHost(store, { bwrap: STAND_IN_BWRAP, dataDir: join(root, 'data') }) })
    await until(() => store.attempt('gp1')!.state === 'running')
    expect(store.attempt('gp1')!.state).toBe('running')
  })

  it('a guest runs the task sent with it, whatever task of this computer\'s own shares its id', async () => {
    const sent = { ...store.task('why')!, brief: 'The brief the other computer sent.' }
    runner.guestStart({ attemptId: 'gp2', task: sent, seat: fable, fenced: false, settings: runner.settings() }, 'env-home')
    await until(() => !!store.attempt('gp2')?.sessionId)
    expect(reg.briefs.get(store.attempt('gp2')!.sessionId!)!.endsWith('The brief the other computer sent.')).toBe(true)
  })

  it('a Stop while the ask to another computer is on its way leaves that computer owed a clear, across a restart', async () => {
    const calls: string[] = []
    let release: () => void = () => {}
    far = {
      start: (_host, ask) => new Promise<void>((resolve) => {
        calls.push(`start ${ask.attemptId}`)
        release = resolve
      }),
      get: async () => null,
      piece: async () => null,
      stop: async (_host, id) => {
        calls.push(`stop ${id}`)
        throw new Error('the link is down')
      },
      remove: async (_host, id) => void calls.push(`remove ${id}`)
    }
    place = () => ({ host: 'env-mini', name: 'Mini' })
    runner.stop()
    runner = make()
    runner.boot()
    const run = runner.start({ taskIds: ['why'], lineup: [fable] })
    await until(() => calls.length === 1)
    const a = store.attempts(run.id)[0]!
    expect(a).toMatchObject({ state: 'setup', far: true, computer: { id: 'env-mini' } })
    await runner.stopRun(run.id)
    // Written at the stop, so a restart before the ask is answered still knows which computer to tell.
    expect(store.attempt(a.id)!).toMatchObject({ state: 'stopped', farOwes: true })
    release()
    await settle(50)
    expect(store.attemptsOwing().map((x) => x.id)).toEqual([a.id])
  })
})

describe('a Stop or a Remove while an attempt starts', () => {
  it('stops and deletes the thread that was being made, so nothing runs on with nothing left to stop it', async () => {
    let release: () => void = () => {}
    reg.gate = new Promise<void>((resolve) => (release = resolve))
    const run = runner.start({ taskIds: ['why'], lineup: [fable] })
    await until(() => reg.rows.size === 1)
    const a = store.attempts(run.id)[0]!
    expect(a).toMatchObject({ state: 'setup', sessionId: null })
    await runner.stopRun(run.id)
    expect(store.attempt(a.id)!.state).toBe('stopped')
    // Its thread exists and the runner never had its id.
    expect(reg.rows.size).toBe(1)
    const made = [...reg.rows.keys()][0]!
    reg.gate = null
    release()
    await until(() => reg.rows.size === 0)
    expect(reg.rows.size).toBe(0)
    expect(reg.stopped).toContain(made)
    // What his Stop wrote stands.
    expect(store.attempt(a.id)!).toMatchObject({ state: 'stopped', sessionId: null })
    expect(existsSync(a.scratch ?? join(scratchRootOf(join(root, 'data')), a.id))).toBe(false)
  })

  it('a Remove meanwhile does the same, and a failure after his Stop does not rewrite what it reads', async () => {
    let release: () => void = () => {}
    reg.gate = new Promise<void>((resolve) => (release = resolve))
    const run = runner.start({ taskIds: ['why'], lineup: [fable] })
    await until(() => reg.rows.size === 1)
    await runner.remove(run.id)
    expect(store.run(run.id)).toBeNull()
    reg.gate = null
    release()
    await until(() => reg.rows.size === 0)
    expect(reg.rows.size).toBe(0)
  })

  it('a stopped run\'s attempt is never put back in line by a look that was under way', async () => {
    let away = true
    place = () => (away ? { nowhere: 'it waits for Mini, away now', wait: true } : { here: true })
    runner.stop()
    runner = make()
    runner.boot()
    const run = runner.start({ taskIds: ['why'], lineup: [fable] })
    await settle(60)
    await runner.stopRun(run.id)
    away = false
    await settle(120)
    expect(store.attempts(run.id)[0]!.state).toBe('stopped')
    expect(reg.rows.size).toBe(0)
  })
})

describe('a guest is held to this computer\'s own limits', () => {
  it('counts against the cap its computer has here, keeps this computer\'s yield and helpers, and answers only the computer that asked', async () => {
    runner.stop()
    // Its cap here is 2 and one of its threads is live here: room for one attempt.
    runner = new Runner({ ...(runner as unknown as { deps: ConstructorParameters<typeof Runner>[0] }).deps, guestCap: () => 2 - 1 })
    runner.boot()
    const settings = { ...runner.settings(), yields: false, helpers: 4 }
    runner.guestStart({ attemptId: 'cap1', task: store.task('why')!, seat: fable, fenced: false, settings }, 'env-home')
    runner.guestStart({ attemptId: 'cap2', task: store.task('why')!, seat: fable, fenced: false, settings }, 'env-home')
    await until(() => store.attempt('cap1')?.state === 'running')
    await settle(100)
    // One at a time for that computer, whatever its own run asked.
    expect([store.attempt('cap1')!.state, store.attempt('cap2')!.state]).toEqual(['running', 'waiting'])
    // This computer's own yield (on) and helpers (2) stand over the asker's looser ones.
    expect(store.run(Runner.guestRunId('cap1'))!.settings).toMatchObject({ yields: true, helpers: 2 })
    // The same id from another computer is refused, and that computer is told nothing of it.
    expect(() => runner.guestStart({ attemptId: 'cap1', task: store.task('why')!, seat: fable, fenced: false, settings }, 'env-other')).toThrow(/already here/)
    expect(runner.guestGet('cap1', 'env-other')).toBeNull()
    reg.work(store.attempt('cap1')!.sessionId!, 'done')
    await until(() => store.attempt('cap2')?.state === 'running')
    expect(store.attempt('cap2')!.state).toBe('running')
  })
})
