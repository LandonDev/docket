import { describe, expect, it } from 'vitest'
import { BrowserControlInterrupted, SessionControl } from './control'

describe('who drives a page (T3 Code\'s SessionControl)', () => {
  it('refuses another thread, and every call while he holds the page; Hand back renews the generation', async () => {
    const changes: number[] = []
    const c = new SessionControl('t1', () => changes.push(c.generation))
    expect(await c.agent('t1', async () => 'ok')).toBe('ok')
    await expect(c.agent('t2', async () => 'no')).rejects.toMatchObject({ reason: 'agentMismatch' })
    await c.take('window-1')
    await expect(c.agent('t1', async () => 'no')).rejects.toMatchObject({ reason: 'ownerDrives' })
    await expect(c.take('window-2')).rejects.toBeInstanceOf(BrowserControlInterrupted)
    await c.release('window-1')
    expect(changes).toEqual([1, 2])
    expect(await c.agent('t1', async () => 'again')).toBe('again')
  })

  it('kills an act queued before his Take over, and waits for the one in flight', async () => {
    const c = new SessionControl('t1')
    let release!: () => void
    const first = c.agent('t1', () => new Promise<string>((r) => (release = () => r('first'))))
    const second = c.agent('t1', async () => 'second').catch((e: unknown) => e)
    await new Promise((r) => setTimeout(r, 0))
    const taking = c.take('w')
    release()
    expect(await first).toBe('first')
    expect(await second).toBeInstanceOf(BrowserControlInterrupted)
    await taking
    expect(c.controller).toBe('w')
  })

  it('answers closed once the page is gone', async () => {
    const c = new SessionControl('t1')
    await c.close()
    await expect(c.agent('t1', async () => 1)).rejects.toMatchObject({ reason: 'closed' })
  })

  it('aborts an in-flight agent act signal and bounds waiting when Take over runs', async () => {
    const c = new SessionControl('t1')
    let aborted = false
    let release!: () => void
    const slow = c.agent('t1', (signal) => {
      signal.addEventListener('abort', () => {
        aborted = true
      })
      return new Promise<string>((r) => (release = () => r('done')))
    })
    await new Promise((r) => setTimeout(r, 5))
    const t0 = performance.now()
    await c.take('w1', { drainMs: 40 })
    expect(aborted).toBe(true)
    expect(performance.now() - t0).toBeLessThan(300)
    expect(c.controller).toBe('w1')
    await expect(c.agent('t1', async () => 'nope')).rejects.toMatchObject({ reason: 'ownerDrives' })
    release()
    expect(await slow).toBe('done')
  })
})
