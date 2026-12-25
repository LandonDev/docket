import { execFileSync } from 'node:child_process'
import { readdirSync, rmSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => vi.unstubAllEnvs())

it('moves the run to an empty home that can still commit, and drops the run’s keys', async () => {
  // Stubbed first, so unstubAllEnvs puts the worker's own values back.
  for (const key of ['HOME', 'USERPROFILE', 'TEMP_CODE_HUB_TOKEN']) vi.stubEnv(key, 'the-run')
  const own = { ...process.env }
  const { scratchHome } = await import('./scratchHome')
  try {
    expect(process.env.HOME).toBe(scratchHome)
    expect(process.env.USERPROFILE).toBe(scratchHome)
    expect(process.env.TEMP_CODE_HUB_TOKEN).toBeUndefined()
    expect(readdirSync(scratchHome)).toEqual(['.gitconfig'])
    // useConfigOnly: git may not make an identity up, as it does on a Mac.
    const ident = execFileSync('git', ['-c', 'user.useConfigOnly=true', 'var', 'GIT_AUTHOR_IDENT'], { cwd: scratchHome, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: scratchHome } })
    expect(ident).toMatch(/^Proof <proof@example\.com>/)
  } finally {
    rmSync(scratchHome, { recursive: true, force: true })
    for (const [k, v] of Object.entries(own)) process.env[k] = v
  }
})
