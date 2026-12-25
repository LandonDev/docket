import { beforeEach, expect, it, vi } from 'vitest'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentEvent, SessionMeta } from '@shared/events'
import type { DriverCtx } from './types'

vi.mock('electron', () => ({ nativeImage: {} }))

/** The face the next look at a call gives it; the real one when null. */
let face: { app: string } | null = null
vi.mock('./display', async (real) => {
  const display = await real<typeof import('./display')>()
  return { ...display, toolDisplay: (name: string, input: unknown) => face ?? display.toolDisplay(name, input) }
})

const { handleMessage, newStreamState } = await import('./claude')

/**
 * A finished tool call comes twice over the SDK stream: in the whole assistant
 * message, and at its block's stop. The CLI sends the message first, and then
 * the stop sends nothing. The other order holds too: an equal copy is not sent
 * on; one that differs in any field is, and the last row counts.
 */

let events: AgentEvent[]
let ctx: DriverCtx
let state: ReturnType<typeof newStreamState>

beforeEach(() => {
  face = null
  events = []
  ctx = {
    session: { context1m: false } as SessionMeta,
    emit: (e) => events.push(e),
    setNativeId: () => {},
    requestApproval: async () => false
  }
  state = newStreamState()
})

const feed = (m: Record<string, unknown>): void => handleMessage(ctx, state, m as unknown as SDKMessage)
const stream = (event: Record<string, unknown>): void => feed({ type: 'stream_event', event, parent_tool_use_id: null })
/** One call's block over the stream, up to its stop: its start, its input in one piece. */
const opened = (id: string, name: string, json: string, index = 0): void => {
  stream({ type: 'content_block_start', index, content_block: { type: 'tool_use', id, name } })
  stream({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: json } })
}
const stop = (index = 0): void => stream({ type: 'content_block_stop', index })
const streamed = (id: string, name: string, json: string, index = 0): void => {
  opened(id, name, json, index)
  stop(index)
}
const whole = (calls: { id: string; name: string; input: unknown }[], parent: string | null = null): void =>
  feed({
    type: 'assistant',
    message: { id: 'm1', model: 'claude', content: calls.map((c) => ({ type: 'tool_use', ...c })), usage: {} },
    parent_tool_use_id: parent
  })
const result = (): void => feed({ type: 'result', subtype: 'success', total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 } })
/** The stored rows that carry a call's whole input: no start, no live preview. */
const finished = () => events.flatMap((e) => (e.type === 'tool-call' && !e.partial && e.input !== undefined ? [{ id: e.callId, input: e.input }] : []))

it.each([
  ['the same input', { command: 'ls' }],
  ['an input the CLI changed', { command: 'cd /repo && ls' }]
])("a whole message before the block's stop, with %s, is the call's one full row", (_, before) => {
  opened('t1', 'Bash', JSON.stringify(before))
  whole([{ id: 't1', name: 'Bash', input: { command: 'ls' } }])
  stop()
  expect(finished()).toEqual([{ id: 't1', input: { command: 'ls' } }])
  expect([state.toolInput.size, state.sentCalls.size]).toEqual([0, 0])
})

it("a whole message closes its own call's block and no other", () => {
  opened('t1', 'Bash', '{"command":"ls"}', 0)
  opened('t2', 'Bash', '{"command":"pwd"}', 1)
  whole([{ id: 't1', name: 'Bash', input: { command: 'ls' } }])
  stop(0)
  stop(1)
  expect(finished()).toEqual([{ id: 't1', input: { command: 'ls' } }, { id: 't2', input: { command: 'pwd' } }])
})

it('a call whose whole message says the same input is one full row', () => {
  const input = { command: 'ls', description: 'List' }
  streamed('t1', 'Bash', JSON.stringify(input))
  whole([{ id: 't1', name: 'Bash', input }])
  expect(finished()).toEqual([{ id: 't1', input }])
  expect(state.sentCalls.size).toBe(0)
})

it.each([
  ['Bash', { command: 'ls' }, { command: 'cd /repo && ls' }],
  ['Edit', { file_path: '/a', old_string: 'a', new_string: 'b', replace_all: false }, { file_path: '/a', old_string: 'a', new_string: 'b' }]
])('a %s whose input the CLI changed is sent again, and the last row is the changed one', (name, before, after) => {
  streamed('t1', name, JSON.stringify(before))
  whole([{ id: 't1', name, input: after }])
  expect(finished()).toEqual([{ id: 't1', input: before }, { id: 't1', input: after }])
  expect(state.sentCalls.size).toBe(0)
})

it('a copy with the same input under another parent is sent', () => {
  const input = { command: 'ls' }
  streamed('t1', 'Bash', JSON.stringify(input))
  whole([{ id: 't1', name: 'Bash', input }], 'parent')
  expect(finished()).toHaveLength(2)
  expect(events.at(-1)).toMatchObject({ callId: 't1', input, parentCallId: 'parent' })
})

it('a copy with the same input and another display or name is sent', () => {
  const input = { command: 'ls' }
  streamed('t1', 'Bash', JSON.stringify(input))
  face = { app: 'github' }
  whole([{ id: 't1', name: 'Bash', input }])
  expect(finished()).toHaveLength(2)
  expect(events.at(-1)).toMatchObject({ callId: 't1', input, display: { app: 'github' } })
  streamed('t2', 'Bash', JSON.stringify(input))
  whole([{ id: 't2', name: 'Shell', input }])
  expect(events.at(-1)).toMatchObject({ callId: 't2', name: 'Shell', input })
})

it('a streamed input that does not parse is delivered by the whole message', () => {
  streamed('t1', 'Bash', '{"command": "l')
  expect(finished()).toEqual([])
  whole([{ id: 't1', name: 'Bash', input: { command: 'ls' } }])
  expect(finished()).toEqual([{ id: 't1', input: { command: 'ls' } }])
})

it("a call with no stream events is one row, a subagent's too", () => {
  whole([{ id: 't1', name: 'Bash', input: { command: 'ls' } }])
  whole([{ id: 't2', name: 'Read', input: { file_path: '/a' } }], 't1')
  expect(finished()).toEqual([{ id: 't1', input: { command: 'ls' } }, { id: 't2', input: { file_path: '/a' } }])
  expect(events.at(-1)).toMatchObject({ type: 'tool-call', callId: 't2', parentCallId: 't1' })
})

it('two calls in one message are told apart: the equal one is dropped, the changed one sent', () => {
  streamed('t1', 'Bash', '{"command":"ls"}', 0)
  streamed('t2', 'Bash', '{"command":"pwd"}', 1)
  whole([
    { id: 't1', name: 'Bash', input: { command: 'ls' } },
    { id: 't2', name: 'Bash', input: { command: 'cd /repo && pwd' } }
  ])
  expect(finished()).toEqual([
    { id: 't1', input: { command: 'ls' } },
    { id: 't2', input: { command: 'pwd' } },
    { id: 't2', input: { command: 'cd /repo && pwd' } }
  ])
})

it('a turn cut before the whole message keeps the first row, and its result forgets the call', () => {
  streamed('t1', 'Bash', '{"command":"ls"}')
  expect(state.sentCalls.size).toBe(1)
  result()
  expect(finished()).toEqual([{ id: 't1', input: { command: 'ls' } }])
  expect(state.sentCalls.size).toBe(0)
})

it('a dropped copy that names a live task still marks it as used', () => {
  feed({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'build' }] })
  streamed('t1', 'TaskOutput', '{"task_id":"b1"}')
  expect(state.touched.has('b1')).toBe(false)
  whole([{ id: 't1', name: 'TaskOutput', input: { task_id: 'b1' } }])
  expect(finished()).toHaveLength(1)
  expect(state.touched.has('b1')).toBe(true)
})
