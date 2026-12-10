import { join } from 'node:path'

/**
 * Node's on-disk compile cache for the main bundle (plan kzTjVxj7h35M). The
 * entry (boot.ts) turns it on before requiring out/main/index.js, so every
 * launch after the first loads V8's cached code instead of compiling the
 * bundle. Pure helpers here; boot.ts does the enabling, compileCachePrune.ts
 * the pruning (index.ts, after boot).
 */

/** Whether this launch uses the cache: a packaged app, a caller that names a
 *  directory (TEMP_CODE_COMPILE_CACHE), or the box's service: headless, a
 *  production build, no dev server. A box build directory never changes once
 *  built, and the service runs `electron .` unpackaged, so without this rule
 *  every deploy, restart and crash restart compiled main from scratch. A plain
 *  dev run matches none of these. */
export function compileCacheWanted(env: NodeJS.ProcessEnv, packaged: boolean): boolean {
  if (packaged || env.TEMP_CODE_COMPILE_CACHE) return true
  return env.TEMP_CODE_HEADLESS === '1' && env.NODE_ENV === 'production' && !env.ELECTRON_RENDERER_URL
}

/** `TEMP_CODE_COMPILE_CACHE` overrides the directory so an isolated copy
 *  (the launch-timing harness) never touches the shared one under $TMPDIR,
 *  which macOS purges after three idle days: one cold compile, then warm.
 *  A headless host keeps it beside its data (`<TEMP_CODE_USER_DATA>/compile-cache`). */
export function compileCacheDir(env: NodeJS.ProcessEnv, tmpdir: string): string {
  if (env.TEMP_CODE_COMPILE_CACHE) return env.TEMP_CODE_COMPILE_CACHE
  if (env.TEMP_CODE_HEADLESS === '1' && env.TEMP_CODE_USER_DATA) return join(env.TEMP_CODE_USER_DATA, 'compile-cache')
  return join(tmpdir, 'temp-code', 'compile-cache')
}

export interface EnableResult {
  status: number
  message?: string
  directory?: string
}

/** The `[boot] compile-cache …` line: the status name, then the directory or
 *  the failure message. `status` is node:module's `constants.compileCacheStatus`. */
export function compileCacheLine(result: EnableResult, status: Record<string, number>): string {
  const name = Object.keys(status).find((k) => status[k] === result.status) ?? String(result.status)
  const tail =
    name === 'FAILED' ? result.message : name === 'DISABLED' ? undefined : result.directory
  return `compile-cache ${name}${tail ? ` ${tail}` : ''}`
}
