import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { SessionRegistry, phaseLine, sleepSpan } from './sessions'
import type { DriverCtx } from './drivers/types'
import type { AgentEvent, Attachment, SessionMeta } from '../../shared/events'

/**
 * A harness that takes effort and speed with each turn (`liveTune`, Codex since 6.3 Astra): a change boots nothing and
 * the next turn reads the row; one that takes them at spawn (Claude) boots again. Also the sweep's hold for a
 * background exec session, the model's own sleep as the row's busy line, and a sound stamped `audio` at send.
 */
const { emits, metas, held, sent, fakeDriver } = vi.hoisted(() => {
  const emits = new Map<string, (e: AgentEvent) => void>()
  const metas = new Map<string, () => SessionMeta | null>()
  /** Threads whose harness holds a background exec session (DriverHandle.holdsHarness). */
  const held = new Set<string>()
  const sent: { id: string; attachments?: Attachment[] }[] = []
  let nextPid = 1000
  const fakeDriver = (id: string, liveTune?: boolean) => ({
    id,
    liveTune,
    start: async (ctx: DriverCtx) => {
      const sid = ctx.session.id
      emits.set(sid, ctx.emit)
      if (ctx.meta) metas.set(sid, ctx.meta)
      const pid = (nextPid += 10)
      return {
        send: async (_text: string, attachments?: Attachment[]) => {
          sent.push({ id: sid, attachments })
          ctx.emit({ type: 'status', status: 'running' })
        },
        alive: () => true,
        quiet: () => true,
        holdsHarness: () => held.has(sid),
        interrupt: () => {},
        pid: () => pid,
        dispose: async () => {}
      }
    }
  })
  return { emits, metas, held, sent, fakeDriver }
})
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: { claude: fakeDriver('claude'), codex: fakeDriver('codex', true) }
}))

let root: string
let db: ReturnType<typeof openDb>
let registry: SessionRegistry
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-live-tune-'))
  db = openDb(join(root, 'test.db'))
  registry = new SessionRegistry(new Store(db))
  registry.idleScan = async () => ({ listeners: [], parents: new Map(), args: new Map() })
  emits.clear()
  metas.clear()
  held.clear()
  sent.length = 0
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20))

/** A thread whose harness ran one turn and settled idle. */
async function ran(provider: 'claude' | 'codex'): Promise<string> {
  const s = await registry.create({ cwd: root, provider, ...(provider === 'codex' ? { model: 'gpt-6.2-sol' } : {}) })
  await registry.send(s.id, 'go')
  await settle()
  emits.get(s.id)!({ type: 'status', status: 'idle' })
  await settle()
  return s.id
}

describe('effort and speed on a harness that takes them per turn', () => {
  it('a new effort with a message keeps the same process; the driver reads it from the row', async () => {
    const id = await ran('codex')
    const pid = registry.harnessPid(id)
    await registry.send(id, 'harder', { reasoning: 'high' })
    await settle()
    expect(registry.harnessPid(id)).toBe(pid)
    expect(metas.get(id)?.()?.reasoning).toBe('high')
  })

  it('a speed change keeps the same process too', async () => {
    const id = await ran('codex')
    const pid = registry.harnessPid(id)
    await registry.tune(id, { fast: true })
    await registry.send(id, 'faster')
    await settle()
    expect(registry.harnessPid(id)).toBe(pid)
    expect(metas.get(id)?.()?.fast).toBe(true)
  })

  it('a model change still boots a fresh one', async () => {
    const id = await ran('codex')
    const pid = registry.harnessPid(id)
    await registry.send(id, 'other model', { model: 'gpt-6.1-sol' })
    await settle()
    expect(registry.harnessPid(id)).not.toBe(pid)
  })

  it('a large-window thread moved to a model with none takes that model\'s window and boots again', async () => {
    const s = await registry.create({ cwd: root, provider: 'codex', model: 'gpt-6.3-astra', context1m: true })
    expect(s.context1m).toBe(true)
    await registry.send(s.id, 'go')
    await settle()
    emits.get(s.id)!({ type: 'status', status: 'idle' })
    await settle()
    const pid = registry.harnessPid(s.id)
    await registry.send(s.id, 'other model', { model: 'gpt-6.2-sol' })
    await settle()
    expect(registry.harnessPid(s.id)).not.toBe(pid)
    expect(metas.get(s.id)?.()).toMatchObject({ model: 'gpt-6.2-sol', context1m: false })
  })

  it('a harness that takes effort at spawn boots again for it', async () => {
    const id = await ran('claude')
    const pid = registry.harnessPid(id)
    await registry.send(id, 'harder', { reasoning: 'max' })
    await settle()
    expect(registry.harnessPid(id)).not.toBe(pid)
  })
})

it('the sweep leaves a harness that holds a background exec session, and frees it once that ends', async () => {
  const id = await ran('codex')
  held.add(id)
  const later = Date.now() + 60 * 60_000
  expect(await registry.sweepIdle(later)).toEqual([])
  held.delete(id)
  expect(await registry.sweepIdle(later)).toEqual([id])
})

it('a thread whose command still runs after its turn is not moved to another computer: the move would kill it', async () => {
  const id = await ran('codex')
  expect(registry.moveBlocker(id)).toBeNull()
  held.add(id)
  expect(registry.moveBlocker(id)).toBe('the thread still runs a command; wait for it to end')
  held.delete(id)
  expect(registry.moveBlocker(id)).toBeNull()
  // A thread at work answers for itself, in its own words, never as a command.
  await registry.send(id, 'again')
  expect(registry.moveBlocker(id)).toMatch(/is working/)
})

describe("the model's own sleep", () => {
  it('reads "Waiting 30m" with its start and end, never quiet', async () => {
    const s = await registry.create({ cwd: root, provider: 'codex', model: 'gpt-6.2-sol' })
    await registry.send(s.id, 'go')
    await settle()
    const before = Date.now()
    emits.get(s.id)!({ type: 'phase', phase: 'sleeping', sleepMs: 30 * 60_000 })
    await settle()
    const busy = registry.get(s.id)?.busyWith
    expect(busy?.line).toBe('Waiting 30m')
    expect(busy?.since).toBeGreaterThanOrEqual(before)
    expect(busy?.until).toBe(busy!.since! + 30 * 60_000)
    expect(busy?.quietSince).toBeUndefined()
    emits.get(s.id)!({ type: 'phase', phase: null })
    await settle()
    expect(registry.get(s.id)?.busyWith?.until).toBeUndefined()
  })

  it('its length in words', () => {
    expect(sleepSpan(45_000)).toBe('45s')
    expect(sleepSpan(30 * 60_000)).toBe('30m')
    expect(sleepSpan(2 * 3_600_000)).toBe('2h')
    expect(sleepSpan(90 * 60_000)).toBe('1h 30m')
    expect(phaseLine({ type: 'phase', phase: 'sleeping' })).toBe('Waiting')
  })
})

it('a sound a window sent as a file reaches the driver, and its row, as audio', async () => {
  const id = await ran('codex')
  const memo: Attachment = { path: '/tmp/memo.m4a', name: 'memo.m4a', kind: 'file', mime: 'audio/mp4' }
  const doc: Attachment = { path: '/tmp/a.pdf', name: 'a.pdf', kind: 'file', mime: 'application/pdf' }
  await registry.send(id, 'listen', { attachments: [memo, doc] })
  await settle()
  expect(sent.at(-1)?.attachments?.map((a) => a.kind)).toEqual(['audio', 'file'])
})
