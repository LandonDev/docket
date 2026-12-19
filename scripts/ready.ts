#!/usr/bin/env bun
/**
 * `bun run ready`: makes a thread's folder ready to work in, in one place
 * (docs/agents/build-cache.md). Run it in a new worktree before the first
 * check; run it again whenever, it does only what is missing.
 *
 *   packages   node_modules: a link to the main checkout's while that holds
 *              what this folder's bun.lock names; its own (hard links, the
 *              packages that differ installed) when it does not.
 *   typecheck  the first check starts from the nearest seed, so it reads
 *              only what this branch changed (scripts/lib/tscSeed.ts).
 *   build      says which parts of out/ `bun run build:changed` would keep,
 *              copy or build. It builds nothing.
 *
 *   bun run ready          do it
 *   bun run ready --own    a node_modules of its own even when the main one would do
 *                          (a proof that rebuilds native modules, a dependency you are changing)
 *   --copy <package>       with --own: that package as real copies, not hard links, so
 *                          editing its files in place leaves the main checkout's alone
 *                          (a core rsynced in; may be given more than once)
 *   bun run ready --say    say what it would do, and change nothing
 *
 * It offers and forces nothing: every command works without it as before,
 * and a folder set up by hand is left as it is when it is in step.
 *
 * It imports nothing from node_modules: it is what puts one there.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { lockDrift } from './lib/buildParts'
import { electronWhole, installEnv, linkTree, modulesState, planDeps, unshare, type DepsPlan } from './lib/readyDeps'
import { warmCheckout } from './lib/tscSeed'
import { infoDirOf } from './typecheck'

/** The main checkout's node_modules, as git finds it from here. */
function mainNodeModules(): string {
  try {
    return join(mainCheckoutOf(git(['rev-parse', '--path-format=absolute', '--git-common-dir'])) ?? '.', 'node_modules')
  } catch {
    return 'node_modules'
  }
}

const git = (args: string[]): string => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const say = (line: string): void => console.log(`ready: ${line}`)

/** The repo's main checkout: the folder its common git dir is in. Null for a bare repo. */
export function mainCheckoutOf(commonDir: string): string | null {
  return /[\\/]\.git$/.test(commonDir) ? dirname(commonDir) : null
}

function install(root: string): boolean {
  const run = spawnSync(process.execPath, ['install', '--frozen-lockfile'], { cwd: root, stdio: 'inherit', env: installEnv(process.env) })
  return run.status === 0
}

/** Electron's binary, when the install left the folder without it: linked from the main checkout's when that is the same version. */
function mendElectron(root: string, main: string | null): void {
  const modules = join(root, 'node_modules')
  if (electronWhole(modules) || !main) return
  const version = (dir: string): string | null => {
    try {
      return (JSON.parse(readFileSync(join(dir, 'electron/package.json'), 'utf8')) as { version: string }).version
    } catch {
      return null
    }
  }
  const from = join(main, 'node_modules')
  if (!electronWhole(from) || version(from) !== version(modules) || version(modules) === null) {
    say("packages: Electron's binary is missing here and the main checkout has no copy of this version: run `node node_modules/electron/install.js`")
    return
  }
  rmSync(join(modules, 'electron/dist'), { recursive: true, force: true })
  linkTree(join(from, 'electron/dist'), join(modules, 'electron/dist'))
  copyFileSync(join(from, 'electron/path.txt'), join(modules, 'electron/path.txt'))
  say("packages: Electron's binary linked from the main checkout (the install leaves it out)")
}

/** The packages `--copy` names, and the arguments left: `--copy a --copy b`, `--copy=a,b`. Throws on a `--copy` with no name. */
export function copyArgs(argv: readonly string[]): { copy: Set<string>; rest: string[] } {
  const copy = new Set<string>()
  const rest: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const value = arg === '--copy' ? argv[++i] : arg.startsWith('--copy=') ? arg.slice('--copy='.length) : null
    if (value === null) rest.push(arg)
    else if (!value || value.startsWith('--')) throw new Error('--copy names a package, as node_modules holds it (aliax-core, @scope/name)')
    else for (const name of value.split(',').map((n) => n.trim()).filter(Boolean)) copy.add(name)
  }
  return { copy, rest }
}

function carryOut(plan: DepsPlan, root: string, main: string | null, lock: string, copy: ReadonlySet<string>): boolean {
  const modules = join(root, 'node_modules')
  if (plan.do === 'keep' || plan.do === 'say') {
    say(`packages: ${plan.words}`)
    return plan.do === 'keep'
  }
  if (plan.do === 'link') {
    try {
      unlinkSync(modules)
    } catch {
      /* none there */
    }
    symlinkSync(plan.target, modules)
    say(`packages: linked ${plan.target} (${plan.words})`)
    return true
  }
  if (plan.do === 'own') {
    try {
      unlinkSync(modules)
    } catch {
      /* none there */
    }
    const t0 = Date.now()
    const count = linkTree(plan.from, modules, new Set(plan.drift.map((d) => d.place)), copy)
    say(`packages: a node_modules of its own, ${count.linked} files hard-linked to the main checkout's and ${count.copied} package${count.copied === 1 ? '' : 's'} copied, in ${Math.round((Date.now() - t0) / 1000)} s (${plan.words})`)
    say('packages: a hard-linked file is the main checkout\'s too: replace a file, never write it in place, or name its package with --copy')
    if (!plan.drift.length) return true
  } else say(`packages: ${plan.words}`)
  if (!existsSync(modules)) mkdirSync(modules)
  say('packages: installing what differs (bun install --frozen-lockfile)')
  if (!install(root)) {
    say('packages: the install failed; its output is above')
    return false
  }
  mendElectron(root, main)
  const left = lockDrift(lock, modules)
  if (left.length) {
    say(`packages: still not what bun.lock names: ${left.slice(0, 3).map((d) => d.words).join('; ')}`)
    return false
  }
  say('packages: node_modules holds what bun.lock names')
  return true
}

if (import.meta.main) {
  let copy: Set<string>
  let args: Set<string>
  try {
    const parsed = copyArgs(process.argv.slice(2))
    copy = parsed.copy
    args = new Set(parsed.rest)
  } catch (err) {
    console.error(`ready: ${(err as Error).message}`)
    process.exit(64)
  }
  const unknown = [...args].filter((a) => !['--own', '--say'].includes(a))
  if (unknown.length || (copy.size && !args.has('--own'))) {
    console.error(`ready: ${unknown.length ? `unknown argument ${unknown.join(' ')}` : '--copy goes with --own'} (--own, --copy <package>, --say)`)
    process.exit(64)
  }
  const missing = [...copy].filter((name) => !existsSync(join(process.cwd(), 'node_modules', name)) && !existsSync(join(mainNodeModules(), name)))
  if (missing.length) {
    console.error(`ready: --copy ${missing.join(', ')}: no such package in node_modules`)
    process.exit(64)
  }
  let root: string
  try {
    root = git(['rev-parse', '--show-toplevel'])
  } catch {
    console.error('ready: not in a git checkout')
    process.exit(1)
  }
  process.chdir(root)
  const gitDir = git(['rev-parse', '--absolute-git-dir'])
  const main = mainCheckoutOf(git(['rev-parse', '--path-format=absolute', '--git-common-dir']))
  const lock = readFileSync(join(root, 'bun.lock'), 'utf8')

  const plan = planDeps({ root, main: main ?? root, state: modulesState(root), own: args.has('--own'), driftOf: (modules) => lockDrift(lock, modules) })
  if (args.has('--say')) {
    const would = plan.do === 'keep' || plan.do === 'say' ? '' : plan.do === 'link' ? 'would link the main checkout: ' : plan.do === 'own' ? 'would make a node_modules of its own: ' : 'would install: '
    say(`packages: ${would}${plan.words}`)
    say('typecheck and build: run without --say to see')
    process.exit(0)
  }
  let ok = carryOut(plan, root, main, lock, copy)
  // A folder that already had its own node_modules: the packages --copy names lose their hard links in place.
  if (ok && plan.do !== 'own' && copy.size) {
    if (modulesState(root).kind !== 'dir') {
      say('packages: --copy needs a node_modules of its own here; this one is a link (run with --own)')
      ok = false
    } else for (const name of copy) if (unshare(join(root, 'node_modules'), name)) say(`packages: ${name} is real copies now; editing it leaves the main checkout's alone`)
  }

  if (existsSync(join(root, 'node_modules/typescript'))) {
    const infoDir = infoDirOf(gitDir, root)
    const warmed = warmCheckout(root, infoDir)
    if (warmed) say(`typecheck: the first check starts from the check of ${warmed.tree.slice(0, 10)}${warmed.back ? `, ${warmed.back} commit${warmed.back === 1 ? '' : 's'} back` : ", this commit's own tree"}; it reads what changed since`)
    else if (existsSync(join(infoDir, 'web.tsbuildinfo')) && existsSync(join(infoDir, 'node.tsbuildinfo'))) say('typecheck: this folder has its own build info; a check reads what changed since the last one')
    else say('typecheck: no seed within reach of this commit; the first check reads everything, later ones what changed')
    const build = spawnSync(process.execPath, ['scripts/build-changed.ts', '--say'], { cwd: root, encoding: 'utf8' })
    for (const line of (build.stdout ?? '').split('\n').filter(Boolean)) say(`build: ${line}`)
  }
  process.exit(ok ? 0 : 1)
}
