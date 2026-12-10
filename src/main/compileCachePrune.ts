import { readdirSync, rmSync, rmdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** An entry untouched this long is dropped: Node rewrites an entry only when its source changes, so one build's
 *  entries stay as old as the build, and a dropped one costs a single cold compile at the next launch. */
export const COMPILE_CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60_000

/**
 * Drop compile-cache files older than `maxAgeMs`, and folders left empty. The cache keys entries by file path and
 * content, so every box deploy (a new build folder) adds a set and none is ever replaced; this keeps the folder to
 * the builds of the last two weeks. Runs in index.ts after boot, never in boot.ts: boot.ts shares no module with
 * index.ts. Returns the number of files removed; a failure removes what it can and never throws.
 */
export function pruneCompileCache(dir: string, now = Date.now(), maxAgeMs = COMPILE_CACHE_MAX_AGE_MS): number {
  let removed = 0
  const walk = (at: string, top: boolean): boolean => {
    let names: string[]
    try {
      names = readdirSync(at)
    } catch {
      return false
    }
    let left = names.length
    for (const name of names) {
      const path = join(at, name)
      try {
        const st = statSync(path)
        if (st.isDirectory()) {
          if (walk(path, false)) left--
        } else if (now - st.mtimeMs > maxAgeMs) {
          rmSync(path, { force: true })
          removed++
          left--
        }
      } catch {
        // a file Node is writing, or one gone already: leave it
      }
    }
    if (top || left > 0) return false
    try {
      rmdirSync(at)
      return true
    } catch {
      return false
    }
  }
  walk(dir, true)
  return removed
}
