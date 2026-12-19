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
})
