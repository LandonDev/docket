import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HookInput, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentEvent, SessionMeta } from '@shared/events'
import type { DriverCtx } from './types'

vi.mock('electron', () => ({ nativeImage: {} }))

const {
  checkForgottenTasks,
  handleMessage,
  keepForeground,
  kindOf,
  liveWork,
  endedWaitResult,
  movedNote,
  newStreamState,
  NOTICE_RESULT_GRACE_MS,
  noteSend,
  permittedWebTools,
  phaseAfterSend,
  releaseMoved,
  stopHookFor,
  taskLabel,
  whisperHookOutput,
  whisperInto
} = await import('./claude')
const { STEER_MOVED_NOTE } = await import('../notesPrompts')

/**
 * Background work over the SDK stream: the task level and edges, the Stop
 * hook's crons, and the wake turn — driven straight through handleMessage
 * with a capturing ctx, no CLI.
 */

let events: AgentEvent[]
let nativeIds: string[]
let ctx: DriverCtx
let state: ReturnType<typeof newStreamState>

beforeEach(() => {
  events = []
  nativeIds = []
  ctx = {
    session: { context1m: false } as SessionMeta,
    emit: (e) => events.push(e),
    setNativeId: (id) => nativeIds.push(id),
    requestApproval: async () => false
  }
  state = newStreamState()
})
afterEach(() => vi.useRealTimers())

const msg = (m: Record<string, unknown>): SDKMessage => m as unknown as SDKMessage
const level = (tasks: { task_id: string; description: string; ambient?: boolean }[]): SDKMessage =>
  msg({ type: 'system', subtype: 'background_tasks_changed', tasks: tasks.map((t) => ({ task_type: 'local_bash', ...t })) })
const notification = (task_id: string, status = 'completed', ambient?: boolean): SDKMessage =>
  msg({ type: 'system', subtype: 'task_notification', task_id, status, summary: 'done', output_file: '/tmp/x', ambient })
const result = (): SDKMessage =>
  msg({ type: 'result', subtype: 'success', total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 } })
const assistant = (content: unknown[] = []): SDKMessage =>
  msg({ type: 'assistant', message: { id: 'm1', model: 'claude', content, usage: {} }, parent_tool_use_id: null })
const stopInput = (
  crons: { schedule: string; recurring: boolean }[],
  tasks?: { id: string; description: string; status?: string }[]
): HookInput =>
  ({
    hook_event_name: 'Stop',
    session_crons: crons.map((c, i) => ({ id: String(i), prompt: 'p', ...c })),
    ...(tasks ? { background_tasks: tasks.map((t) => ({ type: 'shell', status: 'running', ...t })) } : {})
  }) as HookInput
const started = (task_id: string, description: string, is_backgrounded?: boolean): SDKMessage =>
  msg({ type: 'system', subtype: 'task_started', task_id, description, is_backgrounded })

const statuses = (): string[] => events.flatMap((e) => (e.type === 'status' ? [e.status] : []))
const taskLists = (): string[][] => events.flatMap((e) => (e.type === 'background-tasks' ? [e.tasks] : []))
const itemLists = () => events.flatMap((e) => (e.type === 'background-tasks' ? [e.items ?? []] : []))

/** A sent turn: the driver's send() sets working before the stream replies. */
const startTurn = (): void => {
  state.working = true
}
/** A message pushed into the CLI: send() marks it pending until its own result. */
const sendTurn = (): void => {
  startTurn()
  noteSend(state)
}
const turnCompletes = (): number => events.filter((e) => e.type === 'turn-complete').length

it("phaseAfterSend: the boot's word a send says again after its running, until the CLI's init, then the provider's", () => {
  // The process is still to spawn: its hook says the word.
  expect(phaseAfterSend(newStreamState())).toBeNull()
  expect(phaseAfterSend({ initialized: false, phase: 'cli-starting' })).toBe('cli-starting')
  expect(phaseAfterSend({ initialized: false, phase: 'initializing' })).toBe('initializing')
  expect(phaseAfterSend({ initialized: false, phase: 'retrying' })).toBe('initializing')
  expect(phaseAfterSend({ initialized: true, phase: null })).toBe('waiting-provider')
  sendTurn()
  handleMessage(ctx, state, msg({ type: 'system', subtype: 'init', session_id: 'n1' }))
  expect(phaseAfterSend(state)).toBe('waiting-provider')
})

it("a dead task's notice answered ahead of the pending message: the notice turn's result settles nothing, the message's own does", () => {
  sendTurn()
  // The resumed CLI answers the task's notification first: the notice, its turn, its result.
  handleMessage(ctx, state, notification('t1', 'failed'))
  expect(events).toContainEqual(expect.objectContaining({ type: 'background-task', taskId: 't1', description: 'background task', status: 'failed' }))
  handleMessage(ctx, state, assistant([{ type: 'text', text: 'The task died.' }]))
  handleMessage(ctx, state, result())
  expect(statuses()).toEqual([])
  expect(turnCompletes()).toBe(0)
  expect(state.working).toBe(true)
  // Then the message's own turn.
  handleMessage(ctx, state, assistant([{ type: 'text', text: 'On it.' }]))
  handleMessage(ctx, state, result())
  expect(statuses()).toEqual(['idle'])
  expect(turnCompletes()).toBe(1)
  expect(state.working).toBe(false)
  expect(state.pendingSend).toBe(false)
})

it("a swallowed notice result is replayed after the grace when nothing follows it, so a CLI that never wakes cannot hold the row running", () => {
  vi.useFakeTimers()
  sendTurn()
  handleMessage(ctx, state, notification('t1', 'completed'))
  handleMessage(ctx, state, assistant())
  handleMessage(ctx, state, result())
  expect(statuses()).toEqual([])
  vi.advanceTimersByTime(NOTICE_RESULT_GRACE_MS - 1)
  expect(statuses()).toEqual([])
  vi.advanceTimersByTime(1)
  expect(statuses()).toEqual(['idle'])
  expect(turnCompletes()).toBe(1)
  expect(state.working).toBe(false)
})

it("a notification after the send's first content is an ordinary mid-turn one: the result settles as today", () => {
  sendTurn()
  handleMessage(ctx, state, assistant([{ type: 'text', text: 'Working.' }]))
  handleMessage(ctx, state, notification('t1', 'completed'))
  handleMessage(ctx, state, result())
  expect(statuses()).toEqual(['idle'])
  expect(turnCompletes()).toBe(1)
})

it("a notification with no send pending (a wake from a watch) keeps today's wake turn", () => {
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 't1', description: 'poll CI' }]))
  handleMessage(ctx, state, result())
  events.length = 0
  handleMessage(ctx, state, notification('t1', 'completed'))
  handleMessage(ctx, state, assistant())
  handleMessage(ctx, state, result())
  expect(statuses()).toEqual(['running', 'idle'])
  expect(state.noticeTurn).toBe(false)
})

it("the CLI's own retry is a phase on the meta, cleared by the first content, never a row", () => {
  startTurn()
  handleMessage(ctx, state, msg({ type: 'system', subtype: 'api_retry', attempt: 3, max_retries: 10, retry_delay_ms: 32_000, error_status: 429, error: 'rate_limit' }))
  expect(events.at(-1)).toEqual({ type: 'phase', phase: 'retrying', retry: { attempt: 3, delayMs: 32_000, reason: 'HTTP 429' } })
  handleMessage(ctx, state, msg({ type: 'system', subtype: 'api_retry', attempt: 4, max_retries: 10, retry_delay_ms: 64_000, error_status: null, error: 'timeout' }))
  expect(events.at(-1)).toEqual({ type: 'phase', phase: 'retrying', retry: { attempt: 4, delayMs: 64_000, reason: 'no response' } })
  handleMessage(ctx, state, msg({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } } }))
  expect(events.filter((e) => e.type === 'phase').map((e) => (e as { phase: unknown }).phase)).toEqual(['retrying', 'retrying', null])
  // A message pushed and answered: sentAt clears on the first message back.
  state.sentAt = 5
  handleMessage(ctx, state, assistant([]))
  expect(state.sentAt).toBeNull()
})

it('a session cron counts as a task in the forgotten check, with its own clock', () => {
  const sent: string[] = []
  state.sendCheck = (text) => sent.push(text)
  state.watching = true
  // The ids as the Stop hook stores them, clock and list alike.
  state.crons = [{ id: 'cron:0', label: 'every 5 min' }]
  state.since.set('cron:0', Date.now() - 11 * 60_000)
  checkForgottenTasks(ctx, state)
  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain('cron:0 — every 5 min')
  expect(events.at(-1)).toMatchObject({ type: 'status', status: 'running', detail: 'Checking background tasks' })
  // A young cron is never questioned.
  state.watching = true
  state.working = false
  state.crons = [{ id: 'cron:1', label: 'nightly' }]
  state.since.set('cron:1', Date.now())
  sent.length = 0
  checkForgottenTasks(ctx, state)
  expect(sent).toEqual([])
})

it("a cron the Stop hook stored is questioned by the forgotten check once its own clock is old", async () => {
  const sent: string[] = []
  state.sendCheck = (text) => sent.push(text)
  const hook = stopHookFor(ctx, state)
  startTurn()
  await hook(stopInput([{ schedule: '*/5 * * * *', recurring: true }]))
  handleMessage(ctx, state, result())
  expect(state.crons.map((c) => c.id)).toEqual(['cron:0'])
  // Fresh: nothing to ask. Eleven minutes on, the hook's own key is what the check reads.
  state.watching = true
  checkForgottenTasks(ctx, state)
  expect(sent).toEqual([])
  state.since.set('cron:0', Date.now() - 11 * 60_000)
  state.working = false
  state.watching = true
  checkForgottenTasks(ctx, state)
  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain('cron:0')
})

it('a turn that ends with a live task settles to watching, not idle', () => {
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 't1', description: 'upload the build' }]))
  expect(taskLists()).toEqual([['upload the build']])
  expect(statuses()).toEqual([])
  handleMessage(ctx, state, result())
  expect(statuses()).toEqual(['watching'])
  expect(state.working).toBe(false)
  expect(state.watching).toBe(true)
})

it('a /compact run while watching ends back in the same watch, and the task\'s wake still comes after it', () => {
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 't1', description: 'upload the build' }]))
  handleMessage(ctx, state, result())
  expect(statuses()).toEqual(['watching'])
  events.length = 0
  // The host releases the queued /compact into the watch: its own turn compacts and settles.
  sendTurn()
  handleMessage(ctx, state, msg({ type: 'system', subtype: 'status', status: 'compacting' }))
  handleMessage(ctx, state, msg({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 300_000, post_tokens: 9_000 } }))
  handleMessage(ctx, state, result())
  expect(statuses()).toEqual(['watching'])
  expect(state.tasks.has('t1')).toBe(true)
  events.length = 0
  // The command ends: the CLI's wake turn runs and settles idle, as it would have without the compaction.
  handleMessage(ctx, state, level([]))
  handleMessage(ctx, state, notification('t1', 'completed'))
  handleMessage(ctx, state, assistant())
  handleMessage(ctx, state, result())
  expect(statuses()).toEqual(['running', 'idle'])
})

it('ambient tasks are invisible: no task list, and the turn settles idle', () => {
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 'a1', description: 'housekeeping', ambient: true }]))
  handleMessage(ctx, state, notification('a1', 'completed', true))
  handleMessage(ctx, state, result())
  expect(taskLists()).toEqual([])
  expect(events.some((e) => e.type === 'background-task')).toBe(false)
  expect(statuses()).toEqual(['idle'])
})

it('the wake turn: empty level, named notification, running on the first assistant message, idle at its result', () => {
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 't1', description: 'poll CI' }]))
  handleMessage(ctx, state, result())
  events.length = 0
  // The CLI wakes: level without the task, then the edge, then the turn.
  handleMessage(ctx, state, level([]))
  expect(taskLists()).toEqual([[]])
  expect(statuses()).toEqual([])
  handleMessage(ctx, state, notification('t1', 'completed'))
  expect(events).toContainEqual(expect.objectContaining({ type: 'background-task', taskId: 't1', description: 'poll CI', status: 'completed' }))
  handleMessage(ctx, state, assistant())
  expect(statuses()).toEqual(['running'])
  expect(state.working).toBe(true)
  handleMessage(ctx, state, result())
  expect(statuses()).toEqual(['running', 'idle'])
  expect(state.watching).toBe(false)
})

it('a lazy init while idle also opens the wake turn and records the native id', () => {
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 't1', description: 'poll CI' }]))
  handleMessage(ctx, state, result())
  events.length = 0
  handleMessage(ctx, state, msg({ type: 'system', subtype: 'init', session_id: 'n1' }))
  expect(statuses()).toEqual(['running'])
  expect(nativeIds).toEqual(['n1'])
})

it('an empty level with no wake turn settles idle after the grace', () => {
  vi.useFakeTimers()
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 't1', description: 'a monitor' }]))
  handleMessage(ctx, state, result())
  handleMessage(ctx, state, level([]))
  expect(statuses()).toEqual(['watching'])
  vi.advanceTimersByTime(4_999)
  expect(statuses()).toEqual(['watching'])
  vi.advanceTimersByTime(1)
  expect(statuses()).toEqual(['watching', 'idle'])
  expect(state.watching).toBe(false)
})

it('a wake turn inside the grace cancels the settle', () => {
  vi.useFakeTimers()
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 't1', description: 'a monitor' }]))
  handleMessage(ctx, state, result())
  handleMessage(ctx, state, level([]))
  handleMessage(ctx, state, assistant())
  vi.advanceTimersByTime(10_000)
  expect(statuses()).toEqual(['watching', 'running'])
})

it('a task named by task_started is labelled even when the level never listed it', () => {
  startTurn()
  handleMessage(ctx, state, msg({ type: 'system', subtype: 'task_started', task_id: 't9', description: 'gradle build' }))
  handleMessage(ctx, state, notification('t9', 'failed'))
  expect(events).toContainEqual(expect.objectContaining({ type: 'background-task', taskId: 't9', description: 'gradle build', status: 'failed' }))
  handleMessage(ctx, state, notification('zz', 'stopped'))
  expect(events).toContainEqual(expect.objectContaining({ type: 'background-task', taskId: 'zz', description: 'background task', status: 'stopped' }))
})

it('a session cron from the Stop hook keeps the thread watching and names the wake-up', async () => {
  const hook = stopHookFor(ctx, state)
  startTurn()
  await hook(stopInput([{ schedule: '0 9 * * *', recurring: true }]))
  expect(taskLists()).toEqual([['scheduled wake-up (0 9 * * *)']])
  handleMessage(ctx, state, result())
  expect(statuses()).toEqual(['watching'])
  // Its next turn ends with the cron gone: idle.
  handleMessage(ctx, state, assistant())
  await hook(stopInput([]))
  handleMessage(ctx, state, result())
  expect(taskLists()).toEqual([['scheduled wake-up (0 9 * * *)'], []])
  expect(statuses()).toEqual(['watching', 'running', 'idle'])
})

it('a Stop hook that lands after the result applies the transition itself', async () => {
  const hook = stopHookFor(ctx, state)
  startTurn()
  handleMessage(ctx, state, result())
  expect(statuses()).toEqual(['idle'])
  await hook(stopInput([{ schedule: '30 14 3 10 *', recurring: false }]))
  expect(statuses()).toEqual(['idle', 'watching'])
  expect(taskLists()).toEqual([['one-shot wake-up (30 14 3 10 *)']])
})

it('tasks and crons share the header list', async () => {
  const hook = stopHookFor(ctx, state)
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 't1', description: 'upload' }]))
  await hook(stopInput([{ schedule: '*/5 * * * *', recurring: true }]))
  expect(taskLists().at(-1)).toEqual(['upload', 'scheduled wake-up (*/5 * * * *)'])
})

// ── the level is not the only truth ──────────────────────────────────
// Seen live: the CLI stopped sending background_tasks_changed mid-session
// while tasks kept starting and reporting, so two ids from the last level
// held a finished thread in 'watching' for hours.

it('the Stop hook in-flight list replaces a stale level', async () => {
  const hook = stopHookFor(ctx, state)
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 'a', description: 'A' }, { task_id: 'b', description: 'B' }]))
  await hook(stopInput([], []))
  handleMessage(ctx, state, result())
  expect(taskLists()).toEqual([['A', 'B'], []])
  expect(statuses()).toEqual(['idle'])
  // And the other way: the hook names a task the level never listed.
  startTurn()
  await hook(stopInput([], [{ id: 'c', description: 'C' }, { id: 'd', description: 'D', status: 'completed' }]))
  handleMessage(ctx, state, result())
  expect(taskLists().at(-1)).toEqual(['C'])
  expect(statuses()).toEqual(['idle', 'watching'])
})

it('a Stop hook without a task list leaves the level alone', async () => {
  const hook = stopHookFor(ctx, state)
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 'a', description: 'A' }]))
  await hook(stopInput([]))
  handleMessage(ctx, state, result())
  expect(statuses()).toEqual(['watching'])
})

it('a notification or a terminal task_updated retires its task without a new level', () => {
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 'a', description: 'A' }, { task_id: 'b', description: 'B' }]))
  handleMessage(ctx, state, notification('a', 'completed'))
  expect(taskLists().at(-1)).toEqual(['B'])
  handleMessage(ctx, state, msg({ type: 'system', subtype: 'task_updated', task_id: 'b', patch: { status: 'killed' } }))
  expect(taskLists().at(-1)).toEqual([])
  handleMessage(ctx, state, result())
  expect(statuses()).toEqual(['idle'])
})

it('a foreground command moved to the background by its timeout never holds the thread', async () => {
  const hook = stopHookFor(ctx, state)
  startTurn()
  handleMessage(ctx, state, started('t', 'grep the scheduler', false))
  handleMessage(ctx, state, started('m', 'poll CI', true))
  handleMessage(ctx, state, level([{ task_id: 't', description: 'grep the scheduler' }, { task_id: 'm', description: 'poll CI' }]))
  expect(taskLists()).toEqual([['poll CI']])
  await hook(stopInput([], [{ id: 't', description: 'grep the scheduler' }]))
  handleMessage(ctx, state, result())
  expect(taskLists().at(-1)).toEqual([])
  expect(statuses()).toEqual(['idle'])
  // It still gets its transcript row if it ever reports.
  handleMessage(ctx, state, notification('t', 'completed'))
  expect(events).toContainEqual(expect.objectContaining({ type: 'background-task', taskId: 't', description: 'grep the scheduler', status: 'completed' }))
})

// ── a call the host moved to the background for a steer ───────────────

const startedBy = (task_id: string, tool_use_id: string, description: string): SDKMessage =>
  msg({ type: 'system', subtype: 'task_started', task_id, tool_use_id, description, is_backgrounded: false, task_type: 'local_bash' })

it('a foreground command the host moved for a steer holds the thread, with its call id for the guard', () => {
  startTurn()
  handleMessage(ctx, state, startedBy('t', 'call-1', 'wait for the deploy'))
  // handle.backgroundCall: released before the harness is asked, since the level comes before its answer.
  releaseMoved(state, 'call-1')
  handleMessage(ctx, state, level([{ task_id: 't', description: 'wait for the deploy' }]))
  handleMessage(ctx, state, msg({ type: 'system', subtype: 'task_updated', task_id: 't', patch: { is_backgrounded: true } }))
  expect(itemLists().at(-1)).toMatchObject([{ id: 't', label: 'wait for the deploy', kind: 'shell', callId: 'call-1' }])
  handleMessage(ctx, state, result())
  expect(statuses()).toEqual(['watching'])
  // Its end wakes the thread as a run_in_background task's does.
  handleMessage(ctx, state, notification('t', 'completed'))
  expect(events).toContainEqual(expect.objectContaining({ type: 'background-task', taskId: 't', description: 'wait for the deploy', status: 'completed' }))
  expect(taskLists().at(-1)).toEqual([])
})

const toolResult = (tool_use_id: string, content = 'ok'): SDKMessage =>
  msg({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id, content }] }, parent_tool_use_id: null })
const taskRows = () => events.filter((e) => e.type === 'background-task')

it("a command the open turn waits on leaves no task row when it ends: its call's own row is the record", () => {
  startTurn()
  handleMessage(ctx, state, startedBy('t', 'call-1', 'Run the whole suite'))
  handleMessage(ctx, state, notification('t', 'completed'))
  handleMessage(ctx, state, toolResult('call-1'))
  expect(taskRows()).toEqual([])
})

it('the same holds when the CLI says the result first and the task after', () => {
  startTurn()
  handleMessage(ctx, state, startedBy('t', 'call-1', 'Run the whole suite'))
  handleMessage(ctx, state, toolResult('call-1'))
  handleMessage(ctx, state, notification('t', 'completed'))
  expect(taskRows()).toEqual([])
})

it('a call the host tried to move and could not, whose time limit then moved it, still leaves its row', () => {
  vi.useFakeTimers()
  vi.setSystemTime(3_000_000)
  startTurn()
  handleMessage(ctx, state, startedBy('t', 'call-1', 'Run the whole suite'))
  releaseMoved(state, 'call-1')
  expect(keepForeground(state, 'call-1')).toEqual(['t'])
  handleMessage(ctx, state, toolResult('call-1', 'Command running in background with ID: t. Output is being written to: /tmp/claude-999/x/tasks/t.output'))
  vi.setSystemTime(3_000_000 + 120_000)
  handleMessage(ctx, state, notification('t', 'completed'))
  expect(taskRows()).toHaveLength(1)
})

it("a command its time limit moved leaves its row even when it ends within a moment of the receipt", () => {
  startTurn()
  handleMessage(ctx, state, startedBy('t', 'call-1', 'Run the whole suite'))
  handleMessage(ctx, state, toolResult('call-1', 'Command running in background with ID: t. Output is being written to: /tmp/claude-999/x/tasks/t.output'))
  handleMessage(ctx, state, notification('t', 'completed'))
  expect(taskRows()).toHaveLength(1)
})

it('a command that ends while the host asks to move it, and is not moved, leaves no second row', () => {
  startTurn()
  handleMessage(ctx, state, startedBy('t', 'call-1', 'Run the whole suite'))
  releaseMoved(state, 'call-1')
  // It ended under the turn before the harness answered: the call still waits, so this is the call's own end.
  handleMessage(ctx, state, notification('t', 'completed'))
  handleMessage(ctx, state, toolResult('call-1'))
  expect(keepForeground(state, 'call-1')).toEqual([])
  expect(taskRows()).toEqual([])
})

it('a plain result and its settle that both come while a move is asked for, and then refused, leave no second row', () => {
  startTurn()
  handleMessage(ctx, state, startedBy('t', 'call-1', 'Run the whole suite'))
  releaseMoved(state, 'call-1')
  handleMessage(ctx, state, toolResult('call-1'))
  handleMessage(ctx, state, notification('t', 'completed'))
  expect(keepForeground(state, 'call-1')).toEqual([])
  expect(taskRows()).toEqual([])
})

it('a call the harness confirms it moved for the host leaves its row even when its task ends at once', () => {
  startTurn()
  handleMessage(ctx, state, startedBy('t', 'call-1', 'Run the whole suite'))
  releaseMoved(state, 'call-1')
  // The hook on the call's own result says the move happened, before the result reaches the stream.
  expect(movedNote(state, { tool_use_id: 'call-1', tool_name: 'Bash', tool_response: { backgroundedByUser: true } })).toBe(STEER_MOVED_NOTE)
  handleMessage(ctx, state, toolResult('call-1', 'Command was manually backgrounded by user with ID t'))
  handleMessage(ctx, state, notification('t', 'completed'))
  expect(taskRows()).toHaveLength(1)
})

it('a task the CLI says it moved to the background leaves its row even when it ends at once', () => {
  startTurn()
  handleMessage(ctx, state, startedBy('t', 'call-1', 'Run the whole suite'))
  handleMessage(ctx, state, msg({ type: 'system', subtype: 'task_updated', task_id: 't', patch: { is_backgrounded: true } }))
  handleMessage(ctx, state, toolResult('call-1', 'Command running in background with ID: t. Output is being written to: /tmp/claude-999/x/tasks/t.output'))
  handleMessage(ctx, state, notification('t', 'completed'))
  expect(taskRows()).toHaveLength(1)
})

it('a command its timeout moved to the background leaves its row when it ends later, with how long it ran', () => {
  vi.useFakeTimers()
  vi.setSystemTime(1_000_000)
  startTurn()
  handleMessage(ctx, state, startedBy('t', 'call-1', 'Run the whole suite'))
  // The call returns at its limit, the command still running.
  vi.setSystemTime(1_000_000 + 600_000)
  handleMessage(ctx, state, toolResult('call-1', 'Command running in background with ID: t. Output is being written to: /tmp/claude-999/x/tasks/t.output'))
  vi.setSystemTime(1_000_000 + 900_000)
  handleMessage(ctx, state, notification('t', 'completed'))
  expect(taskRows()).toEqual([{ type: 'background-task', taskId: 't', description: 'Run the whole suite', status: 'completed', ranMs: 900_000 }])
})

it('a command the Bash time limit moves is listed from the move, with its start and its call, and wakes the thread at its end', () => {
  vi.useFakeTimers()
  vi.setSystemTime(2_000_000)
  startTurn()
  handleMessage(ctx, state, startedBy('t', 'call-1', 'Run the whole suite'))
  expect(itemLists().at(-1) ?? []).toEqual([])
  // Ten minutes on, the CLI moves it: from here it is a background task, begun when its call did.
  vi.setSystemTime(2_000_000 + 600_000)
  handleMessage(ctx, state, msg({ type: 'system', subtype: 'task_updated', task_id: 't', patch: { is_backgrounded: true } }))
  expect(itemLists().at(-1)).toEqual([{ id: 't', label: 'Run the whole suite', kind: 'shell', startedAt: 2_000_000, callId: 'call-1' }])
  // The receipt, then the turn ends: the thread waits on it.
  handleMessage(ctx, state, toolResult('call-1', 'Command running in background with ID: t. Output is being written to: /tmp/claude-999/x/tasks/t.output'))
  handleMessage(ctx, state, result())
  expect(statuses()).toEqual(['watching'])
  // A level that follows keeps it listed.
  handleMessage(ctx, state, level([{ task_id: 't', description: 'Run the whole suite' }]))
  expect(taskLists().at(-1)).toEqual(['Run the whole suite'])
  // Its end is a row of its own and the list empties.
  vi.setSystemTime(2_000_000 + 1_800_000)
  handleMessage(ctx, state, notification('t', 'completed'))
  expect(taskRows()).toEqual([{ type: 'background-task', taskId: 't', description: 'Run the whole suite', status: 'completed', ranMs: 1_800_000 }])
  expect(taskLists().at(-1)).toEqual([])
})

it("a task the CLI marks ended before it says so keeps its name and its time for its row", () => {
  vi.useFakeTimers()
  vi.setSystemTime(2_000_000)
  startTurn()
  handleMessage(ctx, state, started('b1', 'Print a tick a second', true))
  handleMessage(ctx, state, level([{ task_id: 'b1', description: 'Print a tick a second' }]))
  handleMessage(ctx, state, result())
  vi.setSystemTime(2_000_000 + 50_000)
  handleMessage(ctx, state, msg({ type: 'system', subtype: 'task_updated', task_id: 'b1', patch: { status: 'completed' } }))
  expect(taskLists().at(-1)).toEqual([])
  handleMessage(ctx, state, notification('b1', 'completed'))
  expect(taskRows()).toEqual([{ type: 'background-task', taskId: 'b1', description: 'Print a tick a second', status: 'completed', ranMs: 50_000 }])
})

it('a task that starts after the host asked for its call is never filed as foreground', () => {
  startTurn()
  releaseMoved(state, 'call-1')
  handleMessage(ctx, state, startedBy('t', 'call-1', 'wait for the deploy'))
  handleMessage(ctx, state, level([{ task_id: 't', description: 'wait for the deploy' }]))
  expect(taskLists().at(-1)).toEqual(['wait for the deploy'])
  // The harness then moved nothing: the task that started meanwhile is a foreground one too.
  expect(keepForeground(state, 'call-1')).toEqual(['t'])
  handleMessage(ctx, state, level([{ task_id: 't', description: 'wait for the deploy' }]))
  expect(taskLists().at(-1)).toEqual([])
})

it('a call the harness would not move stays a foreground one', () => {
  startTurn()
  handleMessage(ctx, state, startedBy('t', 'call-1', 'grep the scheduler'))
  releaseMoved(state, 'call-1')
  expect(keepForeground(state, 'call-1')).toEqual(['t'])
  // The tool timeout moves it later: as before, it holds nothing.
  handleMessage(ctx, state, level([{ task_id: 't', description: 'grep the scheduler' }]))
  expect(taskLists()).toEqual([])
  expect(movedNote(state, { tool_use_id: 'call-1', tool_name: 'Bash', tool_response: { backgroundedByUser: true } })).toBeNull()
})

it("the moved call's own result carries the hand-over, once, ahead of the host's other lines", () => {
  startTurn()
  releaseMoved(state, 'call-1')
  whisperInto(state, '<dev-server>y</dev-server>')
  // Another tool's result, and the call ending by itself, say nothing of a move.
  expect(movedNote(state, { tool_use_id: 'call-2', tool_name: 'Bash', tool_response: { backgroundedByUser: true } })).toBeNull()
  expect(movedNote(state, { tool_use_id: 'call-1', tool_name: 'Bash', tool_response: { stdout: 'done', stderr: '' } })).toBeNull()
  const moved = { tool_use_id: 'call-1', tool_name: 'Bash', tool_response: { stdout: '', backgroundTaskId: 't', backgroundedByUser: true } }
  expect(whisperHookOutput(state, moved)).toEqual({
    continue: true,
    hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: `${STEER_MOVED_NOTE}\n\n<dev-server>y</dev-server>` }
  })
  expect(whisperHookOutput(state, moved)).toEqual({ continue: true })
  // A subagent's receipt says it another way; one that finished by itself says nothing of a move.
  releaseMoved(state, 'call-3')
  expect(movedNote(state, { tool_use_id: 'call-3', tool_name: 'Agent', tool_response: { status: 'completed' } })).toBeNull()
  expect(movedNote(state, { tool_use_id: 'call-3', tool_name: 'Agent', tool_response: { status: 'async_launched' } })).toBe(STEER_MOVED_NOTE)
})

it('an ambient task in the Stop hook list is ignored too', async () => {
  const hook = stopHookFor(ctx, state)
  startTurn()
  handleMessage(ctx, state, msg({ type: 'system', subtype: 'task_started', task_id: 'h', description: 'housekeeping', ambient: true }))
  await hook(stopInput([], [{ id: 'h', description: 'housekeeping' }]))
  handleMessage(ctx, state, result())
  expect(taskLists()).toEqual([])
  expect(statuses()).toEqual(['idle'])
  handleMessage(ctx, state, notification('h', 'completed'))
  expect(events.some((e) => e.type === 'background-task')).toBe(false)
})

// ── the forgotten-task check ──────────────────────────────────────────

const MIN = 60_000
let checks: string[]
const armChecks = (): void => {
  checks = []
  state.sendCheck = (t) => checks.push(t)
  vi.useFakeTimers({ now: 1_000_000 })
}
const userTurn = (): void => {
  startTurn()
  handleMessage(ctx, state, assistant())
  handleMessage(ctx, state, result())
}

it('an old task a whole turn never used gets one check; the stopped answer retires it', () => {
  armChecks()
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 'zomb', description: 'Rerun PR 3 and wait' }]))
  handleMessage(ctx, state, result())
  expect(statuses()).toEqual(['watching'])
  expect(checks).toEqual([])
  vi.advanceTimersByTime(11 * MIN)
  userTurn()
  expect(checks).toHaveLength(1)
  expect(checks[0]).toContain('zomb — Rerun PR 3 and wait (started 11 min ago)')
  expect(checks[0]).toContain('TaskStop')
  expect(events.at(-1)).toEqual({ type: 'status', status: 'running', detail: 'Checking background tasks' })
  expect(state.working).toBe(true)
  // The model stops it; the CLI's stopped notification retires the task.
  handleMessage(ctx, state, assistant())
  handleMessage(ctx, state, notification('zomb', 'stopped'))
  expect(events).toContainEqual(expect.objectContaining({ type: 'background-task', taskId: 'zomb', description: 'Rerun PR 3 and wait', status: 'stopped' }))
  handleMessage(ctx, state, result())
  expect(statuses().at(-1)).toBe('idle')
  expect(checks).toHaveLength(1)
})

it('a young task, or one the turn touched, is never questioned', () => {
  armChecks()
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 'ci', description: 'wait for CI' }]))
  handleMessage(ctx, state, result())
  vi.advanceTimersByTime(5 * MIN)
  userTurn()
  expect(checks).toEqual([])
  vi.advanceTimersByTime(10 * MIN)
  startTurn()
  handleMessage(ctx, state, assistant([{ type: 'tool_use', id: 'tu1', name: 'TaskOutput', input: { task_id: 'ci' } }]))
  handleMessage(ctx, state, result())
  expect(checks).toEqual([])
  expect(statuses().at(-1)).toBe('watching')
})

it('a task the model kept is asked about again only after half an hour', () => {
  armChecks()
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 'srv', description: 'dev server' }]))
  handleMessage(ctx, state, result())
  vi.advanceTimersByTime(11 * MIN)
  userTurn()
  expect(checks).toHaveLength(1)
  // The check turn: the model keeps it.
  handleMessage(ctx, state, assistant())
  handleMessage(ctx, state, result())
  expect(statuses().at(-1)).toBe('watching')
  expect(checks).toHaveLength(1)
  vi.advanceTimersByTime(10 * MIN)
  userTurn()
  expect(checks).toHaveLength(1)
  vi.advanceTimersByTime(25 * MIN)
  userTurn()
  expect(checks).toHaveLength(2)
})

it('no check without a sender or while nothing is watched', () => {
  vi.useFakeTimers({ now: 1_000_000 })
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 'a', description: 'A' }]))
  handleMessage(ctx, state, result())
  vi.advanceTimersByTime(11 * MIN)
  userTurn()
  expect(statuses().at(-1)).toBe('watching')
  expect(state.working).toBe(false)
})

it('kindOf maps raw task types and friendly hook types', () => {
  expect(kindOf('local_bash')).toBe('shell')
  expect(kindOf('shell')).toBe('shell')
  expect(kindOf('local_agent')).toBe('agent')
  expect(kindOf('subagent')).toBe('agent')
  expect(kindOf('monitor')).toBe('monitor')
  expect(kindOf('local_workflow')).toBe('workflow')
  expect(kindOf('mcp_task')).toBe('other')
  expect(kindOf(undefined)).toBe('other')
})

it('items carry kind, startedAt and the call id from task_started', () => {
  vi.useFakeTimers()
  vi.setSystemTime(1_000)
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 't1', description: 'upload the build' }]))
  handleMessage(ctx, state, msg({ type: 'system', subtype: 'task_started', task_id: 't1', description: 'upload the build', task_type: 'local_bash', tool_use_id: 'call-7' }))
  expect(itemLists().at(-1)).toEqual([
    { id: 't1', label: 'upload the build', kind: 'shell', startedAt: 1_000, callId: 'call-7' }
  ])
  expect(taskLists().at(-1)).toEqual(['upload the build'])
})

it('the Stop hook adds the command and re-emits on an items-only change; a cron is an item', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(2_000)
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 't1', description: 'serve the app' }]))
  const lists = taskLists().length
  const hook = stopHookFor(ctx, state)
  vi.setSystemTime(3_000)
  await hook(stopInput([{ schedule: '*/5 * * * *', recurring: true }], [{ id: 't1', description: 'serve the app', command: 'bun run dev' } as never]))
  expect(taskLists().length).toBe(lists + 1)
  expect(itemLists().at(-1)).toEqual([
    { id: 't1', label: 'serve the app', kind: 'shell', startedAt: 2_000, command: 'bun run dev' },
    { id: 'cron:0', label: 'scheduled wake-up (*/5 * * * *)', kind: 'cron', startedAt: 3_000 }
  ])
  // The same report again changes nothing, so nothing is emitted.
  vi.setSystemTime(4_000)
  await hook(stopInput([{ schedule: '*/5 * * * *', recurring: true }], [{ id: 't1', description: 'serve the app', command: 'bun run dev' } as never]))
  expect(taskLists().length).toBe(lists + 1)
})

it('web tools run without a prompt under Auto-edits only', () => {
  expect(permittedWebTools('edits')).toEqual(['WebSearch', 'WebFetch'])
  expect(permittedWebTools('safe')).toEqual([])
  expect(permittedWebTools('auto')).toEqual([])
})

it("the Stop hook's command loses the process guard's marks, and a task without a description is labelled by its command", async () => {
  vi.useFakeTimers()
  vi.setSystemTime(2_000)
  startTurn()
  const marked = "export TEMP_CODE_THREAD='s1' TEMP_CODE_CALL='toolu_01'; sleep 600"
  const hook = stopHookFor(ctx, state)
  await hook(
    stopInput([], [
      { id: 't1', description: '', command: marked },
      { id: 't2', description: 'poll the deploy', command: marked },
      { id: 't3', description: 'background task', command: "export TEMP_CODE_THREAD='s1' TEMP_CODE_CALL='c'; while true; do curl -s http://localhost:5173/health && break; sleep 5; done\necho up" }
    ] as never[])
  )
  expect(itemLists().at(-1)).toEqual([
    { id: 't1', label: 'Waiting 10m', kind: 'shell', startedAt: 2_000, command: 'sleep 600' },
    { id: 't2', label: 'poll the deploy', kind: 'shell', startedAt: 2_000, command: 'sleep 600' },
    { id: 't3', label: 'Waiting for localhost:5173', kind: 'shell', startedAt: 2_000, command: 'while true; do curl -s http://localhost:5173/health && break; sleep 5; done\necho up' }
  ])
})

it('taskLabel: the description as written, else a name from the command, else the generic words', () => {
  expect(taskLabel('serve the app', 'bun run dev')).toBe('serve the app')
  expect(taskLabel('  ', 'bun run dev\nsleep 1')).toBe('Running bun run dev')
  expect(taskLabel(undefined, undefined)).toBe('background task')
  expect(taskLabel('background task', undefined)).toBe('background task')
  // The CLI gives a command with no description its own line as the label, the guard's marks in front.
  expect(taskLabel("export TEMP_CODE_THREAD='t' TEMP_CODE_CALL='c'; until grep -q '^exit' /tmp/x/test.log; do sleep 5; done", undefined)).toBe('Waiting for test.log')
})

it('work that starts inside the settle wait keeps the thread watching: the idle the empty list armed never comes', () => {
  vi.useFakeTimers()
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 't1', description: 'suite' }]))
  handleMessage(ctx, state, result())
  handleMessage(ctx, state, level([]))
  vi.advanceTimersByTime(2_000)
  handleMessage(ctx, state, level([{ task_id: 't2', description: 'second suite' }]))
  vi.advanceTimersByTime(60_000)
  expect(statuses()).toEqual(['watching'])
  // The last task ends: idle after the wait, as before.
  handleMessage(ctx, state, level([]))
  vi.advanceTimersByTime(5_000)
  expect(statuses()).toEqual(['watching', 'idle'])
})

it('holds its harness while a task or a cron is listed, and lets go when the CLI reports the task ended or drops the cron', async () => {
  expect(liveWork(state)).toBe(false)
  startTurn()
  handleMessage(ctx, state, level([{ task_id: 't1', description: 'suite' }]))
  expect(liveWork(state)).toBe(true)
  handleMessage(ctx, state, notification('t1'))
  expect(liveWork(state)).toBe(false)
  const hook = stopHookFor(ctx, state)
  const run = (crons: { schedule: string; recurring: boolean }[]) => (hook as (i: HookInput) => Promise<unknown>)(stopInput(crons))
  await run([{ schedule: '* * * * *', recurring: true }])
  expect(liveWork(state)).toBe(true)
  await run([])
  expect(liveWork(state)).toBe(false)
})

it('a wait the host ended: the rest of it is stopped before the model reads on, and its result says what ended', async () => {
  const stopped: string[] = []
  const stop = async (id: string): Promise<void> => void stopped.push(id)
  state.endedWaits.set('call-w', { taskId: 't', result: 'the build finished' })
  // Another call, and a wait that returned by itself after all, are as the CLI gave them.
  expect(await endedWaitResult(state, { tool_use_id: 'call-x', tool_response: { backgroundedByUser: true } }, stop)).toBeNull()
  expect(await endedWaitResult(state, { tool_use_id: 'call-w', tool_response: { stdout: 'awake' } }, stop)).toBeNull()
  expect(stopped).toEqual([])
  const response = { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 't', backgroundOutputPath: '/x', backgroundedByUser: true }
  const ended = await endedWaitResult(state, { tool_use_id: 'call-w', tool_response: response }, stop)
  expect(ended).toEqual({ stdout: 'the build finished', stderr: '', interrupted: false })
  // It goes with the host lines waiting for a result, if any.
  expect(whisperHookOutput(state, {}, ended)).toEqual({ continue: true, hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: ended } })
  expect(stopped).toEqual(['t'])
  expect(state.endedWaits.size).toBe(0)
})

it('the task of a wait the host ends is never listed, holds nothing and leaves no row', () => {
  handleMessage(ctx, state, msg({ type: 'system', subtype: 'task_started', task_id: 'w', tool_use_id: 'call-w', description: 'sleep 240', is_backgrounded: false, task_type: 'local_bash' }))
  // handle.endWait, before the harness is asked.
  state.ambient.add('w')
  handleMessage(ctx, state, level([{ task_id: 'w', description: 'sleep 240' }]))
  handleMessage(ctx, state, msg({ type: 'system', subtype: 'task_updated', task_id: 'w', patch: { is_backgrounded: true } }))
  handleMessage(ctx, state, msg({ type: 'system', subtype: 'task_notification', task_id: 'w', tool_use_id: 'call-w', status: 'stopped', summary: 'x', output_file: '/x' }))
  expect(state.tasks.size).toBe(0)
  expect(state.foreground.size).toBe(0)
  expect(events.filter((e) => e.type === 'background-task' || e.type === 'background-tasks')).toEqual([])
})
