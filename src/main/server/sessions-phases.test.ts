import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { phaseLine, PROVIDER_WAIT_MS, SessionRegistry } from './sessions'
import { FIRST_OUTPUT_GAVE_UP, FIRST_OUTPUT_SILENCE } from './drivers/silence'
import type { DriverCtx } from './drivers/types'
import type { AgentEvent } from '../../shared/events'
import { movedClock } from './testClock'

/**
 * What a turn says while it waits (plan S3): a phase event is the row's
 * activity and never a transcript row; a request out at the provider past
 * the threshold reads so; the first-output watchdog's silence re-queues
 * the message once and fails the turn the second time.
 */
const emits = new Map<string, (e: AgentEvent) => void>()
const sends = new Map<string, string[]>()
const dead = new Set<string>()
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx) => {
        const id = ctx.session.id
        // The first-output timer as the real drivers keep it: armed by the send that opens a turn, with its record.
        let working = false
        let retry: unknown
        emits.set(id, (e: AgentEvent) => {
          if (e.type === 'assistant-text' || e.type === 'tool-call') retry = undefined
          if (e.type === 'status' && e.status !== 'running' && e.status !== 'starting') working = false
          ctx.emit(e)
        })
        dead.delete(id)
        return {
          confirmsSteers: true,
          watched: () => retry,
          send: async (text: string, _attachments?: unknown, opts?: { retry?: unknown }) => {
            if (dead.has(id)) throw new Error('harness gone')
            if (!working) {
              working = true
              retry = opts?.retry
            }
            sends.set(id, [...(sends.get(id) ?? []), text])
            ctx.emit({ type: 'status', status: 'running' })
          },
          interrupt: () => {},
          alive: () => !dead.has(id),
          dispose: async () => {}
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
  root = await mkdtemp(join(tmpdir(), 'tc-phases-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  // His lowest effort would raise these starts and tell each in its first message; this file tests other things.
  registry.setPlaybook(null, { lines: [], floor: 'off' })
  emits.clear()
  sends.clear()
  dead.clear()
})
afterEach(async () => {
  vi.useRealTimers()
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const moveClock = movedClock()
const settle = (ms = 30): Promise<void> => moveClock(ms)
const emit = (id: string, e: AgentEvent): void => emits.get(id)!(e)
const types = (id: string): string[] => registry.eventsAfter(id, 0).map((r) => r.event.type)
async function live(): Promise<string> {
  const s = await registry.create({ cwd: root, provider: 'claude' })
  await registry.send(s.id, 'go')
  await settle()
  return s.id
}

it('a phase event is activity on the meta and never a transcript row; the first content clears it back to Thinking', async () => {
  const id = await live()
  expect(registry.get(id)?.activity).toBe('Thinking')
  const pushed: (string | null | undefined)[] = []
  registry.onMeta((m) => {
    if (m.id === id) pushed.push(m.activity)
  })
  emit(id, { type: 'phase', phase: 'cli-starting' })
  expect(registry.get(id)).toMatchObject({ activity: 'Starting the CLI', statusDetail: 'Starting the CLI', activityKind: 'think' })
  emit(id, { type: 'phase', phase: 'initializing' })
  expect(registry.get(id)?.activity).toBe('Initializing')
  emit(id, { type: 'phase', phase: 'retrying', retry: { attempt: 3, delayMs: 32_000, reason: 'HTTP 429' } })
  expect(registry.get(id)?.activity).toBe('Rate limited, retry 3 in 32s')
  emit(id, { type: 'phase', phase: null })
  expect(registry.get(id)?.activity).toBe('Thinking')
  expect(pushed).toEqual(['Starting the CLI', 'Initializing', 'Rate limited, retry 3 in 32s', 'Thinking'])
  expect(types(id)).not.toContain('phase')
})

it("an eager cold handle's phase is kept until the send, which reads Starting the CLI until init, then Thinking; a repeated running keeps it", async () => {
  const s = await registry.create({ cwd: root, provider: 'claude' })
  await settle()
  // The eager boot spawned cold: its phase lands on an idle row and shows nothing yet.
  emit(s.id, { type: 'phase', phase: 'cli-starting' })
  expect(registry.get(s.id)?.activity ?? null).toBeNull()
  await registry.send(s.id, 'go')
  await settle()
  expect(registry.get(s.id)?.status).toBe('running')
  expect(registry.get(s.id)?.activity).toBe('Starting the CLI')
  emit(s.id, { type: 'status', status: 'running' })
  expect(registry.get(s.id)?.activity).toBe('Starting the CLI')
  emit(s.id, { type: 'phase', phase: null })
  expect(registry.get(s.id)?.activity).toBe('Thinking')
  emit(s.id, { type: 'status', status: 'running' })
  expect(registry.get(s.id)?.activity).toBe('Thinking')
})

it('a live handle reads Initializing after the send, kept through a repeated running and dropped by a settle', async () => {
  const id = await live()
  emit(id, { type: 'phase', phase: 'initializing' })
  expect(registry.get(id)?.activity).toBe('Initializing')
  emit(id, { type: 'status', status: 'running' })
  expect(registry.get(id)?.activity).toBe('Initializing')
  emit(id, { type: 'status', status: 'idle' })
  emit(id, { type: 'status', status: 'running' })
  expect(registry.get(id)?.activity).toBe('Thinking')
})

it("a steer into a running call says the call, then your message, until the model reads it; a running's repeat keeps the call", async () => {
  // The box, 2026-11-06: a steer sent into a 600 s Bash call read "Waiting
  // for the provider" for seven minutes while nothing was out at the
  // provider; the CLI reads a message only at its next request.
  const id = await live()
  emit(id, { type: 'tool-call', callId: 'c1', name: 'mcp__app__batch_gate', input: {} })
  expect(registry.get(id)?.activity).toBe('Running the gate')
  expect(registry.queueAdd(id, 'and screenshots', { steer: true }).kind).toBe('steered')
  await settle()
  // The fake's send repeats `running`: the call's words stay, never Thinking.
  const held = 'Running the gate, then your message'
  expect(registry.get(id)).toMatchObject({ activity: held, statusDetail: held, activityKind: 'edit' })
  emit(id, { type: 'phase', phase: 'waiting-provider' })
  expect(registry.get(id)?.activity).toBe('Waiting for the provider, then your message')
  emit(id, { type: 'phase', phase: null })
  expect(registry.get(id)?.activity).toBe('Thinking, then your message')
  emit(id, { type: 'tool-call', callId: 'c2', name: 'Bash', input: { command: 'cd /x && bun run gate' } })
  expect(registry.get(id)?.activity).toBe('Running bun, then your message')
  const steerId = (registry.eventsAfter(id, 0).findLast((r) => r.event.type === 'user-text')!.event as { steerId?: string }).steerId!
  emit(id, { type: 'tool-result', callId: 'c2', output: 'ok', isError: false })
  emit(id, { type: 'steer', steerId, state: 'received', how: 'in-turn' })
  expect(registry.get(id)?.activity).toBe('Running bun')
})

it('a steer the turn settled on is said for the next turn, not as waiting on it', async () => {
  const id = await live()
  registry.queueAdd(id, 'note this', { steer: true })
  await settle()
  expect(registry.get(id)?.activity).toBe('Thinking, then your message')
  emit(id, { type: 'status', status: 'idle' })
  expect(registry.get(id)?.activity ?? null).toBeNull()
  await registry.send(id, 'next')
  await settle()
  expect(registry.get(id)?.activity).toBe('Thinking')
})

it("a Work thread's boot names no CLI: Starting, where a code thread reads Starting the CLI", () => {
  expect(phaseLine({ type: 'phase', phase: 'cli-starting' })).toBe('Starting the CLI')
  expect(phaseLine({ type: 'phase', phase: 'cli-starting' }, true)).toBe('Starting')
  expect(phaseLine({ type: 'phase', phase: 'initializing' }, true)).toBe('Initializing')
})

it('phaseLine words every phase', () => {
  expect(phaseLine({ type: 'phase', phase: 'waiting-provider' })).toBe('Waiting for the provider')
  expect(phaseLine({ type: 'phase', phase: 'retrying' })).toBe('Retrying')
  expect(phaseLine({ type: 'phase', phase: 'retrying', retry: { attempt: 2, delayMs: 0, reason: 'of 5' } })).toBe('Reconnecting, retry 2 of 5')
  expect(phaseLine({ type: 'phase', phase: 'retrying', retry: { attempt: 1, delayMs: 5_000, reason: 'HTTP 529' } })).toBe('Provider overloaded, retry 1 in 5s')
  // a 503 (the gateway's "no usable sign-in" is one) is no word on the provider's load
  expect(phaseLine({ type: 'phase', phase: 'retrying', retry: { attempt: 2, delayMs: 5_000, reason: 'HTTP 503' } })).toBe('Retrying, retry 2 in 5s')
  expect(phaseLine({ type: 'phase', phase: 'retrying', retry: { attempt: 1, delayMs: 2_000, reason: 'no response' } })).toBe('Retrying, retry 1 in 2s')
  expect(phaseLine({ type: 'phase', phase: null })).toBeNull()
})

it('a request out at the provider past the threshold reads Waiting for the provider with its seconds, and clears when it ends', async () => {
  const id = await live()
  vi.useFakeTimers()
  const t0 = Date.now()
  registry.providerRequest(id, 7, t0)
  expect(registry.get(id)?.activity).toBe('Thinking')
  vi.setSystemTime(t0 + PROVIDER_WAIT_MS + 10_000)
  expect(registry.get(id)?.activity).toBe('Waiting for the provider, 25s')
  expect(registry.get(id)?.statusDetail).toBe('Waiting for the provider, 25s')
  // A finer phase wins over the wait.
  emit(id, { type: 'phase', phase: 'retrying', retry: { attempt: 1, delayMs: 1_000, reason: 'HTTP 429' } })
  expect(registry.get(id)?.activity).toBe('Rate limited, retry 1 in 1s')
  emit(id, { type: 'phase', phase: null })
  expect(registry.get(id)?.activity).toBe('Waiting for the provider, 25s')
  // The ticker re-pushes the row so the seconds move.
  const pushed: (string | null | undefined)[] = []
  registry.onMeta((m) => {
    if (m.id === id) pushed.push(m.activity)
  })
  vi.setSystemTime(t0 + PROVIDER_WAIT_MS + 20_000)
  await vi.advanceTimersByTimeAsync(5_000)
  expect(pushed.at(-1)).toBe('Waiting for the provider, 40s')
  // The driver's own provider phase gives way to the seconds too.
  emit(id, { type: 'phase', phase: 'waiting-provider' })
  expect(registry.get(id)?.activity).toBe('Waiting for the provider, 40s')
  registry.providerRequest(id, 7, null)
  expect(registry.get(id)?.activity).toBe('Waiting for the provider')
  emit(id, { type: 'phase', phase: null })
  expect(registry.get(id)?.activity).toBe('Thinking')
  // A tool call's own activity is never replaced by the wait.
  registry.providerRequest(id, 8, t0)
  emit(id, { type: 'tool-call', callId: 'c1', name: 'Read', input: { file_path: '/a/b.ts' } })
  expect(registry.get(id)?.activity).toBe('Reading b.ts')
  expect(registry.get(id)?.statusDetail).toBe('Reading b.ts')
})

it("a request still open from an earlier turn never counts: the next turn's first push says nothing of it, and a real wait counts from the send", async () => {
  const id = await live()
  vi.useFakeTimers()
  const t0 = Date.now()
  // Turn one's request, abandoned by its CLI (a Stop mid-answer) with no end ever heard.
  registry.providerRequest(id, 4, t0)
  emit(id, { type: 'status', status: 'idle' })
  vi.setSystemTime(t0 + 600_000)
  const pushed: (string | null | undefined)[] = []
  registry.onMeta((m) => {
    if (m.id === id) pushed.push(m.statusDetail)
  })
  emit(id, { type: 'status', status: 'running' })
  expect(pushed[0]).toBe('Thinking')
  expect(registry.get(id)?.statusDetail).toBe('Thinking')
  // The turn's own request, 16 s without an answer: the seconds count from it.
  const sent = Date.now()
  registry.providerRequest(id, 9, sent)
  vi.setSystemTime(sent + PROVIDER_WAIT_MS + 1_000)
  expect(registry.get(id)?.statusDetail).toBe('Waiting for the provider, 16s')
  // The old request's late end changes nothing; the turn's own end clears the line.
  registry.providerRequest(id, 4, null)
  expect(registry.get(id)?.statusDetail).toBe('Waiting for the provider, 16s')
  registry.providerRequest(id, 9, null)
  expect(registry.get(id)?.statusDetail).toBe('Thinking')
})

it('the provider ticker pushes only a working row past the threshold, never an idle one holding a request', async () => {
  const id = await live()
  vi.useFakeTimers()
  const t0 = Date.now()
  registry.providerRequest(id, 5, t0)
  emit(id, { type: 'status', status: 'idle' })
  const pushed: string[] = []
  registry.onMeta((m) => {
    if (m.id === id) pushed.push(m.status)
  })
  vi.setSystemTime(t0 + PROVIDER_WAIT_MS + 30_000)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(pushed).toEqual([])
})

it('providerRequest and its ticker skip redundant meta pushes for short requests and tool-running turns', async () => {
  const id = await live()
  vi.useFakeTimers()
  const t0 = Date.now()
  const pushed: (string | null | undefined)[] = []
  registry.onMeta((m) => {
    if (m.id === id) pushed.push(m.activity)
  })
  // Normal short request (< PROVIDER_WAIT_MS): start and end push nothing extra.
  registry.providerRequest(id, 1, t0)
  vi.setSystemTime(t0 + 2_000)
  registry.providerRequest(id, 1, null)
  expect(pushed).toEqual([])
  // Long request while running a tool: ticker does not push redundant metas.
  registry.providerRequest(id, 2, t0 + 2_000)
  emit(id, { type: 'tool-call', callId: 'c-tool', name: 'Bash', input: { command: 'sleep 20' } })
  pushed.length = 0
  vi.setSystemTime(t0 + 2_000 + PROVIDER_WAIT_MS + 15_000)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(pushed).toEqual([])
})

it('a compaction reads Compacting context from its start to its outcome, through a running status and a long provider request', async () => {
  const id = await live()
  vi.useFakeTimers()
  const t0 = Date.now()
  emit(id, { type: 'compaction', phase: 'start' })
  expect(registry.get(id)?.activity).toBe('Compacting context')
  // A message sent mid-compaction emits running: the compaction holds.
  emit(id, { type: 'status', status: 'running' })
  expect(registry.get(id)?.activity).toBe('Compacting context')
  // The compaction is one long request: never the provider-wait line.
  registry.providerRequest(id, 3, t0)
  vi.setSystemTime(t0 + PROVIDER_WAIT_MS + 70_000)
  expect(registry.get(id)?.activity).toBe('Compacting context')
  // A phase cleared mid-compaction is back to compacting.
  emit(id, { type: 'phase', phase: 'retrying', retry: { attempt: 1, delayMs: 1_000, reason: 'HTTP 529' } })
  emit(id, { type: 'phase', phase: null })
  expect(registry.get(id)?.activity).toBe('Compacting context')
  registry.providerRequest(id, 3, null)
  emit(id, { type: 'compaction', phase: 'done', preTokens: 414_000, postTokens: 3_600, durationMs: 89_000 })
  expect(registry.get(id)?.activity).toBe('Thinking')
  emit(id, { type: 'status', status: 'running' })
  expect(registry.get(id)?.activity).toBe('Thinking')
})

it('a compaction with no outcome is cleared by the turn settling', async () => {
  const id = await live()
  emit(id, { type: 'compaction', phase: 'start' })
  expect(registry.get(id)?.activity).toBe('Compacting context')
  emit(id, { type: 'status', status: 'idle' })
  expect(registry.get(id)?.activity).toBeNull()
  await registry.send(id, 'again')
  await settle()
  expect(registry.get(id)?.activity).toBe('Thinking')
  // A done with none open (after a pause) leaves the activity alone.
  emit(id, { type: 'status', status: 'idle' })
  emit(id, { type: 'compaction', phase: 'done', preTokens: 1, postTokens: 1 })
  expect(registry.get(id)?.activity).toBeNull()
})

it('a first-output silence re-queues the message once into a fresh harness; a second silence on it leaves the row errored', async () => {
  const id = await live()
  expect(sends.get(id)).toEqual(['go'])
  // The watchdog: the error, the idle, and the process put down.
  dead.add(id)
  emit(id, { type: 'error', message: FIRST_OUTPUT_SILENCE })
  emit(id, { type: 'status', status: 'idle' })
  await settle(60)
  // The message went again, into a fresh handle, with no second user row.
  expect(sends.get(id)).toEqual(['go', 'go'])
  expect(types(id).filter((t) => t === 'user-text')).toHaveLength(1)
  expect(registry.get(id)?.status).toBe('running')
  // Silent again on the same message: errored, with the row that says why.
  dead.add(id)
  emit(id, { type: 'error', message: FIRST_OUTPUT_SILENCE })
  emit(id, { type: 'status', status: 'idle' })
  await settle(60)
  expect(sends.get(id)).toEqual(['go', 'go'])
  expect(registry.get(id)?.status).toBe('error')
  expect(registry.get(id)?.failure?.kind).toBe('harness_crashed')
  const errors = registry.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'error' ? [r.event.message] : []))
  expect(errors.at(-1)).toBe(FIRST_OUTPUT_GAVE_UP)
})

it('describeTool words every tool the strip can meet; an unknown name is humanized, never raw', async () => {
  const id = await live()
  const say = (name: string, input: unknown = {}): string | null | undefined => {
    emit(id, { type: 'tool-call', callId: `c-${name}`, name, input })
    return registry.get(id)?.activity
  }
  const table: [string, string][] = [
    ['TaskCreate', 'Creating a task'],
    ['TaskUpdate', 'Updating tasks'],
    ['TaskList', 'Listing tasks'],
    ['TaskGet', 'Reading a task'],
    ['TaskStop', 'Stopping a task'],
    ['mcp__app__update_notes', 'Updating notes'],
    ['mcp__app__plan_complete', 'Completing the plan'],
    ['mcp__app__merge_branch', 'Landing the branch'],
    ['ReportFindings', 'Reporting findings'],
    ['mcp__app__batch_rules', 'Setting batch rules'],
    ['mcp__app__batch_gate', 'Running the gate'],
    ['mcp__app__adopt_thread', 'Adding a thread'],
    ['mcp__app__app_start_thread', 'Starting a thread'],
    ['mcp__app__app_read_thread', 'Reading a thread'],
    ['mcp__app__app_list_threads', 'Listing threads'],
    ['mcp__orchestrator__spawn_agent', 'Spawning an agent'],
    ['mcp__orchestrator__wait_for_agent', 'Waiting on a subagent'],
    ['mcp__orchestrator__check_agent', 'Checking an agent'],
    ['mcp__orchestrator__send_to_agent', 'Messaging an agent'],
    ['mcp__orchestrator__answer_agent', 'Answering an agent'],
    ['mcp__orchestrator__interrupt_agent', 'Interrupting an agent'],
    ['mcp__orchestrator__list_agents', 'Listing agents'],
    ['Monitor', 'Monitoring'],
    ['CronCreate', 'Scheduling a wake-up'],
    ['EnterPlanMode', 'Planning'],
    ['ScheduleWakeup', 'Scheduling a wake-up'],
    ['ExitPlanMode', 'Finishing the plan'],
    ['Workflow', 'Running a workflow'],
    ['ToolSearch', 'Finding tools'],
    ['mcp__cosmic-admin__file_read', 'Using Cosmic Admin'],
    ['mcp__lifeos__list_tasks', 'Using LifeOS'],
    ['ListMcpResourcesTool', 'Using list mcp resources tool'],
    ['some_other_tool', 'Using some other tool']
  ]
  for (const [name, words] of table) expect(say(name), name).toBe(words)
  expect(say('Skill', { skill: 'impeccable' })).toBe('Using skill impeccable')
  expect(say('Skill', {})).toBe('Using a skill')
  expect(say('mcp__app__computer_observe', { app: 'TextEdit' })).toBe('Reading TextEdit')
  expect(say('mcp__app__computer_act', { app: 'TextEdit', action: 'type', text: 'hi' })).toBe('Typing in TextEdit')
  expect(say('computer_batch', { app: 'Mail', actions: [{ action: 'key', text: 'a' }, { action: 'key', text: 'b' }] })).toBe('Working in Mail')
  expect(say('mcp__app__computer_apps')).toBe('Listing apps')
})

it('a Bash call is named by its first command past a cd, an export or a variable', async () => {
  const id = await live()
  const say = (command: string): string | null | undefined => {
    emit(id, { type: 'tool-call', callId: `c-${command}`, name: 'Bash', input: { command } })
    return registry.get(id)?.activity
  }
  expect(say('cd /srv/agents/work/wt/gang-vanilla && MAVEN_OPTS="-X" mvn -q package')).toBe('Running mvn')
  expect(say("cd /x/y && python3 - <<'EOF'\nprint(1)\nEOF")).toBe('Running python3')
  expect(say('export LIBGL_ALWAYS_SOFTWARE=1 JAVA_TOOL_OPTIONS="-Da=b" && exec /srv/x/run.sh')).toBe('Running run.sh')
  expect(say('until grep -q done /tmp/run.log; do sleep 5; done')).toBe('Running until')
  expect(say('cd /x; bun test')).toBe('Running bun')
  expect(say('cd /x')).toBe('Running cd')
  expect(say('   ')).toBe('Running a command')
})

it("a held tool call is the live row's words, before its call and the provider wait, takes an unread steer, and clears", async () => {
  const id = await live()
  emit(id, { type: 'tool-call', callId: 'c1', name: 'mcp__app__computer_act', input: {} })
  registry.setToolHold(id, "Waiting for another thread's turn on the Mac")
  expect(registry.get(id)).toMatchObject({ activity: "Waiting for another thread's turn on the Mac", statusDetail: "Waiting for another thread's turn on the Mac" })
  emit(id, { type: 'phase', phase: 'waiting-provider' })
  expect(registry.get(id)?.statusDetail).toBe("Waiting for another thread's turn on the Mac")
  registry.setToolHold(id, "Waiting for another thread's turn on the Mac, 2nd in line")
  expect(registry.get(id)?.statusDetail).toBe("Waiting for another thread's turn on the Mac, 2nd in line")
  expect(registry.queueAdd(id, 'skip the save', { steer: true }).kind).toBe('steered')
  await settle()
  expect(registry.get(id)?.statusDetail).toBe("Waiting for another thread's turn on the Mac, 2nd in line, then your message")
  registry.setToolHold(id, null)
  expect(registry.get(id)?.statusDetail).toBe('Waiting for the provider, then your message')
})

it("each hold has its own slot: a computer step ending leaves a Work call's wait still live on the row (Sol R2-S6)", async () => {
  const { inToolCall, waitingOn } = await import('./work/waiting')
  const id = await live()
  const row = { hold: (line: string | null) => registry.setToolHold(id, line, 'work') }
  // a computer step waits for the Mac; a Work call of the thread then waits for the VM over it
  registry.setToolHold(id, "Waiting for another thread's turn on the Mac")
  await inToolCall({ key: id, row, long: () => 'long' }, async () => {
    const done = waitingOn('Waking the Windows VM')
    expect(registry.get(id)?.statusDetail).toBe('Waking the Windows VM')
    // the Mac comes free while the VM still wakes: the row keeps the VM's line
    registry.setToolHold(id, null)
    expect(registry.get(id)?.statusDetail).toBe('Waking the Windows VM')
    expect(registry.toolHoldOf(id)).toBe('Waking the Windows VM')
    // and the computer waits again under it, then the Work wait ends: the computer's line is back
    registry.setToolHold(id, "Waiting for another thread's turn on the Mac")
    done()
    expect(registry.get(id)?.statusDetail).toBe("Waiting for another thread's turn on the Mac")
  })
  registry.setToolHold(id, null)
  expect(registry.toolHoldOf(id)).toBeNull()
})

it('a settle clears a tool hold, and a hold on a row at rest says nothing', async () => {
  const id = await live()
  const pushes: (string | null | undefined)[] = []
  registry.onMeta((m) => {
    if (m.id === id) pushes.push(m.statusDetail)
  })
  registry.setToolHold(id, 'Waiting for the clipboard')
  registry.setToolHold(id, 'Waiting for the clipboard')
  expect(pushes).toEqual(['Waiting for the clipboard'])
  emit(id, { type: 'status', status: 'idle' })
  expect(registry.get(id)?.statusDetail ?? null).toBeNull()
  emit(id, { type: 'status', status: 'running' })
  expect(registry.get(id)?.statusDetail).toBe('Thinking')
  registry.setToolHold(id, null)
  registry.setToolHold('nobody', 'Waiting for the clipboard')
  expect(registry.get('nobody')).toBeNull()
})

describe('a send the provider left without an answer', () => {
  const CUT = 300_000
  const SAID = 'No answer in 5 minutes, sending again'
  const lines = (id: string): string[] => registry.eventsAfter(id, 0).flatMap((r) => (r.event.type === 'notice' ? [r.event.message] : []))

  it('is said on the row at once, through the next send, until an answer comes', async () => {
    const id = await live()
    registry.providerRequest(id, 1, Date.now() - CUT)
    registry.noAnswer(id, CUT)
    registry.providerRequest(id, 1, null)
    expect(registry.get(id)).toMatchObject({ activity: SAID, statusDetail: SAID })
    registry.providerRequest(id, 2, Date.now() - 60_000)
    expect(registry.get(id)?.activity).toBe(SAID)
    expect(lines(id)).toEqual([])
    const pushed: (string | null | undefined)[] = []
    registry.onMeta((m) => void (m.id === id && pushed.push(m.activity)))
    registry.providerAnswered(id)
    registry.providerRequest(id, 2, null)
    expect(pushed.at(-1)).toBe('Thinking')
  })

  it('never hides what matters more, and goes with the turn', async () => {
    const id = await live()
    registry.noAnswer(id, CUT)
    emit(id, { type: 'phase', phase: 'retrying', retry: { attempt: 1, delayMs: 1_000, reason: 'HTTP 429' } })
    expect(registry.get(id)?.activity).toBe('Rate limited, retry 1 in 1s')
    emit(id, { type: 'phase', phase: null })
    emit(id, { type: 'tool-call', callId: 'c1', name: 'Read', input: { file_path: '/a/b.ts' } })
    expect(registry.get(id)?.activity).toBe('Reading b.ts')
    emit(id, { type: 'status', status: 'waiting' })
    expect(registry.get(id)?.activity).not.toBe(SAID)
    emit(id, { type: 'status', status: 'idle' })
    // A cut that arrives after the turn is nobody's.
    registry.noAnswer(id, CUT)
    emit(id, { type: 'status', status: 'running' })
    expect(registry.get(id)?.activity).toBe('Thinking')
  })

  it('twice in a row: one line a turn in the thread, and one to its master that starts no turn and goes with the answer', async () => {
    const master = await live()
    emit(master, { type: 'status', status: 'idle' })
    const s = await registry.create({ cwd: root, provider: 'claude', title: 'Pictures', masterId: master })
    await registry.send(s.id, 'go')
    await settle()
    const told = (): boolean => registry.holdsNotice(master, (t) => t.includes(s.id) && t.includes('"Pictures"'))
    const before = sends.get(master)?.length
    registry.noAnswer(s.id, CUT)
    registry.providerAnswered(s.id)
    registry.noAnswer(s.id, CUT)
    expect(lines(s.id)).toEqual([])
    expect(told()).toBe(false)
    registry.noAnswer(s.id, CUT)
    expect(lines(s.id)).toEqual([expect.stringMatching(/^Two sends had no answer in 5 minutes each\. It keeps trying; /)])
    expect(told()).toBe(true)
    expect(registry.get(master)?.status).toBe('idle')
    expect(sends.get(master)?.length).toBe(before)
    registry.providerAnswered(s.id)
    expect(told()).toBe(false)
    for (let i = 0; i < 4; i++) registry.noAnswer(s.id, CUT)
    expect(lines(s.id)).toHaveLength(1)
    emit(s.id, { type: 'status', status: 'idle' })
    emit(s.id, { type: 'status', status: 'running' })
    for (let i = 0; i < 2; i++) registry.noAnswer(s.id, CUT)
    expect(lines(s.id)).toHaveLength(2)
  })
})
