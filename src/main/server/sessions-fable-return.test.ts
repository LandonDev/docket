import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '@shared/events'
import { RESUME_BACKOFF_MS, resumedWords } from '@shared/limitResume'
import { RESUMED_ON_OPUS_WORDS } from '@shared/limitStrip'
import { STAYS_ON_OPUS_WORDS } from '@shared/fableReturn'
import { openDb, Store } from './db'
import { FABLE_FALLS_SEEDED, seedFableFalls } from './fableReturn'
import { LIMIT_CONTINUE_DELAY_MS, SessionRegistry, type AccountRouter } from './sessions'

/** Back to Fable (shared/fableReturn.ts): a thread the fallback moved to Opus 5.5 goes back at its next turn start once
 *  Fable has room, once per reset; never one he moved, never one started on Opus, never inside a turn. */
const emits = new Map<string, (event: AgentEvent) => void>()
const sends: { id: string; text: string }[] = []
const spawned: { id: string; model: string | null; reasoning: unknown; context1m: unknown }[] = []
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: { session: { id: string; model: string | null; reasoning?: unknown; context1m?: unknown }; emit: (event: AgentEvent) => void }) => {
        emits.set(ctx.session.id, ctx.emit)
        spawned.push({ id: ctx.session.id, model: ctx.session.model, reasoning: ctx.session.reasoning, context1m: ctx.session.context1m })
        return {
          send: async (text: string, _attachments?: unknown, opts?: { still?: () => boolean }) => {
            if (opts?.still && !opts.still()) throw new (await import('./drivers/types')).SendStoodDown()
            sends.push({ id: ctx.session.id, text })
          },
          interrupt: () => {},
          alive: () => true,
          dispose: async () => {}
        }
      }
    }
  }
}))

const OPUS = 'claude-opus-5-5'
const FABLE = 'claude-fable-5-2'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const settle = () => sleep(LIMIT_CONTINUE_DELAY_MS + 200)

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
/** The fake gateway: Fable's room and Opus's room, on any account. */
let room: { fable: boolean; opus: boolean }
/** The resumer's clock. */
let now: number

function gateway(): AccountRouter {
  const of = (model: string | null): boolean => (model === OPUS ? room.opus : room.fable)
  return {
    routeFor: (meta, pin) => ({ route: { account: pin?.name ?? meta.account ?? 'a@x.com', pin: pin !== null }, current: meta.account ?? pin?.name ?? 'a@x.com' }),
    failover: async () => null,
    hasRoom: (_provider, model) => of(model),
    roomElsewhere: (_provider, model) => of(model),
    capLiftsAt: () => null,
    opensAt: () => null
  }
}

beforeEach(async () => {
  emits.clear()
  sends.length = 0
  spawned.length = 0
  room = { fable: false, opus: true }
  root = await mkdtemp(join(tmpdir(), 'tc-fable-return-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  registry.limits = gateway()
  now = Date.now()
  registry.limitClock = () => now
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const FABLE_OUT: AgentEvent = { type: 'error', message: "You've reached your Fable limit", limit: { window: { model: 'Fable' } } }
const notices = (id: string) => store.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'notice' && r.event.kind === 'limit' ? [r.event.message] : []))

async function settled(id: string, status: 'idle' | 'watching' = 'idle'): Promise<void> {
  emits.get(id)!({ type: 'status', status })
  await sleep(20)
}

/** A thread on `model` that has taken one turn. */
async function thread(model = FABLE): Promise<string> {
  const session = await registry.create({ cwd: root, provider: 'claude', model, reasoning: 'high', context1m: true })
  await registry.send(session.id, 'hello')
  await settled(session.id)
  return session.id
}

/** Fable runs out under it: the fallback moves it to Opus 5.5 and its nudge's turn ends. A later resume of the night
 *  waits out its clock first (`later`). */
async function fall(id: string, later = false): Promise<void> {
  const emit = emits.get(id)!
  emit({ type: 'status', status: 'running' })
  emit(FABLE_OUT)
  emit({ type: 'status', status: 'idle' })
  await settle()
  if (later) {
    now += RESUME_BACKOFF_MS[2]
    await registry.resumer.tick()
    await sleep(50)
  }
  expect(registry.get(id)?.model).toBe(OPUS)
  await settled(id)
}

describe('back to Fable', () => {
  it('goes back at the next turn start once Fable has room, at the same effort and context, and says so', async () => {
    const id = await thread()
    await fall(id)
    expect(store.fableFall(id)).toMatchObject({ model: FABLE, again: false, returnedAt: null })
    room.fable = true
    await registry.send(id, 'next')
    expect(registry.get(id)).toMatchObject({ model: FABLE, reasoning: 'high', context1m: true })
    expect(spawned.at(-1)).toMatchObject({ id, model: FABLE, reasoning: 'high', context1m: true })
    expect(notices(id)).toEqual([resumedWords('fallback', 1), 'Back on Fable 5.2'])
    expect(store.fableFall(id)?.returnedAt).not.toBeNull()
  })

  it('stays on Opus while Fable has no room, and with the switch off', async () => {
    const id = await thread()
    await fall(id)
    await registry.send(id, 'still out')
    await settled(id)
    expect(registry.get(id)?.model).toBe(OPUS)
    room.fable = true
    registry.setLimitSettings({ fableReturn: false })
    expect(registry.limitSettings().fableReturn).toBe(false)
    await registry.send(id, 'switch off')
    expect(registry.get(id)?.model).toBe(OPUS)
    expect(notices(id)).toEqual([resumedWords('fallback', 1)])
  })

  it('never moves a thread started on Opus', async () => {
    room.fable = true
    const id = await thread(OPUS)
    await registry.send(id, 'next')
    expect(registry.get(id)?.model).toBe(OPUS)
    expect(store.fableFall(id)).toBeNull()
  })

  it('a model he picks is his: the thread goes back by itself no more', async () => {
    const id = await thread()
    await fall(id)
    await registry.send(id, 'on sonnet', { model: 'claude-sonnet-5-5' })
    await settled(id)
    expect(store.fableFall(id)).toBeNull()
    await registry.tune(id, { model: OPUS })
    room.fable = true
    await registry.send(id, 'next')
    expect(registry.get(id)?.model).toBe(OPUS)
  })

  it('his pick in the picker drops the fall as well', async () => {
    const id = await thread()
    await fall(id)
    await registry.tune(id, { model: 'claude-sonnet-5-5' })
    expect(store.fableFall(id)).toBeNull()
  })

  it('never inside a turn: a word into a running turn changes no model', async () => {
    const id = await thread()
    await fall(id)
    room.fable = true
    emits.get(id)!({ type: 'status', status: 'running' })
    await registry.send(id, 'a steer')
    expect(registry.get(id)?.model).toBe(OPUS)
  })

  it('Fable refusing again falls back once more and stays on Opus until the reset: one return per window', async () => {
    const id = await thread()
    await fall(id)
    room.fable = true
    await registry.send(id, 'back')
    expect(registry.get(id)?.model).toBe(FABLE)
    // The room read was wrong: Fable refuses the turn.
    room.fable = false
    await fall(id, true)
    expect(store.fableFall(id)).toMatchObject({ again: true, returnedAt: null })
    expect(notices(id).at(-1)).toBe(`${resumedWords('fallback', 2)}${STAYS_ON_OPUS_WORDS}`)
    // Room again before any reset is known to have passed: it stays on Opus.
    room.fable = true
    await registry.send(id, 'next')
    expect(registry.get(id)?.model).toBe(OPUS)
  })
})

describe('the falls of the day before the switch (seedFableFalls)', () => {
  it('makes a thread whose row says the fallback moved it eligible, once, and nothing else', async () => {
    const moved = await thread(OPUS)
    const chosen = await thread(OPUS)
    const fable = await thread(FABLE)
    store.appendEvent(moved, { type: 'notice', kind: 'limit', message: `${RESUMED_ON_OPUS_WORDS}, 1 of 3 in 12 hours` })
    store.appendEvent(fable, { type: 'notice', kind: 'limit', message: `${RESUMED_ON_OPUS_WORDS}, 1 of 3 in 12 hours` })
    store.flushEvents()
    const now = Date.now()
    expect(seedFableFalls(store, now)).toEqual([moved])
    expect(store.fableFall(moved)).toMatchObject({ model: FABLE, again: false, returnedAt: null })
    expect(store.fableFall(chosen)).toBeNull()
    expect(store.fableFall(fable)).toBeNull()
    expect(store.getSetting(FABLE_FALLS_SEEDED)).toBe('1')
    // Once: a second pass changes nothing.
    store.putFableFall(moved, null)
    expect(seedFableFalls(store, now)).toEqual([])
    expect(store.fableFall(moved)).toBeNull()
  })

  it('a fall older than the lookback stays where it is', async () => {
    const moved = await thread(OPUS)
    store.appendEvent(moved, { type: 'notice', kind: 'limit', message: RESUMED_ON_OPUS_WORDS })
    store.flushEvents()
    expect(seedFableFalls(store, Date.now() + 3 * 24 * 60 * 60_000)).toEqual([])
  })

  it('a seeded thread goes back at its next turn once Fable has room', async () => {
    const moved = await thread(OPUS)
    store.appendEvent(moved, { type: 'notice', kind: 'limit', message: RESUMED_ON_OPUS_WORDS })
    store.flushEvents()
    seedFableFalls(store, Date.now())
    room.fable = true
    await registry.send(moved, 'next')
    expect(registry.get(moved)?.model).toBe(FABLE)
    expect(notices(moved).at(-1)).toBe('Back on Fable 5.2')
  })
})
