import { expect, it } from 'vitest'
import { claudeTaskDirs, keepPath, keptCall } from './runFiles'

it("builds the folder Claude's CLI keeps a session's task files in", () => {
  const dirs = claudeTaskDirs('/srv/agents/work/temp-code/.claude/worktrees/x', '6a9062b0-7df5', 999)
  expect(dirs).toContain('/tmp/claude-999/-srv-agents-work-temp-code--claude-worktrees-x/6a9062b0-7df5/tasks')
  expect(claudeTaskDirs('/srv/x', null, 999)).toEqual([])
  expect(claudeTaskDirs('/srv/x', 's', null)).toEqual([])
})

it('tells a kept call from a file', () => {
  expect(keptCall(keepPath('call_1'))).toBe('call_1')
  expect(keptCall('/tmp/a.log')).toBeNull()
})
