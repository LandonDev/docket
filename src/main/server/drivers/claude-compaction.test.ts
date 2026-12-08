import { beforeEach, expect, it, vi } from 'vitest'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentEvent, SessionMeta } from '@shared/events'
import type { DriverCtx } from './types'

vi.mock('electron', () => ({ nativeImage: {} }))

const { CONTEXT_OVERFLOW_MESSAGE, handleMessage, newStreamState, noteSend, overflowRecovery } = await import('./claude')

/**
 * The compaction lifecycle over the SDK stream: the CLI re-sends status
 * 'compacting' every 30 s while it compacts, and only the first is a start.
 */

let events: AgentEvent[]
let ctx: DriverCtx
let state: ReturnType<typeof newStreamState>

beforeEach(() => {
  events = []
  ctx = {
    session: { context1m: false } as SessionMeta,
    emit: (e) => events.push(e),
    setNativeId: () => {},
    requestApproval: async () => false
  }
  state = newStreamState()
  state.working = true
  noteSend(state)
})

const msg = (m: Record<string, unknown>): SDKMessage => m as unknown as SDKMessage
const compacting = (): SDKMessage => msg({ type: 'system', subtype: 'status', status: 'compacting' })
const failed = (): SDKMessage => msg({ type: 'system', subtype: 'status', status: null, compact_result: 'failed', compact_error: 'too big' })
const boundary = (): SDKMessage =>
  msg({
    type: 'system',
    subtype: 'compact_boundary',
    compact_metadata: { trigger: 'auto', pre_tokens: 414_000, post_tokens: 3_600, duration_ms: 89_000 }
  })
const result = (): SDKMessage =>
  msg({ type: 'result', subtype: 'success', total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 } })

const phases = (): string[] => events.flatMap((e) => (e.type === 'compaction' ? [e.phase] : []))

it('three compacting statuses emit one start', () => {
  for (let i = 0; i < 3; i++) handleMessage(ctx, state, compacting())
  expect(phases()).toEqual(['start'])
})

it('the boundary emits done with the numbers', () => {
  handleMessage(ctx, state, compacting())
  handleMessage(ctx, state, compacting())
  handleMessage(ctx, state, boundary())
  expect(phases()).toEqual(['start', 'done'])
  expect(events.find((e) => e.type === 'compaction' && e.phase === 'done')).toMatchObject({
    trigger: 'auto',
    preTokens: 414_000,
    postTokens: 3_600,
    durationMs: 89_000
  })
})

it('a second compaction after done emits its own start', () => {
  handleMessage(ctx, state, compacting())
  handleMessage(ctx, state, boundary())
  handleMessage(ctx, state, compacting())
  handleMessage(ctx, state, compacting())
  expect(phases()).toEqual(['start', 'done', 'start'])
})

it('a failed result clears, so the next start emits', () => {
  handleMessage(ctx, state, compacting())
  handleMessage(ctx, state, failed())
  handleMessage(ctx, state, compacting())
  expect(phases()).toEqual(['start', 'failed', 'start'])
})

it('the turn ending with no boundary clears, so the next compaction starts fresh', () => {
  handleMessage(ctx, state, compacting())
  handleMessage(ctx, state, result())
  expect(state.compacting).toBe(false)
  state.working = true
  noteSend(state)
  handleMessage(ctx, state, compacting())
  expect(phases()).toEqual(['start', 'start'])
})

// ── the overflow recovery: compact, then the refused turn once more ──────
const tooLong = (): SDKMessage =>
  msg({ type: 'assistant', parent_tool_use_id: null, message: { id: 's1', model: '<synthetic>', content: [{ type: 'text', text: 'Prompt is too long' }], usage: {} } })
/** One message through the driver, then the drain loop's recovery step, as the driver runs them. */
const drain = (m: SDKMessage): ReturnType<typeof overflowRecovery> => {
  handleMessage(ctx, state, m)
  const step = overflowRecovery(state, m)
  if (step && step.kind !== 'fail') state.working = true
  return step
}
const errors = (): string[] => events.flatMap((e) => (e.type === 'error' ? [e.message] : []))

it('a refused turn compacts once it settles, then goes again once, with no error shown', () => {
  state.lastTurn = { text: 'read the whole log' }
  expect(drain(tooLong())).toBeNull()
  expect(drain(result())).toEqual({ kind: 'compact' })
  expect(drain(compacting())).toBeNull()
  expect(drain(boundary())).toBeNull()
  expect(events.find((e) => e.type === 'compaction' && e.phase === 'done')).toMatchObject({ overflow: true })
  expect(drain(result())).toEqual({ kind: 'resend', turn: { text: 'read the whole log' } })
  expect(state.resent).toBe(true)
  expect(errors()).toEqual([])
  // The resent turn finishing ordinarily does nothing more.
  expect(drain(result())).toBeNull()
})

it('a board order that already called a tool and then overflows: compaction lands, and the order is never sent again (R19-S1)', () => {
  state.lastTurn = { text: "Run the batch's Gate step again.", order: true }
  drain(msg({ type: 'assistant', parent_tool_use_id: null, message: { id: 'a1', model: 'claude', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'cat big.log' } }], usage: {} } }))
  drain(tooLong())
  expect(drain(result())).toEqual({ kind: 'compact' })
  drain(compacting())
  drain(boundary())
  // The compaction made room; the turn it cut is surfaced, never sent again.
  expect(drain(result())).toEqual({ kind: 'interrupted' })
  expect(state.resent).toBe(false)
  expect(drain(result())).toBeNull()
})

it('a resend the API refuses again fails the turn as an overflow, and nothing compacts by itself', () => {
  state.lastTurn = { text: 'x' }
  drain(tooLong())
  drain(result())
  drain(boundary())
  drain(result())
  expect(drain(tooLong())).toBeNull()
  expect(errors()).toEqual([CONTEXT_OVERFLOW_MESSAGE])
  expect(drain(result())).toBeNull()
})

it('a recovery compaction that never lands fails the turn instead of resending', () => {
  state.lastTurn = { text: 'x' }
  drain(tooLong())
  expect(drain(result())).toEqual({ kind: 'compact' })
  drain(compacting())
  drain(failed())
  expect(drain(result())).toEqual({ kind: 'fail' })
  expect(phases()).toEqual(['start', 'failed'])
})

it("an ordinary compaction is not the host's recovery: no overflow mark, no resend", () => {
  state.lastTurn = { text: 'x' }
  drain(compacting())
  drain(boundary())
  expect(events.find((e) => e.type === 'compaction' && e.phase === 'done')).not.toHaveProperty('overflow')
  expect(drain(result())).toBeNull()
})
