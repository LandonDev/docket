import type { WaitOptions, WaitReport } from '@shared/computer/protocol'
import type { CdpLink } from './link'

export const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (ms <= 0 || signal?.aborted) return resolve()
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(t)
      resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })

const PROBE = 'document.readyState + "|" + location.href + "|" + document.getElementsByTagName("*").length'

/** Resource types tracked as in-flight work that can update the page (SSE/WebSocket and passive media are ignored). */
const TRACKED_RESOURCE_TYPES = new Set(['Document', 'Fetch', 'XHR', 'Script'])
/** Drop requests pending past 1 s so a stalled analytics ping or long-poll cannot pin settle to maxMs. */
const REQUEST_STALE_MS = 1_000
/** Safety cap on a frameId staying in loadingFrames if Chromium drops a lifecycle event. */
const FRAME_STALE_MS = 15_000
/** Attributes whose changes reflect UI state; `style` is omitted so CSS spinners do not hold settle to maxMs. */
const SETTLE_ATTR_FILTER = JSON.stringify([
  'class',
  'hidden',
  'disabled',
  'aria-busy',
  'aria-expanded',
  'aria-selected',
  'aria-checked',
  'aria-pressed',
  'aria-disabled',
  'aria-hidden',
  'value',
  'checked',
  'open',
  'href',
  'src'
])
const ISOLATED_WORLD_NAME = '__tc_reader'

interface InFlightReq {
  at: number
  frameId: string
  type: string
}

interface SessionActivity {
  loadingFrames: Map<string, number>
  inFlight: Map<string, InFlightReq>
  navEpoch: number
  reqEpoch: number
  /** True after a main-session navigation/load until consumed by settle() or cleared by a non-navigating act. */
  unconsumedLoad: boolean
  /** Cached main frame id (constant for a tab's lifetime) and isolated world id for the current navEpoch. */
  mainFrameId?: string
  isolatedCtx?: { id: number; navEpoch: number }
}

interface LinkActivity {
  sessions: Map<string, SessionActivity>
  waiters: Set<() => void>
  get(sid: string): SessionActivity
  prune(sid: string, nowMs: number): { loading: number; requests: number; nextReqExpireMs: number; navEpoch: number; reqEpoch: number }
}

const trackedLinks = new WeakMap<CdpLink, LinkActivity>()

const emptySession = (): SessionActivity => ({
  loadingFrames: new Map(),
  inFlight: new Map(),
  navEpoch: 0,
  reqEpoch: 0,
  unconsumedLoad: false
})

/**
 * Attaches continuous per-link CDP lifecycle and network listeners (idempotent via WeakMap) so requests and
 * navigations triggered *during* `Page.navigate` or `runStep` are already recorded when `settle` begins.
 */
export function trackLink(link: CdpLink): LinkActivity {
  const existing = trackedLinks.get(link)
  if (existing) return existing

  const sessions = new Map<string, SessionActivity>()
  const waiters = new Set<() => void>()
  const get = (sid: string): SessionActivity => {
    const key = sid || ''
    let s = sessions.get(key)
    if (!s) {
      s = emptySession()
      sessions.set(key, s)
    }
    return s
  }
  const wakeAll = (): void => {
    for (const fn of waiters) fn()
  }
  const prune = (sid: string, nowMs: number) => {
    const s = get(sid)
    const frameCut = nowMs - FRAME_STALE_MS
    for (const [id, at] of s.loadingFrames) if (at < frameCut) s.loadingFrames.delete(id)
    const reqCut = nowMs - REQUEST_STALE_MS
    let nextReqExpireMs = REQUEST_STALE_MS
    for (const [id, req] of s.inFlight) {
      if (req.at <= reqCut) s.inFlight.delete(id)
      else {
        const left = req.at + REQUEST_STALE_MS - nowMs
        if (left < nextReqExpireMs) nextReqExpireMs = left
      }
    }
    return {
      loading: s.loadingFrames.size,
      requests: s.inFlight.size,
      nextReqExpireMs: Math.max(1, Math.ceil(nextReqExpireMs)),
      navEpoch: s.navEpoch,
      reqEpoch: s.reqEpoch
    }
  }

  const activity: LinkActivity = { sessions, waiters, get, prune }
  trackedLinks.set(link, activity)

  if (typeof link.on === 'function') {
    const offs: (() => void)[] = []
    const dropFrameEverywhere = (frameId: string, clearDocs = false): void => {
      if (!frameId) return
      for (const s of sessions.values()) {
        s.loadingFrames.delete(frameId)
        if (clearDocs) {
          for (const [reqId, req] of s.inFlight) {
            if (req.frameId === frameId && req.type === 'Document') s.inFlight.delete(reqId)
          }
        }
      }
    }
    const dropReqEverywhere = (reqId: string): boolean => {
      if (!reqId) return false
      let removed = false
      for (const s of sessions.values()) {
        if (s.inFlight.delete(reqId)) removed = true
      }
      return removed
    }
    offs.push(
      link.on('Page.frameStartedLoading', (p, sid) => {
        const s = get(sid ?? '')
        const id = String(p['frameId'] ?? '')
        if (id) s.loadingFrames.set(id, performance.now())
        s.navEpoch++
        s.isolatedCtx = undefined
        s.unconsumedLoad = true
        wakeAll()
      }),
      link.on('Page.frameRequestedNavigation', (p, sid) => {
        const s = get(sid ?? '')
        const id = String(p['frameId'] ?? '')
        if (id) s.loadingFrames.set(id, performance.now())
        s.navEpoch++
        s.unconsumedLoad = true
        wakeAll()
      }),
      link.on('Page.frameStoppedLoading', (p, sid) => {
        const id = String(p['frameId'] ?? '')
        dropFrameEverywhere(id, true)
        const s = get(sid ?? '')
        s.navEpoch++
        s.unconsumedLoad = true
        wakeAll()
      }),
      link.on('Page.frameClearedScheduledNavigation', (p, sid) => {
        const id = String(p['frameId'] ?? '')
        const s = get(sid ?? '')
        if (id) s.loadingFrames.delete(id)
        s.navEpoch++
        wakeAll()
      }),
      link.on('Page.frameDetached', (p, sid) => {
        const id = String(p['frameId'] ?? '')
        dropFrameEverywhere(id, true)
        const s = get(sid ?? '')
        s.navEpoch++
        wakeAll()
      }),
      link.on('Target.attachedToTarget', (p, sid) => {
        const s = get(sid ?? '')
        const tid = String((p['targetInfo'] as { targetId?: string } | undefined)?.targetId ?? '')
        if (!tid) return
        let changed = s.loadingFrames.delete(tid)
        // A cross-site iframe's initial Document request moves to the new OOPIF target and will not emit loadingFinished on the parent session.
        for (const [reqId, req] of s.inFlight) {
          if (req.frameId === tid && req.type === 'Document') {
            s.inFlight.delete(reqId)
            changed = true
          }
        }
        if (changed) wakeAll()
      }),
      link.on('Page.loadEventFired', (_p, sid) => {
        const s = get(sid ?? '')
        s.loadingFrames.clear()
        s.navEpoch++
        s.unconsumedLoad = true
        wakeAll()
      }),
      link.on('Network.requestWillBeSent', (p, sid) => {
        const type = p['type']
        if (typeof type !== 'string' || !TRACKED_RESOURCE_TYPES.has(type)) return
        const req = p['request'] as { url?: string } | undefined
        if (req?.url && (req.url.startsWith('data:') || req.url.startsWith('about:'))) return
        const id = String(p['requestId'] ?? '')
        if (!id) return
        const s = get(sid ?? '')
        s.inFlight.set(id, { at: performance.now(), frameId: String(p['frameId'] ?? ''), type })
        s.reqEpoch++
        wakeAll()
      }),
      link.on('Network.loadingFinished', (p, sid) => {
        const id = String(p['requestId'] ?? '')
        if (dropReqEverywhere(id)) {
          get(sid ?? '').reqEpoch++
          wakeAll()
        }
      }),
      link.on('Network.loadingFailed', (p, sid) => {
        const id = String(p['requestId'] ?? '')
        if (dropReqEverywhere(id)) {
          get(sid ?? '').reqEpoch++
          wakeAll()
        }
      })
    )
    if (typeof link.onClose === 'function') {
      link.onClose(() => {
        for (const off of offs) off()
        sessions.clear()
        wakeAll()
      })
    }
  }
  return activity
}

/** Call before dispatching an input step so `trackLink` is active and prior page-open load state is cleared. */
export function markAct(link: CdpLink, sid: string): void {
  const s = trackLink(link).get(sid)
  s.unconsumedLoad = false
}

/** True while the session has a tracked frame loading or a Document/Fetch/XHR/Script request in flight. */
export function isSessionBusy(link: CdpLink, sid: string): boolean {
  const st = trackLink(link).prune(sid, performance.now())
  return st.loading > 0 || st.requests > 0
}

/**
 * Returns an isolated world `executionContextId` for the session's main frame so wait/settle scripts cannot be
 * tampered with by page JS (`MutationObserver`, `Promise`, `setTimeout`). Returns `'mock'` when the link does not
 * implement `Page.getFrameTree` (unit-test mocks), or `null` on a transient mid-navigation failure.
 */
export async function isolatedContext(link: CdpLink, sid: string, timeoutMs?: number): Promise<number | 'mock' | null> {
  const s = trackLink(link).get(sid)
  if (s.isolatedCtx && s.isolatedCtx.navEpoch === s.navEpoch) return s.isolatedCtx.id
  let frameId = s.mainFrameId
  if (!frameId) {
    try {
      const tree = await link.send<{ frameTree?: { frame?: { id?: string } } }>('Page.getFrameTree', {}, sid, timeoutMs)
      frameId = tree?.frameTree?.frame?.id
    } catch {
      return 'mock'
    }
    if (!frameId) return 'mock'
    s.mainFrameId = frameId
  }
  const epochBefore = s.navEpoch
  try {
    const world = await link.send<{ executionContextId?: number }>(
      'Page.createIsolatedWorld',
      { frameId, worldName: ISOLATED_WORLD_NAME },
      sid,
      timeoutMs
    )
    if (typeof world?.executionContextId !== 'number') return null
    if (s.navEpoch === epochBefore) s.isolatedCtx = { id: world.executionContextId, navEpoch: epochBefore }
    return world.executionContextId
  } catch {
    s.isolatedCtx = undefined
    return null
  }
}

/** Clears any cached isolated world id after a Runtime.evaluate error (e.g., navigation destroyed the context). */
export function invalidateIsolatedContext(link: CdpLink, sid: string): void {
  trackLink(link).get(sid).isolatedCtx = undefined
}

/**
 * In-page quiet wait (run inside an isolated world): waits for `document.readyState === 'complete'` via `load`,
 * then observes structural/content/state DOM mutations (excluding `style` so CSS spinners do not stall it).
 * Returns `{ __tcSettle: 1, reason: 'quiet' | 'max' | 'busy-max', ready, href }`.
 */
const settleScript = (idleMs: number, postLoadMs: number, activeMs: number, busyLimitMs: number, budgetMs: number): string => `(() => new Promise((resolve) => {
  const budget = ${Math.max(1, Math.round(budgetMs))};
  const baseIdle = ${Math.max(0, Math.round(idleMs))};
  const postLoad = ${Math.max(0, Math.round(postLoadMs))};
  const activeMs = ${Math.max(0, Math.round(activeMs))};
  const busyLimit = ${Math.max(0, Math.round(busyLimitMs))};
  const attrFilter = ${SETTLE_ATTR_FILTER};
  let done = false;
  let obs = null;
  let timer = null;
  let hard = null;
  let onLoad = null;
  const finish = (reason, mutated) => {
    if (done) return;
    done = true;
    if (timer) clearTimeout(timer);
    if (hard) clearTimeout(hard);
    if (obs) obs.disconnect();
    if (onLoad) window.removeEventListener('load', onLoad);
    resolve({ __tcSettle: 1, reason, mutated, ready: document.readyState, href: location.href });
  };
  hard = setTimeout(() => finish('max', false), budget);
  const watch = (loadedNow) => {
    if (done) return;
    const waitMs = loadedNow ? postLoad : baseIdle;
    if (waitMs <= 0) return finish('quiet', false);
    let mutated = false;
    let firstMutAt = 0;
    let mutCount = 0;
    const arm = (ms) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => finish('quiet', mutated), ms);
    };
    const target = document.documentElement || document;
    if (target && typeof MutationObserver === 'function') {
      obs = new MutationObserver(() => {
        const t = performance.now();
        if (!mutated) {
          mutated = true;
          firstMutAt = t;
        }
        mutCount++;
        if (busyLimit > 0 && mutCount >= 4 && t - firstMutAt >= busyLimit) {
          return finish('busy-max', true);
        }
        arm(activeMs);
      });
      obs.observe(target, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: attrFilter });
    }
    arm(waitMs);
  };
  if (document.readyState === 'complete') watch(false);
  else {
    onLoad = () => watch(true);
    window.addEventListener('load', onLoad, { once: true });
    if (document.readyState === 'complete') watch(true);
  }
}))()`

export interface SettleOptions extends Pick<WaitOptions, 'minMs' | 'quietMs' | 'maxMs'> {
  /** Optional computer-tool ceiling; when set (or when minMs > 0 / quietMs > 150), w.quietMs is honoured in full. */
  busyMaxMs?: number
  /** True when the caller just finished awaiting a top-level load (uses the network-backed post-load quiet window). */
  justLoaded?: boolean
}

/**
 * The smart wait (§7), for a page: event-driven over main-session CDP navigation + network (`Document`/`Fetch`/`XHR`/
 * `Script`) events and an isolated-world `MutationObserver`.
 * - Computer-tool waits (`minMs > 0`, `quietMs > 150`, or `busyMaxMs` set) honour `w.quietMs` in full.
 * - Browser tool waits (`open` / `act`) accept a quiet result only at zero loading frames and zero tracked requests in
 *   flight, keep `act`'s full caller `quietMs` (120 ms) for initial no-network idle waits, use a 35 ms post-load window
 *   after `window.load` + zero in-flight network on `open`, and use a 35 ms quiet tail after a mutation or network reply.
 *   Cross-site OOPIFs leave `loadingFrames` on attach and settle within `act`'s 120 ms window.
 */
export async function settle(
  link: CdpLink,
  sid: string,
  w: SettleOptions,
  signal?: AbortSignal,
  now: () => number = performance.now.bind(performance)
): Promise<WaitReport> {
  const start = now()
  const waited = (): number => Math.round(now() - start)
  // Subscribe BEFORE any minMs sleep so navigations and requests started right away are captured.
  const activity = trackLink(link)
  const session = activity.get(sid)
  const isComputerWait = w.minMs > 0 || w.quietMs > 150 || w.busyMaxMs !== undefined

  const localWaiters = new Set<() => void>()
  const wakeLocal = (): void => {
    for (const fn of [...localWaiters]) fn()
  }
  activity.waiters.add(wakeLocal)

  const waitEvent = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      if (ms <= 0 || signal?.aborted) return resolve()
      const finish = (): void => {
        clearTimeout(t)
        localWaiters.delete(finish)
        signal?.removeEventListener('abort', finish)
        resolve()
      }
      const t = setTimeout(finish, ms)
      localWaiters.add(finish)
      signal?.addEventListener('abort', finish, { once: true })
    })

  // Fallback polling state for mocked CdpLinks that return plain strings instead of running JS
  let mockFallback = false
  let quietSince = now()
  let last = ''
  let sawNetworkWork = false

  try {
    if (w.minMs > 0) await sleep(w.minMs, signal)
    if (signal?.aborted) return { waitedMs: waited(), settled: false, busy: false, reason: 'cancelled' }

    while (now() - start < w.maxMs) {
      if (signal?.aborted) return { waitedMs: waited(), settled: false, busy: false, reason: 'cancelled' }
      const remaining = Math.max(0, w.maxMs - (now() - start))
      if (remaining <= 0) break

      // Wait event-driven while any frame is loading or any tracked Document/Fetch/XHR/Script request is in flight.
      const state = activity.prune(sid, performance.now())
      if (state.loading > 0 || state.requests > 0) {
        if (state.requests > 0) sawNetworkWork = true
        const waitCap = state.requests > 0 ? Math.min(remaining, state.nextReqExpireMs) : Math.min(remaining, 1_000)
        await waitEvent(waitCap)
        continue
      }

      if (mockFallback) {
        const r = await link.send<{ result: { value?: string } }>('Runtime.evaluate', { expression: PROBE, returnByValue: true }, sid, remaining + 250).catch(() => ({ result: { value: 'loading' } }))
        const value = r.result.value ?? ''
        if (value !== last) {
          last = value
          quietSince = now()
        }
        const post = activity.prune(sid, performance.now())
        if (post.loading === 0 && post.requests === 0 && value.startsWith('complete') && now() - quietSince >= w.quietMs) {
          session.unconsumedLoad = false
          return { waitedMs: waited(), settled: true, busy: false, reason: 'quiet' }
        }
        await sleep(Math.min(50, remaining), signal)
        continue
      }

      const ctx = await isolatedContext(link, sid, Math.max(250, remaining + 250))
      if (ctx === null) {
        // Frame navigating or execution context transiently unavailable: wait briefly and retry
        if (signal?.aborted) return { waitedMs: waited(), settled: false, busy: false, reason: 'cancelled' }
        await waitEvent(Math.min(25, Math.max(0, w.maxMs - (now() - start))))
        continue
      }

      const snapBefore = activity.prune(sid, performance.now())
      if (snapBefore.loading > 0 || snapBefore.requests > 0) continue

      const postLoadMs = isComputerWait ? w.quietMs : Math.min(w.quietMs, 35)
      const activeMs = isComputerWait ? w.quietMs : Math.min(w.quietMs, 35)
      const loadedJustNow = !isComputerWait && (!!w.justLoaded || session.unconsumedLoad)
      const idleMs = isComputerWait
        ? w.quietMs
        : loadedJustNow
          ? postLoadMs
          : sawNetworkWork
            ? activeMs
            : w.quietMs
      const steadyThreshold = Math.max(w.quietMs * 3, 400)
      const busyLimitMs = !isComputerWait && w.maxMs > steadyThreshold ? steadyThreshold : 0
      const expr = settleScript(idleMs, postLoadMs, activeMs, busyLimitMs, remaining)

      let evalResult: { result?: { value?: unknown }; exceptionDetails?: unknown } | null = null
      let abortWait: () => void = () => {}
      try {
        const evalParams: Record<string, unknown> = { expression: expr, awaitPromise: true, returnByValue: true }
        if (typeof ctx === 'number') evalParams['contextId'] = ctx
        const sendP = link.send<{ result?: { value?: unknown }; exceptionDetails?: unknown }>(
          'Runtime.evaluate',
          evalParams,
          sid,
          remaining + 250
        )
        const interruptP = new Promise<'interrupted'>((resolve) => {
          const trigger = (): void => {
            const cur = activity.prune(sid, performance.now())
            if (signal?.aborted || cur.loading > 0 || cur.requests > 0 || cur.navEpoch !== snapBefore.navEpoch || cur.reqEpoch !== snapBefore.reqEpoch) {
              resolve('interrupted')
            }
          }
          const t = setTimeout(() => resolve('interrupted'), remaining + 25)
          localWaiters.add(trigger)
          signal?.addEventListener('abort', trigger, { once: true })
          abortWait = () => {
            clearTimeout(t)
            localWaiters.delete(trigger)
            signal?.removeEventListener('abort', trigger)
          }
        })
        const raced = await Promise.race([sendP, interruptP])
        abortWait()
        if (raced === 'interrupted') {
          void sendP.catch(() => undefined)
          if (signal?.aborted) return { waitedMs: waited(), settled: false, busy: false, reason: 'cancelled' }
          const cur = activity.prune(sid, performance.now())
          if (cur.requests > 0) sawNetworkWork = true
          if (cur.loading > 0 || cur.requests > 0) {
            const cap = cur.requests > 0 ? Math.min(Math.max(0, w.maxMs - (now() - start)), cur.nextReqExpireMs) : Math.min(Math.max(0, w.maxMs - (now() - start)), 1_000)
            await waitEvent(cap)
          }
          continue
        }
        evalResult = raced
      } catch {
        abortWait()
        invalidateIsolatedContext(link, sid)
        if (signal?.aborted) return { waitedMs: waited(), settled: false, busy: false, reason: 'cancelled' }
        await waitEvent(Math.min(25, Math.max(0, w.maxMs - (now() - start))))
        continue
      }

      const v = evalResult?.result?.value as { __tcSettle?: number; reason?: string; ready?: string } | string | undefined
      if (!v || typeof v !== 'object' || v.__tcSettle !== 1) {
        // Non-JS mock link: switch to the plain string probe fallback
        mockFallback = true
        if (typeof v === 'string') {
          if (v !== last) {
            last = v
            quietSince = now()
          }
          const post = activity.prune(sid, performance.now())
          if (post.loading === 0 && post.requests === 0 && v.startsWith('complete') && now() - quietSince >= w.quietMs) {
            session.unconsumedLoad = false
            return { waitedMs: waited(), settled: true, busy: false, reason: 'quiet' }
          }
        }
        await sleep(Math.min(50, Math.max(0, w.maxMs - (now() - start))), signal)
        continue
      }

      const snapAfter = activity.prune(sid, performance.now())
      if (snapAfter.requests > 0) sawNetworkWork = true
      if (snapAfter.loading > 0 || snapAfter.requests > 0 || snapAfter.navEpoch !== snapBefore.navEpoch || snapAfter.reqEpoch !== snapBefore.reqEpoch) {
        continue
      }
      if (v.reason === 'busy-max') {
        session.unconsumedLoad = false
        return { waitedMs: waited(), settled: false, busy: true, reason: 'busy-max' }
      }
      if (v.reason === 'quiet' && v.ready === 'complete') {
        session.unconsumedLoad = false
        return { waitedMs: waited(), settled: true, busy: false, reason: 'quiet' }
      }
      // Guard against tight loops if the script returned unsettled before budget expired
      await waitEvent(Math.min(25, Math.max(0, w.maxMs - (now() - start))))
    }
    return { waitedMs: waited(), settled: false, busy: false, reason: 'max' }
  } finally {
    activity.waiters.delete(wakeLocal)
    wakeLocal()
    localWaiters.clear()
  }
}
