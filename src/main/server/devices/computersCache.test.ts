import { describe, expect, it, vi } from 'vitest'
import { ComputersReadCache, withTimeout, withTimeoutStatus } from './computersCache'

describe('ComputersReadCache', () => {
  it('deduplicates concurrent reads and serves cached results within TTL until invalidated', async () => {
    let now = 1_000
    const cache = new ComputersReadCache<number>(5_000, () => now)
    let resolveLoad!: (v: { value: number; cacheable: boolean }) => void
    const load = vi.fn(() => new Promise<{ value: number; cacheable: boolean }>((r) => { resolveLoad = r }))

    const a = cache.get(load)
    const b = cache.get(load)
    expect(load).toHaveBeenCalledTimes(1)
    resolveLoad({ value: 42, cacheable: true })
    expect(await Promise.all([a, b])).toEqual([42, 42])

    now += 2_000
    expect(await cache.get(load)).toBe(42)
    expect(load).toHaveBeenCalledTimes(1)

    cache.invalidate()
    const c = cache.get(load)
    expect(load).toHaveBeenCalledTimes(2)
    resolveLoad({ value: 99, cacheable: true })
    expect(await c).toBe(99)

    now += 6_000
    const d = cache.get(load)
    expect(load).toHaveBeenCalledTimes(3)
    resolveLoad({ value: 100, cacheable: true })
    expect(await d).toBe(100)
  })

  it('never caches degraded/timed-out fallbacks and falls back to the last good value', async () => {
    let now = 1_000
    const cache = new ComputersReadCache<string>(5_000, () => now)
    expect(await cache.get(async () => ({ value: 'good', cacheable: true }))).toBe('good')

    // TTL expires; remote times out -> keeps last good value without caching the degraded read.
    now += 6_000
    expect(await cache.get(async () => ({ value: 'empty', cacheable: false }))).toBe('good')
    // Next immediate call retries the wire because the degraded read was not cached.
    const next = vi.fn(async () => ({ value: 'fresh', cacheable: true }))
    expect(await cache.get(next)).toBe('fresh')
    expect(next).toHaveBeenCalledTimes(1)
  })

  it('does not write lastGood from an in-flight read started before invalidate()', async () => {
    let now = 1_000
    const cache = new ComputersReadCache<string>(5_000, () => now)
    let resolveStale!: (v: { value: string; cacheable: boolean }) => void
    const staleRead = cache.get(() => new Promise((r) => { resolveStale = r }))

    // Invalidation happens while the old read is still in flight.
    cache.invalidate()
    resolveStale({ value: 'stale-offers', cacheable: true })
    expect(await staleRead).toBe('stale-offers')

    // A subsequent degraded read must return its own fallback rather than the pre-invalidation value.
    expect(await cache.get(async () => ({ value: 'fresh-local-fallback', cacheable: false }))).toBe('fresh-local-fallback')
  })

  it('bounds hung remote calls with a timeout fallback and status', async () => {
    const hung = new Promise<string>(() => {})
    expect(await withTimeoutStatus(hung, 'fallback', 30)).toEqual({ value: 'fallback', ok: false })
    expect(await withTimeoutStatus(Promise.reject(new Error('down')), 'fallback', 30)).toEqual({ value: 'fallback', ok: false })
    expect(await withTimeoutStatus(Promise.resolve('ok'), 'fallback', 30)).toEqual({ value: 'ok', ok: true })
    expect(await withTimeout(Promise.resolve('ok'), 'fallback', 30)).toBe('ok')
  })
})
