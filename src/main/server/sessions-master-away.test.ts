import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { AgentEvent } from '../../shared/events'
import { setAppBridge } from './apptools'
import { AwayService } from './away'
import { AWAY_NIGHT, AWAY_ON, awayBlock, awayMechanics } from './awayPrompts'
import { Batches, setBatches } from './batch'
import { hostBatchTimeline, type BatchTimeline } from './batchTimeline'
import { openDb, Store } from './db'
import { cancelMirrors } from './mirror'
import { STATUS_BACK_LINE } from './notesPrompts'
import { mechanicsFor, setOrchestrationRegistry } from './orchestration'
import { threadPreamble } from './threads'
import { SessionRegistry } from './sessions'
import { storeWorkspaceKeys } from './workspaceKeys'

/**
 * Away and the night (lane F3), in process: the real registry, store,
 * batch engine, Away service and timeline, wired as server/index.ts wires
 * them; only the harness is a stand-in. Turning Away on wakes a watching
 * master at once with the night order and stamps its timeline; turning it
 * off asks each master with a batch for a fresh status at its next wake.
 */

const emits = new Map<string, (e: AgentEvent) => void>()
const sends = new Map<string, string[]>()
const whispers = new Map<string, string[]>()
/** A whisper the harness refuses, once the test lets it answer. */
const refusal: { gate: Promise<void> | null } = { gate: null }

vi.mock('./drivers', () => {
  const fake = (driverId: string) => ({
    id: driverId,
    start: async (ctx: { session: { id: string }; emit: (e: AgentEvent) => void }) => {
      const id = ctx.session.id
      emits.set(id, ctx.emit)
      return {
        whisper: async (text: string) => {
          whispers.set(id, [...(whispers.get(id) ?? []), text])
          if (!refusal.gate) return true
          await refusal.gate
          return false
        },
        send: async (text: string) => {
          sends.set(id, [...(sends.get(id) ?? []), text])
          ctx.emit({ type: 'status', status: 'running' })
        },
        interrupt: () => {},
        alive: () => true,
        dispose: async () => {}
      }
    }
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex') } }
})

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let batches: Batches
let away: AwayService
let timeline: BatchTimeline

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-master-away-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  setOrchestrationRegistry(registry)
  away = new AwayService({ getSetting: (k) => store.getSetting(k), setSetting: (k, v) => store.setSetting(k, v), environmentId: 'env-test' })
  registry.away = away
  registry.awayKeyOf = storeWorkspaceKeys(store, 'env-test', () => [])
  timeline = hostBatchTimeline(registry, store)
  timeline.attach()
  // As server/index.ts: the timeline's fact first, then the registry hears the flip.
  away.onChange((_snapshot, change) => {
    if (!change.any) return
    for (const key of registry.masterAwayKeys()) if (change.has(key)) timeline.away(key, away.on(key))
    registry.awayChanged(change)
  })
  batches = new Batches({ registry, store, runGate: async () => ({ ok: true, log: 'stub', ms: 1, exitCode: 0 }), branchOf: async () => 'master' })
  batches.attach()
  setBatches(batches)
  emits.clear()
  sends.clear()
  whispers.clear()
  refusal.gate = null
})
afterEach(async () => {
  cancelMirrors()
  setBatches(null)
  batches.dispose()
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const settle = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms))
const status = (id: string): string | undefined => store.getSession(id)?.status
const emit = (id: string, e: AgentEvent): void => emits.get(id)!(e)
const idle = (id: string): void => emit(id, { type: 'status', status: 'idle' })

/** A pinned master with one child still working, the master watching. */
async function watchingMaster(): Promise<{ master: string; child: string }> {
  const ws = await registry.createWorkspace(root, 'ws')
  const project = await registry.createProject(ws.id, 'P', 'local')
  const master = await registry.create({ cwd: root, provider: 'claude', projectId: project.id, threadType: 'chat', title: 'Master' })
  registry.setMaster(master.id, true)
  await registry.send(master.id, 'open the batch')
  await settle()
  const child = await registry.create({ cwd: root, provider: 'claude', masterId: master.id, title: 'A' })
  await registry.send(child.id, 'work A')
  await settle()
  idle(master.id)
  await settle()
  expect(status(master.id)).toBe('watching')
  return { master: master.id, child: child.id }
}

describe('the night order', () => {
  it("a master's away block carries his goodnight; any other thread's does not", () => {
    expect(awayBlock(true, true)).toContain(AWAY_NIGHT)
    expect(awayBlock(true, true).endsWith('</away>')).toBe(true)
    expect(awayBlock(true)).toBe(AWAY_ON)
    expect(awayBlock(false, true)).not.toContain(AWAY_NIGHT)
    expect(awayMechanics(true, true)).toContain(AWAY_NIGHT)
    expect(awayMechanics(false, true)).not.toContain(AWAY_NIGHT)
  })

  it("a master spawned while away reads it in its prompt, claude's and a codex first message's", async () => {
    const ws = await registry.createWorkspace(root, 'ws')
    const project = await registry.createProject(ws.id, 'P', 'local')
    const master = await registry.create({ cwd: root, provider: 'claude', projectId: project.id, threadType: 'chat', title: 'Master' })
    const plain = await registry.create({ cwd: root, provider: 'codex', projectId: project.id, threadType: 'chat', title: 'Codex' })
    registry.setMaster(master.id, true)
    away.set({ code: true })
    // A codex thread reads the mechanics in its first message once the app bridge is up.
    setAppBridge({ port: 1, scriptPath: '/bridge.mjs', command: 'node', env: {} })
    onTestFinished(() => setAppBridge(null))
    expect(mechanicsFor(registry.get(master.id)!)).toContain(AWAY_NIGHT)
    expect(threadPreamble(registry.get(plain.id)!)).not.toContain(AWAY_NIGHT)
    registry.setMaster(plain.id, true)
    expect(threadPreamble(registry.get(plain.id)!)).toContain(AWAY_NIGHT)
  })
})

describe('Away reaches a watching master', () => {
  it('replaces an existing master’s batch report rule on both live transitions and rollback', async () => {
    const { master } = await watchingMaster()
    for (const quiet of [true, false]) {
      registry.setQuietAway(master, quiet)
      for (const code of [true, false]) {
        const before = sends.get(master)!.length
        away.set({ code })
        await settle()
        const messages = sends.get(master)!.slice(before)
        const block = messages.find((text) => text.includes(`<away state="${code ? 'on' : 'off'}">`))
        expect(block).toBeDefined()
        expect(block!.includes('Do not gather a second list from your batch.')).toBe(quiet)
        expect(block!.includes("your batch's final report gathers every child's")).toBe(!quiet)
        expect(block!.includes('Decisions made while you were away')).toBe(!quiet)
        expect(block!.includes(AWAY_NIGHT)).toBe(code)
      }
    }
  })

  it('turning Away on wakes a watching master at once with the night order and stamps its timeline', async () => {
    const { master, child } = await watchingMaster()
    const before = sends.get(master)?.length ?? 0
    away.set({ code: true })
    await settle()
    // A turn of its own, now, not at its next report.
    expect(status(master)).toBe('running')
    const woke = sends.get(master)!.slice(before)
    expect(woke).toHaveLength(1)
    expect(woke[0]).toContain('<away state="on">')
    expect(woke[0]).toContain(AWAY_NIGHT)
    // The child is no master: it hears the plain block in its running turn.
    expect(sends.get(child)!.at(-1)).toBe(AWAY_ON)
    const page = await timeline.page(master)
    expect(page.entries[0]).toMatchObject({ kind: 'away', on: true })
    expect(page.away).toEqual({ since: page.entries[0].at, until: null })
    // Its next wake does not hear it again.
    idle(master)
    await settle()
    emit(child, { type: 'turn-complete' } as AgentEvent)
    idle(child)
    await settle(80)
    expect(sends.get(master)!.slice(before + 1).some((t) => t.includes('<away state="on">'))).toBe(false)
  })

  it('a running Codex master whose turn could not take the night order hears it as its turn ends, its batch woken then', async () => {
    const ws = await registry.createWorkspace(root, 'ws')
    const project = await registry.createProject(ws.id, 'P', 'local')
    const master = (await registry.create({ cwd: root, provider: 'codex', projectId: project.id, threadType: 'chat', title: 'Master' })).id
    registry.setMaster(master, true)
    await registry.send(master, 'open the batch')
    const child = await registry.create({ cwd: root, provider: 'claude', masterId: master, title: 'A' })
    await registry.send(child.id, 'work A')
    await settle()
    expect(status(master)).toBe('running')
    // The running turn refuses the line (Muse with no turn to steer, a Codex turn that just closed).
    let refuse!: () => void
    refusal.gate = new Promise<void>((r) => (refuse = r))
    const before = sends.get(master)!.length
    away.set({ code: true })
    await settle()
    // Into the live turn as a steer (its whisper), never a send that starts a turn of its own.
    expect(whispers.get(master)?.at(-1)).toContain('<away state="on">')
    expect(sends.get(master)).toHaveLength(before)
    refuse()
    await settle()
    idle(master)
    await settle()
    const woke = sends.get(master)!.slice(before)
    expect(woke).toHaveLength(1)
    expect(woke[0]).toContain(AWAY_NIGHT)
  })

  it('the settle coming before the steer refusal: the refusal itself wakes the watching master with the order', async () => {
    const ws = await registry.createWorkspace(root, 'ws')
    const project = await registry.createProject(ws.id, 'P', 'local')
    const master = (await registry.create({ cwd: root, provider: 'codex', projectId: project.id, threadType: 'chat', title: 'Master' })).id
    registry.setMaster(master, true)
    await registry.send(master, 'open the batch')
    const child = await registry.create({ cwd: root, provider: 'claude', masterId: master, title: 'A' })
    await registry.send(child.id, 'work A')
    await settle()
    let refuse!: () => void
    refusal.gate = new Promise<void>((r) => (refuse = r))
    const before = sends.get(master)!.length
    away.set({ code: true })
    await settle()
    // The turn ends while the steer's reply is still out: nothing wakes it yet.
    idle(master)
    await settle()
    expect(status(master)).toBe('watching')
    expect(sends.get(master)).toHaveLength(before)
    refuse()
    await settle()
    const woke = sends.get(master)!.slice(before)
    expect(woke).toHaveLength(1)
    expect(woke[0]).toContain(AWAY_NIGHT)
  })

  it('a flip of the other kind leaves a code master alone', async () => {
    const { master } = await watchingMaster()
    const before = sends.get(master)?.length ?? 0
    away.set({ work: true })
    await settle()
    expect(status(master)).toBe('watching')
    expect(sends.get(master)?.length ?? 0).toBe(before)
  })

  it('turning Away off holds a fresh-status line for the next wake, and stamps the return', async () => {
    const { master, child } = await watchingMaster()
    away.set({ code: true })
    await settle()
    idle(master)
    await settle()
    expect(status(master)).toBe('watching')
    const before = sends.get(master)!.length
    away.set({ code: false })
    await settle()
    // No turn of its own for the return: the line waits for the next wake.
    expect(status(master)).toBe('watching')
    expect(registry.heldNotices(master)).toContain(STATUS_BACK_LINE)
    emit(child, { type: 'turn-complete' } as AgentEvent)
    idle(child)
    await settle(80)
    const next = sends.get(master)!.slice(before).join('\n')
    expect(next).toContain(STATUS_BACK_LINE)
    expect(next).toContain('<away state="off">')
    const page = await timeline.page(master)
    const flips = page.entries.filter((e) => e.kind === 'away')
    expect(flips.map((e) => e.on)).toEqual([false, true])
    expect(page.away).toEqual({ since: flips[1].at, until: flips[0].at })
  })

  it('gone again before its next wake: the return line is withdrawn and the night stands', async () => {
    const { master } = await watchingMaster()
    away.set({ code: true })
    await settle()
    idle(master)
    await settle()
    away.set({ code: false })
    away.set({ code: true })
    await settle()
    expect(registry.heldNotices(master)).not.toContain(STATUS_BACK_LINE)
  })

  it('a return line the running turn refuses after he left again is not held', async () => {
    const { master } = await watchingMaster()
    away.set({ code: true })
    await settle()
    expect(status(master)).toBe('running')
    let refuse!: () => void
    refusal.gate = new Promise((r) => (refuse = r))
    away.set({ code: false })
    away.set({ code: true })
    refuse()
    await settle()
    expect(registry.heldNotices(master)).not.toContain(STATUS_BACK_LINE)
  })

  it('a running master hears the return line in its turn', async () => {
    const { master } = await watchingMaster()
    away.set({ code: true })
    await settle()
    expect(status(master)).toBe('running')
    away.set({ code: false })
    await settle()
    expect(whispers.get(master) ?? []).toContain(STATUS_BACK_LINE)
  })
})
