import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { EventRow, SessionMeta } from '@shared/events'
import { taskFrom, type Seat, type SeatRoom } from '@shared/modelTests'
import { openDb } from '../db'
import { configureTrials, loadTrialMarks, markTrial, resetTrialMarks } from './fence'
import { findBwrap } from './wall'
import { briefOf, Runner, trialWallHost, type RunnerRegistry } from './runner'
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
  async startWith(raw: Record<string, unknown>, text: string, opts: { trial: { attemptId: string; cwd: string } }): Promise<SessionMeta> {
    const id = `s${++this.n}`
    markTrial(id, opts.trial.attemptId)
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
const root_ = (): string => root
/**
 * A stand-in wall, on every platform: the runner's logic is tested here, the real walls in wall.test.ts (Linux
 * alone). The host's bubblewrap is only a name to `wallRefusal`, and the check runs through `env`.
 */
const STAND_IN_BWRAP = '/stand-in/bwrap'
const standInCheckWall = (): string[] => ['/usr/bin/env']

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
    checkWall: standInCheckWall
  })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'runner-'))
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
  store.putTask(taskFrom({ title: 'Blue links', kind: 'web screen', workspace: 'code:temp', brief: 'Make links blue.', start: { kind: 'repo', repo, commit: base }, result: { reply: true, diff: true, check: 'echo "token=${GH_TOKEN:-none}"; grep -q blue page.css' } }, 1, 'web'))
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
      expect(() => runner.start({ taskIds: ['why'], lineup: [fable] }), platform).toThrow(/no bubblewrap/)
    }
    expect(store.runs()).toEqual([])
  })

  it('refuses a task that asks for the network: no attempt has it yet', () => {
    store.putTask(taskFrom({ title: 'Fetch', kind: 'written answer', brief: 'Fetch the page.', network: true }, 1, 'net'))
    expect(() => runner.start({ taskIds: ['net'], lineup: [fable] })).toThrow(/Network for attempts is not available yet/)
    expect(store.runs()).toEqual([])
  })

  it('refuses an unproven harness and a task that cannot run', () => {
    expect(() => runner.start({ taskIds: ['why'], lineup: [{ provider: 'muse' as never, model: 'm', reasoning: 'high' }] })).toThrow(/not proven/)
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
