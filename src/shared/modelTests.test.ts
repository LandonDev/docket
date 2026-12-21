import { describe, expect, it } from 'vitest'
import {
  attemptFenced,
  attemptsOf,
  FENCE_OFF_RISK_LINE,
  fenceable,
  fenceProblem,
  seatName,
  estimateRun,
  judgmentComplete,
  judgmentProblem,
  lettersFor,
  nextMove,
  progressOf,
  RUN_DEFAULTS,
  runSettingsOf,
  scrub,
  seatKey,
  taskFrom,
  taskProblem,
  type QueueFacts,
  type Seat,
  type SeatRoom,
  type TestAttempt,
  type TestTask
} from './modelTests'

const fable: Seat = { provider: 'claude', model: 'claude-fable-5-2', reasoning: 'high' }
const astra: Seat = { provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'high' }
const room = (left: number | null, limited = false): SeatRoom => ({ left, limited, opensAt: limited ? 99 : null })
const facts = (over: Partial<QueueFacts> = {}): QueueFacts => ({
  settings: RUN_DEFAULTS,
  waiting: [
    { id: 'f1', seat: fable },
    { id: 'f2', seat: fable },
    { id: 'a1', seat: astra }
  ],
  live: 0,
  lastSeat: null,
  skipped: new Set(),
  roomAtStart: { [seatKey(fable)]: 0.8, [seatKey(astra)]: 0.6 },
  room: () => room(0.5),
  realQueued: 0,
  freeSlots: 10,
  memoryLow: false,
  ...over
})

describe('nextMove: the queue yields to real work and never fills the host', () => {
  it('starts the first waiting attempt when everything allows', () => {
    expect(nextMove(facts())).toEqual({ start: 'f1' })
  })
  it('holds at his number of attempts at once', () => {
    expect(nextMove(facts({ live: 3 }))).toEqual({ hold: 'at-once' })
  })
  it('holds while a real thread waits for a slot', () => {
    expect(nextMove(facts({ realQueued: 1 }))).toEqual({ hold: 'real-work' })
  })
  it('keeps the last free slot for real work', () => {
    expect(nextMove(facts({ freeSlots: 1 }))).toEqual({ hold: 'no-slot' })
    expect(nextMove(facts({ freeSlots: 2 }))).toEqual({ start: 'f1' })
  })
  it('holds while memory is low, whatever his yield setting says', () => {
    expect(nextMove(facts({ memoryLow: true, settings: { ...RUN_DEFAULTS, yields: false } }))).toEqual({ hold: 'memory' })
  })
  it('with his yield off, starts beside queued real work but never past the cap', () => {
    expect(nextMove(facts({ realQueued: 4, settings: { ...RUN_DEFAULTS, yields: false } }))).toEqual({ start: 'f1' })
    expect(nextMove(facts({ realQueued: 4, freeSlots: 0, settings: { ...RUN_DEFAULTS, yields: false } }))).toEqual({ hold: 'no-slot' })
  })
  it('takes seats round-robin, so one model never holds the others', () => {
    expect(nextMove(facts({ lastSeat: seatKey(fable) }))).toEqual({ start: 'a1' })
    expect(nextMove(facts({ lastSeat: seatKey(astra) }))).toEqual({ start: 'f1' })
  })
  it('lets a limited model wait while the others go on', () => {
    const r = (s: Seat): SeatRoom => (s.model === fable.model ? room(0, true) : room(0.5))
    expect(nextMove(facts({ room: r }))).toEqual({ start: 'a1' })
    expect(nextMove(facts({ room: r, waiting: [{ id: 'f1', seat: fable }] }))).toEqual({ hold: 'room', seats: [seatKey(fable)] })
  })
  it('stops a seat at his share of the room it began with', () => {
    // Began at 0.8, half may go: down to 0.4 it runs, past it it waits.
    const at = (left: number) => nextMove(facts({ room: (s) => (s.model === fable.model ? room(left) : room(0.5)), waiting: [{ id: 'f1', seat: fable }] }))
    expect(at(0.45)).toEqual({ start: 'f1' })
    expect(at(0.39)).toMatchObject({ hold: 'room' })
  })
  it('runs a seat whose provider reports no room', () => {
    expect(nextMove(facts({ room: () => room(null), roomAtStart: {} }))).toEqual({ start: 'f1' })
  })
  it('leaves a skipped seat out, and is idle with nothing left', () => {
    expect(nextMove(facts({ skipped: new Set([seatKey(fable)]) }))).toEqual({ start: 'a1' })
    expect(nextMove(facts({ waiting: [] }))).toEqual({ idle: true })
  })
})

const task = (over: Partial<TestTask> = {}): TestTask =>
  taskFrom({ title: 'T', kind: 'web screen', brief: 'Do it', start: { kind: 'repo', repo: '/r', commit: 'abcdef1' }, ...over } as never, 1, 'tk1')

describe('a task', () => {
  it('fills what he left out from its kind', () => {
    const t = task()
    expect(t).toMatchObject({ id: 'tk1', threadType: 'implementation', result: { reply: true, diff: true }, addons: [], houseRules: true, workspace: null })
    expect(taskFrom({ title: 'Q', kind: 'Written answer', brief: 'Why?' }, 1, 'x')).toMatchObject({ threadType: 'chat', start: { kind: 'nothing' }, result: { reply: true, diff: false } })
    expect(taskFrom({ title: 'Q', kind: 'my own words', brief: 'x' }, 1, 'x').threadType).toBe('chat')
  })
  it('keeps what it had when he edits one field', () => {
    const was = task({ setup: 'bun install' } as never)
    const next = taskFrom({ title: 'New', kind: 'web screen', brief: 'b' }, 5, 'zz', was)
    expect(next).toMatchObject({ id: 'tk1', setup: 'bun install', createdAt: 1, updatedAt: 5, start: was.start })
  })
  it('refuses a diff with nothing to diff against, and a task with no result', () => {
    expect(taskProblem(taskFrom({ title: 'Q', kind: 'web screen', brief: 'x', start: { kind: 'nothing' } }, 1, 'x'))).toMatch(/repo/)
    expect(taskProblem(taskFrom({ title: 'Q', kind: 'written answer', brief: 'x', result: { reply: false, diff: false } }, 1, 'x'))).toMatch(/result/)
    expect(taskProblem(task())).toBeNull()
  })
  it('refuses a file outside the folder', () => {
    expect(() => taskFrom({ title: 'Q', kind: 'plan', brief: 'x', result: { reply: true, diff: false, file: '../out.md' } }, 1, 'x')).toThrow()
  })
  it('reads his settings over the defaults, and the defaults from nothing', () => {
    expect(runSettingsOf(null)).toEqual(RUN_DEFAULTS)
    expect(runSettingsOf('{"atOnce":2}')).toEqual({ ...RUN_DEFAULTS, atOnce: 2 })
    expect(runSettingsOf('nonsense')).toEqual(RUN_DEFAULTS)
  })
})

describe('estimateRun', () => {
  const tasks = [task(), task({ id: 'tk2', kind: 'written answer', threadType: 'chat', start: { kind: 'nothing' } } as never)]
  it('sums worked time by seat and over attempts at once, with tokens and room', () => {
    const e = estimateRun(tasks, [fable, astra], { ...RUN_DEFAULTS, atOnce: 2 }, {
      workedMs: (s) => (s.model === fable.model ? 40 * 60_000 : 20 * 60_000),
      tokens: () => 1_000,
      room: () => room(0.6),
      repoBytes: (t) => (t.start.kind === 'repo' ? 1_000_000 : null)
    })
    expect(e.attempts).toBe(4)
    expect(e.seats.map((s) => [s.seat.model, s.attempts, s.minutes, s.tokens, s.mayTake])).toEqual([
      ['claude-fable-5-2', 2, 80, 2_000, 0.3],
      ['gpt-6.3-astra', 2, 40, 2_000, 0.3]
    ])
    expect(e.minutes).toBe(60)
    expect(e.diskBytes).toBe(1_000_000)
  })
  it('says what it cannot know: no history, no tokens, no room', () => {
    const e = estimateRun(tasks, [fable], RUN_DEFAULTS, { workedMs: () => null, tokens: () => null, room: () => room(null), repoBytes: () => null })
    expect(e).toMatchObject({ minutes: null, noHistory: 2, diskBytes: null })
    expect(e.seats[0]).toMatchObject({ minutes: null, tokens: null, mayTake: null })
  })
  it('makes each task by each seat, or by the task\'s own lineup', () => {
    expect(attemptsOf([task({ lineup: [astra] } as never), task({ id: 'b' } as never)], [fable]).map((a) => a.seat.model)).toEqual(['gpt-6.3-astra', 'claude-fable-5-2'])
  })
})

describe('progressOf', () => {
  it('restates the run from what its ended attempts cost', () => {
    const a = (id: string, seat: Seat, state: TestAttempt['state'], workedMs = 0): TestAttempt => ({ id, runId: 'r', taskId: 't', seat, state, sessionId: null, scratch: null, startedAt: null, endedAt: null, error: null, result: state === 'done' ? { files: {}, diff: null, check: null, workedMs, wallMs: workedMs, tokens: { input: 10, output: 5 }, helpers: 0, compactions: 0, stoppedItself: true } : null })
    const p = progressOf({ lineup: [fable], settings: { ...RUN_DEFAULTS, atOnce: 1 }, roomAtStart: { [seatKey(fable)]: 0.8 } }, [a('1', fable, 'done', 60_000), a('2', fable, 'running'), a('3', fable, 'waiting')], () => room(0.7))
    expect(p).toMatchObject({ total: 3, done: 1, live: 1, waiting: 1, minutesLeft: 2 })
    expect(p.seats[0]).toMatchObject({ tokens: 15 })
    expect(p.seats[0]!.roomUsed).toBeCloseTo(0.1)
    expect(p.seats[0]!.roomAtThisRate).toBeCloseTo(0.3)
  })
})

describe('judging, blind', () => {
  it('gives each attempt a letter, shuffled', () => {
    const seq = [0.1, 0.9, 0.5]
    let i = 0
    const letters = lettersFor(['x', 'y', 'z'], () => seq[i++ % seq.length]!)
    expect(Object.keys(letters)).toEqual(['A', 'B', 'C'])
    expect(Object.values(letters).sort()).toEqual(['x', 'y', 'z'])
  })
  it('takes ranks with ties and a part-done judgement, and refuses a letter the task has not', () => {
    const j = { ranks: { A: 1, B: 1 }, picks: [], unusable: [], reason: 'A and B alike', notes: {} }
    expect(judgmentProblem(j, ['A', 'B', 'C'])).toBeNull()
    expect(judgmentComplete(j, ['A', 'B', 'C'])).toBe(false)
    expect(judgmentComplete({ ...j, unusable: ['C'] }, ['A', 'B', 'C'])).toBe(true)
    expect(judgmentProblem({ ...j, ranks: { D: 1 } }, ['A', 'B'])).toMatch(/D/)
    expect(judgmentProblem({ ...j, ranks: { A: 4 } }, ['A', 'B'])).toMatch(/rank/)
  })
  it('scrubs every maker and model name, with its version', () => {
    const text = 'I am Claude Opus 5.5 (claude-opus-5-5), not GPT-6.3 Astra or gpt-6.3-astra; Anthropic and OpenAI made us. Codex wrote this. Classic sonnets stay.'
    const out = scrub(text, ['claude-opus-5-5', 'gpt-6.3-astra', 'Opus 5.5', 'GPT-6.3 Astra'])
    for (const name of ['Claude', 'Opus', 'GPT', 'Astra', 'Anthropic', 'OpenAI', 'Codex', 'gpt-6', '5.5']) expect(out, name).not.toContain(name)
    expect(out).toContain('Classic sonnets stay')
  })
  it('scrubs a maker glued to other letters, and leaves a common word that is also an id', () => {
    const out = scrub('CLAUDECODE=1 ENABLE_CLAUDEAI_MCP=x; auto mode; pi is 3.14; OpenAIEmbeddings', ['auto', 'pi', 'claude-opus-5-5'])
    expect(out).not.toMatch(/claude|openai/i)
    expect(out).toContain('auto mode')
    expect(out).toContain('pi is 3.14')
  })
})

describe('the fence: his switch, off unless he turns it on', () => {
  const neon: Seat = { provider: 'antigravity', model: 'gemini-4-neon', reasoning: 'high' }
  const opus: Seat = { provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high' }

  it('a new test is not fenced, takes his default when he set one, and keeps its own when he edits another field', () => {
    const typed = taskFrom({ title: 'T', kind: 'written answer', brief: 'b' }, 1, 'a')
    expect(typed.fenced).toBe(false)
    expect(RUN_DEFAULTS.fenced).toBe(false)
    expect(taskFrom({ title: 'T', kind: 'written answer', brief: 'b' }, 1, 'a', undefined, { fenced: true }).fenced).toBe(true)
    // What he says wins over his default, and an edit of another field moves no wall.
    expect(taskFrom({ title: 'T', kind: 'written answer', brief: 'b', fenced: false }, 1, 'a', undefined, { fenced: true }).fenced).toBe(false)
    const fenced = taskFrom({ title: 'T', kind: 'written answer', brief: 'b', fenced: true }, 1, 'a')
    expect(taskFrom({ title: 'T2', kind: 'written answer', brief: 'b' }, 2, 'x', fenced).fenced).toBe(true)
    // A test saved before the switch reads off, and its old "Allow network" is read by nothing.
    const { fenced: _f, ...old } = typed
    expect(attemptsOf([old as TestTask], [opus])[0]!.fenced).toBe(false)
    expect(taskFrom({ title: 'T', kind: 'written answer', brief: 'b', network: true }, 1, 'a').network).toBe(false)
  })

  it('helpers on the attempt\'s own model is his setting too, off by default', () => {
    expect(RUN_DEFAULTS.ownModelHelpers).toBe(false)
    expect(runSettingsOf('{"ownModelHelpers":true,"fenced":true}')).toMatchObject({ ownModelHelpers: true, fenced: true })
  })

  it('a fenced test seats Claude Code and Codex alone, and says so in one line; an open one seats any', () => {
    expect(fenceable('claude') && fenceable('codex')).toBe(true)
    expect(fenceable('antigravity') || fenceable('muse') || fenceable('cursor')).toBe(false)
    expect(fenceProblem({ fenced: false }, [opus, neon])).toBeNull()
    expect(fenceProblem({ fenced: true }, [opus])).toBeNull()
    expect(fenceProblem({ fenced: true }, [opus, neon])).toBe(`A fenced test runs on Claude Code and Codex alone. Take the Antigravity model out of its models, or turn off Fence attempts.`)
    // A model the catalog knows is said by its label; one it does not, by its harness, never by its id.
    expect(fenceProblem({ fenced: true }, [{ provider: 'cursor', model: 'composer-2.5', reasoning: 'high' }])).toContain('Take Composer 2.5 out of its models')
    // He reads the model's name, not its id; a model no catalog here knows reads as its id.
    expect(seatName(opus)).toBe('Opus 5.5')
    expect(seatName({ provider: 'antigravity', model: 'far-model-9' })).toBe('far-model-9')
    // Its own lineup is the one that counts.
    expect(fenceProblem({ fenced: true, lineup: [opus] }, [neon])).toBeNull()
  })

  it('snapshots the fence on each attempt, and an attempt whose record does not say is fenced', () => {
    const open = taskFrom({ title: 'O', kind: 'written answer', brief: 'b' }, 1, 'o')
    const shut = taskFrom({ title: 'S', kind: 'written answer', brief: 'b', fenced: true }, 1, 's')
    expect(attemptsOf([open, shut], [opus]).map((a) => [a.taskId, a.fenced])).toEqual([['o', false], ['s', true]])
    expect(attemptFenced({ fenced: false })).toBe(false)
    expect(attemptFenced({ fenced: true })).toBe(true)
    expect(attemptFenced({})).toBe(true)
  })

  it('says the risk of the default plainly', () => {
    expect(FENCE_OFF_RISK_LINE).toMatch(/nobody watches an attempt/)
    // The computer that runs it (often the box), never "this computer" (the one his window is on); and the access a
    // thread of his has, which is his New threads setting, not always full.
    expect(FENCE_OFF_RISK_LINE).toMatch(/someone else\u2019s text can act on the computer that runs it as a thread of yours can/)
    expect(FENCE_OFF_RISK_LINE).not.toMatch(/this computer|full-access/)
  })
})
