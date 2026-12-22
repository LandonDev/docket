import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SisterMeter } from '@shared/contract-sister'
import type { AgentEvent, SessionMeta, UserTextBy } from '@shared/events'
import { setAppToolsRegistry } from '../apptools'
import { openDb, Store } from '../db'
import type { DriverCtx, DriverHandle } from '../drivers/types'
import { cancelMirrors } from '../mirror'
import { SessionRegistry } from '../sessions'
import { SISTER_BUSY, SISTER_COMPACT_PLAIN, SISTER_NOTHING_TO_COMPACT, SISTER_STOPPED, Sisters } from './open'

/**
 * Her context (docs/agents/sister.md "Her context"), on a real registry: the level her session's harness reports is
 * the level the window is told, and her Compact compacts her own session, once, behind an answer she is writing.
 */
const emits = new Map<string, (e: AgentEvent) => void>()
/** What the fake harness was asked: each compact, and whether the next one refuses. */
const harness = { compacts: [] as string[], interrupts: 0, refuse: null as string | null, breakdown: null as unknown, hold: null as Promise<void> | null }

vi.mock('../drivers', () => {
  const fake = (driverId: string) => ({
    id: driverId,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => {
      const id = ctx.session.id
      emits.set(id, ctx.emit)
      return {
        confirmsSteers: true,
        send: async () => ctx.emit({ type: 'status', status: 'running' }),
        compact: async () => {
          // A harness still starting: the call hangs until the test lets it answer.
          if (harness.hold) await harness.hold
          if (harness.refuse) throw new Error(harness.refuse)
          harness.compacts.push(id)
          ctx.emit({ type: 'status', status: 'running' })
        },
        contextUsage: async () => harness.breakdown,
        whisper: async () => true,
        interrupt: () => {
          harness.interrupts++
        },
        alive: () => true,
        dispose: async () => {}
      }
    }
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex') } }
})

const OWNER: UserTextBy = { kind: 'owner' }
let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let sisters: Sisters
let detach: () => void
let heard: SisterMeter[]

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-sister-context-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.setSetting('workspace.root', root)
  registry = new SessionRegistry(store)
  setAppToolsRegistry(registry)
  registry.sisterReady = () => true
  registry.sisterLead = async () => ({ text: '<batch-now>\nthe batch\n</batch-now>', heard: () => {} })
  sisters = new Sisters({ registry: registry as never, store })
  detach = sisters.attach()
  heard = []
  sisters.onMeter((_masterId, meter) => heard.push(meter))
  emits.clear()
  harness.compacts = []
  harness.interrupts = 0
  harness.hold = null
  harness.refuse = null
  harness.breakdown = null
})
afterEach(async () => {
  detach()
  cancelMirrors()
  await registry.close()
  db.close()
  rmSync(root, { recursive: true, force: true })
})

const settle = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function masterThread(): Promise<SessionMeta> {
  const m = await registry.create({ threadType: 'chat', provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', title: 'Ship it', master: true })
  return registry.get(m.id)!
}
/** His question, with her at work on it; the id of her session and the door her harness speaks through. */
async function asked(master: SessionMeta): Promise<{ id: string; emit: (e: AgentEvent) => void }> {
  await sisters.open(master.id, 'Where is the build at?', OWNER)
  await settle()
  const id = store.sisterFor(master.id)!
  return { id, emit: emits.get(id)! }
}
/** Her answer ends. */
async function answered(emit: (e: AgentEvent) => void): Promise<void> {
  emit({ type: 'assistant-text', text: 'Landed.', delta: false, msgId: 'm', blockIndex: 0 })
  emit({ type: 'turn-complete' })
  emit({ type: 'status', status: 'idle' })
  await settle()
}

describe('her context', () => {
  it("tells the window the level her session's harness reports, live while she answers", async () => {
    const master = await masterThread()
    expect(sisters.meter(master.id)).toEqual({ usage: null, compact: null, compacting: false, compactedAt: null })
    const her = await asked(master)
    her.emit({ type: 'context', tokens: 51_600, window: 200_000 })
    expect(sisters.meter(master.id)).toEqual({ usage: { used: 51_600, window: 200_000 }, compact: 'queue', compacting: false, compactedAt: null })
    her.emit({ type: 'context', tokens: 88_400 })
    expect(heard.map((m) => m.usage?.used)).toContain(51_600)
    expect(heard.at(-1)).toMatchObject({ usage: { used: 88_400, window: 200_000 }, compact: 'queue' })
    await answered(her.emit)
    const view = await sisters.viewAsync(master.id)
    expect(view.meter).toEqual({ usage: { used: 88_400, window: 200_000 }, compact: 'now', compacting: false, compactedAt: null })
    // The same level is not told twice.
    const told = heard.length
    her.emit({ type: 'context', tokens: 88_400, window: 200_000 })
    expect(heard).toHaveLength(told)
  })

  it("answers her harness's breakdown by her master's id, and nothing before she exists", async () => {
    const master = await masterThread()
    expect(await sisters.context(master.id)).toBeNull()
    const her = await asked(master)
    await answered(her.emit)
    harness.breakdown = { totalTokens: 88_400, maxTokens: 200_000, percentage: 44, categories: [{ name: 'Messages', tokens: 80_000 }] }
    expect(await sisters.context(master.id)).toEqual(harness.breakdown)
  })
})

describe('her compact', () => {
  it('compacts her own session now while she is at rest, and keeps the result on the answer it follows', async () => {
    const master = await masterThread()
    const her = await asked(master)
    her.emit({ type: 'context', tokens: 151_000, window: 200_000 })
    await answered(her.emit)
    await sisters.viewAsync(master.id)
    const ended = (await sisters.viewAsync(master.id)).exchanges[0]!.endedAt
    const rows = registry.events(her.id, {}).length

    await sisters.compact(master.id)
    expect(harness.compacts).toEqual([her.id])
    // No question of his was written: a compact is no send.
    expect(registry.events(her.id, {}).filter((r) => r.event.type === 'user-text')).toHaveLength(1)
    expect(sisters.meter(master.id)).toMatchObject({ compact: null, compacting: true })
    // A press while it runs is that one.
    await sisters.compact(master.id)
    expect(harness.compacts).toHaveLength(1)

    her.emit({ type: 'compaction', phase: 'start' })
    her.emit({ type: 'compaction', phase: 'done', trigger: 'manual', preTokens: 151_000, postTokens: 9_200, durationMs: 4_000 })
    her.emit({ type: 'context', tokens: 9_200, window: 200_000 })
    her.emit({ type: 'turn-complete' })
    her.emit({ type: 'status', status: 'idle' })
    await settle()

    expect(registry.events(her.id, {}).length).toBeGreaterThan(rows)
    const view = await sisters.viewAsync(master.id)
    expect(view.exchanges).toHaveLength(1)
    expect(view.exchanges[0]).toMatchObject({ state: 'done', endedAt: ended, answer: 'Landed.', compactions: [{ phase: 'done', trigger: 'manual', preTokens: 151_000, postTokens: 9_200 }] })
    expect(view.meter).toMatchObject({ usage: { used: 9_200, window: 200_000 }, compact: 'now', compacting: false })
    expect(view.meter!.compactedAt).toBeTypeOf('number')
    // Nothing but her own session moved: the master has no row of it.
    expect(registry.events(master.id, {}).some((r) => r.event.type === 'compaction')).toBe(false)
  })

  it('queues behind an answer she is writing and runs once when it ends', async () => {
    const master = await masterThread()
    const her = await asked(master)
    expect(sisters.meter(master.id).compact).toBe('queue')
    await sisters.compact(master.id)
    // A second press is the one that waits.
    await sisters.compact(master.id)
    expect(sisters.meter(master.id).compact).toBe('queued')
    expect(harness.compacts).toEqual([])

    await answered(her.emit)
    expect(harness.compacts).toEqual([her.id])
    expect(sisters.meter(master.id)).toMatchObject({ compact: null, compacting: true })
    // A question that arrives as it begins waits, as one asked while she answers does.
    await expect(sisters.open(master.id, 'And now?', OWNER)).rejects.toThrow(SISTER_BUSY)

    her.emit({ type: 'compaction', phase: 'start' })
    her.emit({ type: 'compaction', phase: 'done', trigger: 'manual', preTokens: 90_000, postTokens: 8_000 })
    her.emit({ type: 'turn-complete' })
    her.emit({ type: 'status', status: 'idle' })
    await settle()
    // Its own turn's end, and any later rest, start no second one.
    her.emit({ type: 'status', status: 'idle' })
    await settle()
    expect(harness.compacts).toHaveLength(1)
    expect(sisters.meter(master.id)).toMatchObject({ compact: 'now', compacting: false })
  })

  it('takes a waiting compact back, and his Stop drops it with the answer', async () => {
    const master = await masterThread()
    const her = await asked(master)
    await sisters.compact(master.id)
    await sisters.compact(master.id, true)
    expect(sisters.meter(master.id).compact).toBe('queue')
    await answered(her.emit)
    expect(harness.compacts).toEqual([])

    await sisters.open(master.id, 'Again?', OWNER)
    await settle()
    await sisters.compact(master.id)
    emits.get(her.id)!({ type: 'status', status: 'stopped' })
    await settle()
    expect(harness.compacts).toEqual([])
    expect(sisters.meter(master.id).compact).toBeNull()
    await expect(sisters.compact(master.id)).rejects.toThrow(SISTER_STOPPED)
  })

  it('his Stop drops a compact that waited, though a stopped Claude turn settles as idle', async () => {
    const master = await masterThread()
    const her = await asked(master)
    await sisters.compact(master.id)
    expect(sisters.meter(master.id).compact).toBe('queued')
    await sisters.stop(master.id)
    // Dropped at his press: while her turn winds down it is offered again, and its settle starts nothing.
    expect(sisters.meter(master.id).compact).toBe('queue')
    her.emit({ type: 'turn-complete' })
    her.emit({ type: 'status', status: 'idle' })
    await settle()
    expect(harness.compacts).toEqual([])
    expect(sisters.meter(master.id)).toMatchObject({ compact: 'now', compacting: false })
  })

  it('his Stop while her harness is still starting for a compact stops it as its turn begins', async () => {
    const master = await masterThread()
    const her = await asked(master)
    await answered(her.emit)
    // The press is with the registry (her harness on its way); he presses Stop before any turn exists.
    const pressed = sisters.compact(master.id)
    await sisters.stop(master.id)
    const before = harness.interrupts
    // The claim stands, so nothing else slips in while it starts.
    expect(sisters.meter(master.id)).toMatchObject({ compact: null, compacting: true })
    await pressed
    await settle()
    expect(harness.compacts).toEqual([her.id])
    expect(harness.interrupts).toBeGreaterThan(before)
    her.emit({ type: 'status', status: 'idle' })
    await settle()
    expect(sisters.meter(master.id)).toMatchObject({ compact: 'now', compacting: false })
  })

  it("a compact whose turn fails before any compaction row says why in her own log", async () => {
    const master = await masterThread()
    const her = await asked(master)
    await answered(her.emit)
    await sisters.compact(master.id)
    her.emit({ type: 'error', message: 'The model is at its limit until 3:10 PM.' })
    her.emit({ type: 'status', status: 'error' })
    await settle()
    const view = await sisters.viewAsync(master.id)
    expect(view.exchanges.at(-1)).toMatchObject({ state: 'done', error: null, answer: 'Landed.' })
    expect(view.exchanges.at(-1)!.compactions).toMatchObject([{ phase: 'failed', error: 'The model is at its limit until 3:10 PM.' }])
    expect(view.meter).toMatchObject({ compacting: false })
  })

  it('a compact that starts and then fails is said once, on the row it opened', async () => {
    const master = await masterThread()
    const her = await asked(master)
    await answered(her.emit)
    await sisters.compact(master.id)
    her.emit({ type: 'compaction', phase: 'start' })
    her.emit({ type: 'error', message: 'The model is at its limit until 3:10 PM.' })
    her.emit({ type: 'status', status: 'error' })
    await settle()
    const view = await sisters.viewAsync(master.id)
    expect(view.exchanges.at(-1)!.compactions).toMatchObject([{ phase: 'failed', error: 'The model is at its limit until 3:10 PM.' }])
    expect(view.exchanges.at(-1)!.compactions).toHaveLength(1)
    expect(registry.events(her.id, {}).filter((r) => r.event.type === 'compaction')).toHaveLength(1)
  })

  it('a compact he stopped while her harness started for it says no failure, pressed or owed', async () => {
    const master = await masterThread()
    const her = await asked(master)
    // Owed by a settle, then stopped as it starts: its refusal (the boot he stopped) writes no row.
    let letGo!: () => void
    const starting = (): void => {
      harness.hold = new Promise((resolve) => (letGo = resolve))
    }
    await sisters.compact(master.id)
    harness.refuse = 'stopped while booting'
    starting()
    her.emit({ type: 'assistant-text', text: 'Landed.', delta: false, msgId: 'm', blockIndex: 0 })
    her.emit({ type: 'turn-complete' })
    her.emit({ type: 'status', status: 'idle' })
    // The tick that runs it; her harness has the call and has not answered when he presses Stop.
    await settle()
    expect(sisters.meter(master.id)).toMatchObject({ compacting: true })
    await sisters.stop(master.id)
    letGo()
    await settle()
    expect(registry.events(her.id, {}).some((r) => r.event.type === 'compaction')).toBe(false)
    expect(sisters.meter(master.id)).toMatchObject({ compacting: false })
    // Pressed, then stopped: the call ends quietly, with no reason to show.
    starting()
    const pressed = sisters.compact(master.id)
    await settle()
    await sisters.stop(master.id)
    letGo()
    await expect(pressed).resolves.toBeUndefined()
    expect(registry.events(her.id, {}).some((r) => r.event.type === 'compaction')).toBe(false)
  })

  it('a late Stop interrupts only the turn its claim stands for', async () => {
    const master = await masterThread()
    const her = await asked(master)
    await answered(her.emit)
    const pressed = sisters.compact(master.id)
    await sisters.stop(master.id)
    await pressed
    // Its turn began and settled in the same pass, before the tick: nothing is left for that Stop to interrupt.
    const before = harness.interrupts
    her.emit({ type: 'status', status: 'idle' })
    await settle()
    expect(harness.interrupts).toBe(before)
    expect(sisters.meter(master.id)).toMatchObject({ compact: 'now', compacting: false })
  })

  it('Start over between her answer and the compact it owed runs nothing and writes nothing', async () => {
    const master = await masterThread()
    const her = await asked(master)
    await sisters.compact(master.id)
    her.emit({ type: 'assistant-text', text: 'Landed.', delta: false, msgId: 'm', blockIndex: 0 })
    her.emit({ type: 'turn-complete' })
    her.emit({ type: 'status', status: 'idle' })
    // The settle claimed it for the next tick; he starts over first.
    const rows = registry.events(her.id, {}).length
    await sisters.startOver(master.id)
    await settle()
    expect(harness.compacts).toEqual([])
    expect(registry.events(her.id, {}).slice(rows).some((r) => r.event.type === 'compaction')).toBe(false)
  })

  it('says why when it is refused: before she exists, by her harness, and for one that waited', async () => {
    const master = await masterThread()
    await expect(sisters.compact(master.id)).rejects.toThrow(SISTER_NOTHING_TO_COMPACT)
    await expect(sisters.compact('no-such-master')).rejects.toThrow('This master is not on this computer.')

    const her = await asked(master)
    await answered(her.emit)
    harness.refuse = 'this provider cannot compact'
    await expect(sisters.compact(master.id)).rejects.toThrow('Her model cannot compact.')
    // The refusal let go of it: she is at rest and offers it again.
    expect(sisters.meter(master.id)).toMatchObject({ compact: 'now', compacting: false })

    // One that waited has no call to answer: her own log says it, and the page shows the row.
    harness.refuse = null
    await sisters.open(master.id, 'Again?', OWNER)
    await settle()
    await sisters.compact(master.id)
    harness.refuse = 'The model is at its limit.'
    await answered(emits.get(her.id)!)
    const view = await sisters.viewAsync(master.id)
    expect(view.exchanges.at(-1)!.compactions).toMatchObject([{ phase: 'failed', error: 'The model is at its limit.' }])
    expect(view.exchanges.at(-1)).toMatchObject({ state: 'done', error: null })
    expect(view.meter).toMatchObject({ compact: 'now', compacting: false })
  })

  it('a /compact typed as a question is the command, never a question she answers', async () => {
    const master = await masterThread()
    const her = await asked(master)
    await answered(her.emit)
    // Words after it would be dropped unread: refused in one line, and nothing compacts.
    await expect(sisters.open(master.id, '/compact keep the open questions', OWNER)).rejects.toThrow(SISTER_COMPACT_PLAIN)
    expect(harness.compacts).toEqual([])
    await sisters.open(master.id, '/compact', OWNER)
    expect(harness.compacts).toEqual([her.id])
    expect(registry.events(her.id, {}).filter((r) => r.event.type === 'user-text')).toHaveLength(1)
  })

  it('her queue reaches no listener, so her id is on no wire', async () => {
    const master = await masterThread()
    const her = await asked(master)
    const queues: string[] = []
    registry.onQueue((sessionId) => queues.push(sessionId))
    registry.queueCompactNext(her.id)
    registry.queueAdd(master.id, 'for the master')
    await settle()
    expect(queues).not.toContain(her.id)
  })
})
