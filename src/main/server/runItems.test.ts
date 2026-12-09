import { describe, expect, it } from 'vitest'
import type { AgentEvent, BackgroundTask } from '@shared/events'
import { DROPPED_KEEP_MS, ENDED_KEEP_MS, EndedRuns, RUN_ROW_FLOOR_MS, RunsInFlight, detached, outcomeOf, shellInput } from './runItems'

const call = (callId: string, input: unknown, over: object = {}): AgentEvent => ({ type: 'tool-call', callId, name: 'Bash', input, ...over }) as AgentEvent
const result = (callId: string): AgentEvent => ({ type: 'tool-result', callId, output: '', isError: false }) as AgentEvent
const status = (s: string): AgentEvent => ({ type: 'status', status: s }) as AgentEvent

describe('RunsInFlight', () => {
  it('lists a command of the open turn once it is past the floor, named by its label', () => {
    const runs = new RunsInFlight()
    expect(runs.observe('t', call('c1', { command: 'bun test', description: 'Run the tests' }), 1_000)).toBe(true)
    expect(runs.items('t', 1_000 + RUN_ROW_FLOOR_MS - 1)).toEqual([])
    expect(runs.items('t', 1_000 + RUN_ROW_FLOOR_MS)).toEqual([
      { id: 'call:c1', label: 'Run the tests', kind: 'shell', startedAt: 1_000, command: 'bun test', callId: 'c1', foreground: true }
    ])
    // The watch looks at its files from its first second.
    expect(runs.items('t', 1_000, 0)).toHaveLength(1)
  })

  it('names a command with no description by its shape', () => {
    const runs = new RunsInFlight()
    runs.observe('t', call('c1', { command: "until grep -q '^exit' /tmp/x/test.log; do sleep 5; done" }), 0)
    expect(runs.items('t', 0, 0)[0].label).toBe('Waiting for test.log')
  })

  it('closes a call at its result and every call at a settle', () => {
    const runs = new RunsInFlight()
    runs.observe('t', call('c1', { command: 'a' }), 0)
    runs.observe('t', call('c2', { command: 'b' }), 0)
    expect(runs.observe('t', result('c1'), 5)).toBe(true)
    expect(runs.items('t', 5, 0).map((i) => i.callId)).toEqual(['c2'])
    expect(runs.observe('t', status('idle'), 6)).toBe(true)
    expect(runs.items('t', 6, 0)).toEqual([])
    expect(runs.threads()).toEqual([])
  })

  it('leaves out a partial call, a subagent\'s call, a background one and a tool that is no shell', () => {
    const runs = new RunsInFlight()
    expect(runs.observe('t', call('c1', { command: 'a' }, { partial: true }), 0)).toBe(false)
    expect(runs.observe('t', call('c2', { command: 'a' }, { parentCallId: 'p' }), 0)).toBe(false)
    expect(runs.observe('t', call('c3', { command: 'a', run_in_background: true }), 0)).toBe(false)
    expect(runs.observe('t', { type: 'tool-call', callId: 'c4', name: 'Read', input: { file_path: '/a' } } as AgentEvent, 0)).toBe(false)
    expect(runs.items('t', 0, 0)).toEqual([])
  })

  it('shows nothing of a call waiting on the person, and starts its clock when its own card is allowed', () => {
    const runs = new RunsInFlight()
    runs.observe('t', call('c1', { command: 'a' }), 0)
    runs.observe('t', { type: 'approval-request', requestId: 'r1', toolName: 'Bash', input: {}, callId: 'c1' } as AgentEvent, 1)
    runs.observe('t', status('waiting'), 1)
    expect(runs.items('t', 60_000, 0)).toEqual([])
    runs.observe('t', { type: 'approval-resolved', requestId: 'r1', allow: true } as AgentEvent, 90_000)
    runs.observe('t', status('running'), 90_000)
    expect(runs.items('t', 90_000, 0)[0].startedAt).toBe(90_000)
  })

  it("keeps a call held while another tool's card is answered and the turn runs on: its own card, or the harness's start, releases it", () => {
    const runs = new RunsInFlight()
    runs.observe('t', call('s1', { command: 'bun test >> out/run.log' }), 0)
    runs.observe('t', { type: 'approval-request', requestId: 'q-s', toolName: 'Bash', input: {}, callId: 's1' } as AgentEvent, 0)
    runs.observe('t', { type: 'approval-request', requestId: 'q-m', toolName: 'mcp__app__merge_branch', input: {}, callId: 'm1' } as AgentEvent, 0)
    runs.observe('t', status('waiting'), 0)
    runs.observe('t', { type: 'approval-resolved', requestId: 'q-m', allow: true } as AgentEvent, 60_000)
    runs.observe('t', status('running'), 60_000)
    expect(runs.items('t', 5 * 60_000, 0)).toEqual([])
    // The harness says it started the call's process: from then it runs.
    expect(runs.started('t', 's1', 6 * 60_000)).toBe(true)
    expect(runs.items('t', 6 * 60_000, 0).map((r) => [r.callId, r.startedAt])).toEqual([['s1', 6 * 60_000]])
  })

  it('keeps a command already running listed, with its own start, while another call waits on an approval', () => {
    const runs = new RunsInFlight()
    runs.observe('t', call('c1', { command: 'bun run gate' }), 0)
    runs.observe('t', call('c2', { command: 'rm -rf dist' }), 5 * 60_000)
    runs.observe('t', { type: 'approval-request', requestId: 'r1', toolName: 'Bash', input: {}, callId: 'c2' } as AgentEvent, 5 * 60_000)
    runs.observe('t', status('waiting'), 5 * 60_000)
    expect(runs.items('t', 6 * 60_000).map((r) => [r.callId, r.startedAt])).toEqual([['c1', 0]])
    // The gate ends while the card waits: it was a row, and says so.
    expect(runs.closed('t', result('c1'), 6 * 60_000).map((c) => c.item.callId)).toEqual(['c1'])
    runs.observe('t', { type: 'approval-resolved', requestId: 'r1', allow: true } as AgentEvent, 7 * 60_000)
    runs.observe('t', status('running'), 7 * 60_000)
    expect(runs.items('t', 7 * 60_000, 0).map((r) => [r.callId, r.startedAt])).toEqual([['c1', 0], ['c2', 7 * 60_000]])
  })

  it('takes an approval that names no call as a shell call\'s only when it asks about a shell tool', () => {
    const runs = new RunsInFlight()
    runs.observe('t', call('c1', { command: 'bun run gate' }), 0)
    expect(runs.observe('t', { type: 'approval-request', requestId: 'r1', toolName: 'mcp__app__merge_branch', input: {} } as AgentEvent, 1)).toBe(false)
    expect(runs.items('t', RUN_ROW_FLOOR_MS).map((r) => r.callId)).toEqual(['c1'])
    expect(runs.observe('t', { type: 'approval-request', requestId: 'r2', toolName: 'Bash', input: {} } as AgentEvent, 1)).toBe(true)
    expect(runs.items('t', RUN_ROW_FLOOR_MS)).toEqual([])
  })

  it('says when an event takes a row away: the result of a command old enough to be one, or a settle', () => {
    const runs = new RunsInFlight()
    runs.observe('t', call('c1', { command: 'a' }), 0)
    expect(runs.closesRow('t', result('c1'), RUN_ROW_FLOOR_MS - 1)).toBe(false)
    expect(runs.closesRow('t', result('c1'), RUN_ROW_FLOOR_MS)).toBe(true)
    expect(runs.closesRow('t', result('other'), RUN_ROW_FLOOR_MS)).toBe(false)
    expect(runs.closesRow('t', status('idle'), RUN_ROW_FLOOR_MS)).toBe(true)
    expect(runs.closesRow('t', status('running'), RUN_ROW_FLOOR_MS)).toBe(false)
    expect(runs.closesRow('nobody', result('c1'), RUN_ROW_FLOOR_MS)).toBe(false)
    // What closes, and how: a result finished or failed, a settle stopped what was still open.
    expect(runs.closed('t', result('c1'), RUN_ROW_FLOOR_MS).map((c) => [c.item.id, c.status])).toEqual([['call:c1', 'completed']])
    expect(runs.closed('t', { ...result('c1'), isError: true } as AgentEvent, RUN_ROW_FLOOR_MS).map((c) => c.status)).toEqual(['failed'])
    expect(runs.closed('t', status('idle'), RUN_ROW_FLOOR_MS).map((c) => c.status)).toEqual(['stopped'])
    expect(detached('Command running in background with ID: bx1. Output is being written to: /tmp/claude-999/x/tasks/bx1.output')).toBe(true)
    // A command's own output that begins with the same words is not the receipt.
    expect(detached('Command running in background, see the log')).toBe(false)
    expect(detached('ok')).toBe(false)
  })

  it('reads a codex command', () => {
    const runs = new RunsInFlight()
    runs.observe('t', { type: 'tool-call', callId: 'i1', name: 'shell', input: { command: "/bin/bash -lc 'bun run build'", cwd: '/x' } } as AgentEvent, 0)
    expect(runs.items('t', 0, 0)[0].label).toBe('Running bun run build')
  })
})

it('shellInput reads a command however the harness calls it', () => {
  expect(shellInput({ command: 'ls' })).toEqual({ command: 'ls' })
  expect(shellInput({ cmd: ['ls', '-la'] })).toEqual({ command: 'ls -la' })
  expect(shellInput({ command: 'ls', description: ' List ' })).toEqual({ command: 'ls', description: 'List' })
  expect(shellInput({ command: '  ' })).toBeNull()
  expect(shellInput(null)).toBeNull()
})

describe('EndedRuns', () => {
  const task = (id: string): BackgroundTask => ({ id, label: `Run ${id}`, kind: 'shell', startedAt: 0, life: { lastOutputAt: 5 } })

  it('keeps how a task ended, newest first, three at most, for ten minutes', () => {
    const ended = new EndedRuns()
    ended.note('t', task('a'), 'completed', 1_000)
    ended.note('t', task('b'), 'failed', 2_000)
    ended.note('t', task('c'), 'stopped', 3_000)
    ended.note('t', task('d'), 'killed', 4_000)
    const list = ended.list('t', 5_000)
    expect(list.map((t) => [t.id, t.outcome])).toEqual([
      ['d', 'stopped'],
      ['c', 'stopped'],
      ['b', 'failed']
    ])
    expect(list[0]).not.toHaveProperty('life')
    expect(ended.expired(2_000 + ENDED_KEEP_MS)).toEqual(['t'])
    expect(ended.list('t', 2_000 + ENDED_KEEP_MS).map((t) => t.id)).toEqual(['d', 'c'])
    expect(ended.list('t', 4_000 + ENDED_KEEP_MS)).toEqual([])
    expect(ended.threads()).toEqual([])
  })

  it('remembers for a minute a task the live list dropped, for the settle that says how it ended', () => {
    const ended = new EndedRuns()
    ended.dropped('t', [task('a'), task('b')], 1_000)
    expect(ended.takeDropped('t', 'a', 2_000)?.id).toBe('a')
    // Taken once.
    expect(ended.takeDropped('t', 'a', 2_000)).toBeNull()
    expect(ended.takeDropped('t', 'b', 1_000 + DROPPED_KEEP_MS)).toBeNull()
    expect(ended.takeDropped('other', 'a', 2_000)).toBeNull()
    // One no settle ever names is forgotten at the watch's tick, and the clock is needed until then.
    ended.dropped('idle', [task('z')], 5_000)
    expect(ended.threads()).toContain('idle')
    ended.expired(5_000 + DROPPED_KEEP_MS)
    expect(ended.threads()).not.toContain('idle')
  })

  it('reads a settle status', () => {
    expect(outcomeOf('completed')).toBe('finished')
    expect(outcomeOf('failed')).toBe('failed')
    expect(outcomeOf('stopped')).toBe('stopped')
  })
})
