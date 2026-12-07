import { expect, it } from 'vitest'
import { claudeTaskDirs, claudeTaskFile, keepPath, keptCall } from './runFiles'

it("builds the folder Claude's CLI keeps a session's task files in", () => {
  const dirs = claudeTaskDirs('/srv/agents/work/temp-code/.claude/worktrees/x', '6a9062b0-7df5', 999)
  expect(dirs).toContain('/tmp/claude-999/-srv-agents-work-temp-code--claude-worktrees-x/6a9062b0-7df5/tasks')
  expect(claudeTaskDirs('/srv/x', null, 999)).toEqual([])
  expect(claudeTaskDirs('/srv/x', 's', null)).toEqual([])
})

it("finds a task's file by its id, and refuses an id that is a path", () => {
  const meta = { cwd: '/srv/x', nativeId: 's' }
  const on = '/tmp/claude-' + process.getuid?.() + '/-srv-x/s/tasks/bwt1.output'
  const exists = (p: string): boolean => p === on
  if (process.getuid) expect(claudeTaskFile(meta, 'bwt1', exists)).toBe(on)
  expect(claudeTaskFile(meta, 'gone', exists)).toBeNull()
  expect(claudeTaskFile(meta, '../../../../etc/passwd', () => true)).toBeNull()
  expect(claudeTaskFile(meta, 'cron:3', () => true)).toBeNull()
  expect(claudeTaskFile(null, 'bwt1', () => true)).toBeNull()
  expect(claudeTaskFile({ cwd: '/srv/x', nativeId: null }, 'bwt1', () => true)).toBeNull()
})

it('tells a kept call from a file', () => {
  expect(keptCall(keepPath('s1', 'call_1'))).toEqual({ sessionId: 's1', callId: 'call_1' })
  expect(keptCall('/tmp/a.log')).toBeNull()
})
