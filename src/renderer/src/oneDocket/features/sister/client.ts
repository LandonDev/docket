import type { SisterExchange, SisterPush, SisterView } from '@shared/contract-sister'
import { ContextCache } from '../../../lib/contextCache'
import type { SisterPick } from '@shared/sister'
import { useEffect, useSyncExternalStore } from 'react'
import { registry } from '../../../lib/connection'
import { sisterCache } from './cache'

/**
 * A master's sister as this window sees her: one shared reactive entry per
 * (environmentId, masterId), hydrated immediately from the bounded RAM +
 * IndexedDB cache (`cache.ts`), deduplicating `sister.get` across SisterFace,
 * SisterMark and SisterUnseen, and consuming incremental `sister.delta` pushes
 * so streaming redraws only the active exchange (docs/agents/sister.md).
 * Her id never reaches the window.
 */
export type SisterState = { phase: 'loading' } | { phase: 'failed'; error: string } | { phase: 'ready'; view: SisterView }

/**
 * The only calls her face makes: her own, each naming the master. Anything else is refused here before it reaches a
 * link, so no press on her page can send to the master or to any thread (Tell the master writes a draft, tell.ts).
 */
export const SISTER_WINDOW_METHODS = ['sister.get', 'sister.open', 'sister.model', 'sister.stop', 'sister.startOver', 'sister.restore', 'sister.seen', 'sister.compact', 'sister.context'] as const

const UI_LANE_METHODS = new Set<string>(['sister.get', 'sister.open', 'sister.model', 'sister.stop', 'sister.startOver', 'sister.restore', 'sister.compact', 'sister.context'])

export const call = <T,>(environmentId: string, method: (typeof SISTER_WINDOW_METHODS)[number], params: Record<string, unknown>): Promise<T> => {
  if (!(SISTER_WINDOW_METHODS as readonly string[]).includes(method)) return Promise.reject(new Error(`The sister's face makes no ${String(method)} call.`))
  const link = registry.link(environmentId)
  if (!link) return Promise.reject(new Error(OUT_OF_REACH))
  const opts = UI_LANE_METHODS.has(method) ? { retry: false, lane: 'ui' as const } : { retry: false }
  return link.request<T>(method as never, params as never, opts)
}

/** One exchange into the view: replaced by id, or added at the end. Unchanged exchanges keep object identity. */
export function withExchange(view: SisterView, exchange: SisterExchange): SisterView {
  const at = view.exchanges.findIndex((e) => e.id === exchange.id)
  const exchanges = at >= 0 ? view.exchanges.map((e, i) => (i === at ? exchange : e)) : [...view.exchanges, exchange].sort((a, b) => a.id - b.id)
  return { ...view, exists: true, exchanges }
}

/** Apply a streaming text delta to one exchange in the view without allocating new objects for earlier exchanges. */
export function withDelta(view: SisterView, id: number, delta: string, firstWordAt: number, replace?: true): SisterView {
  const at = view.exchanges.findIndex((e) => e.id === id)
  if (at < 0) return view
  const prev = view.exchanges[at]!
  const answer = replace ? delta : prev.answer + delta
  if (answer === prev.answer && prev.state === 'answering' && prev.reading === null && prev.firstWordAt !== null) return view
  const nextEx: SisterExchange = {
    ...prev,
    answer,
    state: prev.state === 'reading' ? 'answering' : prev.state,
    firstWordAt: prev.firstWordAt ?? firstWordAt,
    reading: null
  }
  const exchanges = view.exchanges.slice()
  exchanges[at] = nextEx
  return { ...view, exists: true, exchanges }
}

/** An older page in front of the view: exchanges it already holds are kept as they are; `more` is the page's. */
export function withEarlier(view: SisterView, page: SisterView): SisterView {
  const known = new Set(view.exchanges.map((e) => e.id))
  return { ...view, exchanges: [...page.exchanges.filter((e) => !known.has(e.id)), ...view.exchanges], more: page.more }
}

/**
 * A failure in his words. A computer on an older Docket does not know the call at all (its schema refuses it): say
 * so and what to do, never the raw error. Any other is the host's own sentence.
 */
export function sisterFailureWords(error: string, host: string | null): string {
  if (olderDocket(error)) return `Update Docket on ${host ?? "the master's computer"} to ask its sister.`
  if (error === OUT_OF_REACH) return `${host ?? "The master's computer"} is out of reach.`
  return error
}

/**
 * The one shape that means an older Docket: its request schema refused the method itself. The host answers
 * `bad request: <the schema's issues>` (src/main/server/index.ts), and the issue sits on the path `["method"]`. A bad
 * parameter of a call the host does know has another path, and any other error is the host's own sentence.
 */
export const olderDocket = (error: string): boolean => /^bad request:/.test(error) && /"path":\s*\[\s*"method"\s*\]/.test(error)

const OUT_OF_REACH = 'Its computer is out of reach.'

/** The host's refusal of a question sent while she answers (src/main/server/sister/open.ts `SISTER_BUSY`): the question waits, it is no failure. */
export const sisterBusy = (error: string): boolean => error.startsWith('She is answering')

/** Optional lazy chunk preloader registered by `sister/index.ts` so clicking Sister never waits on JS chunk load. */
let facePreloader: (() => void) | null = null
let facePreloaded = false
export function registerSisterPreload(fn: () => void): void {
  facePreloader = fn
}
function preloadFaceSoon(): void {
  if (facePreloaded || !facePreloader) return
  facePreloaded = true
  const run = facePreloader
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => run(), { timeout: 500 })
  else setTimeout(run, 150)
}

/** Minimum gap between background revalidates for an already-synced master while mounted. */
const REVALIDATE_MS = 15_000
/** Minimum gap between host warm-up (`warm: true`) requests when toggling into the Sister face. */
const WARM_COOLDOWN_MS = 60_000
/** Debounce persistence writes during active streaming so IndexedDB never sees a write per delta. */
const PERSIST_DEBOUNCE_MS = 800
/** Upper bound on idle per-master client entries retained in memory. */
export const SISTER_CLIENT_MAX_ENTRIES = 64

type Entry = {
  environmentId: string
  masterId: string
  state: SisterState
  /** Last time a live `sister.get` answered on the current socket. */
  fetchedAt: number
  /** Monotonic sequence for invalidating out-of-order `sister.get` / `earlier` answers across reloads, unmounts and resets. */
  fetchSeq: number
  /** Whether a live `sister.get` is already in flight (deduplicates concurrent mounts). */
  inFlight: Promise<void> | null
  /** True while `inFlight` was launched to reconcile a delta gap (prevents a request storm on rapid chunks). */
  reconciling: boolean
  /** If a mismatched delta arrived during a pre-gap `inFlight`, remember what text length it reached so at most one reconcile follows if needed. */
  missedDelta: { id: number; endLen: number } | null
  /** Last time this entry requested `warm: true` on the host. */
  warmedAt: number
  /** Whether the user loaded earlier history pages onto this entry (preserved across quiet refreshes). */
  loadedEarlier: boolean
  listeners: Set<() => void>
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => SisterState
  offPush?: () => void
  offOpen?: () => void
  offHydrate?: () => void
  persistTimer?: ReturnType<typeof setTimeout>
}

const entries = new Map<string, Entry>()
const keyOf = (environmentId: string, masterId: string): string => `${environmentId}\n${masterId}`

function cancelPersist(entry: Entry): void {
  if (entry.persistTimer) {
    clearTimeout(entry.persistTimer)
    entry.persistTimer = undefined
  }
}

function disposeEntry(entry: Entry): void {
  detachLink(entry)
  cancelPersist(entry)
  entry.offHydrate?.()
  entry.offHydrate = undefined
  entry.fetchSeq++
  entry.inFlight = null
  entry.reconciling = false
  entry.missedDelta = null
}

function evictIdleEntries(): void {
  if (entries.size <= SISTER_CLIENT_MAX_ENTRIES) return
  for (const [k, entry] of entries) {
    if (entries.size <= SISTER_CLIENT_MAX_ENTRIES) break
    if (entry.listeners.size > 0 || entry.inFlight) continue
    disposeEntry(entry)
    entries.delete(k)
  }
}

let registryHooked = false
function ensureGlobalHooks(): void {
  if (registryHooked) return
  registryHooked = true
  void sisterCache.hydrate()
  registry.onLink((link, event) => {
    if (event === 'removed') {
      sisterCache.forgetHost(link.environmentId)
      sisterContextCache.forget((key) => key.startsWith(`${link.environmentId}\n`))
      for (const [k, entry] of [...entries]) {
        if (entry.environmentId !== link.environmentId) continue
        detachLink(entry)
        cancelPersist(entry)
        entry.fetchedAt = 0
        entry.fetchSeq++
        entry.inFlight = null
        entry.reconciling = false
        entry.missedDelta = null
        if (entry.listeners.size === 0) {
          entry.offHydrate?.()
          entry.offHydrate = undefined
          entries.delete(k)
        }
      }
      return
    }
    if (event === 'added') {
      for (const entry of entries.values()) {
        if (entry.environmentId === link.environmentId && entry.listeners.size > 0) {
          attachLink(entry)
          void fetchEntry(entry, { force: true })
        }
      }
    }
  })
}

function notify(entry: Entry): void {
  for (const listener of entry.listeners) listener()
}

function schedulePersist(entry: Entry, immediate = false): void {
  if (entry.state.phase !== 'ready') return
  const view = entry.state.view
  cancelPersist(entry)
  if (immediate) {
    sisterCache.put(entry.environmentId, entry.masterId, view)
    return
  }
  entry.persistTimer = setTimeout(() => {
    entry.persistTimer = undefined
    if (entry.state.phase === 'ready') sisterCache.put(entry.environmentId, entry.masterId, entry.state.view)
  }, PERSIST_DEBOUNCE_MS)
}

function setReady(entry: Entry, view: SisterView, opts: { persistImmediate?: boolean; fetched?: boolean } = {}): void {
  entry.state = { phase: 'ready', view }
  if (opts.fetched) entry.fetchedAt = Date.now()
  schedulePersist(entry, !!opts.persistImmediate)
  notify(entry)
}

function detachLink(entry: Entry): void {
  entry.offPush?.()
  entry.offPush = undefined
  entry.offOpen?.()
  entry.offOpen = undefined
}

function attachLink(entry: Entry): void {
  detachLink(entry)
  const link = registry.link(entry.environmentId)
  if (!link) return
  entry.offPush = link.onPush((push) => {
    const p = push as SisterPush | { push: string }
    if ((p.push !== 'sister' && p.push !== 'sister.delta' && p.push !== 'sister.runs' && p.push !== 'sister.meter') || !('masterId' in p) || p.masterId !== entry.masterId) return
    if ('view' in p) {
      setReady(entry, p.view, { persistImmediate: true, fetched: true })
      return
    }
    if (entry.state.phase !== 'ready') {
      // A push arrived while initial load hadn't settled yet; trigger a fresh fetch if none is in flight.
      if (!entry.inFlight) void fetchEntry(entry, { force: true })
      return
    }
    if (p.push === 'sister.runs') {
      setReady(entry, { ...entry.state.view, pick: p.pick, runsOn: p.runsOn }, { persistImmediate: true })
      return
    }
    if (p.push === 'sister.meter') {
      // Her level moves with every request she makes: the page is kept at the debounce, as a streamed word is.
      const { usage, compact, compacting, compactedAt } = p
      setReady(entry, { ...entry.state.view, meter: { usage, compact, compacting, compactedAt } }, { persistImmediate: false })
      return
    }
    if (p.push === 'sister.delta') {
      const prev = entry.state.view.exchanges.find((e) => e.id === p.exchangeId)
      if (!prev || (!p.replace && p.offset !== undefined && prev.answer.length !== p.offset)) {
        // Missed an earlier exchange or streaming chunk (e.g., returned while she was mid-answer): reconcile cleanly without flooding.
        if (!entry.inFlight) {
          void fetchEntry(entry, { force: true, reconcile: true })
        } else if (!entry.reconciling) {
          entry.missedDelta = {
            id: p.exchangeId,
            endLen: p.replace ? p.delta.length : (p.offset ?? 0) + p.delta.length
          }
        }
        return
      }
      const next = withDelta(entry.state.view, p.exchangeId, p.delta, p.firstWordAt, p.replace)
      if (next !== entry.state.view) setReady(entry, next, { persistImmediate: false })
      return
    }
    const next = withExchange(entry.state.view, p.exchange)
    const settled = p.exchange.state === 'done' || p.exchange.state === 'stopped' || p.exchange.state === 'failed'
    setReady(entry, next, { persistImmediate: settled })
  })
  entry.offOpen = link.onOpen(() => {
    // Reconnected: quietly refresh in background without dropping the visible view to a skeleton.
    if (entry.listeners.size > 0) void fetchEntry(entry, { force: true })
  })
}

function getEntry(environmentId: string, masterId: string): Entry {
  ensureGlobalHooks()
  const key = keyOf(environmentId, masterId)
  let entry = entries.get(key)
  if (!entry) {
    const cached = sisterCache.getSync(environmentId, masterId)
    const created: Entry = {
      environmentId,
      masterId,
      state: cached ? { phase: 'ready', view: cached } : { phase: 'loading' },
      fetchedAt: 0,
      fetchSeq: 0,
      inFlight: null,
      reconciling: false,
      missedDelta: null,
      warmedAt: 0,
      loadedEarlier: false,
      listeners: new Set(),
      subscribe: (listener) => {
        const wasEmpty = created.listeners.size === 0
        created.listeners.add(listener)
        if (wasEmpty) attachLink(created)
        return () => {
          created.listeners.delete(listener)
          if (created.listeners.size === 0) {
            detachLink(created)
            // While unmounted this entry hears no pushes: keep the cached view for 0 ms paint on return,
            // invalidate any in-flight fetch, and force a quiet background refresh on remount.
            created.fetchedAt = 0
            created.fetchSeq++
            created.inFlight = null
            created.reconciling = false
            created.missedDelta = null
            evictIdleEntries()
          }
        }
      },
      getSnapshot: () => created.state
    }
    entry = created
    if (!sisterCache.isHydrated() && entry.state.phase === 'loading') {
      entry.offHydrate = sisterCache.onHydrate(() => {
        entry!.offHydrate = undefined
        if (entry!.state.phase !== 'loading') return
        const late = sisterCache.getSync(environmentId, masterId)
        if (!late) return
        entry!.state = { phase: 'ready', view: late }
        notify(entry!)
      })
    }
    entries.set(key, entry)
    evictIdleEntries()
  } else {
    // LRU touch.
    entries.delete(key)
    entries.set(key, entry)
    if (entry.state.phase === 'loading') {
      const cached = sisterCache.getSync(environmentId, masterId)
      if (cached) entry.state = { phase: 'ready', view: cached }
    }
  }
  return entry
}

function fetchEntry(entry: Entry, opts: { force?: boolean; warm?: boolean; reconcile?: boolean } = {}): Promise<void> {
  const now = Date.now()
  const needsWarm = !!opts.warm && (entry.warmedAt === 0 || now - entry.warmedAt > WARM_COOLDOWN_MS)
  if (!opts.force && !needsWarm) {
    if (entry.inFlight) return entry.inFlight
    if (entry.fetchedAt > 0 && now - entry.fetchedAt < REVALIDATE_MS && entry.state.phase === 'ready') return Promise.resolve()
  }
  if (needsWarm) entry.warmedAt = now
  const seq = ++entry.fetchSeq
  entry.reconciling = !!opts.reconcile
  if (opts.reconcile) entry.missedDelta = null
  const params: Record<string, unknown> = { masterId: entry.masterId, deltas: true, ...(needsWarm ? { warm: true } : {}) }
  const run = call<SisterView>(entry.environmentId, 'sister.get', params).then(
    (view) => {
      if (seq !== entry.fetchSeq) return
      // Preserve older exchanges loaded via "Earlier answers" across background refreshes when this is the same session.
      const prev = entry.state.phase === 'ready' ? entry.state.view : null
      let merged = view
      if (entry.loadedEarlier && prev && view.exists && view.exchanges.length > 0 && prev.exchanges.length > 0) {
        const prevIds = new Set(prev.exchanges.map((e) => e.id))
        const overlaps = view.exchanges.some((e) => prevIds.has(e.id))
        const firstNewId = view.exchanges[0]!.id
        if (overlaps && prev.exchanges[0]!.id < firstNewId) {
          // Only prepend exchanges strictly older than `view`'s first exchange (never place a newer live push at the front).
          const olderOnly: SisterView = { ...prev, exchanges: prev.exchanges.filter((e) => e.id < firstNewId) }
          merged = withEarlier(view, olderOnly)
        } else if (!overlaps) {
          entry.loadedEarlier = false
        }
      }
      if (entry.missedDelta) {
        const missed = entry.missedDelta
        const ex = merged.exchanges.find((e) => e.id === missed.id)
        if (ex && (ex.answer.length >= missed.endLen || ex.state === 'done' || ex.state === 'stopped' || ex.state === 'failed')) {
          entry.missedDelta = null
        }
      }
      setReady(entry, merged, { persistImmediate: true, fetched: true })
    },
    (err: unknown) => {
      if (seq !== entry.fetchSeq) return
      // Keep an already-painted cached view visible on transient background refresh failures.
      if (entry.state.phase !== 'ready') {
        entry.state = { phase: 'failed', error: err instanceof Error ? err.message : String(err) }
        notify(entry)
      }
    }
  )
  const tracked = run.finally(() => {
    if (entry.inFlight === tracked) {
      entry.inFlight = null
      entry.reconciling = false
      if (seq === entry.fetchSeq && entry.missedDelta && entry.listeners.size > 0) {
        entry.missedDelta = null
        void fetchEntry(entry, { force: true, reconcile: true })
      }
    }
  })
  entry.inFlight = tracked
  return tracked
}

/** Called when SisterFace actually mounts (via `sister/index.ts`) so the host pre-boots her idle harness & TLS. */
export function warmSister(masterId: string, environmentId: string): void {
  const entry = getEntry(environmentId, masterId)
  void fetchEntry(entry, { warm: true })
}

export function useSister(masterId: string, environmentId: string): { state: SisterState; reload: () => void; earlier: () => Promise<void> } {
  const entry = getEntry(environmentId, masterId)
  const state = useSyncExternalStore(entry.subscribe, entry.getSnapshot)

  useEffect(() => {
    preloadFaceSoon()
    void fetchEntry(entry)
  }, [entry])

  const reload = (): void => {
    void fetchEntry(entry, { force: true })
  }

  const earlier = async (): Promise<void> => {
    if (entry.state.phase !== 'ready') return
    const oldest = entry.state.view.exchanges[0]?.id
    if (oldest === undefined) return
    const seq = entry.fetchSeq
    const page = await call<SisterView>(environmentId, 'sister.get', { masterId, before: oldest, deltas: true })
    if (seq !== entry.fetchSeq) return
    if (entry.state.phase === 'ready') {
      entry.loadedEarlier = true
      setReady(entry, withEarlier(entry.state.view, page), { persistImmediate: false })
    }
  }

  return { state, reload, earlier }
}

/** One of her own calls. Keeps cached view visible (no skeleton flash) and updates store cleanly. */
const change = (environmentId: string, masterId: string, method: (typeof SISTER_WINDOW_METHODS)[number], params: Record<string, unknown>): Promise<{ ok: true }> => {
  return call<{ ok: true }>(environmentId, method, { masterId, ...params })
}

export const sisterCalls = {
  open: (environmentId: string, masterId: string, text: string) => change(environmentId, masterId, 'sister.open', { text }),
  stop: (environmentId: string, masterId: string) => change(environmentId, masterId, 'sister.stop', {}),
  startOver: (environmentId: string, masterId: string) =>
    change(environmentId, masterId, 'sister.startOver', {}).then((res) => {
      sisterCache.forgetMaster(environmentId, masterId)
      // The next sister is another session: the breakdown read for this one is not hers.
      sisterContextCache.forget((key) => key === keyOf(environmentId, masterId))
      const entry = entries.get(keyOf(environmentId, masterId))
      if (entry) {
        cancelPersist(entry)
        entry.fetchedAt = 0
        entry.fetchSeq++
        entry.inFlight = null
        entry.reconciling = false
        entry.missedDelta = null
        entry.loadedEarlier = false
      }
      return res
    }),
  restore: (environmentId: string, masterId: string) =>
    change(environmentId, masterId, 'sister.restore', {}).then((res) => {
      sisterContextCache.forget((key) => key === keyOf(environmentId, masterId))
      const entry = entries.get(keyOf(environmentId, masterId))
      if (entry) {
        cancelPersist(entry)
        entry.fetchedAt = 0
        entry.fetchSeq++
        entry.inFlight = null
        entry.reconciling = false
        entry.missedDelta = null
        entry.loadedEarlier = false
      }
      return res
    }),
  model: (environmentId: string, masterId: string, pick: SisterPick) => change(environmentId, masterId, 'sister.model', { pick }),
  /** Compact her own session: now at rest, once her answer ends while she answers; `cancel` takes a waiting one back. */
  compact: (environmentId: string, masterId: string, cancel = false) => change(environmentId, masterId, 'sister.compact', cancel ? { cancel: true } : {}),
  seen: (environmentId: string, masterId: string, to: number) => {
    const entry = entries.get(keyOf(environmentId, masterId))
    if (entry?.state.phase === 'ready' && to > entry.state.view.seenTo) {
      setReady(entry, { ...entry.state.view, seenTo: to }, { persistImmediate: false })
    }
    return change(environmentId, masterId, 'sister.seen', { to })
  }
}

/** The key her meter's breakdown is cached under: her master on its computer, since her id never reaches the window. */
export const sisterContextKey = (environmentId: string, masterId: string): string => keyOf(environmentId, masterId)

/** Her harness's breakdown for the meter's popover (`sister.context`), read as a thread's `session.context` is: polled
 *  only while the popover is open and she is at rest. */
export const sisterContextCache = new ContextCache((key) => {
  const at = key.indexOf('\n')
  return call(key.slice(0, at), 'sister.context', { masterId: key.slice(at + 1) })
})

/** Test seam: inspect in-memory client entry count. */
export function sisterClientEntryCount(): number {
  return entries.size
}

/** Test seam: clear in-memory store entries and cache. */
export function resetSisterClient(): void {
  for (const entry of entries.values()) {
    disposeEntry(entry)
  }
  entries.clear()
  sisterCache.clear()
  sisterContextCache.forget()
  facePreloaded = false
}
