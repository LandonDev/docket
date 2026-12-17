import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import type { Ran } from '@shared/readiness'
import { HostTools, type HostToolsDeps } from './hostTools'

/** A stand-in program: node running `script`, so a test plays gh or an installer without one on this computer. */
const node = (script: string): ChildProcessWithoutNullStreams => spawn(process.execPath, ['-e', script], { stdio: 'pipe' })

const GH_WAITS = `process.stderr.write('! First copy your one-time code: 4F2A-9C1B\\nOpen this URL to continue in your web browser: https://github.com/login/device\\n'); setTimeout(() => { process.stderr.write('✓ Authentication complete.\\n✓ Logged in as LandonDev\\n'); process.exit(0) }, 300)`

function tools(over: Partial<HostToolsDeps> & { have?: Record<string, Ran> } = {}) {
  const runs: string[] = []
  const calls: { file: string; args: string[]; env: NodeJS.ProcessEnv }[] = []
  const have: Record<string, Ran> = { brew: { ok: true, out: 'Homebrew 4.5.0' }, ...over.have }
  const deps: HostToolsDeps = {
    platform: 'darwin',
    target: () => 'own',
    run: async (file, args) => {
      runs.push([file, ...args].join(' '))
      if (args[1] === 'setup-git') return have.setup ?? { ok: true, out: '' }
      return have[file] ?? { ok: false, out: '', missing: true }
    },
    spawn: (file, args, env) => {
      calls.push({ file, args, env })
      return node(file === 'gh' ? GH_WAITS : `process.stdout.write('installed\\n'); process.exit(0)`)
    },
    env: async () => ({ PATH: '/usr/bin' }),
    ...over
  }
  return { host: new HostTools(deps), calls, runs, have }
}

describe('host.tools.install', () => {
  it('installs a missing tool by its user-level way, stdin closed, never under sudo', async () => {
    let installed = false
    const t = tools({ onInstalled: () => (installed = true) })
    t.host['deps'].run = async (file) => (file === 'gh' && installed ? { ok: true, out: 'gh version 2.80.0' } : (t.have[file] ?? { ok: false, out: '', missing: true }))
    expect(await t.host.install('gh')).toEqual({ tool: 'gh', state: 'installed', line: '2.80.0' })
    expect(t.calls).toHaveLength(1)
    expect(t.calls[0]).toMatchObject({ file: 'brew', args: ['install', 'gh'] })
    expect(t.calls[0]?.env).toMatchObject({ NONINTERACTIVE: '1' })
    expect(JSON.stringify(t.calls)).not.toMatch(/sudo/)
  })

  it('a tool already there is present, and nothing runs', async () => {
    const t = tools({ have: { bun: { ok: true, out: '1.3.2' } } })
    expect(await t.host.install('bun')).toEqual({ tool: 'bun', state: 'present', line: '1.3.2' })
    expect(t.calls).toHaveLength(0)
  })

  it('a way that needs an admin password is listed with its command, never tried', async () => {
    const t = tools({ have: { brew: { ok: false, out: '', missing: true } } })
    expect(await t.host.install('node')).toMatchObject({ tool: 'node', state: 'listed', line: expect.stringMatching(/^Needs Homebrew, which asks for an admin password there/) })
    expect(await t.host.install('git')).toMatchObject({ state: 'listed', line: expect.stringMatching(/xcode-select --install/) })
    expect(t.calls).toHaveLength(0)
  })

  it("an installer's failure says its last words", async () => {
    const t = tools({ spawn: () => node(`process.stderr.write('Error: no bottle for this macOS\\n'); process.exit(1)`) })
    expect(await t.host.install('gh')).toEqual({ tool: 'gh', state: 'failed', line: 'Error: no bottle for this macOS' })
  })

  it('refuses on a given or managed computer and on the box', async () => {
    await expect(tools({ target: () => 'given' }).host.install('gh')).rejects.toThrow(/only on his own computers/)
    await expect(tools({ target: () => 'managed' }).host.install('gh')).rejects.toThrow(/only on his own computers/)
    await expect(tools({ platform: 'box' }).host.install('gh')).rejects.toThrow(/box keeps its own tools/)
  })
})

describe('host.gh.login', () => {
  it('shares one clipboard code with callers during setup and after spawn', async () => {
    let spawned!: () => void
    const ready = new Promise<void>((resolve) => { spawned = resolve })
    let children = 0
    const { host } = tools({
      have: { gh: { ok: false, out: '' } },
      spawn: () => {
        children++
        spawned()
        return node(GH_WAITS.replace('First copy your one-time code: 4F2A-9C1B', 'One-time code (4F2A-9C1B) copied to clipboard'))
      }
    })
    const first = host.start()
    const second = host.start()
    await ready
    const [answer, early, reopened] = await Promise.all([first, second, host.start()])
    host.cancel()
    expect(answer).toMatchObject({ state: 'waiting', code: '4F2A-9C1B' })
    expect(early).toEqual(answer)
    expect(reopened).toEqual(answer)
    expect(children).toBe(1)
  })

  it.each(['! First copy your one-time code: ABCD-1234', '! One-time code (ABCD-1234) copied to clipboard'])('scrubs %s on failure', async (line) => {
    const output = line.replace('ABCD-1234', '\x1b[1mABCD-1234\x1b[0m')
    const { host } = tools({
      have: { gh: { ok: false, out: '' } },
      spawn: () => node('process.stderr.write(' + JSON.stringify(output) + '); process.exitCode = 1')
    })
    await host.start()
    await expect.poll(() => host.read().state).toBe('failed')
    expect(host.read()).toMatchObject({ reason: expect.not.stringContaining('ABCD-1234') })
  })

  it("answers gh's code at once, then signs in when he types it", async () => {
    const t = tools({ have: { gh: { ok: false, out: 'You are not logged into any GitHub hosts.' } } })
    const started = await t.host.start()
    expect(started).toMatchObject({ state: 'waiting', code: '4F2A-9C1B', url: 'https://github.com/login/device' })
    expect(t.calls[0]?.args).toEqual(['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web'])
    // No browser opens on that computer.
    expect(t.calls[0]?.env.GH_BROWSER).toBe('true')
    // A second press while it waits answers the same code.
    expect(await t.host.start()).toEqual(started)
    await new Promise((r) => setTimeout(r, 800))
    expect(t.runs).toEqual(['gh auth status --hostname github.com', 'gh auth setup-git --hostname github.com'])
    expect(t.host.read()).toEqual({ state: 'done', account: 'LandonDev' })
  })

  it('sets up git without a browser when signed in already', async () => {
    const t = tools({ have: { gh: { ok: true, out: 'github.com\n  ✓ Logged in to github.com account LandonDev (keyring)\n' } } })
    expect(await t.host.start()).toEqual({ state: 'done', account: 'LandonDev' })
    expect(t.runs).toEqual(['gh auth status --hostname github.com', 'gh auth setup-git --hostname github.com'])
    expect(t.calls).toHaveLength(0)
  })

  it('keeps the sign-in and discards setup failure output', async () => {
    const t = tools({ have: { gh: { ok: true, out: '' }, setup: { ok: false, out: 'secret' } } })
    expect(await t.host.start()).toEqual({ state: 'done', account: null, gitSetupFailed: true })
    expect(t.calls).toHaveLength(0)
  })

  it('no gh: says to install it first', async () => {
    await expect(tools().host.start()).rejects.toThrow("Install gh on that computer first.")
  })

  it("gh's own refusal when it ends before a code", async () => {
    const t = tools({ have: { gh: { ok: false, out: 'not logged in' } }, spawn: () => node(`process.stderr.write('error connecting to api.github.com\\n'); process.exit(1)`) })
    await expect(t.host.start()).rejects.toThrow('error connecting to api.github.com')
  })

  it('Cancel stops a waiting sign-in, and the code runs out', async () => {
    const t = tools({ have: { gh: { ok: false, out: 'not logged in' } } })
    t.host['deps'].spawn = (file, args, env) => {
      t.calls.push({ file, args, env })
      return node(`process.stderr.write('! First copy your one-time code: ABCD-1234\\n'); setInterval(() => {}, 1000)`)
    }
    expect((await t.host.start()).state).toBe('waiting')
    expect(t.host.cancel()).toEqual({ state: 'failed', reason: 'Stopped.' })
    expect(t.host.read().state).toBe('failed')
    const timed = tools({ have: { gh: { ok: false, out: 'not logged in' } }, loginTimeoutMs: 200, spawn: t.host['deps'].spawn })
    expect((await timed.host.start()).state).toBe('waiting')
    await new Promise((r) => setTimeout(r, 400))
    expect(timed.host.read()).toEqual({ state: 'failed', reason: 'The code was not typed in time.' })
  })

  it('refuses on a given computer', async () => {
    await expect(tools({ target: () => 'given' }).host.start()).rejects.toThrow(/only on his own computers/)
  })
})
