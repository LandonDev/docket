import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceView, UsageReport, UsageWindow } from 'aliax-core'
import type { AgentEvent } from '@shared/events'
import { AccountsService, READ_ASK_MS } from './accounts'
import { openDb, Store } from './db'
import { HeadroomStore } from './headroom'
import { LIMIT_CONTINUE_DELAY_MS, SessionRegistry } from './sessions'
import { splitPath } from 'aliax-core'
import { rescope } from './gatewayCore'
import { CUT_BACKOFF_MS } from '@shared/limitResume'

/**
 * Room the host can vouch for (R1-S1, R1-O6), through the real account service and the real headroom store: a host
 * resume, and the strip's room, need a read from the provider after the stop and after any reset the clock alone
 * passed. Only the provider's polls are faked: what each answers, and whether it is a fresh read (which fires the
 * hooks aliax-core fires, `onUsageSample` and `onUsageAnswer`) or a cache, a throttle or an empty answer (none).
 */
const emits = new Map<string, (event: AgentEvent) => void>()
const sends: { id: string; text: string }[] = []
/** The account each Muse harness opened its config dir for. */
const opened: { id: string; account: string | null }[] = []
/** The route every harness booted with, in order. */
const booted: { id: string; route: unknown }[] = []
/** Every harness boot waits on this gate. */
const boot = { gate: Promise.resolve() as Promise<void> }
/** Harnesses that died (the liveness sweep's `alive`). */
const dead = new Set<string>()
vi.mock('./drivers', () => {
  const driver = (id: string) => ({
    id,
    start: async (ctx: { session: { id: string }; route?: { account: string } | null; emit: (event: AgentEvent) => void }) => {
      await boot.gate
      emits.set(ctx.session.id, ctx.emit)
      if (id === 'muse') opened.push({ id: ctx.session.id, account: ctx.route?.account ?? null })
      booted.push({ id: ctx.session.id, route: ctx.route ?? null })
      return {
        alive: () => !dead.has(ctx.session.id),
        send: async (text: string) => void sends.push({ id: ctx.session.id, text }),
        interrupt: () => {},
        dispose: async () => {}
      }
    }
  })
  return { BUILT_IN_DRIVERS: { claude: driver('claude'), muse: driver('muse') } }
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const settle = () => sleep(LIMIT_CONTINUE_DELAY_MS + 200)
const HOUR = 3_600_000

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let svc: AccountsService
let headroom: HeadroomStore
let now: number
/** What the provider would answer for each account now. */
let windows: Record<string, UsageWindow[]>
type Poll = 'fresh' | 'throttled' | 'empty'
/** How the next polls go: `fresh` reads the provider; `throttled` and `empty` read nothing new. One account may differ. */
let polls: Poll
let pollOf: Record<string, Poll>
/** The accounts on file. */
let accounts: string[]
/** The reports the cache holds: a poll that reads nothing serves these. */
let cached: Record<string, UsageReport>
const stale: string[] = []

/** aliax-core's sweep: one account at a time, and once one is throttled the rest serve their cache unread. */
function sweep(): UsageReport[] {
  let cut = false
  return accounts.map((name) => {
    if (cut) return cached[name] ?? { profileName: name, windows: [] }
    const report = poll(name)
    if ((pollOf[name] ?? polls) === 'throttled') cut = true
    return report
  })
}

function poll(name: string): UsageReport {
  const how = pollOf[name] ?? polls
  if (how === 'fresh') {
    cached[name] = { profileName: name, windows: windows[name] }
    for (const w of windows[name]) svc.observeFreshWindow('claude-code', name, w)
    svc.observeFreshAnswer('claude-code', name, windows[name].map((w) => w.label))
    return cached[name]
  }
  if (how === 'empty') return { profileName: name, windows: [], note: 'usage unavailable (500)' }
  return { ...(cached[name] ?? { profileName: name, windows: [] }), rateLimit: { provider: 'Claude', until: now + 60_000 } }
}

/** Muse is never polled: what its harnesses reported of each account (`observeUsage`) is all the host knows. */
let muse: Record<string, UsageWindow[]> = {}
const museReport = (name: string): UsageReport => ({ profileName: name, windows: muse[name] ?? [] })

async function open(names: string[]): Promise<void> {
  accounts = names
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  registry.limitClock = () => now
  headroom = new HeadroomStore({ environmentId: 'mac', now: () => now })
  svc = new AccountsService({
    vaultPresent: () => true,
    locked: () => false,
    owner: () => 'temp-code',
    now: () => now,
    listServices: async () =>
      (['claude-code', 'muse-code', 'meta'] as const).map((id) => ({ id, profiles: accounts.map((name, i) => ({ name, createdAt: i, active: i === 0 })) })) as ServiceView[],
    pinned: () => null,
    headroom: () => headroom,
    agyProfiles: () => [],
    usage: async (id) => (id === 'claude-code' ? sweep() : id === 'muse-code' ? accounts.map(museReport) : []),
    // A read of one account (the failover's, the resumer's ask): what `stale` counts as asked.
    usageOf: async (_id, name) => {
      stale.push(name)
      return poll(name)
    },
    markStale: (_id, name) => void stale.push(name),
    observeLimit: () => {},
    // aliax-core files a harness's own windows and fires its sample hook for each.
    observeWindows: (id, name, ws) => {
      for (const w of ws) svc.observeFreshWindow(id, name, w)
    },
    load: () => ({})
  })
  await svc.list()
  registry.limits = svc
}

beforeEach(async () => {
  emits.clear()
  sends.length = 0
  opened.length = 0
  booted.length = 0
  dead.clear()
  boot.gate = Promise.resolve()
  muse = {}
  stale.length = 0
  now = 1_800_000_000_000
  polls = 'fresh'
  pollOf = {}
  cached = {}
  root = await mkdtemp(join(tmpdir(), 'tc-limit-vouch-'))
})
afterEach(async () => {
  svc.stop()
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

/** A Sonnet thread on `a` whose turn ends on a 5-hour limit. */
async function stoppedOnA(): Promise<string> {
  return stop(await started())
}

async function started(model = 'claude-sonnet-5-5'): Promise<string> {
  const session = await registry.create({ cwd: root, provider: 'claude', model })
  await registry.send(session.id, 'hello')
  emits.get(session.id)!({ type: 'status', status: 'idle' })
  return session.id
}

async function stop(id: string): Promise<string> {
  const session = { id }
  const emit = emits.get(session.id)!
  emit({ type: 'status', status: 'running' })
  emit({ type: 'error', message: "You've hit your limit", limit: { window: '5h' } })
  emit({ type: 'status', status: 'idle' })
  await settle()
  return session.id
}

const continues = () => sends.filter((s) => s.text.includes('<continue-run>'))
const full = (resetsAt?: number): UsageWindow[] => [{ label: '5h', usedPercent: 100, ...(resetsAt ? { resetsAt } : {}) }, { label: 'Weekly', usedPercent: 40 }]
const room: UsageWindow[] = [{ label: '5h', usedPercent: 10 }, { label: 'Weekly', usedPercent: 40 }]

describe('room the host can vouch for', () => {
  it('a reset the clock alone passed is no room: a throttled read waits, a fresh one resumes', async () => {
    windows = { a: full(1_800_000_000_000 + HOUR) }
    await open(['a'])
    const id = await stoppedOnA()
    expect(registry.get(id)?.failure?.resume?.state).toBe('owed')
    // The reset passes on the clock; the provider throttles the read.
    now += HOUR + 60_000
    polls = 'throttled'
    windows = { a: room }
    await svc.rebuildNow()
    await registry.resumer.tick()
    registry.restampLimits()
    expect(continues()).toHaveLength(0)
    // The strip says the same: no room it can vouch for, so no press.
    expect(registry.get(id)?.failure?.limit?.room ?? null).toBeNull()
    // The resumer asked for a read of the account the turn spends from.
    expect(stale).toContain('a')
    // A read that succeeds after the reset vouches for the room.
    polls = 'fresh'
    await svc.rebuildNow()
    await registry.resumer.tick()
    await settle()
    expect(continues().map((s) => s.id)).toEqual([id])
  })

  it('an old report under the cap on another account is no room until it is read again', async () => {
    windows = { a: room }
    await open(['a'])
    const id = await started()
    expect(registry.get(id)?.account).toBe('a')
    // b is read once, under its cap; three hours later a fills, and b's polls read nothing new.
    accounts = ['a', 'b']
    windows.b = room
    await svc.rebuildNow()
    now += 3 * HOUR
    windows.a = full(now + 5 * HOUR)
    pollOf = { b: 'throttled' }
    await svc.rebuildNow()
    await stop(id)
    await registry.resumer.tick()
    expect(continues()).toHaveLength(0)
    expect(stale).toContain('b')
    // b read now, still with room: the thread goes on there.
    pollOf = {}
    await svc.rebuildNow()
    await registry.resumer.tick()
    await settle()
    expect(continues().map((s) => s.id)).toEqual([id])
    expect(registry.get(id)?.account).toBe('b')
  })

  it('an empty answer reads nothing: the stop waits', async () => {
    windows = { a: full(1_800_000_000_000 + HOUR) }
    await open(['a'])
    const id = await stoppedOnA()
    now += HOUR + 60_000
    polls = 'empty'
    windows = { a: room }
    await svc.rebuildNow()
    await registry.resumer.tick()
    expect(continues()).toHaveLength(0)
    expect(registry.resumer.owes(id)).toBe(true)
  })

  it('a full window with no reset asks for its own read, once per ten minutes however many stops wait on it', async () => {
    windows = { a: full() }
    await open(['a'])
    polls = 'throttled'
    stale.length = 0
    await stoppedOnA()
    await stoppedOnA()
    await registry.resumer.tick()
    await registry.resumer.tick()
    expect(stale.filter((n) => n === 'a')).toHaveLength(1)
    now += READ_ASK_MS
    await registry.resumer.tick()
    expect(stale.filter((n) => n === 'a')).toHaveLength(2)
    // The read comes back with room: both go on.
    polls = 'fresh'
    windows = { a: room }
    await svc.rebuildNow()
    await registry.resumer.tick()
    await settle()
    expect(continues()).toHaveLength(2)
  })

  it('a pinned Muse thread waits for its own account: the row and the harness name the pin, and no try is spent on it', async () => {
    windows = { a: room, b: room }
    muse = { a: room, b: room }
    await open(['a', 'b'])
    const ws = await registry.createWorkspace(root)
    registry.setWorkspaceAccounts(ws.id, { muse: 'a' })
    const session = await registry.create({ cwd: root, provider: 'muse', model: 'muse-wonder-1.0', workspaceId: ws.id })
    await registry.send(session.id, 'hello')
    const emit = emits.get(session.id)!
    emit({ type: 'status', status: 'idle' })
    // a's 5-hour block runs out, as its own harness reports; b still has room.
    muse.a = full(now + HOUR)
    svc.observeUsage('muse', 'a', muse.a)
    await svc.rebuildNow()
    emit({ type: 'status', status: 'running' })
    emit({ type: 'error', message: "You've hit your limit", limit: { window: '5h' } })
    emit({ type: 'status', status: 'idle' })
    await settle()
    await registry.resumer.tick()
    await settle()
    // No try on b's room: the driver would open a again.
    expect(continues()).toHaveLength(0)
    expect(registry.get(session.id)?.account).toBe('a')
    expect(registry.resumer.made(session.id)).toBe(0)
    // a's own harness says its block came back after the reset: the thread goes on, on a.
    now += HOUR + 60_000
    muse.a = room
    svc.observeUsage('muse', 'a', muse.a)
    await svc.rebuildNow()
    await registry.resumer.tick()
    await settle()
    expect(continues().map((s) => s.id)).toEqual([session.id])
    expect(opened.at(-1)).toEqual({ id: session.id, account: 'a' })
  })

  it('a lone Muse thread goes on once the reset its refusal named has passed, with no session left to report (R2-O1)', async () => {
    windows = { a: room }
    muse = { a: room }
    await open(['a'])
    const session = await registry.create({ cwd: root, provider: 'muse', model: 'muse-wonder-1.0' })
    await registry.send(session.id, 'hello')
    const emit = emits.get(session.id)!
    emit({ type: 'status', status: 'idle' })
    // The one login's 5-hour block runs out; the refusal names its reset. Every Muse thread on it stops with it.
    muse.a = full(now + HOUR)
    svc.observeUsage('muse', 'a', muse.a)
    await svc.rebuildNow()
    emit({ type: 'status', status: 'running' })
    emit({ type: 'error', message: "You've hit your limit", limit: { window: '5h' } })
    emit({ type: 'status', status: 'idle' })
    await settle()
    await registry.resumer.tick()
    await settle()
    expect(continues()).toHaveLength(0)
    // Before the reset nothing vouches; after it, the reset itself does: nobody reports, and nobody can be asked.
    now += HOUR - 60_000
    await svc.rebuildNow()
    await registry.resumer.tick()
    await settle()
    expect(continues()).toHaveLength(0)
    now += 2 * 60_000
    await svc.rebuildNow()
    await registry.resumer.tick()
    await settle()
    expect(continues().map((s) => s.id)).toEqual([session.id])
  })

  it('a credit stop on a Meta key, whose balance nobody can read, is no room: it waits (R2-S5)', async () => {
    windows = { a: room }
    await open(['a'])
    const session = await registry.create({ cwd: root, provider: 'claude', model: 'muse-wonder-1.0' })
    await registry.send(session.id, 'hello')
    const emit = emits.get(session.id)!
    emit({ type: 'status', status: 'idle' })
    emit({ type: 'status', status: 'running' })
    emit({ type: 'error', message: 'API Error: 402 Your credit balance is too low to access the API.' })
    emit({ type: 'status', status: 'idle' })
    await settle()
    expect(registry.get(session.id)?.failure?.kind).toBe('quota')
    now += HOUR
    await svc.rebuildNow()
    await registry.resumer.tick()
    registry.restampLimits()
    await settle()
    expect(continues()).toHaveLength(0)
    expect(registry.get(session.id)?.failure?.limit?.room ?? null).toBeNull()
  })

  it('a credit stop is not vouched for by a fresh poll of the other windows: no balance is ever read, so it waits for him and says so (R3-S5)', async () => {
    windows = { a: room }
    await open(['a'])
    const id = await started()
    now += 60_000
    const emit = emits.get(id)!
    emit({ type: 'status', status: 'running' })
    emit({ type: 'error', message: 'API Error: 402 Your credit balance is too low to access the API.' })
    emit({ type: 'status', status: 'idle' })
    await settle()
    expect(registry.get(id)?.failure?.kind).toBe('quota')
    // A fresh, whole poll of the 5-hour and weekly windows, after the stop.
    now += HOUR
    await svc.rebuildNow()
    expect(headroom.readOf('claude-code', 'a', 'Credits')).toBe(0)
    await registry.resumer.tick()
    await settle()
    expect(continues()).toHaveLength(0)
    expect(registry.get(id)?.failure?.resume?.state).toBe('spent')
    expect(store.eventsAfter(id, 0).some((r) => r.event.type === 'notice' && r.event.message.includes('Continue goes on'))).toBe(true)
  })

  it('the read it asks for is of that account alone: an earlier account throttling the sweep does not keep it unread (R2-O2)', async () => {
    // x is full for the week and every poll of it is throttled; it comes first in the sweep.
    windows = { x: [{ label: '5h', usedPercent: 10 }, { label: 'Weekly', usedPercent: 100, resetsAt: 1_800_000_000_000 + 99 * HOUR }], a: full(1_800_000_000_000 + HOUR) }
    await open(['x', 'a'])
    pollOf = { x: 'throttled' }
    const id = await stoppedOnA()
    now += HOUR + 60_000
    windows.a = room
    await svc.rebuildNow()
    await registry.resumer.tick()
    await settle()
    await registry.resumer.tick()
    await settle()
    expect(continues().map((s) => s.id)).toEqual([id])
  })

  it('a Fable stop goes on as Opus 5.5 only after a read of the Opus route made after the stop (R2-O3)', async () => {
    windows = { a: [{ label: '5h', usedPercent: 10 }, { label: 'Weekly', usedPercent: 40 }, { label: 'Fable', usedPercent: 100, resetsAt: 1_800_000_000_000 + 99 * HOUR }] }
    await open(['a'])
    const id = await started('claude-fable-5-1')
    now += 60_000
    polls = 'throttled'
    const emit = emits.get(id)!
    emit({ type: 'status', status: 'running' })
    emit({ type: 'error', message: "You've reached your Fable limit", limit: { window: { model: 'Fable' } } })
    emit({ type: 'status', status: 'idle' })
    await settle()
    await registry.resumer.tick()
    await settle()
    // Opus's last read is from before the stop: no move, no nudge.
    expect(continues()).toHaveLength(0)
    expect(registry.get(id)?.model).toBe('claude-fable-5-1')
    polls = 'fresh'
    await svc.rebuildNow()
    await registry.resumer.tick()
    await settle()
    expect(registry.get(id)?.model).toBe('claude-opus-5-5')
    expect(continues().map((s) => s.id)).toEqual([id])
  })

  it('the best pick unread since the stop, a lower one read since: the thread goes on the lower one (R2-S7)', async () => {
    windows = { c: room }
    await open(['c'])
    const id = await started()
    expect(registry.get(id)?.account).toBe('c')
    // b and a join; a has the most room, so it ranks first, but only b is read after the stop.
    accounts = ['c', 'b', 'a']
    windows.b = [{ label: '5h', usedPercent: 60 }, { label: 'Weekly', usedPercent: 60 }]
    windows.a = [{ label: '5h', usedPercent: 1 }, { label: 'Weekly', usedPercent: 1 }]
    windows.c = full(now + 5 * HOUR)
    await svc.rebuildNow()
    now += 60_000
    pollOf = { a: 'throttled' }
    await stop(id)
    await svc.rebuildNow()
    await registry.resumer.tick()
    await settle()
    expect(continues().map((s) => s.id)).toEqual([id])
    expect(registry.get(id)?.account).toBe('b')
  })

  it('an unpinned Muse stop whose own login names no reset waits for another login\'s known reset, and goes on there (R3-S3)', async () => {
    windows = { a: room, b: room }
    muse = { a: room, b: room }
    await open(['a', 'b'])
    const session = await registry.create({ cwd: root, provider: 'muse', model: 'muse-wonder-1.0' })
    await registry.send(session.id, 'hello')
    const emit = emits.get(session.id)!
    emit({ type: 'status', status: 'idle' })
    const account = registry.get(session.id)!.account!
    const other = account === 'a' ? 'b' : 'a'
    // Its own login is full with no reset; the other reported full with a reset later tonight. No other session reports.
    muse[account] = full()
    muse[other] = full(now + 2 * HOUR)
    svc.observeUsage('muse', account, muse[account])
    svc.observeUsage('muse', other, muse[other])
    await svc.rebuildNow()
    emit({ type: 'status', status: 'running' })
    emit({ type: 'error', message: "You've hit your limit", limit: { window: '5h' } })
    emit({ type: 'status', status: 'idle' })
    await settle()
    await registry.resumer.tick()
    await settle()
    expect(registry.get(session.id)?.failure?.resume?.state).toBe('owed')
    expect(continues()).toHaveLength(0)
    now += 2 * HOUR + 60_000
    await svc.rebuildNow()
    await registry.resumer.tick()
    await settle()
    expect(continues().map((s) => s.id)).toEqual([session.id])
    expect(opened.at(-1)).toEqual({ id: session.id, account: other })
  })

  it('a pinned Muse stop whose window names no reset, with no session of its own left to report: it says so and waits for him (R2-S7)', async () => {
    windows = { a: room, b: room }
    muse = { a: room, b: room }
    await open(['a', 'b'])
    const ws = await registry.createWorkspace(root)
    registry.setWorkspaceAccounts(ws.id, { muse: 'a' })
    const session = await registry.create({ cwd: root, provider: 'muse', model: 'muse-wonder-1.0', workspaceId: ws.id })
    await registry.send(session.id, 'hello')
    const emit = emits.get(session.id)!
    emit({ type: 'status', status: 'idle' })
    muse.a = full()
    svc.observeUsage('muse', 'a', muse.a)
    await svc.rebuildNow()
    emit({ type: 'status', status: 'running' })
    emit({ type: 'error', message: "You've hit your limit", limit: { window: '5h' } })
    emit({ type: 'status', status: 'idle' })
    await settle()
    await registry.resumer.tick()
    await settle()
    expect(continues()).toHaveLength(0)
    expect(registry.get(session.id)?.failure?.resume?.state).toBe('spent')
    expect(store.eventsAfter(session.id, 0).some((r) => r.event.type === 'notice' && r.event.message.includes('Continue goes on'))).toBe(true)
  })
})

describe('a pinned thread goes on the account the host read (R5-O2)', () => {
  /** A Sonnet thread in a workspace pinned to `a`, stopped on a 5-hour limit. */
  async function pinnedStop(): Promise<string> {
    const ws = await registry.createWorkspace(root)
    registry.setWorkspaceAccounts(ws.id, { claude: 'a' })
    const session = await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', workspaceId: ws.id })
    await registry.send(session.id, 'hello')
    const emit = emits.get(session.id)!
    emit({ type: 'status', status: 'idle' })
    now += 60_000
    emit({ type: 'status', status: 'running' })
    emit({ type: 'error', message: "You've hit your limit", limit: { window: '5h' } })
    emit({ type: 'status', status: 'idle' })
    await settle()
    return session.id
  }

  it('a pin out for the week: the thread goes on, on the account read after its reset, and every request goes there', async () => {
    const week = [{ label: '5h', usedPercent: 10 }, { label: 'Weekly', usedPercent: 100, resetsAt: 1_800_000_000_000 + 5 * 24 * HOUR }]
    windows = { a: week, b: full(1_800_000_000_000 + 3 * HOUR) }
    await open(['a', 'b'])
    const id = await pinnedStop()
    // b resets at 2 AM and is read with room; the pin stays out until its weekly reset.
    now += 3 * HOUR
    windows.b = room
    await svc.rebuildNow()
    await registry.resumer.tick()
    await settle()
    expect(continues().map((s) => s.id)).toEqual([id])
    expect(registry.get(id)?.account).toBe('b')
    // The URL names the pin; the gateway's ask before each request names b.
    expect(svc.substitute('claude-code', 'a', 'claude-sonnet-5-5', id)).toBe('b')
  })

  it('a pin whose reset only the clock passed, another account read since: it goes on that one, and the open pin does not take its requests', async () => {
    windows = { a: full(1_800_000_000_000 + HOUR), b: room }
    await open(['a', 'b'])
    const id = await pinnedStop()
    now += HOUR
    pollOf = { a: 'throttled' }
    await svc.rebuildNow()
    await registry.resumer.tick()
    await settle()
    expect(continues().map((s) => s.id)).toEqual([id])
    expect(registry.get(id)?.account).toBe('b')
    // The gateway's cache holds a open by its clock; the request still goes to b, the account the host read.
    expect(svc.substitute('claude-code', 'a', 'claude-sonnet-5-5', id)).toBe('b')
  })
})

describe('the first request of a resumed turn (R9-S2)', () => {
  it('goes to the account held when the harness took the nudge, though the picture fills it before the request; a later one goes by the picture', async () => {
    windows = { a: room }
    await open(['a'])
    const id = await started()
    accounts = ['a', 'b']
    windows = { a: full(now + 3 * HOUR), b: full(now + HOUR) }
    await svc.rebuildNow()
    now += 60_000
    await stop(id)
    now += HOUR
    windows.b = room
    await svc.rebuildNow()
    await registry.resumer.tick()
    await settle()
    expect(continues().map((s) => s.id)).toEqual([id])
    // Another thread's refusal fills b in the picture before the resumed turn's first request asks.
    windows.b = full(now + 5 * HOUR)
    await svc.rebuildNow()
    expect(svc.substitute('claude-code', 'a', 'claude-sonnet-5-5', id)).toBe('b')
    // That request went; the next is judged by the picture, and b has no room there.
    expect(svc.substitute('claude-code', 'a', 'claude-sonnet-5-5', id)).toBeNull()
  })
})

describe('Resume all\'s last check (R8-S2)', () => {
  it('is of the held account itself: when it fills while the harness boots, the press stands down though another account has room, and the stop stays', async () => {
    windows = { a: full(1_800_000_000_000 + HOUR), b: room, c: room }
    // The pin last in the sweep, so its throttled read cuts no other account's.
    await open(['b', 'c', 'a'])
    // No host resume here: the stop waits for his press.
    registry.setLimitSettings({ resume: false, fableFallback: false })
    const ws = await registry.createWorkspace(root)
    registry.setWorkspaceAccounts(ws.id, { claude: 'a' })
    const session = await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', workspaceId: ws.id })
    await registry.send(session.id, 'hello')
    const emit = emits.get(session.id)!
    emit({ type: 'status', status: 'idle' })
    now += 60_000
    emit({ type: 'status', status: 'running' })
    emit({ type: 'error', message: "You've hit your limit", limit: { window: '5h' } })
    emit({ type: 'status', status: 'idle' })
    await settle()
    // The pin's reset passes on the clock, unread; b and c are read with room.
    now += HOUR
    pollOf = { a: 'throttled' }
    await svc.rebuildNow()
    // He presses Resume all; the press holds b, and the harness boots on it.
    let open_ = (): void => {}
    boot.gate = new Promise<void>((r) => (open_ = r))
    const press = registry.batch('continueLimit', [session.id])
    await vi.waitFor(() => expect(svc.heldThreads()).toEqual([{ thread: session.id, account: 'b', serviceId: 'claude-code' }]))
    // b fills meanwhile; c is still read with room.
    windows.b = full(now + 5 * HOUR)
    await svc.rebuildNow()
    open_()
    const result = await press
    expect(continues()).toHaveLength(0)
    expect(result.succeeded).toEqual([])
    expect(registry.get(session.id)?.failure?.limit).toBeDefined()
  })
})

describe('a pinned Meta key\'s cut (R6-S1)', () => {
  it('boots its retry on a route that keeps the Meta service, so the gateway looks for the key among the Meta keys', async () => {
    windows = { a: room, b: room }
    await open(['a', 'b'])
    const ws = await registry.createWorkspace(root)
    registry.setWorkspaceAccounts(ws.id, { meta: 'a' })
    const session = await registry.create({ cwd: root, provider: 'claude', model: 'muse-wonder-1.0', workspaceId: ws.id })
    await registry.send(session.id, 'hello')
    const emit = emits.get(session.id)!
    emit({ type: 'status', status: 'idle' })
    expect(booted.at(-1)).toEqual({ id: session.id, route: { account: 'a', pin: true, service: 'meta' } })
    // The link drops mid-turn and the harness dies: a cut, which the host resumes on its clock in a fresh harness.
    emit({ type: 'status', status: 'running' })
    dead.add(session.id)
    registry.sweepLiveness(0, Date.now() + 1)
    registry.sweepLiveness(0, Date.now() + 60_000)
    expect(registry.get(session.id)?.failure?.resume?.state).toBe('owed')
    now += CUT_BACKOFF_MS[0]
    await registry.resumer.tick()
    await settle()
    expect(continues().map((s) => s.id)).toEqual([session.id])
    const retry = booted.at(-1)!
    expect(booted).toHaveLength(2)
    expect(retry.route).toEqual({ account: 'a', pin: true, service: 'meta' })
    // What the gateway reads off the scope the harness sends: the key a, among the Meta keys.
    const scope = splitPath(rescope('/claude/~t=x;a=x/v1/messages', { thread: session.id, ...(retry.route as { account: string; pin: boolean }), model: 'muse-wonder-1.0' })).scope
    expect(scope).toMatchObject({ account: 'a', pin: true, service: 'meta' })
  })
})

describe('the gateway\'s pick during a host resume (R3-S4)', () => {
  it('is the account the host vouched for while it has room, a pin\'s too, and the usual pick once it has not', async () => {
    windows = { a: full(1_800_000_000_000 + 5 * HOUR), b: room, c: [{ label: '5h', usedPercent: 1 }, { label: 'Weekly', usedPercent: 1 }] }
    await open(['a', 'b', 'c'])
    const session = await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5' })
    const meta = registry.get(session.id)!
    const pin = { name: 'a', level: 'project' } as never
    const ask = { service: 'claude', serviceId: 'claude-code', model: 'claude-sonnet-5-5', limit: { window: '5h' }, tried: ['a'], account: 'a', thread: session.id } as never
    svc.holdRoute(session.id, { account: 'b', serviceId: 'claude-code' })
    expect(await svc.pickNext(ask)).toBe('b')
    // The pin stays what the URL names; the row and the room the resume reads name the held one.
    expect(svc.routeFor(meta, pin)).toMatchObject({ route: { account: 'a', pin: true }, current: 'b' })
    // The held account fills: the hold is over, and the gateway's usual pick, with its forced poll, takes over.
    windows.b = full(now + HOUR)
    await svc.rebuildNow()
    expect(await svc.pickNext(ask)).toBe('c')
    expect(svc.routeFor(meta, pin).current).not.toBe('b')
  })
})

describe('a resumed turn whose account fills (R5-O1)', () => {
  it('several threads resumed on one account that then fills move to an account with room, and no try is spent', async () => {
    windows = { a: room }
    await open(['a'])
    const ids = [await started(), await started(), await started()]
    // A heavy night: every account fills, and the three threads stop.
    accounts = ['a', 'b', 'c']
    windows = { a: full(now + 3 * HOUR), b: full(now + HOUR), c: full(now + 2 * HOUR) }
    await svc.rebuildNow()
    now += 60_000
    for (const id of ids) await stop(id)
    // b resets first, and is read: all three go on, on b, and the turn holds it.
    now += HOUR
    windows.b = room
    await svc.rebuildNow()
    await registry.resumer.tick()
    await settle()
    expect(continues().map((s) => s.id).sort()).toEqual([...ids].sort())
    for (const id of ids) expect(registry.get(id)?.account).toBe('b')
    // An hour on, the same load fills b mid-turn; c has reset with room. The gateway asks for the next account for each
    // refused request: c, so the turn goes on. With none, the 429 would reach the harness and the turn would stop.
    now += HOUR
    windows.b = full(now + 5 * HOUR)
    windows.c = room
    const picks: (string | null)[] = []
    for (const id of ids) {
      const next = await svc.pickNext({ service: 'claude', serviceId: 'claude-code', model: 'claude-sonnet-5-5', limit: { window: '5h' }, tried: ['b'], account: 'b', thread: id } as never)
      picks.push(next)
      const emit = emits.get(id)!
      if (!next) emit({ type: 'error', message: "You've hit your limit", limit: { window: '5h' } })
      emit({ type: 'status', status: 'idle' })
    }
    await settle()
    expect(picks).toEqual(['c', 'c', 'c'])
    // No turn stopped, so none of the night's three tries went on it.
    for (const id of ids) expect(registry.get(id)?.failure?.limit).toBeUndefined()
  })
})

describe('the account the gateway sends a resumed turn to (R5-O3)', () => {
  it('is the held one at every request of that turn, over a route the gateway kept for the thread, and no more once the turn settles', async () => {
    windows = { a: room }
    await open(['a'])
    const id = await started()
    accounts = ['a', 'b', 'c']
    windows = { a: full(now + 3 * HOUR), b: full(now + HOUR), c: full(now + 2 * HOUR) }
    await svc.rebuildNow()
    now += 60_000
    await stop(id)
    now += HOUR
    windows.b = room
    await svc.rebuildNow()
    await registry.resumer.tick()
    await settle()
    expect(continues().map((s) => s.id)).toEqual([id])
    expect(registry.get(id)?.account).toBe('b')
    // The gateway still routes the thread to c from the turn that stopped (its own route), and c's reset passes on its
    // clock with nothing read. Before every request it asks: the answer is b, the account the host read.
    now += HOUR
    await svc.rebuildNow()
    expect(svc.substitute('claude-code', 'c', 'claude-sonnet-5-5', id)).toBe('b')
    // Named even when the gateway's route already is b: the URL's own account never takes the request (R7-S1).
    expect(svc.substitute('claude-code', 'b', 'claude-sonnet-5-5', id)).toBe('b')
    // The turn settles: the next turn is routed as any is.
    emits.get(id)!({ type: 'status', status: 'idle' })
    expect(svc.substitute('claude-code', 'c', 'claude-sonnet-5-5', id)).toBeNull()
    expect(svc.heldThreads()).toEqual([])
  })
})

describe('a standby, whose reads Aliax makes (R3-S6)', () => {
  it('asks for one read of the service, not one per account waiting on it', async () => {
    await open([])
    const headroom = new HeadroomStore({ environmentId: 'mac', now: () => now })
    const asked: string[] = []
    const reports: UsageReport[] = ['a', 'b'].map((name) => ({ profileName: name, windows: [{ label: '5h', usedPercent: 100, resetsAt: now - 1 }, { label: 'Weekly', usedPercent: 10 }] }))
    const standby = new AccountsService({
      vaultPresent: () => true,
      locked: () => false,
      owner: () => 'aliax',
      now: () => now,
      listServices: async () => [{ id: 'claude-code', profiles: [{ name: 'a', createdAt: 0, active: true }, { name: 'b', createdAt: 1, active: false }] }] as ServiceView[],
      pinned: () => null,
      headroom: () => headroom,
      agyProfiles: () => [],
      usage: async () => reports,
      usageOf: async (_id, name) => (asked.push(name), reports.find((r) => r.profileName === name) ?? null),
      markStale: () => {},
      load: () => ({})
    })
    await standby.list()
    for (const account of ['a', 'b']) standby.roomRead({ id: `t-${account}`, provider: 'claude', model: 'claude-sonnet-5-5', account } as never, { name: account, level: 'project' } as never, now - 60_000, { ask: true })
    expect(asked).toHaveLength(1)
    standby.stop()
  })
})

describe('a live sign-in read with no vault (R2-S7)', () => {
  it('files its fresh read as evidence, so a stop on it can be vouched for', async () => {
    await open([])
    const headroom = new HeadroomStore({ environmentId: 'mac', now: () => now })
    const live = new AccountsService({
      vaultPresent: () => false,
      locked: () => false,
      owner: () => 'temp-code',
      now: () => now,
      headroom: () => headroom,
      agyProfiles: () => [],
      live: async (id) => (id === 'claude-code' ? { profile: { name: 'me', createdAt: 0, active: true } as never, report: { profileName: 'me', windows: room }, fresh: true } : null),
      load: () => ({})
    })
    await live.list()
    expect(headroom.readOf('claude-code', 'me', '5h')).toBe(now)
    live.stop()
  })
})
