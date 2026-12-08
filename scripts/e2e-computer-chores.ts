/**
 * The chore bench, one command (docs/computer-protocol.md §21.8; docs/agents/computer-use.md "The bench"):
 * the chore set (scripts/lib/choreTasks.ts) run three ways, one after the other, with the same brief and
 * the same Away settings — our tools from a Mac thread, our tools from a box thread over the Mac bridge,
 * and Codex's own computer use (cua_repl) from a Codex thread on the Mac — then one JSON file and one
 * short markdown table of passes, calls, seconds, front takes and pointer moves per task and way
 * (choreBench.ts).
 *
 * It refuses to start unless the installed app's Away switch for Code is on and the Mac has had no input
 * for two minutes, and it checks both again before each way. Each way is scripts/e2e-computer-bench.ts
 * `--set chores`, which removes its scratch windows, profiles and files on any exit; this command then
 * looks for anything of the bench still alive or in the Trash and removes it.
 *
 * Run on the Mac, under the installed Docket.app so TCC answers for it, while the person is away:
 *   bun run script:e2e-computer-chores                       (all three ways; the box way needs TC_BOX_CLONE)
 *   bun run script:e2e-computer-chores -- --ways mac,codex --tasks chore-form-chrome,chore-menu-bar --models gpt-6.1-sol,claude-opus-5-5
 *   bun run script:e2e-computer-chores -- --merge mac.json box.json codex.json   (the result from saved reports; any host)
 */
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CHORE_TASKS } from './lib/choreTasks'
import { CHORE_WAYS, awayCodeOf, choreRefusal, hidIdleSeconds, mergeChores, renderChores, WAY_NAMES, type ChorePreflight, type ChoreWay } from './lib/choreBench'
import type { BenchReport } from './lib/computerBench'
import { readMacScreen, type MacScreen } from './lib/macScreen'

const USAGE = 'usage: bun run script:e2e-computer-chores -- [--ways mac,box,codex] [--tasks a,b] [--models a,b] [--out <dir>] | --merge <report.json>…'

interface ChoreArgs {
  ways: ChoreWay[]
  tasks: string[] | null
  models: string[] | null
  out: string | null
  merge: string[] | null
}

export function parseChoreArgs(argv: readonly string[]): ChoreArgs {
  const out: ChoreArgs = { ways: [...CHORE_WAYS], tasks: null, models: null, out: null, merge: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const value = (): string => {
      const v = argv[++i]
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value\n${USAGE}`)
      return v
    }
    const list = (): string[] => value().split(',').map((s) => s.trim()).filter(Boolean)
    if (a === '--') continue
    if (a === '--ways') {
      const ways = list()
      for (const w of ways) if (!CHORE_WAYS.includes(w as ChoreWay)) throw new Error(`--ways takes ${CHORE_WAYS.join(', ')} (got ${w})`)
      out.ways = ways as ChoreWay[]
    } else if (a === '--tasks') {
      out.tasks = list()
      for (const t of out.tasks) if (!CHORE_TASKS.some((c) => c.id === t)) throw new Error(`no chore task ${t} (tasks: ${CHORE_TASKS.map((c) => c.id).join(', ')})`)
    } else if (a === '--models') out.models = list()
    else if (a === '--out') out.out = value()
    else if (a === '--merge') {
      out.merge = [value()]
      while (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) out.merge.push(argv[++i])
    } else throw new Error(`unknown argument ${a}\n${USAGE}`)
  }
  return out
}

/** The bench's own arguments for one way. */
export function wayArgs(way: ChoreWay, o: { round: string; reportTo: string; tasks: string[] | null; models: string[] | null }): string[] {
  return [
    '--set',
    'chores',
    ...(way === 'codex' ? ['--reference', 'codex'] : way === 'box' ? ['--host', 'box'] : []),
    '--round',
    o.round,
    '--report-to',
    o.reportTo,
    ...(o.tasks ? ['--tasks', o.tasks.join(',')] : []),
    // Codex's way runs the model its own computer use runs as; --models picks our lanes only.
    ...(o.models && way !== 'codex' ? ['--models', o.models.join(',')] : [])
  ]
}

const log = (line: string): void => console.log(`[chores ${new Date().toISOString().slice(11, 19)}] ${line}`)
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

// ── the Mac's state ─────────────────────────────────────────────────────

/** The installed app's database; the bench only reads its settings row, read-only. */
const APP_DB = join(homedir(), 'Library/Application Support/Docket/docket.db')

async function readAwayCode(): Promise<boolean | null> {
  if (!existsSync(APP_DB)) return null
  try {
    // bun's own driver, read-only: a second writer on the installed app's database freezes its threads (CLAUDE.md)
    const sqlite = 'bun:sqlite'
    const { Database } = (await import(sqlite)) as { Database: new (path: string, o: { readonly: boolean }) => { prepare(sql: string): { get(...a: unknown[]): unknown }; close(): void } }
    const db = new Database(APP_DB, { readonly: true })
    try {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('away') as { value: string } | null
      return awayCodeOf(row?.value)
    } finally {
      db.close()
    }
  } catch {
    return null
  }
}

function readIdleSeconds(): number {
  try {
    return hidIdleSeconds(execFileSync('ioreg', ['-c', 'IOHIDSystem', '-d', '4'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })) ?? 0
  } catch {
    return 0
  }
}

async function preflight(logDir: string): Promise<ChorePreflight> {
  let screen: MacScreen | null = null
  for (let i = 0; i < 3 && !screen; i++) screen = readMacScreen(logDir)
  return { awayCode: await readAwayCode(), idleSeconds: readIdleSeconds(), locked: screen?.locked ?? false, asleep: screen?.asleep ?? false }
}

/** Waits up to `maxMs` for the gate to pass; the last refusal if it never does. Away turned off stops the wait at once. */
async function gate(logDir: string, maxMs: number): Promise<string | null> {
  const until = Date.now() + maxMs
  for (;;) {
    const p = await preflight(logDir)
    const refusal = choreRefusal(p)
    if (!refusal) return null
    if (p.awayCode !== true || Date.now() >= until) return refusal
    await sleep(15_000)
  }
}

// ── what the bench leaves ───────────────────────────────────────────────

/** Pids of the bench's own scratch apps still alive: TC Chores, the chore Electron app, Chrome or Aside on a bench profile. */
function strayPids(): { pid: number; what: string }[] {
  let ps = ''
  try {
    ps = execFileSync('ps', ['-axo', 'pid=,args='], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  } catch {
    return []
  }
  const out: { pid: number; what: string }[] = []
  for (const line of ps.split('\n')) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line)
    if (!m) continue
    const args = m[2]
    const what = /TC Chores\.app\/Contents\/MacOS\//.test(args)
      ? 'TC Chores'
      : /scripts\/mac\/chores-electron/.test(args)
        ? 'the chore Electron app'
        : /--user-data-dir=\/(private\/)?tmp\/tc-computer-bench\//.test(args) && !/--type=/.test(args)
          ? 'a browser on a bench profile'
          : null
    if (what) out.push({ pid: Number(m[1]), what })
  }
  return out
}

async function sweep(): Promise<string[]> {
  const notes: string[] = []
  for (const s of strayPids()) {
    try {
      process.kill(s.pid, 'SIGKILL')
      notes.push(`stopped ${s.what} (pid ${s.pid})`)
    } catch {
      /* gone already */
    }
  }
  // The Trash: only the bench's own name-shaped items (fieldTasks.ts benchTrashNames), through Finder.
  await runBench(['--clean-trash', 'all-bench'], true)
  return notes
}

// ── one way ─────────────────────────────────────────────────────────────

let child: ReturnType<typeof spawn> | null = null

function runBench(args: string[], quiet = false): Promise<number> {
  return new Promise((done) => {
    child = spawn(process.execPath, ['run', 'script:e2e-computer-bench', '--', ...args], { stdio: quiet ? 'ignore' : 'inherit', env: process.env })
    child.on('exit', (code, signal) => {
      child = null
      done(code ?? (signal ? 143 : 1))
    })
  })
}

// ── the run ─────────────────────────────────────────────────────────────

async function main(): Promise<number> {
  let args: ChoreArgs
  try {
    args = parseChoreArgs(process.argv.slice(2))
  } catch (e) {
    console.error((e as Error).message)
    return 2
  }
  const tasks = args.tasks ?? CHORE_TASKS.map((t) => t.id)
  if (args.merge) {
    const result = mergeChores(args.merge.map((p) => JSON.parse(readFileSync(p, 'utf8')) as BenchReport), { tasks })
    process.stdout.write(renderChores(result))
    return 0
  }
  if (process.platform !== 'darwin') {
    console.log('skipped: macOS only (the bench drives a Mac; --merge works anywhere)')
    return 0
  }
  const started = Date.now()
  const stamp = new Date(started).toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const out = args.out ?? join(homedir(), 'tc-chores-bench', stamp)
  mkdirSync(out, { recursive: true })
  const logDir = join(out, '.screen')

  const refusal = await gate(logDir, 0)
  if (refusal) {
    console.log(refusal)
    return 1
  }
  if (args.ways.includes('box') && !process.env.TC_BOX_CLONE) {
    console.log('refused: the box way needs TC_BOX_CLONE (this commit cloned and built on the box); pass --ways mac,codex to run without it')
    return 1
  }
  for (const sig of ['SIGINT', 'SIGTERM'] as const)
    process.on(sig, () => {
      log(`${sig}: stopping the running way; it removes what it made`)
      child?.kill('SIGTERM')
    })

  const reports: BenchReport[] = []
  const missing: { way: ChoreWay; reason: string }[] = []
  let stop: string | null = null
  for (const way of args.ways) {
    if (stop) {
      missing.push({ way, reason: stop })
      continue
    }
    // The last way's own input ages out of the idle gate within two minutes; Away turned off ends the bench.
    const held = await gate(logDir, 10 * 60_000)
    if (held) {
      missing.push({ way, reason: held })
      if (held.includes('Away')) stop = held
      continue
    }
    const reportTo = join(out, `${way}.json`)
    log(`${WAY_NAMES[way]}: ${tasks.length} tasks`)
    const code = await runBench(wayArgs(way, { round: stamp, reportTo, tasks: args.tasks, models: args.models }))
    if (existsSync(reportTo)) reports.push(JSON.parse(readFileSync(reportTo, 'utf8')) as BenchReport)
    else missing.push({ way, reason: `the bench exited ${code} with no report` })
  }
  const swept = await sweep()
  rmSync(logDir, { recursive: true, force: true })
  const result = mergeChores(reports, { tasks, missing, now: Date.now() })
  writeFileSync(join(out, 'chores.json'), JSON.stringify(result, null, 2) + '\n')
  const table = renderChores(result)
  writeFileSync(join(out, 'chores.md'), table)
  console.log(table)
  log(swept.length ? `cleanup: ${swept.join('; ')}` : 'cleanup: nothing of the bench was left running')
  log(`result: ${join(out, 'chores.json')} and chores.md`)
  return missing.length ? 1 : 0
}

if (import.meta.main) process.exit(await main())
