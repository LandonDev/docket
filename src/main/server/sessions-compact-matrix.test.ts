import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import { deliverAsPerson } from './deliver'
import { cancelMirrors } from './mirror'
import type { DriverCtx, DriverHandle } from './drivers/types'
import type { AgentEvent } from '../../shared/events'

/**
 * The one compaction record, cell by cell (.temp-code/plans/docket-philosophy/r1/F-compact-matrix.md): each row of
 * CELLS is a state the record can be in, an event that meets it, and what must hold. Every cell also holds the record's
 * one rule: no words reach the harness while a compaction runs.
 */
const emits = new Map<string, (e: AgentEvent) => void>()
const gone = new Map<string, () => void>()
const sends = new Map<string, string[]>()
const compactions = new Map<string, number>()
/** The thread whose harness is compacting now: a send of words while it is is the cell's failure. */
const compactingNow = new Set<string>()
const intoCompaction: string[] = []
let bootGate: Promise<void> | null = null
let bootFails = false
let compactFails = false
// Antigravity's compaction is agy's own /compact, a turn that settles as Claude's does.
vi.mock('./drivers', () => {
  const fakeDriver = (provider: string) => ({
      id: provider,
      start: async (ctx: DriverCtx): Promise<DriverHandle> => {
        const id = ctx.session.id
        if (bootGate) await bootGate
        if (bootFails) {
          // Once: the harness that dies is the one booting now; the next boot comes up.
          bootFails = false
          throw new Error('the harness died as it booted')
        }
        emits.set(id, ctx.emit)
        let alive = true
        gone.set(id, () => {
          alive = false
          compactingNow.delete(id)
          ctx.harnessGone?.()
        })
        return {
          confirmsSteers: true,
          send: async (text) => {
            if (compactingNow.has(id) && text !== '/compact') intoCompaction.push(text)
            sends.set(id, [...(sends.get(id) ?? []), text])
            if (text === '/compact') compactingNow.add(id)
            ctx.emit({ type: 'status', status: 'running' })
          },
          compact: async () => {
            if (compactFails) throw new Error('nothing to compact')
            compactions.set(id, (compactions.get(id) ?? 0) + 1)
            compactingNow.add(id)
            ctx.emit({ type: 'status', status: 'running' })
          },
          interrupt: () => void compactingNow.delete(id),
          interruptHeld: async () => {
            compactingNow.delete(id)
            return []
          },
          alive: () => alive,
          dispose: async () => void compactingNow.delete(id)
        }
      }
    })
  return { BUILT_IN_DRIVERS: { claude: fakeDriver('claude'), antigravity: fakeDriver('antigravity') } }
})

let root: string
let db: ReturnType<typeof openDb>
let registry: SessionRegistry
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-compact-matrix-'))
  db = openDb(join(root, 'test.db'))
  registry = new SessionRegistry(new Store(db))
  for (const m of [emits, gone, sends, compactions]) m.clear()
  compactingNow.clear()
  intoCompaction.length = 0
  bootGate = null
  bootFails = false
  compactFails = false
})
afterEach(async () => {
  cancelMirrors()
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const HIM = { kind: 'key', keyId: 'K', owner: true } as const
const PERSON = { person: true }
const WORDS = 'his words'
const wait = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** The harness settles its turn (a compaction's too). */
function settleTurn(id: string, status: 'idle' | 'watching' | 'error'): void {
  compactingNow.delete(id)
  emits.get(id)?.({ type: 'status', status })
}
const status = (id: string): string | undefined => registry.get(id)?.status
const queue = (id: string): string[] => registry.queueList(id).map((m) => m.text)
/** Every compaction the harness was asked for: the press's and the /compact sent as a turn. */
const compacted = (id: string): number => (compactions.get(id) ?? 0) + (sends.get(id) ?? []).filter((t) => t === '/compact').length
const wordsSent = (id: string): number => (sends.get(id) ?? []).filter((t) => t.endsWith(WORDS)).length
/** The record, by whichever name the registry gives it. */
const held = (id: string): boolean => {
  const r = registry as unknown as { compactions?: Set<string>; commandTurns?: Set<string> }
  return (r.compactions ?? r.commandTurns)!.has(id)
}

type State = 'N' | 'B' | 'R' | 'Q' | 'W'
type Ctx = { id: string; boot: () => void; pressed: Promise<unknown> }

async function enter(state: State): Promise<Ctx> {
  const s = await registry.create({ cwd: root, provider: 'claude' })
  const ctx: Ctx = { id: s.id, boot: () => {}, pressed: Promise.resolve() }
  await registry.send(s.id, 'go', { by: HIM })
  await wait()
  if (state === 'Q' || state === 'W') {
    registry.queueCompactNext(s.id, { by: HIM })
    if (state === 'W') {
      emits.get(s.id)!({ type: 'background-tasks', tasks: ['npm test'], items: [{ id: 't1', label: 'npm test', kind: 'shell', startedAt: 1 }] } as AgentEvent)
      settleTurn(s.id, 'watching')
      await wait()
    }
    return ctx
  }
  settleTurn(s.id, 'idle')
  await wait()
  if (state === 'B') {
    await (registry as unknown as { dropHandle: (id: string) => Promise<void> }).dropHandle(s.id)
    bootGate = new Promise((r) => (ctx.boot = r))
    ctx.pressed = registry.compact(s.id).catch(() => {})
    await wait()
  }
  if (state === 'R') await registry.compact(s.id)
  return ctx
}

/** Lets the boot go and ends every turn the thread runs, as its harness would. */
async function end(ctx: Ctx, into: 'idle' | 'watching' = 'idle'): Promise<void> {
  bootGate = null
  ctx.boot()
  await ctx.pressed
  for (let i = 0; i < 6; i++) {
    await wait()
    const at = status(ctx.id)
    if (at === 'running' || at === 'starting') settleTurn(ctx.id, into)
  }
  await wait()
}

const altEnter = (id: string): void => {
  registry.queueAdd(id, '/compact', { by: HIM })
  registry.queueAdd(id, WORDS, { by: HIM })
}
const forward = (id: string): Promise<string> => deliverAsPerson(registry, { id, status: status(id) as 'idle' }, WORDS, HIM, { forward: true })
const pauseThenStop = async (id: string): Promise<void> => {
  await registry.pauseRun(id)
  await registry.interrupt(id, PERSON)
  await wait()
}
async function restart(): Promise<void> {
  await registry.close()
  registry = new SessionRegistry(new Store(db))
}

type Cell = { cell: string; state: State; run: (ctx: Ctx) => Promise<void> }

const CELLS: Cell[] = [
  // N. None
  { cell: 'C-N1 Compact press admits one', state: 'N', run: async ({ id }) => {
    await registry.compact(id)
    expect(held(id)).toBe(true)
    expect(compacted(id)).toBe(1)
  } },
  { cell: 'C-N2 Queue compact at rest goes at once', state: 'N', run: async (ctx) => {
    registry.queueCompactNext(ctx.id, { by: HIM })
    await wait()
    expect(compacted(ctx.id)).toBe(1)
    await end(ctx)
    expect(held(ctx.id)).toBe(false)
  } },
  { cell: 'C-N3 typed /compact is admitted at send', state: 'N', run: async ({ id }) => {
    expect(await registry.send(id, '/compact', { by: HIM })).toBe('sent')
    expect(held(id)).toBe(true)
  } },
  { cell: 'C-N4 ⌥⏎: one compaction, then the words', state: 'N', run: async (ctx) => {
    altEnter(ctx.id)
    await end(ctx)
    expect([compacted(ctx.id), wordsSent(ctx.id)]).toEqual([1, 1])
  } },
  { cell: 'C-N5 plain Send is a turn', state: 'N', run: async ({ id }) => {
    expect(await registry.send(id, WORDS, { by: HIM })).toBe('sent')
    expect(wordsSent(id)).toBe(1)
  } },
  { cell: 'C-N6 a forward is a turn', state: 'N', run: async ({ id }) => {
    expect(await forward(id)).toBe('sent')
    expect(wordsSent(id)).toBe(1)
  } },

  // B. Claimed by the button, harness cold
  { cell: 'C-B1 Compact press again is that one', state: 'B', run: async (ctx) => {
    await Promise.race([registry.compact(ctx.id), wait(50)])
    await end(ctx)
    expect(compacted(ctx.id)).toBe(1)
  } },
  { cell: 'C-B2 Queue compact is that one', state: 'B', run: async (ctx) => {
    expect(registry.queueCompactNext(ctx.id, { by: HIM }).kind).toBe('steered')
    expect(queue(ctx.id)).toEqual([])
    await end(ctx)
    expect(compacted(ctx.id)).toBe(1)
  } },
  { cell: 'C-B3 typed /compact is that one', state: 'B', run: async (ctx) => {
    const sent = registry.send(ctx.id, '/compact', { by: HIM })
    await end(ctx)
    expect(await sent).toBe('sent')
    expect(compacted(ctx.id)).toBe(1)
  } },
  { cell: 'C-B4 ⌥⏎: one compaction, the words after its settle', state: 'B', run: async (ctx) => {
    altEnter(ctx.id)
    await end(ctx)
    expect([compacted(ctx.id), wordsSent(ctx.id)]).toEqual([1, 1])
  } },
  { cell: 'C-B5 plain Send during the boot waits in the queue (R5-S5)', state: 'B', run: async (ctx) => {
    const sent = registry.send(ctx.id, WORDS, { by: HIM })
    await end(ctx)
    expect(await sent).toBe('queued')
    expect([compacted(ctx.id), wordsSent(ctx.id)]).toEqual([1, 1])
  } },
  { cell: 'C-B6 a forward during the boot is queued and says so', state: 'B', run: async (ctx) => {
    const told = forward(ctx.id)
    await end(ctx)
    expect(await told).toBe('queued')
    expect(wordsSent(ctx.id)).toBe(1)
  } },
  { cell: 'C-B7 Queue waits behind it', state: 'B', run: async (ctx) => {
    expect(registry.queueAdd(ctx.id, WORDS, { by: HIM }).kind).toBe('queued')
    await end(ctx)
    expect(wordsSent(ctx.id)).toBe(1)
  } },
  { cell: 'C-B8 Steer waits behind it', state: 'B', run: async (ctx) => {
    expect(registry.queueAdd(ctx.id, WORDS, { by: HIM, steer: true }).kind).toBe('queued')
    await end(ctx)
    expect(wordsSent(ctx.id)).toBe(1)
  } },
  { cell: 'C-B9 Send now waits behind it', state: 'B', run: async (ctx) => {
    registry.queueAdd(ctx.id, WORDS, { by: HIM })
    expect(await registry.queueSteer(ctx.id, registry.queueList(ctx.id)[0].id)).toBe('queued')
    await end(ctx)
    expect(wordsSent(ctx.id)).toBe(1)
  } },
  { cell: 'C-B10 Stop puts the boot down and ends the record; what waited goes', state: 'B', run: async (ctx) => {
    registry.queueAdd(ctx.id, WORDS, { by: HIM })
    await registry.interrupt(ctx.id, PERSON)
    await end(ctx)
    expect(held(ctx.id)).toBe(false)
    expect([compacted(ctx.id), wordsSent(ctx.id)]).toEqual([0, 1])
  } },
  { cell: 'C-B11 Archive ends the record; nothing starts', state: 'B', run: async (ctx) => {
    registry.queueAdd(ctx.id, WORDS, { by: HIM })
    const archived = registry.setArchived(ctx.id, true)
    await end(ctx)
    await archived
    expect(held(ctx.id)).toBe(false)
    expect(wordsSent(ctx.id)).toBe(0)
  } },
  { cell: 'C-B12 the harness dying in its boot ends the record; the message behind goes once', state: 'B', run: async (ctx) => {
    registry.queueAdd(ctx.id, WORDS, { by: HIM })
    bootFails = true
    await end(ctx)
    expect(held(ctx.id)).toBe(false)
    expect(wordsSent(ctx.id)).toBe(1)
  } },
  { cell: 'C-B13 a refused compaction ends the record; what waited goes', state: 'B', run: async (ctx) => {
    registry.queueAdd(ctx.id, WORDS, { by: HIM })
    compactFails = true
    await end(ctx)
    expect(held(ctx.id)).toBe(false)
    expect([compacted(ctx.id), wordsSent(ctx.id)]).toEqual([0, 1])
  } },
  { cell: 'C-B14 after a restart a press compacts', state: 'B', run: async (ctx) => {
    bootGate = null
    ctx.boot()
    await ctx.pressed
    await restart()
    await registry.compact(ctx.id)
    expect(compacted(ctx.id)).toBe(2)
  } },

  // R. Claimed, running
  { cell: 'C-R1 Compact press is that one', state: 'R', run: async (ctx) => {
    await registry.compact(ctx.id)
    await end(ctx)
    expect(compacted(ctx.id)).toBe(1)
  } },
  { cell: 'C-R2 Queue compact is that one', state: 'R', run: async (ctx) => {
    expect(registry.queueCompactNext(ctx.id, { by: HIM }).kind).toBe('steered')
    await end(ctx)
    expect(compacted(ctx.id)).toBe(1)
  } },
  { cell: 'C-R3 typed /compact straight is that one', state: 'R', run: async (ctx) => {
    expect(await registry.send(ctx.id, '/compact', { by: HIM })).toBe('sent')
    await end(ctx)
    expect(compacted(ctx.id)).toBe(1)
  } },
  { cell: 'C-R4 typed /compact queued is that one', state: 'R', run: async (ctx) => {
    expect(registry.queueAdd(ctx.id, '/compact', { by: HIM }).kind).toBe('steered')
    await end(ctx)
    expect(compacted(ctx.id)).toBe(1)
  } },
  { cell: 'C-R5 ⌥⏎: one, the words after', state: 'R', run: async (ctx) => {
    altEnter(ctx.id)
    await end(ctx)
    expect([compacted(ctx.id), wordsSent(ctx.id)]).toEqual([1, 1])
  } },
  { cell: 'C-R6 plain Send straight waits in the queue (R5-S5)', state: 'R', run: async (ctx) => {
    expect(await registry.send(ctx.id, WORDS, { by: HIM })).toBe('queued')
    await end(ctx)
    expect(wordsSent(ctx.id)).toBe(1)
  } },
  { cell: 'C-R7 a forward is queued and says so', state: 'R', run: async (ctx) => {
    expect(await forward(ctx.id)).toBe('queued')
    await end(ctx)
    expect(wordsSent(ctx.id)).toBe(1)
  } },
  { cell: 'C-R8 Steer waits', state: 'R', run: async (ctx) => {
    expect(registry.queueAdd(ctx.id, WORDS, { by: HIM, steer: true }).kind).toBe('queued')
    await end(ctx)
    expect(wordsSent(ctx.id)).toBe(1)
  } },
  { cell: 'C-R9 Send now waits', state: 'R', run: async (ctx) => {
    registry.queueAdd(ctx.id, WORDS, { by: HIM })
    expect(await registry.queueSteer(ctx.id, registry.queueList(ctx.id)[0].id)).toBe('queued')
    await end(ctx)
    expect(wordsSent(ctx.id)).toBe(1)
  } },
  { cell: 'C-R10 Pause cuts it off: the record ends, and Queue compact while paused queues a new one (R5-S2)', state: 'R', run: async ({ id }) => {
    await registry.pauseRun(id)
    expect(held(id)).toBe(false)
    expect(registry.queueCompactNext(id, { by: HIM }).kind).toBe('queued')
  } },
  { cell: 'C-R11 Stop: the stopped settle ends it; what waited goes', state: 'R', run: async (ctx) => {
    registry.queueAdd(ctx.id, WORDS, { by: HIM })
    await registry.interrupt(ctx.id, PERSON)
    settleTurn(ctx.id, 'idle')
    await end(ctx)
    expect(held(ctx.id)).toBe(false)
    expect(wordsSent(ctx.id)).toBe(1)
  } },
  { cell: 'C-R12 Pause then Stop, then ⌥⏎: one new compaction and the words (R5-S2)', state: 'R', run: async (ctx) => {
    await pauseThenStop(ctx.id)
    altEnter(ctx.id)
    await end(ctx)
    expect([compacted(ctx.id), wordsSent(ctx.id)]).toEqual([2, 1])
  } },
  { cell: 'C-R13 Archive ends it; nothing starts', state: 'R', run: async (ctx) => {
    registry.queueAdd(ctx.id, WORDS, { by: HIM })
    await registry.setArchived(ctx.id, true)
    await wait()
    expect(held(ctx.id)).toBe(false)
    expect(wordsSent(ctx.id)).toBe(0)
  } },
  { cell: 'C-R14 the harness dying ends it; the queue waits for the resume', state: 'R', run: async (ctx) => {
    registry.queueAdd(ctx.id, WORDS, { by: HIM })
    gone.get(ctx.id)!()
    await wait()
    expect(held(ctx.id)).toBe(false)
    expect(status(ctx.id)).toBe('stopped')
    expect(queue(ctx.id)).toEqual([WORDS])
  } },
  { cell: 'C-R15 the compaction failing ends it; the message behind goes once', state: 'R', run: async (ctx) => {
    registry.queueAdd(ctx.id, WORDS, { by: HIM })
    settleTurn(ctx.id, 'error')
    await end(ctx)
    expect(held(ctx.id)).toBe(false)
    expect(wordsSent(ctx.id)).toBe(1)
  } },
  { cell: 'C-R16 after a restart a press compacts', state: 'R', run: async ({ id }) => {
    await restart()
    await registry.compact(id)
    expect(compacted(id)).toBe(2)
  } },
  { cell: 'C-R17 the turn ending ends it; the words go', state: 'R', run: async (ctx) => {
    registry.queueAdd(ctx.id, WORDS, { by: HIM })
    await end(ctx)
    expect(held(ctx.id)).toBe(false)
    expect(wordsSent(ctx.id)).toBe(1)
  } },

  // Q. Queued behind a turn
  { cell: 'C-Q1 Compact press is the queued one', state: 'Q', run: async (ctx) => {
    await registry.compact(ctx.id)
    expect([compacted(ctx.id), queue(ctx.id)]).toEqual([0, ['/compact']])
    await end(ctx)
    expect(compacted(ctx.id)).toBe(1)
  } },
  { cell: 'C-Q2 Queue compact again is the same item', state: 'Q', run: async ({ id }) => {
    registry.queueCompactNext(id, { by: HIM })
    expect(queue(id)).toEqual(['/compact'])
  } },
  { cell: 'C-Q3 typed /compact straight is the queued one, answered queued', state: 'Q', run: async (ctx) => {
    expect(await registry.send(ctx.id, '/compact', { by: HIM })).toBe('queued')
    expect(queue(ctx.id)).toEqual(['/compact'])
    await end(ctx)
    expect(compacted(ctx.id)).toBe(1)
  } },
  { cell: 'C-Q4 typed /compact queued is the same item', state: 'Q', run: async ({ id }) => {
    expect(registry.queueAdd(id, '/compact', { by: HIM }).kind).toBe('queued')
    expect(queue(id)).toEqual(['/compact'])
  } },
  { cell: 'C-Q5 ⌥⏎: one, the words behind it', state: 'Q', run: async (ctx) => {
    altEnter(ctx.id)
    expect(queue(ctx.id)).toEqual(['/compact', WORDS])
    await end(ctx)
    expect([compacted(ctx.id), wordsSent(ctx.id)]).toEqual([1, 1])
  } },
  { cell: 'C-Q6 plain Send straight waits behind the /compact', state: 'Q', run: async (ctx) => {
    expect(await registry.send(ctx.id, WORDS, { by: HIM })).toBe('queued')
    expect(queue(ctx.id)).toEqual(['/compact', WORDS])
    await end(ctx)
    expect([compacted(ctx.id), wordsSent(ctx.id)]).toEqual([1, 1])
  } },
  { cell: 'C-Q7 a forward waits behind it and says so', state: 'Q', run: async (ctx) => {
    expect(await forward(ctx.id)).toBe('queued')
    expect(queue(ctx.id)).toEqual(['/compact', WORDS])
  } },
  { cell: 'C-Q8 Steer waits behind it', state: 'Q', run: async ({ id }) => {
    expect(registry.queueAdd(id, WORDS, { by: HIM, steer: true }).kind).toBe('queued')
    expect(queue(id)).toEqual(['/compact', WORDS])
  } },
  { cell: 'C-Q9 Send now on the /compact or behind it stays queued', state: 'Q', run: async ({ id }) => {
    registry.queueAdd(id, WORDS, { by: HIM })
    const [command, words] = registry.queueList(id)
    expect(await registry.queueSteer(id, command.id)).toBe('queued')
    expect(await registry.queueSteer(id, words.id)).toBe('queued')
    expect(queue(id)).toEqual(['/compact', WORDS])
  } },
  { cell: 'C-Q10 Pause holds the queue; Resume runs, then the /compact', state: 'Q', run: async (ctx) => {
    await registry.pauseRun(ctx.id)
    await wait()
    expect(queue(ctx.id)).toEqual(['/compact'])
    await registry.resumePausedRun(ctx.id)
    await end(ctx)
    expect(compacted(ctx.id)).toBe(1)
  } },
  { cell: 'C-Q11 Stop: the stopped settle lets the /compact go', state: 'Q', run: async (ctx) => {
    await registry.interrupt(ctx.id, PERSON)
    settleTurn(ctx.id, 'idle')
    await end(ctx)
    expect(compacted(ctx.id)).toBe(1)
  } },
  { cell: 'C-Q12 Pause then Stop holds it; his next message lets the /compact go first', state: 'Q', run: async (ctx) => {
    await pauseThenStop(ctx.id)
    expect([compacted(ctx.id), queue(ctx.id)]).toEqual([0, ['/compact']])
    await registry.send(ctx.id, WORDS, { by: HIM })
    await end(ctx)
    expect([compacted(ctx.id), wordsSent(ctx.id)]).toEqual([1, 1])
    expect(sends.get(ctx.id)!.indexOf('/compact')).toBeLessThan(sends.get(ctx.id)!.findIndex((t) => t.endsWith(WORDS)))
  } },
  { cell: 'C-Q13 Archive: nothing starts', state: 'Q', run: async ({ id }) => {
    await registry.setArchived(id, true)
    await wait()
    expect(compacted(id)).toBe(0)
  } },
  { cell: 'C-Q14 the harness dying mid-turn: the queue waits', state: 'Q', run: async ({ id }) => {
    gone.get(id)!()
    await wait()
    expect([status(id), queue(id), compacted(id)]).toEqual(['stopped', ['/compact'], 0])
  } },
  { cell: 'C-Q15 the turn ending: the /compact alone, then the words', state: 'Q', run: async (ctx) => {
    registry.queueAdd(ctx.id, WORDS, { by: HIM })
    settleTurn(ctx.id, 'idle')
    await wait()
    expect(sends.get(ctx.id)!.at(-1)).toBe('/compact')
    await end(ctx)
    expect([compacted(ctx.id), wordsSent(ctx.id)]).toEqual([1, 1])
  } },

  // W. Queued into a watch: the compaction runs in the watch
  { cell: 'C-W1 the compaction ends back in the watch', state: 'W', run: async (ctx) => {
    expect(compacted(ctx.id)).toBe(1)
    await end(ctx, 'watching')
    expect([held(ctx.id), status(ctx.id), compacted(ctx.id)]).toEqual([false, 'watching', 1])
  } },
  { cell: 'C-W2 plain Send straight waits until the compaction ends (R5-S5)', state: 'W', run: async (ctx) => {
    expect(await registry.send(ctx.id, WORDS, { by: HIM })).toBe('queued')
    await end(ctx, 'watching')
    expect(wordsSent(ctx.id)).toBe(1)
  } },
  { cell: 'C-W3 Queue compact is that one', state: 'W', run: async (ctx) => {
    expect(registry.queueCompactNext(ctx.id, { by: HIM }).kind).toBe('steered')
    await end(ctx, 'watching')
    expect(compacted(ctx.id)).toBe(1)
  } },
  { cell: 'C-W4 Pause then Stop, then ⌥⏎: one new compaction and the words (R5-S2)', state: 'W', run: async (ctx) => {
    await pauseThenStop(ctx.id)
    altEnter(ctx.id)
    await end(ctx)
    expect([compacted(ctx.id), wordsSent(ctx.id)]).toEqual([2, 1])
  } }
]

describe('the one compaction record, cell by cell (F-compact-matrix.md)', () => {
  it.each(CELLS.map((c) => [c.cell, c] as const))('%s', async (_name, c) => {
    const ctx = await enter(c.state)
    await c.run(ctx)
    // The record's one rule, in every cell: no words reached the harness while it compacted.
    expect(intoCompaction).toEqual([])
  })
})

describe('round 6: Send now and the button take the drain\'s own record (r1/F-r6-sol.md)', () => {
  it('C-Q13 Send now on a /compact a failed turn left holds the one record: words and a second Compact before it settles wait; one compaction, then the words once (R6-S2)', async () => {
    const ctx = await enter('Q')
    settleTurn(ctx.id, 'error')
    await wait()
    expect(queue(ctx.id)).toEqual(['/compact'])
    const [command] = registry.queueList(ctx.id)
    await registry.queueSteer(ctx.id, command!.id)
    await wait()
    expect(held(ctx.id)).toBe(true)
    await registry.send(ctx.id, WORDS, { by: HIM })
    await registry.compact(ctx.id).catch(() => {})
    await end(ctx)
    expect([compacted(ctx.id), wordsSent(ctx.id)]).toEqual([1, 1])
    expect(intoCompaction).toEqual([])
  })

  it("C-B11b Archive during the button's cold boot: zero compactions reach the harness (R6-O1)", async () => {
    const ctx = await enter('B')
    registry.queueAdd(ctx.id, WORDS, { by: HIM })
    const archived = registry.setArchived(ctx.id, true)
    await end(ctx)
    await archived
    expect([compacted(ctx.id), wordsSent(ctx.id), held(ctx.id)]).toEqual([0, 0, false])
  })
})

describe('Antigravity: the button and ⌥⏎ hold the same record (Gemini B)', () => {
  async function agyAtRest(): Promise<string> {
    const s = await registry.create({ cwd: root, provider: 'antigravity' })
    await registry.send(s.id, 'go', { by: HIM })
    await wait()
    settleTurn(s.id, 'idle')
    await wait()
    return s.id
  }

  it('a Compact press claims the record: his words while it runs wait behind it, then go once', async () => {
    const id = await agyAtRest()
    await registry.compact(id)
    expect(held(id)).toBe(true)
    await registry.send(id, WORDS, { by: HIM })
    await wait()
    expect(wordsSent(id)).toBe(0)
    await end({ id, boot: () => {}, pressed: Promise.resolve() })
    expect([compacted(id), wordsSent(id), held(id)]).toEqual([1, 1, false])
    expect(intoCompaction).toEqual([])
  })

  it('⌥⏎: one compaction, then the words', async () => {
    const id = await agyAtRest()
    altEnter(id)
    await end({ id, boot: () => {}, pressed: Promise.resolve() })
    expect([compacted(id), wordsSent(id)]).toEqual([1, 1])
    expect(intoCompaction).toEqual([])
  })

  it('a session that offers no /compact refuses the press and lets the record go', async () => {
    const id = await agyAtRest()
    compactFails = true
    await expect(registry.compact(id)).rejects.toThrow('nothing to compact')
    expect(held(id)).toBe(false)
  })
})
