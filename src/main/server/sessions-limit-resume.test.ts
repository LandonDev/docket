import { mkdtemp, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '@shared/events'
import { CUT_BACKOFF_MS, gaveUpWords, RESUME_BACKOFF_MS, RESUME_CAP, resumedWords } from '@shared/limitResume'
import { openDb, Store } from './db'
import { BootResumer } from './resumeAfterBoot'
import { Batches, setBatches } from './batch'
import { LIMIT_CONTINUE_DELAY_MS, SessionRegistry, type AccountRouter } from './sessions'

/** One controlled driver, as sessions-limits.test.ts has it: every start hands back its emit, every send is recorded. */
const emits = new Map<string, (event: AgentEvent) => void>()
const sends: { id: string; text: string }[] = []
const spawned: { id: string; model: string | null; reasoning: unknown; context1m: unknown }[] = []
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: { session: { id: string; model: string | null; reasoning?: unknown; context1m?: unknown }; emit: (event: AgentEvent) => void }) => {
        await (bootGates.get(ctx.session.id) ?? boot.gate)
        emits.set(ctx.session.id, ctx.emit)
        spawned.push({ id: ctx.session.id, model: ctx.session.model, reasoning: ctx.session.reasoning, context1m: ctx.session.context1m })
        return {
          send: async (text: string, _attachments?: unknown, opts?: { still?: () => boolean }) => {
            if (failSends.has(ctx.session.id)) throw new Error('the harness refused the message')
            // The driver's own preparation (a skills reload, slash expansion), then its last word before the input.
            await preparing.gate
            if (opts?.still && !opts.still()) throw new (await import('./drivers/types')).SendStoodDown()
            sends.push({ id: ctx.session.id, text })
            await sending.gate
          },
          interrupt: () => {},
          alive: () => !dead.has(ctx.session.id),
          dispose: async () => {
            await disposing.gate
          }
        }
      }
    }
  }
}))

/** A driver prepares a send (before its text enters the harness) until this resolves. */
const preparing: { gate: Promise<void> } = { gate: Promise.resolve() }
/** A send resolves once this does: a test holds it to act while a message is going out. */
const sending: { gate: Promise<void> } = { gate: Promise.resolve() }
/** Threads whose harness refuses every send. */
const failSends = new Set<string>()
/** A harness being put down waits on this: a test holds it to act while an old harness goes. */
const disposing: { gate: Promise<void> } = { gate: Promise.resolve() }
/** Threads whose harness process has died. */
const dead = new Set<string>()
/** One thread's harness boot waits on its own gate here, when it has one. */
const bootGates = new Map<string, Promise<void>>()
/** A harness boot waits on this: a test holds it to act while one is coming up. */
const boot: { gate: Promise<void> } = { gate: Promise.resolve() }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
// The switch lands (or finds no account), then the resumer looks a moment after the session settles.
const settle = () => sleep(LIMIT_CONTINUE_DELAY_MS + 200)

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
/** The fake gateway's picture: which accounts have room for which model. */
let room: { own: boolean; elsewhere: boolean; opus: boolean }
let now: number

/** The accounts as the registry asks them: one account `a@x.com`, its room as `room` says. */
function gateway(failover: { from: string; to: string } | null = null): AccountRouter {
  return {
    routeFor: (meta, pin) => ({ route: { account: pin?.name ?? meta.account ?? 'a@x.com', pin: pin !== null }, current: meta.account ?? pin?.name ?? 'a@x.com' }),
    failover: async () => failover,
    hasRoom: () => room.own,
    roomElsewhere: (_provider, model) => (model === 'claude-opus-5-6' ? room.opus : room.elsewhere),
    capLiftsAt: () => null,
    opensAt: () => (room.own || room.elsewhere ? null : now + 3_600_000)
  }
}

function open(): void {
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  registry.limitClock = () => now
  registry.limits = gateway()
}

beforeEach(async () => {
  emits.clear()
  dead.clear()
  sends.length = 0
  spawned.length = 0
  room = { own: false, elsewhere: false, opus: false }
  now = Date.now()
  root = await mkdtemp(join(tmpdir(), 'tc-limit-resume-'))
  open()
})
const realHome = process.env.HOME
afterEach(async () => {
  process.env.HOME = realHome
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

async function running(params: Partial<Parameters<SessionRegistry['create']>[0]> = {}): Promise<{ id: string; emit: (event: AgentEvent) => void }> {
  const session = await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', ...params })
  await registry.send(session.id, 'hello')
  const emit = (event: AgentEvent): void => emits.get(session.id)!(event)
  emit({ type: 'status', status: 'idle' })
  return { id: session.id, emit }
}

const LIMIT: AgentEvent = { type: 'error', message: "You've hit your limit", limit: { window: '5h' } }
const FABLE: AgentEvent = { type: 'error', message: "You've reached your Fable limit", limit: { window: { model: 'Fable' } } }
const CUT: AgentEvent = { type: 'error', message: 'API Error: Connection error. fetch failed' }

/** A thread whose turn ends on `error`, settled. */
async function stopped(error: AgentEvent, params: Partial<Parameters<SessionRegistry['create']>[0]> = {}, status: 'idle' | 'watching' = 'idle'): Promise<string> {
  const { id } = await running(params)
  await fail(id, error, status)
  return id
}

async function fail(id: string, error: AgentEvent, status: 'idle' | 'watching' = 'idle'): Promise<void> {
  const emit = emits.get(id)!
  emit({ type: 'status', status: 'running' })
  emit(error)
  emit({ type: 'status', status })
  await settle()
}

/** The stops the host still means to resume: one he stopped, paused or took over stays on the books as his. */
const owed = () => registry.resumer.list().filter((s) => !s.halted).map((s) => s.sessionId)
const continues = (id?: string) => sends.filter((s) => s.text.includes('<continue-run>') && (!id || s.id === id))
const notices = (id: string) => store.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'notice' && r.event.kind === 'limit' ? [r.event.message] : []))
const errorRows = (id: string) => store.eventsAfter(id, 0).filter((r) => r.event.type === 'error').length

describe('a usage limit with no room anywhere', () => {
  it('the meta says which account, which window and when it resets, and that the host owes a resume', async () => {
    const id = await stopped(LIMIT)
    expect(registry.get(id)?.failure).toMatchObject({
      kind: 'rate_limited',
      account: 'a@x.com',
      roomElsewhere: false,
      limit: { window: '5h', resetsAt: now + 3_600_000 },
      resume: { made: 0, state: 'owed' }
    })
  })

  it('three threads stop, the window resets, and all three go on with no input', async () => {
    const ids = [await stopped(LIMIT), await stopped(LIMIT), await stopped(LIMIT)]
    await registry.resumer.tick()
    expect(continues()).toHaveLength(0)
    room.own = true
    registry.refreshAccounts({ claude: new Set(['a@x.com']) })
    await sleep(400)
    for (const id of ids) {
      expect(continues(id)).toHaveLength(1)
      expect(continues(id)[0].text).toContain('a usage limit that has room again')
      expect(registry.get(id)?.canContinue).toBe(false)
      expect(notices(id)).toEqual([resumedWords('limit', 1)])
    }
    expect(registry.resumer.list()).toEqual([])
  })

  it('the clock alone resumes it: no accounts push is needed', async () => {
    const id = await stopped(LIMIT)
    room.own = true
    await registry.resumer.tick()
    expect(continues(id)).toHaveLength(1)
  })

  it(`the ${RESUME_CAP + 1}th resume of a night is refused: the thread waits and says why`, async () => {
    room.own = true
    const id = await stopped(LIMIT)
    for (let n = 1; n <= RESUME_CAP; n++) {
      now += RESUME_BACKOFF_MS[2]
      await registry.resumer.tick()
      expect(continues(id)).toHaveLength(n)
      await fail(id, LIMIT)
    }
    expect(registry.get(id)?.failure?.resume).toMatchObject({ made: RESUME_CAP, state: 'spent' })
    now += RESUME_BACKOFF_MS[2]
    await registry.resumer.tick()
    await sleep(20)
    expect(continues(id)).toHaveLength(RESUME_CAP)
    expect(notices(id).at(-1)).toBe(gaveUpWords('cap', RESUME_CAP))
    expect(notices(id).filter((m) => m.includes('waiting for you'))).toHaveLength(1)
    // His own message starts the night's count over: the next stop is resumed again.
    await registry.send(id, 'continue', { by: { kind: 'owner' } })
    now += 1
    emits.get(id)!({ type: 'status', status: 'idle' })
    await fail(id, LIMIT)
    expect(continues(id)).toHaveLength(RESUME_CAP + 1)
    expect(notices(id).at(-1)).toBe(resumedWords('limit', 1))
  })

  it('with the switch off nothing resumes, and turning it on resumes what still waits', async () => {
    registry.setLimitSettings({ resume: false })
    room.own = true
    const id = await stopped(LIMIT)
    expect(registry.get(id)?.failure?.resume).toBeUndefined()
    await registry.resumer.tick()
    expect(continues(id)).toHaveLength(0)
    expect(registry.setLimitSettings({ resume: true })).toEqual({ resume: true, fableFallback: true, fableReturn: true, agySwitch: true })
    await registry.resumer.tick()
    expect(continues(id)).toHaveLength(1)
  })

  it('a thread he stopped stays stopped', async () => {
    room.own = true
    const { id, emit } = await running()
    const child = await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: id })
    await registry.send(child.id, 'go')
    emits.get(child.id)!({ type: 'status', status: 'idle' })
    emit({ type: 'status', status: 'running' })
    await fail(child.id, CUT)
    expect(registry.resumer.list().map((s) => s.sessionId)).toEqual([child.id])
    await registry.stopRun(id)
    now += RESUME_BACKOFF_MS[2]
    await registry.resumer.tick()
    expect(continues()).toHaveLength(0)
    expect(owed()).toEqual([])
    expect(registry.resumesItself(child.id)).toBe(false)
  })

  it("his Stop on a master resting on a usage limit is kept on disk: across a restart the host resumes nothing and a child's report wakes nothing (R4 walk)", async () => {
    // Resting on the limit as a master with an open batch rests: watching. His press reaches it through Stop.
    const id = await stopped(LIMIT, {}, 'watching')
    registry.setMaster(id, true)
    await registry.stopRun(id, { person: true })
    expect(registry.stopMarked(id)).toBe(true)
    await registry.close()
    db.close()
    open()
    room.own = true
    await registry.resumer.tick()
    registry.deliverAgentReport(id, { text: '<subagent-report>kid done</subagent-report>', agentId: 'kid1', title: 'Kid', status: 'idle', settle: true })
    await sleep(30)
    expect(continues(id)).toHaveLength(0)
    expect(sends.filter((s) => s.id === id)).toHaveLength(1)
  })

  it("the overnight case: a master resting on a limit, his Stop, then the strip's Resume all: his Stop stands no more, the settle watches and a child's report goes in (R5-O1)", async () => {
    const engine = new Batches({ registry, store, runGate: async () => ({ ok: true, log: 'stub', ms: 1, exitCode: 0 }), branchOf: async () => 'master' })
    engine.attach()
    setBatches(engine)
    try {
      const m = await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', master: true, title: 'Master' })
      await registry.send(m.id, 'open the batch')
      const kid = await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: m.id, title: 'Kid' })
      await registry.send(kid.id, 'work')
      await sleep(30)
      // The night: the master hits its limit and rests watching its batch.
      await fail(m.id, LIMIT, 'watching')
      expect(registry.get(m.id)?.status).toBe('watching')
      await registry.stopRun(m.id, { person: true })
      expect(registry.stopMarked(m.id)).toBe(true)
      // The morning: the strip's Resume all.
      room.own = true
      await registry.batch('continueLimit', [m.id])
      await sleep(50)
      expect(continues(m.id)).toHaveLength(1)
      expect(registry.stopMarked(m.id)).toBe(false)
      // The resumed turn completes and settles: the master watches its open batch again.
      emits.get(m.id)!({ type: 'turn-complete' } as AgentEvent)
      emits.get(m.id)!({ type: 'status', status: 'idle' })
      await sleep(30)
      expect(registry.get(m.id)?.status).toBe('watching')
      // The child settles: its report goes in.
      const before = sends.filter((s) => s.id === m.id).length
      emits.get(kid.id)!({ type: 'status', status: 'running' })
      emits.get(kid.id)!({ type: 'turn-complete' } as AgentEvent)
      emits.get(kid.id)!({ type: 'status', status: 'idle' })
      await sleep(80)
      expect(sends.filter((s) => s.id === m.id).length).toBeGreaterThan(before)
      expect(sends.filter((s) => s.id === m.id).at(-1)?.text).toContain('<subagent-report')
    } finally {
      setBatches(null)
      engine.dispose()
    }
  })

  it('a restart forgets neither the stop, the hold nor the count', async () => {
    const id = await stopped(FABLE, { model: 'claude-fable-5-1' }, 'watching')
    registry.resumer.take(id)
    registry.deliverAgentReport(id, { text: '<subagent-report>child one done</subagent-report>', agentId: 'kid1', title: 'Kid 1', status: 'idle' })
    await registry.close()
    db.close()
    open()
    expect(registry.resumer.list().map((s) => s.sessionId)).toEqual([id])
    // Still held: a child's report parks instead of spending a turn on the cap.
    registry.deliverAgentReport(id, { text: '<subagent-report>child two done</subagent-report>', agentId: 'kid2', title: 'Kid 2', status: 'idle' })
    await sleep(30)
    expect(sends).toHaveLength(1)
    room.own = true
    now += CUT_BACKOFF_MS[1]
    await registry.resumer.tick()
    expect(continues(id)).toHaveLength(1)
    // The report parked before the restart rides along with the one parked after it.
    expect(continues(id)[0].text).toContain('child one done')
    expect(continues(id)[0].text).toContain('child two done')
    expect(notices(id)).toEqual([resumedWords('limit', 2)])
  })
})

describe('another account has room', () => {
  it('the switch and its continue are one of the night\'s resumes, and the cap refuses the fourth', async () => {
    registry.limits = gateway({ from: 'a@x.com', to: 'b@x.com' })
    // The account the thread is moved to has room.
    room.own = true
    const { id } = await running()
    for (let n = 1; n <= RESUME_CAP; n++) {
      await fail(id, LIMIT)
      // The first goes at once; a second and third of the night wait out their clock.
      now += RESUME_BACKOFF_MS[2]
      await registry.resumer.tick()
      expect(continues(id)).toHaveLength(n)
      expect(continues(id).at(-1)!.text).toContain('the app switched to b@x.com')
      expect(notices(id).at(-1)).toBe(resumedWords('limit', n))
    }
    await fail(id, LIMIT)
    await sleep(20)
    expect(continues(id)).toHaveLength(RESUME_CAP)
    expect(registry.get(id)?.failure?.resume).toMatchObject({ made: RESUME_CAP, state: 'spent' })
    expect(notices(id).at(-1)).toContain('waiting for you')
  })
})

describe('a limit the harness says in words', () => {
  it('charges the account that refused, as the gateway saw it, never the row\'s (R1-S4)', async () => {
    const charged: (string | null)[] = []
    registry.limits = { ...gateway(), failover: async (_id, info) => (charged.push(info.account), null) }
    const { id } = await running()
    expect(registry.get(id)?.account).toBe('a@x.com')
    // The live CLI still spent from b when the provider refused it; the row had moved to a.
    registry.noteRefusal(id, { status: 429, code: null, account: 'b@x.com' })
    await fail(id, LIMIT)
    expect(charged).toEqual(['b@x.com'])
    expect(registry.get(id)?.failure?.account).toBe('b@x.com')
  })

  it('with no gateway word, the row\'s account', async () => {
    const charged: (string | null)[] = []
    registry.limits = { ...gateway(), failover: async (_id, info) => (charged.push(info.account), null) }
    const id = await stopped(LIMIT)
    expect(charged).toEqual(['a@x.com'])
    expect(registry.get(id)?.failure?.account).toBe('a@x.com')
  })
})

describe('Fable runs out', () => {
  it('the thread goes on as Opus 5.6 at the same effort and context, and a notice row says so', async () => {
    room.opus = true
    const id = await stopped(FABLE, { model: 'claude-fable-5-1', reasoning: 'high', context1m: true })
    expect(registry.get(id)).toMatchObject({ model: 'claude-opus-5-6', reasoning: 'high', context1m: true })
    expect(notices(id)).toEqual([resumedWords('fallback', 1)])
    expect(continues(id)).toHaveLength(1)
    expect(continues(id)[0].text).toContain('the app moved this thread to Opus 5.6')
    expect(spawned.at(-1)).toMatchObject({ id, model: 'claude-opus-5-6', reasoning: 'high', context1m: true })
    expect(registry.get(id)?.canContinue).toBe(false)
  })

  it('a master whose model is out wakes once when it is back, with every report that parked', async () => {
    const id = await stopped(FABLE, { model: 'claude-fable-5-1' }, 'watching')
    const before = { sends: sends.length, errors: errorRows(id) }
    for (const n of [1, 2, 3]) registry.deliverAgentReport(id, { text: `<subagent-report>child ${n} done</subagent-report>`, agentId: `kid${n}`, title: `Kid ${n}`, status: 'idle' })
    await sleep(30)
    // No room for Opus yet: nothing wakes it, no card is written.
    expect(sends).toHaveLength(before.sends)
    expect(errorRows(id)).toBe(before.errors)
    // Fable is back.
    room.own = true
    registry.refreshAccounts({ claude: new Set(['a@x.com']) })
    await sleep(400)
    expect(sends.slice(before.sends)).toHaveLength(1)
    const wake = sends.at(-1)!.text
    expect(wake).toContain('<continue-run>')
    for (const n of [1, 2, 3]) expect(wake).toContain(`child ${n} done`)
    expect(errorRows(id)).toBe(before.errors)
  })

  it('with the switch off the thread stays on Fable and waits for the reset', async () => {
    registry.setLimitSettings({ fableFallback: false })
    room.opus = true
    const id = await stopped(FABLE, { model: 'claude-fable-5-1' })
    expect(registry.get(id)?.model).toBe('claude-fable-5-1')
    expect(continues(id)).toHaveLength(0)
    expect(registry.get(id)?.failure?.resume).toMatchObject({ made: 0, state: 'owed' })
  })

  it('Opus out too: it stays on Fable', async () => {
    const id = await stopped(FABLE, { model: 'claude-fable-5-1' })
    expect(registry.get(id)?.model).toBe('claude-fable-5-1')
    expect(notices(id)).toEqual([])
  })

  it('the fallback still works with the resume switch off', async () => {
    registry.setLimitSettings({ resume: false })
    room.opus = true
    const id = await stopped(FABLE, { model: 'claude-fable-5-1' })
    expect(registry.get(id)?.model).toBe('claude-opus-5-6')
    expect(continues(id)).toHaveLength(1)
  })
})

describe('a turn the provider cut', () => {
  it('resumes on its own after the wait, and says so in the thread', async () => {
    const id = await stopped(CUT)
    expect(registry.get(id)?.failure).toMatchObject({ kind: 'network', resume: { made: 0, state: 'owed' } })
    await registry.resumer.tick()
    expect(continues(id)).toHaveLength(0)
    now += CUT_BACKOFF_MS[0]
    await registry.resumer.tick()
    expect(continues(id)).toHaveLength(1)
    expect(continues(id)[0].text).toContain('the provider cutting the turn (Could not reach Anthropic)')
    expect(notices(id)).toEqual([resumedWords('cut', 1)])
  })

  it('a turn that went on by itself is left alone', async () => {
    const { id, emit } = await running()
    emit({ type: 'status', status: 'running' })
    emit(CUT)
    emit({ type: 'assistant-text', text: 'carrying on', delta: false } as AgentEvent)
    emit({ type: 'status', status: 'idle' })
    now += CUT_BACKOFF_MS[0]
    await registry.resumer.tick()
    expect(continues(id)).toHaveLength(0)
    expect(registry.resumer.list()).toEqual([])
  })
})

describe('a child stopped on a limit', () => {
  it('with no account left, tells its parent at the stop in one line, and once more when the host gives up', async () => {
    const { id: parent } = await running()
    const child = await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })
    await registry.send(child.id, 'go')
    emits.get(child.id)!({ type: 'status', status: 'idle' })
    await sleep(20)
    const before = sends.filter((s) => s.id === parent).length
    await fail(child.id, LIMIT)
    // No account has room for its model: the parent hears so now, with when room returns, and chooses.
    const told = sends.filter((s) => s.id === parent).slice(before)
    expect(told).toHaveLength(1)
    expect(told[0].text).toContain('It stopped on a usage limit. Sonnet 5.5 has no room on any Claude account until')
    expect(told[0].text).toContain('To go on sooner, use another model (list_limits lists what has room now).')
    expect(registry.resumesItself(child.id)).toBe(true)
    // The night's resumes run out under it.
    for (let n = 0; n < RESUME_CAP; n++) registry.resumer.take(parent)
    await registry.resumer.tick()
    await sleep(30)
    expect(registry.resumesItself(child.id)).toBe(false)
    const woke = sends.filter((s) => s.id === parent).slice(before + 1)
    expect(woke).toHaveLength(1)
    expect(woke[0].text).toContain('<subagent-report>')
    expect(notices(child.id).at(-1)).toContain('waiting for you')
  })
})

describe('what a host resume never touches', () => {
  /** A root with two subagents, each at rest after one turn; the root mid-turn. */
  async function family(): Promise<{ parent: string; kids: string[] }> {
    const { id: parent, emit } = await running()
    const kids: string[] = []
    for (let i = 0; i < 2; i++) {
      const child = await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })
      await registry.send(child.id, 'go')
      emits.get(child.id)!({ type: 'status', status: 'idle' })
      kids.push(child.id)
    }
    emit({ type: 'status', status: 'running' })
    return { parent, kids }
  }

  it('a sibling whose clock still runs, and a root that did not fail', async () => {
    const { parent, kids } = await family()
    await fail(kids[0], LIMIT)
    emits.get(kids[1])!({ type: 'status', status: 'running' })
    emits.get(kids[1])!(CUT)
    emits.get(kids[1])!({ type: 'status', status: 'idle' })
    emits.get(parent)!({ type: 'status', status: 'idle' })
    const before = sends.length
    room.own = true
    await registry.resumer.tick()
    // The limit stop had room and went; the cut turn waits for its clock; the root is not nudged (it heard the
    // limit stop's one line at the stop, when no account had room, and that is all).
    expect(sends.slice(before).filter((s) => s.id !== parent).map((s) => s.id)).toEqual([kids[0]])
    expect(registry.get(kids[1])?.canContinue).toBe(true)
    expect(continues(parent)).toHaveLength(0)
  })

  it('a child he stopped, when a sibling resumes', async () => {
    const { kids } = await family()
    await fail(kids[0], CUT)
    await fail(kids[1], CUT)
    await registry.stopSubtree(kids[0])
    now += CUT_BACKOFF_MS[0]
    await registry.resumer.tick()
    expect(continues(kids[1])).toHaveLength(1)
    expect(continues(kids[0])).toHaveLength(0)
  })

  it('a tree he paused, a watching master the host was going to resume too', async () => {
    const id = await stopped(FABLE, { model: 'claude-fable-5-1' }, 'watching')
    expect(registry.resumesItself(id)).toBe(true)
    await registry.pauseRun(id)
    room.own = true
    registry.refreshAccounts({ claude: new Set(['a@x.com']) })
    await registry.resumer.tick()
    await sleep(50)
    expect(continues(id)).toHaveLength(0)
    expect(owed()).toEqual([])
    expect(registry.get(id)?.failure?.resume).toBeUndefined()
  })

  it('a thread he stops while its account switch is still landing', async () => {
    let land: (v: { from: string; to: string }) => void = () => {}
    registry.limits = { ...gateway(), failover: () => new Promise((resolve) => (land = resolve)) }
    room.own = true
    const { id, emit } = await running()
    emit({ type: 'status', status: 'running' })
    emit(LIMIT)
    await registry.stopRun(id)
    emit({ type: 'status', status: 'idle' })
    land({ from: 'a@x.com', to: 'b@x.com' })
    await settle()
    await registry.resumer.tick()
    expect(continues(id)).toHaveLength(0)
  })
})

describe('reports for a thread the host is about to resume', () => {
  it('wake nothing while it waits its clock out, and ride in its one continue', async () => {
    const id = await stopped(CUT, {}, 'watching')
    const before = sends.length
    registry.deliverAgentReport(id, { text: '<subagent-report>child done</subagent-report>', agentId: 'kid', title: 'Kid', status: 'idle' })
    await sleep(30)
    expect(sends).toHaveLength(before)
    now += CUT_BACKOFF_MS[0]
    await registry.resumer.tick()
    expect(sends.slice(before)).toHaveLength(1)
    expect(sends.at(-1)!.text).toContain('<continue-run>')
    expect(sends.at(-1)!.text).toContain('child done')
  })

  it('wake nothing once its night is spent: they wait for his message', async () => {
    const id = await stopped(LIMIT, {}, 'watching')
    for (let n = 0; n < RESUME_CAP; n++) registry.resumer.take(id)
    room.own = true
    await registry.resumer.tick()
    expect(registry.get(id)?.failure?.resume).toMatchObject({ made: RESUME_CAP, state: 'spent' })
    const before = sends.length
    registry.deliverAgentReport(id, { text: '<subagent-report>child done</subagent-report>', agentId: 'kid', title: 'Kid', status: 'idle' })
    await sleep(30)
    expect(sends).toHaveLength(before)
    await registry.send(id, 'go on', { by: { kind: 'owner' } })
    expect(sends.at(-1)!.text).toContain('child done')
    expect(sends.at(-1)!.text).toContain('go on')
  })
})

it('a limit the gateway classified drives the stop when the harness names no window', async () => {
  const { id, emit } = await running()
  registry.noteRefusal(id, { status: 429, code: null, account: 'a@x.com', limit: { window: 'weekly' } })
  emit({ type: 'status', status: 'running' })
  // The claude driver reads these words as the per-minute limiter.
  emit({ type: 'error', message: 'API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your rate limit."}}', limit: { window: 'transient' } })
  emit({ type: 'status', status: 'idle' })
  expect(registry.get(id)?.failure).toMatchObject({ kind: 'rate_limited', limit: { window: 'weekly' } })
  expect(registry.resumer.list()).toEqual([expect.objectContaining({ sessionId: id, why: 'limit' })])
})

it('a switch of account that landed is room only where the picture cannot say: the account capped again waits', async () => {
  registry.limits = gateway({ from: 'a@x.com', to: 'b@x.com' })
  const { id } = await running()
  // The picture says no account has room, the one the thread moved to included.
  await fail(id, LIMIT)
  await registry.resumer.tick()
  expect(registry.get(id)?.account).toBe('b@x.com')
  expect(continues(id)).toHaveLength(0)
})

describe('while a host resume boots its harness', () => {
  /** A cut turn whose resume is out, held at the boot; `open` lets the harness come up. */
  async function booting(): Promise<{ id: string; resumed: Promise<void>; open: () => void }> {
    const id = await stopped(CUT)
    now += CUT_BACKOFF_MS[0]
    let open: () => void = () => {}
    boot.gate = new Promise((resolve) => (open = resolve))
    const resumed = registry.resumer.tick()
    await sleep(30)
    return { id, resumed, open }
  }
  afterEach(() => {
    boot.gate = Promise.resolve()
    sending.gate = Promise.resolve()
  })

  it('the switch turned off wins: nothing is sent', async () => {
    const { id, resumed, open } = await booting()
    registry.setLimitSettings({ resume: false })
    open()
    await resumed
    await sleep(30)
    expect(continues(id)).toHaveLength(0)
    // The stop is still on the books: turned back on, the thread is resumed.
    registry.setLimitSettings({ resume: true })
    now += RESUME_BACKOFF_MS[2]
    await registry.resumer.tick()
    expect(continues(id)).toHaveLength(1)
  })

  it('a Continue by a key that is not his wins too: one continue goes out, and the count stays', async () => {
    const { id, resumed, open } = await booting()
    registry.tookOver(id, { owner: false })
    const theirs = registry.continueRun(id)
    open()
    await Promise.all([resumed, theirs])
    await sleep(30)
    expect(continues(id)).toHaveLength(1)
    expect(continues(id)[0].text).not.toContain('the app resumed this thread by itself')
    expect(registry.resumer.made(id)).toBe(1)
  })

  it('a Stop while the nudge is going out keeps the failure showing, so what is parked still waits for him', async () => {
    const id = await stopped(CUT, {}, 'watching')
    now += CUT_BACKOFF_MS[0]
    let sent: () => void = () => {}
    sending.gate = new Promise((resolve) => (sent = resolve))
    const resumed = registry.resumer.tick()
    await sleep(30)
    expect(continues(id)).toHaveLength(1)
    await registry.interrupt(id)
    sent()
    sending.gate = Promise.resolve()
    await resumed
    await sleep(30)
    expect(registry.get(id)?.canContinue).toBe(true)
    const before = sends.length
    registry.deliverAgentReport(id, { text: '<subagent-report>child done</subagent-report>', agentId: 'kid', title: 'Kid', status: 'idle' })
    await registry.resumer.tick()
    await sleep(30)
    expect(sends).toHaveLength(before)
  })

  it('a Stop wins: the harness comes up and nothing is sent', async () => {
    const { id, resumed, open } = await booting()
    await registry.interrupt(id)
    open()
    await resumed
    await sleep(30)
    expect(continues(id)).toHaveLength(0)
  })

  it('his own message wins: it goes in, and no nudge follows it', async () => {
    const { id, resumed, open } = await booting()
    const sent = registry.send(id, 'my own word', { by: { kind: 'owner' } })
    open()
    await Promise.all([resumed, sent])
    await sleep(30)
    expect(sends.filter((s) => s.id === id).at(-1)!.text).toContain('my own word')
    expect(continues(id)).toHaveLength(0)
  })

  it('his own Continue takes the tree over: one continue goes out, his', async () => {
    const { id, resumed, open } = await booting()
    registry.tookOver(id)
    const mine = registry.continueRun(id)
    open()
    await Promise.all([resumed, mine])
    await sleep(30)
    expect(continues(id)).toHaveLength(1)
    expect(continues(id)[0].text).not.toContain('the app resumed this thread by itself')
  })
})

it('his Continue on one child takes over that child alone: a failed sibling keeps its own resume', async () => {
  const { id: parent, emit } = await running()
  const kids: string[] = []
  for (let i = 0; i < 2; i++) {
    const child = await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })
    await registry.send(child.id, 'go')
    emits.get(child.id)!({ type: 'status', status: 'idle' })
    kids.push(child.id)
  }
  emit({ type: 'status', status: 'running' })
  await fail(kids[0], CUT)
  await fail(kids[1], CUT)
  registry.tookOver(kids[0])
  expect(owed()).toEqual([kids[1]])
  expect(registry.resumesItself(kids[1])).toBe(true)
})

it('a Continue of every tree by a key that is not his takes the stops over and leaves the night\'s count as it was', async () => {
  const id = await stopped(LIMIT)
  registry.resumer.take(id)
  await registry.continueAllErrors({ owner: false })
  expect(owed()).toEqual([])
  expect(registry.resumer.made(id)).toBe(1)
  expect(continues(id)).toHaveLength(1)
})

it('at boot a thread stopped on a limit has one owner: the boot resumer passes it over, and the limit resumer waits for that', async () => {
  const id = await stopped(FABLE, { model: 'claude-fable-5-1' }, 'watching')
  store.recordResumeAfterBoot([{ sessionId: id, recordedAt: Date.now(), lastUserSeq: null, shutdownAt: Date.now() }])
  await registry.close()
  db.close()
  open()
  room.own = true
  const before = sends.length
  // While the boot resumer still has the thread to look at, the limit resumer does nothing.
  registry.resumePending.add(id)
  await registry.resumer.tick()
  expect(sends).toHaveLength(before)
  registry.resumePending.delete(id)
  const result = await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
  expect(result).toMatchObject({ resumed: [], skipped: [id] })
  expect(store.listResumeAfterBoot()).toEqual([])
  expect(registry.resumePending.has(id)).toBe(false)
  expect(sends).toHaveLength(before)
  await registry.resumer.tick()
  expect(sends.slice(before)).toHaveLength(1)
  expect(sends.at(-1)!.text).toContain('<continue-run>')
  expect(sends.at(-1)!.text).not.toContain('<host-restarted>')
})

it('the boot resumer leaves a thread stopped on a limit to the limit resumer: one nudge, under the cap', async () => {
  const id = await stopped(FABLE, { model: 'claude-fable-5-1' }, 'watching')
  const before = sends.length
  expect(await registry.resumeStopped(id, { restartedAt: Date.now() })).toBe(false)
  expect(sends).toHaveLength(before)
  room.own = true
  await registry.resumer.tick()
  expect(sends.slice(before)).toHaveLength(1)
  expect(sends.at(-1)!.text).toContain('<continue-run>')
})

it('a switch of account that lands after his own message moves nothing', async () => {
  let land: (v: { from: string; to: string }) => void = () => {}
  registry.limits = { ...gateway(), failover: () => new Promise((resolve) => (land = resolve)) }
  const { id, emit } = await running()
  emit({ type: 'status', status: 'running' })
  emit(LIMIT)
  emit({ type: 'status', status: 'idle' })
  await registry.send(id, 'never mind, do this', { by: { kind: 'owner' } })
  land({ from: 'a@x.com', to: 'b@x.com' })
  await sleep(30)
  expect(registry.get(id)?.account).toBe('a@x.com')
})

it('a model change the host was making is dropped when its stop is gone by the time the old harness is down', async () => {
  const id = await stopped(FABLE, { model: 'claude-fable-5-1' })
  await registry.tune(id, { model: 'claude-opus-5-6' }, { hold: true, still: () => false })
  expect(registry.get(id)?.model).toBe('claude-fable-5-1')
})

describe('a held thread\'s reports stay on disk until the send that carries them is out', () => {
  const report = { text: '<subagent-report>child done</subagent-report>', agentId: 'kid', title: 'Kid', status: 'idle' }
  const onDisk = () => store.listParkedReports().flatMap((p) => p.reports.map((r) => (r as { agentId: string }).agentId))
  afterEach(() => {
    boot.gate = Promise.resolve()
  })

  it('his own message: through the wait for its harness, then gone once delivered', async () => {
    const id = await stopped(CUT, {}, 'watching')
    registry.deliverAgentReport(id, report)
    expect(onDisk()).toEqual(['kid'])
    await registry.interrupt(id)
    let open: () => void = () => {}
    boot.gate = new Promise((resolve) => (open = resolve))
    const sent = registry.send(id, 'go on', { by: { kind: 'owner' } })
    await sleep(30)
    // Taken for his message, which still waits for a harness: a restart now would bring it back.
    expect(onDisk()).toEqual(['kid'])
    open()
    await sent
    expect(sends.at(-1)!.text).toContain('child done')
    expect(onDisk()).toEqual([])
  })

  it('the host\'s resume: gone once its continue is out', async () => {
    const id = await stopped(CUT, {}, 'watching')
    registry.deliverAgentReport(id, report)
    now += CUT_BACKOFF_MS[0]
    await registry.resumer.tick()
    expect(continues(id)[0].text).toContain('child done')
    expect(onDisk()).toEqual([])
  })

  it('a send takes off the disk only the reports it carried, never another send\'s', async () => {
    const id = await stopped(CUT, {}, 'watching')
    const inner = registry as unknown as {
      takeReports(id: string): { items: unknown[] }
      sentReports(id: string, items: unknown[]): void
    }
    registry.deliverAgentReport(id, report)
    // Claimed by a message that still waits for its harness.
    const waiting = inner.takeReports(id)
    registry.deliverAgentReport(id, { ...report, agentId: 'kid2' })
    const other = inner.takeReports(id)
    // A send that carried none is out; then the one that carried the second.
    inner.sentReports(id, [])
    expect(onDisk()).toEqual(['kid', 'kid2'])
    inner.sentReports(id, other.items)
    expect(onDisk()).toEqual(['kid'])
    inner.sentReports(id, waiting.items)
    expect(onDisk()).toEqual([])
  })

  it('a send that fails puts them back on the list and the disk', async () => {
    const id = await stopped(CUT, {}, 'watching')
    registry.deliverAgentReport(id, report)
    now += CUT_BACKOFF_MS[0]
    failSends.add(id)
    await registry.resumer.tick()
    failSends.delete(id)
    expect(onDisk()).toEqual(['kid'])
    now += CUT_BACKOFF_MS[1]
    await registry.resumer.tick()
    expect(continues(id).at(-1)!.text).toContain('child done')
    expect(onDisk()).toEqual([])
  })
})

describe('a held master he stops', () => {
  const report = (n: number) => ({ text: `<subagent-report>child ${n} done</subagent-report>`, agentId: `kid${n}`, title: `Kid ${n}`, status: 'idle' })

  it('is not woken by the reports parked for it, by a later one, by room coming back, or by a restart', async () => {
    const id = await stopped(FABLE, { model: 'claude-fable-5-1' }, 'watching')
    registry.deliverAgentReport(id, report(1))
    const before = sends.length
    await registry.interrupt(id)
    await sleep(30)
    registry.deliverAgentReport(id, report(2))
    room.own = true
    registry.refreshAccounts({ claude: new Set(['a@x.com']) })
    await registry.resumer.tick()
    await sleep(50)
    expect(sends).toHaveLength(before)
    await registry.close()
    db.close()
    open()
    registry.startLimitResumer(60_000)
    expect(await registry.resumeStopped(id, { restartedAt: Date.now() })).toBe(false)
    registry.deliverAgentReport(id, report(3))
    await registry.resumer.tick()
    await sleep(50)
    expect(sends).toHaveLength(before)
    // His own message moves it, and carries all three.
    await registry.send(id, 'go on', { by: { kind: 'owner' } })
    for (const n of [1, 2, 3]) expect(sends.at(-1)!.text).toContain(`child ${n} done`)
    expect(sends.slice(before)).toHaveLength(1)
  })
})

describe('reports a restart carried over', () => {
  const report = { text: '<subagent-report>child done</subagent-report>', agentId: 'kid', title: 'Kid', status: 'idle' }

  it('go in at boot for a thread at rest that nothing holds', async () => {
    const { id } = await running()
    await registry.pauseRun(id)
    // Parked behind something that is gone after the restart (here: put on disk as a busy parent's would be).
    store.putParkedReports(id, [report])
    await registry.close()
    db.close()
    open()
    const before = sends.length
    registry.startLimitResumer(60_000)
    await sleep(50)
    expect(sends.slice(before)).toHaveLength(1)
    expect(sends.at(-1)!.text).toContain('child done')
  })

  it('are left to the boot resumer for a thread it is about to bring back', async () => {
    const { id } = await running()
    store.putParkedReports(id, [report])
    store.recordResumeAfterBoot([{ sessionId: id, recordedAt: Date.now(), lastUserSeq: null, shutdownAt: Date.now() }])
    await registry.close()
    db.close()
    open()
    const before = sends.length
    registry.startLimitResumer(60_000)
    await sleep(50)
    expect(sends).toHaveLength(before)
  })

  it('wait as they did for a thread whose last turn failed', async () => {
    registry.setLimitSettings({ resume: false })
    const id = await stopped(CUT)
    store.putParkedReports(id, [report])
    await registry.close()
    db.close()
    open()
    const before = sends.length
    registry.startLimitResumer(60_000)
    await sleep(50)
    expect(sends).toHaveLength(before)
  })
})

describe('the host\'s own fallback to Opus 5.6 is held to the press\'s standard (R1-S2, R1-O1)', () => {
  const FABLE_MODEL = 'claude-fable-5-1'
  /** A Fable stop waiting for Opus room; then Opus has room and the resume is held at the Opus harness's boot. */
  async function moving(): Promise<{ id: string; resumed: Promise<void>; open: () => void }> {
    const id = await stopped(FABLE, { model: FABLE_MODEL })
    expect(continues(id)).toHaveLength(0)
    let open: () => void = () => {}
    boot.gate = new Promise((resolve) => (open = resolve))
    room.opus = true
    const resumed = registry.resumer.tick()
    await sleep(30)
    return { id, resumed, open }
  }
  afterEach(() => {
    boot.gate = Promise.resolve()
    failSends.clear()
  })
  const resumedRows = (id: string) => notices(id).filter((m) => m.startsWith('Resumed'))

  it('a Stop while the Opus harness boots: nothing is sent, no row says it resumed, and the row stays on Fable', async () => {
    const { id, resumed, open } = await moving()
    // The Opus harness boots for the nudge alone: the row says Fable until the nudge is in.
    expect(registry.get(id)?.model).toBe(FABLE_MODEL)
    await registry.interrupt(id)
    open()
    await resumed
    await sleep(50)
    expect(continues(id)).toHaveLength(0)
    expect(resumedRows(id)).toEqual([])
    expect(registry.get(id)?.model).toBe(FABLE_MODEL)
  })

  it('the switch turned off, or Opus filling, while it boots: the same', async () => {
    for (const change of [() => registry.setLimitSettings({ fableFallback: false }), () => (room.opus = false)]) {
      const { id, resumed, open } = await moving()
      change()
      open()
      await resumed
      await sleep(50)
      expect(continues(id)).toHaveLength(0)
      expect(resumedRows(id)).toEqual([])
      expect(registry.get(id)?.model).toBe(FABLE_MODEL)
      registry.setLimitSettings({ fableFallback: true })
      room.opus = false
    }
  })

  it('a send the harness refuses: no "Resumed" row, and the model goes back, try after try', async () => {
    const id = await stopped(FABLE, { model: FABLE_MODEL })
    failSends.add(id)
    room.opus = true
    for (let n = 0; n < 2; n++) {
      now += RESUME_BACKOFF_MS[2]
      await registry.resumer.tick()
      await sleep(50)
    }
    expect(resumedRows(id)).toEqual([])
    expect(registry.get(id)?.model).toBe(FABLE_MODEL)
  })

  it('a nudge that went keeps Opus and writes the row after it, once', async () => {
    const { id, resumed, open } = await moving()
    expect(resumedRows(id)).toEqual([])
    open()
    await resumed
    await sleep(50)
    expect(continues(id)).toHaveLength(1)
    expect(resumedRows(id)).toEqual([resumedWords('fallback', 1)])
    expect(registry.get(id)?.model).toBe('claude-opus-5-6')
  })

  it('his own message with a model change, started while the resume boots, voids the claim', async () => {
    const { id, resumed, open } = await booting()
    const mine = registry.send(id, 'my own word', { by: { kind: 'owner' }, model: 'claude-opus-5-6' })
    await sleep(10)
    open()
    await Promise.all([resumed, mine])
    await sleep(50)
    expect(continues(id)).toHaveLength(0)
    expect(sends.filter((s) => s.id === id).at(-1)!.text).toContain('my own word')
  })

  it('each thread of a tree hears its own reason: a cut sibling is never told it moved to Opus', async () => {
    const { id: parent } = await running()
    const kids: string[] = []
    for (const model of [FABLE_MODEL, 'claude-sonnet-5-5']) {
      const child = await registry.create({ cwd: root, provider: 'claude', model, parentId: parent })
      await registry.send(child.id, 'go')
      emits.get(child.id)!({ type: 'status', status: 'idle' })
      kids.push(child.id)
    }
    await fail(kids[0], FABLE)
    await fail(kids[1], CUT)
    room.opus = true
    now += CUT_BACKOFF_MS[0]
    await registry.resumer.tick()
    await sleep(50)
    expect(continues(kids[0])[0].text).toContain('moved this thread to Opus 5.6')
    expect(continues(kids[1])[0].text).not.toContain('Opus')
    expect(continues(kids[1])[0].text).toContain('the provider cutting the turn')
  })

  /** A cut turn whose resume is out, held at the boot. */
  async function booting(): Promise<{ id: string; resumed: Promise<void>; open: () => void }> {
    const id = await stopped(CUT)
    now += CUT_BACKOFF_MS[0]
    let open: () => void = () => {}
    boot.gate = new Promise((resolve) => (open = resolve))
    const resumed = registry.resumer.tick()
    await sleep(30)
    return { id, resumed, open }
  }
})

describe('his word and the night\'s count (R1-S5)', () => {
  it('a message the host refused clears nothing', async () => {
    room.own = true
    const id = await stopped(LIMIT)
    for (let n = 0; n < RESUME_CAP; n++) registry.resumer.take(id)
    now += 1
    registry.turnRefusalOf = () => 'Mail did not load'
    await expect(registry.send(id, 'go on', { by: { kind: 'owner' } })).rejects.toThrow('Mail did not load')
    registry.turnRefusalOf = null
    expect(registry.resumer.made(id)).toBe(RESUME_CAP)
  })

  it('his message to a child\'s parent starts the child\'s count over; his Continue on a sibling does not', async () => {
    const { id: parent, emit } = await running()
    const kids: string[] = []
    for (let i = 0; i < 2; i++) {
      const child = await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })
      await registry.send(child.id, 'go')
      emits.get(child.id)!({ type: 'status', status: 'idle' })
      kids.push(child.id)
    }
    emit({ type: 'status', status: 'running' })
    for (let n = 0; n < RESUME_CAP; n++) registry.resumer.take(parent)
    await fail(kids[0], LIMIT)
    await fail(kids[1], LIMIT)
    expect(registry.get(kids[0])?.failure?.resume?.state).toBe('spent')
    now += 1
    registry.tookOver(kids[1])
    expect(registry.resumesItself(kids[0])).toBe(false)
    // A restart keeps it so.
    await registry.close()
    db.close()
    open()
    expect(registry.resumesItself(kids[0])).toBe(false)
    emits.get(parent)!({ type: 'status', status: 'idle' })
    await registry.send(parent, 'carry on', { by: { kind: 'owner' } })
    expect(registry.resumesItself(kids[0])).toBe(true)
  })
})

describe('a report drain that waits on a harness (R1-S7)', () => {
  afterEach(() => {
    disposing.gate = Promise.resolve()
  })

  it('his Stop while its stale harness is put down: nothing boots or is sent, and the reports go back on the parked list', async () => {
    registry.setLimitSettings({ resume: false })
    const id = await stopped(CUT, {}, 'watching')
    // Its harness is stale (a tune while it watched): the drain puts it down before it boots another.
    await registry.tune(id, { fast: true })
    let put: () => void = () => {}
    disposing.gate = new Promise((resolve) => (put = resolve))
    const before = { sends: sends.length, spawned: spawned.length }
    registry.deliverAgentReport(id, { text: '<subagent-report>child done</subagent-report>', agentId: 'kid', title: 'Kid', status: 'idle' })
    await sleep(20)
    await registry.interrupt(id)
    put()
    await sleep(50)
    expect(sends.slice(before.sends).filter((s) => s.id === id)).toHaveLength(0)
    expect(spawned.slice(before.spawned).filter((s) => s.id === id)).toHaveLength(0)
    expect(store.listParkedReports().find((r) => r.sessionId === id)?.reports).toHaveLength(1)
  })
})

describe('a stop the pause found, and a harness death under one (R1-O3, R1-O4, R1-S9)', () => {
  it('his Resume of a paused tree gives a member stopped on a limit back to the host', async () => {
    const { id: parent, emit } = await running()
    const child = await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })
    await registry.send(child.id, 'go')
    emits.get(child.id)!({ type: 'status', status: 'idle' })
    emit({ type: 'status', status: 'running' })
    await fail(child.id, LIMIT)
    expect(registry.resumesItself(child.id)).toBe(true)
    await registry.pauseRun(parent)
    expect(registry.resumesItself(child.id)).toBe(false)
    await registry.resumePausedRun(parent)
    expect(registry.resumesItself(child.id)).toBe(true)
    room.own = true
    await registry.resumer.tick()
    await sleep(30)
    expect(continues(child.id)).toHaveLength(1)
  })

  it('a Stop after the pause keeps it his', async () => {
    const id = await stopped(LIMIT)
    await registry.pauseRun(id)
    await registry.interrupt(id)
    await registry.resumePausedRun(id)
    expect(registry.resumesItself(id)).toBe(false)
  })

  it('a watching master stopped on a limit whose harness dies is still resumed when room is back', async () => {
    registry.setLimitSettings({ fableFallback: false })
    const id = await stopped(FABLE, { model: 'claude-fable-5-1' }, 'watching')
    // The liveness sweep found its harness gone: the row reads stopped, as settleGoneHarness leaves a master's.
    store.updateSession(id, { status: 'stopped' })
    expect(registry.resumesItself(id)).toBe(true)
    room.own = true
    await registry.resumer.tick()
    await sleep(30)
    expect(continues(id)).toHaveLength(1)
  })

  it('a death in an open turn that no error reported is a cut the host resumes', async () => {
    const { id, emit } = await running()
    emit({ type: 'status', status: 'running' })
    dead.add(id)
    registry.sweepLiveness(0, Date.now() + 1)
    registry.sweepLiveness(0, Date.now() + 60_000)
    expect(registry.get(id)?.status).toBe('stopped')
    expect(registry.get(id)?.failure?.kind).toBe('harness_crashed')
    now += CUT_BACKOFF_MS[0]
    await registry.resumer.tick()
    await sleep(30)
    expect(continues(id)).toHaveLength(1)
  })

  it('R39-S3: a death in an open turn with a correction queued behind it: the host resumes the cut, then the correction goes once', async () => {
    const { id, emit } = await running()
    emit({ type: 'status', status: 'running' })
    registry.queueAdd(id, 'the correction')
    dead.add(id)
    registry.sweepLiveness(0, Date.now() + 1)
    registry.sweepLiveness(0, Date.now() + 60_000)
    expect(registry.get(id)?.status).toBe('stopped')
    now += CUT_BACKOFF_MS[0]
    await registry.resumer.tick()
    await sleep(30)
    const corrections = () => sends.filter((s) => s.id === id && s.text.includes('the correction'))
    expect([continues(id).length, corrections().length]).toEqual([1, 0])
    emits.get(id)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(corrections()).toHaveLength(1))
    await sleep(100)
    expect([continues(id).length, corrections().length]).toEqual([1, 1])
  })

  it('R39-S3: a usage limit that settles as error with a correction queued behind it: once room is back the host resumes, then the correction goes once', async () => {
    const { id, emit } = await running()
    emit({ type: 'status', status: 'running' })
    registry.queueAdd(id, 'the correction')
    emit(LIMIT)
    emit({ type: 'status', status: 'error' })
    await settle()
    room.own = true
    await registry.resumer.tick()
    await sleep(30)
    const corrections = () => sends.filter((s) => s.id === id && s.text.includes('the correction'))
    expect([continues(id).length, corrections().length]).toEqual([1, 0])
    emits.get(id)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(corrections()).toHaveLength(1))
    await sleep(100)
    expect([continues(id).length, corrections().length]).toEqual([1, 1])
  })

  it('R25-S2: a board order to a master whose dropped turn the host will retry is refused in words true for any recovery, and nothing waits', async () => {
    const him = { kind: 'key' as const, keyId: 'phone', owner: true }
    const { id, emit } = await running()
    emit({ type: 'status', status: 'running' })
    emit(CUT)
    emit({ type: 'status', status: 'idle' })
    await settle()
    expect(owed()).toEqual([id])
    expect(() => registry.queueAdd(id, 'Ask the master for a status.', { order: true, orderId: 'o-1', by: him })).toThrow('The master will try to resume on its own. Try again after it resumes.')
    expect(registry.queueList(id)).toEqual([])
  })

  it('R42-O1: a board order to a master whose limit stop the host owes is refused in words; nothing waits, the stop and its count stand; after the recovered turn the same press goes', async () => {
    const him = { kind: 'key' as const, keyId: 'phone', owner: true }
    const ORDER = "Ask the master for a status."
    const { id, emit } = await running()
    emit({ type: 'status', status: 'running' })
    emit(LIMIT)
    emit({ type: 'status', status: 'idle' })
    await settle()
    expect(() => registry.queueAdd(id, ORDER, { order: true, orderId: 'o-1', by: him })).toThrow('The master will try to resume on its own. Try again after it resumes.')
    expect([registry.queueList(id), owed(), registry.resumer.made(id), sends.filter((s) => s.id === id && s.text.includes(ORDER)).length]).toEqual([[], [id], 0, 0])
    room.own = true
    await registry.resumer.tick()
    await sleep(30)
    expect(continues(id)).toHaveLength(1)
    emits.get(id)!({ type: 'status', status: 'idle' })
    await sleep(100)
    registry.queueAdd(id, ORDER, { order: true, orderId: 'o-2', by: him })
    await vi.waitFor(() => expect(sends.filter((s) => s.id === id && s.text.includes(ORDER))).toHaveLength(1))
  })

  it('R41-S1: a usage limit that settles idle (Codex: the error, turn/completed, then Idle) with a correction queued: with no room nothing goes and the stop stays; with room, one resume, then the correction once', async () => {
    const { id, emit } = await running()
    emit({ type: 'status', status: 'running' })
    registry.queueAdd(id, 'the correction')
    emit(LIMIT)
    emit({ type: 'status', status: 'idle' })
    await settle()
    const corrections = () => sends.filter((s) => s.id === id && s.text.includes('the correction'))
    expect([corrections().length, continues(id).length, owed(), registry.resumer.made(id)]).toEqual([0, 0, [id], 0])
    room.own = true
    await registry.resumer.tick()
    await sleep(30)
    expect([continues(id).length, corrections().length]).toEqual([1, 0])
    emits.get(id)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(corrections()).toHaveLength(1))
    await sleep(100)
    expect([continues(id).length, corrections().length]).toEqual([1, 1])
  })

  it('a crash between the error and its settle: the row is settled at boot, and the host resumes it', async () => {
    const { id, emit } = await running()
    emit({ type: 'status', status: 'running' })
    emit(CUT)
    // The host goes down before the settle: the row still says running.
    await registry.close()
    db.close()
    open()
    expect(store.getSession(id)?.status).toBe('running')
    registry.resetStaleStatuses()
    expect(store.getSession(id)?.status).toBe('idle')
    registry.startLimitResumer(60_000)
    now += CUT_BACKOFF_MS[0]
    await registry.resumer.tick()
    await sleep(30)
    expect(continues(id)).toHaveLength(1)
  })
})

describe('the owed stamp moves both ways (R1-S10)', () => {
  it('a Fable stop with the resume switch off is owed once Opus 5.6 has room, and not once that room is gone', async () => {
    registry.setLimitSettings({ resume: false })
    // Held from going on by itself: the stamp alone is under test.
    const id = await stopped(FABLE, { model: 'claude-fable-5-1' }, 'idle')
    expect(registry.get(id)?.failure?.resume).toBeUndefined()
    registry.resumer.close()
    room.opus = true
    registry.restampLimits()
    expect(registry.get(id)?.failure?.resume).toMatchObject({ made: 0, state: 'owed' })
    room.opus = false
    registry.restampLimits()
    expect(registry.get(id)?.failure?.resume).toBeUndefined()
  })
})

describe('his Stop while the driver prepares a host send (R2-S1)', () => {
  afterEach(() => {
    preparing.gate = Promise.resolve()
  })

  it('a host resume: nothing reaches the harness, the failure still shows, and what is parked waits', async () => {
    const id = await stopped(CUT, {}, 'watching')
    registry.deliverAgentReport(id, { text: '<subagent-report>child done</subagent-report>', agentId: 'kid', title: 'Kid', status: 'idle' })
    await sleep(20)
    let ready: () => void = () => {}
    preparing.gate = new Promise((resolve) => (ready = resolve))
    now += CUT_BACKOFF_MS[0]
    const resumed = registry.resumer.tick()
    await sleep(30)
    await registry.interrupt(id)
    ready()
    await resumed
    await sleep(30)
    expect(continues(id)).toHaveLength(0)
    expect(registry.get(id)?.canContinue).toBe(true)
    expect(store.listParkedReports().find((r) => r.sessionId === id)?.reports).toHaveLength(1)
  })

  it('a report drain: nothing reaches the harness, and the reports go back on the parked list', async () => {
    registry.setLimitSettings({ resume: false })
    const id = await stopped(CUT, {}, 'watching')
    let ready: () => void = () => {}
    preparing.gate = new Promise((resolve) => (ready = resolve))
    const before = sends.length
    registry.deliverAgentReport(id, { text: '<subagent-report>child done</subagent-report>', agentId: 'kid', title: 'Kid', status: 'idle' })
    await sleep(20)
    await registry.interrupt(id)
    ready()
    await sleep(50)
    expect(sends.slice(before).filter((s) => s.id === id)).toHaveLength(0)
    expect(store.listParkedReports().find((r) => r.sessionId === id)?.reports).toHaveLength(1)
  })
})

describe('room is read again before delivery (R2-S3)', () => {
  afterEach(() => {
    boot.gate = Promise.resolve()
  })

  it('a limit resume whose account fills while the harness boots sends nothing, and waits', async () => {
    const id = await stopped(LIMIT)
    let open: () => void = () => {}
    boot.gate = new Promise((resolve) => (open = resolve))
    room.own = true
    const resumed = registry.resumer.tick()
    await sleep(30)
    room.own = false
    open()
    await resumed
    await sleep(30)
    expect(continues(id)).toHaveLength(0)
    expect(registry.resumesItself(id)).toBe(true)
  })

  it('a fallback whose Fable comes back while the Opus harness boots sends nothing on Opus, and the row stays on Fable', async () => {
    const id = await stopped(FABLE, { model: 'claude-fable-5-1' })
    let open: () => void = () => {}
    boot.gate = new Promise((resolve) => (open = resolve))
    room.opus = true
    const resumed = registry.resumer.tick()
    await sleep(30)
    expect(registry.get(id)?.model).toBe('claude-fable-5-1')
    room.own = true
    open()
    await resumed
    await sleep(50)
    expect(continues(id).filter((s) => s.text.includes('Opus'))).toHaveLength(0)
    expect(registry.get(id)?.model).toBe('claude-fable-5-1')
  })

  it('a cut turn goes on its clock whatever the usage says', async () => {
    const id = await stopped(CUT)
    now += CUT_BACKOFF_MS[0]
    await registry.resumer.tick()
    expect(continues(id)).toHaveLength(1)
  })
})

describe('his Stop is not taken for a death (R2-O3)', () => {
  it('Stop, then the harness dies before any status: no cut is written and nothing resumes it', async () => {
    const { id, emit } = await running()
    emit({ type: 'status', status: 'running' })
    await registry.interrupt(id)
    dead.add(id)
    registry.sweepLiveness(0, Date.now() + 1)
    registry.sweepLiveness(0, Date.now() + 60_000)
    expect(registry.get(id)?.failure?.kind).not.toBe('harness_crashed')
    expect(registry.resumer.rowOf(id)).toBeUndefined()
    now += CUT_BACKOFF_MS[2]
    await registry.resumer.tick()
    expect(continues(id)).toHaveLength(0)
  })
})

describe('a message the thread\'s fence refuses changes nothing (R2-S6)', () => {
  it('a refused provider change on a stopped fenced thread keeps its count and its stop', async () => {
    // A marked thread runs in its own worktree of its workspace's checkout (under HOME, here the test's folder).
    const repo = join(root, 'repo')
    mkdirSync(repo)
    const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { stdio: 'ignore' })
    git('init', '-q', '-b', 'master')
    git('commit', '-q', '--allow-empty', '-m', 'first')
    process.env.HOME = root
    const ws = await registry.createWorkspace(repo, 'repo')
    const session = await registry.create({ workspaceId: ws.id, provider: 'claude', model: 'claude-sonnet-5-5' }, { linkFrom: { host: 'env_box', workspaceId: 'job', by: 'thread' } })
    await registry.send(session.id, 'hello')
    emits.get(session.id)!({ type: 'status', status: 'idle' })
    await fail(session.id, LIMIT)
    for (let n = 0; n < RESUME_CAP; n++) registry.resumer.take(session.id)
    now += 1
    await expect(registry.send(session.id, 'go on', { by: { kind: 'owner' }, provider: 'cursor' })).rejects.toThrow('not offered in a job')
    expect(registry.resumer.made(session.id)).toBe(RESUME_CAP)
    expect(registry.resumer.rowOf(session.id)?.halted).toBeFalsy()
  })
})

describe('a try that failed keeps its own clock (R2-S8)', () => {
  afterEach(() => failSends.clear())

  it('a host that wakes two hours late, and a send the harness refuses: the next try still waits its full wait', async () => {
    const id = await stopped(CUT)
    failSends.add(id)
    now += 2 * 60 * 60_000
    await registry.resumer.tick()
    await sleep(30)
    expect(registry.resumer.made(id)).toBe(1)
    // A minute on: the second try's ten minutes run from the failed try, not from the stop two hours ago.
    now += 60_000
    await registry.resumer.tick()
    await sleep(30)
    expect(registry.resumer.made(id)).toBe(1)
    now += CUT_BACKOFF_MS[1]
    failSends.clear()
    await registry.resumer.tick()
    await sleep(30)
    expect(registry.resumer.made(id)).toBe(2)
    expect(continues(id)).toHaveLength(1)
  })

  it('the 24-hour limit still runs from the first stop', async () => {
    const id = await stopped(CUT)
    failSends.add(id)
    now += 23 * 60 * 60_000
    await registry.resumer.tick()
    await sleep(30)
    now += 2 * 60 * 60_000
    await registry.resumer.tick()
    await sleep(30)
    expect(notices(id).at(-1)).toBe(gaveUpWords('stale', 1))
  })
})

describe('the give-up at the failure itself reaches a far owner (R3-S7)', () => {
  it('a thread whose night is spent when it fails again is told to the listeners of an ended resume, watching too', async () => {
    const ended: string[] = []
    registry.onResumeEnded((id) => ended.push(id))
    const id = await stopped(CUT, {}, 'watching')
    for (let n = 0; n < RESUME_CAP; n++) registry.resumer.take(id)
    now += 1
    await fail(id, CUT, 'watching')
    await sleep(20)
    expect(registry.get(id)?.failure?.resume?.state).toBe('spent')
    expect(ended).toContain(id)
  })
})

describe('the give-up says what happened (R3-S8)', () => {
  afterEach(() => failSends.clear())

  it('a night spent on sends the harness refused never says it resumed', async () => {
    const id = await stopped(CUT)
    failSends.add(id)
    for (const wait of [CUT_BACKOFF_MS[0], CUT_BACKOFF_MS[1], CUT_BACKOFF_MS[2]]) {
      now += wait + 1
      await registry.resumer.tick()
      await sleep(30)
    }
    now += CUT_BACKOFF_MS[2] + 1
    await registry.resumer.tick()
    await sleep(30)
    expect(registry.get(id)?.failure?.resume).toMatchObject({ made: RESUME_CAP, state: 'spent', why: 'cap', sent: 0 })
    expect(notices(id).at(-1)).toBe('Tried 3 times in 12 hours, and none went in; waiting for you')
  })
})
