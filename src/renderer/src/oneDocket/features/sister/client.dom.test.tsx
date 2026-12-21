// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import type { SisterExchange, SisterPush, SisterView } from '@shared/contract-sister'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SISTER_CACHE_MAX_AGE_MS,
  SISTER_CACHE_MAX_ENTRIES,
  SISTER_CACHE_VERSION,
  SisterViewCache,
  sisterCache,
  trimSisterView,
  type CachedSisterView,
  type SisterCachePersistence
} from './cache'
import { resetSisterClient, sisterCalls, useSister, warmSister, withDelta } from './client'

type PushFn = (push: SisterPush) => void
type OpenFn = () => void

const mock = vi.hoisted(() => {
  const pushListeners = new Set<PushFn>()
  const openListeners = new Set<OpenFn>()
  const linkListeners = new Set<(link: { environmentId: string }, event: 'added' | 'removed') => void>()
  const request = vi.fn()
  const link = {
    environmentId: 'env1',
    request,
    onPush: (fn: PushFn) => {
      pushListeners.add(fn)
      return () => pushListeners.delete(fn)
    },
    onOpen: (fn: OpenFn) => {
      openListeners.add(fn)
      return () => openListeners.delete(fn)
    }
  }
  return {
    link,
    request,
    pushListeners,
    openListeners,
    linkListeners,
    emitPush: (p: SisterPush) => {
      for (const fn of pushListeners) fn(p)
    },
    emitOpen: () => {
      for (const fn of openListeners) fn()
    }
  }
})

vi.mock('../../../lib/connection', () => ({
  registry: {
    link: (envId: string) => (envId === 'env1' ? mock.link : null),
    onLink: (fn: (link: { environmentId: string }, event: 'added' | 'removed') => void) => {
      mock.linkListeners.add(fn)
      return () => mock.linkListeners.delete(fn)
    }
  }
}))

const ex = (id: number, over: Partial<SisterExchange> = {}): SisterExchange => ({
  id,
  question: `Q${id}?`,
  askedAt: 1_000_000 + id * 1000,
  answer: `A${id}.`,
  state: 'done',
  firstWordAt: 1_000_100 + id * 1000,
  endedAt: 1_000_500 + id * 1000,
  model: 'claude-fable-5-2',
  sources: [],
  unknown: null,
  reading: null,
  error: null,
  ...over
})

const view = (exchanges: SisterExchange[], over: Partial<SisterView> = {}): SisterView => ({
  masterId: 'm1',
  exists: exchanges.length > 0,
  refusal: null,
  pick: { same: true },
  runsOn: { provider: 'claude', model: 'claude-fable-5-2', reasoning: 'high', context1m: false, fast: false },
  exchanges,
  more: false,
  seenTo: 0,
  ...over
})

function memoryPersistence(): { persistence: SisterCachePersistence; rows: Map<string, CachedSisterView> } {
  const rows = new Map<string, CachedSisterView>()
  return {
    rows,
    persistence: {
      loadAll: async () => [...rows.values()],
      put: async (entry) => {
        rows.set(entry.key, entry)
      },
      del: async (key) => {
        rows.delete(key)
      },
      delHost: async (envId) => {
        for (const [k, v] of rows) if (v.environmentId === envId) rows.delete(k)
      },
      clear: async () => {
        rows.clear()
      }
    }
  }
}

beforeEach(() => {
  mock.request.mockReset()
  mock.pushListeners.clear()
  mock.openListeners.clear()
  resetSisterClient()
})

afterEach(() => {
  cleanup()
  resetSisterClient()
})

describe('SisterViewCache', () => {
  it('trims exchanges to count and byte caps and evicts LRU entries past the cap', async () => {
    const many = Array.from({ length: 30 }, (_, i) => ex(i + 1, { answer: 'x'.repeat(500) }))
    const trimmed = trimSisterView(view(many), 10, 4000)
    expect(trimmed).not.toBeNull()
    expect(trimmed!.view.exchanges.length).toBeLessThanOrEqual(10)
    expect(trimmed!.view.more).toBe(true)
    expect(trimmed!.bytes).toBeLessThanOrEqual(4000)

    let now = 10_000
    const { persistence, rows } = memoryPersistence()
    const cache = new SisterViewCache({ persistence, now: () => now })
    for (let i = 0; i < SISTER_CACHE_MAX_ENTRIES + 4; i++) {
      now += 10
      cache.put('env1', `m${i}`, view([ex(1)], { masterId: `m${i}` }))
    }
    expect(cache.stats().entries).toBe(SISTER_CACHE_MAX_ENTRIES)
    expect(cache.getSync('env1', 'm0')).toBeNull()
    expect(cache.getSync('env1', `m${SISTER_CACHE_MAX_ENTRIES + 3}`)).not.toBeNull()

    // Hydrate into a fresh instance drops expired entries and keeps fresh ones.
    rows.set('env1\0stale', {
      v: SISTER_CACHE_VERSION,
      key: 'env1\0stale',
      environmentId: 'env1',
      masterId: 'stale',
      view: view([ex(1)], { masterId: 'stale' }),
      bytes: 200,
      savedAt: now - SISTER_CACHE_MAX_AGE_MS - 1000
    })
    const fresh = new SisterViewCache({ persistence, now: () => now })
    const woke = vi.fn()
    fresh.onHydrate(woke)
    await fresh.hydrate()
    expect(woke).toHaveBeenCalledTimes(1)
    expect(fresh.getSync('env1', 'stale')).toBeNull()
    expect(rows.has('env1\0stale')).toBe(false)
    expect(fresh.getSync('env1', `m${SISTER_CACHE_MAX_ENTRIES + 3}`)).not.toBeNull()
  })
})

describe('useSister shared store, cache hydration and streaming deltas', () => {
  function Probe({ label, onView }: { label: string; onView?: (v: SisterView | null) => void }) {
    const { state } = useSister('m1', 'env1')
    onView?.(state.phase === 'ready' ? state.view : null)
    return (
      <div data-testid={label}>
        {state.phase === 'loading' ? 'bones' : state.phase === 'failed' ? `err:${state.error}` : state.view.exchanges.map((e) => e.answer).join('|')}
      </div>
    )
  }

  it('deduplicates concurrent sister.get across multiple consumers and sends lane: ui + deltas: true', async () => {
    let resolveGet!: (v: SisterView) => void
    mock.request.mockImplementation(
      () =>
        new Promise<SisterView>((r) => {
          resolveGet = r
        })
    )
    render(
      <>
        <Probe label="mark" />
        <Probe label="unseen" />
        <Probe label="face" />
      </>
    )
    await waitFor(() => expect(mock.request).toHaveBeenCalledTimes(1))
    expect(mock.request).toHaveBeenCalledWith('sister.get', { masterId: 'm1', deltas: true }, { retry: false, lane: 'ui' })
    expect(screen.getByTestId('face').textContent).toBe('bones')

    await act(async () => {
      resolveGet(view([ex(1, { answer: 'Ready now.' })]))
    })
    expect(screen.getByTestId('mark').textContent).toBe('Ready now.')
    expect(screen.getByTestId('face').textContent).toBe('Ready now.')
  })

  it('paints immediately from cache with zero skeleton on reopen and stays visible across reconnect refresh', async () => {
    sisterCache.put('env1', 'm1', view([ex(1, { answer: 'Cached answer.' })]))
    mock.request.mockImplementation(() => new Promise(() => {}))

    render(<Probe label="face" />)
    // Synchronous first render has cached content, never 'bones'.
    expect(screen.getByTestId('face').textContent).toBe('Cached answer.')

    // Reconnect triggers a quiet background refresh while keeping cached content mounted.
    await waitFor(() => expect(mock.request).toHaveBeenCalledTimes(1))
    mock.request.mockResolvedValueOnce(view([ex(1, { answer: 'Fresh answer.' })]))
    await act(async () => {
      mock.emitOpen()
    })
    await waitFor(() => expect(screen.getByTestId('face').textContent).toBe('Fresh answer.'))
  })

  it('applies sister.delta without reallocating earlier exchanges and updates seenTo optimistically', async () => {
    const first = ex(1, { answer: 'Settled.' })
    const live = ex(2, { state: 'answering', answer: 'Start', endedAt: null })
    const v0 = view([first, live], { seenTo: 1 })
    const v1 = withDelta(v0, 2, ' more.', 1_002_100)
    expect(v1.exchanges[0]).toBe(first)
    expect(v1.exchanges[1]!.answer).toBe('Start more.')

    mock.request.mockResolvedValueOnce(v0)
    let latest: SisterView | null = null
    render(<Probe label="face" onView={(v) => (latest = v)} />)
    await waitFor(() => expect(screen.getByTestId('face').textContent).toBe('Settled.|Start'))

    await act(async () => {
      mock.emitPush({ push: 'sister.delta', masterId: 'm1', exchangeId: 2, delta: ' streamed.', firstWordAt: 1_002_100, offset: 5 })
    })
    expect(screen.getByTestId('face').textContent).toBe('Settled.|Start streamed.')
    expect(latest!.exchanges[0]).toBe(first)

    // A delta whose offset does not match local answer length (missed chunks) triggers a forced reload instead of garbling.
    mock.request.mockResolvedValueOnce(view([first, ex(2, { state: 'answering', answer: 'Start streamed. [middle] end.', endedAt: null })], { seenTo: 1 }))
    await act(async () => {
      mock.emitPush({ push: 'sister.delta', masterId: 'm1', exchangeId: 2, delta: ' end.', firstWordAt: 1_002_100, offset: 99 })
    })
    await waitFor(() => expect(screen.getByTestId('face').textContent).toBe('Settled.|Start streamed. [middle] end.'))

    mock.request.mockResolvedValueOnce({ ok: true })
    await act(async () => {
      await sisterCalls.seen('env1', 'm1', 2)
    })
    expect(latest!.seenTo).toBe(2)
    // Cache was updated, not dropped.
    expect(sisterCache.getSync('env1', 'm1')).not.toBeNull()
  })

  it('unmounting all listeners resets fetchedAt so returning within 15s paints cached view immediately and refreshes silently', async () => {
    mock.request.mockResolvedValueOnce(view([ex(1, { state: 'answering', answer: 'Halfway...', endedAt: null })]))
    const first = render(<Probe label="face" />)
    await waitFor(() => expect(screen.getByTestId('face').textContent).toBe('Halfway...'))
    expect(mock.request).toHaveBeenCalledTimes(1)

    // User opens a batch thread (unmounting all Sister views), then returns immediately (< 15s).
    first.unmount()
    let resolveReturn!: (v: SisterView) => void
    mock.request.mockImplementationOnce(
      () =>
        new Promise<SisterView>((r) => {
          resolveReturn = r
        })
    )
    render(<Probe label="face" />)
    // Instant cached paint (no bones), AND a quiet background refresh started immediately.
    expect(screen.getByTestId('face').textContent).toBe('Halfway...')
    await waitFor(() => expect(mock.request).toHaveBeenCalledTimes(2))

    await act(async () => {
      resolveReturn(view([ex(1, { state: 'done', answer: 'Finished while away.' })]))
    })
    expect(screen.getByTestId('face').textContent).toBe('Finished while away.')
  })

  it('warmSister sends warm: true once and deduplicates with mounted useSister', async () => {
    mock.request.mockResolvedValue(view([ex(1)]))
    warmSister('m1', 'env1')
    render(<Probe label="face" />)
    await waitFor(() => expect(mock.request).toHaveBeenCalledTimes(1))
    expect(mock.request).toHaveBeenCalledWith('sister.get', { masterId: 'm1', deltas: true, warm: true }, { retry: false, lane: 'ui' })
    // Calling warmSister again within cooldown is a no-op.
    warmSister('m1', 'env1')
    expect(mock.request).toHaveBeenCalledTimes(1)
  })
})
