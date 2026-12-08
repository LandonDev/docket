import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import { cancelMirrors } from './mirror'
import type { DriverCtx, DriverHandle } from './drivers/types'
import type { AgentEvent } from '../../shared/events'

/**
 * Stop with a steer waiting (lane B2): the harness drops the steer with the
 * turn and the host sends it again as one fresh turn, and a second press
 * never reaches the turn after the stop (reports/0ZpYEARoPO6d.md §2.4).
 */
const emits = new Map<string, (e: AgentEvent) => void>()
const sends = new Map<string, { text: string; steerId?: string }[]>()
const interrupts = new Map<string, number>()
/** What the fake harness's interruptHeld cancels: every steer it was handed and has not read. */
const unread = new Map<string, Set<string>>()
/** Set: the fake harness's cancel receipt waits for it (a stop that settles first). */
let receipt: Promise<void> | null = null
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx): Promise<DriverHandle> => {
        const id = ctx.session.id
        emits.set(id, ctx.emit)
        const bump = (): void => void interrupts.set(id, (interrupts.get(id) ?? 0) + 1)
        return {
          confirmsSteers: true,
          send: async (text, _attachments, opts) => {
            sends.set(id, [...(sends.get(id) ?? []), { text, steerId: opts?.steerId }])
            if (opts?.steerId) unread.set(id, new Set([...(unread.get(id) ?? []), opts.steerId]))
            ctx.emit({ type: 'status', status: 'running' })
          },
          interrupt: bump,
          interruptHeld: async () => {
            bump()
            if (receipt) await receipt
            const cancelled = [...(unread.get(id) ?? [])]
            unread.delete(id)
            return cancelled
          },
          alive: () => true,
          dispose: async () => {}
        }
      }
    }
  }
}))

let root: string
let db: ReturnType<typeof openDb>
let registry: SessionRegistry
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-stop-steer-'))
  db = openDb(join(root, 'test.db'))
  registry = new SessionRegistry(new Store(db))
  emits.clear()
  sends.clear()
  interrupts.clear()
  unread.clear()
  receipt = null
})
afterEach(async () => {
  cancelMirrors()
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const settle = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms))
const emit = (id: string, e: AgentEvent): void => emits.get(id)!(e)
const HIM = { kind: 'key', keyId: 'K', owner: true } as const
const PERSON = { person: true }
const userRows = (id: string): string[] =>
  registry.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'user-text' ? [r.event.text] : []))
const steerStates = (id: string): string[] =>
  registry.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'steer' ? [r.event.state] : []))

async function busy(): Promise<string> {
  const s = await registry.create({ cwd: root, provider: 'claude' })
  await registry.send(s.id, 'go')
  await settle()
  return s.id
}

/** The harness ends the stopped turn the way the CLI does. */
function stoppedSettle(id: string): void {
  emit(id, { type: 'error', message: 'turn ended: error_during_execution' })
  emit(id, { type: 'status', status: 'idle' })
}

describe('Stop with a steer waiting', () => {
  it('cancels the steer in the harness and sends it once as a fresh turn, no second user row', async () => {
    const id = await busy()
    expect(registry.queueAdd(id, 'What is taking so long?', { steer: true, by: HIM }).kind).toBe('steered')
    await settle()
    await registry.interrupt(id, PERSON)
    stoppedSettle(id)
    await settle()
    const turns = sends.get(id)!
    expect(turns).toHaveLength(3)
    expect(turns[2].text).toBe('What is taking so long?')
    expect(turns[2].steerId).toBe(turns[1].steerId)
    expect(userRows(id)).toEqual(['go', 'What is taking so long?'])
    expect(steerStates(id)).toEqual(['sent', 'queued', 'sent'])
    const stop = registry.eventsAfter(id, 0).find((r) => r.event.type === 'error')
    expect(stop?.event).toMatchObject({ stopped: true })
  })

  it('a second press, while the stop ends or just after, never reaches the turn that answers', async () => {
    const id = await busy()
    registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
    await settle()
    await registry.interrupt(id, PERSON)
    await registry.interrupt(id, PERSON)
    expect(interrupts.get(id)).toBe(1)
    stoppedSettle(id)
    await settle()
    await registry.interrupt(id, PERSON)
    expect(interrupts.get(id)).toBe(1)
    expect(registry.get(id)?.status).toBe('running')
  })

  it('a steer the model read and answered is not sent again', async () => {
    const id = await busy()
    registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
    await settle()
    const steerId = sends.get(id)![1].steerId!
    emit(id, { type: 'steer', steerId, state: 'received', how: 'in-turn' })
    emit(id, { type: 'assistant-text', text: 'Building, two minutes.', delta: false })
    await registry.interrupt(id, PERSON)
    stoppedSettle(id)
    await settle()
    expect(sends.get(id)).toHaveLength(2)
  })
})

describe('Stop with no steer waiting', () => {
  it('ends the turn as before, nothing sent after it', async () => {
    const id = await busy()
    await registry.interrupt(id, PERSON)
    stoppedSettle(id)
    await settle()
    expect(interrupts.get(id)).toBe(1)
    expect(sends.get(id)).toHaveLength(1)
    expect(registry.get(id)?.status).toBe('idle')
  })
})

describe('/compact into a busy thread', () => {
  it('queues as the command, never steers, and runs alone when the turn ends; the held lines wait for the message after', async () => {
    const id = await busy()
    expect(registry.queueAdd(id, '/compact', { steer: true, by: HIM }).kind).toBe('queued')
    expect(registry.queueAdd(id, 'then this', { by: HIM }).kind).toBe('queued')
    emit(id, { type: 'status', status: 'waiting', detail: 'awaiting approval' })
    registry.whisper(id, '<notes-reminder reason="context"/>')
    // Send now on the queued command while the turn runs leaves it queued.
    emit(id, { type: 'status', status: 'running' })
    await registry.queueSteer(id, registry.queueList(id)[0].id)
    expect(registry.queueList(id).map((m) => m.text)).toEqual(['/compact', 'then this'])
    emit(id, { type: 'status', status: 'idle' })
    await settle()
    expect(sends.get(id)!.map((s) => s.text)).toEqual(['go', '/compact'])
    emit(id, { type: 'status', status: 'idle' })
    await settle()
    const last = sends.get(id)![2].text
    expect(last.startsWith('<notes-reminder')).toBe(true)
    expect(last.endsWith('then this')).toBe(true)
  })
})

describe('Stop and the queue', () => {
  it('a steer sent through Send now is answered after a Stop too, its files with it', async () => {
    const id = await busy()
    const queued = registry.queueAdd(id, 'look at this', { by: HIM, attachments: [{ path: '/tmp/a.png', name: 'a.png', kind: 'image' }] })
    expect(queued.kind).toBe('queued')
    await registry.queueSteer(id, registry.queueList(id)[0].id)
    await settle()
    await registry.interrupt(id, PERSON)
    stoppedSettle(id)
    await settle()
    const turns = sends.get(id)!
    expect(turns).toHaveLength(3)
    expect(turns[2].steerId).toBe(turns[1].steerId)
    expect(userRows(id)).toEqual(['go', 'look at this'])
  })

  it('held steers go back first and in order, even when the stop settles before the receipt', async () => {
    const id = await busy()
    registry.queueAdd(id, 'first', { steer: true, by: HIM })
    registry.queueAdd(id, 'second', { steer: true, by: HIM })
    await settle()
    expect(registry.queueAdd(id, 'older', { by: HIM }).kind).toBe('queued')
    let land = (): void => {}
    receipt = new Promise((r) => (land = r))
    const stopping = registry.interrupt(id, PERSON)
    stoppedSettle(id)
    await settle()
    expect(sends.get(id)).toHaveLength(3)
    land()
    await stopping
    await settle()
    emit(id, { type: 'status', status: 'idle' })
    await settle()
    emit(id, { type: 'status', status: 'idle' })
    await settle()
    expect(sends.get(id)!.slice(3).map((t) => t.text)).toEqual(['first', 'second', 'older'])
  })

  it('a Stop that is not his (archive, a master) ends the turn, cancels the steer in the harness and says so', async () => {
    const id = await busy()
    registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
    await settle()
    await registry.interrupt(id)
    stoppedSettle(id)
    await settle()
    expect(sends.get(id)).toHaveLength(2)
    expect(unread.get(id)).toBeUndefined()
    expect(steerStates(id)).toEqual(['sent', 'failed'])
  })

  it('a steer sent while the Stop waits on its receipt waits in the queue, behind the held one', async () => {
    const id = await busy()
    registry.queueAdd(id, 'first', { steer: true, by: HIM })
    await settle()
    let land = (): void => {}
    receipt = new Promise((r) => (land = r))
    const stopping = registry.interrupt(id, PERSON)
    expect(registry.queueAdd(id, 'second', { steer: true, by: HIM }).kind).toBe('queued')
    stoppedSettle(id)
    land()
    await stopping
    await settle()
    emit(id, { type: 'status', status: 'idle' })
    await settle()
    expect(sends.get(id)!.slice(2).map((t) => t.text)).toEqual(['first', 'second'])
  })

  it('a receipt later than the wait is still applied: the steer goes', async () => {
    const id = await busy()
    registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
    await settle()
    let land = (): void => {}
    receipt = new Promise((r) => (land = r))
    const stopping = registry.interrupt(id, PERSON)
    stoppedSettle(id)
    await stopping
    expect(sends.get(id)).toHaveLength(2)
    land()
    await settle()
    expect(sends.get(id)!.at(-1)!.text).toBe('Status?')
  }, 10_000)

  it('Send now never jumps a /compact waiting ahead of it', async () => {
    const id = await busy()
    registry.queueAdd(id, '/compact', { by: HIM })
    registry.queueAdd(id, 'then this', { by: HIM })
    await registry.queueSteer(id, registry.queueList(id)[1].id)
    expect(registry.queueList(id).map((m) => m.text)).toEqual(['/compact', 'then this'])
  })

  it('a message never steers past a /compact waiting in the queue', async () => {
    const id = await busy()
    registry.queueAdd(id, '/compact', { by: HIM })
    expect(registry.queueAdd(id, 'then this', { steer: true, by: HIM }).kind).toBe('queued')
    expect(registry.queueList(id).map((m) => m.text)).toEqual(['/compact', 'then this'])
  })

  it('Send now leaves a queued /compact alone while the turn waits on him', async () => {
    const id = await busy()
    registry.queueAdd(id, '/compact', { by: HIM })
    emit(id, { type: 'status', status: 'waiting', detail: 'awaiting approval' })
    await registry.queueSteer(id, registry.queueList(id)[0].id)
    expect(registry.queueList(id).map((m) => m.text)).toEqual(['/compact'])
    expect(sends.get(id)).toHaveLength(1)
  })
})

describe('/compact queued behind a turn that ends into a watch', () => {
  it('runs as the turn ends watching, alone, and the thread goes back to watching with nothing else sent', async () => {
    const id = await busy()
    expect(registry.queueAdd(id, '/compact', { by: HIM }).kind).toBe('queued')
    // The turn ends with a command still running in the background: the harness watches it.
    emit(id, { type: 'background-tasks', tasks: ['npm test'], items: [{ id: 't1', label: 'npm test', kind: 'shell', startedAt: 1 }] } as AgentEvent)
    emit(id, { type: 'status', status: 'watching' })
    await settle()
    expect(sends.get(id)!.map((s) => s.text)).toEqual(['go', '/compact'])
    expect(registry.queueList(id)).toEqual([])
    // The compaction's turn ends into the same watch: nothing more goes in, and the watch's own wake is the next turn.
    emit(id, { type: 'status', status: 'watching' })
    await settle()
    expect(sends.get(id)!.map((s) => s.text)).toEqual(['go', '/compact'])
    expect(registry.get(id)?.status).toBe('watching')
  })

  it('queued first, it runs ahead of a message that waited before it, even when the turn settles at once', async () => {
    const id = await busy()
    registry.queueAdd(id, 'older words', { by: HIM })
    registry.queueAdd(id, '/compact', { by: HIM }, true)
    emit(id, { type: 'status', status: 'watching' })
    await settle()
    expect(sends.get(id)!.map((s) => s.text)).toEqual(['go', '/compact'])
    expect(registry.queueList(id).map((m) => m.text)).toEqual(['older words'])
  })
})

describe('Compact, then send', () => {
  it('Compact, then send on a settled thread: the command starts, and the message never steers into its turn', async () => {
    const id = await busy()
    emit(id, { type: 'status', status: 'idle' })
    await settle()
    registry.queueAdd(id, '/compact', { by: HIM })
    await settle()
    expect(sends.get(id)!.map((s) => s.text)).toEqual(['go', '/compact'])
    expect(registry.queueAdd(id, 'then this', { steer: true, by: HIM }).kind).toBe('queued')
    emit(id, { type: 'status', status: 'idle' })
    await settle()
    expect(sends.get(id)!.at(-1)!.text).toBe('then this')
  })

  it('a /compact queued on a failed thread starts', async () => {
    const id = await busy()
    emit(id, { type: 'status', status: 'error' })
    registry.queueAdd(id, '/compact', { by: HIM })
    await settle()
    expect(sends.get(id)!.at(-1)!.text).toBe('/compact')
  })
})

it('Send now waits while a released /compact runs', async () => {
  const id = await busy()
  emit(id, { type: 'status', status: 'idle' })
  await settle()
  registry.queueAdd(id, '/compact', { by: HIM })
  registry.queueAdd(id, 'then this', { by: HIM })
  await settle()
  await registry.queueSteer(id, registry.queueList(id)[0].id)
  expect(registry.queueList(id).map((m) => m.text)).toEqual(['then this'])
  expect(sends.get(id)!.at(-1)!.text).toBe('/compact')
})

it('a compaction the harness refuses is said, and the message behind it goes', async () => {
  const id = await busy()
  emit(id, { type: 'status', status: 'idle' })
  await settle()
  const handle = await (registry as unknown as { handleFor: (id: string) => Promise<{ send: (...a: unknown[]) => Promise<void> }> }).handleFor(id)
  const real = handle.send
  handle.send = async (...a: unknown[]) => {
    if (a[0] === '/compact') throw new Error('nothing to compact')
    return real(...a)
  }
  registry.queueAdd(id, '/compact', { by: HIM })
  registry.queueAdd(id, 'then this', { by: HIM })
  await settle()
  expect(sends.get(id)!.at(-1)!.text).toBe('then this')
  expect(registry.eventsAfter(id, 0).some((r) => r.event.type === 'error' && /compaction did not start/.test(r.event.message))).toBe(true)
})

it('a message that arrives after its compaction failed still goes', async () => {
  const id = await busy()
  emit(id, { type: 'status', status: 'idle' })
  await settle()
  registry.queueAdd(id, '/compact', { by: HIM })
  await settle()
  emit(id, { type: 'status', status: 'error' })
  await settle()
  registry.queueAdd(id, 'then this', { by: HIM })
  await settle()
  expect(sends.get(id)!.at(-1)!.text).toBe('then this')
})

it("his Stop on a subagent's own view answers that subagent's steer", async () => {
  const id = await busy()
  const kid = await registry.create({ cwd: root, provider: 'claude', parentId: id })
  await registry.send(kid.id, 'work')
  await settle()
  registry.queueAdd(kid.id, 'Status?', { steer: true, by: HIM })
  await settle()
  await registry.stopRun(kid.id, PERSON)
  stoppedSettle(kid.id)
  await settle()
  expect(sends.get(kid.id)!.at(-1)!.text).toBe('Status?')
  expect(sends.get(kid.id)).toHaveLength(3)
})

it('a stopped turn that settles as an error still sends the steer it held', async () => {
  const id = await busy()
  registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
  await settle()
  await registry.interrupt(id, PERSON)
  emit(id, { type: 'error', message: 'turn ended: stream died' })
  emit(id, { type: 'status', status: 'error' })
  await settle()
  expect(sends.get(id)!.at(-1)!.text).toBe('Status?')
})

it('a refused compaction settles the row, so a message queued afterwards goes', async () => {
  const id = await busy()
  emit(id, { type: 'status', status: 'idle' })
  await settle()
  const handle = await (registry as unknown as { handleFor: (id: string) => Promise<{ send: (...a: unknown[]) => Promise<void> }> }).handleFor(id)
  const real = handle.send
  handle.send = async (...a: unknown[]) => {
    if (a[0] === '/compact') throw new Error('nothing to compact')
    return real(...a)
  }
  registry.queueAdd(id, '/compact', { by: HIM })
  await settle()
  registry.queueAdd(id, 'then this', { by: HIM })
  await settle()
  expect(sends.get(id)!.at(-1)!.text).toBe('then this')
})

describe('after the review cap', () => {
  it('a steer still on its way to the harness when he stops is answered too', async () => {
    const id = await busy()
    registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
    await registry.interrupt(id, PERSON)
    stoppedSettle(id)
    await settle()
    expect(sends.get(id)!.map((t) => t.text).slice(-1)).toEqual(['Status?'])
    expect(sends.get(id)).toHaveLength(3)
  })

  it('a steer two receipts cancel goes back once', async () => {
    const id = await busy()
    registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
    await settle()
    const sid = sends.get(id)![1].steerId!
    const apply = (registry as unknown as { applyReceipt: (id: string, unread: unknown[], cancelled: string[]) => void }).applyReceipt.bind(registry)
    const held = [{ id: sid, state: 'sent', text: 'Status?' }]
    apply(id, held, [sid])
    apply(id, held, [sid])
    expect(registry.queueList(id).filter((m) => m.steerId === sid)).toHaveLength(1)
  })

  it('a Stop that is not his never waits on the harness', async () => {
    const id = await busy()
    registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
    await settle()
    receipt = new Promise(() => {})
    const t0 = Date.now()
    await registry.interrupt(id)
    expect(Date.now() - t0).toBeLessThan(500)
  })
})

it('Stop with a steer waiting behind a shell command moves the command aside and stops nothing', async () => {
  const id = await busy()
  const handle = await (registry as unknown as { handleFor: (id: string) => Promise<{ backgroundCall?: (c: string) => Promise<boolean> }> }).handleFor(id)
  const moved: string[] = []
  handle.backgroundCall = async (callId) => {
    moved.push(callId)
    return true
  }
  emit(id, { type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'make build' } })
  // Ten seconds in: past the floor, a task the harness can move.
  const open = (registry as unknown as { callsInFlight: { open: Map<string, Map<string, { startedAt: number }>> } }).callsInFlight.open
  open.get(id)!.get('c1')!.startedAt -= 10_000
  registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
  await settle()
  const before = interrupts.get(id) ?? 0
  await registry.interrupt(id, PERSON)
  expect(moved).toContain('c1')
  expect(interrupts.get(id) ?? 0).toBe(before)
  expect(registry.get(id)?.status).toBe('running')
})

it('Stop with a steer behind a command too young to move leaves it to the steer\'s own timer and stops nothing', async () => {
  const id = await busy()
  const handle = await (registry as unknown as { handleFor: (id: string) => Promise<{ backgroundCall?: (c: string) => Promise<boolean> }> }).handleFor(id)
  handle.backgroundCall = async () => true
  emit(id, { type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'make build' } })
  registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
  await settle()
  const before = interrupts.get(id) ?? 0
  await registry.interrupt(id, PERSON)
  expect(interrupts.get(id) ?? 0).toBe(before)
  expect((registry as unknown as { steerMoveTimers: Map<string, unknown> }).steerMoveTimers.has(id)).toBe(true)
})

it('Stop while the model has read the steer and not yet answered lets it answer; once it has, a Stop stops', async () => {
  const id = await busy()
  registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
  await settle()
  emit(id, { type: 'steer', steerId: sends.get(id)![1].steerId!, state: 'received', how: 'in-turn' })
  const before = interrupts.get(id) ?? 0
  await registry.interrupt(id, PERSON)
  expect(interrupts.get(id) ?? 0).toBe(before)
  emit(id, { type: 'assistant-text', text: 'Building.', delta: false })
  await registry.interrupt(id, PERSON)
  expect(interrupts.get(id)).toBe(before + 1)
})

it('a second press a moment later stops a turn still answering his steer', async () => {
  const id = await busy()
  registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
  await settle()
  emit(id, { type: 'steer', steerId: sends.get(id)![1].steerId!, state: 'received', how: 'in-turn' })
  const before = interrupts.get(id) ?? 0
  await registry.interrupt(id, PERSON)
  expect(interrupts.get(id) ?? 0).toBe(before)
  await registry.interrupt(id, PERSON)
  expect(interrupts.get(id)).toBe(before + 1)
})

describe('Sol round 6', () => {
  type Reg = {
    handleFor: (id: string) => Promise<{ backgroundCall?: (c: string) => Promise<boolean> }>
    callsInFlight: { open: Map<string, Map<string, { startedAt: number }>> }
    applyReceipt: (id: string, unread: unknown[], cancelled: string[]) => void
  }
  const reg = (): Reg => registry as unknown as Reg

  it('a steer sent again once is never sent again, whatever receipt comes later', async () => {
    const id = await busy()
    registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
    await settle()
    const sid = sends.get(id)![1].steerId!
    const held = [{ id: sid, state: 'sent', text: 'Status?' }]
    reg().applyReceipt(id, held, [sid])
    emit(id, { type: 'status', status: 'idle' })
    await settle()
    reg().applyReceipt(id, held, [sid])
    emit(id, { type: 'status', status: 'idle' })
    await settle()
    expect(sends.get(id)!.filter((t) => t.steerId === sid)).toHaveLength(2)
  })

  it('a move that answers after the stop settled still lets the queue go', async () => {
    const id = await busy()
    const handle = await reg().handleFor(id)
    let land = (): void => {}
    const gate = new Promise<void>((r) => (land = r))
    handle.backgroundCall = async () => {
      await gate
      return true
    }
    emit(id, { type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'make build' } })
    reg().callsInFlight.open.get(id)!.get('c1')!.startedAt -= 10_000
    registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
    await settle()
    const stopping = registry.interrupt(id, PERSON)
    expect(registry.queueAdd(id, 'older', { by: HIM }).kind).toBe('queued')
    emit(id, { type: 'status', status: 'idle' })
    land()
    await stopping
    await settle()
    expect(sends.get(id)!.at(-1)!.text).toBe('older')
  })

  it('a young command the harness then refuses to move is stopped after all', async () => {
    const id = await busy()
    const handle = await reg().handleFor(id)
    handle.backgroundCall = async () => false
    emit(id, { type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'make build' } })
    reg().callsInFlight.open.get(id)!.get('c1')!.startedAt -= 4_700
    registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
    await settle()
    const before = interrupts.get(id) ?? 0
    await registry.interrupt(id, PERSON)
    expect(interrupts.get(id) ?? 0).toBe(before)
    await new Promise((r) => setTimeout(r, 3_800))
    expect(interrupts.get(id)).toBe(before + 1)
  }, 10_000)
})

describe('a press after the windows always stops', () => {
  let shift = 0
  const realNow = Date.now
  beforeEach(() => {
    shift = 0
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() + shift)
  })
  afterEach(() => vi.restoreAllMocks())

  it('past 5 s, a press while the stop has still not ended reaches the harness again', async () => {
    const id = await busy()
    await registry.interrupt(id, PERSON)
    expect(interrupts.get(id)).toBe(1)
    shift = 4_900
    await registry.interrupt(id, PERSON)
    expect(interrupts.get(id)).toBe(1)
    shift = 5_001
    await registry.interrupt(id, PERSON)
    expect(interrupts.get(id)).toBe(2)
  })

  it('past 2 s after a stop that sent his steer again, a press stops the turn answering it', async () => {
    const id = await busy()
    registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
    await settle()
    await registry.interrupt(id, PERSON)
    stoppedSettle(id)
    await settle()
    expect(sends.get(id)!.at(-1)!.text).toBe('Status?')
    const after = interrupts.get(id)
    shift = 1_900
    await registry.interrupt(id, PERSON)
    expect(interrupts.get(id)).toBe(after)
    shift = 2_001
    await registry.interrupt(id, PERSON)
    expect(interrupts.get(id)).toBe(after! + 1)
  })

  it('after a plain stop that settled, the very next press stops a new turn at once', async () => {
    const id = await busy()
    await registry.interrupt(id, PERSON)
    stoppedSettle(id)
    await registry.send(id, 'again')
    await settle()
    await registry.interrupt(id, PERSON)
    expect(interrupts.get(id)).toBe(2)
  })
})

describe('Sol round 7', () => {
  type Reg = {
    handleFor: (id: string) => Promise<{ backgroundCall?: (c: string) => Promise<boolean> }>
    callsInFlight: { open: Map<string, Map<string, { startedAt: number }>> }
    receiptSteers: Map<string, number>
    applyReceipt: (id: string, unread: unknown[], cancelled: string[]) => void
  }
  const reg = (): Reg => registry as unknown as Reg

  it('a move request that never answers does not hold the Stop: it is carried out after all', async () => {
    const id = await busy()
    const handle = await reg().handleFor(id)
    handle.backgroundCall = () => new Promise<boolean>(() => {})
    emit(id, { type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'make build' } })
    reg().callsInFlight.open.get(id)!.get('c1')!.startedAt -= 4_700
    registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
    await settle()
    await registry.interrupt(id, PERSON)
    expect(interrupts.get(id) ?? 0).toBe(0)
    await new Promise((r) => setTimeout(r, 3_800))
    expect(interrupts.get(id)).toBe(1)
  }, 10_000)

  it('a steer two Stops wait on stays unread until the last receipt lands', async () => {
    const id = await busy()
    registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
    await settle()
    const sid = sends.get(id)![1].steerId!
    reg().receiptSteers.set(sid, 2)
    reg().applyReceipt(id, [{ id: sid, state: 'sent', text: 'Status?' }], [])
    expect(reg().receiptSteers.get(sid)).toBe(1)
  })

  it('a released /compact leaves the parked reports for the message after it', async () => {
    const id = await busy()
    registry.queueAdd(id, '/compact', { by: HIM })
    registry.queueAdd(id, 'then this', { by: HIM })
    registry.deliverAgentReport(id, { text: '<subagent-report>R1</subagent-report>', agentId: 'c1', title: 'kid 1', status: 'idle' })
    emit(id, { type: 'status', status: 'idle' })
    await settle()
    expect(sends.get(id)!.at(-1)!.text).toBe('/compact')
    expect(registry.eventsAfter(id, 0).filter((r) => r.event.type === 'agent-report')).toHaveLength(0)
    emit(id, { type: 'status', status: 'idle' })
    await settle()
    const last = sends.get(id)!.at(-1)!.text
    expect(last).toContain('R1')
    expect(last.endsWith('then this')).toBe(true)
    expect(registry.eventsAfter(id, 0).filter((r) => r.event.type === 'agent-report')).toHaveLength(1)
  })
})

describe('Sol round 8', () => {
  type Reg = {
    handleFor: (id: string) => Promise<{ backgroundCall?: (c: string) => Promise<boolean> }>
    callsInFlight: { open: Map<string, Map<string, { startedAt: number }>> }
    receiptSteers: Map<string, number>
    steers: Map<string, Map<string, { state: string; fallback: boolean }>>
    steerFallback: (id: string) => void
  }
  const reg = (): Reg => registry as unknown as Reg

  it('a steer sent while a Stop waits on the move is cancelled and answered with the first', async () => {
    const id = await busy()
    const handle = await reg().handleFor(id)
    handle.backgroundCall = async () => false
    emit(id, { type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'make build' } })
    reg().callsInFlight.open.get(id)!.get('c1')!.startedAt -= 4_700
    registry.queueAdd(id, 'first', { steer: true, by: HIM })
    await settle()
    await registry.interrupt(id, PERSON)
    registry.queueAdd(id, 'second', { steer: true, by: HIM })
    await new Promise((r) => setTimeout(r, 3_800))
    stoppedSettle(id)
    await settle()
    emit(id, { type: 'status', status: 'idle' })
    await settle()
    expect(sends.get(id)!.slice(-2).map((t) => t.text)).toEqual(['first', 'second'])
  }, 10_000)

  it('a steer whose receipt is due is never stamped read by another turn', async () => {
    const id = await busy()
    registry.queueAdd(id, 'Status?', { steer: true, by: HIM })
    await settle()
    const sid = sends.get(id)![1].steerId!
    reg().steers.get(id)!.get(sid)!.fallback = true
    reg().receiptSteers.set(sid, 1)
    reg().steerFallback(id)
    expect(steerStates(id)).not.toContain('received')
  })

  it('a message behind a queued /compact never answers a question card', async () => {
    const id = await busy()
    registry.queueAdd(id, '/compact', { by: HIM })
    const answer = vi.spyOn(registry as unknown as { answerByMessage: () => unknown }, 'answerByMessage')
    registry.queueAdd(id, 'then this', { by: HIM })
    expect(answer).not.toHaveBeenCalled()
    expect(registry.queueList(id).map((m) => m.text)).toEqual(['/compact', 'then this'])
  })
})
