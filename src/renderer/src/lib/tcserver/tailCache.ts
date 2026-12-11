import type { EventRow } from "@server/shared/events";

/**
 * Bounded local cache of recently seen transcripts' newest rows (RAM + IndexedDB).
 *
 * Owner: `TranscriptTailCache` (`transcriptTailCache` singleton, injected in tests).
 * Bound: at most `TAIL_CACHE_MAX_ENTRIES` threads, `TAIL_CACHE_MAX_ROWS` rows and
 *   `TAIL_CACHE_MAX_ENTRY_BYTES` per entry, `TAIL_CACHE_MAX_RAM_BYTES` in memory,
 *   and `TAIL_CACHE_MAX_DISK_BYTES` in IndexedDB; entries older than
 *   `TAIL_CACHE_MAX_AGE_MS` are dropped on read.
 * Drop rules: LRU eviction past count or byte caps, `forgetSession` when a thread is
 *   deleted or refused (`unknown session`), `forgetHost` when a saved host is removed,
 *   and `clear` on store reset.
 * Staleness: never treated as final or marked `loaded`; `SessionStore` paints the
 *   cached tail synchronously and always reconciles with `session.events { afterSeq,
 *   afterTs, subscribe: true }` (empty reply on idle threads, delta or `reset` if
 *   the host moved on). Never stores ephemeral rows, permissions, or resolved paths.
 */

export const TAIL_CACHE_VERSION = 1;
export const TAIL_CACHE_MAX_ENTRIES = 64;
export const TAIL_CACHE_MAX_ROWS = 180;
export const TAIL_CACHE_MAX_ENTRY_BYTES = 160 * 1024;
export const TAIL_CACHE_MAX_RAM_BYTES = 4 * 1024 * 1024;
export const TAIL_CACHE_MAX_DISK_BYTES = 8 * 1024 * 1024;
export const TAIL_CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60_000;

const DB_NAME = "docket-tail-cache";
const STORE_NAME = "tails";

export interface CachedTail {
  v: number;
  key: string;
  environmentId: string;
  sessionId: string;
  lastSeq: number;
  lastTs?: number;
  moreBefore: boolean;
  rows: EventRow[];
  bytes: number;
  savedAt: number;
}

export interface TailCachePersistence {
  loadAll(): Promise<CachedTail[]>;
  put(entry: CachedTail): Promise<void>;
  del(key: string): Promise<void>;
  delHost(environmentId: string): Promise<void>;
  clear(): Promise<void>;
}

const keyOf = (environmentId: string, sessionId: string): string => `${environmentId}\0${sessionId}`;

function estimateRowBytes(row: EventRow): number {
  try {
    return JSON.stringify(row).length;
  } catch {
    return 0;
  }
}

/** Trim persisted rows from the oldest end so an entry stays within row and byte caps.
 *  Always keeps at least the newest persisted row unless it alone exceeds 2x entry budget. */
export function trimTailRows(
  rows: readonly EventRow[],
  moreBefore: boolean,
  maxRows = TAIL_CACHE_MAX_ROWS,
  maxBytes = TAIL_CACHE_MAX_ENTRY_BYTES,
): { rows: EventRow[]; moreBefore: boolean; bytes: number } | null {
  const persisted = rows.filter((r) => !r.ephemeral && r.seq > 0);
  if (persisted.length === 0) return null;
  let kept: EventRow[] = [];
  let bytes = 0;
  let cut = false;
  for (let i = persisted.length - 1; i >= 0; i--) {
    if (kept.length >= maxRows) {
      cut = true;
      break;
    }
    const row = persisted[i];
    const size = estimateRowBytes(row);
    if (size <= 0) continue;
    if (kept.length === 0 && size > maxBytes * 2) return null;
    if (kept.length > 0 && bytes + size > maxBytes) {
      cut = true;
      break;
    }
    kept.push(row);
    bytes += size;
  }
  if (kept.length === 0) return null;
  kept = kept.reverse();
  return {
    rows: kept,
    moreBefore: moreBefore || cut || kept[0].seq > 1,
    bytes,
  };
}

function validCachedTail(value: unknown, now: number): value is CachedTail {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<CachedTail>;
  if (v.v !== TAIL_CACHE_VERSION) return false;
  if (typeof v.key !== "string" || typeof v.environmentId !== "string" || typeof v.sessionId !== "string") return false;
  if (typeof v.lastSeq !== "number" || v.lastSeq <= 0) return false;
  if (typeof v.moreBefore !== "boolean" || !Array.isArray(v.rows) || v.rows.length === 0) return false;
  if (typeof v.bytes !== "number" || v.bytes <= 0) return false;
  if (typeof v.savedAt !== "number" || now - v.savedAt > TAIL_CACHE_MAX_AGE_MS) return false;
  return true;
}

function createIndexedDbPersistence(): TailCachePersistence | null {
  if (typeof indexedDB === "undefined") return null;
  let dbPromise: Promise<IDBDatabase | null> | null = null;

  const open = (): Promise<IDBDatabase | null> => {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, TAIL_CACHE_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: "key" });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return dbPromise;
  };

  const run = async <T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | null> => {
    const db = await open();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, mode);
        const store = tx.objectStore(STORE_NAME);
        const req = fn(store);
        let result: T | null = null;
        if (req) req.onsuccess = () => (result = req.result);
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  };

  return {
    async loadAll() {
      const all = await run<CachedTail[]>("readonly", (s) => s.getAll() as IDBRequest<CachedTail[]>);
      return Array.isArray(all) ? all : [];
    },
    async put(entry) {
      await run("readwrite", (s) => s.put(entry));
    },
    async del(key) {
      await run("readwrite", (s) => s.delete(key));
    },
    async delHost(environmentId) {
      const db = await open();
      if (!db) return;
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readwrite");
          const store = tx.objectStore(STORE_NAME);
          const cursorReq = store.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (!cursor) return;
            const val = cursor.value as Partial<CachedTail> | undefined;
            if (val?.environmentId === environmentId) cursor.delete();
            cursor.continue();
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch {
          resolve();
        }
      });
    },
    async clear() {
      await run("readwrite", (s) => s.clear());
    },
  };
}

export class TranscriptTailCache {
  private readonly entries = new Map<string, CachedTail>();
  private ramBytes = 0;
  private hydrated: Promise<void> | null = null;
  private readonly persistence: TailCachePersistence | null;
  private readonly now: () => number;
  private readonly maxEntries: number;
  private readonly maxRamBytes: number;

  constructor(opts: {
    persistence?: TailCachePersistence | null;
    now?: () => number;
    maxEntries?: number;
    maxRamBytes?: number;
  } = {}) {
    this.persistence = opts.persistence === undefined ? createIndexedDbPersistence() : opts.persistence;
    this.now = opts.now ?? (() => Date.now());
    this.maxEntries = opts.maxEntries ?? TAIL_CACHE_MAX_ENTRIES;
    this.maxRamBytes = opts.maxRamBytes ?? TAIL_CACHE_MAX_RAM_BYTES;
  }

  /** Load persisted tails into RAM once (non-blocking; safe to call multiple times). */
  hydrate(): Promise<void> {
    if (this.hydrated) return this.hydrated;
    if (!this.persistence) {
      this.hydrated = Promise.resolve();
      return this.hydrated;
    }
    const started = this.persistence
      .loadAll()
      .then((loaded) => {
        const now = this.now();
        const fresh: CachedTail[] = [];
        const staleKeys: string[] = [];
        for (const item of loaded) {
          if (validCachedTail(item, now)) {
            fresh.push(item);
          } else {
            const raw = item as unknown as { key?: unknown };
            if (typeof raw?.key === "string") staleKeys.push(raw.key);
          }
        }
        fresh.sort((a, b) => b.savedAt - a.savedAt);
        for (const k of staleKeys) void this.persistence?.del(k).catch(() => undefined);
        // Insert oldest first among kept entries so Map iteration order stays LRU (oldest first, newest last).
        const kept: CachedTail[] = [];
        let bytes = 0;
        for (const item of fresh) {
          if (kept.length >= this.maxEntries) {
            void this.persistence?.del(item.key).catch(() => undefined);
            continue;
          }
          if (bytes + item.bytes > this.maxRamBytes) {
            if (bytes + item.bytes > TAIL_CACHE_MAX_DISK_BYTES) void this.persistence?.del(item.key).catch(() => undefined);
            continue;
          }
          kept.push(item);
          bytes += item.bytes;
        }
        for (let i = kept.length - 1; i >= 0; i--) {
          const item = kept[i];
          // Don't overwrite a fresher entry written in this session while IDB was reading.
          const existing = this.entries.get(item.key);
          if (existing && existing.lastSeq >= item.lastSeq) continue;
          this.setRam(item);
        }
      })
      .catch(() => undefined);
    this.hydrated = started;
    return started;
  }

  has(environmentId: string, sessionId: string): boolean {
    return this.getSync(environmentId, sessionId) !== null;
  }

  /** Synchronous lookup from the in-memory LRU; touches recency and drops expired entries. */
  getSync(environmentId: string, sessionId: string): CachedTail | null {
    const k = keyOf(environmentId, sessionId);
    const entry = this.entries.get(k);
    if (!entry) return null;
    if (this.now() - entry.savedAt > TAIL_CACHE_MAX_AGE_MS) {
      this.deleteRam(k);
      void this.persistence?.del(k).catch(() => undefined);
      return null;
    }
    // Touch LRU order.
    this.entries.delete(k);
    this.entries.set(k, entry);
    return entry;
  }

  /** Store the newest persisted rows of a session in RAM and persist to IndexedDB. */
  put(environmentId: string, sessionId: string, rows: readonly EventRow[], moreBefore: boolean): boolean {
    if (!environmentId || !sessionId || rows.length === 0) return false;
    const trimmed = trimTailRows(rows, moreBefore);
    if (!trimmed) return false;
    const last = trimmed.rows[trimmed.rows.length - 1];
    const k = keyOf(environmentId, sessionId);
    const prev = this.entries.get(k);
    // Avoid redundant writes when we already hold the exact same cursor and row count.
    if (
      prev &&
      prev.lastSeq === last.seq &&
      prev.lastTs === last.ts &&
      prev.rows.length === trimmed.rows.length &&
      prev.moreBefore === trimmed.moreBefore
    ) {
      this.entries.delete(k);
      this.entries.set(k, prev);
      return false;
    }
    const entry: CachedTail = {
      v: TAIL_CACHE_VERSION,
      key: k,
      environmentId,
      sessionId,
      lastSeq: last.seq,
      ...(last.ts !== undefined ? { lastTs: last.ts } : {}),
      moreBefore: trimmed.moreBefore,
      rows: trimmed.rows,
      bytes: trimmed.bytes,
      savedAt: this.now(),
    };
    const evicted = this.setRam(entry);
    void this.persistence?.put(entry).catch(() => undefined);
    for (const oldKey of evicted) void this.persistence?.del(oldKey).catch(() => undefined);
    return true;
  }

  forgetSession(environmentId: string, sessionId: string): void {
    const k = keyOf(environmentId, sessionId);
    this.deleteRam(k);
    void this.persistence?.del(k).catch(() => undefined);
  }

  forgetHost(environmentId: string): void {
    for (const [k, entry] of [...this.entries]) {
      if (entry.environmentId === environmentId) this.deleteRam(k);
    }
    void this.persistence?.delHost(environmentId).catch(() => undefined);
  }

  clear(): void {
    this.entries.clear();
    this.ramBytes = 0;
    this.hydrated = null;
    void this.persistence?.clear().catch(() => undefined);
  }

  /** Diagnostics for tests. */
  size(): number {
    return this.entries.size;
  }

  totalBytes(): number {
    return this.ramBytes;
  }

  private setRam(entry: CachedTail): string[] {
    this.deleteRam(entry.key);
    this.entries.set(entry.key, entry);
    this.ramBytes += entry.bytes;
    const evicted: string[] = [];
    while (this.entries.size > this.maxEntries || (this.entries.size > 1 && this.ramBytes > this.maxRamBytes)) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (!oldest) break;
      this.deleteRam(oldest);
      evicted.push(oldest);
    }
    return evicted;
  }

  private deleteRam(k: string): void {
    const prev = this.entries.get(k);
    if (!prev) return;
    this.entries.delete(k);
    this.ramBytes = Math.max(0, this.ramBytes - prev.bytes);
  }
}

export const transcriptTailCache = new TranscriptTailCache();
