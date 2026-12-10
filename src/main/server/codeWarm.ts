import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { getCompileCacheDir } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * A staged code-only update's main bundle compiled into the compile cache
 * before his Restart, so the launch that runs it reads V8's cached code
 * instead of compiling a new out/ cold (docs/agents/launch-code-caches.md).
 *
 * The compile runs in a utility process at the lowest priority: the packaged
 * app's runAsNode fuse is off, and a utility process has the main process's
 * V8 and flags, so the main process takes its entries (proven with
 * NODE_DEBUG_NATIVE=COMPILE_CACHE: "accepted"). Each file is compiled through
 * Node's own CommonJS loader with a `require` that throws at its first call,
 * so no module's body gets past its first import; Node writes a file's entry
 * right after the compile, so the entry is the one a real load makes, keyed
 * by the path boot.ts will require. Best effort: nothing waits on it and a
 * failure is a log line.
 */

const WARM_SCRIPT = `
const Module = require('node:module')
const { readFileSync } = require('node:fs')
const { dirname } = require('node:path')
try { require('node:os').setPriority(19) } catch {}
const [dir, ...files] = process.argv.slice(2)
Module.enableCompileCache(dir)
const STOP = new Error('stop')
let warmed = 0
for (const file of files) {
  const m = new Module(file, null)
  m.filename = file
  m.paths = Module._nodeModulePaths(dirname(file))
  m.require = () => { throw STOP }
  try { m._compile(readFileSync(file, 'utf8'), file); warmed++ } catch (err) { if (err === STOP) warmed++ }
}
Module.flushCompileCache()
process.stdout.write(String(warmed))
process.exit(0)
`

const WARM_TIMEOUT_MS = 120_000

export interface WarmChild {
  stdout: NodeJS.ReadableStream | null
  on(event: 'exit', fn: (code: number) => void): unknown
  kill(): boolean
}

export interface WarmDeps {
  /** The directory boot.ts enabled (the folder above Node's version-named one), or null when this launch has no cache. */
  cacheDir?: string | null
  fork?: (script: string, args: string[]) => WarmChild
  log?: (line: string) => void
}

/** The cache directory this process enabled, as boot.ts named it, or null. */
export function enabledCacheDir(): string | null {
  const dir = getCompileCacheDir?.()
  return dir ? dirname(dir) : null
}

/** Every .js file of a tree's main bundle (index.js and its chunks), what boot.ts and index.ts require. */
export function mainFiles(out: string): string[] {
  const main = join(out, 'main')
  try {
    return (readdirSync(main, { recursive: true }) as string[]).filter((f) => f.endsWith('.js')).map((f) => join(main, f))
  } catch {
    return []
  }
}

const forkUtility = (script: string, args: string[]): WarmChild => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { utilityProcess } = require('electron') as typeof import('electron')
  return utilityProcess.fork(script, args, { serviceName: 'Docket Code Warm', stdio: 'pipe' }) as unknown as WarmChild
}

/** Compile `out`'s main bundle into the cache in the background. Never throws; returns whether a child started. */
export function warmCodeCache(out: string, deps: WarmDeps = {}): boolean {
  const log = deps.log ?? (() => {})
  try {
    const dir = deps.cacheDir === undefined ? enabledCacheDir() : deps.cacheDir
    const files = mainFiles(out)
    if (!dir || !files.length) return false
    const scratch = mkdtempSync(join(tmpdir(), 'docket-code-warm-'))
    const script = join(scratch, 'warm.cjs')
    writeFileSync(script, WARM_SCRIPT)
    const started = Date.now()
    const child = (deps.fork ?? forkUtility)(script, [dir, ...files])
    let said = ''
    child.stdout?.on('data', (chunk: Buffer) => (said += String(chunk)))
    const timer = setTimeout(() => child.kill(), WARM_TIMEOUT_MS)
    timer.unref?.()
    child.on('exit', (code) => {
      clearTimeout(timer)
      rmSync(scratch, { recursive: true, force: true })
      log(code === 0 ? `compile cache warmed: ${said || 0} of ${files.length} files in ${Date.now() - started} ms` : `compile cache not warmed (exit ${code})`)
    })
    return true
  } catch (err) {
    log(`compile cache not warmed: ${err instanceof Error ? err.message : String(err)}`)
    return false
  }
}
