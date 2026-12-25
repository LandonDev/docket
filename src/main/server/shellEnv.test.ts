import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claudeShellEnv, JOB_STARTED, jobStartedHook, writeShellEnv } from './shellEnv'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-shell-env-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe("a Claude thread's shell", () => {
  it('names the file the host wrote at boot, which every shell can run; his own wins', () => {
    writeShellEnv(join(dir, 'data'))
    const file = join(dir, 'data', 'shell-env.sh')
    expect(claudeShellEnv({ PATH: '/usr/bin' }, dir).CLAUDE_ENV_FILE).toBe(file)
    expect(claudeShellEnv({ PATH: '/usr/bin', CLAUDE_ENV_FILE: '/his.sh' }, dir).CLAUDE_ENV_FILE).toBe('/his.sh')
    expect(readFileSync(file, 'utf8')).toContain('setopt nonomatch')
    expect(spawnSync('/bin/sh', ['-c', `. ${file} && echo ok`]).stdout.toString()).toBe('ok\n')
  })

  it("adds bun's folder at the end of the PATH once, and only where it exists", () => {
    const bun = join(dir, 'bun')
    expect(claudeShellEnv({ PATH: '/usr/bin' }, bun).PATH).toBe('/usr/bin')
    mkdirSync(bun)
    const env = claudeShellEnv({ PATH: '/usr/bin' }, bun)
    expect(env.PATH).toBe(`/usr/bin:${bun}`)
    expect(claudeShellEnv(env, bun).PATH).toBe(env.PATH)
  })
})

describe('the line after a background start', () => {
  it('rides the result of a command that went to the background, and no other', async () => {
    expect(await jobStartedHook({ tool_input: { command: 'make', run_in_background: true }, tool_response: { backgroundTaskId: 'b1' } })).toEqual({
      continue: true,
      hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: JOB_STARTED }
    })
    // Refused or failed before it started; a plain call; one the host moved, which has its own words (STEER_MOVED_NOTE).
    for (const input of [{ tool_input: { run_in_background: true }, tool_response: 'refused' }, { tool_input: { command: 'ls' }, tool_response: { stdout: '' } }, { tool_input: { command: 'make' }, tool_response: { backgroundTaskId: 'b2' } }, null])
      expect(await jobStartedHook(input)).toEqual({ continue: true })
  })
})
