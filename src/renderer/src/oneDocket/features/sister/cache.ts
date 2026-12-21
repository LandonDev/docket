import type { SisterExchange, SisterView } from '@shared/contract-sister'

/**
 * Bounded local cache of recently seen sister views (RAM + IndexedDB),
 * following the same contract as `lib/tcserver/tailCache.ts`.
 *
 * - Bound: at most `SISTER_CACHE_MAX_ENTRIES` masters, `SISTER_CACHE_MAX_EXCHANGES`
 *   newest exchanges and `SISTER_CACHE_MAX_ENTRY_BYTES` per entry, and
 *   `SISTER_CACHE_MAX_RAM_BYTES` across RAM and IndexedDB together; entries older
 *   than `SISTER_CACHE_MAX_AGE_MS` are deleted from both RAM and IndexedDB on hydrate/read.
 * - Drop rules: LRU eviction past count or byte caps, `forgetMaster`, `forgetHost`,
 *   and `clear` on store reset.
 * - Staleness: cached views paint immediately (no skeleton) while `client.ts`
 *   revalidates quietly via `sister.get` on mount (because `fetchedAt === 0` after
 *   a cold restart).
 */

export const SISTER_CACHE_VERSION = 1
export const SISTER_CACHE_MAX_ENTRIES = 32
export const SISTER_CACHE_MAX_EXCHANGES = 20
export const SISTER_CACHE_MAX_ENTRY_BYTES = 160 * 1024
export const SISTER_CACHE_MAX_RAM_BYTES = 2 * 1024 * 1024
export const SISTER_CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60_000

const DB_NAME = 'docket-sister-cache'
const STORE_NAME = 'views'

export interface CachedSisterView {
  v: number
  key: string
  environmentId: string
  masterId: string
  view: SisterView
  bytes: number
  savedAt: number
}

export interface SisterCachePersistence {
  loadAll(): Promise<CachedSisterView[]>
  put(entry: CachedSisterView): Promise<void>
  del(key: string): Promise<void>
  delHost(environmentId: string): Promise<void>
  clear(): Promise<void>
}

const keyOf = (environmentId: string, masterId: string): string => `${environmentId}\0${masterId}`

function estimateBytes(value: unknown): number {
  try {
    return JSON.stringify(value).length
  } catch {
    return 0
  }
}

/** Trim older exchanges from the front so a cached view stays within count and byte caps. */
export function trimSisterView(
  view: SisterView,
  maxExchanges = SISTER_CACHE_MAX_EXCHANGES,
  maxBytes = SISTER_CACHE_MAX_ENTRY_BYTES
): { view: SisterView; bytes: number } | null {
  const src = view.exchanges.slice(-maxExchanges)
  let cut = src.length < view.exchanges.length
  const kept: SisterExchange[] = []
  let bytes = estimateBytes({ ...view, exchanges: [] })
  for (let i = src.length - 1; i >= 0; i--) {
    const ex = src[i]!
    const size = estimateBytes(ex)
    if (size <= 0) continue
    if (kept.length === 0 && bytes + size > maxBytes * 2) return null
    if (kept.length > 0 && bytes + size > maxBytes) {
      cut = true
      break
    }
    kept.push(ex)
    bytes += size
  }
  kept.reverse()
  const trimmed: SisterView = {
    ...view,
    exchanges: kept,
    more: view.more || cut
  }
  return { view: trimmed, bytes }
}

function validEntry(value: unknown, now: number): value is CachedSisterView {
  if (!value || typeof value !== 'object') return false
  const v = value as Partial<CachedSisterView>
  if (v.v !== SISTER_CACHE_VERSION) return false
  if (typeof v.key !== 'string' || typeof v.environmentId !== 'string' || typeof v.masterId !== 'string') return false
  if (!v.view || typeof v.view !== 'object' || !Array.isArray(v.view.exchanges)) return false
  if (typeof v.bytes !== 'number' || v.bytes <= 0) return false
  if (typeof v.savedAt !== 'number' || now - v.savedAt > SISTER_CACHE_MAX_AGE_MS) return false
  return true
}

function createIndexedDbPersistence(): SisterCachePersistence | null {
  if (typeof indexedDB === 'undefined') return null
  let dbPromise: Promise<IDBDatabase | null> | null = null

  const open = (): Promise<IDBDatabase | null> => {
    if (dbPromise) return dbPromise
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, SISTER_CACHE_VERSION)
        req.onupgradeneeded = () => {
          const db = req.result
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'key' })
          }
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
    return dbPromise
  }

  const run = async <T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | null> => {
    const db = await open()
    if (!db) return null
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, mode)
        const store = tx.objectStore(STORE_NAME)
        const req = fn(store)
        let result: T | null = null
        if (req) req.onsuccess = () => (result = req.result)
        tx.oncomplete = () => resolve(result)
        tx.onerror = () => resolve(null)
        tx.onabort = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
  }

  return {
    async loadAll() {
      const all = await run<CachedSisterView[]>('readonly', (s) => s.getAll() as IDBRequest<CachedSisterView[]>)
      return Array.isArray(all) ? all : []
    },
    async put(entry) {
      await run('readwrite', (s) => s.put(entry))
    },
    async del(key) {
      await run('readwrite', (s) => s.delete(key))
    },
    async delHost(environmentId) {
      const db = await open()
      if (!db) return
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite')
          const store = tx.objectStore(STORE_NAME)
          const cursorReq = store.openCursor()
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result
            if (!cursor) return
            const val = cursor.value as Partial<CachedSisterView> | undefined
            if (val?.environmentId === environmentId) cursor.delete()
            cursor.continue()
          }
          tx.oncomplete = () => resolve()
          tx.onerror = () => resolve()
          tx.onabort = () => resolve()
        } catch {
          resolve()
        }
      })
    },
    async clear() {
      await run('readwrite', (s) => s.clear())
    }
  }
}

export class SisterViewCache {
  private entries = new Map<string, CachedSisterView>()
  private totalBytes = 0
  private hydrated = false
  private hydrating: Promise<void> | null = null
  private persistence: SisterCachePersistence | null
  private now: () => number
  private readonly onHydrateListeners = new Set<() => void>()

  constructor(opts: { persistence?: SisterCachePersistence | null; now?: () => number } = {}) {
    this.persistence = opts.persistence === undefined ? createIndexedDbPersistence() : opts.persistence
    this.now = opts.now ?? (() => Date.now())
  }

  /** Hydrate persisted sister views from IndexedDB into RAM once. */
  hydrate(): Promise<void> {
    if (this.hydrated) return Promise.resolve()
    if (this.hydrating) return this.hydrating
    const p = this.persistence
    if (!p) {
      this.hydrated = true
      return Promise.resolve()
    }
    this.hydrating = p
      .loadAll()
      .then((rows) => {
        const now = this.now()
        const valid: CachedSisterView[] = []
        for (const r of rows) {
          if (validEntry(r, now)) valid.push(r)
          else if (r && typeof (r as Partial<CachedSisterView>).key === 'string') {
            // Prune expired or corrupt rows from IndexedDB so they are not re-read on every boot.
            void p.del((r as CachedSisterView).key).catch(() => {})
          }
        }
        valid.sort((a, b) => a.savedAt - b.savedAt)
        let added = false
        for (const entry of valid) {
          // Never overwrite a newer live view fetched while IDB was still opening.
          if (this.entries.has(entry.key)) continue
          this.entries.set(entry.key, entry)
          this.totalBytes += entry.bytes
          added = true
        }
        this.evictToBounds()
        this.hydrated = true
        if (added) for (const fn of this.onHydrateListeners) fn()
        this.onHydrateListeners.clear()
      })
      .catch(() => {
        this.hydrated = true
        this.onHydrateListeners.clear()
      })
      .finally(() => {
        this.hydrating = null
      })
    return this.hydrating
  }

  isHydrated(): boolean {
    return this.hydrated
  }

  onHydrate(listener: () => void): () => void {
    if (this.hydrated) return () => {}
    this.onHydrateListeners.add(listener)
    return () => this.onHydrateListeners.delete(listener)
  }

  /** Synchronous RAM lookup (LRU touch). Returns null on miss or expiry. */
  getSync(environmentId: string, masterId: string): SisterView | null {
    const key = keyOf(environmentId, masterId)
    const entry = this.entries.get(key)
    if (!entry) return null
    if (this.now() - entry.savedAt > SISTER_CACHE_MAX_AGE_MS) {
      this.removeKey(key)
      return null
    }
    // LRU touch.
    this.entries.delete(key)
    this.entries.set(key, entry)
    return entry.view
  }

  /** Store or update a master's sister view in RAM and persist asynchronously to IndexedDB. */
  put(environmentId: string, masterId: string, view: SisterView): void {
    // Do not persist refusal-only views (transient host/offline errors or withheld checks).
    if (view.refusal && view.exchanges.length === 0) return
    const trimmed = trimSisterView(view)
    if (!trimmed) return
    const key = keyOf(environmentId, masterId)
    const prev = this.entries.get(key)
    if (prev) {
      this.totalBytes -= prev.bytes
      this.entries.delete(key)
    }
    const entry: CachedSisterView = {
      v: SISTER_CACHE_VERSION,
      key,
      environmentId,
      masterId,
      view: trimmed.view,
      bytes: trimmed.bytes,
      savedAt: this.now()
    }
    this.entries.set(key, entry)
    this.totalBytes += entry.bytes
    this.evictToBounds()
    void this.persistence?.put(entry).catch(() => {})
  }

  forgetMaster(environmentId: string, masterId: string): void {
    this.removeKey(keyOf(environmentId, masterId))
  }

  forgetHost(environmentId: string): void {
    for (const [key, entry] of [...this.entries]) {
      if (entry.environmentId !== environmentId) continue
      this.entries.delete(key)
      this.totalBytes -= entry.bytes
    }
    void this.persistence?.delHost(environmentId).catch(() => {})
  }

  clear(): void {
    this.entries.clear()
    this.totalBytes = 0
    void this.persistence?.clear().catch(() => {})
  }

  /** Test seam: inspect entry count, RAM bytes, and hydrate listener count. */
  stats(): { entries: number; bytes: number; hydrateListeners: number } {
    return { entries: this.entries.size, bytes: this.totalBytes, hydrateListeners: this.onHydrateListeners.size }
  }

  private removeKey(key: string): void {
    const prev = this.entries.get(key)
    if (prev) {
      this.entries.delete(key)
      this.totalBytes -= prev.bytes
    }
    void this.persistence?.del(key).catch(() => {})
  }

  private evictToBounds(): void {
    while (this.entries.size > SISTER_CACHE_MAX_ENTRIES || this.totalBytes > SISTER_CACHE_MAX_RAM_BYTES) {
      const oldest = this.entries.keys().next().value
      if (!oldest) break
      this.removeKey(oldest)
    }
  }
}

export const sisterCache = new SisterViewCache()
