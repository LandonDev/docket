/**
 * The build in parts (docs/agents/build-cache.md). `electron-vite build`
 * makes main, preload and the renderer one after another, every time, and a
 * proof of one changed renderer file waited for all three. Here each part
 * has a key: a hash of every file of the tree the part can read, of the
 * packages installed, and of the environment the build reads. A part whose
 * key is the one its files under `out/` were built from is kept; one that
 * another worktree built from the same key is copied in; only the rest is
 * built (scripts/build-changed.ts).
 *
 * A key names what a part does NOT read (`PART_BLIND`), never what it does,
 * so a new folder is part of every key until someone says otherwise. The
 * build writes down every file it read (`partSources`), and a part that read
 * a file its key leaves out is not kept (`strayReads`).
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { codeBase } from './codeBase'

export const BUILD_PARTS = ['main', 'preload', 'renderer'] as const
export type BuildPart = (typeof BUILD_PARTS)[number]

/** A comma list of the parts electron.vite.config.ts builds; unset, all three. */
export const PARTS_ENV = 'TEMP_CODE_BUILD_PARTS'

/** A folder the build writes each part's read files to; unset, it writes none. */
export const SOURCES_ENV = 'TEMP_CODE_BUILD_SOURCES'

/** What each part writes under out/. The hosted pages are built from the renderer's sources once its bundle is written. */
export const PART_OUTPUTS: Record<BuildPart, readonly string[]> = {
  main: ['main'],
  preload: ['preload'],
  renderer: ['renderer', 'hosted', 'bundle-map.json']
}

/** Folders no part of the build reads. */
const NO_BUILD = ['docs/', 'ios/', 'infra/', '.github/'] as const

/** What a part's key leaves out: folders, as path prefixes. */
export const PART_BLIND: Record<BuildPart, readonly string[]> = {
  main: [...NO_BUILD, 'src/renderer/', 'src/hosted/', 'src/preload/'],
  preload: [...NO_BUILD, 'src/renderer/', 'src/hosted/', 'src/main/'],
  renderer: [...NO_BUILD, 'src/main/', 'src/preload/', 'native/']
}

/** A build's store keeps this many of each part: main is about 120 MB with its source maps, the renderer 95 MB. */
export const STORE_KEPT = 3

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')

/**
 * True when `path` (from the tree's root, with `/`) is outside a part's key.
 * A test file is outside main's and preload's: Rollup reads what is imported
 * and nothing else. It stays in the renderer's, where Tailwind reads every
 * file under the root for class names.
 */
export function isBlind(part: BuildPart, path: string): boolean {
  if (!path.includes('/') && path.endsWith('.md')) return true
  if (PART_BLIND[part].some((prefix) => path.startsWith(prefix))) return true
  return part !== 'renderer' && /\.test\.tsx?$/.test(path)
}

/**
 * The parts the environment asks for, or null for all. Throws on a name that
 * is no part, and on a part list with no build:changed running: the list
 * holds only while `TEMP_CODE_BUILD_SOURCES` names a folder that exists, and
 * build:changed makes that folder for its build and removes it after. So a
 * `TEMP_CODE_BUILD_PARTS` left in a shell fails a gate, release, publish or
 * packaging build loudly instead of making it partial.
 */
export function partsAsked(env: Readonly<Record<string, string | undefined>>, exists: (path: string) => boolean = existsSync): BuildPart[] | null {
  const raw = env[PARTS_ENV]?.trim()
  if (!raw) return null
  const names = raw.split(',').map((n) => n.trim()).filter(Boolean)
  const unknown = names.filter((n) => !(BUILD_PARTS as readonly string[]).includes(n))
  if (unknown.length) throw new Error(`${PARTS_ENV} names ${unknown.join(', ')}: the parts are ${BUILD_PARTS.join(', ')}`)
  const sources = env[SOURCES_ENV]?.trim()
  if (!sources || !exists(sources)) {
    throw new Error(`${PARTS_ENV}=${raw} is set, but no build:changed is running (${SOURCES_ENV} names no folder). A build of some parts alone is build:changed's; unset ${PARTS_ENV} for a whole build.`)
  }
  return BUILD_PARTS.filter((p) => names.includes(p))
}

/** The variables of a build in parts: a gate, release or publish build clears them, so it is always whole. */
export const PART_ENV_NAMES = [PARTS_ENV, SOURCES_ENV] as const

/** A config with only the asked parts left in. */
export function onlyParts<T extends Partial<Record<BuildPart, unknown>>>(config: T, parts: readonly BuildPart[] | null): T {
  if (!parts) return config
  const out = { ...config }
  for (const part of BUILD_PARTS) if (!parts.includes(part)) delete out[part]
  return out
}

// ------------------------------------------------------------------ the key

const git = (root: string, args: string[], input?: string): string =>
  execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...(input !== undefined ? { input } : {}), stdio: ['pipe', 'pipe', 'ignore'] })

/**
 * Every file of the tree as it is on disk, each with an id of its bytes: the
 * index's blob id for a clean file, the file's own hash for an edited or
 * untracked one, `deleted` for one that is gone. Ignored files are not in it.
 */
export function treeFiles(root: string): Map<string, string> {
  const files = new Map<string, string>()
  for (const entry of git(root, ['ls-files', '-s', '-z']).split('\0')) {
    if (!entry) continue
    // "<mode> <sha> <stage>\t<path>"
    const tab = entry.indexOf('\t')
    const [mode, sha] = entry.slice(0, tab).split(' ')
    files.set(entry.slice(tab + 1), `${mode} ${sha}`)
  }
  const dirty: string[] = []
  const status = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).split('\0')
  for (let i = 0; i < status.length; i++) {
    const entry = status[i]
    if (!entry) continue
    dirty.push(entry.slice(3))
    // A rename names its old path next: that one is gone.
    if (entry[0] === 'R' || entry[0] === 'C') {
      const old = status[++i]
      if (old && entry[0] === 'R') files.set(old, 'deleted')
    }
  }
  const modes = new Map<string, string>()
  const present = dirty.filter((path) => {
    try {
      const stat = statSync(join(root, path))
      if (stat.isFile()) {
        // As the index would hold it once added, so an edit reads the same before and after its commit.
        modes.set(path, stat.mode & 0o111 ? '100755' : '100644')
        return true
      }
    } catch {
      files.set(path, 'deleted')
      return false
    }
    // A folder: a nested checkout git does not look into.
    files.delete(path)
    return false
  })
  if (present.length) {
    const ids = git(root, ['hash-object', '--stdin-paths'], present.join('\n') + '\n').split('\n')
    present.forEach((path, i) => files.set(path, `${modes.get(path)} ${ids[i]}`))
  }
  return files
}

export interface Locked {
  /** A version, or the spec with its commit for a git pin. */
  resolved: string
  /** For some platforms only (`os`, `cpu`, `libc`): bun leaves it out elsewhere. */
  platform: boolean
}

/**
 * Every package bun.lock places, by its folder under node_modules (`react`, `@scope/pkg`, `a/node_modules/b` for one
 * nested under another), each with what it resolves to.
 */
export function lockedPackages(lock: string): Map<string, Locked> {
  const out = new Map<string, Locked>()
  const at = lock.indexOf('"packages": {')
  if (at < 0) return out
  for (const m of lock.slice(at).matchAll(/^ {4}"([^"]+)": \["([^"]+)"(.*)$/gm)) {
    const [, key, resolved, rest] = m
    // "a/b" is b under a; a scope and its name are one package.
    const names: string[] = []
    const parts = key.split('/')
    for (let i = 0; i < parts.length; i++) names.push(parts[i].startsWith('@') && i + 1 < parts.length ? `${parts[i]}/${parts[++i]}` : parts[i])
    const spec = resolved.slice(resolved.indexOf('@', 1) + 1)
    out.set(names.join('/node_modules/'), {
      // An alias ("npm:other@1.2.3") installs that version.
      resolved: spec.startsWith('npm:') ? spec.slice(spec.lastIndexOf('@') + 1) : spec,
      platform: /"(?:os|cpu|libc)":/.test(rest)
    })
  }
  return out
}

/** What node_modules holds of a package: its version, and bun's tag for a git pin. Null when it is not there. */
export function installedPackage(modules: string, name: string): { version: string; tag: string | null } | null {
  try {
    const version = (JSON.parse(readFileSync(join(modules, name, 'package.json'), 'utf8')) as { version?: unknown }).version
    let tag: string | null = null
    try {
      tag = readFileSync(join(modules, name, '.bun-tag'), 'utf8').trim() || null
    } catch {
      /* a registry package has none */
    }
    return { version: typeof version === 'string' ? version : '', tag }
  } catch {
    return null
  }
}

/** True when what is installed is what the lock resolved to. A git pin is told by bun's tag, which holds the commit. */
function sameAsLocked(resolved: string, installed: { version: string; tag: string | null }): boolean {
  const commit = /#([0-9a-f]{7,40})$/.exec(resolved)?.[1]
  if (commit) return !!installed.tag && (installed.tag === commit || installed.tag.endsWith(`-${commit}`) || installed.tag.startsWith(commit) || commit.startsWith(installed.tag))
  return installed.version === resolved
}

export interface Drift {
  /** The package's folder under node_modules. */
  place: string
  words: string
}

/**
 * The packages a node_modules holds otherwise than the lock names them.
 * Empty when it is in step. A package of another platform is locked and
 * never installed, and so is everything under a package that is not there.
 */
export function lockDrift(lock: string, modules: string): Drift[] {
  const drift: Drift[] = []
  const locked = lockedPackages(lock)
  for (const [place, { resolved, platform }] of locked) {
    const installed = installedPackage(modules, place)
    const wanted = resolved.replace(/^.*#/, '')
    if (!installed) {
      const under = place.lastIndexOf('/node_modules/')
      if (platform || (under > 0 && !existsSync(join(modules, place.slice(0, under))))) continue
      drift.push({ place, words: `${place}: not installed, ${wanted} in bun.lock` })
    } else if (!sameAsLocked(resolved, installed)) drift.push({ place, words: `${place}: ${installed.tag ?? installed.version} installed, ${wanted} in bun.lock` })
  }
  return drift
}

/** One hash of what is installed: every package the lock names, as node_modules holds it. */
export function installedKey(lock: string, modules: string): string {
  const lines: string[] = []
  for (const name of lockedPackages(lock).keys()) {
    const installed = installedPackage(modules, name)
    lines.push(`${name} ${installed ? `${installed.version} ${installed.tag ?? ''}` : 'absent'}`)
  }
  return sha256(lines.join('\n'))
}

/** Vite reads these from the root into `import.meta.env`; git ignores them. */
const ENV_FILES = ['.env', '.env.local', '.env.production', '.env.production.local'] as const

/** What a build reads that is no file of the tree: the packages installed, the platform, node, and the variables the config reads. */
export function buildSurroundings(root: string, env: Readonly<Record<string, string | undefined>> = process.env): string {
  const read = (path: string): string | null => {
    try {
      return readFileSync(join(root, path), 'utf8')
    } catch {
      return null
    }
  }
  return JSON.stringify({
    v: 1,
    installed: installedKey(read('bun.lock') ?? '', join(root, 'node_modules')),
    platform: process.platform,
    arch: process.arch,
    node: process.versions.node,
    mode: env.NODE_ENV ?? null,
    profile: env.TEMP_CODE_PROFILE === '1',
    native: env.TEMP_CODE_REQUIRE_NATIVE === '1',
    envFiles: ENV_FILES.map((file) => {
      const text = read(file)
      return text === null ? null : sha256(text)
    })
  })
}

/** A part's key: every file of the tree the part can read, and the build's surroundings. */
export function partKey(part: BuildPart, files: ReadonlyMap<string, string>, surroundings: string): string {
  const h = createHash('sha256')
  h.update(`${part}\n${surroundings}\n`)
  for (const path of [...files.keys()].sort()) if (!isBlind(part, path)) h.update(`${files.get(path)} ${path}\n`)
  return h.digest('hex')
}

/** The paths whose bytes differ between two readings of the tree, for the parts that read them. */
export function changedFor(part: BuildPart, before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
  const paths = new Set([...before.keys(), ...after.keys()])
  return [...paths].filter((path) => !isBlind(part, path) && before.get(path) !== after.get(path)).sort()
}

// ------------------------------------------------------- what a build read

let wrote = 0

/**
 * Writes every file a build read (its modules, and what its plugins said
 * they read) to the folder `TEMP_CODE_BUILD_SOURCES` names, one file a
 * build. Without the variable it does nothing.
 */
export function partSources(part: BuildPart, dir: string | undefined = process.env[SOURCES_ENV]): Plugin {
  return {
    name: 'temp-code-part-sources',
    apply: 'build',
    buildEnd() {
      if (!dir) return
      const ids = new Set<string>([...this.getModuleIds(), ...this.getWatchFiles()])
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, `${part}.${process.pid}.${wrote++}.json`), JSON.stringify([...ids]))
    }
  }
}

/** Every file the builds of a part wrote down under `dir`. */
export function readSources(dir: string, part: BuildPart): string[] {
  const ids = new Set<string>()
  let names: string[] = []
  try {
    names = readdirSync(dir)
  } catch {
    /* the build wrote none */
  }
  for (const name of names) {
    if (!name.startsWith(`${part}.`) || !name.endsWith('.json')) continue
    for (const id of JSON.parse(readFileSync(join(dir, name), 'utf8')) as string[]) ids.add(id)
  }
  return [...ids]
}

/**
 * The files a part read that its key does not hold: one its key is blind to,
 * one outside the tree, or one git ignores. A part with any is not kept: its
 * key would stay the same when that file changed.
 */
export function strayReads(part: BuildPart, ids: readonly string[], root: string, files: ReadonlyMap<string, string>): string[] {
  const stray = new Set<string>()
  const base = realOr(root)
  for (const id of ids) {
    // "\0virtual", "electron", "node:fs": no file. A query names how a file is read, not which.
    if (id.startsWith('\0') || !isAbsolute(id)) continue
    const path = id.replace(/[?#].*$/, '')
    if (slashed(path).includes('/node_modules/')) continue
    const rel = slashed(relative(base, realOr(path)))
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) stray.add(path)
    else if (isBlind(part, rel)) stray.add(rel)
    else if (!files.has(rel) && !isFolder(path)) stray.add(rel)
  }
  return [...stray].sort()
}

/**
 * The package files a part read, each with the hash of its bytes, by its path
 * under the folder's node_modules (or its own path when it lies elsewhere).
 * A part's key holds a package by its version and bun's tag alone, and a
 * package can change in place with neither moving (a core rsynced over
 * node_modules/aliax-core): these hashes catch that.
 */
export type PackageReads = Record<string, string>

const hashOr = (path: string): string => {
  try {
    return sha256(readFileSync(path))
  } catch {
    return 'missing'
  }
}

export function packageReads(ids: readonly string[], root: string): PackageReads {
  const modules = realOr(join(root, 'node_modules'))
  const reads: PackageReads = {}
  for (const id of ids) {
    if (id.startsWith('\0') || !isAbsolute(id)) continue
    const path = realOr(id.replace(/[?#].*$/, ''))
    const name = packageFileName(path, modules)
    if (name === null || isFolder(path)) continue
    reads[name] = hashOr(path)
  }
  return reads
}

/** A path with `/` between its parts, whatever the platform wrote: Windows' realpath gives `C:\\…\\node_modules\\…`. */
export const slashed = (path: string): string => path.split('\\').join('/')

/**
 * A package file's name in a part's reads: its path under the folder's
 * node_modules, with `/`, or its own path (with `/`) when it lies elsewhere.
 * Null for a file under no node_modules. `paths` is the platform's path
 * module (tests pass `path.win32`).
 */
export function packageFileName(file: string, modules: string, paths: Pick<typeof import('node:path'), 'relative' | 'isAbsolute'> = { relative, isAbsolute }): string | null {
  const whole = slashed(file)
  if (!whole.includes('/node_modules/')) return null
  const rel = slashed(paths.relative(modules, file))
  return rel && !rel.startsWith('..') && !paths.isAbsolute(rel) ? rel : whole
}

/**
 * The parts that bundle packages and so always read some: main (aliax-core,
 * work-kit, @muse-code/sdk) and the renderer. Preload keeps every package
 * external and reads none. A record of one of these with no package reads
 * comes from a reading that failed (a path form not understood), so it is
 * never current, never stored and never taken.
 */
export const PACKAGE_PARTS: ReadonlySet<BuildPart> = new Set<BuildPart>(['main', 'renderer'])

/** True when `reads` can stand for what the part read: present, and not empty for a part that bundles packages. */
export function readsWhole(part: BuildPart, reads: PackageReads | null | undefined): reads is PackageReads {
  return !!reads && (!PACKAGE_PARTS.has(part) || Object.keys(reads).length > 0)
}

/** The package files of `reads` that are not as they were in this folder's node_modules now: empty when all are. */
export function packagesMoved(reads: PackageReads, root: string): string[] {
  const modules = realOr(join(root, 'node_modules'))
  return Object.keys(reads)
    .filter((name) => hashOr(isAbsolute(name) ? name : join(modules, name)) !== reads[name])
    .sort()
}

/** The packages a part read that node_modules holds otherwise than bun.lock names (lockDrift's places). */
export function readsOffLock(reads: PackageReads, drift: readonly Drift[]): string[] {
  const names = Object.keys(reads)
  return drift.filter((d) => names.some((name) => name.startsWith(`${d.place}/`))).map((d) => d.place)
}

function realOr(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

// ------------------------------------------------------- a part's outputs

/** The commit a build was made from, and whether its tracked files matched it (out/bundle-map.json's `head`). */
export function buildHead(root: string = resolve('.')): { sha: string | null; clean: boolean } {
  try {
    const sha = git(root, ['rev-parse', 'HEAD']).trim()
    const dirty = git(root, ['status', '--porcelain', '--untracked-files=no']).trim()
    return { sha, clean: dirty === '' }
  } catch {
    return { sha: null, clean: false }
  }
}

/** out/bundle-map.json's text, as the build writes it. */
/**
 * out/bundle-map.json's text, as the build writes it. Its chunks go in name
 * order: Rollup emits assets in the order their reads finish, so two builds
 * of one tree listed them in two orders (2026-12-19) and the file differed.
 */
export const bundleMapText = (chunks: unknown, head: { sha: string | null; clean: boolean }): string => JSON.stringify({ chunks: byName(chunks), head }, null, 1)

/**
 * A module's name in the bundle map: its path from the tree's root, and a
 * package's from its `node_modules/`. A worktree that links the main
 * checkout's node_modules reads packages at that checkout's absolute path,
 * one with its own at `node_modules/`, so the map would name the same module
 * two ways and differ from folder to folder (2026-12-19).
 */
export function moduleName(id: string, root: string): string {
  // Rollup's helper modules wrap a path ("\0/abs/x.js?commonjs-module"): the same rule inside the wrapper.
  if (id.startsWith('\0')) return `\0${moduleName(id.slice(1), root)}`
  const own = id.startsWith(`${root}/`) ? id.slice(root.length + 1) : id
  if (!own.startsWith('/')) return own
  const at = own.indexOf('/node_modules/')
  return at >= 0 ? own.slice(at + 1) : own
}

function byName(chunks: unknown): unknown {
  if (!chunks || typeof chunks !== 'object' || Array.isArray(chunks)) return chunks
  const record = chunks as Record<string, unknown>
  return Object.fromEntries(Object.keys(record).sort().map((name) => [name, record[name]]))
}

/** Writes out/code-base.json for the tree at `root`, as the main build does; a tree with no stamp gets none. */
export function writeCodeBase(root: string): void {
  const base = codeBase(root)
  mkdirSync(join(root, 'out'), { recursive: true })
  if (base) writeFileSync(join(root, 'out/code-base.json'), JSON.stringify({ v: 1, ...base }, null, 1) + '\n')
  else rmSync(join(root, 'out/code-base.json'), { force: true })
}

/** Names HEAD in a kept out/bundle-map.json, as a build at this commit would. */
export function restampBundleMap(root: string): void {
  const file = join(root, 'out/bundle-map.json')
  const map = JSON.parse(readFileSync(file, 'utf8')) as { chunks: unknown }
  const text = bundleMapText(map.chunks, buildHead(root))
  if (text !== readFileSync(file, 'utf8')) writeFileSync(file, text)
}

/** A file's hash for a manifest. The bundle map is read without its `head`, which names the commit and not the bundle. */
function fileHash(path: string, rel: string): string {
  if (rel === 'bundle-map.json') {
    try {
      return sha256(JSON.stringify(byName((JSON.parse(readFileSync(path, 'utf8')) as { chunks: unknown }).chunks)))
    } catch {
      /* not a bundle map: its bytes */
    }
  }
  return sha256(readFileSync(path))
}

/** Every file a part has under `outDir`, each with its hash. */
export function partManifest(outDir: string, part: BuildPart): Record<string, string> {
  const manifest: Record<string, string> = {}
  const walk = (rel: string): void => {
    const at = join(outDir, rel)
    let stat
    try {
      stat = statSync(at)
    } catch {
      return
    }
    if (stat.isDirectory()) for (const name of readdirSync(at).sort()) walk(`${rel}/${name}`)
    else manifest[rel] = fileHash(at, rel)
  }
  for (const output of PART_OUTPUTS[part]) walk(output)
  return manifest
}

export function sameManifest(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a)
  return keys.length > 0 && keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k])
}

// ------------------------------------------------------ a checkout's record

export interface PartRecord {
  key: string
  files: Record<string, string>
  /** Every package file the part read, with its hash. A record without it is never current. */
  reads?: PackageReads
  at: number
}
export type PartsRecord = Partial<Record<BuildPart, PartRecord>>

/** What this checkout's out/ was last built from, kept in its own git dir. */
export const recordFileOf = (gitDir: string): string => join(gitDir, 'temp-code-build', 'parts.json')

export function readRecord(file: string): PartsRecord {
  try {
    const record = JSON.parse(readFileSync(file, 'utf8')) as PartsRecord
    return record && typeof record === 'object' ? record : {}
  } catch {
    return {}
  }
}

export function writeRecord(file: string, record: PartsRecord): void {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(record, null, 1) + '\n')
  renameSync(tmp, file)
}

/**
 * True when the part's files under out/ are the ones built from `key` and
 * from the package files as they are now: the record says so, every file
 * still has its hash, and so does every package file the part read.
 */
export function partIsCurrent(outDir: string, part: BuildPart, key: string, record: PartsRecord, root: string): boolean {
  const kept = record[part]
  return !!kept && kept.key === key && readsWhole(part, kept.reads) && sameManifest(kept.files, partManifest(outDir, part)) && packagesMoved(kept.reads, root).length === 0
}

// ------------------------------------------------------------- the store

/**
 * The parts whose files name the folder they were built in. Main's source
 * map holds electron-vite's placeholder for an imported resource
 * (`?asset`), a hash of the file's absolute path, so a main built in another
 * worktree differs from this one's in index.js.map though index.js is the
 * same (2026-12-19). Such a part is shared only with the folder that built it.
 */
export const FOLDER_BOUND: ReadonlySet<BuildPart> = new Set<BuildPart>(['main'])

/** The key a part is stored under: its key, and for a folder-bound part the folder too. */
export function storeKey(part: BuildPart, key: string, root: string): string {
  return FOLDER_BOUND.has(part) ? sha256(`${key}\n${realOr(root)}`) : key
}

/** The repo's built parts, beside every worktree's own git dir: `<part>/<key>/` holds what the part writes under out/. */
export const storeDirOf = (commonDir: string): string => join(commonDir, 'temp-code-build-store')

const readsOf = (dir: string): PackageReads | null => {
  try {
    const reads = JSON.parse(readFileSync(join(dir, 'reads.json'), 'utf8')) as PackageReads
    return reads && typeof reads === 'object' ? reads : null
  } catch {
    return null
  }
}
const sameReads = (a: PackageReads, b: PackageReads): boolean => {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k])
}

/**
 * Keeps a part's files as the store's copy for `key`, with the package files
 * it read. Copied beside the store and renamed in, so a reader never sees
 * half a part; a copy already there from the same package files is left and
 * marked fresh, one from other package files is replaced. A part that read a
 * package installed otherwise than bun.lock names (`offLock`) is not stored.
 */
export function storePart(store: string, part: BuildPart, key: string, outDir: string, files: Record<string, string>, reads: PackageReads, offLock: readonly string[] = [], kept: number = STORE_KEPT, now: number = Date.now()): boolean {
  if (offLock.length || !readsWhole(part, reads)) return false
  const dir = join(store, part, key)
  const there = readsOf(dir)
  if (existsSync(join(dir, 'files.json')) && there && sameReads(there, reads)) {
    try {
      utimesSync(dir, now / 1000, now / 1000)
    } catch {
      /* pruned this moment */
    }
    return true
  }
  const tmp = join(store, part, `.tmp-${process.pid}-${now}`)
  try {
    mkdirSync(tmp, { recursive: true })
    for (const output of PART_OUTPUTS[part]) if (existsSync(join(outDir, output))) cpSync(join(outDir, output), join(tmp, 'out', output), { recursive: true })
    // What was copied is what was built: a build that began meanwhile would have changed a file under us.
    if (!sameManifest(files, partManifest(join(tmp, 'out'), part))) throw new Error('out/ changed while it was copied')
    writeFileSync(join(tmp, 'reads.json'), JSON.stringify(reads))
    writeFileSync(join(tmp, 'files.json'), JSON.stringify(files))
    rmSync(dir, { recursive: true, force: true })
    renameSync(tmp, dir)
  } catch {
    rmSync(tmp, { recursive: true, force: true })
    return false
  }
  pruneStore(join(store, part), kept, now)
  return true
}

/** Removes all but the `kept` newest copies of a part, and what a dead writer left an hour ago. */
export function pruneStore(partDir: string, kept: number = STORE_KEPT, now: number = Date.now()): void {
  let names: string[]
  try {
    names = readdirSync(partDir)
  } catch {
    return
  }
  const aged = names.flatMap((name) => {
    try {
      return [{ name, at: statSync(join(partDir, name)).mtimeMs }]
    } catch {
      return []
    }
  })
  const copies = aged.filter((c) => !c.name.startsWith('.tmp-')).sort((a, b) => b.at - a.at)
  const stale = aged.filter((c) => c.name.startsWith('.tmp-') && now - c.at > 3_600_000)
  for (const c of [...copies.slice(kept), ...stale]) rmSync(join(partDir, c.name), { recursive: true, force: true })
}

/** True when the store holds the part for `key` built from the package files this folder has now. */
export function storeHas(store: string, part: BuildPart, key: string, root: string): boolean {
  const dir = join(store, part, key)
  const reads = readsOf(dir)
  return existsSync(join(dir, 'files.json')) && readsWhole(part, reads) && packagesMoved(reads, root).length === 0
}

/**
 * Copies the store's part for `key` into `outDir`, in place of what the part
 * has there, when it was built from the package files this folder (`root`)
 * has now. Its files and package reads when every file arrived as it was
 * stored; null when the store has no such part, or one built from other
 * package files (out/ is then untouched), or the copy does not match (out/
 * may then hold neither): the caller builds the part.
 */
export function takePart(store: string, part: BuildPart, key: string, outDir: string, root: string, copied: () => void = () => {}): { files: Record<string, string>; reads: PackageReads } | null {
  const dir = join(store, part, key)
  let files: Record<string, string>
  const reads = readsOf(dir)
  if (!readsWhole(part, reads) || packagesMoved(reads, root).length) return null
  try {
    files = JSON.parse(readFileSync(join(dir, 'files.json'), 'utf8')) as Record<string, string>
  } catch {
    return null
  }
  try {
    for (const output of PART_OUTPUTS[part]) {
      rmSync(join(outDir, output), { recursive: true, force: true })
      if (existsSync(join(dir, 'out', output))) cpSync(join(dir, 'out', output), join(outDir, output), { recursive: true })
    }
  } catch {
    return null
  }
  copied()
  // Another folder may have replaced the entry while it was read (storePart: other package files, newest wins): the
  // files copied would then be the new entry's, and the reads checked above the old one's. Read them again.
  const after = readsOf(dir)
  if (!after || !sameReads(after, reads)) return null
  return sameManifest(files, partManifest(outDir, part)) ? { files, reads } : null
}
