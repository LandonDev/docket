import { spawn, type ChildProcess } from 'node:child_process'
import { getHeapStatistics } from 'node:v8'
import { BUILD_PARTS, type BuildPart } from './buildParts'

/**
 * The build's processes and their heap. electron-vite builds main, preload
 * and the renderer in one node process, and on 2026-11-23 the renderer took
 * that process past node's default heap limit of about 4 GB (the release gate
 * died "JavaScript heap out of memory"; the measure is in
 * .temp-code/plans/landed/F-build-heap.md). Every caller starts the process
 * its own way (`bun run build`, the gate's step, release-publish.sh, the box's
 * installed box-update lib, the Windows build, a proof's execFileSync) and none
 * can hand node a flag before it starts, but all of them load
 * electron.vite.config.ts. So the config asks `buildHold` first: the process
 * the caller started runs the same command again for each part in turn, each
 * in a new node with BUILD_HEAP_MB, so the renderer never starts in a heap main
 * has filled; then it builds the hosted pages and leaves with the status
 * (docs/agents/releases.md "The build's processes").
 *
 * Never two parts at once: main beside the renderer held 7.9 GB 97 s in, with
 * both still short of their peaks (the box, 2026-12-24), and a thread's tool
 * call may hold 8 GiB (docs/box.md "The memory cap").
 */
export const BUILD_HEAP_MB = 8192

/** Set on a child, so a child that still finds a small heap never runs another. */
export const BUILD_HEAP_ENV = 'TEMP_CODE_BUILD_HEAP'

/**
 * The one part a child builds, `<part>@<its parent's pid>`. It holds only in a
 * process that parent started: one left in a shell names another pid, is
 * passed over, and the build is whole.
 */
export const BUILD_ONE_ENV = 'TEMP_CODE_BUILD_ONE'

/** The part this process was started to build by a build's parent, or null. */
export function buildOne(env: Readonly<Record<string, string | undefined>> = process.env, ppid: number = process.ppid): BuildPart | null {
  const [part, pid] = (env[BUILD_ONE_ENV] ?? '').split('@')
  return Number(pid) === ppid && (BUILD_PARTS as readonly string[]).includes(part) ? (part as BuildPart) : null
}

export interface HeapProcess {
  argv: readonly string[]
  execArgv: readonly string[]
  env: Readonly<Record<string, string | undefined>>
  /** v8's heap_size_limit, in bytes. */
  heapLimit: number
  /** Bun runs the CLI on JavaScriptCore, which has no such flag. */
  bun: boolean
}

/** The node arguments of a child, or null when this process builds itself: it is a child, or no build. */
export function heapRerunArgs(p: HeapProcess): string[] | null {
  const [, script = '', command] = p.argv
  if (p.bun || command !== 'build' || !/electron-vite/.test(script) || p.env[BUILD_HEAP_ENV]) return null
  const heap = Math.max(Math.floor(p.heapLimit / (1024 * 1024)), BUILD_HEAP_MB)
  return [...p.execArgv.filter((a) => !a.startsWith('--max-old-space-size')), `--max-old-space-size=${heap}`, ...p.argv.slice(1)]
}

export interface Step {
  name: string
  start: () => ChildProcess
}

/** Runs each step when the one before has ended well. `done` is the build's status: the first failure's, after which nothing starts, or 0. */
export function runInTurn(steps: readonly Step[], say: (words: string) => void = console.log): { done: Promise<number>; stop: (signal: NodeJS.Signals) => void } {
  let child: ChildProcess | null = null
  let stopped = false
  const run = async (): Promise<number> => {
    const took: string[] = []
    const began = Date.now()
    for (const { name, start } of steps) {
      const at = Date.now()
      const running = (child = start())
      const { code, why } = await new Promise<{ code: number; why: string }>((resolve) => {
        running.on('error', (err) => resolve({ code: 1, why: `could not start: ${err.message}` }))
        running.on('exit', (exit, signal) => resolve({ code: exit ?? 1, why: `failed (${signal ?? `exit ${exit}`})` }))
      })
      if (code || stopped) {
        say(`build: ${name} ${code ? why : 'was the last: the build was stopped'}`)
        return code || 1
      }
      took.push(`${name} ${((Date.now() - at) / 1000).toFixed(1)} s`)
    }
    say(`build: ${took.join(', ')}; ${((Date.now() - began) / 1000).toFixed(1)} s in all`)
    return 0
  }
  return {
    done: run(),
    stop: (signal) => {
      stopped = true
      child?.kill(signal)
    }
  }
}

/**
 * The config's export while the children run: electron-vite awaits a config
 * function, and this one never settles; the last child's end ends the parent.
 * `parts` are those asked for (null: all), and `hosted` starts the hosted
 * pages' build, a part of the renderer's. Null when this process builds itself.
 */
export function buildHold(parts: readonly BuildPart[] | null, hosted: () => ChildProcess): (() => Promise<never>) | null {
  const args = heapRerunArgs({
    argv: process.argv,
    execArgv: process.execArgv,
    env: process.env,
    heapLimit: getHeapStatistics().heap_size_limit,
    bun: Boolean(process.versions.bun)
  })
  if (!args) {
    if (process.env[BUILD_HEAP_ENV] && process.env[BUILD_ONE_ENV] && !buildOne()) throw new Error('the build that started this part is gone')
    return null
  }
  return () =>
    new Promise<never>(() => {
      const steps: Step[] = BUILD_PARTS.filter((part) => (parts ?? BUILD_PARTS).includes(part)).map((part) => ({
        name: part,
        start: () => spawn(process.execPath, args, { stdio: 'inherit', env: { ...process.env, [BUILD_HEAP_ENV]: String(BUILD_HEAP_MB), [BUILD_ONE_ENV]: `${part}@${process.pid}` } })
      }))
      if (steps.some((step) => step.name === 'renderer')) steps.push({ name: 'hosted pages', start: hosted })
      const build = runInTurn(steps)
      // A caller that ends the parent by its pid (Windows has no process group) ends the build with it.
      for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => build.stop(sig))
      void build.done.then((code) => process.exit(code))
    })
}
