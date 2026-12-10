import { flushCompileCache, getCompileCacheDir } from 'node:module'
import { dirname } from 'node:path'

/**
 * Node's compile cache in the utility processes (gateway, exec broker, add-on host, Work service). boot.ts turns it
 * on for main alone, so each of them compiled its bundle and chunks again at every launch, warm or cold (~400 ms of
 * V8 on the Windows rig, 2026-12-10). Main hands its folder over in the fork's environment: Node reads
 * NODE_COMPILE_CACHE as the process starts, before the entry and its chunks compile, which a call in the entry
 * could not do (its requires run first). It is main's own folder, one level above the per-version directory
 * `getCompileCacheDir()` names, so the children land in the same versioned set that pruneCompileCache keeps.
 */

/** The fork's environment: main's, plus its compile-cache folder when main has one. */
export function utilityEnv(env: NodeJS.ProcessEnv = process.env, dir: string | undefined = getCompileCacheDir()): NodeJS.ProcessEnv {
  const out = { ...env }
  delete out.NODE_COMPILE_CACHE
  if (dir) out.NODE_COMPILE_CACHE = dirname(dir)
  return out
}

/** How long a utility process runs before it writes what it compiled: its boot has settled by then (index.ts flushes main's at 10 s too). */
export const UTILITY_FLUSH_AFTER_MS = 10_000

/**
 * In the utility process: the variable leaves its environment, so the git, MCP servers and harnesses it starts do
 * not write into the app's cache, and what it compiled is written once its boot has settled. Electron ends these
 * processes with the app, where Node's own write at exit may never run.
 */
export function keepUtilityCompileCache(
  env: NodeJS.ProcessEnv = process.env,
  flush: () => void = flushCompileCache,
  after: number = UTILITY_FLUSH_AFTER_MS
): void {
  if (!env.NODE_COMPILE_CACHE) return
  delete env.NODE_COMPILE_CACHE
  setTimeout(() => {
    try {
      flush()
    } catch {
      // a speedup, never a fault
    }
  }, after).unref?.()
}
