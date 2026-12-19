import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DRAIN_MAX_CEILING_MIN, DRAIN_MAX_WINDOW_S, DRAIN_PARKED_SETTING, DRAIN_QUEUED_DETAIL, UPDATER_LIMIT_S, UPDATER_MARGIN_S, drainTimes, readParked, underLimit } from '@shared/updateDrain'
import { openDb, Store } from './db'
import { BootResumer } from './resumeAfterBoot'
import { SessionRegistry } from './sessions'
import { UpdateDrain, type DrainOutcome } from './updateDrain'
import type { DriverCtx, DriverHandle } from './drivers/types'
import type { AgentEvent } from '../../shared/events'

/**
 * The drain (updateDrain.ts) on a real registry and store with a fake claude
 * driver: what a parked thread's row, ledger and harness are, what a send
 * does while the door is closed, and what the next process (a second
 * registry on the same database) makes of the threads the first one left.
 */
const emits = new Map<string, (e: AgentEvent) => void>()
const sends = new Map<string, string[]>()
const disposed: string[] = []

vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx): Promise<DriverHandle> => {
        const id = ctx.session.id
        emits.set(id, ctx.emit)
        return {
          send: async (text: string) => {
            sends.set(id, [...(sends.get(id) ?? []), text])
            ctx.emit({ type: 'status', status: 'running' })
          },
          interrupt: () => {},
          alive: () => true,
          dispose: async () => {
            disposed.push(id)
            // A dying harness's last word: the registry must not take it for the turn's end.
            ctx.emit({ type: 'status', status: 'error' })
          }
        }
      }
    }
  }
}))

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry

const settle = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms))
const status = (id: string): string | undefined => store.getSession(id)?.status

function drainOn(reg: SessionRegistry, over: { windowMs?: number; releaseMs?: number } = {}): UpdateDrain {
  let startedAt = 0
  const drain = new UpdateDrain({
    threads: () => reg.drainThreads(),
    park: (id, jobs) => reg.parkForUpdate(id, jobs, startedAt),
    resume: (id) => reg.resumeParked(id),
    holds: () => [],
    closeAdmission: (closed) => {
      if (closed) startedAt = Date.now()
      reg.closeTurns(closed)
    },
    times: () => ({ windowMs: over.windowMs ?? 5000, ceilingMs: 10_000 }),
    releaseMs: over.releaseMs ?? 60_000,
    tickMs: 20
  })
  reg.onCallEnded = (id) => drain.callEnded(id)
  return drain
}

async function running(text: string): Promise<string> {
  const s = await registry.create({ cwd: root, provider: 'claude' })
  await registry.send(s.id, text)
  await settle()
  return s.id
}
const call = (id: string, callId: string, name: string): void => emits.get(id)!({ type: 'tool-call', callId, name, input: {} })
const result = (id: string, callId: string): void => emits.get(id)!({ type: 'tool-result', callId, output: 'ok', isError: false })

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-drain-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  emits.clear()
  sends.clear()
  disposed.length = 0
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

describe('a thread parked for an update', () => {
  it('is parked at the end of its call: harness down, row still running, in the restart ledger, on record', async () => {
    const id = await running('build it')
    call(id, 'c1', 'Bash')
    const drain = drainOn(registry)
    let out: DrainOutcome | null = null
    void drain.begin('v1.0.541').then((o) => (out = o))
    await settle()
    // Inside a command: left alone.
    expect(disposed).toEqual([])
    expect(out).toBeNull()
    result(id, 'c1')
    await settle(80)
    expect(disposed).toEqual([id])
    expect(out).toMatchObject({ why: 'clear', parked: [id], cut: [] })
    // The dead harness's last word changed nothing: the row waits as it stood.
    expect(status(id)).toBe('running')
    expect(store.listResumeAfterBoot().map((r) => r.sessionId)).toEqual([id])
    expect(readParked(store.getSetting(DRAIN_PARKED_SETTING))?.threads).toEqual({ [id]: [] })
    // Neither the liveness sweep nor a late "the harness is gone" reads it as a crash.
    expect(registry.sweepLiveness(0, Date.now() + 60_000)).toEqual([])
    expect(registry.settleGoneHarness(id)).toBe(false)
    expect(status(id)).toBe('running')
    drain.dispose()
  })

  it('the next boot brings it back with the line that says it was parked, once', async () => {
    const id = await running('build it')
    call(id, 'c1', 'mcp__orchestrator__wait_for_agent')
    const drain = drainOn(registry)
    await drain.begin()
    expect(status(id)).toBe('running')
    drain.dispose()
    // The restart: the shutdown stamps the ledger, and a new process opens the same database.
    registry.recordForResume()
    await registry.close()
    const next = new SessionRegistry(store)
    try {
      sends.clear()
      const result = await new BootResumer({ store, registry: next, gapMs: 0 }).run()
      expect(result.resumed).toEqual([id])
      const nudge = sends.get(id)!.at(-1)!
      expect(nudge).toContain('<host-restarted>')
      expect(nudge).toContain('Docket updated on this computer at ')
      expect(nudge).toContain('Your turn was parked for it between two steps, so no command of yours was cut')
      // The cut turn's words are not used for it.
      expect(nudge).not.toContain('died with the harness')
      expect(status(id)).toBe('running')
      // The record is spent: a later restart tells it as any cut turn.
      expect(store.getSetting(DRAIN_PARKED_SETTING)).toBeNull()
    } finally {
      await next.close()
    }
  })

  it('a thread the restart cut inside a command still gets the cut turn\'s line', async () => {
    const id = await running('build it')
    call(id, 'c1', 'Bash')
    const drain = drainOn(registry, { windowMs: 60 })
    const out = await drain.begin()
    expect(out).toMatchObject({ why: 'window', parked: [], cut: [id] })
    drain.dispose()
    registry.recordForResume()
    await registry.close()
    const next = new SessionRegistry(store)
    try {
      sends.clear()
      await new BootResumer({ store, registry: next, gapMs: 0 }).run()
      expect(sends.get(id)!.at(-1)).toContain('The host restarted during your turn')
    } finally {
      await next.close()
    }
  })

  it('goes on in the same process, told the update was called off, when no restart comes', async () => {
    const id = await running('build it')
    call(id, 'c1', 'wait_for_agent')
    const drain = drainOn(registry, { releaseMs: 60 })
    await drain.begin()
    expect(disposed).toEqual([id])
    sends.clear()
    await settle(200)
    expect(drain.active).toBe(false)
    expect(sends.get(id)!.at(-1)).toContain('An update of Docket on this computer was called off')
    expect(status(id)).toBe('running')
    expect(store.getSetting(DRAIN_PARKED_SETTING)).toBeNull()
    expect(registry.scheduler.closed).toBe(false)
  })
})

describe('a message into a parked thread', () => {
  it('waits in its queue while the door is shut: no harness boots for it, and the parked record stands', async () => {
    const id = await running('build it')
    call(id, 'c1', 'wait_for_agent')
    const drain = drainOn(registry)
    await drain.begin()
    expect(disposed).toEqual([id])
    sends.clear()
    // A batch report into the parked master while the update is about to restart the host.
    expect(await registry.send(id, '<batch-report>done</batch-report>')).toBe('queued')
    await settle()
    expect(sends.size).toBe(0)
    expect(status(id)).toBe('running')
    expect(registry.queueList(id).map((q) => q.text)).toEqual(['<batch-report>done</batch-report>'])
    expect(store.listResumeAfterBoot().map((r) => r.sessionId)).toEqual([id])
    drain.dispose()
  })
})

describe('the door to new turns while an update drains', () => {
  it('holds a send that would open a turn, says why on its row, and starts it when the door opens', async () => {
    const idle = await running('first')
    emits.get(idle)!({ type: 'status', status: 'idle' })
    const fresh = await registry.create({ cwd: root, provider: 'claude' })
    await settle()
    registry.closeTurns(true)
    sends.clear()
    await registry.send(idle, 'second')
    await registry.send(fresh.id, 'hello')
    await settle()
    expect(status(idle)).toBe('queued')
    expect(status(fresh.id)).toBe('queued')
    expect(sends.size).toBe(0)
    expect(registry.get(idle)?.statusDetail).toBe(DRAIN_QUEUED_DETAIL)
    // The words are kept on disk, so the restart starts them too.
    expect(store.owedStart(idle)).toMatchObject({ input: { text: 'second' } })
    registry.closeTurns(false)
    await settle(120)
    expect(sends.get(idle)?.at(-1)).toContain('second')
    expect(sends.get(fresh.id)?.at(-1)).toContain('hello')
  })

  it('lets a message into a turn already open go in', async () => {
    const id = await running('first')
    registry.closeTurns(true)
    await registry.send(id, 'and also this')
    await settle()
    expect(status(id)).toBe('running')
    expect(sends.get(id)).toHaveLength(2)
    registry.closeTurns(false)
  })
})

describe('the settings', () => {
  it('default to five minutes and twenty, take his numbers, and never set the ceiling under the window', () => {
    expect(drainTimes(() => null)).toEqual({ windowMs: 300_000, ceilingMs: 1_200_000 })
    expect(drainTimes((k) => (k.endsWith('windowSeconds') ? '90' : '5'))).toEqual({ windowMs: 90_000, ceilingMs: 300_000 })
    expect(drainTimes((k) => (k.endsWith('windowSeconds') ? '600' : '1'))).toEqual({ windowMs: 600_000, ceilingMs: 600_000 })
    expect(drainTimes((k) => (k.endsWith('windowSeconds') ? '0' : null))).toMatchObject({ windowMs: 0 })
    expect(drainTimes(() => 'soon')).toEqual({ windowMs: 300_000, ceilingMs: 1_200_000 })
  })

  it('keep the window and the ceiling under the updater\'s limit, so the line never promises past the restart', () => {
    // His numbers past the caps: the window stops at 20 minutes, the ceiling at 24 (box-update waits 25).
    expect(drainTimes((k) => (k.endsWith('windowSeconds') ? '3600' : '180'))).toEqual({ windowMs: DRAIN_MAX_WINDOW_S * 1000, ceilingMs: DRAIN_MAX_CEILING_MIN * 60_000 })
    expect(DRAIN_MAX_CEILING_MIN * 60 + UPDATER_MARGIN_S).toBe(UPDATER_LIMIT_S)
    // An updater that names a shorter wait (its third line) caps both, less the margin.
    expect(underLimit({ windowMs: 300_000, ceilingMs: 1_200_000 }, 300)).toEqual({ windowMs: 240_000, ceilingMs: 240_000 })
    expect(underLimit({ windowMs: 300_000, ceilingMs: 1_200_000 }, UPDATER_LIMIT_S)).toEqual({ windowMs: 300_000, ceilingMs: 1_200_000 })
    expect(underLimit({ windowMs: 300_000, ceilingMs: 1_200_000 }, null)).toEqual({ windowMs: 300_000, ceilingMs: 1_200_000 })
  })
})
