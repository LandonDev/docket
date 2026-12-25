/**
 * Seeds for tsc's build info (docs/agents/releases.md). A checkout keeps
 * its own build info in its git dir (scripts/typecheck.ts), so a new
 * worktree's first check reads every file. A seed is the build info of a green check of a clean tree,
 * kept under the repo's common git dir by that tree's hash. A checkout with
 * no build info takes the seed of its own tree, or of the nearest commit
 * behind it, with every path moved to its own folders.
 *
 * A seed only warms. tsc still runs on the files as they are: it holds each
 * file's hash in the build info and checks again every file whose text
 * differs and every file that reads one (tscSeed.test.ts: a type changed in
 * an imported file fails the warm check). A seed that cannot be read, or is
 * another TypeScript's, is passed over and the check runs cold.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

/** The two tsc projects of `bun run typecheck`, by the name of their build info. */
export const SEED_PROJECTS = ['node', 'web'] as const
export type SeedProject = (typeof SEED_PROJECTS)[number]

/** Seeds kept, newest first: each is about 3 MB. */
export const SEEDS_KEPT = 16

/** How far behind HEAD a seed is looked for. */
export const SEED_REACH = 200

/** Where a checkout's files are: its root, its real node_modules, and the folder its build info is in. */
export interface Place {
  root: string
  modules: string
  infoDir: string
}

export interface SeedStamp {
  v: 1
  tree: string
  typescript: string
  at: number
  place: Place
}

const real = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

export function placeOf(root: string, infoDir: string): Place {
  return { root: real(root), modules: real(join(root, 'node_modules')), infoDir: resolve(infoDir) }
}

/** The repo's seeds, beside every worktree's own git dir. */
export const seedsDirOf = (commonDir: string): string => join(commonDir, 'temp-code-tsc-seeds')

const slashes = (path: string): string => path.split('\\').join('/')
const within = (path: string, dir: string): boolean => {
  const rel = relative(dir, path)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/**
 * A build info's text with its paths moved from one checkout to another. tsc
 * writes each as a path from the build info's own folder, so the same file
 * has another name in every checkout: the files read, the package.json files
 * found and looked for, and the folder `paths` counts from. A bare name
 * (`lib.dom.d.ts`) is one of the compiler's own files, the same everywhere.
 * Null when the text is no build info.
 */
export function moveBuildInfo(text: string, from: Place, to: Place): string | null {
  let info: { fileNames?: unknown; packageJsons?: unknown; missingPackageJsons?: unknown; options?: { pathsBasePath?: unknown } }
  try {
    info = JSON.parse(text)
  } catch {
    return null
  }
  if (!info || typeof info !== 'object' || !Array.isArray(info.fileNames)) return null
  const move = (name: unknown): unknown => {
    if (typeof name !== 'string' || !(name.startsWith('.') || isAbsolute(name))) return name
    const at = resolve(from.infoDir, name)
    // node_modules first: the main checkout's lies inside its root, and a worktree's is often a link to it.
    const moved = within(at, from.modules) ? join(to.modules, relative(from.modules, at)) : at === from.root || within(at, from.root) ? join(to.root, relative(from.root, at)) : at
    const rel = slashes(relative(to.infoDir, moved))
    return rel.startsWith('.') ? rel : `./${rel}`
  }
  info.fileNames = info.fileNames.map(move)
  if (Array.isArray(info.packageJsons)) info.packageJsons = info.packageJsons.map(move)
  if (Array.isArray(info.missingPackageJsons)) info.missingPackageJsons = info.missingPackageJsons.map(move)
  if (info.options?.pathsBasePath) info.options.pathsBasePath = move(info.options.pathsBasePath)
  return JSON.stringify(info)
}

/** The native compiler's package, beside the 5.x `typescript` that eslint and the scripts import. */
export const NATIVE = 'typescript-native'

export interface Compiler {
  name: typeof NATIVE | 'typescript'
  version: string
}

/**
 * The compiler a checkout's typecheck runs: the native one, or 5.x where
 * its node_modules is older than the bun.lock that names the native one (a
 * worktree or a landing's checkout that links a main checkout no one has
 * installed in since). Null with neither.
 */
export function compilerOf(modules: string): Compiler | null {
  for (const name of [NATIVE, 'typescript'] as const) {
    try {
      const { version } = JSON.parse(readFileSync(join(modules, name, 'package.json'), 'utf8')) as { version?: unknown }
      if (typeof version === 'string') return { name, version }
    } catch {
      /* not installed here */
    }
  }
  return null
}

/** The version of that compiler, or null: a seed is read only by the version that wrote it. */
export const typescriptOf = (modules: string): string | null => compilerOf(modules)?.version ?? null

function stampOf(dir: string): SeedStamp | null {
  try {
    const stamp = JSON.parse(readFileSync(join(dir, 'seed.json'), 'utf8')) as SeedStamp
    return stamp && stamp.v === 1 && typeof stamp.tree === 'string' && stamp.place && typeof stamp.place.root === 'string' ? stamp : null
  } catch {
    return null
  }
}

/**
 * Keeps a checkout's build info as the seed of `tree`. The caller says the
 * check was green and the tree clean: a seed stands for exactly that tree.
 * Written beside the store and renamed in, so a reader never sees half of
 * one; a seed already there for the tree is left and marked fresh.
 */
export function saveSeed(opts: { commonDir: string; tree: string; place: Place; now?: number; kept?: number }): boolean {
  const typescript = typescriptOf(opts.place.modules)
  if (!typescript || !/^[0-9a-f]{40,64}$/.test(opts.tree)) return false
  const store = seedsDirOf(opts.commonDir)
  const dir = join(store, opts.tree)
  const now = opts.now ?? Date.now()
  if (stampOf(dir)?.typescript === typescript) {
    try {
      utimesSync(dir, now / 1000, now / 1000)
    } catch {
      /* another checkout pruned it this moment: the next green check saves it again */
    }
    return true
  }
  const tmp = join(store, `.tmp-${process.pid}-${now}`)
  try {
    mkdirSync(tmp, { recursive: true })
    for (const project of SEED_PROJECTS) {
      const text = readFileSync(join(opts.place.infoDir, `${project}.tsbuildinfo`), 'utf8')
      JSON.parse(text) // a build info tsc was still writing is no seed
      writeFileSync(join(tmp, `${project}.tsbuildinfo`), text)
    }
    const stamp: SeedStamp = { v: 1, tree: opts.tree, typescript, at: now, place: opts.place }
    writeFileSync(join(tmp, 'seed.json'), JSON.stringify(stamp, null, 1) + '\n')
    rmSync(dir, { recursive: true, force: true })
    renameSync(tmp, dir)
  } catch {
    rmSync(tmp, { recursive: true, force: true })
    return false
  }
  pruneSeeds(store, opts.kept ?? SEEDS_KEPT)
  return true
}

/** Removes all but the `kept` newest seeds, and what a dead writer left an hour ago. */
export function pruneSeeds(store: string, kept: number = SEEDS_KEPT, now: number = Date.now()): void {
  let names: string[]
  try {
    names = readdirSync(store)
  } catch {
    return
  }
  const aged = names.flatMap((name) => {
    try {
      return [{ name, at: statSync(join(store, name)).mtimeMs }]
    } catch {
      return []
    }
  })
  const seeds = aged.filter((s) => !s.name.startsWith('.tmp-')).sort((a, b) => b.at - a.at)
  const stale = aged.filter((s) => s.name.startsWith('.tmp-') && now - s.at > 3_600_000)
  for (const s of [...seeds.slice(kept), ...stale]) rmSync(join(store, s.name), { recursive: true, force: true })
}

/**
 * The seed to start from: the first of `trees` (HEAD's own, then each commit
 * behind it) that has one made by this TypeScript. `back` counts the commits
 * between.
 */
export function findSeed(commonDir: string, trees: readonly string[], typescript: string | null): { dir: string; stamp: SeedStamp; back: number } | null {
  if (!typescript) return null
  const store = seedsDirOf(commonDir)
  if (!existsSync(store)) return null
  for (const [back, tree] of trees.entries()) {
    const dir = join(store, tree)
    const stamp = stampOf(dir)
    if (stamp && stamp.tree === tree && stamp.typescript === typescript) return { dir, stamp, back }
  }
  return null
}

/**
 * Puts a seed's build info in a checkout, for each project that has none of
 * its own. The projects it warmed.
 */
export function plantSeed(seed: { dir: string; stamp: SeedStamp }, to: Place, projects: readonly SeedProject[] = SEED_PROJECTS): SeedProject[] {
  const planted: SeedProject[] = []
  for (const project of projects) {
    const target = join(to.infoDir, `${project}.tsbuildinfo`)
    if (existsSync(target)) continue
    try {
      const moved = moveBuildInfo(readFileSync(join(seed.dir, `${project}.tsbuildinfo`), 'utf8'), seed.stamp.place, to)
      if (!moved) continue
      mkdirSync(to.infoDir, { recursive: true })
      const tmp = `${target}.${process.pid}.tmp`
      writeFileSync(tmp, moved)
      renameSync(tmp, target)
      planted.push(project)
    } catch {
      /* no seed for this project: its check runs cold */
    }
  }
  return planted
}

// ------------------------------------------------------------ a checkout

const git = (cwd: string, args: string[]): string => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const gitOk = (cwd: string, args: string[]): boolean => {
  try {
    git(cwd, args)
    return true
  } catch {
    return false
  }
}

/** The trees to look a seed up by: HEAD's own, then each commit behind it along the first parent. Empty outside git. */
export function treesBehind(cwd: string, reach: number = SEED_REACH): string[] {
  try {
    return git(cwd, ['log', '--first-parent', `-n${reach}`, '--format=%T', 'HEAD']).split('\n').filter(Boolean)
  } catch {
    return []
  }
}

/** The repo's common git dir (every worktree's seeds are under it), or null outside git. */
export function commonDirOf(cwd: string): string | null {
  try {
    return git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  } catch {
    return null
  }
}

/**
 * Warms a checkout that has no build info from the nearest seed. What it
 * planted and how many commits back the seed's tree is; null when the
 * checkout has its own build info or there is no seed in reach.
 */
export function warmCheckout(cwd: string, infoDir: string, projects: readonly SeedProject[] = SEED_PROJECTS): { planted: SeedProject[]; back: number; tree: string } | null {
  const missing = projects.filter((project) => !existsSync(join(infoDir, `${project}.tsbuildinfo`)))
  if (!missing.length) return null
  const commonDir = commonDirOf(cwd)
  if (!commonDir) return null
  const to = placeOf(cwd, infoDir)
  const seed = findSeed(commonDir, treesBehind(cwd), typescriptOf(to.modules))
  if (!seed) return null
  const planted = plantSeed(seed, to, missing)
  return planted.length ? { planted, back: seed.back, tree: seed.stamp.tree } : null
}

/** Set by the app on the steps it runs in its own checkout of a commit about to land (src/main/server/gateRun.ts `gateEnv`). */
export const TSC_SEED_ENV = 'TEMP_CODE_TSC_SEED'

/**
 * True when a green check here should leave a seed: the files are the
 * commit's own (nothing edited, nothing untracked), and the commit is one
 * new worktrees are cut from: on the project branch already, or about to
 * land on it, which only the app's landing step says (`TEMP_CODE_TSC_SEED`,
 * in its detached checkout of the commit). A thread's branch, and a
 * thread's own detached tree, leave none: their commits reach the project
 * branch through a landing, whose check leaves theirs.
 */
export function leavesSeed(cwd: string, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  try {
    if (git(cwd, ['status', '--porcelain']) !== '') return false
  } catch {
    return false
  }
  if (env[TSC_SEED_ENV] === '1' && !gitOk(cwd, ['symbolic-ref', '-q', 'HEAD'])) return true
  let named: string | null = null
  try {
    named = git(cwd, ['symbolic-ref', '-q', 'refs/remotes/origin/HEAD'])
  } catch {
    /* origin names no default branch */
  }
  for (const ref of [named, 'refs/remotes/origin/master', 'refs/remotes/origin/main', 'refs/heads/master', 'refs/heads/main']) {
    if (ref && gitOk(cwd, ['rev-parse', '--verify', '-q', ref])) return gitOk(cwd, ['merge-base', '--is-ancestor', 'HEAD', ref])
  }
  return false
}

/** Keeps a checkout's build info as the seed of HEAD's tree, when `leavesSeed` says so. */
export function keepCheckoutSeed(cwd: string, infoDir: string, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  const commonDir = commonDirOf(cwd)
  if (!commonDir || !leavesSeed(cwd, env)) return false
  const [tree] = treesBehind(cwd, 1)
  return !!tree && saveSeed({ commonDir, tree, place: placeOf(cwd, infoDir) })
}
