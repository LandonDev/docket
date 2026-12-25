import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '@shared/events'
import { RESUME_BACKOFF_MS, RESUME_CAP } from '@shared/limitResume'
import { setBatches, type Batches } from './batch'
import { openDb, Store } from './db'
import { BootResumer } from './resumeAfterBoot'
import { INTERRUPT_WORDS, orchInterruptAgent, setOrchestrationRegistry } from './orchestration'
import { LIMIT_CONTINUE_DELAY_MS, SessionRegistry, type AccountRouter } from './sessions'
import { movedClock } from './testClock'

/**
 * The Opus fallback's nudge, cell by cell (.temp-code/plans/docket-philosophy/r1/D-fallback-matrix.md):
 * each row of CELLS is a state the nudge can be in and an event that meets it, run on both paths that take a Fable
 * thread on as Opus 5.6 (the host's own fallback, `auto`, and his Resume as Opus press, `press`). The Opus harness boots
 * for the nudge alone; the row says Opus only once the nudge is in. What must hold is the model on the row, the stop and
 * who owns it, the nudges sent, what his Pause, Resume and Stop leave, and what the parent heard.
 */
const emits = new Map<string, (event: AgentEvent) => void>()
const sends: { id: string; text: string; model: string | null }[] = []
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: { session: { id: string; model: string | null }; emit: (event: AgentEvent) => void; nativeSessionLost?: () => void; harnessGone?: () => void }) => {
        const model = ctx.session.model
        if (ctx.nativeSessionLost) lostCalls.set(ctx.session.id, ctx.nativeSessionLost)
        started.push(ctx.session.id)
        if (model === OPUS) entered.add(ctx.session.id)
        if (model === OPUS) await (bootGates.get(ctx.session.id) ?? Promise.resolve())
        // Another model's boot held on its own gate (a paused row's replacement harness).
        const other = model === OPUS ? undefined : otherGates.get(ctx.session.id)
        if (other) {
          enteredOther.add(ctx.session.id)
          await other
        }
        // A boot on another model that fails (the harness's login is down).
        if (model !== OPUS && failOther.delete(ctx.session.id)) {
          // Its process exits as it fails, and the driver says so before its boot rejects (Antigravity's engine).
          if (goneBeforeFail.delete(ctx.session.id)) ctx.harnessGone?.()
          const words = bootError.get(ctx.session.id) ?? 'harness did not start'
          bootError.delete(ctx.session.id)
          throw new Error(words)
        }
        if (model === OPUS && failBoot.has(ctx.session.id)) {
          failBoot.delete(ctx.session.id)
          throw new Error('harness did not start')
        }
        emits.set(ctx.session.id, ctx.emit)
        return {
          send: async (text: string, _attachments?: unknown, opts?: { still?: () => boolean; steerId?: string }) => {
            // The driver prepares a send (the skills reload, the expansion) before its last check: the host's nudge held
            // there. Only the nudge is held: a word of his on the same handle goes on (the late M row).
            const held = text.includes('<continue-run>') || text.includes('<host-restarted>') ? holdSend.get(ctx.session.id) : undefined
            if (held) {
              preparing.add(ctx.session.id)
              await held
            }
            // Any send of the thread held in the driver's prep (Codex's first-turn gate on its servers).
            const prep = holdPrep.get(ctx.session.id)
            if (prep) {
              holdPrep.delete(ctx.session.id)
              preparing.add(ctx.session.id)
              await prep
            }
            // Its process exits during the driver's setup: the send returns unsent ("harness gone"), as Antigravity's does.
            if (exitPrep.delete(ctx.session.id)) throw new Error('harness gone: agy exited during its setup')
            // The driver's own setup fails before its last check (Antigravity's model selection refused).
            const prepFailure = failPrep.get(ctx.session.id)
            if (prepFailure) {
              failPrep.delete(ctx.session.id)
              const types = (await import('./drivers/types')) as { SendRefused?: new (message: string) => Error }
              throw types.SendRefused ? new types.SendRefused(prepFailure) : new Error(prepFailure)
            }
            // As the driver does: a host send that stands down says nothing, and one whose text goes in says running then.
            if (opts?.still && !opts.still()) throw new (await import('./drivers/types')).SendStoodDown()
            // The provider refuses the start the send awaits (Codex's turn/start refused): idle, and the send throws.
            const refusal = refuseStart.get(ctx.session.id)
            if (refusal) {
              refuseStart.delete(ctx.session.id)
              ctx.emit({ type: 'status', status: 'running' })
              ctx.emit({ type: 'status', status: 'idle' })
              throw new Error(refusal)
            }
            if (held) ctx.emit({ type: 'status', status: 'running' })
            sends.push({ id: ctx.session.id, text, model })
            // A steer Send now released takes the turn as its text goes in, and says running then (Claude's host send).
            if (opts?.steerId && opts.still) ctx.emit({ type: 'status', status: 'running' })
            // Any send whose answer is held after the harness took it (Codex's turn/start reply).
            const reply = holdAcceptAny.get(ctx.session.id)
            if (reply) {
              holdAcceptAny.delete(ctx.session.id)
              accepting.add(ctx.session.id)
              await reply
            }
            // A send the harness has taken whose answer is still to come (Codex's turn/start reply): held here.
            const accepted = text.includes('<continue-paused-run>') || text.includes('<host-restarted>') ? holdAccept.get(ctx.session.id) : undefined
            if (accepted) {
              accepting.add(ctx.session.id)
              await accepted
            }
          },
          interrupt: () => {
            interrupted.add(ctx.session.id)
            // Codex with no turn and no start out says idle at once.
            if (idleOnInterrupt.has(ctx.session.id)) ctx.emit({ type: 'status', status: 'idle' })
            // A harness that ends the interrupted turn it took: its own "turn ended" row, then idle.
            if (endOnInterrupt.has(ctx.session.id)) {
              ctx.emit({ type: 'error', message: 'turn ended: interrupted' })
              ctx.emit({ type: 'status', status: 'idle' })
            }
          },
          dispose: async () => {
            if (model === OPUS) disposing.add(ctx.session.id)
            else disposingFable.add(ctx.session.id)
            await (model === OPUS ? down.opus : down.fable)
          }
        }
      }
    }
  }
}))

const OPUS = 'claude-opus-5-6'
const FABLE = 'claude-fable-5-2'
/** An Opus harness boot of a thread waits on its gate here, when it has one. */
const bootGates = new Map<string, Promise<void>>()
/** Each thread's harness's word that the host has no transcript for its native session (the driver's ask). */
const lostCalls = new Map<string, () => void>()
/** Every harness boot begun, by thread, in order. */
const started: string[] = []
/** A paused row's continuation the harness took, its answer held; the threads waiting there; the threads interrupted. */
const holdAccept = new Map<string, Promise<void>>()
const accepting = new Set<string>()
const interrupted = new Set<string>()
/** The far hosts' share of a master's Pause and Resume, in order (the batch engine's `cascade`). */
const cascades: string[] = []
/** A boot on another model than Opus held here, and the threads whose such boot has begun. */
const otherGates = new Map<string, Promise<void>>()
const enteredOther = new Set<string>()
/** A send of a thread held after the driver said running (before its last check), and the threads whose send is there. */
const holdSend = new Map<string, Promise<void>>()
/** Any send of a thread held in the driver's prep, once; and a thread whose next start the provider refuses, in these words. */
const holdPrep = new Map<string, Promise<void>>()
const refuseStart = new Map<string, string>()
/** Threads whose harness, interrupted with no turn, says idle at once (Codex). */
const idleOnInterrupt = new Set<string>()
/** Threads whose harness, interrupted in a turn it took, ends it with its own "turn ended" row and idle. */
const endOnInterrupt = new Set<string>()
/** A thread whose next send's driver setup fails before its last check, in these words. */
const failPrep = new Map<string, string>()
/** Threads whose process exits during the driver's setup of their next send. */
const exitPrep = new Set<string>()
/** Threads whose next boot on another model than Opus fails; and any send's held answer, once. */
const failOther = new Set<string>()
/** Threads whose failing boot says its harness is gone before it rejects. */
const goneBeforeFail = new Set<string>()
/** The words a failing boot dies with, when not the default (a cut the host resumes: "exited with code 1"). */
const bootError = new Map<string, string>()
const holdAcceptAny = new Map<string, Promise<void>>()
const preparing = new Set<string>()
/** Threads whose Opus harness has begun going down, and whose Fable harness has. */
const disposing = new Set<string>()
const disposingFable = new Set<string>()
/** Threads whose Opus harness boot has begun. */
const entered = new Set<string>()
/** Threads whose next Opus harness fails to start. */
const failBoot = new Set<string>()
/** A harness going down waits on its model's gate: the Fable one before the move's write, the Opus one in a rollback. */
const down: { fable: Promise<void>; opus: Promise<void> } = { fable: Promise.resolve(), opus: Promise.resolve() }
const sleep = movedClock()
/** A wait on real work the moved clock cannot hurry: a boot's own processes, a harness's exit. */
const REAL_WORK = { timeout: 10_000, interval: 20 }
const settle = () => sleep(LIMIT_CONTINUE_DELAY_MS + 200)
/** A gate held until its opener is called. */
function gate(): { promise: Promise<void>; open: () => void } {
  let open = (): void => {}
  const promise = new Promise<void>((r) => (open = r))
  return { promise, open }
}

type Path = 'auto' | 'press'
let path: Path
let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
/** Hosts left behind by a restart in a cell: closed after it. */
let gone: { registry: SessionRegistry; db: ReturnType<typeof openDb> }[] = []
/** Room for Fable (`own`), for Opus on some account (`opus`), and on the Opus account a resume holds (`held`). */
let room: { own: boolean; opus: boolean; held: boolean }
/** The threads a resume holds an account for (the fake router's `holdRoute`). */
const holds = new Set<string>()
let now: number

function gateway(): AccountRouter {
  return {
    routeFor: (meta, pin) => ({ route: { account: pin?.name ?? meta.account ?? 'a@x.com', pin: pin !== null }, current: meta.account ?? pin?.name ?? 'a@x.com' }),
    failover: async () => null,
    hasRoom: (_provider, model) => (model === OPUS ? room.opus : room.own),
    roomElsewhere: (_provider, model) => (model === OPUS ? room.opus : room.own),
    capLiftsAt: () => null,
    opensAt: () => (room.own ? null : now + 3_600_000),
    // The account a resume checks and holds: one Opus account of several, which can fill while another has room.
    vouchedAccount: (meta) => ((meta.model === OPUS ? room.opus : room.own) ? { account: 'a@x.com', serviceId: 'claude-code' } : null),
    holdRoute: (id, route) => void (route ? holds.add(id) : holds.delete(id)),
    holdOpen: (id) => (holds.has(id) ? room.held : null)
  }
}

function open(): void {
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  // As the server does at boot: the master block (masterMechanicsFor) reads this cell's registry, never a closed one of an earlier cell.
  setOrchestrationRegistry(registry)
  registry.limitClock = () => now
  registry.limits = gateway()
  // On the press's path the host resumes nothing by itself: every stop waits for his press.
  if (path === 'press') registry.setLimitSettings({ resume: false, fableFallback: false })
  else registry.setLimitSettings({ resume: true, fableFallback: true })
}

beforeEach(async () => {
  emits.clear()
  sends.length = 0
  bootGates.clear()
  otherGates.clear()
  enteredOther.clear()
  holdAccept.clear()
  holdPrep.clear()
  refuseStart.clear()
  idleOnInterrupt.clear()
  endOnInterrupt.clear()
  failPrep.clear()
  exitPrep.clear()
  failOther.clear()
  goneBeforeFail.clear()
  bootError.clear()
  holdAcceptAny.clear()
  started.length = 0
  lostCalls.clear()
  accepting.clear()
  interrupted.clear()
  cascades.length = 0
  failBoot.clear()
  down.fable = Promise.resolve()
  down.opus = Promise.resolve()
  room = { own: false, opus: false, held: true }
  holds.clear()
  entered.clear()
  holdSend.clear()
  preparing.clear()
  disposing.clear()
  disposingFable.clear()
  now = Date.now()
  gone = []
  root = await mkdtemp(join(tmpdir(), 'tc-fallback-matrix-'))
})
afterEach(async () => {
  setBatches(null)
  for (const h of [...gone, { registry, db }]) {
    await Promise.race([h.registry.close(), sleep(300)])
    try {
      h.db.close()
    } catch {
      // closed already
    }
  }
  await rm(root, { recursive: true, force: true })
})

/** A thread on Fable whose turn ended on Fable's limit, settled. */
async function fableStop(parentId?: string, opts: { masterId?: string; master?: boolean } = {}): Promise<string> {
  const session = await registry.create({ cwd: root, provider: 'claude', model: FABLE, ...(parentId ? { parentId } : {}), ...(opts.masterId ? { masterId: opts.masterId } : {}) })
  if (opts.master) registry.setMaster(session.id, true)
  await registry.send(session.id, 'hello')
  const emit = emits.get(session.id)!
  emit({ type: 'status', status: 'idle' })
  emit({ type: 'status', status: 'running' })
  emit({ type: 'error', message: "You've reached your Fable limit", limit: { window: { model: 'Fable' } } })
  emit({ type: 'status', status: 'idle' })
  await settle()
  return session.id
}

/** A thread at work: its turn running. */
async function working(opts: { masterId?: string } = {}): Promise<string> {
  const session = await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', ...opts })
  await registry.send(session.id, 'hello')
  emits.get(session.id)!({ type: 'status', status: 'running' })
  await vi.waitFor(() => expect(registry.get(session.id)?.status).toBe('running'))
  return session.id
}

/** These masters' batches are open (a stand-in for the batch engine): an idle of theirs reads watching. */
function openBatches(masters: readonly string[]): void {
  const open = (id: string): boolean => masters.includes(id)
  const cascade = async (_master: string, action: string): Promise<void> => void cascades.push(action)
  setBatches(new Proxy({}, { get: (_t, key) => (key === 'open' ? open : key === 'cascade' ? cascade : () => undefined) }) as unknown as Batches)
}

/** A parent at rest and its stopped Fable children. */
async function tree(children: number): Promise<{ parent: string; kids: string[] }> {
  const session = await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5' })
  await registry.send(session.id, 'hello')
  emits.get(session.id)!({ type: 'status', status: 'idle' })
  const kids: string[] = []
  for (let n = 0; n < children; n++) kids.push(await fableStop(session.id))
  return { parent: session.id, kids }
}

/** Opus 5.6 has room, and the move starts on this cell's path: the host's look, or his press. */
function go(ids: readonly string[]): Promise<unknown> {
  room.opus = true
  return path === 'auto' ? registry.resumer.tick() : registry.batch('continueAsFallback', [...ids])
}

/** The host goes down at once: the same database opened by the host that comes back, its resumer started. */
async function comeBack(opts: { clean?: boolean; fable?: boolean } = {}): Promise<void> {
  const left = { registry, db }
  if (opts.clean) await Promise.race([registry.close(), sleep(300)])
  gone.push(left)
  // Opus is out when it comes back, so the host's own look waits rather than moving again; Fable as the cell says.
  room.opus = false
  room.own = opts.fable === true
  open()
  registry.startLimitResumer(60_000)
  await sleep(200)
}

const continues = (id: string) => sends.filter((s) => s.id === id && s.text.includes('<continue-run>')).length
const sentText = (id: string, text: string) => sends.filter((s) => s.id === id && s.text.includes(text)).length
const noticesOf = (id: string): string[] =>
  registry.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'notice' ? [r.event.message] : []))
/** A thread at work whose harness died: the row reads stopped (the liveness sweep's word). */
async function stoppedThread(parentId?: string): Promise<string> {
  const id = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', ...(parentId ? { parentId } : {}) })).id
  await registry.send(id, 'the original task')
  emits.get(id)!({ type: 'status', status: 'running' })
  await vi.waitFor(() => expect(registry.get(id)?.status).toBe('running'))
  store.updateSession(id, { status: 'stopped' })
  await vi.waitFor(() => expect(registry.get(id)?.status).toBe('stopped'))
  return id
}
/** O30's setup: a master's batch thread queued at the cap, its kickoff taken, its harness booting, and his Pause of it.
 *  `release`: the boot goes on after the Pause (else it stays held); `failBoot`: the boot fails after the Pause. */
async function pausedKickoff(opts: { release?: boolean; failBoot?: boolean } = {}): Promise<string> {
  let slots = 1
  registry.admission = { cap: () => slots, memoryLow: () => false }
  const master = await working()
  const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
  await registry.send(r, 'the held task')
  const g = gate()
  otherGates.set(r, g.promise)
  if (opts.failBoot) failOther.add(r)
  slots = 2
  scheduleAgain()
  await vi.waitFor(() => expect(enteredOther.has(r)).toBe(true))
  await Promise.race([registry.pauseRun(r), sleep(300)])
  if (opts.release !== false) {
    g.open()
    await sleep(400)
  }
  return r
}
/** A child's boot resume picked by the scheduler, its fresh harness booting, held on `g`. */
async function bootNudgeBooting(): Promise<{ parent: string; child: string; g: ReturnType<typeof gate> }> {
  let slots = 2
  registry.admission = { cap: () => slots, memoryLow: () => false }
  const parent = await working()
  const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
  await registry.send(child, 'the original task')
  emits.get(child)!({ type: 'status', status: 'running' })
  await vi.waitFor(() => expect(registry.get(child)?.status).toBe('running'))
  const g = gate()
  otherGates.set(child, g.promise)
  registry.queueResume(child, now)
  slots = 3
  scheduleAgain()
  await vi.waitFor(() => expect(enteredOther.has(child)).toBe(true))
  return { parent, child, g }
}
const stopsOf = (id: string): number => registry.eventsAfter(id, 0).filter((r) => r.event.type === 'error' && r.event.stopped).length
/** A send's reason on the row once, and before the status it settles to. */
function reasonThenStatus(id: string, words: string, status: string): [number, boolean] {
  const rows = registry.eventsAfter(id, 0)
  const at = rows.findIndex((r) => r.event.type === 'error' && r.event.message === words)
  const count = rows.filter((r) => r.event.type === 'error' && r.event.message === words).length
  return [count, at >= 0 && rows.slice(at + 1).some((r) => r.event.type === 'status' && r.event.status === status)]
}
const orderOf = (id: string, words: Record<string, string>): string[] =>
  sends.filter((x) => x.id === id).map((x) => Object.entries(words).find(([, w]) => x.text.includes(w))?.[0] ?? 'other')
const scheduleAgain = (): void => (registry as unknown as { scheduler: { schedule: () => void } }).scheduler.schedule()

/** The model the transcript's row of his text says. */
const rowModelOf = (id: string, text: string): string | null | undefined =>
  registry.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'user-text' && r.event.text === text ? [r.event.model] : [])).at(-1)
const pausedRuns = (id: string) => sends.filter((s) => s.id === id && s.text.includes('<continue-paused-run>')).length
const his = (id: string, text: string) => sends.some((s) => s.id === id && s.text.includes(text))
type Owner = 'resumer' | 'him' | 'none'
/** What the cell judges of a thread: the model, the Fable stop and who owns it, the nudges. */
function state(id: string): { model: string | null | undefined; stop: Owner; shows: boolean; nudges: number } {
  const row = registry.resumer.rowOf(id)
  return {
    model: registry.get(id)?.model,
    stop: !row ? 'none' : row.halted ? 'him' : 'resumer',
    shows: registry.get(id)?.failure?.kind === 'rate_limited',
    nudges: continues(id)
  }
}
/** The stop back on Fable, owned as its path leaves it: the resumer's for the host's own move, his for his press. */
const backOnFable = (nudges = 0) => ({ model: FABLE, stop: path === 'auto' ? 'resumer' : 'him', shows: true, nudges })
/** The nudge went in on Opus: the row says Opus from that moment, and once that turn settles the next look keeps no
 *  stop (a press's stop, his, stays on the books until that look). */
async function expectMoved(id: string, nudges = 1): Promise<void> {
  expect(state(id)).toMatchObject({ model: OPUS, shows: false, nudges })
  emits.get(id)!({ type: 'status', status: 'idle' })
  await sleep(50)
  await registry.resumer.tick()
  expect(state(id)).toMatchObject({ model: OPUS, stop: 'none' })
}

/** The Opus harness for this thread's nudge has begun to boot: the row still says the model it had. */
async function booting(id: string): Promise<void> {
  await vi.waitFor(() => expect(entered.has(id)).toBe(true))
  expect(registry.get(id)?.model).toBe(FABLE)
}

/** The host's own look does not resume the stop before `at`, and does on the look after it (Fable has room). */
async function expectRetryAt(id: string, at: number): Promise<void> {
  room.own = true
  const before = continues(id)
  now = at - 1_000
  await registry.resumer.tick()
  await sleep(50)
  expect(continues(id)).toBe(before)
  now = at + 1_000
  await registry.resumer.tick()
  await sleep(50)
  expect(continues(id)).toBe(before + 1)
}

/** Two Fable children going on together: the first one's Opus boot has failed (quietly: its row as it was, its stop
 *  showing), the second one's boot has begun and is held. Neither row has changed. */
async function firstFailedSecondBooting(opts: { liveParent?: boolean } = {}): Promise<{ parent: string; first: string; second: string; openSecond: () => void }> {
  const { parent, kids } = await tree(2)
  // A parent with a turn of its own running: a live member, so his Pause has a turn to pause.
  if (opts.liveParent) {
    emits.get(parent)!({ type: 'status', status: 'running' })
    await vi.waitFor(() => expect(registry.get(parent)?.status).toBe('running'))
  }
  const gates = new Map(kids.map((id) => [id, gate()]))
  for (const id of kids) {
    failBoot.add(id)
    bootGates.set(id, gates.get(id)!.promise)
  }
  void go(kids).catch(() => {})
  await vi.waitFor(() => expect(entered.size).toBe(1))
  const first = [...entered][0]
  const second = kids.find((id) => id !== first)!
  failBoot.delete(second)
  gates.get(first)!.open()
  await vi.waitFor(() => expect(entered.has(second)).toBe(true))
  expect([registry.get(first)?.model, registry.get(second)?.model]).toEqual([FABLE, FABLE])
  expect([registry.get(first)?.failure?.kind, registry.get(second)?.failure?.kind]).toEqual(['rate_limited', 'rate_limited'])
  expect(registry.get(parent)?.status).toBe(opts.liveParent ? 'running' : 'idle')
  return { parent, first, second, openSecond: () => gates.get(second)!.open() }
}

interface Cell {
  cell: string
  /** Paths it runs on (both by default). */
  paths?: Path[]
  /** The cell does not hold on this path yet: the finding that fixes it (it.fails until then). */
  fails?: Partial<Record<Path, string>>
  run: () => Promise<void>
}

const CELLS: Cell[] = [
  // F. The stop claimed, the old Fable harness going down before the Opus harness boots.
  { cell: "F1 his Stop: nothing moves, the stop is his", run: async () => {
    const id = await fableStop()
    const g = gate()
    down.fable = g.promise
    const moving = go([id])
    // The old Fable harness has begun going down, its gate shut: the event comes now.
    await vi.waitFor(() => expect(disposingFable.has(id)).toBe(true))
    await registry.interrupt(id)
    g.open()
    await moving
    await sleep(50)
    expect(state(id)).toMatchObject({ model: FABLE, stop: 'him', nudges: 0 })
  } },
  { cell: "F2 Fable room comes back: nothing moves; the host goes on at its next eligible look", run: async () => {
    const id = await fableStop()
    const g = gate()
    down.fable = g.promise
    const moving = go([id])
    // The old Fable harness has begun going down, its gate shut: the event comes now.
    await vi.waitFor(() => expect(disposingFable.has(id)).toBe(true))
    room.own = true
    g.open()
    await moving
    await sleep(50)
    expect(state(id)).toMatchObject({ model: FABLE, nudges: 0 })
    // His press leaves the stop his. The host's own look counted its try: the next eligible look is its wait away.
    expect(state(id).stop).toBe(path === 'auto' ? 'resumer' : 'him')
    if (path === 'auto') await expectRetryAt(id, now + RESUME_BACKOFF_MS[1])
  } },
  { cell: "F3 a message to this thread: nothing moves, his message goes", run: async () => {
    const id = await fableStop()
    const g = gate()
    down.fable = g.promise
    const moving = go([id])
    // The old Fable harness has begun going down, its gate shut: the event comes now.
    await vi.waitFor(() => expect(disposingFable.has(id)).toBe(true))
    const mine = registry.send(id, 'my word', { by: { kind: 'owner' } })
    g.open()
    await Promise.all([moving, mine])
    await sleep(50)
    expect(state(id)).toMatchObject({ model: FABLE, nudges: 0 })
    expect(sends.filter((x) => x.id === id && x.text.includes('my word')).map((x) => x.model)).toEqual([FABLE])
  } },
  { cell: "F4 a message to its parent: the child goes on as Opus; the parent hears of it only when the child settles", run: async () => {
    const { parent, kids: [id] } = await tree(1)
    const reports = vi.spyOn(registry, 'deliverAgentReport')
    const told = () => reports.mock.calls.filter(([to, r]) => to === parent && r.agentId === id).length
    const g = gate()
    down.fable = g.promise
    const moving = go([id])
    // The old Fable harness has begun going down, its gate shut: the event comes now.
    await vi.waitFor(() => expect(disposingFable.has(id)).toBe(true))
    const mine = registry.send(parent, 'to the parent', { by: { kind: 'owner' } })
    g.open()
    await Promise.all([moving, mine])
    await sleep(50)
    expect(state(id)).toMatchObject({ model: OPUS, shows: false, nudges: 1 })
    expect(continues(parent)).toBe(0)
    expect(told()).toBe(0)
    // The child's resumed turn runs and settles: its report goes to the parent then, once.
    emits.get(id)!({ type: 'status', status: 'running' })
    await sleep(20)
    expect(told()).toBe(0)
    await expectMoved(id)
    await vi.waitFor(() => expect(told()).toBe(1))
    expect(continues(parent)).toBe(0)
  } },
  { cell: "F5 a restart before the Opus boot: on Fable, the stop as it was; a charged try keeps its time", run: async () => {
    const id = await fableStop()
    // The stop has aged past the first wait before the host's look charges its try.
    now += 3 * 60_000
    const charged = now
    down.fable = gate().promise
    void go([id])
    await vi.waitFor(() => expect(disposingFable.has(id)).toBe(true))
    expect([registry.get(id)?.model, registry.resumer.made(id)]).toEqual([FABLE, path === 'auto' ? 1 : 0])
    await comeBack({ fable: true })
    expect(state(id)).toMatchObject(backOnFable())
    // With Fable's room back, the host does not spend a second try before the first one's wait.
    if (path === 'auto') await expectRetryAt(id, charged + RESUME_BACKOFF_MS[1])
  } },

  // O. The Opus harness boots for the nudge alone; the row says Fable until the nudge is in.
  { cell: "O1 the boot comes up: the row says Fable while it boots and Opus once the nudge is in", run: async () => {
    const id = await fableStop()
    const g = gate()
    bootGates.set(id, g.promise)
    const moving = go([id])
    await booting(id)
    g.open()
    await moving
    await sleep(50)
    await expectMoved(id)
  } },
  { cell: "O2 the boot fails: the row as it was, Fable with its stop showing, its age and one charged try; the next eligible look resumes it", run: async () => {
    const id = await fableStop()
    const age = registry.resumer.rowOf(id)?.stoppedAt
    failBoot.add(id)
    await go([id]).catch(() => {})
    await sleep(50)
    expect(state(id)).toMatchObject(backOnFable())
    expect(registry.get(id)?.status).toBe('idle')
    if (path === 'auto') {
      const row = registry.resumer.rowOf(id)!
      expect([row.stoppedAt, registry.resumer.made(id), row.triedAt]).toEqual([age, 1, now])
      room.opus = false
      await expectRetryAt(id, now + RESUME_BACKOFF_MS[1])
    }
  } },
  { cell: "O2b the Opus boot fails on every try: the row stays as it was each time, and the give-up names why the boot failed", run: async () => {
    const id = await fableStop()
    if (path === 'press') {
      room.opus = true
      failBoot.add(id)
      const result = await registry.batch('continueAsFallback', [id])
      expect(result.failed).toEqual([{ sessionId: id, error: 'harness did not start' }])
      expect(state(id)).toMatchObject(backOnFable())
      return
    }
    room.opus = true
    // A nudge that never went in spends none of the night's three (cdee9b49a): past the third the host tries an hour
    // apart, until the stop is stale, and only then gives it up.
    let tries = 0
    while (!noticesOf(id).some((m) => m.includes('harness did not start')) && tries < 48) {
      failBoot.add(id)
      now += RESUME_BACKOFF_MS[RESUME_BACKOFF_MS.length - 1] + 60_000
      await registry.resumer.tick()
      await sleep(50)
      tries++
      expect(state(id)).toMatchObject({ model: FABLE, shows: true, nudges: 0 })
    }
    expect(registry.resumer.made(id)).toBeGreaterThan(RESUME_CAP)
    // One notice, two sentences: the give-up's words, then why the last boot failed.
    expect(noticesOf(id).filter((m) => m.includes('harness did not start'))).toEqual([expect.stringMatching(/^Stopped more than a day ago, waiting for you.*\. The last try could not start Opus 5\.6: harness did not start\.$/)])
  } },
  { cell: "O2c an Opus boot fails on one try, a later try stands down before its boot: the give-up does not name the older try's failure as the last one's", run: async () => {
    const id = await fableStop()
    room.opus = true
    failBoot.add(id)
    if (path === 'press') {
      expect((await registry.batch('continueAsFallback', [id])).failed).toEqual([{ sessionId: id, error: 'harness did not start' }])
      room.held = false
      const second = await registry.batch('continueAsFallback', [id])
      expect(second.failed.map((f) => f.error).join(' ')).not.toContain('harness did not start')
      return
    }
    now += RESUME_BACKOFF_MS[2] + 60_000
    await registry.resumer.tick()
    await sleep(50)
    // The held Opus account is full from here: each later try is charged and stands down before its boot.
    room.held = false
    for (let n = 1; n <= RESUME_CAP; n++) {
      now += RESUME_BACKOFF_MS[2] + 60_000
      await registry.resumer.tick()
      await sleep(50)
    }
    expect(registry.resumer.made(id)).toBe(RESUME_CAP)
    expect(noticesOf(id).some((m) => m.includes('harness did not start'))).toBe(false)
  } },
  { cell: "O3 the nudge stands down (Fable room back while it boots): Fable with its stop", run: async () => {
    const id = await fableStop()
    const g = gate()
    bootGates.set(id, g.promise)
    const moving = go([id])
    await booting(id)
    room.own = true
    g.open()
    await moving
    await sleep(50)
    expect(state(id)).toMatchObject(backOnFable())
  } },
  { cell: "O3b Fable room back while the Opus harness boots, then his message before the boot ends: his turn boots its own Fable harness; nothing goes in on Opus", run: async () => {
    const id = await fableStop()
    const g = gate()
    bootGates.set(id, g.promise)
    const moving = go([id])
    await booting(id)
    room.own = true
    const mine = registry.send(id, 'my word', { by: { kind: 'owner' } })
    await sleep(20)
    g.open()
    await Promise.all([moving.catch(() => {}), mine])
    await vi.waitFor(() => expect(sentText(id, 'my word')).toBe(1))
    await sleep(50)
    expect(sends.filter((x) => x.id === id && x.text.includes('my word')).map((x) => x.model)).toEqual([FABLE])
    expect([rowModelOf(id, 'my word'), registry.get(id)?.model, continues(id)]).toEqual([FABLE, FABLE, 0])
  } },
  { cell: "O3c O3b with the Opus boot failing as his word puts it down: no error lands on his row, and his turn goes once on Fable", run: async () => {
    const id = await fableStop()
    const g = gate()
    bootGates.set(id, g.promise)
    failBoot.add(id)
    const moving = go([id])
    await booting(id)
    room.own = true
    const mine = registry.send(id, 'my word', { by: { kind: 'owner' } })
    await sleep(20)
    g.open()
    await Promise.all([moving.catch(() => {}), mine])
    await vi.waitFor(() => expect(sentText(id, 'my word')).toBe(1))
    await sleep(50)
    expect(registry.eventsAfter(id, 0).some((r) => r.event.type === 'error' && r.event.message.includes('harness did not start'))).toBe(false)
    expect(sends.filter((x) => x.id === id && x.text.includes('my word')).map((x) => x.model)).toEqual([FABLE])
    expect([registry.get(id)?.status, registry.get(id)?.model, continues(id)]).not.toContain('error')
  } },
  { cell: "O4 his Stop while it boots: Fable, the stop his", run: async () => {
    const id = await fableStop()
    const g = gate()
    bootGates.set(id, g.promise)
    const moving = go([id])
    await booting(id)
    await registry.interrupt(id)
    g.open()
    await moving
    await sleep(50)
    expect(state(id)).toMatchObject({ model: FABLE, stop: 'him', nudges: 0 })
  } },
  { cell: "O5 the first boot fails, a restart while the second boots: both on Fable with their stops", run: async () => {
    const { first, second } = await firstFailedSecondBooting()
    await comeBack()
    expect(state(first)).toMatchObject(backOnFable())
    expect(state(second)).toMatchObject(backOnFable())
  } },
  { cell: "O6 a restart while the Opus harness boots: Fable with its stop; a charged try keeps its time", run: async () => {
    const id = await fableStop()
    now += 3 * 60_000
    const charged = now
    bootGates.set(id, gate().promise)
    void go([id])
    await booting(id)
    await comeBack({ fable: true })
    expect(state(id)).toMatchObject(backOnFable())
    if (path === 'auto') await expectRetryAt(id, charged + RESUME_BACKOFF_MS[1])
  } },
  { cell: "O7 his Stop of the tree after the first boot failed, the second booting, then a restart: the first stays his and is never nudged", run: async () => {
    const { parent, first, second } = await firstFailedSecondBooting()
    await Promise.race([registry.stopSubtree(parent), sleep(300)])
    await comeBack()
    expect(state(first)).toMatchObject({ model: FABLE, stop: 'him', shows: true, nudges: 0 })
    expect(state(second)).toMatchObject({ model: FABLE, stop: 'him', nudges: 0 })
    room.own = true
    now += RESUME_BACKOFF_MS[2] + 60_000
    await registry.resumer.tick()
    await sleep(50)
    expect([continues(first), continues(second)]).toEqual([0, 0])
  } },
  { cell: "O8 his Pause of the tree (its parent at work) after the first boot failed, the second booting, then a restart: paused; his Resume, by the control, continues the parent and gives the host's own stop back", run: async () => {
    const { parent, first } = await firstFailedSecondBooting({ liveParent: true })
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    expect([registry.get(parent)?.status, registry.get(parent)?.treeHasPaused]).toEqual(['paused', true])
    await comeBack()
    expect([registry.get(parent)?.status, registry.get(parent)?.treeHasPaused]).toEqual(['paused', true])
    expect(state(first)).toMatchObject({ model: FABLE, stop: 'him', shows: true, nudges: 0 })
    expect(registry.resumer.rowOf(first)?.paused ?? null).toBe(path === 'auto' ? 'owed' : null)
    const resumed = await registry.resumeAllPaused()
    expect(resumed.attempted).toEqual([parent])
    expect(pausedRuns(parent)).toBe(1)
    expect(state(first).stop).toBe(path === 'auto' ? 'resumer' : 'him')
  } },
  { cell: "O8b his Pause and Resume of the tree (its parent at work) while the second still boots: the Resume continues the parent and lifts the pause before the gate opens; the second sends nothing; the host's own stop is the resumer's", run: async () => {
    const { parent, first, second, openSecond } = await firstFailedSecondBooting({ liveParent: true })
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    expect([registry.get(parent)?.status, registry.get(parent)?.treeHasPaused]).toEqual(['paused', true])
    if (path === 'auto') expect(registry.resumer.rowOf(first)?.paused).toBe('owed')
    const resumed = await registry.resumeAllPaused()
    expect(resumed.attempted).toEqual([parent])
    expect([pausedRuns(parent), registry.get(parent)?.status]).toEqual([1, 'running'])
    expect(registry.resumer.rowOf(first)?.paused ?? null).toBe(null)
    openSecond()
    await sleep(100)
    expect(state(first)).toMatchObject({ model: FABLE, stop: path === 'auto' ? 'resumer' : 'him', shows: true, nudges: 0 })
    expect(state(second)).toMatchObject({ model: FABLE, nudges: 0 })
    expect(pausedRuns(parent)).toBe(1)
    room.opus = false
    if (path === 'auto') await expectRetryAt(first, now + RESUME_BACKOFF_MS[1])
  } },
  { cell: "O8c his Pause of a tree whose only work is its booting nudge (the parent at rest): the parent reads paused for the tree; his Resume, by the control, with both models full, sends the parent nothing and gives the host's own stop back; Fable's room for the retry", run: async () => {
    const { parent, first, openSecond } = await firstFailedSecondBooting()
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    expect([registry.get(parent)?.status, registry.get(parent)?.treeHasPaused]).toEqual(['paused', true])
    openSecond()
    await sleep(100)
    expect(state(first)).toMatchObject({ model: FABLE, stop: 'him', shows: true, nudges: 0 })
    room.own = false
    room.opus = false
    const resumed = await registry.resumeAllPaused()
    expect(resumed.attempted).toEqual([parent])
    await sleep(50)
    expect([pausedRuns(parent), continues(parent), pausedRuns(first), continues(first)]).toEqual([0, 0, 0, 0])
    expect(registry.get(parent)?.status).toBe('idle')
    expect(state(first).stop).toBe(path === 'auto' ? 'resumer' : 'him')
    if (path === 'auto') await expectRetryAt(first, now + RESUME_BACKOFF_MS[1])
  } },
  { cell: "O8d O8c's Pause, the boot ended, then his follow-up to the first child (queued, its own row never paused); Fable's room and his Resume, by the control: his text reaches Fable once, no continuation to either thread", run: async () => {
    const { parent, first, openSecond } = await firstFailedSecondBooting()
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    openSecond()
    await sleep(100)
    expect(registry.get(first)?.status).not.toBe('paused')
    expect(await registry.send(first, 'my follow-up', { by: { kind: 'owner' } })).toBe('queued')
    room.own = true
    room.opus = false
    const resumed = await registry.resumeAllPaused()
    expect(resumed.attempted).toEqual([parent])
    await vi.waitFor(() => expect(sentText(first, 'my follow-up')).toBe(1))
    await sleep(50)
    expect([sentText(first, 'my follow-up'), continues(first), pausedRuns(first), continues(parent), pausedRuns(parent)]).toEqual([1, 0, 0, 0, 0])
    expect(sends.filter((x) => x.id === first && x.text.includes('my follow-up')).map((x) => x.model)).toEqual([FABLE])
  } },
  { cell: "O8e O8c's Pause, his follow-up to the first child queued, then his Stop of the tree; the boot ends: his text goes once the child is at rest and unpaused, as a stopped turn's does; no continuation", run: async () => {
    const { parent, first, openSecond } = await firstFailedSecondBooting()
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    expect(await registry.send(first, 'my follow-up', { by: { kind: 'owner' } })).toBe('queued')
    room.own = true
    room.opus = false
    const stopped = await registry.batch('stop', [parent])
    expect(stopped.attempted).toEqual([parent])
    expect(registry.get(parent)?.status).not.toBe('paused')
    openSecond()
    await vi.waitFor(() => expect(sentText(first, 'my follow-up')).toBe(1))
    now += RESUME_BACKOFF_MS[2] + 60_000
    await registry.resumer.tick()
    await sleep(100)
    expect([sentText(first, 'my follow-up'), continues(first), pausedRuns(first), continues(parent), pausedRuns(parent)]).toEqual([1, 0, 0, 0, 0])
    expect(sends.filter((x) => x.id === first && x.text.includes('my follow-up')).map((x) => x.model)).toEqual([FABLE])
  } },
  { cell: "O8f the child's Opus boot still held: his Pause, his correction to that child queued, Fable's room and his Resume by the control, then the boot ends: the correction goes once on its own Fable harness, nothing goes in on Opus", run: async () => {
    const { parent, kids: [id] } = await tree(1)
    const g = gate()
    bootGates.set(id, g.promise)
    const moving = go([id])
    await booting(id)
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    expect(registry.get(parent)?.status).toBe('paused')
    expect(await registry.send(id, 'my correction', { by: { kind: 'owner' } })).toBe('queued')
    room.own = true
    room.opus = false
    const resumed = await Promise.race([registry.resumeAllPaused(), sleep(1_000).then(() => null)])
    expect(resumed?.attempted).toEqual([parent])
    g.open()
    await moving.catch(() => {})
    await vi.waitFor(() => expect(sentText(id, 'my correction')).toBe(1))
    await sleep(50)
    expect(sends.filter((x) => x.id === id && x.text.includes('my correction')).map((x) => x.model)).toEqual([FABLE])
    expect([rowModelOf(id, 'my correction'), registry.get(id)?.model, continues(id), pausedRuns(parent)]).toEqual([FABLE, FABLE, 0, 0])
  } },
  { cell: "O8g O8d's paused parent and its child's queued follow-up, Fable's room back, then his Archive of the parent: nothing is sent", run: async () => {
    const { parent, first, openSecond } = await firstFailedSecondBooting()
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    openSecond()
    await sleep(100)
    expect(await registry.send(first, 'my follow-up', { by: { kind: 'owner' } })).toBe('queued')
    room.own = true
    room.opus = false
    const archived = await registry.batch('archive', [parent])
    expect(archived.attempted).toEqual([parent])
    await sleep(100)
    now += RESUME_BACKOFF_MS[2] + 60_000
    await registry.resumer.tick()
    await sleep(100)
    expect([sentText(first, 'my follow-up'), continues(first), continues(parent), pausedRuns(parent)]).toEqual([0, 0, 0, 0])
  } },
  { cell: "O12 his Pause all of a live master and a live batch root whose child's Opus boot is held: the root is paused twice, its record kept; the boot ends; his Resume, by the control, continues the root's real turn once", run: async () => {
    const master = await working()
    registry.setMaster(master, true)
    openBatches([master])
    const batchRoot = await working({ masterId: master })
    const id = await fableStop(batchRoot)
    const g = gate()
    bootGates.set(id, g.promise)
    void go([id]).catch(() => {})
    await booting(id)
    const pauses = vi.spyOn(registry as unknown as { pauseTree: (id: string) => Promise<void> }, 'pauseTree')
    const paused = await Promise.race([registry.batch('pause', [master, batchRoot]), sleep(1_000).then(() => null)])
    expect(paused?.attempted.slice().sort()).toEqual([master, batchRoot].sort())
    expect(pauses.mock.calls.filter(([r]) => r === batchRoot).length).toBe(2)
    expect([registry.get(master)?.status, registry.get(batchRoot)?.status]).toEqual(['paused', 'paused'])
    g.open()
    await sleep(100)
    expect(state(id)).toMatchObject({ model: FABLE, shows: true, nudges: 0 })
    const resumed = await registry.resumeAllPaused()
    expect(resumed.attempted.slice().sort()).toEqual([master, batchRoot].sort())
    await sleep(50)
    expect([pausedRuns(batchRoot), pausedRuns(master), continues(batchRoot), continues(id), pausedRuns(id)]).toEqual([1, 1, 0, 0, 0])
    expect([registry.get(master)?.status, registry.get(batchRoot)?.status]).toEqual(['running', 'running'])
  } },
  { cell: "O13 his Pause and Resume of a working master whose batch holds a thread behind after: the held thread stays queued and starts only when its sibling settles", run: async () => {
    const master = await working()
    registry.setMaster(master, true)
    openBatches([master])
    const a = await working({ masterId: master })
    const b = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master, queue: true, after: a })).id
    await registry.send(b, 'do it')
    await sleep(50)
    expect(registry.get(b)?.status).toBe('queued')
    await Promise.race([registry.batch('pause', [master]), sleep(1_000)])
    // A batch thread waiting to start pauses as a queued row (R1-O2); his Resume gives it back to the scheduler.
    expect([registry.get(master)?.status, registry.get(a)?.status, registry.get(b)?.status]).toEqual(['paused', 'paused', 'paused'])
    await registry.resumeAllPaused()
    await sleep(100)
    expect([registry.get(b)?.status, sentText(b, 'do it')]).toEqual(['queued', 0])
    // Its sibling settles: the scheduler lets it go, once.
    emits.get(a)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(b, 'do it')).toBe(1))
  } },
  { cell: "O14 his Pause while his Resume of a paused row still boots its harness: the row stays paused and sends nothing; his next Resume continues it once", run: async () => {
    const parent = await working()
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    expect(registry.get(parent)?.status).toBe('paused')
    const g = gate()
    otherGates.set(parent, g.promise)
    const resuming = registry.resumeAllPaused()
    await vi.waitFor(() => expect(enteredOther.has(parent)).toBe(true))
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    g.open()
    await resuming
    await sleep(50)
    expect([registry.get(parent)?.status, pausedRuns(parent)]).toEqual(['paused', 0])
    otherGates.delete(parent)
    await registry.resumeAllPaused()
    await sleep(50)
    expect([registry.get(parent)?.status, pausedRuns(parent)]).toEqual(['running', 1])
  } },
  { cell: "O14b his Pause all while his Resume of a master still boots its harness: the master's batch thread, reached by the cascade after his Pause, stays paused too", run: async () => {
    const master = await working()
    registry.setMaster(master, true)
    openBatches([master])
    const a = await working({ masterId: master })
    await Promise.race([registry.batch('pause', [master]), sleep(1_000)])
    expect([registry.get(master)?.status, registry.get(a)?.status]).toEqual(['paused', 'paused'])
    const g = gate()
    otherGates.set(master, g.promise)
    const resuming = registry.batch('resume', [master])
    await vi.waitFor(() => expect(enteredOther.has(master)).toBe(true))
    await Promise.race([registry.batch('pause', [master]), sleep(1_000)])
    g.open()
    await resuming
    await sleep(100)
    expect([registry.get(master)?.status, registry.get(a)?.status, pausedRuns(master), pausedRuns(a)]).toEqual(['paused', 'paused', 0, 0])
  } },
  { cell: "O14c his Pause again while a paused row's continuation is taken but its answer is still to come (Codex's turn/start): the row stays paused with its record and its harness is stopped; his next Resume continues it", run: async () => {
    const parent = await working()
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    const g = gate()
    holdAccept.set(parent, g.promise)
    const resuming = registry.resumeAllPaused()
    await vi.waitFor(() => expect(accepting.has(parent)).toBe(true))
    interrupted.clear()
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    g.open()
    await resuming
    await sleep(50)
    expect([registry.get(parent)?.status, interrupted.has(parent)]).toEqual(['paused', true])
    holdAccept.delete(parent)
    await registry.resumeAllPaused()
    await sleep(50)
    expect([registry.get(parent)?.status, pausedRuns(parent)]).toEqual(['running', 2])
  } },
  { cell: "O14d his Pause of a resumed master while its local batch thread's Resume still boots: the far share of the Resume is not sent after his Pause", run: async () => {
    const master = await working()
    registry.setMaster(master, true)
    openBatches([master])
    const a = await working({ masterId: master })
    await Promise.race([registry.batch('pause', [master]), sleep(1_000)])
    cascades.length = 0
    const g = gate()
    otherGates.set(a, g.promise)
    const resuming = registry.batch('resume', [master])
    await vi.waitFor(() => expect(enteredOther.has(a)).toBe(true))
    expect(registry.get(master)?.status).toBe('running')
    await Promise.race([registry.batch('pause', [master]), sleep(1_000)])
    g.open()
    await resuming
    await sleep(100)
    expect(cascades).toEqual(['pause'])
    expect([registry.get(master)?.status, registry.get(a)?.status]).toEqual(['paused', 'paused'])
  } },
  { cell: "O22 a boot resume queued behind the running cap for a child, his Pause of its tree, then a free slot and his Start now: the resume is refused and kept, nothing is queued or sent; his tree Resume sends one boot nudge", run: async () => {
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the original task')
    emits.get(child)!({ type: 'status', status: 'running' })
    await vi.waitFor(() => expect(registry.get(child)?.status).toBe('running'))
    // The host came back with the child's turn cut and no slot: it waits in the queue with its boot nudge.
    registry.queueResume(child, now)
    expect(registry.get(child)?.status).toBe('queued')
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    expect([registry.get(parent)?.status, registry.get(child)?.status]).toEqual(['paused', 'queued'])
    await expect(registry.startQueued(child)).rejects.toThrow('its tree is paused')
    // A slot frees: the scheduler looks again, and passes it over.
    scheduleAgain()
    await sleep(400)
    expect([registry.get(child)?.status, registry.queueList(child).length, sentText(child, '<host-restarted>'), sentText(child, 'the original task')]).toEqual(['queued', 0, 0, 1])
    await registry.resumeAllPaused()
    await vi.waitFor(() => expect(sentText(child, '<host-restarted>')).toBe(1))
    await sleep(400)
    expect([sentText(child, '<host-restarted>'), sentText(child, 'the original task')]).toEqual([1, 1])
  } },
  { cell: "O23a his Resume of a stopped thread, its fresh harness still booting, then his Pause: no recovery nudge goes, and the thread stays paused with its record", run: async () => {
    const id = await stoppedThread()
    const g = gate()
    otherGates.set(id, g.promise)
    const resuming = registry.resumeStopped(id)
    await vi.waitFor(() => expect(enteredOther.has(id)).toBe(true))
    await Promise.race([registry.pauseRun(id), sleep(300)])
    g.open()
    const went = await resuming
    await sleep(50)
    expect([went, sentText(id, '<host-restarted>'), registry.get(id)?.status, store.pauseRecord(id) !== null]).toEqual([false, 0, 'paused', true])
  } },
  { cell: "O23b his Resume of a stopped thread, the driver preparing the recovery nudge (Claude's reload), then his Pause: the nudge stands down at the driver, and the thread stays paused with its record", run: async () => {
    const id = await stoppedThread()
    const g = gate()
    holdSend.set(id, g.promise)
    const resuming = registry.resumeStopped(id)
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    await Promise.race([registry.pauseRun(id), sleep(300)])
    g.open()
    const went = await resuming.catch(() => false)
    await sleep(50)
    expect([went, sentText(id, '<host-restarted>'), registry.get(id)?.status, store.pauseRecord(id) !== null]).toEqual([false, 0, 'paused', true])
  } },
  { cell: "O23c his Resume of a stopped thread, the recovery nudge taken and its answer still to come (Codex's turn/start), then his Pause: the turn it opened is stopped, and the thread stays paused with its record", run: async () => {
    const id = await stoppedThread()
    const g = gate()
    holdAccept.set(id, g.promise)
    const resuming = registry.resumeStopped(id)
    await vi.waitFor(() => expect(accepting.has(id)).toBe(true))
    interrupted.clear()
    await Promise.race([registry.pauseRun(id), sleep(300)])
    g.open()
    const went = await resuming.catch(() => false)
    await sleep(50)
    expect([went, interrupted.has(id), registry.get(id)?.status, store.pauseRecord(id) !== null]).toEqual([false, true, 'paused', true])
  } },
  { cell: "O24 a child's harness says its native transcript is gone; the child settles and his Pause of its working parent lands before the recovery looks: the replay sends nothing", run: async () => {
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the original task')
    emits.get(child)!({ type: 'status', status: 'running' })
    await vi.waitFor(() => expect(registry.get(child)?.status).toBe('running'))
    lostCalls.get(child)!()
    emits.get(child)!({ type: 'status', status: 'idle' })
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    expect([registry.get(parent)?.status, registry.get(child)?.status]).toEqual(['paused', 'idle'])
    await sleep(800)
    expect([continues(child), pausedRuns(child)]).toEqual([0, 0])
  } },
  { cell: "O25 a child queued at the running cap with its message held, his Pause of its parent, then a free slot: no start and no spin (a timer fires), Start now refused with the reason; his tree Resume starts it once", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    // The held message is the start the scheduler owes (its one record), no follow-up in the message queue.
    expect([registry.get(child)?.status, registry.queueList(child).length, store.owedStart(child)?.input.text]).toEqual(['queued', 0, 'the held task'])
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    expect([registry.get(parent)?.status, registry.get(child)?.status]).toEqual(['paused', 'queued'])
    await expect(registry.startQueued(child)).rejects.toThrow('its tree is paused')
    // The scheduler's picks of the child; a spin is cut after a few laps so the cell can judge it.
    const scheduler = (registry as unknown as { scheduler: { dispose: () => void } }).scheduler
    const startQueued = registry.startQueued.bind(registry)
    let picks = 0
    vi.spyOn(registry, 'startQueued').mockImplementation(async (id) => {
      if (id === child && ++picks >= 20) scheduler.dispose()
      return startQueued(id)
    })
    // A slot frees: the loop yields, and a timer fires.
    slots = 2
    scheduleAgain()
    const fired = await new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 50))
    await sleep(300)
    expect([fired, picks, registry.get(child)?.status, store.owedStart(child)?.state, sentText(child, 'the held task')]).toEqual([true, 0, 'queued', 'waiting', 0])
    await registry.resumeAllPaused()
    await vi.waitFor(() => expect(sentText(child, 'the held task')).toBe(1))
    await sleep(400)
    expect([picks, sentText(child, 'the held task'), registry.queueList(child).length]).toEqual([1, 1, 0])
  } },
  { cell: "O26 a child's queued kickoff taken by the scheduler, its harness booting, then his Pause of its parent: no handoff; his tree Resume sends the kickoff once with its text, and no continuation", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    expect(registry.get(child)?.status).toBe('queued')
    // A slot frees: the scheduler takes the kickoff, and the child's harness boots, held.
    const g = gate()
    otherGates.set(child, g.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(enteredOther.has(child)).toBe(true))
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    g.open()
    await sleep(300)
    // Paused as a queued row: its kickoff never went.
    expect([registry.get(child)?.status, sentText(child, 'the held task')]).toEqual(['paused', 0])
    await registry.resumeAllPaused()
    await vi.waitFor(() => expect(sentText(child, 'the held task')).toBe(1))
    await sleep(400)
    expect([sentText(child, 'the held task'), pausedRuns(child)]).toEqual([1, 0])
  } },
  { cell: "O26b O26, then the host restarts while the tree stays paused: his tree Resume sends the exact brief once, and no continuation", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    const g = gate()
    otherGates.set(child, g.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(enteredOther.has(child)).toBe(true))
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    g.open()
    await sleep(300)
    expect(sentText(child, 'the held task')).toBe(0)
    // The host restarts with the tree still paused.
    await comeBack({ fable: true })
    await sleep(300)
    expect(sentText(child, 'the held task')).toBe(0)
    await registry.resumeAllPaused()
    await vi.waitFor(() => expect(sentText(child, 'the held task')).toBe(1))
    await sleep(400)
    expect([sentText(child, 'the held task'), pausedRuns(child)]).toEqual([1, 0])
  } },
  { cell: "O26c O26, then a second Pause while the released kickoff prepares: nothing goes until his next Resume, then the kickoff once, and no continuation", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    const g = gate()
    otherGates.set(child, g.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(enteredOther.has(child)).toBe(true))
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    g.open()
    await sleep(300)
    // His Resume releases the kickoff; its prep is held, and he pauses again.
    const prep = gate()
    holdPrep.set(child, prep.promise)
    void registry.resumeAllPaused()
    await vi.waitFor(() => expect(preparing.has(child)).toBe(true))
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    prep.open()
    await sleep(400)
    expect(sentText(child, 'the held task')).toBe(0)
    await registry.resumeAllPaused()
    await vi.waitFor(() => expect(sentText(child, 'the held task')).toBe(1))
    await sleep(400)
    expect([sentText(child, 'the held task'), pausedRuns(child)]).toEqual([1, 0])
  } },
  { cell: "O26d O26 with his Resume before the child's boot ends: the kickoff returns first, then his Resume sends the brief once; no continuation, no stop row, and the Resume does not throw", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    const g = gate()
    otherGates.set(child, g.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(enteredOther.has(child)).toBe(true))
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    const resuming = registry.resumeAllPaused().then(() => 'resumed', (err: unknown) => String(err))
    await sleep(100)
    g.open()
    expect(await resuming).toBe('resumed')
    await vi.waitFor(() => expect(sentText(child, 'the held task')).toBe(1))
    await sleep(400)
    const stops = registry.eventsAfter(child, 0).filter((r) => r.event.type === 'error' && r.event.stopped).length
    expect([sentText(child, 'the held task'), pausedRuns(child), stops]).toEqual([1, 0, 0])
  } },
  { cell: "O26e O26 with his Stop of the child before its boot ends, then his tree Resume: the brief is never sent, one stop row, and the queue is empty", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    const g = gate()
    otherGates.set(child, g.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(enteredOther.has(child)).toBe(true))
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    const stopping = registry.stopRun(child, { person: true })
    await sleep(100)
    g.open()
    await Promise.race([stopping, sleep(1000)])
    await sleep(300)
    await registry.resumeAllPaused()
    await sleep(600)
    const stops = registry.eventsAfter(child, 0).filter((r) => r.event.type === 'error' && r.event.stopped).length
    expect([sentText(child, 'the held task'), stops, registry.queueList(child).length]).toEqual([0, 1, 0])
  } },
  { cell: "O30 a master's batch thread (a root) queued at the cap, its kickoff taken and its harness booting, then his Pause of it: nothing goes while it is paused; his Resume sends the brief once, and no continuation", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const batchRoot = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(batchRoot, 'the held task')
    expect(registry.get(batchRoot)?.status).toBe('queued')
    const g = gate()
    otherGates.set(batchRoot, g.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(enteredOther.has(batchRoot)).toBe(true))
    await Promise.race([registry.pauseRun(batchRoot), sleep(300)])
    g.open()
    await sleep(1000)
    expect([registry.get(batchRoot)?.status, sentText(batchRoot, 'the held task')]).toEqual(['paused', 0])
    await registry.resumeAllPaused()
    await vi.waitFor(() => expect(sentText(batchRoot, 'the held task')).toBe(1))
    await sleep(400)
    expect([sentText(batchRoot, 'the held task'), pausedRuns(batchRoot)]).toEqual([1, 0])
  } },
  { cell: "O30b O30, then the host restarts while it stays paused: nothing goes while it is paused; his Resume sends the brief once, and no continuation", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const batchRoot = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(batchRoot, 'the held task')
    const g = gate()
    otherGates.set(batchRoot, g.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(enteredOther.has(batchRoot)).toBe(true))
    await Promise.race([registry.pauseRun(batchRoot), sleep(300)])
    g.open()
    await sleep(300)
    await comeBack({ fable: true })
    await sleep(1000)
    expect([registry.get(batchRoot)?.status, sentText(batchRoot, 'the held task')]).toEqual(['paused', 0])
    await registry.resumeAllPaused()
    await vi.waitFor(() => expect(sentText(batchRoot, 'the held task')).toBe(1))
    await sleep(400)
    expect([sentText(batchRoot, 'the held task'), pausedRuns(batchRoot)]).toEqual([1, 0])
  } },
  { cell: "O27 a boot resume queued behind the cap, his Pause of its tree, then the host restarts with a free slot: the record is kept and nothing is sent; his tree Resume sends one boot nudge and never the original task again", run: async () => {
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the original task')
    emits.get(child)!({ type: 'status', status: 'running' })
    await vi.waitFor(() => expect(registry.get(child)?.status).toBe('running'))
    registry.queueResume(child, now)
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    expect([registry.get(parent)?.status, registry.get(child)?.status]).toEqual(['paused', 'queued'])
    // The host restarts with room: its boot resume runs over the saved records.
    await comeBack({ fable: true })
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    await sleep(300)
    expect([store.listResumeAfterBoot().some((r) => r.sessionId === child), registry.get(child)?.status, sentText(child, '<host-restarted>')]).toEqual([true, 'queued', 0])
    await registry.resumeAllPaused()
    await vi.waitFor(() => expect(sentText(child, '<host-restarted>')).toBe(1))
    await sleep(400)
    expect([sentText(child, '<host-restarted>'), sentText(child, 'the original task')]).toEqual([1, 1])
  } },
  { cell: "O30c O30, then his Remove from queue of the paused thread: the brief is no follow-up in its message queue, the Remove cancels the owed start itself (kept exactly for a Restore), and his Resume sends nothing", run: async () => {
    const r = await pausedKickoff()
    expect(registry.queueList(r).length).toBe(0)
    await registry.batch('unqueue', [r])
    // The owed start is cancelled, kept exactly, and the thread has left the queue (archived, as the fleet's Remove leaves it).
    expect([store.owedStart(r)?.state, store.owedStart(r)?.input.text, registry.get(r)?.archived]).toEqual(['cancelled', 'the held task', true])
    await registry.resumeAllPaused()
    await sleep(600)
    expect(sentText(r, 'the held task')).toBe(0)
  } },
  { cell: "O30d O30b, then a correction he queues while it stays paused: his Resume sends the brief first, then the correction after the brief's turn; each once", run: async () => {
    const r = await pausedKickoff()
    await comeBack({ fable: true })
    await registry.send(r, 'the correction')
    await registry.resumeAllPaused()
    await vi.waitFor(() => expect(sentText(r, 'the held task')).toBe(1))
    expect(sentText(r, 'the correction')).toBe(0)
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(400)
    const order = sends.filter((x) => x.id === r).map((x) => (x.text.includes('the held task') ? 'brief' : x.text.includes('the correction') ? 'correction' : 'other'))
    expect(order).toEqual(['brief', 'correction'])
  } },
  { cell: "O30e O30 with the kickoff's boot still held when the host closes and reopens while paused: his Resume sends the brief once through the queued start, and no continuation", run: async () => {
    const r = await pausedKickoff({ release: false })
    await comeBack({ fable: true })
    otherGates.delete(r)
    await sleep(300)
    expect(sentText(r, 'the held task')).toBe(0)
    await registry.resumeAllPaused()
    await vi.waitFor(() => expect(sentText(r, 'the held task')).toBe(1))
    await sleep(400)
    expect([sentText(r, 'the held task'), pausedRuns(r)]).toEqual([1, 0])
  } },
  { cell: "O30f O30 with the kickoff's boot failing after his Pause: his Resume sends the brief once through the queued start, and no continuation", run: async () => {
    const r = await pausedKickoff({ failBoot: true })
    expect(registry.get(r)?.status).toBe('paused')
    await registry.resumeAllPaused()
    await vi.waitFor(() => expect(sentText(r, 'the held task')).toBe(1))
    await sleep(400)
    expect([sentText(r, 'the held task'), pausedRuns(r)]).toEqual([1, 0])
  } },
  { cell: "O26f a child's queued kickoff taken, its harness booting, then his Stop of the child: the Stop waits for that kickoff's stand-down, then one stop, nothing sent", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    const g = gate()
    otherGates.set(child, g.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(enteredOther.has(child)).toBe(true))
    let stopped = false
    const stopping = registry.stopRun(child, { person: true }).then(() => void (stopped = true))
    await sleep(300)
    // The boot is still held: his Stop has not answered yet.
    expect(stopped).toBe(false)
    g.open()
    await Promise.race([stopping, sleep(1000)])
    await sleep(200)
    const stops = registry.eventsAfter(child, 0).filter((r) => r.event.type === 'error' && r.event.stopped).length
    expect([stopped, stops, sentText(child, 'the held task'), registry.queueList(child).length]).toEqual([true, 1, 0, 0])
  } },
  { cell: "O26g a child's queued kickoff the harness has taken, its answer still to come (Codex's turn/start reply), then his Stop of the child: the turn is interrupted at once, before the answer", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    const reply = gate()
    holdAcceptAny.set(child, reply.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(accepting.has(child)).toBe(true))
    // The harness ends the interrupted turn it took: its own "turn ended" row, then idle.
    endOnInterrupt.add(child)
    void registry.stopRun(child, { person: true })
    await sleep(300)
    expect(interrupted.has(child)).toBe(true)
    reply.open()
    await sleep(300)
    const stops = registry.eventsAfter(child, 0).filter((r) => r.event.type === 'error' && r.event.stopped).length
    expect([stops, registry.get(child)?.status]).toEqual([1, 'idle'])
  } },
  { cell: "O27b a boot resume queued behind the cap, taken by the scheduler, its fresh harness booting, then his Pause of its tree (the boot ends: the paused thread holds no slot) and a host restart while paused: his tree Resume boots once and sends the one boot nudge, no continuation, and never the original task again", run: async () => {
    let slots = 2
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the original task')
    emits.get(child)!({ type: 'status', status: 'running' })
    await vi.waitFor(() => expect(registry.get(child)?.status).toBe('running'))
    const g = gate()
    otherGates.set(child, g.promise)
    registry.queueResume(child, now)
    slots = 3
    scheduleAgain()
    await vi.waitFor(() => expect(enteredOther.has(child)).toBe(true))
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    // The boot ends while it is paused: its fresh harness goes down, so the paused thread holds no slot.
    g.open()
    await sleep(300)
    expect([registry.get(child)?.status, registry.liveIds().has(child)]).toEqual(['paused', false])
    await comeBack({ fable: true })
    otherGates.delete(child)
    await sleep(300)
    expect(sentText(child, '<host-restarted>')).toBe(0)
    const boots = started.filter((id) => id === child).length
    await registry.resumeAllPaused()
    await vi.waitFor(() => expect(sentText(child, '<host-restarted>')).toBe(1))
    await sleep(400)
    expect([sentText(child, '<host-restarted>'), pausedRuns(child), sentText(child, 'the original task'), started.filter((id) => id === child).length - boots]).toEqual([1, 0, 1, 1])
  } },
  { cell: "O27c a boot resume queued behind the cap, taken by the scheduler, its fresh harness booting (a harness that says nothing when interrupted with no turn, as Claude), then his Stop of the thread, then a host restart: one stop row, the row idle, no slot held, no ledger row, and nothing sent, before or after the restart", run: async () => {
    let slots = 2
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the original task')
    emits.get(child)!({ type: 'status', status: 'running' })
    await vi.waitFor(() => expect(registry.get(child)?.status).toBe('running'))
    const g = gate()
    otherGates.set(child, g.promise)
    registry.queueResume(child, now)
    slots = 3
    scheduleAgain()
    await vi.waitFor(() => expect(enteredOther.has(child)).toBe(true))
    const stopping = registry.stopRun(child, { person: true })
    await sleep(100)
    g.open()
    await Promise.race([stopping, sleep(1000)])
    await sleep(300)
    const stops = registry.eventsAfter(child, 0).filter((r) => r.event.type === 'error' && r.event.stopped).length
    expect([stops, registry.get(child)?.status, registry.liveIds().has(child), store.listResumeAfterBoot().some((r) => r.sessionId === child), sentText(child, '<host-restarted>')]).toEqual([1, 'idle', false, false, 0])
    await comeBack({ fable: true })
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    await sleep(400)
    expect(sentText(child, '<host-restarted>')).toBe(0)
  } },
  { cell: "O31a a boot resume picked, its fresh harness booting, his Stop, then the boot fails as a cut the host resumes (\"exited with code 1\"): one stop row, the row idle, no slot, no record or ledger row; the host's own resume never takes it up, before or after a restart", run: async () => {
    const { child, g } = await bootNudgeBooting()
    failOther.add(child)
    bootError.set(child, 'exited with code 1')
    const stopping = registry.stopRun(child, { person: true })
    await sleep(100)
    g.open()
    await Promise.race([stopping, sleep(1000)])
    await sleep(300)
    expect([stopsOf(child), registry.get(child)?.status, registry.liveIds().has(child), store.owedStart(child), store.listResumeAfterBoot().some((r) => r.sessionId === child)]).toEqual([1, 'idle', false, null, false])
    now += 3_600_000
    room.own = true
    await registry.resumer.tick()
    await comeBack({ fable: true })
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    await registry.resumer.tick()
    await sleep(400)
    expect([continues(child), sentText(child, '<host-restarted>')]).toEqual([0, 0])
  } },
  { cell: "O31b a boot resume picked, its fresh harness booting, his Pause of its tree, then the boot fails as a cut the host resumes (\"exited with code 1\"): the boot nudge stays owed; his Resume sends it once, and no continuation, also once the host's own resume looks past the cut's wait", run: async () => {
    const { parent, child, g } = await bootNudgeBooting()
    failOther.add(child)
    bootError.set(child, 'exited with code 1')
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    g.open()
    await sleep(300)
    expect([registry.get(child)?.status, store.owedStart(child)?.kind, store.owedStart(child)?.state]).toEqual(['paused', 'boot', 'waiting'])
    await registry.resumeAllPaused()
    await vi.waitFor(() => expect(sentText(child, '<host-restarted>')).toBe(1))
    await sleep(400)
    expect([sentText(child, '<host-restarted>'), pausedRuns(child)]).toEqual([1, 0])
    now += 3_600_000
    room.own = true
    await registry.resumer.tick()
    await sleep(300)
    expect([continues(child), pausedRuns(child)]).toEqual([0, 0])
  } },
  { cell: "O31c a boot resume queued behind the cap, then a second restart with room: the boot ledger defers to the owed start, one boot nudge in all; once it settles no record is left, and a later follow-up at the cap goes once, never behind a second nudge", run: async () => {
    registry.admission = { cap: () => 2, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the original task')
    emits.get(child)!({ type: 'status', status: 'running' })
    await vi.waitFor(() => expect(registry.get(child)?.status).toBe('running'))
    registry.queueResume(child, now)
    expect([registry.get(child)?.status, store.owedStart(child)?.kind]).toEqual(['queued', 'boot'])
    await comeBack({ fable: true })
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    await vi.waitFor(() => expect(sentText(child, '<host-restarted>')).toBe(1))
    emits.get(child)!({ type: 'status', status: 'idle' })
    await sleep(300)
    expect(store.owedStart(child)).toBe(null)
    // Later, its harness put down and the cap full: his follow-up waits, then goes once.
    await (registry as unknown as { dropHandle: (id: string) => Promise<void> }).dropHandle(child)
    let slots = 3
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const busy = await working()
    expect(busy).toBeTruthy()
    slots = 1
    await registry.send(child, 'the follow-up')
    expect(registry.get(child)?.status).toBe('queued')
    slots = 3
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(child, 'the follow-up')).toBe(1))
    await sleep(400)
    expect([sentText(child, '<host-restarted>'), sentText(child, 'the follow-up')]).toEqual([1, 1])
  } },
  { cell: "O31d a move of an idle root whose child waits at the cap with its owed brief: refused while the start is owed; when a slot frees on this host the brief goes once", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    emits.get(parent)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(registry.get(parent)?.status).toBe('idle'))
    expect(registry.get(child)?.status).toBe('queued')
    expect(registry.moveBlocker(parent)).toMatch(/waiting to start/)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(child, 'the held task')).toBe(1))
    await sleep(400)
    expect(sentText(child, 'the held task')).toBe(1)
  } },
  { cell: "O31e O27c with a report parked for the thread and the harness's disposal held: his Stop's settle wakes no one; when his Stop returns no report was sent, no other harness booted, and the report still waits", run: async () => {
    const { child, g } = await bootNudgeBooting()
    registry.deliverAgentReport(child, { agentId: 'kid', title: 'Kid', status: 'idle', settle: true, text: 'a parked report' })
    const d = gate()
    down.fable = d.promise
    const boots = started.filter((id) => id === child).length
    let stopped = false
    const stopping = registry.stopRun(child, { person: true }).then(() => void (stopped = true))
    await sleep(100)
    g.open()
    await sleep(300)
    d.open()
    await Promise.race([stopping, sleep(1000)])
    await sleep(300)
    const parked = (registry as unknown as { pendingReports: Map<string, unknown[]> }).pendingReports.get(child)?.length ?? 0
    expect([stopped, sentText(child, 'a parked report'), started.filter((id) => id === child).length - boots, parked > 0]).toEqual([true, 0, 0, true])
  } },
  { cell: "O31f a batch thread's kickoff picked, its harness booting, his Stop, then the host closes and reopens before the boot returns: his Stop holds; nothing is sent across the restart, one stop row, no record", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    otherGates.set(r, gate().promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(enteredOther.has(r)).toBe(true))
    void registry.stopRun(r, { person: true })
    await sleep(100)
    await comeBack({ fable: true })
    otherGates.delete(r)
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    await sleep(600)
    expect([sentText(r, 'the held task'), stopsOf(r), store.owedStart(r), registry.get(r)?.status]).toEqual([0, 1, null, 'idle'])
  } },
  { cell: "O31g a master's batch thread's queued kickoff picked, its harness booting, then his Remove from queue: refused while the start is in flight; the start goes on and the brief goes once", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(child, 'the held task')
    const g = gate()
    otherGates.set(child, g.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(enteredOther.has(child)).toBe(true))
    const removed = await registry.batch('unqueue', [child])
    expect([removed.failed.map((f) => f.sessionId), registry.get(child)?.archived ?? false, store.owedStart(child)?.state]).toEqual([[child], false, 'picked'])
    g.open()
    await vi.waitFor(() => expect(sentText(child, 'the held task')).toBe(1))
  } },
  { cell: "O31h a child's queued kickoff picked, its boot failing with no word of his: the error stays on the row, the record is gone, and the brief waits at the front of its queue for the fix; nothing is sent", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    failOther.add(child)
    slots = 2
    scheduleAgain()
    const errors = (): number => registry.eventsAfter(child, 0).filter((r) => r.event.type === 'error' && !r.event.stopped).length
    const read = () => [errors() > 0, store.owedStart(child), registry.queueList(child).map((q) => q.text), sentText(child, 'the held task')]
    await vi.waitFor(() => expect(read()).toEqual([true, null, ['the held task'], 0]), REAL_WORK)
    await sleep(600)
    expect(read()).toEqual([true, null, ['the held task'], 0])
  } },
  { cell: "O31i a child's queued kickoff whose driver setup fails before its last check (Antigravity's model selection): after his Pause it stays owed and his Resume sends it once; with no word of his, the reason is on the row and the start answers false", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    const p = gate()
    holdPrep.set(child, p.promise)
    failPrep.set(child, 'model selection failed')
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(child)).toBe(true))
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    p.open()
    await sleep(300)
    expect([registry.get(child)?.status, store.owedStart(child)?.state]).toEqual(['paused', 'waiting'])
    await registry.resumeAllPaused()
    await vi.waitFor(() => expect(sentText(child, 'the held task')).toBe(1))
    await sleep(300)
    expect([sentText(child, 'the held task'), pausedRuns(child)]).toEqual([1, 0])
    // With no word of his: the reason on the row, and the start answers false.
    const other = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    slots = 0
    await registry.send(other, 'another task')
    failPrep.set(other, 'model selection failed')
    const started = await registry.startQueued(other)
    const errors = registry.eventsAfter(other, 0).flatMap((r) => (r.event.type === 'error' ? [r.event.message] : []))
    expect([started, errors.includes('model selection failed'), sentText(other, 'another task')]).toEqual([false, true, 0])
    expect(reasonThenStatus(other, 'model selection failed', 'idle')).toEqual([1, true])
  } },
  { cell: "O32a a master's batch thread queued at the cap, his Remove from queue (its record cancelled, kept exactly), then his Restore: the record comes back, and when a slot frees the brief goes once", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(child, 'the held task')
    await registry.batch('unqueue', [child])
    expect([registry.get(child)?.archived, store.owedStart(child)?.state]).toEqual([true, 'cancelled'])
    await registry.setArchived(child, false)
    expect(store.owedStart(child)?.input.text).toBe('the held task')
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(child, 'the held task')).toBe(1))
    await sleep(400)
    expect(sentText(child, 'the held task')).toBe(1)
  } },
  { cell: "O32b O32a with a host restart between his Remove and his Restore: the brief goes once", run: async () => {
    registry.admission = { cap: () => 1, memoryLow: () => false }
    const master = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(child, 'the held task')
    await registry.batch('unqueue', [child])
    expect([registry.get(child)?.archived, store.owedStart(child)?.state]).toEqual([true, 'cancelled'])
    await comeBack({ fable: true })
    await registry.setArchived(child, false)
    await vi.waitFor(() => expect(sentText(child, 'the held task')).toBe(1))
    await sleep(400)
    expect(sentText(child, 'the held task')).toBe(1)
  } },
  { cell: "O32c a restart resume of a stopped thread whose driver setup fails before its last check (Antigravity's model selection): the reason is on the row, then the error", run: async () => {
    const id = await stoppedThread()
    failPrep.set(id, 'model selection failed')
    await registry.resumeStopped(id, { restartedAt: now }).catch(() => undefined)
    await sleep(100)
    const errors = registry.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'error' ? [r.event.message] : []))
    expect([errors.includes('model selection failed'), registry.get(id)?.status, sentText(id, '<host-restarted>')]).toEqual([true, 'error', 0])
    expect(reasonThenStatus(id, 'model selection failed', 'error')).toEqual([1, true])
  } },
  { cell: "O32d the host's own resume (or his Resume) of a limit stop on its own model, whose driver setup fails before its last check: the reason is on the row, then the error", run: async () => {
    const id = await fableStop()
    failPrep.set(id, 'model selection failed')
    room.own = true
    room.opus = false
    if (path === 'auto') {
      now += 3_600_000
      await registry.resumer.tick()
    } else await registry.batch('continueLimit', [id]).catch(() => undefined)
    await sleep(300)
    const errors = registry.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'error' ? [r.event.message] : []))
    expect([errors.includes('model selection failed'), continues(id)]).toEqual([true, 0])
    expect(reasonThenStatus(id, 'model selection failed', 'error')).toEqual([1, true])
  } },
  { cell: "O32e a child queued at the cap, then his typed message into it: the message waits behind the owed brief; when a slot frees the brief goes first, the message after the brief's turn, each once", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    await registry.send(child, 'the follow-up')
    expect([store.owedStart(child)?.input.text, registry.queueList(child).map((q) => q.text)]).toEqual(['the held task', ['the follow-up']])
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(child, 'the held task')).toBe(1))
    expect(sentText(child, 'the follow-up')).toBe(0)
    emits.get(child)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(child, 'the follow-up')).toBe(1))
    await sleep(300)
    expect([sentText(child, 'the held task'), sentText(child, 'the follow-up')]).toEqual([1, 1])
  } },
  { cell: "O32f a child queued at the cap archived (its owed start cancelled with it), another deleted (its owed start gone): when slots free nothing is sent", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const archived = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    const deleted = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(archived, 'the archived task')
    await registry.send(deleted, 'the deleted task')
    await registry.setArchived(archived, true)
    await registry.delete(deleted)
    expect([store.owedStart(archived)?.state, store.owedStart(deleted)]).toEqual(['cancelled', null])
    slots = 4
    scheduleAgain()
    await sleep(400)
    expect([sentText(archived, 'the archived task'), sentText(deleted, 'the deleted task')]).toEqual([0, 0])
  } },
  { cell: "O33a a master's batch thread queued at the cap, a correction he sends while it waits, his Remove from queue, then his Restore: the brief goes first and the correction after the brief's turn, each once", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    await registry.send(r, 'the correction')
    await registry.batch('unqueue', [r])
    await registry.setArchived(r, false)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, 'the held task')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(400)
    const order = sends.filter((x) => x.id === r).map((x) => (x.text.includes('the held task') ? 'brief' : x.text.includes('the correction') ? 'correction' : 'other'))
    expect(order).toEqual(['brief', 'correction'])
  } },
  { cell: "O33b O33a with a host restart between his Remove and his Restore: the brief goes first, once, and the correction, saved across the restart, after the brief's turn settles, once", run: async () => {
    registry.admission = { cap: () => 1, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    await registry.send(r, 'the correction')
    await registry.batch('unqueue', [r])
    await comeBack({ fable: true })
    await registry.setArchived(r, false)
    await vi.waitFor(() => expect(sentText(r, 'the held task')).toBe(1))
    await sleep(400)
    expect(sentText(r, 'the correction')).toBe(0)
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(300)
    expect(orderOf(r, { brief: 'the held task', correction: 'the correction' })).toEqual(['brief', 'correction'])
  } },
  { cell: "O33c a master's batch thread's boot nudge queued at the cap, his Remove from queue, then his Restore: the boot nudge comes back as itself and goes once; no user text is sent again", run: async () => {
    let slots = 2
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the original task')
    emits.get(r)!({ type: 'status', status: 'running' })
    await vi.waitFor(() => expect(registry.get(r)?.status).toBe('running'))
    registry.queueResume(r, now)
    expect(store.owedStart(r)?.kind).toBe('boot')
    await registry.batch('unqueue', [r])
    await registry.setArchived(r, false)
    expect(store.owedStart(r)?.kind).toBe('boot')
    slots = 3
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, '<host-restarted>')).toBe(1))
    await sleep(400)
    expect([sentText(r, '<host-restarted>'), sentText(r, 'the original task')]).toEqual([1, 1])
  } },
  { cell: "O33d a batch thread whose brief waits on its after sibling with a slot free, then his follow-up: the follow-up waits behind the owed brief; the brief goes when the sibling settles, the follow-up after its turn, each once, and no record is left", run: async () => {
    const sibling = await working()
    const t = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', queue: true, after: sibling })).id
    await registry.send(t, 'the brief')
    expect([registry.get(t)?.status, store.owedStart(t)?.input.text]).toEqual(['queued', 'the brief'])
    await registry.send(t, 'the follow-up')
    await sleep(300)
    expect([registry.get(t)?.status, sentText(t, 'the brief'), sentText(t, 'the follow-up'), registry.queueList(t).map((q) => q.text)]).toEqual(['queued', 0, 0, ['the follow-up']])
    emits.get(sibling)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(t, 'the brief')).toBe(1))
    emits.get(t)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(t, 'the follow-up')).toBe(1))
    await sleep(300)
    expect([sentText(t, 'the brief'), sentText(t, 'the follow-up'), store.owedStart(t)]).toEqual([1, 1, null])
  } },
  { cell: "O33e a child's queued kickoff picked, its driver prep held, then his follow-up: it waits behind the picked brief; the brief goes, then the follow-up after its turn, each once, and no record is left", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    const p = gate()
    holdPrep.set(child, p.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(child)).toBe(true))
    await registry.send(child, 'the follow-up')
    await sleep(200)
    expect([sentText(child, 'the follow-up'), registry.queueList(child).map((q) => q.text)]).toEqual([0, ['the follow-up']])
    p.open()
    await vi.waitFor(() => expect(sentText(child, 'the held task')).toBe(1))
    emits.get(child)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(child, 'the follow-up')).toBe(1))
    await sleep(300)
    const order = sends.filter((x) => x.id === child).map((x) => (x.text.includes('the held task') ? 'brief' : x.text.includes('the follow-up') ? 'follow-up' : 'other'))
    expect([order, store.owedStart(child)]).toEqual([['brief', 'follow-up'], null])
  } },
  { cell: "O33f a batch thread's kickoff picked, its prep held, his Stop, then the host restarts while the stand-down's teardown is held: the liveness sweep and the host's own resume past the cut's wait send nothing; one stop row", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    const p = gate()
    holdPrep.set(r, p.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(r)).toBe(true))
    down.fable = gate().promise
    void registry.stopRun(r, { person: true })
    await sleep(100)
    p.open()
    await sleep(200)
    await comeBack({ fable: true })
    registry.sweepLiveness(0, Date.now() + 3_600_000)
    now += 3_600_000
    await registry.resumer.tick()
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    await sleep(400)
    expect([sends.filter((x) => x.id === r).length, stopsOf(r), store.owedStart(r)]).toEqual([0, 1, null])
  } },
  { cell: "O33g a child's queued kickoff picked, his Pause of its parent, then its harness exits during the driver's setup (unsent, \"harness gone\"): nothing goes, the brief stays owed; his Resume sends it once, and no continuation", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    const p = gate()
    holdPrep.set(child, p.promise)
    exitPrep.add(child)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(child)).toBe(true))
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    p.open()
    const read = () => [sentText(child, 'the held task'), registry.get(child)?.status, store.owedStart(child)?.state]
    await vi.waitFor(() => expect(read()).toEqual([0, 'paused', 'waiting']), REAL_WORK)
    await sleep(400)
    expect(read()).toEqual([0, 'paused', 'waiting'])
    await registry.resumeAllPaused()
    await vi.waitFor(() => expect(sentText(child, 'the held task')).toBe(1))
    await sleep(300)
    expect([sentText(child, 'the held task'), pausedRuns(child)]).toEqual([1, 0])
  } },
  { cell: "O33h O32d with the setup held and his Stop before it is refused (a cut the host resumes): the refusal is no longer the attempt's to write; the old stop stays his, and the host's own resume past the wait sends nothing", run: async () => {
    const id = await fableStop()
    const p = gate()
    holdPrep.set(id, p.promise)
    failPrep.set(id, 'exited with code 1')
    room.own = true
    room.opus = false
    if (path === 'auto') {
      now += 3_600_000
      void registry.resumer.tick()
    } else void registry.batch('continueLimit', [id]).catch(() => undefined)
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    await Promise.race([registry.stopRun(id, { person: true }), sleep(300)])
    p.open()
    await sleep(300)
    const errors = registry.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'error' ? [r.event.message] : []))
    now += 3_600_000
    await registry.resumer.tick()
    await sleep(300)
    expect([errors.includes('exited with code 1'), continues(id)]).toEqual([false, 0])
  } },
  { cell: "O34a a master's batch thread waiting at the cap, a correction he types while it waits, then a host restart: the correction shows queued (no row until it goes), survives the restart, and goes once after the brief's turn", run: async () => {
    registry.admission = { cap: () => 1, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    await registry.send(r, 'the correction')
    const rowsOf = (text: string) => registry.eventsAfter(r, 0).filter((x) => x.event.type === 'user-text' && x.event.text === text).length
    expect([registry.queueList(r).map((q) => q.text), rowsOf('the correction')]).toEqual([['the correction'], 0])
    await comeBack({ fable: true })
    expect(registry.queueList(r).map((q) => q.text)).toEqual(['the correction'])
    // The host's boot: the boot resume, then the scheduler's pass it held (`holdUntil`).
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, 'the held task')).toBe(1))
    expect(sentText(r, 'the correction')).toBe(0)
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(300)
    const order = sends.filter((x) => x.id === r).map((x) => (x.text.includes('the held task') ? 'brief' : x.text.includes('the correction') ? 'correction' : 'other'))
    expect([order, rowsOf('the correction')]).toEqual([['brief', 'correction'], 1])
  } },
  { cell: "O34b a child's queued kickoff picked, its driver prep held, then a steer (his Enter mid-turn): it waits behind the owed brief; the brief goes first, the steer after its turn, each once", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    const p = gate()
    holdPrep.set(child, p.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(child)).toBe(true))
    registry.queueAdd(child, 'the steer', { steer: true })
    await sleep(200)
    expect([sentText(child, 'the steer'), registry.queueList(child).map((q) => q.text)]).toEqual([0, ['the steer']])
    p.open()
    await vi.waitFor(() => expect(sentText(child, 'the held task')).toBe(1))
    emits.get(child)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(child, 'the steer')).toBe(1))
    await sleep(300)
    const order = sends.filter((x) => x.id === child).map((x) => (x.text.includes('the held task') ? 'brief' : x.text.includes('the steer') ? 'steer' : 'other'))
    expect(order).toEqual(['brief', 'steer'])
  } },
  { cell: "O34c a child's queued kickoff picked, its driver prep held, a follow-up he queued, then his Send now on it: it still waits behind the owed brief; the brief goes first, the follow-up after its turn, each once", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    const p = gate()
    holdPrep.set(child, p.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(child)).toBe(true))
    await registry.send(child, 'the follow-up')
    const item = registry.queueList(child).find((q) => q.text === 'the follow-up')
    expect(item).toBeTruthy()
    void registry.queueSteer(child, item!.id)
    await sleep(200)
    expect(sentText(child, 'the follow-up')).toBe(0)
    p.open()
    await vi.waitFor(() => expect(sentText(child, 'the held task')).toBe(1))
    emits.get(child)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(child, 'the follow-up')).toBe(1))
    await sleep(300)
    const order = sends.filter((x) => x.id === child).map((x) => (x.text.includes('the held task') ? 'brief' : x.text.includes('the follow-up') ? 'follow-up' : 'other'))
    expect(order).toEqual(['brief', 'follow-up'])
  } },
  { cell: "O34d a child's queued kickoff picked, its driver prep held, a follow-up he queued, then his Stop with the cap full again: one stop row; the follow-up goes through admission (queued at the cap, then once when a slot frees), never the brief", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    const p = gate()
    holdPrep.set(child, p.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(child)).toBe(true))
    await registry.send(child, 'the follow-up')
    slots = 1
    const stopping = registry.stopRun(child, { person: true })
    await sleep(100)
    p.open()
    await Promise.race([stopping, sleep(1000)])
    await sleep(400)
    expect([stopsOf(child), sentText(child, 'the held task'), sentText(child, 'the follow-up'), registry.get(child)?.status]).toEqual([1, 0, 0, 'queued'])
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(child, 'the follow-up')).toBe(1))
    await sleep(300)
    expect([sentText(child, 'the follow-up'), sentText(child, 'the held task')]).toEqual([1, 0])
  } },
  { cell: "O34e a child removed from the queue (his Stop on a queued row; its record cancelled), then a move of its idle parent: the cancelled record does not hold the move", run: async () => {
    registry.admission = { cap: () => 1, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    await registry.stopRun(child, { person: true })
    expect(store.owedStart(child)?.state).toBe('cancelled')
    emits.get(parent)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(registry.get(parent)?.status).toBe('idle'))
    expect(registry.moveBlocker(parent)).toBe(null)
  } },
  { cell: "O35a a master's batch thread removed from the queue at the cap (its brief cancelled), then his correction into it while the cap holds: the brief comes back first and the correction waits behind it; when a slot frees the brief goes, then the correction, each once", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    await registry.batch('unqueue', [r])
    await registry.send(r, 'the correction')
    expect([store.owedStart(r)?.state, store.owedStart(r)?.input.text, registry.queueList(r).map((q) => q.text)]).toEqual(['waiting', 'the held task', ['the correction']])
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, 'the held task')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(300)
    expect(orderOf(r, { brief: 'the held task', correction: 'the correction' })).toEqual(['brief', 'correction'])
  } },
  { cell: "O35b a master's batch thread's boot nudge removed from the queue at the cap, then his correction into it: the boot nudge comes back as itself and goes first, then the correction, each once; the original task is never sent again", run: async () => {
    let slots = 2
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the original task')
    emits.get(r)!({ type: 'status', status: 'running' })
    await vi.waitFor(() => expect(registry.get(r)?.status).toBe('running'))
    registry.queueResume(r, now)
    await registry.batch('unqueue', [r])
    await registry.send(r, 'the correction')
    expect([store.owedStart(r)?.kind, store.owedStart(r)?.state]).toEqual(['boot', 'waiting'])
    slots = 3
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, '<host-restarted>')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(300)
    expect([sentText(r, '<host-restarted>'), sentText(r, 'the correction'), sentText(r, 'the original task')]).toEqual([1, 1, 1])
  } },
  { cell: "O35c a child's queued kickoff picked, its prep held, a follow-up he queued, then his Pause of the parent and his Archive of it before the prep returns: nothing from the child's queue is sent and no other harness boots", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    const p = gate()
    holdPrep.set(child, p.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(child)).toBe(true))
    await registry.send(child, 'the follow-up')
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    const boots = started.filter((id) => id === child).length
    const archiving = registry.setArchived(parent, true)
    await sleep(100)
    p.open()
    await Promise.race([archiving, sleep(1000)])
    await sleep(400)
    expect([sentText(child, 'the follow-up'), sentText(child, 'the held task'), started.filter((id) => id === child).length - boots]).toEqual([0, 0, 0])
  } },
  { cell: "O35d a child's queued kickoff picked, its prep held, two follow-ups he queued, then his Send now on the first: it answers queued and the queue keeps its order; the brief, then the first, then the second, each once", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    const p = gate()
    holdPrep.set(child, p.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(child)).toBe(true))
    await registry.send(child, 'the first word')
    await registry.send(child, 'the second word')
    const first = registry.queueList(child).find((q) => q.text === 'the first word')!
    const outcome = await registry.queueSteer(child, first.id)
    expect([outcome, registry.queueList(child).map((q) => q.text)]).toEqual(['queued', ['the first word', 'the second word']])
    p.open()
    await vi.waitFor(() => expect(sentText(child, 'the held task')).toBe(1))
    emits.get(child)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(child, 'the first word')).toBe(1))
    emits.get(child)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(child, 'the second word')).toBe(1))
    await sleep(300)
    expect(orderOf(child, { brief: 'the held task', first: 'the first word', second: 'the second word' })).toEqual(['brief', 'first', 'second'])
  } },
  { cell: "O35e a master's batch thread waiting at the cap, then his /compact into it: it waits in the queue (no compaction claimed); when a slot frees the brief goes, then the compaction, once", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    await registry.send(r, '/compact')
    expect(registry.queueList(r).map((q) => q.text)).toEqual(['/compact'])
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, 'the held task')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, '/compact')).toBe(1))
    await sleep(300)
    expect([sentText(r, 'the held task'), sentText(r, '/compact')]).toEqual([1, 1])
  } },
  { cell: "O35f O33f with a correction queued behind the brief: after the restart in the held teardown his Stop holds (one stop row, the brief never sent), and the correction goes once through admission after the boot", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    const p = gate()
    holdPrep.set(r, p.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(r)).toBe(true))
    await registry.send(r, 'the correction')
    down.fable = gate().promise
    void registry.stopRun(r, { person: true })
    await sleep(100)
    p.open()
    await sleep(200)
    await comeBack({ fable: true })
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(400)
    expect([stopsOf(r), sentText(r, 'the held task'), sentText(r, 'the correction')]).toEqual([1, 0, 1])
  } },
  { cell: "O35g O34d with two follow-ups: after his Stop the first waits at the cap with the second behind it, and both survive a restart; then the first, then the second, each once, never the brief", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    const p = gate()
    holdPrep.set(r, p.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(r)).toBe(true))
    await registry.send(r, 'the first word')
    await registry.send(r, 'the second word')
    slots = 1
    const stopping = registry.stopRun(r, { person: true })
    await sleep(100)
    p.open()
    await Promise.race([stopping, sleep(1000)])
    await sleep(400)
    await comeBack({ fable: true })
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, 'the first word')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the second word')).toBe(1))
    await sleep(300)
    expect([stopsOf(r), orderOf(r, { brief: 'the held task', first: 'the first word', second: 'the second word' })]).toEqual([1, ['first', 'second']])
  } },
  { cell: "O35h a child removed from the queue with no words queued behind it (its record cancelled), then a move of its idle parent: the move drops the cancelled start and carries the child as an archived idle row, so a Restore there owes nothing", run: async () => {
    registry.admission = { cap: () => 1, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    await registry.stopRun(child, { person: true })
    emits.get(parent)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(registry.get(parent)?.status).toBe('idle'))
    expect(registry.moveBlocker(parent)).toBe(null)
    await registry.freezeForMove(parent, () => undefined)
    expect([store.owedStart(child), store.getSession(child)?.status, store.getSession(child)?.archived]).toEqual([null, 'idle', true])
  } },
  { cell: "O36a a master's interrupt_agent on a subagent whose queued kickoff is picked, its prep held, a correction queued behind it: one stop row, the tool's words do not say archived, and the correction goes once through admission, never the brief", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    const p = gate()
    holdPrep.set(child, p.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(child)).toBe(true))
    await registry.send(child, 'the correction')
    const told = orchInterruptAgent(registry.get(parent)!, child)
    await sleep(100)
    p.open()
    const words = await Promise.race([told, sleep(1000).then(() => 'no answer')])
    await vi.waitFor(() => expect(sentText(child, 'the correction')).toBe(1))
    await sleep(300)
    expect([words === INTERRUPT_WORDS.dequeued, words === 'no answer', stopsOf(child), sentText(child, 'the held task'), sentText(child, 'the correction')]).toEqual([false, false, 1, 0, 1])
  } },
  { cell: "O36b a master's batch thread in a project with house rules, its kickoff picked and its prep held, a correction queued, then his Stop: the correction goes first after the Stop, carrying the first message's preamble", run: async () => {
    const ws = await registry.createWorkspace(root, 'ws')
    registry.setWorkspacePreamble(ws.id, 'House rules here.', true)
    const project = await registry.createProject(ws.id, 'P', 'local')
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master, projectId: project.id })).id
    await registry.send(r, 'the held task')
    const p = gate()
    holdPrep.set(r, p.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(r)).toBe(true))
    await registry.send(r, 'the correction')
    const stopping = registry.stopRun(r, { person: true })
    await sleep(100)
    p.open()
    await Promise.race([stopping, sleep(1000)])
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    const sent = sends.find((x) => x.id === r && x.text.includes('the correction'))!
    expect([sentText(r, 'the held task'), sent.text.includes('House rules here.')]).toEqual([0, true])
  } },
  { cell: "O36c a master's batch thread waiting at the cap whose turns the host refuses (a mail chat whose Mail did not load): his message is refused at once with the words, never queued behind the owed start", run: async () => {
    registry.admission = { cap: () => 1, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    ;(registry as unknown as { turnRefusalOf: (id: string) => string | null }).turnRefusalOf = (id) => (id === r ? 'its Mail did not load' : null)
    await expect(registry.send(r, 'the correction')).rejects.toThrow('its Mail did not load')
    expect(registry.queueList(r)).toEqual([])
  } },
  { cell: "O36d O35c with his Delete of the parent in place of Archive: nothing from the child's queue is sent and no other harness boots", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    const p = gate()
    holdPrep.set(child, p.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(child)).toBe(true))
    await registry.send(child, 'the follow-up')
    const boots = started.filter((id) => id === child).length
    const deleting = registry.delete(parent)
    await sleep(100)
    p.open()
    await Promise.race([deleting, sleep(1000)])
    await sleep(400)
    expect([sentText(child, 'the follow-up'), sentText(child, 'the held task'), started.filter((id) => id === child).length - boots]).toEqual([0, 0, 0])
  } },
  { cell: "O37a O34a after the brief goes: a master's batch thread at the cap, a correction he types, the brief dispatched, then a restart before its turn settles: the resumed turn goes, the brief is never sent again, and the correction goes once after the resumed turn settles", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    await registry.send(r, 'the correction')
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, 'the held task')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'running' })
    await sleep(100)
    await comeBack({ fable: true })
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, '<host-restarted>')).toBe(1))
    expect(sentText(r, 'the correction')).toBe(0)
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(300)
    expect([sentText(r, 'the held task'), sentText(r, 'the correction')]).toEqual([1, 1])
  } },
  { cell: "O37b O35c reopened at the gate: a child's picked kickoff with a correction queued, his Archive of the parent, then a restart before the prep returns: nothing is sent, after the boot and the scheduler", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    holdPrep.set(child, gate().promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(child)).toBe(true))
    await registry.send(child, 'the correction')
    void registry.setArchived(parent, true)
    await sleep(200)
    await comeBack({ fable: true })
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    scheduleAgain()
    await sleep(600)
    expect([sentText(child, 'the correction'), sentText(child, 'the held task')]).toEqual([0, 0])
  } },
  { cell: "O37c O36d reopened at the gate: the same with his Delete of the parent: nothing is sent, after the boot and the scheduler", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    holdPrep.set(child, gate().promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(child)).toBe(true))
    await registry.send(child, 'the correction')
    void registry.delete(parent)
    await sleep(200)
    await comeBack({ fable: true })
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    scheduleAgain()
    await sleep(600)
    expect([sentText(child, 'the correction'), sentText(child, 'the held task')]).toEqual([0, 0])
  } },
  { cell: "O37d a batch thread in a project with house rules, its picked kickoff stopped with /compact then a correction queued: the compaction goes, then the correction, carrying the first message's rules", run: async () => {
    const ws = await registry.createWorkspace(root, 'ws')
    registry.setWorkspacePreamble(ws.id, 'House rules here.', true)
    const project = await registry.createProject(ws.id, 'P', 'local')
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master, projectId: project.id })).id
    await registry.send(r, 'the held task')
    const p = gate()
    holdPrep.set(r, p.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(r)).toBe(true))
    await registry.send(r, '/compact')
    await registry.send(r, 'the correction')
    const stopping = registry.stopRun(r, { person: true })
    await sleep(100)
    p.open()
    await Promise.race([stopping, sleep(1000)])
    await vi.waitFor(() => expect(sentText(r, '/compact')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    const sent = sends.find((x) => x.id === r && x.text.includes('the correction'))!
    expect([sentText(r, 'the held task'), sent.text.includes('House rules here.')]).toEqual([0, true])
  } },
  { cell: "O37e a picked kickoff with two follow-ups and a free slot, then his Stop: the first goes, and the second waits for the first's turn to settle; each once, in order", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    const p = gate()
    holdPrep.set(r, p.promise)
    slots = 3
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(r)).toBe(true))
    await registry.send(r, 'the first word')
    await registry.send(r, 'the second word')
    const stopping = registry.stopRun(r, { person: true })
    await sleep(50)
    p.open()
    await Promise.race([stopping, sleep(1000)])
    await vi.waitFor(() => expect(sentText(r, 'the first word')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'running' })
    await sleep(400)
    expect(sentText(r, 'the second word')).toBe(0)
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the second word')).toBe(1))
    await sleep(300)
    expect(orderOf(r, { first: 'the first word', second: 'the second word' })).toEqual(['first', 'second'])
  } },
  { cell: "O38a O37a with the cap full at the boot (the boot resume queues the nudge), then a second restart while the resumed turn runs: the correction is kept on disk and goes once after the resumed turn settles, the brief never again", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    await registry.send(r, 'the correction')
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, 'the held task')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'running' })
    await sleep(100)
    await comeBack({ fable: true })
    let bootSlots = 0
    registry.admission = { cap: () => bootSlots, memoryLow: () => false }
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    expect(sentText(r, '<host-restarted>')).toBe(0)
    bootSlots = 5
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, '<host-restarted>')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'running' })
    await sleep(100)
    await comeBack({ fable: true })
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, '<host-restarted>')).toBe(2))
    expect(sentText(r, 'the correction')).toBe(0)
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(300)
    expect([sentText(r, 'the held task'), sentText(r, 'the correction')]).toEqual([1, 1])
  } },
  { cell: "O38b O35f with /compact at the head of the queue: after the restart in the held teardown the promoted /compact runs holding the one-compaction claim, so a second Compact while it runs is that one; then the correction, each once", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    const p = gate()
    holdPrep.set(r, p.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(r)).toBe(true))
    await registry.send(r, '/compact')
    await registry.send(r, 'the correction')
    down.fable = gate().promise
    void registry.stopRun(r, { person: true })
    await sleep(100)
    p.open()
    await sleep(200)
    await comeBack({ fable: true })
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, '/compact')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'running' })
    await sleep(50)
    await registry.send(r, '/compact')
    expect(registry.queueList(r).map((q) => q.text)).toEqual(['the correction'])
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(300)
    expect([stopsOf(r), sentText(r, 'the held task'), sentText(r, '/compact'), sentText(r, 'the correction')]).toEqual([1, 0, 1, 1])
  } },
  { cell: "O39a a thread's correction, released after its turn, waits on a far thread's read; his Archive of the thread before the read returns, and its harness gone at the send: no harness boots for the archived thread and the correction is never sent", run: async () => {
    const r = await working()
    const far = gate()
    let reading = false
    registry.readForeignThread = async () => {
      reading = true
      await far.promise
      return null
    }
    registry.queueAdd(r, 'the correction', { attachments: [{ kind: 'thread', sessionId: 'far-thread', environmentId: 'env_far', name: 'far', path: '' }] as never })
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(reading).toBe(true))
    exitPrep.add(r)
    const boots = started.filter((id) => id === r).length
    void registry.setArchived(r, true)
    await sleep(200)
    far.open()
    await sleep(500)
    expect([sentText(r, 'the correction'), started.filter((id) => id === r).length - boots]).toEqual([0, 0])
  } },
  { cell: "O39b a master's batch thread at the cap with a correction behind its brief: the brief goes and settles, the correction is released and its row written, then a restart before its driver hands it over: after the boot the correction goes once, its row once, and no restart nudge", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    await registry.send(r, 'the correction')
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, 'the held task')).toBe(1))
    holdPrep.set(r, gate().promise)
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(preparing.has(r)).toBe(true))
    await comeBack({ fable: true })
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(300)
    const rows = registry.eventsAfter(r, 0).filter((x) => x.event.type === 'user-text' && x.event.text === 'the correction').length
    expect([sentText(r, 'the held task'), sentText(r, 'the correction'), rows, sentText(r, '<host-restarted>')]).toEqual([1, 1, 1, 0])
  } },
  { cell: "O39c a master's batch thread in a project with house rules, its first brief picked and stopped with nothing queued, a restart in the held teardown, then his replacement: it carries the first message's rules", run: async () => {
    const ws = await registry.createWorkspace(root, 'ws')
    registry.setWorkspacePreamble(ws.id, 'House rules here.', true)
    const project = await registry.createProject(ws.id, 'P', 'local')
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master, projectId: project.id })).id
    await registry.send(r, 'the held task')
    const p = gate()
    holdPrep.set(r, p.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(r)).toBe(true))
    down.fable = gate().promise
    void registry.stopRun(r, { person: true })
    await sleep(100)
    p.open()
    await sleep(200)
    await comeBack({ fable: true })
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    scheduleAgain()
    await sleep(200)
    await registry.send(r, 'the replacement')
    await vi.waitFor(() => expect(sentText(r, 'the replacement')).toBe(1))
    const sent = sends.find((x) => x.id === r && x.text.includes('the replacement'))!
    expect([sentText(r, 'the held task'), sent.text.includes('House rules here.')]).toEqual([0, true])
  } },
  { cell: "O39d O36b with nothing queued: after his Stop his replacement's driver setup is refused, then his next message carries the first message's rules", run: async () => {
    const ws = await registry.createWorkspace(root, 'ws')
    registry.setWorkspacePreamble(ws.id, 'House rules here.', true)
    const project = await registry.createProject(ws.id, 'P', 'local')
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master, projectId: project.id })).id
    await registry.send(r, 'the held task')
    const p = gate()
    holdPrep.set(r, p.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(r)).toBe(true))
    const stopping = registry.stopRun(r, { person: true })
    await sleep(100)
    p.open()
    await Promise.race([stopping, sleep(1000)])
    await sleep(200)
    failPrep.set(r, 'the model could not be selected')
    await registry.send(r, 'the replacement').catch(() => undefined)
    await sleep(200)
    await registry.send(r, 'the next message')
    await vi.waitFor(() => expect(sentText(r, 'the next message')).toBe(1))
    const sent = sends.find((x) => x.id === r && x.text.includes('the next message'))!
    expect([sentText(r, 'the held task'), sent.text.includes('House rules here.')]).toEqual([0, true])
  } },
  { cell: "O39e O38b with the cap full after the restart: a second Compact before the scheduler picks the promoted /compact is that one; then the correction, each once", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    const p = gate()
    holdPrep.set(r, p.promise)
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(r)).toBe(true))
    await registry.send(r, '/compact')
    await registry.send(r, 'the correction')
    down.fable = gate().promise
    void registry.stopRun(r, { person: true })
    await sleep(100)
    p.open()
    await sleep(200)
    await comeBack({ fable: true })
    let bootSlots = 0
    registry.admission = { cap: () => bootSlots, memoryLow: () => false }
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    scheduleAgain()
    await sleep(100)
    await registry.send(r, '/compact')
    registry.queueAdd(r, '/compact')
    expect(registry.queueList(r).map((q) => q.text)).toEqual(['the correction'])
    bootSlots = 5
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, '/compact')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'running' })
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(300)
    expect([stopsOf(r), sentText(r, 'the held task'), sentText(r, '/compact'), sentText(r, 'the correction')]).toEqual([1, 0, 1, 1])
  } },
  { cell: "O40a a correction released after its turn whose awaited start the provider refuses (Codex's turn/start lost): one row, the reason on the row, the correction queued once; Send now then sends it once, still one row", run: async () => {
    const r = await working()
    registry.queueAdd(r, 'the correction')
    refuseStart.set(r, 'turn/start got no answer: the app-server exited')
    emits.get(r)!({ type: 'status', status: 'idle' })
    await sleep(400)
    const rows = () => registry.eventsAfter(r, 0).filter((x) => x.event.type === 'user-text' && x.event.text === 'the correction').length
    const said = registry.eventsAfter(r, 0).some((x) => x.event.type === 'error' && x.event.message.includes('turn/start got no answer'))
    expect([rows(), said, registry.queueList(r).map((q) => q.text), sentText(r, 'the correction')]).toEqual([1, true, ['the correction'], 0])
    await registry.queueSteer(r, registry.queueList(r)[0]!.id)
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(300)
    expect([rows(), sentText(r, 'the correction'), registry.queueList(r)]).toEqual([1, 1, []])
  } },
  { cell: "O40b a batch thread's brief running with a correction saved behind it, his Send now steering it in, then a restart during its preparation: the turn's restart nudge goes, then the correction once after the resumed turn settles, its row once", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    await registry.send(r, 'the correction')
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, 'the held task')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'running' })
    await vi.waitFor(() => expect(registry.get(r)?.status).toBe('running'))
    holdPrep.set(r, gate().promise)
    void registry.queueSteer(r, registry.queueList(r)[0]!.id)
    await vi.waitFor(() => expect(preparing.has(r)).toBe(true))
    await comeBack({ fable: true })
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, '<host-restarted>')).toBe(1))
    expect(sentText(r, 'the correction')).toBe(0)
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(300)
    const rows = registry.eventsAfter(r, 0).filter((x) => x.event.type === 'user-text' && x.event.text === 'the correction').length
    expect([sentText(r, 'the held task'), sentText(r, '<host-restarted>'), sentText(r, 'the correction'), rows]).toEqual([1, 1, 1, 1])
  } },
  { cell: "O40c a correction released after its turn, his Pause while its driver prepares it: nothing is sent, it waits at the front of the queue with its row; his Resume releases it once", run: async () => {
    const r = await working()
    registry.queueAdd(r, 'the correction')
    const p = gate()
    holdPrep.set(r, p.promise)
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(preparing.has(r)).toBe(true))
    await Promise.race([registry.pauseRun(r), sleep(300)])
    p.open()
    await sleep(400)
    const rows = () => registry.eventsAfter(r, 0).filter((x) => x.event.type === 'user-text' && x.event.text === 'the correction').length
    expect([sentText(r, 'the correction'), registry.queueList(r).map((q) => q.text), rows()]).toEqual([0, ['the correction'], 1])
    await Promise.race([registry.resumePausedRun(r), sleep(300)])
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(300)
    expect([sentText(r, 'the correction'), rows(), registry.queueList(r)]).toEqual([1, 1, []])
  } },
  { cell: "O41a O40a with the correction saved behind a batch brief: the brief goes and settles, the correction's awaited start is refused; its echo stays saved, a restart finds it, and Send now sends it once with one row", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    await registry.send(r, 'the correction')
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, 'the held task')).toBe(1))
    refuseStart.set(r, 'turn/start got no answer: the app-server exited')
    emits.get(r)!({ type: 'status', status: 'idle' })
    await sleep(400)
    const saved = (store.savedQueue(r) ?? []) as { text: string; echoed?: unknown }[]
    expect([saved.map((q) => q.text), !!saved[0]?.echoed, sentText(r, 'the correction')]).toEqual([['the correction'], true, 0])
    await comeBack({ fable: true })
    expect(registry.queueList(r).map((q) => q.text)).toEqual(['the correction'])
    await registry.queueSteer(r, registry.queueList(r)[0]!.id)
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(300)
    const rows = registry.eventsAfter(r, 0).filter((x) => x.event.type === 'user-text' && x.event.text === 'the correction').length
    expect([rows, sentText(r, 'the correction')]).toEqual([1, 1])
  } },
  { cell: "O41b two corrections saved behind a running batch brief, his Send now on the first while its far read is held, then the brief settles: the second waits and stays saved, the first goes first, then the second, each once", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    await registry.send(r, 'the first word', { attachments: [{ kind: 'thread', sessionId: 'far-thread', environmentId: 'env_far', name: 'far', path: '' }] as never })
    await registry.send(r, 'the second word')
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, 'the held task')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'running' })
    await vi.waitFor(() => expect(registry.get(r)?.status).toBe('running'))
    const far = gate()
    let reading = false
    registry.readForeignThread = async () => {
      reading = true
      await far.promise
      return null
    }
    void registry.queueSteer(r, registry.queueList(r)[0]!.id)
    await vi.waitFor(() => expect(reading).toBe(true))
    emits.get(r)!({ type: 'status', status: 'idle' })
    await sleep(300)
    const saved = ((store.savedQueue(r) ?? []) as { text: string }[]).map((q) => q.text)
    expect([sentText(r, 'the second word'), saved]).toEqual([0, ['the first word', 'the second word']])
    far.open()
    await vi.waitFor(() => expect(sentText(r, 'the first word')).toBe(1))
    expect(sentText(r, 'the second word')).toBe(0)
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the second word')).toBe(1))
    await sleep(300)
    expect(orderOf(r, { first: 'the first word', second: 'the second word' }).filter((x) => x !== 'other')).toEqual(['first', 'second'])
  } },
  { cell: "O41c O40c without an Idle after his Resume: his Pause during the release's preparation is an uncut pause; his Resume releases the correction once, with no continue nudge", run: async () => {
    const r = await working()
    registry.queueAdd(r, 'the correction')
    const p = gate()
    holdPrep.set(r, p.promise)
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(preparing.has(r)).toBe(true))
    await Promise.race([registry.pauseRun(r), sleep(300)])
    p.open()
    await sleep(400)
    expect([sentText(r, 'the correction'), store.pauseRecord(r)?.cut]).toEqual([0, false])
    await Promise.race([registry.resumePausedRun(r), sleep(300)])
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(300)
    expect([sentText(r, 'the correction'), pausedRuns(r)]).toEqual([1, 0])
  } },
  { cell: "O42a a correction's release held in preparation, then his steer with a photo and Send now on it: the answer is queued, nothing thrown; after the release's turn settles the photo goes once, with one row", run: async () => {
    const r = await working()
    registry.queueAdd(r, 'the correction')
    const p = gate()
    holdPrep.set(r, p.promise)
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(preparing.has(r)).toBe(true))
    const added = registry.queueAdd(r, 'the photo', { steer: true, attachments: [{ path: '/x.png', name: 'x.png', kind: 'image' }] })
    expect(added.kind).toBe('queued')
    const answer = await registry.queueSteer(r, (added as { item: { id: string } }).item.id).catch((e: unknown) => (e instanceof Error ? e.message : 'thrown'))
    expect(answer).toBe('queued')
    p.open()
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the photo')).toBe(1))
    await sleep(300)
    const rows = registry.eventsAfter(r, 0).filter((x) => x.event.type === 'user-text' && x.event.text === 'the photo').length
    expect([sentText(r, 'the photo'), rows]).toEqual([1, 1])
  } },
  { cell: "O42b O41c with his Resume before the preparation ends: the release stands down to the head, then the correction goes once, with no continue nudge", run: async () => {
    const r = await working()
    registry.queueAdd(r, 'the correction')
    const p = gate()
    holdPrep.set(r, p.promise)
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(preparing.has(r)).toBe(true))
    await Promise.race([registry.pauseRun(r), sleep(300)])
    await Promise.race([registry.resumePausedRun(r), sleep(300)])
    p.open()
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(300)
    expect([sentText(r, 'the correction'), pausedRuns(r)]).toEqual([1, 0])
  } },
  { cell: "O42c a thread that failed on an error with a correction queued, archived, then restored: nothing goes; the correction waits for his press", run: async () => {
    const r = await working()
    registry.queueAdd(r, 'the correction')
    emits.get(r)!({ type: 'error', message: 'Invalid request: the tool schema is malformed' })
    emits.get(r)!({ type: 'status', status: 'error' })
    await sleep(200)
    await registry.setArchived(r, true)
    await registry.setArchived(r, false)
    await sleep(300)
    expect([sentText(r, 'the correction'), registry.queueList(r).map((q) => q.text)]).toEqual([0, ['the correction']])
  } },
  { cell: "O42d a watching master's correction released at its settle, then his Pause in its preparation: the uncut pause keeps the row's status at the take, watching", run: async () => {
    const master = await working()
    registry.setMaster(master, true)
    openBatches([master])
    // A master takes a plain message into its live turn; one with a file waits in the queue.
    registry.queueAdd(master, 'the correction', { attachments: [{ path: '/x.png', name: 'x.png', kind: 'image' }] })
    const p = gate()
    holdPrep.set(master, p.promise)
    emits.get(master)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(preparing.has(master)).toBe(true))
    await Promise.race([registry.pauseRun(master), sleep(300)])
    expect(store.pauseRecord(master)).toEqual({ cut: false, was: 'watching' })
    p.open()
  } },
  { cell: "O43a O41b with the steer's reply held: two corrections saved behind a running batch brief, his Send now on the first, its reply still out when the brief settles: the second waits until the first's own turn settles, each once, in order", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    await registry.send(r, 'the first word')
    await registry.send(r, 'the second word')
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, 'the held task')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'running' })
    await vi.waitFor(() => expect(registry.get(r)?.status).toBe('running'))
    const reply = gate()
    holdAcceptAny.set(r, reply.promise)
    void registry.queueSteer(r, registry.queueList(r)[0]!.id)
    await vi.waitFor(() => expect(sentText(r, 'the first word')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'idle' })
    await sleep(300)
    expect(sentText(r, 'the second word')).toBe(0)
    // Its reply comes with its own turn open (Codex's turn of its own after the refused steer).
    emits.get(r)!({ type: 'status', status: 'running' })
    reply.open()
    await sleep(200)
    expect(sentText(r, 'the second word')).toBe(0)
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(sentText(r, 'the second word')).toBe(1))
    await sleep(300)
    expect(orderOf(r, { first: 'the first word', second: 'the second word' }).filter((x) => x !== 'other')).toEqual(['first', 'second'])
  } },
  { cell: "O43b O39b with his Pause before the restart: the correction released and its row written, his Pause in its preparation, a restart, then his Resume: the correction goes once, one row, no continue nudge, no start owed", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    await registry.send(r, 'the correction')
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, 'the held task')).toBe(1))
    holdPrep.set(r, gate().promise)
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(preparing.has(r)).toBe(true))
    await Promise.race([registry.pauseRun(r), sleep(300)])
    await comeBack({ fable: true })
    await new BootResumer({ store, registry, gapMs: 0, log: () => {} }).run()
    scheduleAgain()
    await Promise.race([registry.resumePausedRun(r), sleep(300)])
    await vi.waitFor(() => expect(sentText(r, 'the correction')).toBe(1))
    await sleep(300)
    const rows = registry.eventsAfter(r, 0).filter((x) => x.event.type === 'user-text' && x.event.text === 'the correction').length
    expect([sentText(r, 'the correction'), rows, pausedRuns(r), store.owedStart(r)]).toEqual([1, 1, 0, null])
  } },
  { cell: "O45a two corrections saved behind a running batch brief, his Send now on the first: the steer is taken into the old turn, whose settle comes before the reply; with the reply, and no other event, the second goes once", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const master = await working()
    const r = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', masterId: master })).id
    await registry.send(r, 'the held task')
    await registry.send(r, 'the first word')
    await registry.send(r, 'the second word')
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(sentText(r, 'the held task')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'running' })
    await vi.waitFor(() => expect(registry.get(r)?.status).toBe('running'))
    const reply = gate()
    holdAcceptAny.set(r, reply.promise)
    void registry.queueSteer(r, registry.queueList(r)[0]!.id)
    await vi.waitFor(() => expect(sentText(r, 'the first word')).toBe(1))
    emits.get(r)!({ type: 'status', status: 'idle' })
    await sleep(300)
    expect(sentText(r, 'the second word')).toBe(0)
    reply.open()
    await vi.waitFor(() => expect(sentText(r, 'the second word')).toBe(1))
    await sleep(300)
    expect(orderOf(r, { first: 'the first word', second: 'the second word' }).filter((x) => x !== 'other')).toEqual(['first', 'second'])
  } },
  { cell: "O45b a correction released whose harness is found gone at its send, then his Stop while the replacement boots: the correction waits at the front of the queue once, one row, never sent", run: async () => {
    const r = await working()
    registry.queueAdd(r, 'the correction')
    exitPrep.add(r)
    const boot = gate()
    otherGates.set(r, boot.promise)
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(enteredOther.has(r)).toBe(true))
    await Promise.race([registry.stopRun(r, { person: true }), sleep(300)])
    boot.open()
    await sleep(400)
    const rows = registry.eventsAfter(r, 0).filter((x) => x.event.type === 'user-text' && x.event.text === 'the correction').length
    expect([sentText(r, 'the correction'), registry.queueList(r).map((q) => q.text), rows]).toEqual([0, ['the correction'], 1])
  } },
  { cell: "O47a O46a with the harness gone before the boot rejects (Antigravity's engine): the boot ends stopped, one stop row, no cut owed, the correction queued once, and nothing goes past the recovery clock", run: async () => {
    const r = await working()
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(registry.get(r)?.status).toBe('idle'))
    registry.reclaimGraceMs = 0
    registry.reclaimIdle(10, Date.now() + 60_000)
    const boot = gate()
    otherGates.set(r, boot.promise)
    failOther.add(r)
    goneBeforeFail.add(r)
    bootError.set(r, 'exited with code 1')
    registry.queueAdd(r, 'the correction')
    await vi.waitFor(() => expect(enteredOther.has(r)).toBe(true))
    await Promise.race([registry.stopRun(r, { person: true }), sleep(300)])
    boot.open()
    await sleep(400)
    expect(registry.resumesItself(r)).toBe(false)
    now += 3_600_000
    await registry.resumer.tick()
    await sleep(300)
    expect([sentText(r, 'the correction'), continues(r), registry.queueList(r).map((q) => q.text), stopsOf(r)]).toEqual([0, 0, ['the correction'], 1])
  } },
  { cell: "O46a a thread at rest whose harness was put down, his correction released to a fresh boot, his Stop while it boots, then the boot fails as a cut the host resumes: the boot ends stopped, one stop row, the correction queued once, and the host's resumer sends nothing past the cut's wait", run: async () => {
    const r = await working()
    emits.get(r)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(registry.get(r)?.status).toBe('idle'))
    registry.reclaimGraceMs = 0
    registry.reclaimIdle(10, Date.now() + 60_000)
    const boot = gate()
    otherGates.set(r, boot.promise)
    failOther.add(r)
    bootError.set(r, 'exited with code 1')
    registry.queueAdd(r, 'the correction')
    await vi.waitFor(() => expect(enteredOther.has(r)).toBe(true))
    await Promise.race([registry.stopRun(r, { person: true }), sleep(300)])
    boot.open()
    await sleep(400)
    now += 3_600_000
    await registry.resumer.tick()
    await sleep(300)
    expect([sentText(r, 'the correction'), continues(r), registry.queueList(r).map((q) => q.text), stopsOf(r)]).toEqual([0, 0, ['the correction'], 1])
  } },
  { cell: "O28 a child's queued kickoff taken by the scheduler, the driver preparing it (Codex's first-turn gate), then his Stop of the child, the harness saying idle at once as Codex does: the stop is recorded once, the start answers false, nothing is sent or queued, his text stays on the transcript once", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    expect(registry.get(child)?.status).toBe('queued')
    const g = gate()
    holdPrep.set(child, g.promise)
    idleOnInterrupt.add(child)
    const answers: boolean[] = []
    const startQueued = registry.startQueued.bind(registry)
    vi.spyOn(registry, 'startQueued').mockImplementation(async (id) => {
      const started = await startQueued(id)
      if (id === child) answers.push(started)
      return started
    })
    slots = 2
    scheduleAgain()
    await vi.waitFor(() => expect(preparing.has(child)).toBe(true))
    await Promise.race([registry.stopRun(child, { person: true }), sleep(300)])
    g.open()
    await sleep(400)
    const rows = registry.eventsAfter(child, 0).filter((r) => r.event.type === 'user-text' && r.event.text === 'the held task').length
    const stops = registry.eventsAfter(child, 0).filter((r) => r.event.type === 'error' && r.event.stopped).length
    expect([sentText(child, 'the held task'), registry.queueList(child).length, rows, stops, store.lastTurnStopped(child), answers]).toEqual([0, 0, 1, 1, true, [false]])
    expect(registry.get(child)?.status).not.toMatch(/running|starting|queued/)
  } },
  { cell: "O29 a child's queued kickoff whose start the provider refuses (Codex's turn/start, after it said running and then idle): the row shows the refusal before it rests, the parent hears the failure once and no bare report, and the kickoff is not queued again", run: async () => {
    let slots = 1
    registry.admission = { cap: () => slots, memoryLow: () => false }
    const parent = await working()
    const child = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: parent })).id
    await registry.send(child, 'the held task')
    refuseStart.set(child, 'the turn could not start')
    const reports: string[] = []
    const deliver = registry.deliverAgentReport.bind(registry)
    vi.spyOn(registry, 'deliverAgentReport').mockImplementation((target, report, opts) => {
      if (report.agentId === child) reports.push(report.text)
      return deliver(target, report, opts)
    })
    slots = 2
    scheduleAgain()
    await sleep(600)
    const errors = registry.eventsAfter(child, 0).flatMap((r) => (r.event.type === 'error' ? [r.event.message] : []))
    expect([errors.filter((m) => m.includes('the turn could not start')).length, registry.get(child)?.status, registry.queueList(child).length, sentText(child, 'the held task')]).toEqual([1, 'idle', 0, 0])
    // One report, and it says the turn failed (the raw words stay off it, as every failure's do); none bare.
    expect([reports.length, reports.filter((r) => r.includes('Its last turn failed')).length]).toEqual([1, 1])
  } },
  { cell: "O15 his word while the host nudge prepares, his turn running, then his Pause: the Pause cuts his turn; his Resume continues it once", run: async () => {
    const { kids: [id] } = await tree(1)
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    await registry.send(id, 'my word', { by: { kind: 'owner' } })
    await vi.waitFor(() => expect(sentText(id, 'my word')).toBe(1))
    emits.get(id)!({ type: 'status', status: 'running' })
    await vi.waitFor(() => expect(registry.get(id)?.status).toBe('running'))
    await Promise.race([registry.pauseRun(id), sleep(300)])
    g.open()
    await moving
    await sleep(50)
    expect(registry.get(id)?.status).toBe('paused')
    await registry.resumeAllPaused()
    await sleep(50)
    expect([pausedRuns(id), continues(id), registry.get(id)?.status]).toEqual([1, 0, 'running'])
  } },
  { cell: "O16 his Pause of a watching master (its batch open, a subagent at work), then his Resume: the master reads watching again and gets no continuation", run: async () => {
    const master = await working()
    registry.setMaster(master, true)
    openBatches([master])
    emits.get(master)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(registry.get(master)?.status).toBe('watching'))
    const sub = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5', parentId: master })).id
    await registry.send(sub, 'work')
    emits.get(sub)!({ type: 'status', status: 'running' })
    await vi.waitFor(() => expect(registry.get(sub)?.status).toBe('running'))
    await Promise.race([registry.pauseRun(master), sleep(300)])
    expect([registry.get(master)?.status, registry.get(sub)?.status]).toEqual(['paused', 'paused'])
    await registry.resumeAllPaused()
    await sleep(50)
    expect([registry.get(master)?.status, pausedRuns(master), pausedRuns(sub)]).toEqual(['watching', 0, 1])
  } },
  { cell: "O17 a model he picks while the Opus harness boots stands", run: async () => {
    const id = await fableStop()
    const g = gate()
    bootGates.set(id, g.promise)
    const moving = go([id])
    await booting(id)
    const chosen = registry.tune(id, { model: 'claude-sonnet-5-5' })
    await sleep(20)
    g.open()
    await Promise.all([moving, chosen])
    await sleep(50)
    // His pick waits for the same boot; whether the nudge went in first or stood down, his model is the row's.
    expect(registry.get(id)?.model).toBe('claude-sonnet-5-5')
  } },
  { cell: "O18 the scheduler looks for a harness to reclaim while the nudge prepares on its fresh Opus harness (the row at rest, its last activity past the grace): the harness is kept, and the nudge goes in", run: async () => {
    const id = await fableStop()
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    expect(registry.get(id)?.status).toBe('idle')
    // A queued thread waits on the cap, long after the grace: the scheduler asks for an idle harness to put down.
    const reclaimed = registry.reclaimIdle(1, Date.now() + 3_600_000)
    expect([reclaimed.freed, disposing.has(id)]).toEqual([0, false])
    g.open()
    await moving
    await sleep(50)
    await expectMoved(id)
  } },
  { cell: "O19 a focus boot of the thread (he opens it) while the old Fable harness goes down: the nudge does not go in on that Fable harness, and the row stays on Fable with its stop", run: async () => {
    const id = await fableStop()
    const g = gate()
    down.fable = g.promise
    const moving = go([id])
    await vi.waitFor(() => expect(disposingFable.has(id)).toBe(true))
    expect(registry.focusBoot(registry.get(id)!)).toBe(true)
    g.open()
    await moving.catch(() => {})
    await sleep(50)
    expect(sends.filter((x) => x.id === id && x.text.includes('<continue-run>') && x.model !== OPUS)).toEqual([])
    expect(state(id)).toMatchObject({ model: FABLE, shows: true })
  } },
  { cell: "O19b O19 with the focus boot still in flight when the nudge looks for its harness: the nudge yields to it, sends nothing, and the row stays on Fable with its stop", run: async () => {
    const id = await fableStop()
    const g = gate()
    down.fable = g.promise
    const moving = go([id])
    await vi.waitFor(() => expect(disposingFable.has(id)).toBe(true))
    const focus = gate()
    otherGates.set(id, focus.promise)
    expect(registry.focusBoot(registry.get(id)!)).toBe(true)
    await vi.waitFor(() => expect(enteredOther.has(id)).toBe(true))
    g.open()
    await sleep(50)
    focus.open()
    await moving.catch(() => {})
    await sleep(50)
    expect([continues(id), entered.has(id)]).toEqual([0, false])
    expect(state(id)).toMatchObject({ model: FABLE, shows: true })
  } },
  { cell: "O19c O19b with his word while the focus boot is still in flight: the nudge yields before it lends Opus, so his word goes on the Fable harness he opened", run: async () => {
    const id = await fableStop()
    const g = gate()
    down.fable = g.promise
    const moving = go([id])
    await vi.waitFor(() => expect(disposingFable.has(id)).toBe(true))
    const focus = gate()
    otherGates.set(id, focus.promise)
    expect(registry.focusBoot(registry.get(id)!)).toBe(true)
    await vi.waitFor(() => expect(enteredOther.has(id)).toBe(true))
    g.open()
    await sleep(50)
    const mine = registry.send(id, 'my word', { by: { kind: 'owner' } })
    await sleep(20)
    focus.open()
    await Promise.all([moving.catch(() => {}), mine])
    await vi.waitFor(() => expect(sentText(id, 'my word')).toBe(1))
    await sleep(50)
    expect(sends.filter((x) => x.id === id && x.text.includes('my word')).map((x) => x.model)).toEqual([FABLE])
    expect([registry.get(id)?.model, continues(id), entered.has(id)]).toEqual([FABLE, 0, false])
  } },
  { cell: "O11 his Pause while the driver prepares the nudge: the row never said running; the thread reads paused for the tree, after a restart too; his Resume, by the control, sends nothing and gives the stop to its path", run: async () => {
    const id = await fableStop()
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    expect([registry.get(id)?.status, registry.get(id)?.model]).toEqual(['idle', FABLE])
    await Promise.race([registry.pauseRun(id), sleep(300)])
    g.open()
    await moving
    await sleep(50)
    expect(state(id)).toMatchObject({ model: FABLE, shows: true, nudges: 0 })
    expect([registry.get(id)?.status, registry.get(id)?.treeHasPaused]).toEqual(['paused', true])
    await comeBack()
    expect([registry.get(id)?.status, registry.get(id)?.treeHasPaused]).toEqual(['paused', true])
    room.own = false
    room.opus = false
    const resumed = await registry.resumeAllPaused()
    expect(resumed.attempted).toEqual([id])
    await sleep(50)
    expect([continues(id), pausedRuns(id), registry.get(id)?.status]).toEqual([0, 0, 'idle'])
    expect(state(id)).toMatchObject({ model: FABLE, stop: path === 'auto' ? 'resumer' : 'him', shows: true })
  } },
  { cell: "O11f the title bar's Pause all while the driver prepares a stopped root's nudge: the root reads paused and the nudge stays out once the preparation ends", run: async () => {
    const id = await fableStop()
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    const paused = await Promise.race([registry.pauseAllRunning(), sleep(1_000).then(() => null)])
    expect(paused?.attempted).toEqual([id])
    g.open()
    await moving
    await sleep(50)
    expect([registry.get(id)?.status, continues(id)]).toEqual(['paused', 0])
  } },
  { cell: "O11g Pause all from a project's menu (or a host's, or the board's selection) while a parent at rest has its stopped child's nudge preparing: the host counts the resume as the tree's live work, the parent is a target, reads paused, and the nudge stays out", run: async () => {
    const { parent, kids: [id] } = await tree(1)
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    expect(registry.get(parent)?.status).toBe('idle')
    expect(registry.get(parent)?.treeHasLiveWork).toBe(true)
    // The window's rule for Pause all, menus and counts (threadBatch.ts hasRunningTurn), on the host's flag.
    const targets = registry.list().filter((t) => !t.parentId && !t.archived && t.status !== 'paused' && (['starting', 'running', 'waiting'].includes(t.status) || !!t.treeHasLiveWork))
    expect(targets.map((t) => t.id)).toEqual([parent])
    await Promise.race([registry.batch('pause', targets.map((t) => t.id)), sleep(1_000)])
    g.open()
    await moving
    await sleep(50)
    expect([registry.get(parent)?.status, continues(id)]).toEqual(['paused', 0])
  } },
  { cell: "O11b his Pause, then his Resume, while the driver still prepares the nudge: nothing is sent, and the stop goes to its path", run: async () => {
    const id = await fableStop()
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    await Promise.race([registry.pauseRun(id), sleep(300)])
    expect([registry.get(id)?.status, registry.get(id)?.model]).toEqual(['paused', FABLE])
    room.opus = false
    await registry.resumeAllPaused()
    await sleep(50)
    expect([continues(id), pausedRuns(id)]).toEqual([0, 0])
    g.open()
    await moving
    await sleep(50)
    expect([continues(id), pausedRuns(id)]).toEqual([0, 0])
    expect(state(id)).toMatchObject({ model: FABLE, stop: path === 'auto' ? 'resumer' : 'him', shows: true })
  } },
  { cell: "O11c his follow-up queued while the thread reads paused, then Fable's room and his Resume by the control: his text reaches Fable once, neither continuation is sent", run: async () => {
    const id = await fableStop()
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    await Promise.race([registry.pauseRun(id), sleep(300)])
    g.open()
    await moving
    await sleep(50)
    expect([registry.get(id)?.status, registry.get(id)?.model]).toEqual(['paused', FABLE])
    expect(await registry.send(id, 'my follow-up', { by: { kind: 'owner' } })).toBe('queued')
    room.own = true
    room.opus = false
    await registry.resumeAllPaused()
    await vi.waitFor(() => expect(sentText(id, 'my follow-up')).toBe(1))
    await sleep(50)
    expect([sentText(id, 'my follow-up'), continues(id), pausedRuns(id)]).toEqual([1, 0, 0])
    expect(sends.filter((x) => x.id === id && x.text.includes('my follow-up')).map((x) => x.model)).toEqual([FABLE])
  } },
  { cell: "O11d his Pause of a tree whose parent is at rest while the child's driver prepares the nudge: the parent reads paused for the tree; his Resume sends neither continuation to either thread", run: async () => {
    const { parent, kids: [id] } = await tree(1)
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    g.open()
    await moving
    await sleep(50)
    expect([registry.get(parent)?.status, registry.get(id)?.status]).toEqual(['paused', 'idle'])
    room.own = false
    room.opus = false
    const resumed = await registry.resumeAllPaused()
    expect(resumed.attempted).toEqual([parent])
    await sleep(50)
    expect([pausedRuns(parent), continues(parent), pausedRuns(id), continues(id)]).toEqual([0, 0, 0, 0])
    expect([registry.get(parent)?.status, registry.get(id)?.status]).toEqual(['idle', 'idle'])
    expect(state(id)).toMatchObject({ model: FABLE, stop: path === 'auto' ? 'resumer' : 'him', shows: true })
  } },
  { cell: "O11h O11d after the old claim ended, then his strip press (Resume as Opus) grouped with another tree's stop: the paused tree is refused before anything is taken, the other goes on; his Resume of the tree then gives the ordinary result", run: async () => {
    const { parent, kids: [id] } = await tree(1)
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    g.open()
    await moving
    await sleep(50)
    expect([registry.get(parent)?.status, registry.get(id)?.status]).toEqual(['paused', 'idle'])
    // The second tree is a press's to take: on the host's own path, its switches go off so the host owes it nothing.
    if (path === 'auto') registry.setLimitSettings({ resume: false, fableFallback: false })
    const other = await fableStop()
    const before = { stop: state(id).stop, paused: registry.resumer.rowOf(id)?.paused ?? null, made: registry.resumer.made(id) }
    room.opus = true
    room.own = false
    const pressed = await registry.batch('continueAsFallback', [id, other])
    expect(pressed.succeeded).toEqual([other])
    expect(pressed.failed.map((f) => f.sessionId)).toEqual([id])
    expect([continues(id), pausedRuns(id), continues(parent), pausedRuns(parent)]).toEqual([0, 0, 0, 0])
    expect({ stop: state(id).stop, paused: registry.resumer.rowOf(id)?.paused ?? null, made: registry.resumer.made(id) }).toEqual(before)
    await expectMoved(other)
    if (path === 'auto') registry.setLimitSettings({ resume: true, fableFallback: true })
    // His own Resume of the paused tree: the ordinary result, as O11d.
    room.opus = false
    await registry.resumeAllPaused()
    await sleep(50)
    expect([registry.get(parent)?.status, continues(id), pausedRuns(parent)]).toEqual(['idle', 0, 0])
    expect(state(id)).toMatchObject({ model: FABLE, stop: path === 'auto' ? 'resumer' : 'him', shows: true })
  } },
  { cell: "O11i O11 after the old claim ended (the stopped thread is the paused root), then his strip press grouped with another tree's stop: the paused root is refused and its stop keeps its pause mark; the other goes on; his Resume then gives the stop to its path", run: async () => {
    const id = await fableStop()
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    await Promise.race([registry.pauseRun(id), sleep(300)])
    g.open()
    await moving
    await sleep(50)
    expect(registry.get(id)?.status).toBe('paused')
    // The second tree is a press's to take: on the host's own path, its switches go off so the host owes it nothing.
    if (path === 'auto') registry.setLimitSettings({ resume: false, fableFallback: false })
    const other = await fableStop()
    const before = { stop: state(id).stop, paused: registry.resumer.rowOf(id)?.paused ?? null, made: registry.resumer.made(id) }
    room.opus = true
    room.own = false
    const pressed = await registry.batch('continueAsFallback', [id, other])
    expect(pressed.succeeded).toEqual([other])
    expect(pressed.failed.map((f) => f.sessionId)).toEqual([id])
    expect([continues(id), pausedRuns(id)]).toEqual([0, 0])
    expect({ stop: state(id).stop, paused: registry.resumer.rowOf(id)?.paused ?? null, made: registry.resumer.made(id) }).toEqual(before)
    await expectMoved(other)
    if (path === 'auto') registry.setLimitSettings({ resume: true, fableFallback: true })
    room.opus = false
    await registry.resumeAllPaused()
    await sleep(50)
    expect([registry.get(id)?.status, continues(id), pausedRuns(id)]).toEqual(['idle', 0, 0])
    expect(state(id)).toMatchObject({ model: FABLE, stop: path === 'auto' ? 'resumer' : 'him', shows: true })
  } },
  { cell: "O11k O11d, then Failed's Continue all over the paused tree and another failed tree (his Continue per root), and the host's Continue all: the paused tree is refused before anything is heard, halted or claimed; the other goes on; his tree Resume then gives the usual result", run: async () => {
    const { parent, kids: [id] } = await tree(1)
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    g.open()
    await moving
    await sleep(50)
    expect([registry.get(parent)?.status, registry.get(id)?.status]).toEqual(['paused', 'idle'])
    // The other failed tree is his Continue's to take: on the host's own path its switches go off so the host owes it nothing.
    if (path === 'auto') registry.setLimitSettings({ resume: false, fableFallback: false })
    const other = await fableStop()
    const before = { stop: state(id).stop, paused: registry.resumer.rowOf(id)?.paused ?? null, made: registry.resumer.made(id) }
    const each = await Promise.allSettled([registry.continueByHim(parent, { owner: true }), registry.continueByHim(other, { owner: true })])
    expect(each.map((r) => r.status)).toEqual(['rejected', 'fulfilled'])
    await registry.continueAllErrors()
    await sleep(50)
    expect([continues(id), pausedRuns(id), continues(parent), pausedRuns(parent), continues(other)]).toEqual([0, 0, 0, 0, 1])
    expect({ stop: state(id).stop, paused: registry.resumer.rowOf(id)?.paused ?? null, made: registry.resumer.made(id) }).toEqual(before)
    if (path === 'auto') registry.setLimitSettings({ resume: true, fableFallback: true })
    room.opus = false
    await registry.resumeAllPaused()
    await sleep(50)
    expect([registry.get(parent)?.status, continues(id), pausedRuns(parent)]).toEqual(['idle', 0, 0])
    expect(state(id)).toMatchObject({ model: FABLE, stop: path === 'auto' ? 'resumer' : 'him', shows: true })
  } },
  { cell: "O11l O11d, then the child's own Retry (his Continue of the child): refused before anything is heard, halted or claimed; nothing is sent; his tree Resume then gives the usual result", run: async () => {
    const { parent, kids: [id] } = await tree(1)
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    await Promise.race([registry.pauseRun(parent), sleep(300)])
    g.open()
    await moving
    await sleep(50)
    expect([registry.get(parent)?.status, registry.get(id)?.status]).toEqual(['paused', 'idle'])
    const before = { stop: state(id).stop, paused: registry.resumer.rowOf(id)?.paused ?? null, made: registry.resumer.made(id) }
    await expect(registry.continueByHim(id, { owner: true })).rejects.toThrow('its tree is paused')
    await sleep(50)
    expect([continues(id), pausedRuns(id), continues(parent)]).toEqual([0, 0, 0])
    expect({ stop: state(id).stop, paused: registry.resumer.rowOf(id)?.paused ?? null, made: registry.resumer.made(id) }).toEqual(before)
    room.opus = false
    await registry.resumeAllPaused()
    await sleep(50)
    expect([registry.get(parent)?.status, continues(id)]).toEqual(['idle', 0])
    expect(state(id)).toMatchObject({ model: FABLE, stop: path === 'auto' ? 'resumer' : 'him', shows: true })
  } },
  { cell: "O11j a resume of a child under a parent at rest: the parent's row goes out with the tree's live work as the resume takes the child and without it as it lets go, and no running is said", run: async () => {
    const { parent, kids: [id] } = await tree(1)
    const pushes: { id: string; status: string; live: boolean }[] = []
    const off = registry.onMeta((m) => void pushes.push({ id: m.id, status: m.status, live: !!m.treeHasLiveWork }))
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    expect(pushes.some((p) => p.id === parent && p.live)).toBe(true)
    room.held = false
    g.open()
    await moving
    await sleep(50)
    off()
    expect(pushes.filter((p) => p.id === parent).at(-1)?.live).toBe(false)
    expect(pushes.filter((p) => p.status === 'running')).toEqual([])
  } },
  { cell: "O11e his correction queued while it reads paused, his Resume with the nudge still held, then the nudge stands down: his correction reaches Fable once, no continuation", run: async () => {
    const id = await fableStop()
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    await Promise.race([registry.pauseRun(id), sleep(300)])
    expect(await registry.send(id, 'my correction', { by: { kind: 'owner' } })).toBe('queued')
    room.own = true
    room.opus = false
    await registry.resumeAllPaused()
    g.open()
    await moving
    await vi.waitFor(() => expect(sentText(id, 'my correction')).toBe(1))
    await sleep(50)
    expect(sends.filter((x) => x.id === id && x.text.includes('my correction')).map((x) => x.model)).toEqual([FABLE])
    expect([continues(id), pausedRuns(id), registry.get(id)?.model]).toEqual([0, 0, FABLE])
  } },
  { cell: "O9b the held Opus account fills while the driver prepares the nudge, with a parent: the row never said running; no report to the parent, no nudge", run: async () => {
    const { parent, kids: [id] } = await tree(1)
    if (path === 'auto') registry.setLimitSettings({ resume: false, fableFallback: true })
    const reports = vi.spyOn(registry, 'deliverAgentReport')
    const told = () => reports.mock.calls.filter(([to, r]) => to === parent && r.agentId === id).length
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    expect(registry.get(id)?.status).toBe('idle')
    room.held = false
    g.open()
    await moving
    await sleep(100)
    expect([told(), continues(parent), registry.get(id)?.status]).toEqual([0, 0, 'idle'])
    expect(state(id)).toMatchObject({ model: FABLE, shows: true, nudges: 0 })
  } },
  { cell: "O9c O9b with the child a sub-master its open batch keeps watching, its master listening: it reads watching throughout, its master hears nothing", run: async () => {
    const upper = await working()
    registry.setMaster(upper, true)
    const id = await fableStop(undefined, { masterId: upper, master: true })
    openBatches([upper, id])
    emits.get(id)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(registry.get(id)?.status).toBe('watching'))
    if (path === 'auto') registry.setLimitSettings({ resume: false, fableFallback: true })
    const reports = vi.spyOn(registry, 'deliverAgentReport')
    const told = () => reports.mock.calls.filter(([to, r]) => to === upper && r.agentId === id).length
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    expect(registry.get(id)?.status).toBe('watching')
    room.held = false
    g.open()
    await moving
    await sleep(100)
    expect([told(), registry.get(id)?.status, continues(upper)]).toEqual([0, 'watching', 0])
    expect(state(id)).toMatchObject({ model: FABLE, shows: true, nudges: 0 })
  } },
  { cell: "O9 the held Opus account fills while another Opus account has room: it stands down, Fable with its stop", run: async () => {
    const id = await fableStop()
    const g = gate()
    bootGates.set(id, g.promise)
    const moving = go([id])
    await booting(id)
    room.held = false
    g.open()
    await moving
    await sleep(50)
    expect(state(id)).toMatchObject(backOnFable())
  } },
  { cell: "O10 the automatic fallback switch turned off while it boots: the host's own stands down and leaves the press offered; a press goes on", run: async () => {
    const id = await fableStop()
    if (path === 'press') registry.setLimitSettings({ fableFallback: true })
    const g = gate()
    bootGates.set(id, g.promise)
    const moving = go([id])
    await booting(id)
    expect(registry.limitSettings().fableFallback).toBe(true)
    registry.setLimitSettings({ fableFallback: false })
    g.open()
    await moving
    await sleep(50)
    if (path === 'press') return expectMoved(id)
    expect(state(id)).toMatchObject(backOnFable())
    registry.restampLimits()
    expect(registry.get(id)?.failure?.limit?.fallback).toBe(true)
  } },

  // M. His word while the Opus harness boots or the nudge prepares.
  { cell: "M1 his message while the Opus harness boots: it takes the boot's model, Opus stays his turn's, the old nudge never goes", run: async () => {
    const id = await fableStop()
    const g = gate()
    bootGates.set(id, g.promise)
    const moving = go([id])
    await booting(id)
    const mine = registry.send(id, 'my word', { by: { kind: 'owner' } })
    await sleep(20)
    g.open()
    await Promise.all([moving, mine])
    await sleep(50)
    expect(state(id)).toMatchObject({ model: OPUS, nudges: 0 })
    expect(sends.filter((x) => x.id === id && x.text.includes('my word')).map((x) => x.model)).toEqual([OPUS])
  } },
  { cell: "M1b his message while the Opus harness boots, and the boot fails: his row reads error with the boot's reason and stays on Fable; his message waits in the queue", run: async () => {
    const id = await fableStop()
    const g = gate()
    bootGates.set(id, g.promise)
    failBoot.add(id)
    const moving = go([id])
    await booting(id)
    const mine = registry.send(id, 'my word', { by: { kind: 'owner' } })
    await sleep(20)
    g.open()
    await Promise.all([moving.catch(() => {}), mine])
    await sleep(50)
    expect(registry.get(id)).toMatchObject({ status: 'error', model: FABLE })
    // The boot's own reason is on the transcript, as any failed boot's is.
    expect(registry.eventsAfter(id, 0).some((r) => r.event.type === 'error' && r.event.message.includes('harness did not start'))).toBe(true)
    expect([sentText(id, 'my word'), continues(id)]).toEqual([0, 0])
    expect(registry.queueList(id).map((q) => q.text)).toEqual(['my word'])
  } },
  { cell: "M2 the host closes before his message is stored: Fable with its stop", run: async () => {
    const id = await fableStop()
    bootGates.set(id, gate().promise)
    void go([id])
    await booting(id)
    // An effort-changing send waits for the same boot before anything of it is stored.
    void registry.send(id, 'my word', { by: { kind: 'owner' }, reasoning: 'max' }).catch(() => {})
    await sleep(20)
    await comeBack({ clean: true })
    expect(state(id)).toMatchObject({ model: FABLE, shows: true, nudges: 0 })
  } },
  { cell: "M2b his message while the Opus harness boots takes its model: the row's model and his row reach disk together, so a reopen at the model's write finds both", run: async () => {
    const id = await fableStop()
    const g = gate()
    bootGates.set(id, g.promise)
    const moving = go([id])
    await booting(id)
    let seen: { model: string | null | undefined; word: boolean } | null = null
    const write = store.updateSession.bind(store)
    vi.spyOn(store, 'updateSession').mockImplementation((sid, patch) => {
      const row = write(sid, patch)
      if (sid === id && patch.model === OPUS && !seen) {
        // What a reopen reads the moment this write returns to the loop.
        queueMicrotask(() => {
          const db2 = openDb(join(root, 'test.db'))
          const s2 = new Store(db2)
          seen = { model: s2.getSession(id)?.model, word: s2.eventsAfter(id, 0).some((r) => r.event.type === 'user-text' && r.event.text === 'my word') }
          db2.close()
        })
      }
      return row
    })
    const mine = registry.send(id, 'my word', { by: { kind: 'owner' } })
    await sleep(20)
    g.open()
    await Promise.all([moving, mine])
    await sleep(50)
    expect(seen).toEqual({ model: OPUS, word: true })
    expect([registry.get(id)?.model, rowModelOf(id, 'my word'), continues(id)]).toEqual([OPUS, OPUS, 0])
  } },
  { cell: "M5 a thread whose row has an empty model on record, a focus boot in flight when he writes: his turn joins that boot, one boot in all", run: async () => {
    const id = (await registry.create({ cwd: root, provider: 'claude', model: 'claude-sonnet-5-5' })).id
    await registry.send(id, 'hello')
    emits.get(id)!({ type: 'status', status: 'idle' })
    await sleep(20)
    store.updateSession(id, { model: '' })
    await comeBack()
    started.length = 0
    const g = gate()
    otherGates.set(id, g.promise)
    expect(registry.focusBoot(registry.get(id)!)).toBe(true)
    await vi.waitFor(() => expect(enteredOther.has(id)).toBe(true))
    const mine = registry.send(id, 'my word', { by: { kind: 'owner' } })
    await sleep(20)
    g.open()
    await mine
    await vi.waitFor(() => expect(sentText(id, 'my word')).toBe(1))
    expect(started.filter((x) => x === id)).toHaveLength(1)
  } },
  { cell: "M3 his follow-up to the first child runs and settles while the second still boots: the first is on Opus, the second goes on", run: async () => {
    const { kids: [a, b] } = await tree(2)
    const ga = gate()
    const gb = gate()
    bootGates.set(a, ga.promise)
    bootGates.set(b, gb.promise)
    const moving = go([a, b])
    await booting(a)
    const mine = registry.send(a, 'my follow-up', { by: { kind: 'owner' } })
    await sleep(20)
    ga.open()
    await mine
    await vi.waitFor(() => expect(his(a, 'my follow-up')).toBe(true))
    emits.get(a)!({ type: 'status', status: 'idle' })
    await sleep(50)
    gb.open()
    await moving
    await sleep(50)
    expect(state(a)).toMatchObject({ model: OPUS, shows: false, nudges: 0 })
    await expectMoved(b)
  } },
  { cell: "M4 his word while the driver prepares the old nudge, answered while that nudge is still held: the parent hears his turn once, the old nudge sends nothing", run: async () => {
    const { parent, kids: [id] } = await tree(1)
    const reports = vi.spyOn(registry, 'deliverAgentReport')
    const told = () => reports.mock.calls.filter(([to, r]) => to === parent && r.agentId === id).length
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    await registry.send(id, 'my word', { by: { kind: 'owner' } })
    await vi.waitFor(() => expect(sentText(id, 'my word')).toBe(1))
    emits.get(id)!({ type: 'status', status: 'running' })
    emits.get(id)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(told()).toBe(1))
    g.open()
    await moving
    await sleep(100)
    expect([told(), continues(id), registry.get(id)?.status]).toEqual([1, 0, 'idle'])
  } },
  { cell: "M4b his word while the driver prepares the old nudge; the old nudge stands down while his turn still runs: the row runs until his turn ends and the parent hears it once", run: async () => {
    const { parent, kids: [id] } = await tree(1)
    const reports = vi.spyOn(registry, 'deliverAgentReport')
    const told = () => reports.mock.calls.filter(([to, r]) => to === parent && r.agentId === id).length
    const g = gate()
    holdSend.set(id, g.promise)
    const moving = go([id])
    await vi.waitFor(() => expect(preparing.has(id)).toBe(true))
    await registry.send(id, 'my word', { by: { kind: 'owner' } })
    await vi.waitFor(() => expect(sentText(id, 'my word')).toBe(1))
    emits.get(id)!({ type: 'status', status: 'running' })
    g.open()
    await moving
    await sleep(50)
    expect([registry.get(id)?.status, told()]).toEqual(['running', 0])
    emits.get(id)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(told()).toBe(1))
    await sleep(50)
    expect([told(), continues(id), registry.get(id)?.status]).toEqual([1, 0, 'idle'])
  } },

  // D. The nudge in, or the boot failed.
  { cell: "D1 one child goes on, the other's boot fails: Opus where the nudge went, the other on Fable with its stop", run: async () => {
    const { kids: [a, b] } = await tree(2)
    failBoot.add(b)
    await go([a, b]).catch(() => {})
    await sleep(50)
    await expectMoved(a)
    expect(state(b)).toMatchObject(backOnFable())
  } },
  { cell: "D2 a restart after the nudge went in: Opus stays", run: async () => {
    const id = await fableStop()
    await go([id])
    await sleep(50)
    await comeBack()
    await expectMoved(id)
  } },
  { cell: "D3 a restart after the boot failed: the stop and its one charged try are as they were", run: async () => {
    const id = await fableStop()
    failBoot.add(id)
    await go([id]).catch(() => {})
    await sleep(50)
    const made = path === 'auto' ? 1 : 0
    expect(registry.resumer.made(id)).toBe(made)
    await comeBack()
    expect(state(id)).toMatchObject(backOnFable())
    expect(registry.resumer.made(id)).toBe(made)
  } },
]

describe("the Opus fallback's nudge, cell by cell (D-fallback-matrix.md)", () => {
  for (const p of ['auto', 'press'] as const) {
    for (const c of CELLS) {
      if (c.paths && !c.paths.includes(p)) continue
      const failing = c.fails?.[p]
      const name = `${c.cell} [${p}]${failing ? ` (fails: ${failing})` : ''}`
      ;(failing ? it.fails : it)(name, async () => {
        path = p
        open()
        await c.run()
      })
    }
  }
})
