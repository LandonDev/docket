import { describe, expect, it, vi } from 'vitest'

let installed: string | null = null
vi.mock('./binaries', () => ({ resolveBinary: async () => installed, harnessEnv: async () => ({}) }))
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  execFile: (_file: string, _args: string[], _opts: unknown, cb: (err: Error | null, out: { stdout: string; stderr: string }) => void) => cb(null, { stdout: 'codex-cli 0.178.0\n', stderr: '' })
}))

const { forgetCodexVersion, installedCodexVersion, noticeCodexFound, parseCodexVersion } = await import('./codexVersion')

describe('parseCodexVersion', () => {
  it('reads the dotted version out of the CLI banner', () => {
    expect(parseCodexVersion('codex-cli 0.162.1\n')).toBe('0.162.1')
    expect(parseCodexVersion('codex-cli 0.158.0-alpha.2.1')).toBe('0.158.0-alpha.2.1')
    expect(parseCodexVersion('garbage')).toBeNull()
  })
})

describe('codex installed after boot', () => {
  it("a Doctor read that finds it forgets the boot's empty read, so the next read names the version", async () => {
    forgetCodexVersion()
    installed = null
    expect(await installedCodexVersion()).toBeNull()
    // Nothing is found yet: the empty read stands.
    expect(noticeCodexFound(false)).toBe(false)
    installed = '/home/him/.local/bin/codex'
    expect(await installedCodexVersion()).toBeNull()
    expect(noticeCodexFound(true)).toBe(true)
    expect(await installedCodexVersion()).toBe('0.178.0')
    // A read that found it is not thrown away again.
    expect(noticeCodexFound(true)).toBe(false)
  })
})
