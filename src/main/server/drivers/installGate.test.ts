import { afterEach, describe, expect, it, vi } from 'vitest'
import { INSTALL_LIMIT_MS, installingNow, launchGate, whileInstalling } from './installGate'

const quiet = { log: () => {} }

function installer(): { run: () => Promise<string>; finish: (v?: string) => void; fail: (e: Error) => void } {
  let finish!: (v?: string) => void
  let fail!: (e: Error) => void
  const p = new Promise<string>((resolve, reject) => {
    finish = (v = 'done') => resolve(v)
    fail = reject
  })
  return { run: () => p, finish, fail }
}

const settled = async (p: Promise<unknown>): Promise<boolean> => {
  let done = false
  void p.then(() => (done = true))
  await vi.advanceTimersByTimeAsync(0)
  return done
}

afterEach(() => {
  vi.useRealTimers()
})

describe('the launch gate', () => {
  it('lets a launch through at once when no installer runs', async () => {
    vi.useFakeTimers()
    expect(installingNow('codex')).toBeNull()
    expect(await settled(launchGate('codex', quiet))).toBe(true)
  })

  it('holds a launch of the app while its installer runs, and lets it go when the installer ends', async () => {
    vi.useFakeTimers()
    const codex = installer()
    const update = whileInstalling('codex', codex.run)
    expect(installingNow('codex')).toBe('codex')
    const launch = launchGate('codex', quiet)
    expect(await settled(launch)).toBe(false)
    codex.finish()
    await update
    expect(await settled(launch)).toBe(true)
    expect(installingNow('codex')).toBeNull()
  })

  it('opens when the installer fails too', async () => {
    vi.useFakeTimers()
    const muse = installer()
    const update = whileInstalling('muse', muse.run).catch(() => 'failed')
    const launch = launchGate('muse', quiet)
    muse.fail(new Error('network'))
    expect(await update).toBe('failed')
    expect(await settled(launch)).toBe(true)
    expect(installingNow('muse')).toBeNull()
  })

  it("never holds another app's launches", async () => {
    vi.useFakeTimers()
    const claude = installer()
    const update = whileInstalling('claude', claude.run)
    expect(await settled(launchGate('codex', quiet))).toBe(true)
    expect(await settled(launchGate('grok', quiet))).toBe(true)
    claude.finish()
    await update
  })

  it('stops waiting at the limit, so a hung installer cannot hold every launch', async () => {
    vi.useFakeTimers()
    const agy = installer()
    const update = whileInstalling('antigravity', agy.run)
    const launch = launchGate('antigravity', quiet)
    await vi.advanceTimersByTimeAsync(INSTALL_LIMIT_MS - 1)
    expect(await settled(launch)).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await settled(launch)).toBe(true)
    // A launch after the limit does not wait at all.
    expect(await settled(launchGate('antigravity', quiet))).toBe(true)
    agy.finish()
    await update
  })

  it('a second press while one runs joins it rather than starting another installer', async () => {
    vi.useFakeTimers()
    const cursor = installer()
    const second = vi.fn(() => Promise.resolve('second'))
    const a = whileInstalling('cursor', cursor.run)
    const b = whileInstalling('cursor', second)
    cursor.finish('first')
    expect(await a).toBe('first')
    expect(await b).toBe('first')
    expect(second).not.toHaveBeenCalled()
  })
})
