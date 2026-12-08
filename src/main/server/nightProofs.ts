import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { COMPUTER_DUE_FILE, nightNotice, nightVerdict, parseDue, SCREEN_ROWS, type ComputerDue } from '@shared/computerProofsDue'
import type { MacPresence } from '@shared/macPresence'
import { PhaseTracker } from '@shared/releasePhases'
import { spawnLowered } from './childPriority'
import { adoptTree, killTree, treeSpawnOptions } from './procTree'
import { trackChild } from './spawnBudget'

/**
 * The computer proofs at night (docs/release-gate.md "The computer proofs at
 * night"). A publish never runs the four rows that drive his screen; when the
 * computer code changed, its proofs leave a due record in the release
 * checkout's gate dir (src/shared/computerProofsDue.ts). This Mac runs them
 * once per release, the first time Away is on for Code, the Mac has been
 * idle five minutes and the screen is unlocked and awake: the gate, from the
 * Publish checkout, as a child of this app, so the proofs hold Docket's own
 * Accessibility and Screen Recording grants. The gate's run settles the
 * record and rows-green.json itself; a red row tells him in one line.
 *
 * A touch from him ends the run at once: a listen-only watch of his keys,
 * clicks, pointer and wheel (TOUCH_SOURCE) starts first, and the gate only
 * once it is ready. Every event the computer service posts carries its mark
 * (TC_EVENT_MARK, native/tc-computer/Sources/Input/PersonMark.swift), so the
 * proofs' own input never trips it. On his touch the gate is told to stop;
 * it ends each proof with SIGTERM, and each proof closes its windows on it.
 * A stopped run settles nothing: the rows stay due for the next quiet spell.
 */

/** How often the Mac asks whether to run: Away, the screen and his idle time change on a scale of minutes. */
export const NIGHT_TICK_MS = 60_000
/** After SIGTERM, the gate ends each proof's group and SIGKILLs it 5 s later; this is the gate's own last chance. */
export const NIGHT_KILL_GRACE_MS = 10_000

/** The service's mark on every event it posts ("tccp"). */
export const TC_EVENT_MARK = 0x7463_6370

/**
 * The touch watch: prints `ready` once its monitor is up, then `person` and exits at his first key, click, pointer
 * move, drag or wheel that does not carry the service's mark. It leaves when the app that started it goes.
 */
export const TOUCH_SOURCE = String.raw`import AppKit
setvbuf(stdout, nil, _IOLBF, 0)
let mark: Int64 = ${TC_EVENT_MARK}
let parent = getppid()
let mask: NSEvent.EventTypeMask = [.keyDown, .flagsChanged, .leftMouseDown, .rightMouseDown, .otherMouseDown, .mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged, .scrollWheel]
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let monitor = NSEvent.addGlobalMonitorForEvents(matching: mask) { event in
  if event.cgEvent?.getIntegerValueField(.eventSourceUserData) == mark { return }
  print("person")
  exit(0)
}
if monitor == nil { print("refused"); exit(2) }
Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in if getppid() != parent { exit(0) } }
print("ready")
app.run()
`

/** The gate the night runs: the four screen rows asked for, measured from the release the record counts from. */
export function nightGateArgs(due: ComputerDue): string[] {
  return ['run', 'gate', '--tier', 'publish', '--computer', '--only', SCREEN_ROWS.join(','), `--after-release=${due.release}`]
}

/** The checkout must be the commit the due release was cut from, clean: the run proves that code and nothing else. */
export function checkoutRefusal(c: { head: string; dirty: boolean }, due: ComputerDue): string | null {
  if (c.dirty) return 'the release checkout has uncommitted changes'
  if (c.head !== due.head) return `the release checkout is not at v${due.version}'s commit; the next publish's proofs set it again`
  return null
}

/** A started child the runner reads lines from and stops. */
export interface NightChild {
  onLine(fn: (line: string) => void): void
  onExit(fn: () => void): void
  stop(): void
}

export interface NightProofsDeps {
  /** The Publish checkout (hostJobs.ts Publisher). */
  checkout(): string
  git(args: string[], cwd: string): Promise<string>
  /** Away is on for Code on this host. */
  away(): boolean
  presence(): MacPresence
  /** Whole seconds since his last input. */
  idleS(): number
  /** Why the checkout is taken now (a publish is running), or null. */
  busy(): string | null
  /** The touch watch, compiled into `dir`; null when it cannot be built. */
  watchTouch(dir: string): Promise<NightChild | null>
  /** The gate in the checkout, with these arguments. */
  startGate(cwd: string, args: string[]): NightChild
  /** One plain line for him. */
  tell(words: string): void
  readFile?(path: string): string | null
  log?(line: string): void
}

export class NightProofs {
  private timer: ReturnType<typeof setInterval> | null = null
  private running: { gate: NightChild | null; touch: NightChild } | null = null
  private ticking = false
  /** Why the last tick did not run them: for a look from a console. */
  last = ''

  constructor(private readonly deps: NightProofsDeps) {}

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.tick(), NIGHT_TICK_MS)
    this.timer.unref?.()
  }

  /** One look: run the rows now when everything allows it. */
  async tick(): Promise<void> {
    if (this.ticking || this.running) return
    this.ticking = true
    try {
      await this.look()
    } catch (err) {
      this.last = err instanceof Error ? err.message : String(err)
    } finally {
      this.ticking = false
    }
  }

  private async look(): Promise<void> {
    const { deps } = this
    const cwd = deps.checkout()
    const dir = join((await deps.git(['rev-parse', '--absolute-git-dir'], cwd)).trim(), 'temp-code-gate')
    const read = deps.readFile ?? readText
    const due = parseDue(read(join(dir, COMPUTER_DUE_FILE)))
    const p = deps.presence()
    const verdict = nightVerdict({ due, away: deps.away(), screen: p.screen, saver: p.saver, power: p.power, idleS: deps.idleS(), busy: deps.busy() })
    if (!verdict.run || !due) return void (this.last = verdict.run ? '' : verdict.why)
    const [porcelain, head] = await Promise.all([deps.git(['status', '--porcelain', '--untracked-files=no'], cwd), deps.git(['rev-parse', 'HEAD'], cwd)])
    const refusal = checkoutRefusal({ head: head.trim(), dirty: porcelain.trim() !== '' }, due)
    if (refusal) return void (this.last = refusal)
    // The watch first: no proof starts without it.
    const touch = await deps.watchTouch(join(dir, 'logs'))
    if (!touch) return void (this.last = 'the touch watch could not start')
    const run: { gate: NightChild | null; touch: NightChild } = { gate: null, touch }
    this.running = run
    let touched = false
    touch.onExit(() => {
      if (this.running !== run) return
      // A watch gone is as good as a touch: the run never goes on unwatched.
      touched = true
      run.gate?.stop()
      if (!run.gate) this.running = null
    })
    touch.onLine((line) => {
      if (line.trim() !== 'person' || touched) return
      touched = true
      deps.log?.('[night proofs] his touch: stopping the run')
      run.gate?.stop()
    })
    const ready = await new Promise<boolean>((resolve) => {
      touch.onLine((line) => line.trim() === 'ready' && resolve(true))
      touch.onExit(() => resolve(false))
    })
    if (!ready || touched || this.running !== run) {
      touch.stop()
      this.running = null
      return void (this.last = 'the touch watch could not start')
    }
    deps.log?.(`[night proofs] running the computer proofs for v${due.version}`)
    const phases = new PhaseTracker()
    const gate = deps.startGate(cwd, nightGateArgs(due))
    run.gate = gate
    gate.onLine((line) => phases.feed(line))
    gate.onExit(() => {
      this.running = null
      touch.stop()
      if (touched) return void (this.last = 'stopped by his touch; still due')
      const notice = nightNotice(due.version, phases.proofs)
      this.last = notice ?? `ran for v${due.version}`
      if (notice) deps.tell(notice)
    })
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.running?.gate?.stop()
    this.running?.touch.stop()
    this.running = null
  }
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** A child's stdout as lines, its exit once, and a stop that ends its whole tree (SIGTERM, then SIGKILL). */
export function nightChild(child: ChildProcess, graceMs = NIGHT_KILL_GRACE_MS): NightChild {
  const lines: ((line: string) => void)[] = []
  const exits: (() => void)[] = []
  let rest = ''
  let gone = false
  child.stdout?.on('data', (chunk: Buffer | string) => {
    rest += String(chunk)
    const cut = rest.lastIndexOf('\n') + 1
    if (!cut) return
    const whole = rest.slice(0, cut)
    rest = rest.slice(cut)
    for (const line of whole.split(/\r?\n/)) if (line) for (const fn of lines) fn(line)
  })
  const exit = (): void => {
    if (gone) return
    gone = true
    for (const fn of exits) fn()
  }
  child.once('exit', exit)
  child.once('error', exit)
  return {
    onLine: (fn) => void lines.push(fn),
    onExit: (fn) => (gone ? fn() : void exits.push(fn)),
    stop: () => {
      const pid = child.pid
      if (gone || !pid) return
      const signal = (sig: NodeJS.Signals): void => {
        if (!killTree(pid, sig)) {
          try {
            child.kill(sig)
          } catch {
            // already gone
          }
        }
      }
      signal('SIGTERM')
      const hard = setTimeout(() => !gone && signal('SIGKILL'), graceMs)
      hard.unref?.()
    }
  }
}

/** The gate through his login shell, below the server, as the Publish button's scripts run (hostJobs.ts). */
export function startNightGate(shell: string, env: NodeJS.ProcessEnv, cwd: string, args: string[]): NightChild {
  const command = ['bun', ...args].map((a) => `'${a.replace(/'/g, `'\\''`)}'`).join(' ')
  const child = trackChild(adoptTree(spawnLowered('job')(shell, ['-lc', command], { cwd, env, ...treeSpawnOptions(), stdio: ['ignore', 'pipe', 'pipe'] })))
  child.stderr?.resume()
  return nightChild(child)
}

/** Compiles TOUCH_SOURCE once per source into `dir` and starts it; null when swiftc or the start fails. */
export async function startTouchWatch(dir: string): Promise<NightChild | null> {
  const binary = join(dir, `touch-${createHash('sha256').update(TOUCH_SOURCE).digest('hex').slice(0, 12)}`)
  try {
    if (!existsSync(binary)) {
      mkdirSync(dir, { recursive: true })
      const source = `${binary}.${process.pid}.swift`
      const built = `${binary}.${process.pid}`
      writeFileSync(source, TOUCH_SOURCE)
      try {
        await new Promise<void>((resolve, reject) =>
          execFile('/usr/bin/xcrun', ['swiftc', source, '-o', built], { timeout: 180_000 }, (err) => (err ? reject(err) : resolve()))
        )
        renameSync(built, binary)
      } finally {
        rmSync(source, { force: true })
        rmSync(built, { force: true })
      }
    }
    const child = spawn(binary, [], { stdio: ['ignore', 'pipe', 'ignore'] })
    return nightChild(child, 1_000)
  } catch {
    return null
  }
}
