import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { HashCache, HashEntry } from './harnessSet'

/**
 * A sync's file hashes kept on disk (`<userData>/memory-sync/hash-cache.json`,
 * `<userData>/harness-sync/hash-cache.json`), so the first walk after a
 * restart reads only the files that changed. On the box a restart cost one
 * memory exchange 2,491 reads and 3.2 s of hashing.
 *
 * An entry is only a claim: the walk trusts it while the file's dev, inode,
 * size and mtime all match (harnessSet.ts `sameFile`). A missing, corrupt or
 * foreign file reads as empty. A file whose mtime is within RACY_MS of the
 * save is left out: a write in the same tick could keep its size and time.
 */

const VERSION = 1
/** More than any one set walks (HARNESS_MAX_ENTRIES is 20,000); past it the file is not written. */
export const MAX_ENTRIES = 50_000
const RACY_MS = 2_000
const SAVE_AFTER_MS = 2_000
const SHA = /^[0-9a-f]{64}$/

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function entryOf(v: unknown): HashEntry | null {
  if (!v || typeof v !== 'object') return null
  const e = v as Record<string, unknown>
  if (!num(e.size) || !num(e.mtimeMs) || !num(e.ino) || !num(e.dev) || typeof e.sha !== 'string' || !SHA.test(e.sha)) return null
  return { size: e.size, mtimeMs: e.mtimeMs, ino: e.ino, dev: e.dev, sha: e.sha, ...(e.native === true ? { native: true } : {}) }
}

export class PersistedHashCache implements HashCache {
  private map = new Map<string, HashEntry>()
  private loading: Promise<void> | null = null
  private timer: NodeJS.Timeout | null = null
  private writing: Promise<void> = Promise.resolve()

  constructor(
    private readonly path: string,
    private readonly opts: { saveAfterMs?: number; now?: () => number; maxEntries?: number } = {}
  ) {}

  /** Read the file once; the walks wait on it. */
  load(): Promise<void> {
    this.loading ??= readFile(this.path, 'utf8').then(
      (text) => {
        const parsed = JSON.parse(text) as { version?: unknown; entries?: unknown }
        if (parsed?.version !== VERSION || !parsed.entries || typeof parsed.entries !== 'object') return
        const loaded = new Map<string, HashEntry>()
        for (const [key, value] of Object.entries(parsed.entries)) {
          const entry = entryOf(value)
          if (entry) loaded.set(key, entry)
        }
        // Anything set before the read finished is newer than the file.
        for (const [key, value] of this.map) loaded.set(key, value)
        this.map = loaded
      },
      () => {}
    ).catch(() => {})
    return this.loading
  }

  get size(): number {
    return this.map.size
  }

  get(key: string): HashEntry | undefined {
    return this.map.get(key)
  }

  set(key: string, value: HashEntry): void {
    this.map.set(key, value)
    this.later()
  }

  delete(key: string): void {
    if (this.map.delete(key)) this.later()
  }

  /** A whole walk's table in place of the last (files no longer walked drop out). */
  replace(next: Map<string, HashEntry>): void {
    this.map = next
    this.later()
  }

  /** A walk that went through `get` and `set`: only the keys it asked about stay. */
  walking(): { cache: HashCache; done(): void } {
    const seen = new Set<string>()
    return {
      cache: {
        get: (key) => (seen.add(key), this.get(key)),
        set: (key, value) => (seen.add(key), this.set(key, value))
      },
      done: () => {
        const next = new Map<string, HashEntry>()
        for (const key of seen) {
          const value = this.map.get(key)
          if (value) next.set(key, value)
        }
        if (next.size !== this.map.size) this.replace(next)
      }
    }
  }

  private later(): void {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.save()
    }, this.opts.saveAfterMs ?? SAVE_AFTER_MS)
    this.timer.unref?.()
  }

  /** Write now: a temp file then a rename, one write at a time. */
  save(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    const run = async (): Promise<void> => {
      if (this.map.size > (this.opts.maxEntries ?? MAX_ENTRIES)) return
      const racy = (this.opts.now ?? Date.now)() - RACY_MS
      const entries: Record<string, HashEntry> = {}
      for (const [key, value] of this.map) if (value.mtimeMs < racy) entries[key] = value
      const tmp = `${this.path}.${process.pid}.tmp`
      try {
        await mkdir(dirname(this.path), { recursive: true, mode: 0o700 })
        await writeFile(tmp, JSON.stringify({ version: VERSION, entries }), { mode: 0o600 })
        await rename(tmp, this.path)
      } catch {
        await rm(tmp, { force: true }).catch(() => {})
      }
    }
    this.writing = this.writing.then(run, run)
    return this.writing
  }

  /** Flush a pending save (on close). */
  close(): Promise<void> {
    return this.timer ? this.save() : this.writing
  }
}
