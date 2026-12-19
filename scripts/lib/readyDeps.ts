/**
 * A worktree's packages (docs/agents/build-cache.md). A thread's folder has
 * no node_modules of its own: it links the main checkout's while that holds
 * what the folder's own bun.lock names, and gets its own only when it does
 * not, or when asked (a proof that rebuilds native modules must not write
 * into the folder every other thread reads).
 *
 * Its own is made of hard links to the main checkout's files: no bytes are
 * copied, and removing a link here never touches the file there. Two things
 * are real copies, since a rebuild writes them in place: a package that
 * builds native code (a `binding.gyp` at its root), and nothing else today.
 * The packages that differ are left out, and `bun install` fetches those.
 */
import { copyFileSync, cpSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import type { Drift } from './buildParts'

/** What a folder has at node_modules. */
export type ModulesState = { kind: 'none' } | { kind: 'link'; target: string | null } | { kind: 'dir' }

export function modulesState(root: string): ModulesState {
  const at = join(root, 'node_modules')
  let stat
  try {
    stat = lstatSync(at)
  } catch {
    return { kind: 'none' }
  }
  if (!stat.isSymbolicLink()) return { kind: 'dir' }
  try {
    return { kind: 'link', target: realpathSync(at) }
  } catch {
    // A link to a folder that is gone.
    return { kind: 'link', target: null }
  }
}

export type DepsPlan =
  /** Nothing to do. */
  | { do: 'keep'; words: string }
  /** Link the main checkout's node_modules. */
  | { do: 'link'; target: string; words: string }
  /** A node_modules of its own: hard links to `from`, the packages that differ installed. */
  | { do: 'own'; from: string; drift: Drift[]; words: string }
  /** Its own node_modules is behind its lock: install here. */
  | { do: 'install'; drift: Drift[]; words: string }
  /** The main checkout is behind its lock. Every worktree reads it, so nothing is changed from here. */
  | { do: 'say'; drift: Drift[]; words: string }

const some = (drift: readonly Drift[]): string => `${drift.slice(0, 3).map((d) => d.words).join('; ')}${drift.length > 3 ? `; and ${drift.length - 3} more` : ''}`

/**
 * What to do about a folder's packages. `driftOf` reads a node_modules
 * against this folder's own bun.lock (buildParts.ts `lockDrift`).
 */
export function planDeps(opts: { root: string; main: string; state: ModulesState; own: boolean; driftOf: (modules: string) => Drift[] }): DepsPlan {
  const { root, main, state } = opts
  const mainModules = join(main, 'node_modules')
  if (root === main) {
    const drift = opts.driftOf(mainModules)
    if (!drift.length) return { do: 'keep', words: "the main checkout's node_modules holds what bun.lock names" }
    return { do: 'say', drift, words: `the main checkout's node_modules is behind bun.lock (${some(drift)}). Every worktree links it: run \`bun install --frozen-lockfile\` there when you mean to move them all` }
  }
  if (state.kind === 'dir') {
    const drift = opts.driftOf(join(root, 'node_modules'))
    if (!drift.length) return { do: 'keep', words: 'its own node_modules holds what bun.lock names' }
    return { do: 'install', drift, words: `its own node_modules is behind bun.lock (${some(drift)})` }
  }
  if (!opts.own && state.kind === 'link' && state.target) {
    // A link someone made, to the main checkout's or to another worktree's: good while it holds what this lock names.
    if (!opts.driftOf(state.target).length) return { do: 'keep', words: `node_modules links ${state.target}, which holds what bun.lock names` }
  }
  const drift = existsSync(mainModules) ? opts.driftOf(mainModules) : null
  if (drift === null) return { do: 'install', drift: [], words: 'the main checkout has no node_modules to share' }
  if (!drift.length && !opts.own) return { do: 'link', target: mainModules, words: "the main checkout's node_modules holds what this folder's bun.lock names" }
  return {
    do: 'own',
    from: mainModules,
    drift,
    words: drift.length ? `the main checkout's node_modules is not what this folder's bun.lock names (${some(drift)})` : 'asked for a node_modules of its own'
  }
}

/** At the top of node_modules: build caches that belong to the folder they were made in, and a stray link back to itself. */
const NOT_SHARED = new Set(['.vite', '.vite-temp', '.cache', 'node_modules'])

export interface LinkCount {
  linked: number
  copied: number
  skipped: number
}

/**
 * Makes `to` a tree of hard links to the files of `from`. A folder named in
 * `leaveOut` (a path under `from`, as bun.lock places packages) is left
 * out; one named in `copy`, and a package that builds native code, is
 * copied, bytes and all; a link inside the tree is made again as it is.
 *
 * A hard link is the same file in both trees: a file written in place here
 * (an editor, `cp` over it, a postinstall) is written in the main checkout
 * too. Replace such a file (write a new one and rename it over), or name its
 * package in `copy` (`bun run ready --own --copy <package>`).
 */
export function linkTree(from: string, to: string, leaveOut: ReadonlySet<string> = new Set(), copy: ReadonlySet<string> = new Set()): LinkCount {
  const count: LinkCount = { linked: 0, copied: 0, skipped: 0 }
  const walk = (rel: string): void => {
    const dir = rel ? join(from, rel) : from
    mkdirSync(rel ? join(to, rel) : to, { recursive: true })
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const at = rel ? `${rel}/${entry.name}` : entry.name
      if ((!rel && NOT_SHARED.has(entry.name)) || leaveOut.has(at)) {
        count.skipped++
        continue
      }
      const source = join(from, at)
      const target = join(to, at)
      if (entry.isSymbolicLink()) symlinkSync(readlinkSync(source), target)
      else if (entry.isDirectory()) {
        if (copy.has(at) || existsSync(join(source, 'binding.gyp'))) {
          cpSync(source, target, { recursive: true, verbatimSymlinks: true })
          count.copied++
        } else walk(at)
      } else if (entry.isFile()) {
        try {
          linkSync(source, target)
        } catch {
          // Another disk, or a file system with no hard links: the bytes then.
          copyFileSync(source, target)
        }
        count.linked++
      }
    }
  }
  walk('')
  return count
}

/**
 * Makes a package of a node_modules real copies, its hard links broken: copied
 * beside itself and renamed over, so a file of it is never half there.
 */
export function unshare(modules: string, name: string): boolean {
  const at = join(modules, name)
  if (!existsSync(at)) return false
  const tmp = `${at}.copy-${process.pid}`
  rmSync(tmp, { recursive: true, force: true })
  cpSync(at, tmp, { recursive: true, verbatimSymlinks: true })
  rmSync(at, { recursive: true, force: true })
  renameSync(tmp, at)
  return true
}

/** The environment of the install: bun fetches a git pin through a bare clone in its cache, which the box's git refuses unless told. */
export function installEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string | undefined> {
  if (env.GIT_CONFIG_COUNT) return { ...env }
  return { ...env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.bareRepository', GIT_CONFIG_VALUE_0: 'all' }
}

/** True when a node_modules holds an Electron that can start: `bun install` in a worktree has left the folder without its binary. */
export function electronWhole(modules: string): boolean {
  try {
    return existsSync(join(modules, 'electron/path.txt')) && readdirSync(join(modules, 'electron/dist')).length > 0
  } catch {
    return false
  }
}
