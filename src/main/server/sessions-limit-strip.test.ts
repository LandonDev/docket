import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '@shared/events'
import { limitLinesOf, RESUMED_ON_OPUS_WORDS } from '@shared/limitStrip'
import { openDb, Store } from './db'
import { LIMIT_CONTINUE_DELAY_MS, SessionRegistry, type AccountRouter } from './sessions'

/** One controlled driver, as sessions-limit-resume.test.ts has it: every start hands back its emit, every send is recorded. */
const emits = new Map<string, (event: AgentEvent) => void>()
const sends: { id: string; text: string }[] = []
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: { session: { id: string; model: string | null }; emit: (event: AgentEvent) => void }) => {
        if (boot.failIds.has(ctx.session.id) && ctx.session.model === boot.fails) throw new Error('harness did not start')
        await boot.gate
        if (boot.fails === ctx.session.model) throw new Error('harness did not start')
        emits.set(ctx.session.id, ctx.emit)
        return {
          send: async (text: string) => {
            sends.push({ id: ctx.session.id, text })
          },
          interrupt: () => {},
          compact: async () => {
            await boot.compacting
          },
          dispose: async () => {
            await boot.down
          }
        }
      }
    }
  }
}))

/** A harness boot waits on `gate`, and fails for the model `fails` names; a harness going down waits on `down`. */
const boot: { gate: Promise<void>; down: Promise<void>; compacting: Promise<void>; fails: string | null; failIds: Set<string> } = {
  gate: Promise.resolve(),
  down: Promise.resolve(),
  compacting: Promise.resolve(),
  fails: null,
  failIds: new Set()
}
/** Hold a gate until the answer is called. */
const held = (which: 'gate' | 'down' | 'compacting'): (() => void) => {
  let open = (): void => {}
  boot[which] = new Promise<void>((resolve) => (open = resolve))
  return open
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const settle = () => sleep(LIMIT_CONTINUE_DELAY_MS + 200)

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
/** The fake gateway's picture: which accounts have room for which model, and when the host last read the usage. */
let room: { own: boolean; elsewhere: boolean; opus: boolean }
let read: number | null
/** Whether the picture names a reset while the model is out. */
let timed: boolean
let now: number

function gateway(): AccountRouter {
  return {
    routeFor: (meta, pin) => ({ route: { account: pin?.name ?? meta.account ?? 'a@x.com', pin: pin !== null }, current: meta.account ?? pin?.name ?? 'a@x.com' }),
    failover: async () => null,
    hasRoom: (_provider, model) => (model === 'claude-opus-5-5' ? room.opus : room.own),
    roomElsewhere: (_provider, model) => (model === 'claude-opus-5-5' ? room.opus : room.elsewhere),
    capLiftsAt: () => null,
    opensAt: () => (room.own || room.elsewhere || !timed ? null : now + 3_600_000),
    opensRead: () => (room.own || room.elsewhere || !timed ? null : { at: now + 3_600_000, asOf: read })
  }
}

beforeEach(async () => {
  emits.clear()
  sends.length = 0
  room = { own: false, elsewhere: false, opus: false }
  boot.gate = Promise.resolve()
  boot.down = Promise.resolve()
  boot.compacting = Promise.resolve()
  boot.fails = null
  boot.failIds = new Set()
  timed = true
  now = Date.now()
  read = now - 60_000
  root = await mkdtemp(join(tmpdir(), 'tc-limit-strip-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  registry.limitClock = () => now
  registry.limits = gateway()
  // The host resumes nothing by itself here: every stop waits for his press.
  registry.setLimitSettings({ resume: false, fableFallback: false })
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const LIMIT: AgentEvent = { type: 'error', message: "You've hit your limit", limit: { window: '5h' } }
const FABLE: AgentEvent = { type: 'error', message: "You've reached your Fable limit", limit: { window: { model: 'Fable' } } }
const CUT: AgentEvent = { type: 'error', message: 'API Error: Connection error. fetch failed' }

/** A thread whose turn ends on `error`, settled. */
async function stopped(error: AgentEvent, params: Partial<Parameters<SessionRegistry['create']>[0]> = {}): Promise<string> {
  const session = await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', ...params })
  await registry.send(session.id, 'hello')
  const emit = emits.get(session.id)!
  emit({ type: 'status', status: 'idle' })
  emit({ type: 'status', status: 'running' })
  emit(error)
  emit({ type: 'status', status: 'idle' })
  await settle()
  return session.id
}

const continues = (id?: string) => sends.filter((s) => s.text.includes('<continue-run>') && (!id || s.id === id))
const notices = (id: string) => store.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'notice' && r.event.kind === 'limit' ? [r.event.message] : []))
const lines = () => limitLinesOf(registry.list(), () => '3:10 PM', now)
const UNTIL = 'until\u00a03:10 PM'
/** The stops the host still holds as its own to resume: a row he took over stays on file, marked his. */
const hosts = () => registry.resumer.list().filter((r) => !r.halted).map((r) => r.sessionId)

/** A subagent of `parent` whose turn ends on `error`. */
async function child(parent: string, error: AgentEvent): Promise<string> {
  return stopped(error, { parentId: parent })
}

describe('what the limits strip reads of a stop', () => {
  it('the stop says whether the model has room, how old the reset read is, and whether Opus 5.5 would go on', async () => {
    room.opus = true
    const fable = await stopped(FABLE, { model: 'claude-fable-5-2' })
    const sonnet = await stopped(LIMIT)
    expect(registry.get(fable)?.failure?.limit).toEqual({ window: { model: 'Fable' }, resetsAt: now + 3_600_000, asOf: read, room: false, fallback: true })
    // Opus is no fallback for a thread that is not on Fable.
    expect(registry.get(sonnet)?.failure?.limit).toEqual({ window: '5h', resetsAt: now + 3_600_000, asOf: read, room: false })
    expect(lines().map((l) => [l.title, l.detail, l.presses])).toEqual([
      [`5-hour usage is out ${UNTIL}`, '1 thread stopped', { resume: [], fallback: [] }],
      [`Fable is out ${UNTIL}`, '1 thread stopped', { resume: [], fallback: [fable] }]
    ])
  })

  it('room that comes back by the clock reaches the stop with no accounts push, and the last known time stays', async () => {
    const id = await stopped(LIMIT)
    const pushed: string[] = []
    registry.onMeta((meta, producer) => pushed.push(`${meta.id}:${producer}`))
    // Nothing moved: no push.
    registry.restampLimits()
    expect(pushed).toEqual([])
    room.own = true
    registry.restampLimits()
    expect(pushed).toEqual([`${id}:accounts`])
    expect(registry.get(id)?.failure?.limit).toEqual({ window: '5h', resetsAt: now + 3_600_000, asOf: read, room: true })
    expect(lines()[0]).toMatchObject({ title: '5-hour usage is back', presses: { resume: [id], fallback: [] } })
  })

  it('keeps no time once the model is still out and the picture names none', async () => {
    const id = await stopped(LIMIT)
    expect(registry.get(id)?.failure?.limit?.resetsAt).toBe(now + 3_600_000)
    timed = false
    registry.restampLimits()
    expect(registry.get(id)?.failure?.limit).toEqual({ window: '5h', resetsAt: null, asOf: null, room: false })
    expect(lines()[0].title).toBe('5-hour usage is out')
  })

  it('a newer read of the same reset moves the stamp, so the strip stops saying "about"', async () => {
    read = now - 3 * 3_600_000
    const id = await stopped(LIMIT)
    expect(lines()[0].title).toBe('5-hour usage is out until\u00a0about\u00a03:10 PM')
    read = now
    registry.restampLimits()
    expect(registry.get(id)?.failure?.limit?.asOf).toBe(now)
    expect(lines()[0].title).toBe(`5-hour usage is out ${UNTIL}`)
  })

  it('a host with no dated read says so, and the strip says "about"', async () => {
    registry.limits = { ...gateway(), opensRead: undefined }
    const id = await stopped(LIMIT)
    expect(registry.get(id)?.failure?.limit).toMatchObject({ resetsAt: now + 3_600_000, asOf: null })
    expect(lines()[0].about).toBe(true)
  })
})

describe('Resume all', () => {
  it('continues the given threads stopped on a limit, and no other', async () => {
    const a = await stopped(LIMIT)
    const b = await stopped(LIMIT)
    const left = await stopped(LIMIT)
    room.own = true
    const result = await registry.batch('continueLimit', [a, b])
    expect(result).toEqual({ attempted: [a, b], succeeded: [a, b], failed: [] })
    expect(continues(a)).toHaveLength(1)
    expect(continues(b)).toHaveLength(1)
    expect(continues(left)).toHaveLength(0)
    expect(registry.get(a)?.canContinue).toBe(false)
    // The stops are his now: the host resumes neither, and the strip lets go of them.
    expect(hosts()).toEqual([left])
    expect(lines()[0].ids).toEqual([left])
  })

  it('answers each thread given, not its root: two stopped subagents of one thread are two', async () => {
    const parent = await stopped(CUT)
    const kid1 = await child(parent, LIMIT)
    const kid2 = await child(parent, LIMIT)
    room.own = true
    const result = await registry.batch('continueLimit', [kid1, kid2])
    expect(result).toEqual({ attempted: [kid1, kid2], succeeded: [kid1, kid2], failed: [] })
    expect(continues(kid1)).toHaveLength(1)
    expect(continues(kid2)).toHaveLength(1)
    // The parent was not asked for, and its own failure is no limit: it is left as it is.
    expect(continues(parent)).toHaveLength(0)
    expect(registry.get(parent)?.canContinue).toBe(true)
  })

  it('leaves a thread that is not stopped on a limit as it is, and says so', async () => {
    const cut = await stopped(CUT)
    const result = await registry.batch('continueLimit', [cut])
    expect(result.failed).toEqual([{ sessionId: cut, error: 'not stopped on a usage limit' }])
    expect(continues(cut)).toHaveLength(0)
    expect(registry.get(cut)?.canContinue).toBe(true)
  })

  it('takes a thread only while the host can vouch for room: where it cannot say, a stale press nudges nothing', async () => {
    const id = await stopped(LIMIT)
    registry.limits = { ...gateway(), hasRoom: () => false, roomElsewhere: () => null }
    const result = await registry.batch('continueLimit', [id])
    expect(result.failed).toEqual([{ sessionId: id, error: 'its model has no room yet' }])
    expect(continues(id)).toHaveLength(0)
  })

  it('judges room again on the host: a press from a stale strip nudges no thread whose model is still out', async () => {
    const id = await stopped(LIMIT)
    const result = await registry.batch('continueLimit', [id])
    expect(result).toEqual({ attempted: [id], succeeded: [], failed: [{ sessionId: id, error: 'its model has no room yet' }] })
    expect(continues(id)).toHaveLength(0)
    // Refused, so nothing of the stop changed: the host still watches it.
    expect(hosts()).toEqual([id])
  })

  it('two presses at once nudge a thread once', async () => {
    const id = await stopped(LIMIT)
    room.own = true
    let open = (): void => {}
    boot.gate = new Promise<void>((resolve) => (open = resolve))
    const first = registry.batch('continueLimit', [id])
    await sleep(20)
    const second = await registry.batch('continueLimit', [id])
    expect(second.failed).toEqual([{ sessionId: id, error: 'already resuming' }])
    open()
    expect((await first).succeeded).toEqual([id])
    expect(continues(id)).toHaveLength(1)
  })

  it('his press is a Continue: with the host resuming by itself, no host resume follows it', async () => {
    registry.setLimitSettings({ resume: true })
    const id = await stopped(LIMIT)
    expect(registry.get(id)?.failure?.resume).toMatchObject({ made: 0, state: 'owed' })
    room.own = true
    await registry.batch('continueLimit', [id])
    await registry.resumer.tick()
    await sleep(50)
    expect(continues(id)).toHaveLength(1)
    expect(notices(id)).toEqual([])
  })

  it('takes only the threads he picked off the host\'s books: a subagent he did not pick keeps its resume', async () => {
    registry.setLimitSettings({ resume: true })
    const parent = await stopped(LIMIT)
    const kid = await child(parent, LIMIT)
    expect(hosts().sort()).toEqual([parent, kid].sort())
    room.own = true
    // Only the parent has room on the strip he pressed; the host is told of the parent alone.
    const result = await registry.batch('continueLimit', [parent])
    expect(result.succeeded).toEqual([parent])
    expect(hosts()).toEqual([kid])
    expect(registry.get(kid)?.failure?.resume).toMatchObject({ made: 0, state: 'owed' })
  })
})

describe('Resume as Opus', () => {
  it('moves the Fable threads to Opus 5.5 and continues them, with a row that says so', async () => {
    room.opus = true
    const fable = await stopped(FABLE, { model: 'claude-fable-5-2', reasoning: 'high', context1m: true })
    const result = await registry.batch('continueAsFallback', [fable])
    expect(result.succeeded).toEqual([fable])
    expect(registry.get(fable)).toMatchObject({ model: 'claude-opus-5-5', reasoning: 'high', context1m: true, canContinue: false })
    expect(notices(fable)).toEqual([RESUMED_ON_OPUS_WORDS])
    expect(continues(fable)).toHaveLength(1)
    expect(continues(fable)[0].text).toContain('the app moved this thread to Opus 5.5')
  })

  it('never moves a thread that is not on Fable', async () => {
    room.opus = true
    const sonnet = await stopped(LIMIT)
    const result = await registry.batch('continueAsFallback', [sonnet])
    expect(result.failed).toEqual([{ sessionId: sonnet, error: 'not a Fable thread' }])
    expect(registry.get(sonnet)?.model).toBe('claude-sonnet-5-5')
    expect(continues(sonnet)).toHaveLength(0)
  })

  it('judges Opus again on the host: with no room there now the thread stays on Fable', async () => {
    const fable = await stopped(FABLE, { model: 'claude-fable-5-2' })
    const result = await registry.batch('continueAsFallback', [fable])
    expect(result.failed).toEqual([{ sessionId: fable, error: 'Opus 5.5 has no room now' }])
    expect(registry.get(fable)?.model).toBe('claude-fable-5-2')
    expect(notices(fable)).toEqual([])
    expect(continues(fable)).toHaveLength(0)
  })

  it('refuses a stale press once Fable has room again: the thread is never moved for nothing', async () => {
    room.opus = true
    const fable = await stopped(FABLE, { model: 'claude-fable-5-2' })
    room.own = true
    const result = await registry.batch('continueAsFallback', [fable])
    expect(result.failed).toEqual([{ sessionId: fable, error: 'Fable has room again' }])
    expect(registry.get(fable)?.model).toBe('claude-fable-5-2')
    expect(continues(fable)).toHaveLength(0)
  })

  it('a failed press changes nothing: the Opus harness does not start, the thread is back on Fable and no row says Resumed', async () => {
    room.opus = true
    const fable = await stopped(FABLE, { model: 'claude-fable-5-2' })
    boot.fails = 'claude-opus-5-5'
    const result = await registry.batch('continueAsFallback', [fable])
    expect(result).toEqual({ attempted: [fable], succeeded: [], failed: [{ sessionId: fable, error: 'harness did not start' }] })
    expect(continues(fable)).toHaveLength(0)
    expect(registry.get(fable)).toMatchObject({ model: 'claude-fable-5-2', canContinue: true })
    expect(notices(fable)).toEqual([])
    // The failed boot wrote nothing to the row: the thread shows the limit it is stopped on, and the strip keeps it.
    expect(registry.get(fable)?.failure).toMatchObject({ kind: 'rate_limited', limit: { window: { model: 'Fable' }, room: false, fallback: true } })
    expect(lines()[0]).toMatchObject({ ids: [fable], presses: { resume: [], fallback: [fable] } })
  })

  it('a restart while the Opus harness boots, before the nudge is accepted: the host comes back with the thread on Fable and its stop (R7-S2)', async () => {
    room.opus = true
    const fable = await stopped(FABLE, { model: 'claude-fable-5-2' })
    // The Opus harness boots and the host goes down while it does: no nudge went.
    const open = held('gate')
    const press = registry.batch('continueAsFallback', [fable])
    // The Opus harness boots for the nudge alone: the row says the model it had until the nudge is in.
    await sleep(30)
    expect(registry.get(fable)?.model).toBe('claude-fable-5-2')
    expect(continues(fable)).toHaveLength(0)
    // The same database, opened by the host that comes back.
    const db2 = openDb(join(root, 'test.db'))
    const store2 = new Store(db2)
    const back = new SessionRegistry(store2)
    back.limitClock = () => now
    back.limits = gateway()
    back.setLimitSettings({ resume: false, fableFallback: false })
    back.startLimitResumer(60_000)
    try {
      await vi.waitFor(() => expect(back.get(fable)?.model).toBe('claude-fable-5-2'))
      expect(back.get(fable)?.failure).toMatchObject({ kind: 'rate_limited', limit: { window: { model: 'Fable' } } })
      expect(continues(fable)).toHaveLength(0)
    } finally {
      await back.close()
      db2.close()
      open()
      await press.catch(() => {})
    }
  })

  it('a restart while a second thread boots, after the first one\'s boot failed: the host comes back with both on Fable and the first\'s Fable stop, his (R8-S3)', async () => {
    room.opus = true
    const parent = await stopped(FABLE, { model: 'claude-fable-5-2' })
    const kid = await stopped(FABLE, { model: 'claude-fable-5-2', parentId: parent })
    // The first thread the press boots (the subagent) fails to start on Opus, quietly; the second's boot hangs.
    boot.fails = 'claude-opus-5-5'
    boot.failIds = new Set([kid])
    const open = held('gate')
    const press = registry.batch('continueAsFallback', [parent, kid])
    await sleep(100)
    expect([registry.get(parent)?.model, registry.get(kid)?.failure?.kind]).toEqual(['claude-fable-5-2', 'rate_limited'])
    // The host goes down here; the same database is opened by the host that comes back.
    const db2 = openDb(join(root, 'test.db'))
    const store2 = new Store(db2)
    const back = new SessionRegistry(store2)
    back.limitClock = () => now
    back.limits = gateway()
    back.setLimitSettings({ resume: false, fableFallback: false })
    back.startLimitResumer(60_000)
    try {
      await vi.waitFor(() => expect([back.get(parent)?.model, back.get(kid)?.model]).toEqual(['claude-fable-5-2', 'claude-fable-5-2']))
      expect(back.get(parent)?.failure).toMatchObject({ kind: 'rate_limited', limit: { window: { model: 'Fable' } } })
      expect(back.get(kid)?.failure).toMatchObject({ kind: 'rate_limited', limit: { window: { model: 'Fable' } } })
      // The stop the press took is his: the host resumes it no more.
      expect(back.resumer.list().find((r) => r.sessionId === kid)?.halted).toBe(true)
      expect(continues()).toHaveLength(0)
    } finally {
      await back.close()
      db2.close()
      open()
      await press.catch(() => {})
    }
  })

  /** The host that comes back: the same database, its resumer started. */
  function comeBack(): { back: SessionRegistry; store2: Store; done: () => Promise<void> } {
    const db2 = openDb(join(root, 'test.db'))
    const store2 = new Store(db2)
    const back = new SessionRegistry(store2)
    back.limitClock = () => now
    back.limits = gateway()
    back.setLimitSettings({ resume: false, fableFallback: false })
    back.startLimitResumer(60_000)
    return { back, store2, done: async () => (await back.close(), db2.close()) }
  }

  it('a clean shutdown while a second thread boots, after the first one\'s boot failed: the host that comes back has the first\'s Fable stop, his (R9-S3)', async () => {
    room.opus = true
    const parent = await stopped(FABLE, { model: 'claude-fable-5-2' })
    const kid = await stopped(FABLE, { model: 'claude-fable-5-2', parentId: parent })
    boot.fails = 'claude-opus-5-5'
    boot.failIds = new Set([kid])
    const open = held('gate')
    const press = registry.batch('continueAsFallback', [parent, kid])
    await sleep(100)
    // The host shuts down cleanly; the second boot returns while the database is still open, and the press winds down.
    const closing = registry.close()
    open()
    await press.catch(() => {})
    await closing
    const { back, done } = comeBack()
    try {
      await vi.waitFor(() => expect([back.get(parent)?.model, back.get(kid)?.model]).toEqual(['claude-fable-5-2', 'claude-fable-5-2']))
      expect(back.get(kid)?.failure).toMatchObject({ kind: 'rate_limited', limit: { window: { model: 'Fable' } } })
      expect(back.resumer.list().find((r) => r.sessionId === kid)?.halted).toBe(true)
      expect(continues()).toHaveLength(0)
    } finally {
      await done()
    }
  })

  it('judges Fable again before the switch: room that comes back while the old harness goes down moves nothing', async () => {
    room.opus = true
    const fable = await stopped(FABLE, { model: 'claude-fable-5-2' })
    // The harness is up from the stopped turn: the move must take it down first, and Fable gets room meanwhile.
    const press = registry.batch('continueAsFallback', [fable])
    room.own = true
    const result = await press
    expect(result.succeeded).toEqual([])
    expect(continues(fable)).toHaveLength(0)
    expect(registry.get(fable)?.model).toBe('claude-fable-5-2')
    expect(notices(fable)).toEqual([])
  })

  it('an archive racing the press never leaves a thread answered as resumed, or moved to Opus, without a nudge', async () => {
    room.opus = true
    const fable = await stopped(FABLE, { model: 'claude-fable-5-2' })
    const press = registry.batch('continueAsFallback', [fable])
    const archive = registry.setArchived(fable, true)
    const [result] = await Promise.all([press, archive])
    // Whichever won: a thread is answered as resumed, and its row written, only when the nudge went out.
    const went = continues(fable).length === 1
    expect(result.succeeded).toEqual(went ? [fable] : [])
    expect(notices(fable)).toEqual(went ? [RESUMED_ON_OPUS_WORDS] : [])
    if (!went) expect(store.getSession(fable)?.model).toBe('claude-fable-5-2')
  })
})

describe('a press beside the other ways to continue', () => {
  it('judges room again right before the nudge: room lost while the harness boots sends nothing', async () => {
    const id = await stopped(LIMIT)
    room.own = true
    let open = (): void => {}
    boot.gate = new Promise<void>((resolve) => (open = resolve))
    const press = registry.batch('continueLimit', [id])
    await sleep(20)
    room.own = false
    open()
    const result = await press
    expect(result.succeeded).toEqual([])
    expect(result.failed).toEqual([{ sessionId: id, error: 'the thread moved on before it could resume' }])
    expect(continues(id)).toHaveLength(0)
    expect(registry.get(id)?.canContinue).toBe(true)
  })

  it('a press and an ordinary Continue at once nudge the thread once', async () => {
    const id = await stopped(LIMIT)
    room.own = true
    let open = (): void => {}
    boot.gate = new Promise<void>((resolve) => (open = resolve))
    const press = registry.batch('continueLimit', [id])
    await sleep(20)
    const button = registry.continueRun(id)
    await sleep(20)
    open()
    await Promise.all([press, button])
    expect(continues(id)).toHaveLength(1)
    // And the other order: the Continue button first, the press while it boots.
    const other = await stopped(LIMIT)
    boot.gate = new Promise<void>((resolve) => (open = resolve))
    const first = registry.continueRun(other)
    await sleep(20)
    const second = await registry.batch('continueLimit', [other])
    expect(second.failed).toEqual([{ sessionId: other, error: 'already resuming' }])
    open()
    await first
    expect(continues(other)).toHaveLength(1)
  })
})

describe('the stamp a press reads', () => {
  it('drops a stale "owed" once the host no longer owes the resume, so the strip offers its press', async () => {
    // Resume by itself is off; the fallback switch is on, so a Fable stop is owed a move to Opus while Opus has room.
    registry.setLimitSettings({ resume: false, fableFallback: true })
    room.opus = true
    const session = await registry.create({ cwd: root, provider: 'claude', model: 'claude-fable-5-2' })
    await registry.send(session.id, 'hello')
    const emit = emits.get(session.id)!
    emit({ type: 'status', status: 'idle' })
    emit({ type: 'status', status: 'running' })
    emit(FABLE)
    expect(registry.get(session.id)?.failure?.resume).toMatchObject({ made: 0, state: 'owed' })
    // Opus fills up before the host gets to it: the move it owed is off, and nothing else is owed with the switch off.
    room.opus = false
    emit({ type: 'status', status: 'idle' })
    await settle()
    expect(continues(session.id)).toHaveLength(0)
    expect(registry.resumesItself(session.id)).toBe(false)
    registry.restampLimits()
    expect(registry.get(session.id)?.failure?.resume).toBeUndefined()
    // Fable comes back: the block says "stopped", not "resuming", and Resume is offered.
    room.own = true
    registry.restampLimits()
    expect(lines()[0]).toMatchObject({ title: 'Fable is back', detail: '1 thread stopped', presses: { resume: [session.id], fallback: [] } })
  })
})

describe('his Stop and Pause against a press', () => {
  for (const [word, halt] of [
    ['Stop', (id: string) => registry.interrupt(id)],
    ['Pause', (id: string) => registry.pauseRun(id)]
  ] as const) {
    it(`${word} while the old harness goes down ends Resume as Opus: nothing is moved and nothing is sent`, async () => {
      room.opus = true
      const fable = await stopped(FABLE, { model: 'claude-fable-5-2' })
      const open = held('down')
      const press = registry.batch('continueAsFallback', [fable])
      await sleep(20)
      const halted = halt(fable)
      await sleep(20)
      open()
      const [result] = await Promise.all([press, halted])
      expect(result.succeeded).toEqual([])
      expect(continues(fable)).toHaveLength(0)
      expect(store.getSession(fable)?.model).toBe('claude-fable-5-2')
      expect(notices(fable)).toEqual([])
    })

    it(`${word} while the harness boots ends Resume all: nothing is sent`, async () => {
      const id = await stopped(LIMIT)
      room.own = true
      const open = held('gate')
      const press = registry.batch('continueLimit', [id])
      await sleep(20)
      const halted = halt(id)
      await sleep(20)
      open()
      const [result] = await Promise.all([press, halted])
      expect(result.succeeded).toEqual([])
      expect(continues(id)).toHaveLength(0)
    })
  }

  it('his new message while the press boots ends the press: only his message reaches the harness (R9-S1)', async () => {
    const id = await stopped(LIMIT)
    room.own = true
    const before = sends.filter((s) => s.id === id).length
    const open = held('gate')
    const press = registry.batch('continueLimit', [id])
    await sleep(20)
    const mine = registry.send(id, 'a new instruction', { by: { kind: 'owner' } })
    await sleep(20)
    open()
    const [result] = await Promise.all([press, mine])
    await sleep(50)
    expect(result.succeeded).toEqual([])
    expect(continues(id)).toHaveLength(0)
    expect(sends.filter((s) => s.id === id).slice(before).map((s) => s.text)).toEqual([expect.stringContaining('a new instruction')])
  })

  it('his new message while Resume as Opus boots ends the press, and the press puts back neither model nor stop over his turn (R9-S1)', async () => {
    room.opus = true
    const id = await stopped(FABLE, { model: 'claude-fable-5-2' })
    const open = held('gate')
    const press = registry.batch('continueAsFallback', [id])
    // The Opus harness boots for the nudge alone: the row says the model it had until the nudge is in.
    await sleep(30)
    expect(registry.get(id)?.model).toBe('claude-fable-5-2')
    const mine = registry.send(id, 'a new instruction', { by: { kind: 'owner' } })
    await sleep(20)
    open()
    const [result] = await Promise.all([press, mine])
    await sleep(50)
    expect(result.succeeded).toEqual([])
    expect(continues(id)).toHaveLength(0)
    expect(sends.filter((s) => s.id === id).at(-1)?.text).toContain('a new instruction')
    // His turn took the boot's model, Opus, and ends: the old press changes nothing over it.
    emits.get(id)!({ type: 'status', status: 'idle' })
    await sleep(50)
    expect(registry.get(id)?.model).toBe('claude-opus-5-5')
    expect(registry.get(id)?.failure?.kind).not.toBe('rate_limited')
  })

  it('his message to the parent while a child\'s Resume as Opus boots leaves the child as it was when the press stands down: Fable with its stop (R10-O1)', async () => {
    room.opus = true
    const parent = await stopped(LIMIT)
    const kid = await stopped(FABLE, { model: 'claude-fable-5-2', parentId: parent })
    const open = held('gate')
    const press = registry.batch('continueAsFallback', [kid])
    // The Opus harness boots for the nudge alone: the row says the model it had until the nudge is in.
    await sleep(30)
    expect(registry.get(kid)?.model).toBe('claude-fable-5-2')
    // A second on, he writes to the parent; then Fable gets room back before the child's Opus harness is up, and the
    // press stands down.
    now += 1_000
    const mine = registry.send(parent, 'a word to the parent', { by: { kind: 'owner' } })
    await sleep(20)
    room.own = true
    open()
    const [result] = await Promise.all([press, mine])
    await sleep(50)
    expect(result.succeeded).toEqual([])
    expect(continues(kid)).toHaveLength(0)
    expect(registry.get(kid)?.model).toBe('claude-fable-5-2')
    expect(registry.get(kid)?.failure).toMatchObject({ kind: 'rate_limited', limit: { window: { model: 'Fable' } } })
  })

  it('a Stop in the very tick after the press still ends it: the press is judged by what he had said when it arrived', async () => {
    const id = await stopped(LIMIT)
    room.own = true
    const press = registry.batch('continueLimit', [id])
    const stop = registry.interrupt(id)
    const [result] = await Promise.all([press, stop])
    expect(result.succeeded).toEqual([])
    expect(result.failed).toHaveLength(1)
    expect(continues(id)).toHaveLength(0)
  })

  it('a Continue of a whole tree is ended for a thread he stops while an earlier one of the tree boots', async () => {
    const parent = await stopped(LIMIT)
    const kid = await child(parent, LIMIT)
    room.own = true
    const open = held('gate')
    // The child goes first and is booting; the parent's turn has not come.
    const button = registry.continueRun(parent)
    await sleep(20)
    const stop = registry.interrupt(parent)
    await sleep(20)
    open()
    await Promise.all([button.catch(() => []), stop])
    expect(continues(kid)).toHaveLength(1)
    expect(continues(parent)).toHaveLength(0)
  })

  it('leaves a model he chose himself during the press: a cancelled move rolls back nothing it did not make', async () => {
    room.opus = true
    const fable = await stopped(FABLE, { model: 'claude-fable-5-2' })
    const open = held('down')
    const press = registry.batch('continueAsFallback', [fable])
    await sleep(20)
    const chosen = registry.tune(fable, { model: 'claude-opus-5-5' })
    await sleep(20)
    open()
    const [result] = await Promise.all([press, chosen])
    expect(result.succeeded).toEqual([])
    expect(continues(fable)).toHaveLength(0)
    expect(store.getSession(fable)?.model).toBe('claude-opus-5-5')
    expect(notices(fable)).toEqual([])
  })

  it('Compact and retry sends nothing once he stops the thread while it compacts', async () => {
    const id = await stopped(LIMIT)
    const open = held('compacting')
    const retry = registry.continueRun(id, undefined, undefined, { compactFirst: true })
    await sleep(40)
    const stop = registry.interrupt(id)
    await sleep(20)
    open()
    await Promise.all([retry.catch(() => []), stop])
    expect(continues(id)).toHaveLength(0)
  })

  it('the undoing of a move leaves a model he picked while the Opus harness went down', async () => {
    room.opus = true
    const fable = await stopped(FABLE, { model: 'claude-fable-5-2' })
    const booted = held('gate')
    const press = registry.batch('continueAsFallback', [fable])
    await sleep(20)
    // Opus fills up while its harness boots: no nudge will go, and the move is to be undone.
    room.opus = false
    const down = held('down')
    booted()
    await sleep(40)
    // The undoing waits on the Opus harness going down; he picks Sonnet meanwhile.
    const picked = registry.tune(fable, { model: 'claude-sonnet-5-5' })
    await sleep(20)
    down()
    const [result] = await Promise.all([press, picked])
    expect(result.succeeded).toEqual([])
    expect(continues(fable)).toHaveLength(0)
    expect(store.getSession(fable)?.model).toBe('claude-sonnet-5-5')
  })

  it('a Continue that waits behind the press sends nothing once he has stopped the thread', async () => {
    room.opus = true
    const fable = await stopped(FABLE, { model: 'claude-fable-5-2' })
    const open = held('down')
    const press = registry.batch('continueAsFallback', [fable])
    await sleep(20)
    const button = registry.continueRun(fable)
    await sleep(20)
    const stop = registry.interrupt(fable)
    await sleep(20)
    open()
    await Promise.all([press, button.catch(() => []), stop])
    expect(continues(fable)).toHaveLength(0)
  })

  it('the host never resumes a thread behind a press that failed: the stop it files again is his', async () => {
    registry.setLimitSettings({ resume: true })
    room.opus = true
    const fable = await stopped(FABLE, { model: 'claude-fable-5-2' })
    expect(hosts()).toEqual([fable])
    boot.fails = 'claude-opus-5-5'
    const open = held('gate')
    const press = registry.batch('continueAsFallback', [fable])
    await sleep(20)
    const stop = registry.interrupt(fable)
    await sleep(20)
    open()
    const [result] = await Promise.all([press, stop])
    expect(result.succeeded).toEqual([])
    expect(store.getSession(fable)?.model).toBe('claude-fable-5-2')
    // Fable comes back and Opus boots again: the host looks, and leaves the thread he stopped alone.
    boot.fails = null
    room.own = true
    registry.refreshAccounts({ claude: new Set(['a@x.com']) })
    await registry.resumer.tick()
    await sleep(300)
    expect(continues(fable)).toHaveLength(0)
    expect(hosts()).toEqual([])
    expect(registry.resumesItself(fable)).toBe(false)
  })

  it('a model changed from elsewhere while the harness goes down ends Resume all: the press judged another thread', async () => {
    const id = await stopped(LIMIT)
    room.own = true
    const open = held('down')
    const press = registry.batch('continueLimit', [id])
    await sleep(20)
    // Opus has no room here; the press had judged Sonnet.
    const tuned = registry.tune(id, { model: 'claude-opus-5-5' })
    await sleep(20)
    open()
    const [result] = await Promise.all([press, tuned])
    expect(result.succeeded).toEqual([])
    expect(continues(id)).toHaveLength(0)
  })
})
