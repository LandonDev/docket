import { mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { SessionRegistry, watchLine } from './sessions'
import { wireRuns } from './runWiring'
import { readTaskLog } from './taskLog'
import type { DriverCtx } from './drivers/types'
import type { AgentEvent, BackgroundTask, BackgroundWork, SessionMeta } from '../../shared/events'

/**
 * The 'watching' status through the registry: a fake claude driver whose
 * emit the test holds, so it can play the driver's status events by hand.
 */
const emits = new Map<string, (e: AgentEvent) => void>()
/** The driver's word that its process is gone with no turn open. */
const gones = new Map<string, () => void>()
const sends = new Map<string, string[]>()
const disposed: string[] = []
const stopped: string[] = []
/** Handles whose process died: send throws, alive says no; a fresh start clears it. */
const dead = new Set<string>()
const spawns = new Map<string, number>()
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx) => {
        const id = ctx.session.id
        emits.set(id, ctx.emit)
        gones.set(id, ctx.harnessGone!)
        spawns.set(id, (spawns.get(id) ?? 0) + 1)
        dead.delete(id)
        return {
          send: async (text: string) => {
            if (dead.has(id)) throw new Error('harness gone')
            sends.set(id, [...(sends.get(id) ?? []), text])
            ctx.emit({ type: 'status', status: 'running' })
          },
          alive: () => !dead.has(id),
          interrupt: () => {},
          stopTask: async (taskId: string) => {
            stopped.push(`${id}:${taskId}`)
          },
          dispose: async () => {
            disposed.push(id)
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
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-watching-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  emits.clear()
  gones.clear()
  sends.clear()
  disposed.length = 0
  stopped.length = 0
  dead.clear()
  spawns.clear()
})
afterEach(async () => {
  vi.useRealTimers()
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20))
const emit = (id: string, e: AgentEvent): void => emits.get(id)!(e)
const types = (id: string): string[] =>
  registry
    .eventsAfter(id, 0)
    .map((r) => `${r.event.type}${r.event.type === 'status' ? ':' + r.event.status : ''}`)

/** A session with a live handle, mid-turn (the fake send stamps running). */
async function live(parentId?: string): Promise<string> {
  const s = await registry.create({ cwd: root, provider: 'claude', parentId })
  await registry.send(s.id, 'go')
  await settle()
  return s.id
}

it('watching shows the tasks it waits on and keeps its handle through the sweep', async () => {
  const id = await live()
  vi.useFakeTimers()
  emit(id, { type: 'background-tasks', tasks: ['upload the build'] })
  emit(id, { type: 'status', status: 'watching' })
  expect(registry.get(id)).toMatchObject({ status: 'watching', activity: 'Waiting on upload the build', statusDetail: 'upload the build' })
  registry.startIdleSweep(0)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(disposed).toEqual([])
  emit(id, { type: 'background-tasks', tasks: ['upload the build', 'poll CI'] })
  expect(registry.get(id)?.activity).toBe('Waiting on 2 background tasks')
  expect(registry.get(id)?.statusDetail).toBe('2 background tasks')
  emit(id, { type: 'status', status: 'idle' })
  expect(registry.get(id)).toMatchObject({ status: 'idle', activity: null, statusDetail: null })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(disposed).toEqual([id])
})

const task = (label: string, kind: BackgroundTask['kind'] = 'shell'): BackgroundTask => ({
  id: label,
  label,
  kind,
  startedAt: 0
})
const work = (over: Partial<BackgroundWork>): BackgroundWork => ({
  tasks: [],
  agents: [],
  batch: null,
  watchingSince: null,
  ...over
})

it('watchLine names one task, counts the rest, and clips the line', () => {
  expect(watchLine(undefined)).toBe('Waiting on background work')
  expect(watchLine(work({}))).toBe('Waiting on background work')
  expect(watchLine(work({ tasks: [task('x')] }))).toBe('Waiting on x')
  expect(watchLine(work({ tasks: [task('a'), task('b')] }))).toBe('Waiting on 2 commands')
  expect(watchLine(work({ agents: ['c1', 'c2', 'c3'], tasks: [task('m', 'monitor')] }))).toBe(
    'Waiting on 3 subagents, a monitor'
  )
  expect(watchLine(work({ batch: { out: 2, total: 3 } }))).toBe('Waiting on 2 batch threads')
  expect(watchLine(work({ batch: { out: 0, total: 3 } }))).toBe("Waiting on the batch's steps")
  const long = watchLine(work({ tasks: [task('y'.repeat(200))] }))
  expect(long.length).toBe(120)
  expect(long.endsWith('…')).toBe(true)
})

it('the meta carries the structured tasks and the watching stretch', async () => {
  const id = await live()
  const items: BackgroundTask[] = [{ id: 't1', label: 'serve the app', kind: 'shell', startedAt: 5, command: 'bun run dev', callId: 'c1' }]
  emit(id, { type: 'background-tasks', tasks: ['serve the app'], items })
  expect(registry.get(id)?.background).toMatchObject({ tasks: items, agents: [], batch: null, watchingSince: null })
  const before = Date.now()
  emit(id, { type: 'status', status: 'watching' })
  const since = registry.get(id)?.background?.watchingSince
  expect(since).toBeGreaterThanOrEqual(before)
  // Watching again (a repeat status) keeps the stretch's start.
  emit(id, { type: 'status', status: 'watching' })
  expect(registry.get(id)?.background?.watchingSince).toBe(since)
  // A wake ends the stretch.
  emit(id, { type: 'status', status: 'running' })
  expect(registry.get(id)?.background?.watchingSince).toBeNull()
  emit(id, { type: 'background-tasks', tasks: [], items: [] })
  emit(id, { type: 'status', status: 'idle' })
  expect(registry.get(id)?.background).toBeNull()
})

it("a parent's background lists its live child", async () => {
  const parent = await live()
  const child = await live(parent)
  expect(registry.get(parent)?.background?.agents).toEqual([child])
  emit(child, { type: 'status', status: 'idle' })
  await settle()
  expect(registry.get(parent)?.background ?? null).toBeNull()
})

it("a master's batch counts the children still out, and a child settling re-pushes the master", async () => {
  const master = await registry.create({ cwd: root, provider: 'claude' })
  store.updateSession(master.id, { status: 'watching' })
  registry.setMaster(master.id, true)
  const kids: string[] = []
  for (let i = 0; i < 3; i++) {
    const k = await registry.create({ cwd: root, provider: 'claude', masterId: master.id })
    kids.push(k.id)
  }
  await registry.send(kids[0], 'go')
  await registry.send(kids[1], 'go')
  await settle()
  store.updateSession(kids[2], { status: 'idle' })
  expect(registry.get(master.id)).toMatchObject({
    background: { batch: { out: 2, total: 3 } },
    activity: 'Waiting on 2 batch threads',
    statusDetail: '2 batch threads'
  })
  const pushed: string[] = []
  registry.onMeta((m) => {
    if (m.id === master.id) pushed.push(m.activity ?? '')
  })
  emit(kids[0], { type: 'status', status: 'idle' })
  expect(pushed.at(-1)).toBe('Waiting on a batch thread')
})

it("a send's busySince is stamped once and survives a repeated running; an idle with nothing queued is what used to reset it", async () => {
  const s = await registry.create({ cwd: root, provider: 'claude' })
  await registry.send(s.id, 'go')
  const anchor = registry.get(s.id)?.busySince
  expect(anchor).toBeTypeOf('number')
  await new Promise((r) => setTimeout(r, 5))
  emit(s.id, { type: 'status', status: 'running' })
  expect(registry.get(s.id)?.busySince).toBe(anchor)
  // The defect's mechanism (fixed in the driver): a notice turn's result idled the row mid-send.
  emit(s.id, { type: 'status', status: 'idle' })
  expect(registry.get(s.id)?.busySince).toBeNull()
  emit(s.id, { type: 'status', status: 'running' })
  expect(registry.get(s.id)?.busySince).not.toBe(anchor)
})

it('stopTask reaches the live handle, and refuses without one', async () => {
  const id = await live()
  await registry.stopTask(id, 't1')
  expect(stopped).toEqual([`${id}:t1`])
  await expect(registry.stopTask('nope', 't1')).rejects.toThrow('no live harness')
})

it('a persisted watching row resets to idle at boot', async () => {
  const s = await registry.create({ cwd: root, provider: 'claude' })
  store.updateSession(s.id, { status: 'watching' })
  registry.resetStaleStatuses()
  expect(registry.get(s.id)?.status).toBe('idle')
  expect(types(s.id)).toContain('status:idle')
})

it('running → watching reports to a dormant parent once, saying what the child waits on; watching → idle adds no report', async () => {
  const parent = await registry.create({ cwd: root, provider: 'claude' })
  const child = await live(parent.id)
  emit(child, { type: 'background-tasks', tasks: ['poll CI'], items: [task('poll CI', 'monitor')] })
  emit(child, { type: 'status', status: 'watching' })
  await settle()
  expect(types(parent.id).filter((t) => t === 'agent-report')).toHaveLength(1)
  expect(sends.get(parent.id)?.[0]).toContain('settled with status watching')
  expect(sends.get(parent.id)?.[0]).toContain('it is watching poll CI')
  emit(child, { type: 'background-tasks', tasks: [], items: [] })
  emit(child, { type: 'status', status: 'idle' })
  await settle()
  expect(types(parent.id).filter((t) => t === 'agent-report')).toHaveLength(1)
  expect(sends.get(parent.id)).toHaveLength(1)
})

it('a message queued while running drains as a turn when the thread settles into watching', async () => {
  const id = await live()
  const added = registry.queueAdd(id, 'and then this')
  expect(added.kind).toBe('queued')
  expect(registry.queueList(id)).toHaveLength(1)
  expect(sends.get(id)).toEqual(['go'])
  emit(id, { type: 'background-tasks', tasks: ['serve the app'] })
  emit(id, { type: 'status', status: 'watching' })
  await settle()
  expect(registry.queueList(id)).toEqual([])
  expect(sends.get(id)?.at(-1)).toBe('and then this')
  expect(registry.get(id)?.status).toBe('running')
})

it('a message queued into a watching thread goes in at once', async () => {
  const id = await live()
  emit(id, { type: 'background-tasks', tasks: ['serve the app'] })
  emit(id, { type: 'status', status: 'watching' })
  registry.queueAdd(id, 'now please')
  await settle()
  expect(registry.queueList(id)).toEqual([])
  expect(sends.get(id)?.at(-1)).toBe('now please')
})

it('a steer into a dead handle boots a fresh harness and delivers the message once', async () => {
  const id = await live()
  dead.add(id)
  const added = registry.queueAdd(id, 'are you there', { steer: true })
  expect(added.kind).toBe('steered')
  await settle()
  await settle()
  expect(spawns.get(id)).toBe(2)
  expect(sends.get(id)?.filter((t) => t.includes('are you there'))).toEqual(['are you there'])
  const rows = registry.eventsAfter(id, 0).filter((r) => r.event.type === 'user-text' && (r.event as { text: string }).text === 'are you there')
  expect(rows).toHaveLength(1)
  expect(registry.get(id)?.status).toBe('running')
})

it('a watching parent takes a report at once', async () => {
  const parent = await live()
  emit(parent, { type: 'status', status: 'watching' })
  registry.deliverAgentReport(parent, { text: 'R1', agentId: 'c1', title: 'one', status: 'idle' })
  await settle()
  expect(sends.get(parent)).toEqual(['go', 'R1'])
  expect(types(parent).filter((t) => t === 'agent-report')).toHaveLength(1)
})

it("reads a guest link's address in a report as its chip: a parent's model never takes one", async () => {
  const parent = await live()
  emit(parent, { type: 'status', status: 'watching' })
  registry.deliverAgentReport(parent, { text: 'Sent https://share.landonhale.com/g/Ab3dEf9hIjKl#k=theSecret_0123', agentId: 'c1', title: 'one', status: 'idle' })
  await settle()
  expect(sends.get(parent)).toEqual(['go', 'Sent [[guest:Ab3dEf9hIjKl]]'])
})

it('reports parked behind a busy parent coalesce into one wake turn', async () => {
  const parent = await live()
  registry.deliverAgentReport(parent, { text: 'R1', agentId: 'c1', title: 'one', status: 'idle' })
  registry.deliverAgentReport(parent, { text: 'R2', agentId: 'c2', title: 'two', status: 'error' })
  await settle()
  expect(sends.get(parent)).toEqual(['go'])
  emit(parent, { type: 'status', status: 'idle' })
  await settle()
  expect(sends.get(parent)).toEqual(['go', 'R1\n\nR2'])
  const reports = registry
    .eventsAfter(parent, 0)
    .map((r) => r.event)
    .filter((e) => e.type === 'agent-report')
  expect(reports).toMatchObject([
    { agentId: 'c1', title: 'one', status: 'idle' },
    { agentId: 'c2', title: 'two', status: 'error' }
  ])
})

it('Stop on a watching thread drops the handle and lands idle', async () => {
  const id = await live()
  emit(id, { type: 'background-tasks', tasks: ['a monitor'] })
  emit(id, { type: 'status', status: 'watching' })
  await registry.interrupt(id)
  expect(disposed).toEqual([id])
  expect(registry.get(id)).toMatchObject({ status: 'idle', activity: null })
  expect(types(id).at(-1)).toBe('status:idle')
})

it('Kill background tasks drops a watching handle and lands idle', async () => {
  const id = await live()
  emit(id, { type: 'background-tasks', tasks: ['a monitor'] })
  emit(id, { type: 'status', status: 'watching' })
  await registry.killBackground(id)
  expect(disposed).toEqual([id])
  expect(registry.get(id)).toMatchObject({ status: 'idle', activity: null })
  expect(types(id).at(-1)).toBe('status:idle')
})

it('Kill background tasks leaves a running turn alone and reaches a watching child', async () => {
  const parent = await live()
  const child = await live(parent)
  emit(child, { type: 'status', status: 'watching' })
  await registry.killBackground(parent)
  expect(disposed).toEqual([child])
  expect(registry.get(parent)?.status).toBe('running')
  expect(registry.get(child)?.status).toBe('idle')
})

/** The driver's process died with no turn open (drivers/claude.ts
 *  settleStreamEnd): the tasks list is emptied, then the registry is told. */
const harnessDied = (id: string): void => {
  dead.add(id)
  emit(id, { type: 'background-tasks', tasks: [], items: [] })
  gones.get(id)!()
}

it("a thread watching its own task whose harness dies settles idle at the driver's word: no error row, no failure, its Activity emptied", async () => {
  const id = await live()
  emit(id, { type: 'background-tasks', tasks: ['bun test --watch'] })
  emit(id, { type: 'status', status: 'watching' })
  harnessDied(id)
  await settle()
  expect(registry.get(id)).toMatchObject({ status: 'idle', activity: null, failure: null })
  expect(registry.get(id)?.background ?? null).toBeNull()
  expect(types(id).at(-1)).toBe('status:idle')
  expect(types(id)).not.toContain('error')
  expect(disposed).toEqual([id])
  expect(registry.liveIds().has(id)).toBe(false)
})

it('a harness killed mid-turn still lands on error, the host reading it as the harness crashing', async () => {
  const id = await live()
  dead.add(id)
  emit(id, { type: 'error', message: 'Claude Code process terminated by signal SIGKILL' })
  emit(id, { type: 'status', status: 'error' })
  expect(registry.get(id)?.status).toBe('error')
  expect(registry.get(id)?.failure?.kind).toBe('harness_crashed')
})

it('a harness that dies between turns only loses its handle: the row stays idle with no new row', async () => {
  const id = await live()
  emit(id, { type: 'status', status: 'idle' })
  const before = types(id)
  dead.add(id)
  gones.get(id)!()
  await settle()
  expect(types(id)).toEqual(before)
  expect(registry.get(id)?.status).toBe('idle')
  expect(disposed).toEqual([id])
  expect(registry.liveIds().has(id)).toBe(false)
})

it("the driver's word is ignored while a live handle stands behind the row", async () => {
  const id = await live()
  emit(id, { type: 'background-tasks', tasks: ['bun test --watch'] })
  emit(id, { type: 'status', status: 'watching' })
  expect(registry.settleGoneHarness(id)).toBe(false)
  expect(registry.get(id)?.status).toBe('watching')
  expect(disposed).toEqual([])
})

/** The working clock (busySince): a turn from a settled row counts from its
 *  own start; a stretch holds through steers and queue drains. */
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 5))
const statusRow = (id: string, status: string, nth = -1): number => {
  const rows = registry.eventsAfter(id, 0).filter((r) => r.event.type === 'status' && r.event.status === status)
  return rows.at(nth)!.ts
}

it('a turn after a failure counts from its own start', async () => {
  const id = await live()
  const first = registry.get(id)!.busySince
  emit(id, { type: 'error', message: 'boom' })
  emit(id, { type: 'status', status: 'error' })
  await tick()
  await registry.send(id, 'again')
  expect(registry.get(id)!.busySince).toBe(statusRow(id, 'starting'))
  expect(registry.get(id)!.busySince).toBeGreaterThan(first!)
})

it('a wake-up from a watch counts from its own start', async () => {
  const id = await live()
  const first = registry.get(id)!.busySince
  emit(id, { type: 'background-tasks', tasks: ['a monitor'] })
  emit(id, { type: 'status', status: 'watching' })
  expect(registry.get(id)!.busySince).toBe(first)
  await tick()
  emit(id, { type: 'status', status: 'running' })
  expect(registry.get(id)!.busySince).toBe(statusRow(id, 'running'))
  expect(registry.get(id)!.busySince).toBeGreaterThan(first!)
})

it('a steer keeps the stretch, and so does a message queued behind the turn that drains at its idle', async () => {
  const id = await live()
  const first = registry.get(id)!.busySince
  await tick()
  emit(id, { type: 'status', status: 'running' })
  expect(registry.get(id)!.busySince).toBe(first)
  expect(registry.queueAdd(id, 'next').kind).toBe('queued')
  await tick()
  emit(id, { type: 'status', status: 'idle' })
  await settle()
  expect(sends.get(id)).toEqual(['go', 'next'])
  expect(registry.get(id)).toMatchObject({ status: 'running', busySince: first })
})

it('a retry that queues after a failure counts from its queueing, not from the failed turn', async () => {
  const id = await live()
  const failed = registry.get(id)!.busySince!
  emit(id, { type: 'error', message: 'boom' })
  emit(id, { type: 'status', status: 'error' })
  // The harness died with the failure: its handle is gone, so the retry needs a slot.
  dead.add(id)
  gones.get(id)!()
  await settle()
  expect(registry.get(id)?.status).toBe('error')
  registry.admission = { cap: () => 0, memoryLow: () => false }
  await tick()
  await registry.send(id, 'try again')
  expect(registry.get(id)!.status).toBe('queued')
  const queuedAt = statusRow(id, 'queued')
  expect(registry.get(id)!.busySince).toBe(queuedAt)
  expect(queuedAt).toBeGreaterThan(failed)
  // A slot frees: the turn starts and keeps the clock it was queued with.
  registry.admission = { cap: () => 10, memoryLow: () => false }
  expect(await registry.startQueued(id)).toBe(true)
  await settle()
  expect(registry.get(id)).toMatchObject({ status: 'running', busySince: queuedAt })
  expect(sends.get(id)?.at(-1)).toBe('try again')
})

it("a thread's next message carries Work's word that its tools changed, once, ahead of the message", async () => {
  const id = await live()
  emit(id, { type: 'status', status: 'idle' })
  let told = 0
  registry.setToolNotice((sid) => (sid === id && told++ === 0 ? '<tools-changed>\nchanged: guest_link\n</tools-changed>' : null))
  try {
    await registry.send(id, 'make the link')
    await settle()
    await registry.send(id, 'again')
    await settle()
    const [, first, second] = sends.get(id)!
    expect(first).toBe('<tools-changed>\nchanged: guest_link\n</tools-changed>\n\nmake the link')
    expect(second).toBe('again')
  } finally {
    registry.setToolNotice(null)
  }
})

it("a thread's first message carries Work's word on the sign-ins that need him, and no later one does (H6)", async () => {
  const s = await registry.create({ cwd: root, provider: 'claude' })
  const asked: string[] = []
  registry.setFirstNotice(async (sid) => {
    asked.push(sid)
    return '<sign-ins>\nThese need his sign-in now: Outlook on the web.\n</sign-ins>'
  })
  try {
    await registry.send(s.id, 'read my mail')
    await settle()
    emit(s.id, { type: 'status', status: 'idle' })
    await registry.send(s.id, 'again')
    await settle()
    const [first, second] = sends.get(s.id)!
    expect(first).toBe('<sign-ins>\nThese need his sign-in now: Outlook on the web.\n</sign-ins>\n\nread my mail')
    expect(second).toBe('again')
    expect(asked).toEqual([s.id])
  } finally {
    registry.setFirstNotice(null)
  }
})

it("a first message never waits past its bound for Work's word, nor fails on it", async () => {
  const s = await registry.create({ cwd: root, provider: 'claude' })
  vi.useFakeTimers()
  registry.setFirstNotice(() => new Promise(() => {}))
  try {
    const sent = registry.send(s.id, 'go')
    await vi.advanceTimersByTimeAsync(3_000)
    await sent
    vi.useRealTimers()
    await settle()
    expect(sends.get(s.id)?.[0]).toBe('go')
    const t = await registry.create({ cwd: root, provider: 'claude' })
    registry.setFirstNotice(async () => {
      throw new Error('no health')
    })
    await registry.send(t.id, 'go')
    await settle()
    expect(sends.get(t.id)?.[0]).toBe('go')
  } finally {
    vi.useRealTimers()
    registry.setFirstNotice(null)
  }
})

// ── what a thread runs, as one line and as rows (lane W1) ────────────────

it('a watching thread says what it runs as one line, and keeps the older detail for an older reader', async () => {
  const id = await live()
  const items: BackgroundTask[] = [
    { id: 't1', label: 'Wait for the gate to finish', kind: 'shell', startedAt: 5, command: 'until grep -q "^EXIT" /tmp/p/gate.log; do sleep 20; done' },
    { id: 't2', label: 'Run the commit-tier gate', kind: 'shell', startedAt: 9, command: 'bun run gate > /tmp/p/gate.log 2>&1' }
  ]
  emit(id, { type: 'background-tasks', tasks: items.map((t) => t.label), items })
  emit(id, { type: 'status', status: 'watching' })
  const meta = registry.get(id)!
  // The oldest item doing work is named, the waiter counted.
  expect(meta.busyWith).toEqual({ line: 'Running the commit-tier gate and 1 more', since: 9, item: 't2' })
  expect(meta.statusDetail).toBe('2 commands')
  expect(meta.activity).toBe('Waiting on 2 commands')
})

it("a command the open turn waits on is a row once it is ten seconds old, named by its label, and leaves at its result", async () => {
  const id = await live()
  vi.useFakeTimers()
  emit(id, { type: 'status', status: 'running' })
  emit(id, { type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'NODE_ENV=test bunx vitest run', description: 'Run the whole suite on the key-code fix' } })
  expect(registry.get(id)?.background ?? null).toBeNull()
  const started = Date.now()
  await vi.advanceTimersByTimeAsync(10_000)
  const meta = registry.get(id)!
  expect(meta.background?.tasks).toEqual([
    { id: 'call:c1', label: 'Run the whole suite on the key-code fix', kind: 'shell', startedAt: started, command: 'NODE_ENV=test bunx vitest run', callId: 'c1', foreground: true }
  ])
  expect(meta.statusDetail).toBe('Running the whole suite on the key-code fix')
  expect(meta.busyWith).toEqual({ line: 'Running the whole suite on the key-code fix', since: started, item: 'call:c1' })
  // The watch looks at it from its first second, and says the row is one more at the next tick.
  expect(registry.liveRuns().map((r) => r.id)).toEqual(['call:c1'])
  expect(registry.runTick(Date.now())).toEqual({ changed: [id], more: true })
  // Its result takes the row away with a push of its own: the model may think for a while before anything else moves.
  const pushed: (SessionMeta['background'] | null)[] = []
  const off = registry.onMeta((m) => {
    if (m.id === id) pushed.push(m.background ?? null)
  })
  emit(id, { type: 'tool-result', callId: 'c1', output: 'ok', isError: false })
  off()
  // It is no longer running, and stays a while as what just ended, so a reader of its output keeps it.
  expect(pushed.at(-1)).toMatchObject({ tasks: [], ended: [{ id: 'call:c1', callId: 'c1', label: 'Run the whole suite on the key-code fix', outcome: 'finished' }] })
  expect(registry.get(id)?.background?.ended?.[0]).not.toHaveProperty('foreground')
  expect(registry.get(id)?.busyWith ?? null).toBeNull()
  vi.useRealTimers()
})

it('a command of the open turn that failed says so, one that only moved to the background is not said to have ended, and a short one leaves nothing', async () => {
  const id = await live()
  vi.useFakeTimers()
  emit(id, { type: 'status', status: 'running' })
  emit(id, { type: 'tool-call', callId: 'quick', name: 'Bash', input: { command: 'ls' } })
  emit(id, { type: 'tool-result', callId: 'quick', output: 'a', isError: false })
  expect(registry.get(id)?.background ?? null).toBeNull()
  emit(id, { type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'bun run package', description: 'Build the package' } })
  await vi.advanceTimersByTimeAsync(12_000)
  emit(id, { type: 'tool-result', callId: 'c1', output: 'Exit code 1\nENOSPC', isError: true })
  expect(registry.get(id)?.background?.ended?.map((t) => [t.id, t.outcome])).toEqual([['call:c1', 'failed']])
  // Its time limit moved it to the background: the call returned, the command runs on.
  emit(id, { type: 'tool-call', callId: 'c2', name: 'Bash', input: { command: 'bunx vitest run', description: 'Run the suite' } })
  await vi.advanceTimersByTimeAsync(12_000)
  emit(id, { type: 'tool-result', callId: 'c2', output: 'Command running in background with ID: bx1. Output is being written to: /tmp/claude-999/x/tasks/bx1.output', isError: false })
  expect(registry.get(id)?.background?.ended?.map((t) => t.id)).toEqual(['call:c1'])
  // A steer moved it and the harness lists it as a task: it runs, it has not ended.
  emit(id, { type: 'tool-call', callId: 'c3', name: 'Bash', input: { command: 'bun run build', description: 'Build the app' } })
  await vi.advanceTimersByTimeAsync(12_000)
  emit(id, { type: 'background-tasks', tasks: ['Build the app'], items: [{ id: 'bw1', label: 'Build the app', kind: 'shell', startedAt: Date.now(), callId: 'c3' }] })
  emit(id, { type: 'tool-result', callId: 'c3', output: 'moved', isError: false })
  expect(registry.get(id)?.background?.ended?.map((t) => t.id)).toEqual(['call:c1'])
  expect(registry.get(id)?.background?.tasks.map((t) => t.id)).toEqual(['bw1'])
  vi.useRealTimers()
})

it('a task the harness takes off its list before it says how it ended is still kept, and said at once', async () => {
  const id = await live()
  const items: BackgroundTask[] = [{ id: 't1', label: 'Run the gate', kind: 'shell', startedAt: 5, command: 'bun run gate' }]
  emit(id, { type: 'background-tasks', tasks: ['Run the gate'], items })
  emit(id, { type: 'status', status: 'watching' })
  // claude's task_updated (and muse) drop the task from the live list first, then the settle names it.
  emit(id, { type: 'background-tasks', tasks: [], items: [] })
  expect(registry.get(id)?.background?.ended ?? []).toEqual([])
  const pushed: number[] = []
  const off = registry.onMeta((m) => {
    if (m.id === id) pushed.push(m.background?.ended?.length ?? 0)
  })
  emit(id, { type: 'background-task', taskId: 't1', description: 'Run the gate', status: 'completed' })
  off()
  expect(pushed.at(-1)).toBe(1)
  expect(registry.get(id)?.background?.ended?.[0]).toMatchObject({ id: 't1', label: 'Run the gate', outcome: 'finished', command: 'bun run gate' })
  // A settle that names a task nobody listed keeps nothing.
  emit(id, { type: 'background-task', taskId: 'never', description: 'x', status: 'failed' })
  expect(registry.get(id)?.background?.ended).toHaveLength(1)
})

it('a command the harness moves to the background keeps its start, and is never listed twice', async () => {
  const id = await live()
  vi.useFakeTimers()
  emit(id, { type: 'status', status: 'running' })
  emit(id, { type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'bun run build', description: 'Build the app' } })
  const started = Date.now()
  await vi.advanceTimersByTimeAsync(20_000)
  expect(registry.get(id)?.background?.tasks.map((t) => t.id)).toEqual(['call:c1'])
  // A steer moved it: the harness lists the call as a task, first seen now.
  emit(id, { type: 'background-tasks', tasks: ['Build the app'], items: [{ id: 'bw1', label: 'Build the app', kind: 'shell', startedAt: Date.now(), callId: 'c1' }] })
  const tasks = registry.get(id)!.background!.tasks
  expect(tasks.map((t) => t.id)).toEqual(['bw1'])
  expect(tasks[0].startedAt).toBe(started)
  vi.useRealTimers()
})

it('a task that settles stays a while, saying how it ended', async () => {
  const id = await live()
  const items: BackgroundTask[] = [{ id: 't1', label: 'Build the Linux package', kind: 'shell', startedAt: 5, command: 'bun run package' }]
  emit(id, { type: 'background-tasks', tasks: ['Build the Linux package'], items })
  emit(id, { type: 'status', status: 'watching' })
  emit(id, { type: 'background-task', taskId: 't1', description: 'Build the Linux package', status: 'failed' })
  emit(id, { type: 'background-tasks', tasks: [], items: [] })
  const ended = registry.get(id)?.background?.ended
  expect(ended).toHaveLength(1)
  expect(ended![0]).toMatchObject({ id: 't1', label: 'Build the Linux package', outcome: 'failed', command: 'bun run package' })
  // Its keep runs out at the watch's tick.
  expect(registry.runTick(Date.now() + 11 * 60_000).changed).toEqual([id])
})

it("a landing says its stage on its thread's line until it ends", async () => {
  const id = await live()
  emit(id, { type: 'status', status: 'running' })
  registry.setLanding(id, 'Landing, in review', 100)
  expect(registry.get(id)).toMatchObject({ statusDetail: 'Landing, in review', busyWith: { line: 'Landing, in review', since: 100 } })
  // A later stage keeps the landing's start.
  registry.setLanding(id, 'Landing, behind 2 in the queue', 900)
  expect(registry.get(id)).toMatchObject({ statusDetail: 'Landing, behind 2 in the queue', busyWith: { line: 'Landing, behind 2 in the queue', since: 100 } })
  registry.setLanding(id, null)
  expect(registry.get(id)?.busyWith ?? null).toBeNull()
  // A settle drops it whatever the landing last said.
  registry.setLanding(id, 'Landing, merging', 1)
  emit(id, { type: 'status', status: 'idle' })
  emit(id, { type: 'status', status: 'running' })
  expect(registry.get(id)?.busyWith ?? null).toBeNull()
})

it('a wait on agents keeps one start across a wait that timed out and was called again', async () => {
  const parent = await live()
  const child = await live(parent)
  emit(parent, { type: 'status', status: 'running' })
  vi.useFakeTimers()
  registry.setAwaiting(parent, [child], true)
  const since = registry.get(parent)!.busyWith!.since
  expect(since).toBe(Date.now())
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  registry.setAwaiting(parent, [child], false)
  await vi.advanceTimersByTimeAsync(2_000)
  registry.setAwaiting(parent, [child], true)
  expect(registry.get(parent)!.busyWith!.since).toBe(since)
  // A wait begun a long while after the last one is a new wait.
  registry.setAwaiting(parent, [child], false)
  await vi.advanceTimersByTimeAsync(5 * 60_000)
  registry.setAwaiting(parent, [child], true)
  expect(registry.get(parent)!.busyWith!.since).toBe(Date.now())
  vi.useRealTimers()
})

it("the watch's life and log names ride on each row, and a quiet item leads the line", async () => {
  const id = await live()
  const items: BackgroundTask[] = [
    { id: 't1', label: 'Run the gate', kind: 'shell', startedAt: 5 },
    { id: 't2', label: 'Build the phone app', kind: 'shell', startedAt: 9 }
  ]
  registry.runLifeOf = (_s, task) => (task.id === 't2' ? { life: { lastOutputAt: 60, quietSince: 60 }, sources: ['build.log', 'Output'] } : {})
  emit(id, { type: 'background-tasks', tasks: items.map((t) => t.label), items })
  emit(id, { type: 'status', status: 'watching' })
  const meta = registry.get(id)!
  expect(meta.background?.tasks[1]).toMatchObject({ id: 't2', sources: ['build.log', 'Output'], life: { lastOutputAt: 60, quietSince: 60 } })
  expect(meta.background?.tasks[0]).not.toHaveProperty('life')
  expect(meta.busyWith).toEqual({ line: 'Building the phone app and 1 more', since: 9, item: 't2', quietSince: 60, lastOutputAt: 60 })
  registry.runLifeOf = null
})

it("the watch joined to the registry reads stored rows: a meta read never loops, and a task's file shows as its life and its log", async () => {
  const id = await live()
  const file = join(root, 't1.output')
  const wired = wireRuns({
    registry,
    row: (sid) => store.getSession(sid),
    pastTask: (sid, taskId) => store.backgroundTaskItem(sid, taskId),
    fileOfCall: () => null,
    fileOfTask: (_s, taskId) => (taskId === 't1' ? file : null),
    serves: () => false
  })
  const items: BackgroundTask[] = [
    { id: 'm1', label: 'Tail the deploy log', kind: 'monitor', startedAt: Date.now() - 2_000 },
    { id: 't1', label: 'Run the suite', kind: 'shell', startedAt: Date.now() - 1_000, command: 'bunx vitest run' }
  ]
  emit(id, { type: 'background-tasks', tasks: items.map((t) => t.label), items })
  emit(id, { type: 'status', status: 'watching' })
  // m1 names no file in the transcript: the watch looks for the CLI's own by the thread's stored row. Reading the
  // decorated meta there would ask the watch again, without end.
  expect(() => registry.get(id)).not.toThrow()
  expect(registry.get(id)?.background?.tasks.map((t) => t.sources)).toEqual([['Output'], ['Output']])
  await writeFile(file, 'test 3 of 9\n')
  await wired.runWatch.tick()
  const t1 = registry.get(id)!.background!.tasks.find((t) => t.id === 't1')!
  expect(t1.life?.lastOutputAt).toBeGreaterThan(0)
  expect(t1.life?.count).toEqual({ done: 3, total: 9 })
  expect(await readTaskLog(wired.taskLogDeps, id, 't1', undefined)).toMatchObject({ source: 'file', data: 'test 3 of 9\n' })
  // A harness that streams and writes no file: the keep is the call's output while it runs, and goes at its result.
  emit(id, { type: 'status', status: 'running' })
  emit(id, { type: 'tool-call', callId: 'c7', name: 'shell', input: { command: 'bun run build' } })
  registry.runOutput?.(id, 'c7', 'bundling\n')
  expect(await readTaskLog(wired.taskLogDeps, id, 'call:c7', undefined)).toMatchObject({ source: 'live', data: 'bundling\n' })
  // Another thread asking by the same call reaches nothing.
  expect(await readTaskLog(wired.taskLogDeps, 'another-thread', 'call:c7', undefined)).toEqual({ source: 'none', data: '', next: 0 })
  emit(id, { type: 'tool-result', callId: 'c7', output: 'bundling\ndone\n', isError: false })
  expect(wired.runOutputs.has(id, 'c7')).toBe(false)
  // A task long ended, opened from its row in the transcript: its command, as the thread's log last said it, names
  // the log its output went to, and the first source asked for is that log.
  const log = join(root, 'package.log')
  await writeFile(log, 'error: ENOSPC\n')
  const old: BackgroundTask = { id: 'old1', label: 'Build the package', kind: 'shell', startedAt: Date.now() - 60_000, command: `bun run package > ${log} 2>&1` }
  emit(id, { type: 'background-tasks', tasks: [old.label], items: [old] })
  emit(id, { type: 'background-tasks', tasks: [], items: [] })
  expect(await readTaskLog(wired.taskLogDeps, id, 'old1', undefined, 0)).toMatchObject({ source: 'file', data: 'error: ENOSPC\n' })
  // However many listings came after it: the lookup is by the task's id.
  for (let i = 0; i < 12; i++) emit(id, { type: 'background-tasks', tasks: [`n${i}`], items: [{ id: `n${i}`, label: `n${i}`, kind: 'shell', startedAt: 1 }] })
  expect(store.backgroundTaskItem(id, 'old1')?.command).toBe(old.command)
  expect(store.backgroundTaskItem(id, 'never')).toBeNull()
  // The first source of an item with no log is its own output.
  expect(await readTaskLog(wired.taskLogDeps, id, 't1', undefined, 0)).toMatchObject({ source: 'file', data: 'test 3 of 9\n' })
  wired.runWatch.dispose()
})

it("a log opens first only once it is there and is this run's: not one still to be written, one a later run wrote again, or one an earlier run left", async () => {
  const id = await live()
  const log = join(root, 'suite.log')
  const own = join(root, 'b1.output')
  const wired = wireRuns({
    registry,
    row: (sid) => store.getSession(sid),
    pastTask: (sid, taskId) => store.backgroundTaskItem(sid, taskId),
    fileOfCall: () => null,
    fileOfTask: (_s, taskId) => (taskId === 'b1' ? own : null),
    serves: () => false
  })
  const item: BackgroundTask = { id: 'b1', label: 'Run the suite', kind: 'shell', startedAt: Date.now() - 60_000, command: `bunx vitest run > ${log} 2>&1; echo EXIT` }
  emit(id, { type: 'background-tasks', tasks: [item.label], items: [item] })
  emit(id, { type: 'status', status: 'watching' })
  // Its command names a log nothing has written yet: the list is the command's, and its own output opens first.
  expect(registry.get(id)?.background?.tasks[0]).toMatchObject({ sources: ['suite.log', 'Output'], opens: 1 })
  await writeFile(log, 'run one: 3 failed\n')
  await writeFile(own, 'EXIT\n')
  await wired.runWatch.tick()
  expect(registry.get(id)?.background?.tasks[0].sources).toEqual(['suite.log', 'Output'])
  expect(registry.get(id)?.background?.tasks[0]).not.toHaveProperty('opens')
  const first = await readTaskLog(wired.taskLogDeps, id, 'b1', undefined, 0)
  expect(first).toMatchObject({ source: 'file', data: 'run one: 3 failed\n' })
  expect(first.file).toMatch(/^\d+:\d+$/)
  // It ends; its log is still its own.
  emit(id, { type: 'background-task', taskId: 'b1', description: item.label, status: 'failed' })
  emit(id, { type: 'background-tasks', tasks: [], items: [] })
  expect(registry.get(id)?.background?.ended?.[0]).toMatchObject({ id: 'b1', sources: ['suite.log', 'Output'] })
  expect(registry.get(id)?.background?.ended?.[0]).not.toHaveProperty('opens')
  // A retry writes the same path a second later (no grace hides it: the log is no longer the file it was when the
  // first run ended): the ended run opens its own output, and a read of the log by its index gets that, marked.
  await writeFile(log, 'run two: all passed\n')
  const next = new Date(Date.now() + 1_000)
  await utimes(log, next, next)
  // At once: an ended run's logs are looked at afresh each time, and checked again on the file as it is opened.
  expect(registry.get(id)?.background?.ended?.[0]).toMatchObject({ sources: ['suite.log', 'Output'], opens: 1 })
  expect(await readTaskLog(wired.taskLogDeps, id, 'b1', undefined, 0)).toMatchObject({ source: 'file', data: 'EXIT\n', own: true })
  // The record in the transcript asks for whatever the host opens first: the same.
  expect(await readTaskLog(wired.taskLogDeps, id, 'b1', undefined, 'first')).toMatchObject({ source: 'file', data: 'EXIT\n' })
  // A log left by an earlier run, which this run's command names and has not written yet, is not its output.
  const stale = join(root, 'old.log')
  await writeFile(stale, 'last week\n')
  const before = new Date(Date.now() - 3_600_000)
  await utimes(stale, before, before)
  const fresh: BackgroundTask = { id: 'b2', label: 'Run it again', kind: 'shell', startedAt: Date.now(), command: `bunx vitest run > ${stale} 2>&1` }
  emit(id, { type: 'background-tasks', tasks: [fresh.label], items: [fresh] })
  expect(registry.get(id)?.background?.tasks.find((t) => t.id === 'b2')).toMatchObject({ sources: ['old.log', 'Output'], opens: 1 })
  // A log written past a run's end is a later run's even when the host's first look at the ended run comes after
  // that write (the stamp of the end would hold the retry's file): the end bounds a stamped log too.
  const late = join(root, 'late.log')
  const third: BackgroundTask = { id: 'b3', label: 'Run the gate', kind: 'shell', startedAt: Date.now() - 60_000, command: `bun run gate > ${late} 2>&1` }
  emit(id, { type: 'background-tasks', tasks: [fresh.label, third.label], items: [fresh, third] })
  await writeFile(late, 'the retry: all passed\n')
  const after = new Date(Date.now() + 1_000)
  await utimes(late, after, after)
  emit(id, { type: 'background-task', taskId: 'b3', description: third.label, status: 'failed' })
  emit(id, { type: 'background-tasks', tasks: [fresh.label], items: [fresh] })
  expect(registry.get(id)?.background?.ended?.find((t) => t.id === 'b3')).toMatchObject({ sources: ['late.log', 'Output'], opens: 1 })
  expect((await readTaskLog(wired.taskLogDeps, id, 'b3', undefined, 0)).data).toBe('')
  expect((await readTaskLog(wired.taskLogDeps, id, 'b3', undefined, 'first')).data).toBe('')
  // A last write in the very millisecond the run ended is the run's: a file's time is finer than the end's.
  const edge = join(root, 'edge.log')
  const fourth: BackgroundTask = { id: 'b4', label: 'Run the build', kind: 'shell', startedAt: Date.now() - 60_000, command: `bun run build > ${edge} 2>&1` }
  emit(id, { type: 'background-tasks', tasks: [fresh.label, fourth.label], items: [fresh, fourth] })
  const end = Date.now()
  await writeFile(edge, 'built\n')
  await utimes(edge, (end + 0.276) / 1000, (end + 0.276) / 1000)
  const clock = vi.spyOn(Date, 'now').mockReturnValue(end)
  emit(id, { type: 'background-task', taskId: 'b4', description: fourth.label, status: 'completed' })
  emit(id, { type: 'background-tasks', tasks: [fresh.label], items: [fresh] })
  const done = registry.get(id)?.background?.ended?.find((t) => t.id === 'b4')
  clock.mockRestore()
  expect(done).toMatchObject({ endedAt: end, sources: ['edge.log', 'Output'] })
  expect(done).not.toHaveProperty('opens')
  expect((await stat(edge)).mtimeMs).toBeGreaterThan(end)
  expect(await readTaskLog(wired.taskLogDeps, id, 'b4', undefined, 0)).toMatchObject({ source: 'file', data: 'built\n' })
  wired.runWatch.dispose()
})
