import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { BootResumer } from './resumeAfterBoot'
import { LIMIT_CONTINUE_DELAY_MS, SessionRegistry, type AccountRouter } from './sessions'
import type { DriverCtx } from './drivers/types'
import type { AgentEvent, SessionMeta } from '../../shared/events'
import { CATALOG } from '../../shared/catalog'

/**
 * Persistent mode in the registry (docs/agents/provider-traffic.md "Persistent mode"): the effort stays with the
 * thread through every way a turn is sent on (his next message, a restart of the host, a usage limit's resume), it
 * leaves with the model that lists it, and a host line waits out the model's own sleep. A fake Codex that takes its
 * effort per turn stands in for the harness: each start and each send says the effort the row held.
 */
const { emits, spawned, sends, whispers, stops, fakeDriver } = vi.hoisted(() => {
  const emits = new Map<string, (e: AgentEvent) => void>()
  const spawned: { id: string; model: string | null; reasoning: unknown }[] = []
  const sends: { id: string; text: string; reasoning: unknown }[] = []
  const whispers: { id: string; text: string }[] = []
  const stops: string[] = []
  const fakeDriver = (id: string, liveTune?: boolean) => ({
    id,
    liveTune,
    start: async (ctx: DriverCtx) => {
      const sid = ctx.session.id
      emits.set(sid, ctx.emit)
      spawned.push({ id: sid, model: ctx.session.model, reasoning: ctx.session.reasoning })
      return {
        send: async (text: string) => {
          sends.push({ id: sid, text, reasoning: (ctx.meta?.() ?? ctx.session).reasoning })
          ctx.emit({ type: 'status', status: 'running' })
        },
        whisper: async (text: string) => {
          whispers.push({ id: sid, text })
          return true
        },
        alive: () => true,
        quiet: () => true,
        interrupt: () => {
          stops.push(sid)
          ctx.emit({ type: 'status', status: 'idle' })
        },
        dispose: async () => {}
      }
    }
  })
  return { emits, spawned, sends, whispers, stops, fakeDriver }
})
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: { claude: fakeDriver('claude'), codex: fakeDriver('codex', true) }
}))

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let room: boolean
let now: number
const gateway = (): AccountRouter => ({
  routeFor: (meta, pin) => ({ route: { account: pin?.name ?? meta.account ?? 'the-one-account', pin: pin !== null }, current: meta.account ?? pin?.name ?? 'the-one-account' }),
  failover: async () => null,
  hasRoom: () => room,
  roomElsewhere: () => false,
  capLiftsAt: () => null,
  opensAt: () => (room ? null : now + 3_600_000)
})
function open(): void {
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  // His lowest effort would raise these starts and tell each in its first message; this file tests other things.
  registry.setPlaybook(null, { lines: [], floor: 'off' })
  registry.idleScan = async () => ({ listeners: [], parents: new Map(), args: new Map() })
  registry.limitClock = () => now
  registry.limits = gateway()
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-persistent-'))
  room = false
  now = Date.now()
  open()
  emits.clear()
  spawned.length = 0
  sends.length = 0
  whispers.length = 0
  stops.length = 0
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const OPUS_DEFAULT = CATALOG.claude.models.find((m) => m.id === 'claude-opus-5-5')!.defaultReasoning
const settle = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms))
const row = (id: string): SessionMeta => registry.get(id)!

/** A GPT-6.3 Astra thread in a turn sent at Persistent. */
async function persistent(): Promise<string> {
  const s = await registry.create({ cwd: root, provider: 'codex', model: 'gpt-6.3-astra' })
  await registry.send(s.id, 'watch the deploy until it is green', { reasoning: 'persistent' })
  await settle()
  return s.id
}
const rest = async (id: string): Promise<void> => {
  emits.get(id)!({ type: 'status', status: 'idle' })
  await settle()
}

describe('the effort stays with the thread', () => {
  it('a new thread starts at the model default, never at persistent; picked with a message, every later turn runs at it', async () => {
    const fresh = await registry.create({ cwd: root, provider: 'codex', model: 'gpt-6.3-astra' })
    expect(fresh.reasoning).toBe('medium')
    const id = await persistent()
    expect(row(id).reasoning).toBe('persistent')
    await rest(id)
    await registry.send(id, 'and the canary')
    await settle()
    expect(sends.filter((s) => s.id === id).map((s) => s.reasoning)).toEqual(['persistent', 'persistent'])
    // The effort rode the turns: one process.
    expect(spawned.filter((s) => s.id === id)).toHaveLength(1)
  })

  it('a thread created at persistent on a model without it starts at that model default', async () => {
    const sol = await registry.create({ cwd: root, provider: 'codex', model: 'gpt-6.2-sol', reasoning: 'persistent' })
    expect(sol.reasoning).toBe('medium')
    const opus = await registry.create({ cwd: root, provider: 'claude', model: 'claude-opus-5-5', reasoning: 'persistent' })
    expect(opus.reasoning).toBe(OPUS_DEFAULT)
    const astra = await registry.create({ cwd: root, provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'persistent' })
    expect(astra.reasoning).toBe('persistent')
  })

  it('a restart of the host sends the thread on at persistent', async () => {
    const id = await persistent()
    expect(store.listResumeAfterBoot().map((r) => r.sessionId)).toEqual([id])
    registry.recordForResume(1_000)
    // A new process: no handle, the row still says running.
    await registry.close()
    registry = new SessionRegistry(store)
    registry.idleScan = async () => ({ listeners: [], parents: new Map(), args: new Map() })
    registry.resetStaleStatuses()
    spawned.length = 0
    sends.length = 0
    const result = await new BootResumer({ store, registry, gapMs: 0, now: () => 2_000, log: () => {}, stampBoot: () => {} }).run()
    await settle()
    expect(result.resumed).toEqual([id])
    expect(spawned).toEqual([{ id, model: 'gpt-6.3-astra', reasoning: 'persistent' }])
    // The nudge that sends it on is a turn at the same effort.
    expect(sends.filter((s) => s.id === id).map((s) => s.reasoning)).toEqual(['persistent'])
    expect(row(id).reasoning).toBe('persistent')
  })

  it("a usage limit's resume sends it on at persistent", async () => {
    const id = await persistent()
    const emit = emits.get(id)!
    emit({ type: 'error', message: "You've hit your usage limit", limit: { window: 'weekly' } })
    emit({ type: 'status', status: 'idle' })
    await settle(LIMIT_CONTINUE_DELAY_MS + 200)
    expect(row(id).failure?.kind).toBe('rate_limited')
    sends.length = 0
    room = true
    await registry.resumer.tick()
    await settle(LIMIT_CONTINUE_DELAY_MS + 200)
    const on = sends.filter((s) => s.id === id)
    expect(on).toHaveLength(1)
    expect(on[0].text).toContain('<continue-run>')
    expect(on[0].reasoning).toBe('persistent')
    expect(row(id).reasoning).toBe('persistent')
  })

  it('his Stop is one press: the turn ends, and neither a restart nor a limit resume owes it anything', async () => {
    const id = await persistent()
    await registry.interrupt(id)
    await settle()
    expect(stops).toEqual([id])
    expect(row(id).status).toBe('idle')
    expect(store.listResumeAfterBoot()).toEqual([])
    expect(registry.resumer.list().filter((s) => !s.halted)).toEqual([])
    // The effort is still his pick: the next message runs at it.
    expect(row(id).reasoning).toBe('persistent')
  })
})

describe('the effort leaves with the model that lists it', () => {
  it('a message that moves the thread to a model without it lands on that model default, never its top step', async () => {
    const id = await persistent()
    await rest(id)
    await registry.send(id, 'on Sol', { model: 'gpt-6.2-sol' })
    await settle()
    expect(row(id)).toMatchObject({ model: 'gpt-6.2-sol', reasoning: 'medium' })
    expect(sends.at(-1)).toMatchObject({ id, reasoning: 'medium' })
    // And back: the effort does not come back by itself.
    await rest(id)
    await registry.send(id, 'on Astra again', { model: 'gpt-6.3-astra' })
    await settle()
    expect(row(id)).toMatchObject({ model: 'gpt-6.3-astra', reasoning: 'medium' })
  })

  it('a move to another harness lands on its model default', async () => {
    const id = await persistent()
    await rest(id)
    await registry.send(id, 'on Opus', { provider: 'claude', model: 'claude-opus-5-5' })
    await settle()
    expect(row(id)).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5', reasoning: OPUS_DEFAULT })
    expect(spawned.at(-1)).toMatchObject({ id, model: 'claude-opus-5-5', reasoning: OPUS_DEFAULT })
    expect(['max', 'ultra', 'persistent']).not.toContain(OPUS_DEFAULT)
  })

  it('a model picked in the menu between messages does the same', async () => {
    const id = await persistent()
    await rest(id)
    await registry.tune(id, { model: 'gpt-6.2-sol' })
    expect(row(id)).toMatchObject({ model: 'gpt-6.2-sol', reasoning: 'medium' })
    // A step is kept across the same move.
    const high = await registry.create({ cwd: root, provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'high' })
    await registry.tune(high.id, { model: 'gpt-6.2-sol' })
    expect(row(high.id).reasoning).toBe('high')
  })

  it('a message that names persistent for a model without it runs at that model default', async () => {
    const s = await registry.create({ cwd: root, provider: 'codex', model: 'gpt-6.2-sol' })
    await registry.send(s.id, 'go', { reasoning: 'persistent' })
    await settle()
    expect(row(s.id).reasoning).toBe('medium')
    expect(sends.at(-1)).toMatchObject({ id: s.id, reasoning: 'medium' })
  })
})

describe("a host line and the model's own sleep", () => {
  it('waits for the sleep to end, then goes into the turn; a line for a thread awake goes at once', async () => {
    const id = await persistent()
    registry.whisper(id, 'awake line')
    await settle()
    expect(whispers).toEqual([{ id, text: 'awake line' }])
    whispers.length = 0
    emits.get(id)!({ type: 'phase', phase: 'sleeping', sleepMs: 4 * 3_600_000 })
    await settle()
    expect(row(id).busyWith?.line).toBe('Waiting 4h')
    expect(row(id).status).toBe('running')
    registry.whisper(id, 'a notes reminder')
    registry.whisper(id, 'a notes reminder')
    registry.whisper(id, 'no longer true', () => false)
    // An ask that owns its own life is not taken: its sender sends it again.
    expect(await registry.whisperLive(id, 'your minutes?', true)).toBe(false)
    await settle()
    expect(whispers).toEqual([])
    // The sleep ends (its time is up, or his message woke it): what was held goes once.
    emits.get(id)!({ type: 'phase', phase: null })
    await settle()
    expect(whispers).toEqual([{ id, text: 'a notes reminder' }])
    expect(await registry.whisperLive(id, 'your minutes?', true)).toBe(true)
  })

  it('a turn that ends asleep leaves the line for the next message', async () => {
    const id = await persistent()
    emits.get(id)!({ type: 'phase', phase: 'sleeping', sleepMs: 60_000 })
    await settle()
    registry.whisper(id, 'held for the sleep')
    await rest(id)
    expect(whispers).toEqual([])
    sends.length = 0
    await registry.send(id, 'how did it go?')
    await settle()
    expect(sends.at(-1)?.text).toContain('held for the sleep')
    expect(sends.at(-1)?.text).toContain('how did it go?')
  })
})
