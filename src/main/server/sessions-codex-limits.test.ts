import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, LimitWindow } from '@shared/events'
import { RESUME_NIGHT_MS } from '@shared/limitResume'
import { limitLinesOf } from '@shared/limitStrip'
import { openDb, Store } from './db'
import { BOOT_NO_ROOM_ROW, LIMIT_CONTINUE_DELAY_MS, SessionRegistry, type AccountRouter } from './sessions'

/**
 * A Codex thread's stops, in the registry (the GPT-6.3 Astra audit's G4, G5,
 * G12 and the entitlement rule): the window a stop is filed under, the wait
 * to a reset days off, a thread with no room at boot, and a model the
 * account was refused. One controlled driver, as sessions-limit-strip.test.ts has it.
 */
const emits = new Map<string, (event: AgentEvent) => void>()
const starts: string[] = []
const sends: { id: string; text: string }[] = []
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    codex: {
      id: 'codex',
      start: async (ctx: { session: { id: string }; emit: (event: AgentEvent) => void }) => {
        starts.push(ctx.session.id)
        emits.set(ctx.session.id, ctx.emit)
        return {
          send: async (text: string) => void sends.push({ id: ctx.session.id, text }),
          interrupt: () => {},
          compact: async () => {},
          dispose: async () => {}
        }
      }
    }
  }
}))

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const settle = () => sleep(LIMIT_CONTINUE_DELAY_MS + 200)

/** The recorded refusal of 2026-12-11: Codex's words for a spent week, and the reset its 429 named. */
const WORDS = 'You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 14th, 2026 11:04 PM.'
const RESET = 1797307464_000
const ACCOUNT = 'the one Codex account'
const central = (at: number): string => new Date(at).toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'short', hour: 'numeric', minute: '2-digit' }).replace(',', '')

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let now: number
/** The fake picture: whether the account has room, and the window that keeps the model off it. */
let picture: { room: boolean; spent: LimitWindow | null; plan: string | null; elsewhere: boolean }

function gateway(): AccountRouter {
  return {
    routeFor: (meta) => ({ route: { account: meta.account ?? ACCOUNT, pin: false }, current: meta.account ?? ACCOUNT }),
    failover: async () => null,
    hasRoom: () => picture.room,
    roomElsewhere: () => picture.elsewhere,
    capLiftsAt: () => null,
    opensAt: () => (picture.room ? null : RESET),
    opensRead: () => (picture.room ? null : { at: RESET, asOf: now }),
    spentWindow: () => picture.spent,
    planOf: () => picture.plan
  }
}

beforeEach(async () => {
  emits.clear()
  starts.length = 0
  sends.length = 0
  // Fri Dec 11 2026, 3:00 PM Central.
  now = Date.UTC(2026, 11, 11, 21, 0)
  picture = { room: false, spent: 'weekly', plan: 'Pro', elsewhere: false }
  root = await mkdtemp(join(tmpdir(), 'tc-codex-limits-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  registry.limitClock = () => now
  registry.limits = gateway()
  registry.setLimitSettings({ resume: true, fableFallback: false })
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

/** A Codex thread mid-turn. */
async function running(model = 'gpt-6.2-sol'): Promise<string> {
  const session = await registry.create({ cwd: root, provider: 'codex', model })
  await registry.send(session.id, 'hello')
  const emit = emits.get(session.id)!
  emit({ type: 'status', status: 'idle' })
  emit({ type: 'status', status: 'running' })
  return session.id
}

/** Its turn ends on `error`, settled. */
async function fail(id: string, error: AgentEvent): Promise<void> {
  const emit = emits.get(id)!
  emit(error)
  emit({ type: 'status', status: 'idle' })
  await settle()
}

const lines = () => limitLinesOf(registry.list(), central, now).map((l) => [l.title.replace(/ /g, ' '), l.detail])

describe('the window a Codex stop is filed under (G4)', () => {
  it('the gateway read the 429\'s own window: the stop is weekly, whatever the words guess', async () => {
    const id = await running()
    registry.noteRefusal(id, { status: 429, code: null, account: ACCOUNT, limit: { window: 'weekly' } })
    // The picture has nothing to add here: the gateway's window is the stop's.
    picture.spent = null
    await fail(id, { type: 'error', message: WORDS, limit: { window: '5h' } })
    const failure = registry.get(id)!.failure!
    expect(failure).toMatchObject({ kind: 'rate_limited', account: ACCOUNT, summary: `${ACCOUNT} hit its weekly limit`, limit: { window: 'weekly', resetsAt: RESET } })
  })

  it('a stop only the words named takes the window the picture holds full: the box\'s 5-hour stops read weekly', async () => {
    const id = await running()
    await fail(id, { type: 'error', message: WORDS, limit: { window: '5h' } })
    expect(registry.get(id)!.failure!.limit).toMatchObject({ window: 'weekly', resetsAt: RESET, room: false })
    registry.restampLimits()
    expect(lines()).toEqual([['Weekly usage is out until Mon 10:04 PM', '1 thread resumes then']])
    // A spent 5-hour window stays a 5-hour stop.
    const other = await running()
    picture.spent = '5h'
    await fail(other, { type: 'error', message: WORDS, limit: { window: '5h' } })
    expect(registry.get(other)!.failure!.limit?.window).toBe('5h')
  })

  it('a model\'s own bucket is the stop, and the line names the model', async () => {
    const id = await running('gpt-6.2-astra')
    registry.noteRefusal(id, { status: 429, code: null, account: ACCOUNT, limit: { window: { model: 'gpt-6-2-astra:week' } } })
    await fail(id, { type: 'error', message: "You've hit your usage limit for GPT-6.2-Astra. Switch to another model now, or try again at 4:10 PM.", limit: { window: { model: 'gpt-6-2-astra' } } })
    expect(registry.get(id)!.failure!.limit?.window).toEqual({ model: 'gpt-6-2-astra:week' })
    registry.restampLimits()
    expect(lines()).toEqual([['GPT-6.2 Astra is out until Mon 10:04 PM', '1 thread resumes then']])
  })
})

describe('a weekly stop waits to its reset (G5)', () => {
  it('the stamp says when the host gives it up, a night past the reset, and two days on it is still owed', async () => {
    const id = await running()
    await fail(id, { type: 'error', message: WORDS, limit: { window: '5h' } })
    registry.restampLimits()
    expect(registry.get(id)!.failure!.resume).toEqual({ made: 0, state: 'owed', until: RESET + RESUME_NIGHT_MS })
    now += 2 * 24 * 3_600_000
    await registry.resumer.tick()
    registry.restampLimits()
    expect(registry.get(id)!.failure!.resume?.state).toBe('owed')
    expect(registry.resumer.owes(id)).toBe(true)
    expect(lines()).toEqual([['Weekly usage is out until Mon 10:04 PM', '1 thread resumes then']])
  })
})

describe('a thread with no room at boot (G12)', () => {
  it('becomes the limit stop its first request would have made, with no boot', async () => {
    const id = await running()
    const booted = starts.length
    expect(registry.bootLimitStop(id, now - 60_000)).toBe(true)
    await settle()
    const meta = registry.get(id)!
    expect(meta.status).toBe('error')
    expect(meta.failure).toMatchObject({ kind: 'rate_limited', account: ACCOUNT, limit: { window: 'weekly', resetsAt: RESET }, resume: { state: 'owed' } })
    expect(store.eventsAfter(id, 0).some((r) => r.event.type === 'error' && r.event.message === BOOT_NO_ROOM_ROW)).toBe(true)
    // On the limit resumer's books, its to bring back; nothing was started.
    expect(registry.limitOwned(id)).toBe(true)
    expect(registry.resumer.rowOf(id)).toMatchObject({ why: 'limit' })
    expect(starts.length).toBe(booted)
  })

  it('with room, or where the picture names no spent window, the boot resume goes on as ever', async () => {
    const id = await running()
    picture.room = true
    expect(registry.bootLimitStop(id, now)).toBe(false)
    // No room by a cooldown alone, or a picture not built yet: no window to file the stop under.
    picture = { ...picture, room: false, spent: null }
    expect(registry.bootLimitStop(id, now)).toBe(false)
    expect(registry.get(id)!.failure ?? null).toBeNull()
    expect(registry.resumer.rowOf(id)).toBeUndefined()
  })
})

describe('entitlement is not quota', () => {
  const REFUSED = 'unexpected status 400 Bad Request: {"error":{"message":"The model `gpt-6.2-astra` does not exist or you do not have access to it.","type":"invalid_request_error","code":"model_not_found"}}'

  it('a 400 model_not_found is a failure of its own that names the model and the plan: no limit stop, no resume owed, the strip silent', async () => {
    const id = await running('gpt-6.2-astra')
    registry.noteRefusal(id, { status: 400, code: 'model_not_found', account: ACCOUNT })
    picture.elsewhere = true
    await fail(id, { type: 'error', message: REFUSED })
    const failure = registry.get(id)!.failure!
    expect(failure).toEqual({
      kind: 'model_not_on_plan',
      at: expect.any(Number),
      account: ACCOUNT,
      summary: `GPT-6.2 Astra is not open to ${ACCOUNT}`,
      cause: "OpenAI refused the model for the account's Pro plan: the plan lacks it, or the model has not reached the account yet. No usage was spent and nothing waits on a reset.",
      roomElsewhere: true
    })
    expect(registry.resumer.rowOf(id)).toBeUndefined()
    expect(registry.limitOwned(id)).toBe(false)
    expect(lines()).toEqual([])
    // The host never continues it by itself, room or not.
    picture.room = true
    await registry.resumer.tick()
    await sleep(100)
    expect(sends.filter((s) => s.text.includes('<continue-run>'))).toEqual([])
  })
})
