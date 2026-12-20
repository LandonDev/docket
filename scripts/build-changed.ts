#!/usr/bin/env bun
/**
 * `bun run build:changed`: the app's build, making only the parts whose
 * sources changed (docs/agents/build-cache.md). It leaves the same `out/` a
 * whole `electron-vite build` of this tree would: a part is kept when its
 * files under out/ were built from the key the tree has now, copied in when
 * another worktree of this repo built it from that key, and built otherwise.
 *
 *   bun run build:changed            build what changed
 *   bun run build:changed --say      say what it would do, and why, and do nothing
 *   bun run build:changed --all      build every part, and record it
 *   bun run build:changed --no-store neither take a part from the store nor give one
 *
 * It is one way to build, not the only one: `bunx electron-vite build` still
 * builds everything, and the next run here finds what that left by the
 * files' hashes. The gate, a release and a packaged build never run this.
 *
 * A file edited while the build ran makes the bundle a mix of two states.
 * The tree is read before and after: a part whose files moved in between is
 * not recorded, and the run fails saying which files.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import {
  BUILD_PARTS,
  PARTS_ENV,
  SOURCES_ENV,
  buildSurroundings,
  changedFor,
  isBlind,
  lockDrift,
  packageReads,
  packagesMoved,
  partIsCurrent,
  partKey,
  partManifest,
  readRecord,
  readsOffLock,
  slashed,
  readSources,
  recordFileOf,
  restampBundleMap,
  storeDirOf,
  storeHas,
  storeKey,
  storePart,
  strayReads,
  takePart,
  treeFiles,
  writeCodeBase,
  writeRecord,
  type BuildPart,
  type PartsRecord
} from './lib/buildParts'
import { buildAppshotHelper } from './lib/appshotBuild'
import { buildTcComputer } from './lib/tcComputerBuild'

export type PartPlan = 'kept' | 'store' | 'build'

/** What to do with each part: keep it, look in the store, or build. `inStore` is asked only for a part that is not kept. */
export function planParts(opts: {
  keys: Record<BuildPart, string>
  current: (part: BuildPart) => boolean
  inStore: (part: BuildPart) => boolean
  all?: boolean
  noStore?: boolean
}): Record<BuildPart, PartPlan> {
  const plan = {} as Record<BuildPart, PartPlan>
  for (const part of BUILD_PARTS) plan[part] = opts.all ? 'build' : opts.current(part) ? 'kept' : !opts.noStore && opts.inStore(part) ? 'store' : 'build'
  return plan
}

/** The files a part's key holds, for the next run to say which of them changed. */
function partTree(part: BuildPart, files: ReadonlyMap<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [path, id] of files) if (!isBlind(part, path)) out[path] = id
  return out
}

/** Why a part is built: the files that changed since its record, a few of them named. */
export function whyBuilt(part: BuildPart, before: Record<string, string> | null, files: ReadonlyMap<string, string>, packages: readonly string[] = []): string {
  if (packages.length) return `${packages.length} package file${packages.length === 1 ? '' : 's'} it read changed in place: ${packages.slice(0, 3).join(', ')}${packages.length > 3 ? ', …' : ''}`
  if (!before) return 'no record of a build here'
  const changed = changedFor(part, new Map(Object.entries(before)), files)
  if (!changed.length) return 'the packages installed or the environment changed, or out/ is not what was built'
  return `${changed.length} file${changed.length === 1 ? '' : 's'} changed: ${changed.slice(0, 4).join(', ')}${changed.length > 4 ? ', …' : ''}`
}

const git = (args: string[]): string => execFileSync('git', args, { encoding: 'utf8' }).trim()

/** How long a lock may read empty before it counts as left by a run killed between making it and writing it. */
export const EMPTY_LOCK_MS = 5_000

/**
 * A process's start, as the system keeps it: with its pid it names one run,
 * so a pid used again after a crash or a reboot is not taken for the holder.
 * Linux reads /proc; elsewhere `ps`. Null when it cannot be told.
 */
export function processStart(pid: number): string | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    // The command name may hold spaces: fields count from after its closing parenthesis; starttime is field 22.
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] ?? null
  } catch {
    /* no /proc */
  }
  try {
    return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null
  } catch {
    return null
  }
}

/**
 * Takes the folder's build lock: made with O_EXCL, so of two runs started
 * together one gets it. It holds the run's pid and start. A lock is taken
 * over when its holder is dead, when its pid now names another process (a
 * start that differs), or when it has read empty for EMPTY_LOCK_MS (a run
 * killed between making it and writing it). Null when taken; the holder's
 * pid when another run holds it, -1 when the holder cannot be told yet.
 */
export function takeLock(lock: string, alive: (pid: number) => boolean = pidAlive, startOf: (pid: number) => string | null = processStart, now: () => number = Date.now): number | null {
  for (let tries = 0; tries < 2; tries++) {
    try {
      const fd = openSync(lock, 'wx')
      writeSync(fd, `${process.pid} ${startOf(process.pid) ?? ''}`.trim())
      closeSync(fd)
      return null
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
    let text: string
    let age: number
    try {
      text = readFileSync(lock, 'utf8').trim()
      age = now() - statSync(lock).mtimeMs
    } catch {
      continue // removed this moment: try again
    }
    const [pidText, ...start] = text.split(' ')
    const holder = Number(pidText)
    if (!holder) {
      if (age < EMPTY_LOCK_MS) return -1 // a run is still writing it
    } else if (alive(holder) && (!start.length || startOf(holder) === start.join(' '))) return holder
    rmSync(lock, { force: true })
  }
  return -1
}

/** The package files of `ids` written since `since` (ms): edited while the build read them. */
export function packagesTouchedSince(ids: readonly string[], since: number): string[] {
  return ids.filter((id) => {
    if (!isAbsolute(id) || !slashed(id).includes('/node_modules/')) return false
    try {
      return statSync(id.replace(/[?#].*$/, '')).mtimeMs > since
    } catch {
      return false
    }
  })
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

if (import.meta.main) {
  const args = new Set(process.argv.slice(2))
  const unknown = [...args].filter((a) => !['--say', '--all', '--no-store'].includes(a))
  if (unknown.length) {
    console.error(`build:changed: unknown argument ${unknown.join(' ')} (--say, --all, --no-store)`)
    process.exit(64)
  }
  const root = git(['rev-parse', '--show-toplevel'])
  process.chdir(root)
  const gitDir = git(['rev-parse', '--absolute-git-dir'])
  const commonDir = git(['rev-parse', '--path-format=absolute', '--git-common-dir'])
  const outDir = join(root, 'out')
  const recordFile = recordFileOf(gitDir)
  const treesFile = join(dirname(recordFile), 'trees.json')
  const store = storeDirOf(commonDir)
  const noStore = args.has('--no-store')

  const surroundings = buildSurroundings(root)
  const before = treeFiles(root)
  const keys = Object.fromEntries(BUILD_PARTS.map((part) => [part, partKey(part, before, surroundings)])) as Record<BuildPart, string>
  const record: PartsRecord = readRecord(recordFile)
  let trees: Partial<Record<BuildPart, Record<string, string>>> = {}
  try {
    trees = JSON.parse(readFileSync(treesFile, 'utf8'))
  } catch {
    /* no build recorded here yet */
  }
  const plan = planParts({
    keys,
    current: (part) => partIsCurrent(outDir, part, keys[part], record, root),
    inStore: (part) => storeHas(store, part, storeKey(part, keys[part], root), root),
    all: args.has('--all'),
    noStore
  })
  const reason = (part: BuildPart): string => {
    if (args.has('--all')) return 'asked for with --all'
    const kept = record[part]
    const moved = kept?.key === keys[part] && kept.reads ? packagesMoved(kept.reads, root) : []
    return whyBuilt(part, kept ? (trees[part] ?? null) : null, before, moved)
  }

  if (args.has('--say')) {
    for (const part of BUILD_PARTS) {
      const words = plan[part] === 'kept' ? 'kept: nothing it reads changed since it was built' : plan[part] === 'store' ? 'copied from the store: another worktree built it from these files' : `built (${reason(part)})`
      console.log(`${part}: ${words}`)
    }
    process.exit(0)
  }

  // One build a folder: two would write out/ over each other.
  const lock = join(dirname(recordFile), 'building')
  mkdirSync(dirname(lock), { recursive: true })
  const holder = takeLock(lock)
  if (holder !== null) {
    console.error(`build:changed: a build is already writing this folder's out/ (${holder > 0 ? `pid ${holder}` : 'its lock is being written'}). Wait for it, or build in another worktree; if no build:changed runs here, remove ${lock}.`)
    process.exit(75)
  }
  const unlock = (): void => rmSync(lock, { force: true })
  process.on('exit', unlock)
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => process.exit(130))

  const started = Date.now()
  const done = {} as Record<BuildPart, string>
  const toBuild: BuildPart[] = []
  // What is about to be rewritten is no longer what the record says: a run cut short leaves no claim behind.
  for (const part of BUILD_PARTS) if (plan[part] !== 'kept') delete record[part]
  writeRecord(recordFile, record)

  for (const part of BUILD_PARTS) {
    if (plan[part] === 'kept') done[part] = 'kept'
    else if (plan[part] === 'store') {
      const taken = takePart(store, part, storeKey(part, keys[part], root), outDir, root)
      if (taken) {
        record[part] = { key: keys[part], files: taken.files, reads: taken.reads, at: Date.now() }
        trees[part] = partTree(part, before)
        done[part] = 'copied from the store'
      } else {
        console.error(`build:changed: the store's ${part} did not arrive whole: building it`)
        toBuild.push(part)
      }
    } else toBuild.push(part)
  }

  let failed = 0
  if (toBuild.length) {
    const why = toBuild.map((part) => `${part} (${plan[part] === 'store' ? 'the store had no whole copy' : reason(part)})`).join('; ')
    console.log(`build:changed: building ${why}`)
    const sources = mkdtempSync(join(tmpdir(), 'build-changed-'))
    const t0 = Date.now()
    // node, not bun: the build's heap is node's to raise (scripts/lib/buildHeap.ts).
    const run = spawnSync('node', [join(root, 'node_modules/electron-vite/bin/electron-vite.js'), 'build'], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, [PARTS_ENV]: toBuild.join(','), [SOURCES_ENV]: sources }
    })
    const seconds = Math.round((Date.now() - t0) / 1000)
    if (run.status !== 0) {
      rmSync(sources, { recursive: true, force: true })
      console.error(`build:changed: the build failed (${run.signal ?? `exit ${run.status}`}); nothing of ${toBuild.join(', ')} is recorded`)
      writeRecord(recordFile, record)
      process.exit(run.status || 1)
    }
    const after = treeFiles(root)
    for (const part of toBuild) {
      const ids = readSources(sources, part)
      const moved = [...changedFor(part, before, after), ...packagesTouchedSince(ids, t0)]
      const stray = strayReads(part, ids, root, after)
      if (moved.length) {
        failed = 2
        done[part] = `built in ${seconds} s, but not to be trusted: ${moved.length} file${moved.length === 1 ? '' : 's'} changed while it ran (${moved.slice(0, 4).join(', ')}${moved.length > 4 ? ', …' : ''}). Leave the sources alone and run it again`
      } else if (stray.length) {
        // Built from the files as they are, so out/ is right; but the key cannot tell when these change.
        done[part] = `built in ${seconds} s, not kept for next time: it read ${stray.slice(0, 4).join(', ')}${stray.length > 4 ? ', …' : ''}, which its key leaves out (PART_BLIND in scripts/lib/buildParts.ts)`
      } else {
        record[part] = { key: keys[part], files: partManifest(outDir, part), reads: packageReads(ids, root), at: Date.now() }
        trees[part] = partTree(part, before)
        done[part] = `built in ${seconds} s`
      }
    }
    rmSync(sources, { recursive: true, force: true })
  }

  // What a whole build writes whichever part changed: the base stamp of the tree, the commit in the bundle map, and
  // the two native helpers main's build starts (each skips itself when it is current, or off the Mac).
  writeCodeBase(root)
  if (existsSync(join(outDir, 'bundle-map.json'))) restampBundleMap(root)
  if (!toBuild.includes('main')) {
    buildAppshotHelper(root)
    buildTcComputer({ root, require: process.env.TEMP_CODE_REQUIRE_NATIVE === '1' })
  }

  writeRecord(recordFile, record)
  writeFileSync(treesFile, JSON.stringify(trees))
  if (!noStore) {
    // A part that read a package installed otherwise than bun.lock names is this folder's alone.
    const drift = lockDrift(readFileSync(join(root, 'bun.lock'), 'utf8'), join(root, 'node_modules'))
    for (const part of BUILD_PARTS) {
      const kept = record[part]
      if (!kept?.reads || plan[part] === 'store') continue
      const off = readsOffLock(kept.reads, drift)
      if (off.length) console.log(`build:changed: ${part} is not shared with other worktrees: it read ${off.join(', ')}, installed otherwise than bun.lock names`)
      storePart(store, part, storeKey(part, keys[part], root), outDir, kept.files, kept.reads, off)
    }
  }

  for (const part of BUILD_PARTS) console.log(`${part}: ${done[part]}`)
  console.log(`build:changed: out/ is ${failed ? 'NOT ' : ''}this tree's build (${Math.round((Date.now() - started) / 1000)} s)`)
  process.exit(failed)
}
