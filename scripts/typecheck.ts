#!/usr/bin/env bun
/**
 * `bun run typecheck`: tsc for the main process and for the renderer at
 * once, then nothing else to wait for but the two Swift checks, which run
 * beside them. Each command's output is printed whole, in list order, once
 * all have ended.
 *
 * tsc here is TypeScript 7, the native compiler, installed as
 * `typescript-native`. The 5.x `typescript` stays beside it for what needs
 * its API (eslint, the guard tests, scripts that parse source), and
 * `bunx tsc` is still that one: docs/agents/releases.md "The compiler". A
 * node_modules with no native compiler yet is checked with 5.x, and says so.
 *
 * Each tsc is incremental, its build info kept per checkout in
 * <git-dir>/temp-code-tsc (node_modules/.cache/temp-code-tsc outside git), so
 * a second run checks only the files that changed and those that read them.
 *
 * `bun run typecheck:node` and `typecheck:web` (`bun scripts/typecheck.ts
 * node|web`) run one tsc alone on the same build info, and no Swift check.
 *
 * A checkout with no build info (a new worktree, one of the app's own
 * checkouts made again) starts from a seed: the build info of a green check
 * of the nearest commit behind it, kept by tree under the repo's common git
 * dir (scripts/lib/tscSeed.ts, docs/agents/releases.md). A seed warms and
 * decides nothing: tsc runs on the files as they are, and checks again every
 * file whose text differs from the seed's and every file that reads one. A
 * green check of a clean tree, in a detached checkout or on the project's
 * branch, leaves its build info as that tree's seed.
 */
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { BUILD_HEAP_MB } from './lib/buildHeap'
import { compilerOf, keepCheckoutSeed, NATIVE, SEED_PROJECTS, warmCheckout, type Compiler, type SeedProject } from './lib/tscSeed'

/** What starts each compiler. The native one by path: both packages have a `tsc`, and `bunx tsc` finds the 5.x one. */
const START: Record<Compiler['name'], string[]> = {
  [NATIVE]: ['bun', `node_modules/${NATIVE}/bin/tsc`],
  typescript: ['bunx', 'tsc']
}

/** The four commands, run at once; with `only`, the tsc of those projects alone. */
export function typecheckCommands(infoDir: string, only: readonly SeedProject[] = [], compiler: Compiler['name'] = NATIVE): string[][] {
  const tsc = (name: SeedProject): string[] => [
    ...START[compiler],
    '--noEmit',
    '-p',
    `tsconfig.${name}.json`,
    '--composite',
    'false',
    '--incremental',
    '--tsBuildInfoFile',
    join(infoDir, `${name}.tsbuildinfo`)
  ]
  if (only.length) return SEED_PROJECTS.filter((name) => only.includes(name)).map(tsc)
  return [
    tsc('node'),
    tsc('web'),
    ['bun', 'scripts/gen-swift-contract.ts', '--check'],
    ['bun', 'scripts/gen-swift-computer.ts', '--check']
  ]
}

/** The projects named on the command line (`node`, `web`); none means the whole check. Throws on any other word. */
export function projectsAsked(args: readonly string[]): SeedProject[] {
  const unknown = args.filter((a) => !(SEED_PROJECTS as readonly string[]).includes(a))
  if (unknown.length) throw new Error(`typecheck takes ${SEED_PROJECTS.join(' or ')}, not ${unknown.join(' ')}`)
  return SEED_PROJECTS.filter((name) => args.includes(name))
}

/** Where the build info lives: the checkout's own git dir, so worktrees sharing one node_modules never share it. */
export function infoDirOf(gitDir: string | null, cwd: string): string {
  return gitDir ? join(gitDir, 'temp-code-tsc') : join(cwd, 'node_modules', '.cache', 'temp-code-tsc')
}

/**
 * A 5.x tsc's environment: node's heap at the build's size, since the main process's check needs 4.8 GB cold, past
 * node's default. The native compiler has no such limit. A NODE_OPTIONS heap already set is kept.
 */
export function tscEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const options = env.NODE_OPTIONS ?? ''
  if (/--max[-_]old[-_]space[-_]size=/.test(options)) return env
  return { ...env, NODE_OPTIONS: `${options} --max-old-space-size=${BUILD_HEAP_MB}`.trim() }
}

function run(cmd: string[]): Promise<{ cmd: string[]; code: number; out: string }> {
  return new Promise((done) => {
    let out = ''
    const child = spawn(cmd[0], cmd.slice(1), { stdio: ['ignore', 'pipe', 'pipe'], env: cmd[1] === 'tsc' ? tscEnv(process.env) : process.env })
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    child.on('error', (err) => done({ cmd, code: 1, out: out + String(err) }))
    child.on('close', (code) => done({ cmd, code: code ?? 1, out }))
  })
}

if (import.meta.main) {
  let only: SeedProject[]
  try {
    only = projectsAsked(process.argv.slice(2))
  } catch (err) {
    console.error((err as Error).message)
    process.exit(64)
  }
  const compiler = compilerOf('node_modules')
  if (!compiler) {
    console.error('typecheck: no TypeScript in node_modules here, so nothing was checked: run `bun run ready`')
    process.exit(1)
  }
  if (compiler.name !== NATIVE) console.log(`typecheck: the native compiler is not installed here (\`bun install\` in the main checkout adds it): checking with TypeScript ${compiler.version}, which takes longer`)
  const git = spawnSync('git', ['rev-parse', '--absolute-git-dir'], { encoding: 'utf8' })
  const infoDir = infoDirOf(git.status === 0 ? git.stdout.trim() : null, process.cwd())
  mkdirSync(infoDir, { recursive: true })
  try {
    const warmed = warmCheckout(process.cwd(), infoDir, only.length ? only : SEED_PROJECTS)
    if (warmed) console.log(`typecheck: no build info here yet; starting from the check of ${warmed.tree.slice(0, 10)}${warmed.back ? `, ${warmed.back} commit${warmed.back === 1 ? '' : 's'} back` : ''} (${warmed.planted.join(', ')})`)
  } catch {
    /* no seed: the check runs cold */
  }
  const results = await Promise.all(typecheckCommands(infoDir, only, compiler.name).map(run))
  for (const r of results) {
    if (r.out.trim()) process.stdout.write(`$ ${r.cmd.join(' ')}\n${r.out}${r.out.endsWith('\n') ? '' : '\n'}`)
  }
  const failed = results.filter((r) => r.code !== 0)
  for (const r of failed) console.error(`✗ ${r.cmd.slice(0, 5).join(' ')} exited ${r.code}`)
  // Both projects green on a clean tree: the next checkout of this tree starts from here.
  if (!failed.length && !only.length) {
    try {
      keepCheckoutSeed(process.cwd(), infoDir)
    } catch {
      /* a seed is a help, never a reason to fail a green check */
    }
  }
  process.exit(failed.length ? 1 : 0)
}
