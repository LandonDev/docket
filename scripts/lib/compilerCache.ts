/**
 * The React Compiler's work, kept on disk between builds
 * (docs/agents/releases.md "The React Compiler's work, kept"). Babel and
 * babel-plugin-react-compiler run over every source file of the renderer, and
 * give the same text for the same file each time: here each file's result is kept
 * under a key of everything that text comes from, and a build runs Babel only
 * for the files whose key it has not seen.
 *
 * A build is still whole: Vite reads, resolves, tree-shakes, chunks and
 * minifies every module. Only Babel's answer for one file is reused, and only
 * when its key is the same and its bytes still have the digest they were
 * written with. Anything else (no entry, a cut or changed one, a folder that
 * cannot be written) runs Babel as before.
 *
 * The folder is the user's own cache folder, never the tree: a release and a
 * deploy build a fresh clone each time, and would find nothing there.
 */
import { createHash } from 'node:crypto'
import { chmodSync, fstatSync, futimesSync, closeSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative } from 'node:path'
import type { Plugin, PluginOption } from 'vite'

/** `0` turns the cache off; a path puts it there. Unset, it is on, in the user's cache folder. */
export const COMPILER_CACHE_ENV = 'TEMP_CODE_COMPILER_CACHE'

/** Moves every key: raise it when what an entry holds changes. */
const FORMAT = 1

/** The cache's bound: one tree's entries are 54 MB (2026-12-24). */
export const CACHE_MAX_BYTES = 512 * 1024 * 1024

/** An entry no build has read for this long is removed. */
export const CACHE_MAX_AGE_MS = 14 * 24 * 3_600_000

/** A read marks its entry as used at most this often, so a warm build writes almost nothing. */
const TOUCH_MS = 24 * 3_600_000

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')

/** Where the cache is, or null when it is off. */
export function compilerCacheDir(env: Readonly<Record<string, string | undefined>> = process.env, platform: NodeJS.Platform = process.platform, home: string = homedir()): string | null {
  const asked = env[COMPILER_CACHE_ENV]?.trim()
  if (asked === '0' || asked === 'off' || asked === 'false') return null
  if (asked && isAbsolute(asked)) return asked
  const base = platform === 'darwin' ? join(home, 'Library/Caches') : platform === 'win32' ? env.LOCALAPPDATA || join(home, 'AppData/Local') : env.XDG_CACHE_HOME || join(home, '.cache')
  return join(base, 'docket-react-compiler')
}

/**
 * What Babel runs with: the bytes of the packages that decide its output
 * here, and the version of every package they load, as installed. A package
 * that cannot be found throws: a key that leaves one out could match a result
 * another version gave.
 */
export function toolsKey(root: string, tools: readonly string[] = ['@vitejs/plugin-react', '@babel/core', 'babel-plugin-react-compiler']): string {
  const lines = new Set<string>()
  const seen = new Set<string>()
  const visit = (name: string, from: string, optional: boolean): void => {
    const file = packageJson(name, from)
    if (!file) {
      if (optional) return
      throw new Error(`${name} is not installed`)
    }
    if (seen.has(file)) return
    seen.add(file)
    const pkg = JSON.parse(readFileSync(file, 'utf8')) as { version?: string; dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> }
    lines.add(`${name} ${pkg.version ?? ''}`)
    for (const dep of Object.keys(pkg.dependencies ?? {})) visit(dep, dirname(file), dep in (pkg.optionalDependencies ?? {}))
  }
  const require = createRequire(join(root, 'package.json'))
  for (const name of tools) {
    visit(name, root, false)
    lines.add(`${name} ${sha256(readFileSync(require.resolve(name)))}`)
  }
  return sha256([...lines].sort().join('\n'))
}

/** A package's package.json as node finds it from a folder, by its real path. */
function packageJson(name: string, from: string): string | null {
  for (let dir = from; ; dir = dirname(dir)) {
    try {
      return realpathSync(join(dir, 'node_modules', name, 'package.json'))
    } catch {
      if (dirname(dir) === dir) return null
    }
  }
}

export interface Compiled {
  code: string
  /** Babel's source map, its source left out: the reader has the file's path and text. */
  map: Record<string, unknown> | null
}

/** One file's key: its text, its path from the root, and what Babel runs with. */
export function entryKey(settings: string, path: string, code: string): string {
  return sha256(`${FORMAT}\n${settings}\n${path}\n${code}`)
}

const entryFile = (dir: string, key: string): string => join(dir, key.slice(0, 2), key.slice(2))

/** The entry for a key, or null when there is none whole. */
export function readEntry(dir: string, key: string, now: number = Date.now()): Compiled | null {
  let fd: number
  try {
    fd = openSync(entryFile(dir, key), 'r')
  } catch {
    return null
  }
  try {
    const text = readFileSync(fd, 'utf8')
    // "<digest>\n<json>": an entry cut short, or changed since, does not have its digest.
    const at = text.indexOf('\n')
    const body = text.slice(at + 1)
    if (at < 0 || sha256(body) !== text.slice(0, at)) return null
    if (now - fstatSync(fd).mtimeMs > TOUCH_MS) {
      try {
        futimesSync(fd, now / 1000, now / 1000)
      } catch {
        /* another user's entry, or a read-only folder: it is read all the same */
      }
    }
    return JSON.parse(body) as Compiled
  } catch {
    return null
  } finally {
    closeSync(fd)
  }
}

let wrote = 0

/** Keeps an entry: written beside its place and renamed in, so a reader, or another build writing the same one, never sees half. */
export function writeEntry(dir: string, key: string, entry: Compiled): boolean {
  const file = entryFile(dir, key)
  const tmp = `${file}.${process.pid}.${wrote++}.tmp`
  try {
    const body = JSON.stringify(entry)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(tmp, `${sha256(body)}\n${body}`, { mode: 0o600 })
    renameSync(tmp, file)
    return true
  } catch {
    rmSync(tmp, { force: true })
    return false
  }
}

/** Removes what no build has read for `maxAge`, then the longest unread until the rest fit `maxBytes`. A build reading one finds nothing and runs Babel. */
export function pruneCache(dir: string, maxBytes: number = CACHE_MAX_BYTES, maxAge: number = CACHE_MAX_AGE_MS, now: number = Date.now()): number {
  const entries: { file: string; at: number; bytes: number }[] = []
  for (const shard of names(dir)) {
    if (!/^[0-9a-f]{2}$/.test(shard)) continue
    for (const name of names(join(dir, shard))) {
      const file = join(dir, shard, name)
      try {
        const stat = statSync(file)
        // A writer that died left its .tmp: gone after an hour.
        entries.push({ file, at: name.endsWith('.tmp') ? stat.mtimeMs - maxAge + 3_600_000 : stat.mtimeMs, bytes: stat.size })
      } catch {
        /* another build removed it */
      }
    }
  }
  entries.sort((a, b) => b.at - a.at)
  let held = 0
  let removed = 0
  for (const e of entries) {
    held += e.bytes
    if (now - e.at <= maxAge && held <= maxBytes) continue
    rmSync(e.file, { force: true })
    removed++
  }
  return removed
}

const names = (dir: string): string[] => {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

type Handler = (this: unknown, code: string, id: string, options?: { ssr?: boolean }) => Promise<{ code: string; map?: unknown } | undefined | void>

/**
 * `react()`'s plugins with Babel's step reading and filling the cache, in a
 * build; the dev server runs as before. `babel` is what react() was given: it
 * is part of every key.
 */
export function keptCompiler(plugins: PluginOption[], babel: unknown, root: string, dir: string | null = compilerCacheDir()): PluginOption[] {
  const step = plugins.flat().find((p): p is Plugin => !!p && typeof p === 'object' && 'name' in p && p.name === 'vite:react-babel')
  const transform = step?.transform as { handler?: Handler } | undefined
  if (!dir || !transform || typeof transform.handler !== 'function') return plugins
  const run = transform.handler
  let settings: string | null = null
  let added = 0
  transform.handler = async function (code, id, options) {
    // A query asks for something else than the file's own module; a path with a line break could be read as part of the text.
    const path = relative(root, id).split('\\').join('/')
    if (settings === null || /[?#\n\0]/.test(id) || path.startsWith('..') || isAbsolute(path)) return run.call(this, code, id, options)
    const key = entryKey(`${settings} ssr=${options?.ssr === true}`, path, code)
    const kept = readEntry(dir, key)
    if (kept) return { code: kept.code, map: kept.map && { ...kept.map, sources: [id], sourcesContent: [code] } }
    const result = await run.call(this, code, id, options)
    const entry = result && entryOf(result, id, code)
    if (entry && writeEntry(dir, key, entry)) added++
    return result
  }
  const keeper: Plugin = {
    name: 'temp-code-compiler-cache',
    apply: 'build',
    configResolved(config) {
      try {
        // The compiler leaves out files whose path names node_modules, wherever the tree itself lies.
        settings = JSON.stringify({ tools: toolsKey(root), babel, mode: config.mode, production: config.isProduction, env: [process.env.BABEL_ENV ?? null, process.env.NODE_ENV ?? null], node: process.versions.node, underModules: root.includes('node_modules') })
        mkdirSync(dir, { recursive: true })
        chmodSync(dir, 0o700)
      } catch {
        settings = null
      }
    },
    closeBundle() {
      if (added) pruneCache(dir)
      added = 0
    }
  }
  return [...plugins, keeper]
}

/** What is kept of Babel's result, or null when its map names more than the file itself. */
function entryOf(result: { code: string; map?: unknown }, id: string, code: string): Compiled | null {
  if (!result.map) return { code: result.code, map: null }
  const { sources, sourcesContent, ...map } = result.map as { sources?: string[]; sourcesContent?: string[] }
  if (sources?.length !== 1 || sources[0] !== id || sourcesContent?.length !== 1 || sourcesContent[0] !== code) return null
  return { code: result.code, map }
}
