import { describe, expect, it } from 'vitest'
import type { AgentEvent } from '@shared/events'
import { CallsInFlight, movesOnSteer, STEER_MOVE_FLOOR_MS } from './steerMove'

const call = (callId: string, name: string, input: unknown, extra: Partial<Extract<AgentEvent, { type: 'tool-call' }>> = {}): AgentEvent => ({ type: 'tool-call', callId, name, input, ...extra })
const result = (callId: string): AgentEvent => ({ type: 'tool-result', callId, output: '', isError: false })

describe('which calls a steer moves to the background', () => {
  it('a foreground shell command and a subagent, on Claude Code and on Muse', () => {
    expect(movesOnSteer('Bash', { command: 'bun run gate' })).toBe(true)
    expect(movesOnSteer('Agent', { prompt: 'look' })).toBe(true)
    expect(movesOnSteer('Task', { prompt: 'look' })).toBe(true)
    expect(movesOnSteer('Subagent', {})).toBe(true)
  })

  it('never a command the model backgrounded itself, an app tool, an MCP tool or a file tool', () => {
    expect(movesOnSteer('Bash', { command: 'bun run dev', run_in_background: true })).toBe(false)
    expect(movesOnSteer('mcp__app__batch_gate', {})).toBe(false)
    expect(movesOnSteer('mcp__app__merge_branch', {})).toBe(false)
    expect(movesOnSteer('mcp__mac__mac_run', { command: 'xcodebuild' })).toBe(false)
    expect(movesOnSteer('Read', { file_path: '/x' })).toBe(false)
  })
})

describe('the calls in flight', () => {
  it('a call under the floor waits, and is due the moment it gets there', () => {
    const c = new CallsInFlight()
    c.observe('t', call('a', 'Bash', { command: 'sleep 90' }), 1_000)
    expect(c.take('t', 1_000 + STEER_MOVE_FLOOR_MS - 1)).toEqual([])
    expect(c.nextDue('t', 3_000)).toBe(STEER_MOVE_FLOOR_MS - 2_000)
    expect(c.nextDue('t', 1_000 + STEER_MOVE_FLOOR_MS)).toBe(0)
    expect(c.take('t', 1_000 + STEER_MOVE_FLOOR_MS)).toEqual(['a'])
  })

  it('each call is asked once; Stop may ask again, with no floor', () => {
    const c = new CallsInFlight()
    c.observe('t', call('a', 'Bash', { command: 'sleep 90' }), 0)
    expect(c.take('t', 10_000)).toEqual(['a'])
    expect(c.take('t', 20_000)).toEqual([])
    expect(c.nextDue('t', 20_000)).toBeNull()
    c.observe('t', call('b', 'Bash', { command: 'sleep 5' }), 20_000)
    expect(c.take('t', 20_500, 0, true)).toEqual(['a', 'b'])
  })

  it("the clock starts at the whole call: the row sent ahead of its input, a partial and a repeat start none", () => {
    const c = new CallsInFlight()
    c.observe('t', call('a', 'Bash', undefined), 0)
    c.observe('t', call('a', 'Bash', { command: 'sl' }, { partial: true }), 1_000)
    expect(c.nextDue('t', 1_000)).toBeNull()
    c.observe('t', call('a', 'Bash', { command: 'sleep 90' }), 4_000)
    c.observe('t', call('a', 'Bash', { command: 'sleep 90' }), 8_000)
    expect(c.take('t', 4_000 + STEER_MOVE_FLOOR_MS - 1)).toEqual([])
    expect(c.take('t', 4_000 + STEER_MOVE_FLOOR_MS)).toEqual(['a'])
  })

  it('a call that waited on an approval starts its clock when the turn runs again', () => {
    const c = new CallsInFlight()
    c.observe('t', call('a', 'Bash', { command: 'sleep 90' }), 0)
    c.observe('t', { type: 'status', status: 'waiting' }, 100)
    c.observe('t', { type: 'status', status: 'running' }, 60_000)
    expect(c.take('t', 60_000 + STEER_MOVE_FLOOR_MS - 1)).toEqual([])
    expect(c.take('t', 60_000 + STEER_MOVE_FLOOR_MS)).toEqual(['a'])
    // A running repeated with no wait before it moves no clock.
    c.observe('t', call('b', 'Bash', { command: 'sleep 90' }), 70_000)
    c.observe('t', { type: 'status', status: 'running' }, 74_000)
    expect(c.take('t', 70_000 + STEER_MOVE_FLOOR_MS)).toEqual(['b'])
  })

  it("a subagent's own calls, a backgrounded command and an app tool are never in flight", () => {
    const c = new CallsInFlight()
    c.observe('t', call('n', 'Bash', { command: 'bun test' }, { parentCallId: 'agent-1' }), 0)
    c.observe('t', call('bg', 'Bash', { command: 'bun run dev', run_in_background: true }), 0)
    c.observe('t', call('g', 'mcp__app__batch_gate', {}), 0)
    expect(c.take('t', 60_000)).toEqual([])
  })

  it("a call's result closes it, a settle closes every call of the thread, and threads keep apart", () => {
    const c = new CallsInFlight()
    c.observe('t', call('a', 'Bash', { command: 'x' }), 0)
    c.observe('t', call('b', 'Agent', { prompt: 'y' }), 0)
    c.observe('u', call('c', 'Bash', { command: 'z' }), 0)
    c.observe('t', result('a'), 1_000)
    expect(c.take('t', 60_000)).toEqual(['b'])
    // A wait on the person closes nothing.
    c.observe('u', { type: 'status', status: 'waiting' }, 2_000)
    c.observe('u', { type: 'status', status: 'running' }, 3_000)
    expect(c.nextDue('u', 3_000)).toBe(STEER_MOVE_FLOOR_MS)
    c.observe('u', { type: 'status', status: 'idle' }, 4_000)
    expect(c.take('u', 60_000)).toEqual([])
  })
})
