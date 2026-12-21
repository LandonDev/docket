import { describe, expect, it, vi } from 'vitest'
import { ComputersReadCache, withTimeout } from './computersCache'

describe('ComputersReadCache', () => {
  it('deduplicates concurrent reads and serves cached results within TTL until invalidated', async () => {
    let now = 1_000
    const cache = new ComputersReadCache<number>(5_000, () => now)
    let resolveLoad!: (v: number) => void
    const load = vi.fn(() => new Promise<number>((r) => { resolveLoad = r }))

    const a = cache.get(load)
    const b = cache.get(load)
    expect(load).toHaveBeenCalledTimes(1)
    resolveLoad(42)
    expect(await Promise.all([a, b])).toEqual([42, 42])

    now += 2_000
    expect(await cache.get(load)).toBe(42)
    expect(load).toHaveBeenCalledTimes(1)

    cache.invalidate()
    const c = cache.get(load)
    expect(load).toHaveBeenCalledTimes(2)
    resolveLoad(99)
    expect(await c).toBe(99)

    now += 6_000
    const d = cache.get(load)
    expect(load).toHaveBeenCalledTimes(3)
    resolveLoad(100)
    expect(await d).toBe(100)
  })

  it('bounds hung remote calls with a timeout fallback', async () => {
    const hung = new Promise<string>(() => {})
    const result = await withTimeout(hung, 'fallback', 30)
    expect(result).toBe('fallback')
    expect(await withTimeout(Promise.reject(new Error('down')), 'fallback', 30)).toBe('fallback')
    expect(await withTimeout(Promise.resolve('ok'), 'fallback', 30)).toBe('ok')
  })
})
