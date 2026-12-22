import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '@shared/events'
import { openDb, Store } from './db'
import { LIMIT_CONTINUE_DELAY_MS, SessionRegistry, type AccountRouter } from './sessions'

/**
 * 2026-12-18, replayed from the recorded rows (limits read right, round seven). The box had two Codex accounts.
 * FULL had spent its week at 08:11 (reset Mon Dec 21, 5:47 PM Central). OPEN read 3% used. From 10:29 a master's
 * four GPT-6.3 Astra builders started on OPEN, and three failed within seconds on Codex's own account check,
 * "selected workspace missing from routing discovery". The app filed each as "OPEN hit its weekly limit", with
 * FULL's reset; the master read "GPT weekly limit, all Codex accounts", and the four did nothing.
 *
 * Here each failure is its own kind with no limit, OPEN leaves routing with one notice, each builder and its master
 * hear one line with FULL's true reset and that another model is the way on; and once OPEN answers again (the
 * gateway now answers Codex's check for the account it selected, gatewayDiscovery.ts), the host puts the four back
 * on OPEN by itself.
 */
const emits = new Map<string, (event: AgentEvent) => void>()
const sends: { id: string; text: string }[] = []
vi.mock('./drivers', () => {
  const driver = (id: string) => ({
    id,
    start: async (ctx: { session: { id: string }; emit: (event: AgentEvent) => void }) => {
      emits.set(ctx.session.id, ctx.emit)
      return {
        send: async (text: string) => {
          // A nudge that does not go in: the account it was put on is one this test refuses.
          if (refusing.has(registry.get(ctx.session.id)?.account ?? '') && text.includes('<continue-run>')) throw new Error('refused')
          sends.push({ id: ctx.session.id, text })
        },
        interrupt: () => {},
        compact: async () => {},
        dispose: async () => {}
      }
    }
  })
  return { BUILT_IN_DRIVERS: { codex: driver('codex'), claude: driver('claude') } }
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const settle = () => sleep(LIMIT_CONTINUE_DELAY_MS + 200)

const FULL = 'full@example.com'
const OPEN = 'open@example.com'
/** FULL's week, as its usage read named it: Mon Dec 21, 5:47 PM Central (Codex printed 6:47 PM, the box's Eastern). */
const FULL_RESET = 1797896838000
/** Codex 0.177.1's words, as every one of the rows has them. */
const WORDS = 'selected workspace missing from routing discovery'

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
/** The router's picture: FULL's week is spent; OPEN is out while `broken` holds it. */
let broken: Set<string>
let marked: string[]
/** Accounts on which a nudge never goes in (the resume that fails once). */
let refusing: Set<string>
let now: number

const usable = (account: string): boolean => account === OPEN && !broken.has(account)

function router(): AccountRouter {
  return {
    routeFor: (meta, _pin, opts) => {
      const pick = [OPEN, FULL].find((a) => usable(a) && !(opts?.avoid ?? []).includes(a)) ?? null
      return { route: pick ? { account: pick, pin: false } : null, current: pick ?? meta.account ?? null }
    },
    failover: async () => null,
    hasRoom: (_p, _m, account) => !!account && usable(account),
    roomElsewhere: (_p, _m, account) => [OPEN, FULL].some((a) => a !== account && usable(a)),
    capLiftsAt: () => null,
    opensAt: () => ([OPEN, FULL].some(usable) ? null : FULL_RESET),
    markBroken: (_provider, name) => {
      marked.push(name)
      const fresh = !broken.has(name)
      broken.add(name)
      return fresh
    },
    limitsNow: () => ({
      models: [{ provider: 'codex', model: 'gpt-6.3-astra', room: [OPEN, FULL].some(usable), opensAt: FULL_RESET }],
      out: [...broken].map((account) => ({ provider: 'codex' as const, account, why: 'setup', until: null }))
    })
  }
}

beforeEach(async () => {
  emits.clear()
  sends.length = 0
  broken = new Set()
  marked = []
  refusing = new Set()
  now = Date.UTC(2026, 11, 18, 16, 29)
  // Failure classification and the words the master hears use the wall clock too.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  root = await mkdtemp(join(tmpdir(), 'tc-dec18-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.setSetting('owner.zone', 'America/Chicago')
  registry = new SessionRegistry(store)
  registry.limitClock = () => now
  registry.limits = router()
  registry.setLimitSettings({ resume: true, fableFallback: false })
})
afterEach(async () => {
  vi.useRealTimers()
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const notices = (id: string): string[] =>
  store.eventsAfter(id, 0).flatMap((row) => (row.event.type === 'notice' && row.event.kind === 'limit' ? [row.event.message] : []))

describe('the four builders of 2026-12-18', () => {
  it('are filed as an account Codex could not set up, the master hears the true reset at the stop, and all four go on on OPEN once it answers', async () => {
    // The master, at work, and its four builders, each routed to OPEN.
    const master = await registry.create({ cwd: root, provider: 'claude', model: 'claude-fable-5-2' })
    await registry.send(master.id, 'start the builders')
    emits.get(master.id)!({ type: 'status', status: 'idle' })
    const builders: string[] = []
    for (let n = 0; n < 4; n++) {
      const b = await registry.create({ cwd: root, provider: 'codex', model: 'gpt-6.3-astra', parentId: master.id })
      registry.setAccount(b.id, OPEN)
      await registry.send(b.id, `build part ${n + 1}`)
      emits.get(b.id)!({ type: 'status', status: 'running' })
      builders.push(b.id)
    }
    await sleep(20)
    const masterBefore = sends.filter((s) => s.id === master.id).length

    for (const id of builders) {
      // What the gateway kept for the thread that day: FULL's week, read off OPEN's picture, noted as a 429 though
      // none came (index.ts now notes only a 429 the provider sent).
      registry.noteRefusal(id, { status: 429, code: null, account: OPEN, limit: { window: 'weekly' } })
      const emit = emits.get(id)!
      // Each row came twice, as it did.
      emit({ type: 'error', message: WORDS })
      emit({ type: 'error', message: WORDS })
      emit({ type: 'status', status: 'idle' })
    }
    await settle()

    for (const id of builders) {
      const failure = registry.get(id)!.failure!
      expect(failure.kind).toBe('account_setup')
      expect(failure.limit).toBeUndefined()
      expect(failure.summary).toBe(`Codex could not set up ${OPEN}`)
      expect(failure.summary).not.toMatch(/limit/)
      expect(registry.resumesItself(id)).toBe(true)
      // The line it and its master hear: FULL's own reset, and the way on sooner.
      expect(registry.noRoomLine(id)).toBe(
        'GPT-6.3 Astra has no room on any ChatGPT account until Mon 5:47 PM. The app resumes it then by itself. To go on sooner, use another model (list_limits lists what has room now).'
      )
    }
    // OPEN left routing once; he was told once, on the first thread, by name and with the fix.
    expect(new Set(marked)).toEqual(new Set([OPEN]))
    const told = builders.flatMap(notices)
    expect(told).toHaveLength(1)
    expect(told[0]).toBe(
      `${OPEN} is out of routing: Codex could not set it up. Codex on this computer is signed in to another account: sign Codex in to ${OPEN} here, or pin the thread to the account Codex is signed in to.`
    )
    // The master heard of each stop at the stop, in that one line, not after a resume failed.
    const woke = sends.filter((s) => s.id === master.id).slice(masterBefore)
    expect(woke.length).toBeGreaterThanOrEqual(1)
    const said = woke.map((s) => s.text).join('\n')
    expect(said).toContain('It stopped on a usage limit. GPT-6.3 Astra has no room on any ChatGPT account until Mon 5:47 PM.')
    expect(said).not.toMatch(/weekly limit/i)
    // The cheap read a thread makes before it picks: OPEN out for its setup, the model limited until FULL's reset.
    const read = JSON.parse(registry.limitsNow())
    expect(read.accountsOut).toEqual([{ provider: 'codex', account: OPEN, why: 'setup', until: null }])
    expect(read.limited).toEqual([{ provider: 'codex', model: 'gpt-6.3-astra', back: 'Mon 5:47 PM' }])

    // OPEN answers a request again: back in routing, and the host resumes the four there by itself.
    broken.delete(OPEN)
    registry.refreshAccounts()
    await registry.resumer.tick()
    await sleep(50)
    for (const id of builders) {
      expect(registry.get(id)!.account).toBe(OPEN)
      expect(sends.filter((s) => s.id === id).at(-1)?.text).toContain('<continue-run>')
      expect(notices(id).at(-1)).toBe('Resumed on another account, 1 of 3 in 12 hours')
    }
  })
})

describe('a resume that does not go in', () => {
  it('is tried again on the next account with room, and the night is not spent on it', async () => {
    // FULL's week is out; OPEN and SPARE have room. The thread stopped on FULL.
    const SPARE = 'spare@example.com'
    const room = new Set([OPEN, SPARE])
    registry.limits = {
      ...router(),
      // As chooseAccount: the sticky account while it has room, unless a fresh pick is asked for.
      routeFor: (meta, _pin, opts) => {
        const sticky = !opts?.fresh && meta.account && room.has(meta.account) ? meta.account : null
        const pick = sticky ?? [OPEN, SPARE].find((a) => room.has(a) && !(opts?.avoid ?? []).includes(a)) ?? null
        return { route: pick ? { account: pick, pin: false } : null, current: pick ?? meta.account ?? null }
      },
      hasRoom: (_p, _m, account) => !!account && room.has(account),
      roomElsewhere: () => true,
      opensAt: () => null
    }
    const b = await registry.create({ cwd: root, provider: 'codex', model: 'gpt-6.3-astra' })
    registry.setAccount(b.id, FULL)
    await registry.send(b.id, 'build')
    const emit = emits.get(b.id)!
    emit({ type: 'status', status: 'running' })
    emit({ type: 'error', message: 'You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 21st, 2026 6:47 PM.' })
    emit({ type: 'status', status: 'idle' })
    await settle()
    expect(registry.get(b.id)!.failure).toMatchObject({ kind: 'rate_limited', limit: { window: 'weekly' } })

    // The first try lands on OPEN, whose nudge never goes in.
    refusing.add(OPEN)
    await registry.resumer.tick()
    await sleep(50)
    expect(sends.filter((s) => s.id === b.id && s.text.includes('<continue-run>'))).toHaveLength(0)
    expect(registry.resumesItself(b.id)).toBe(true)
    // The next try, its clock run, takes SPARE, and goes in.
    now += 10 * 60_000
    vi.setSystemTime(now)
    await registry.resumer.tick()
    await sleep(50)
    expect(registry.get(b.id)!.account).toBe(SPARE)
    expect(sends.filter((s) => s.id === b.id && s.text.includes('<continue-run>'))).toHaveLength(1)
    expect(notices(b.id).at(-1)).toBe('Resumed after a usage limit, 2 of 3 in 12 hours')
  })
})
