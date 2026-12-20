import type { ChildProcess } from 'node:child_process'
import { aimLine, parseAimLine, type AimIn, type AimOut } from '@shared/aim'

/**
 * The aim engine's child (`tc-computer aim`, docs/computer-protocol.md §32)
 * and its lines. One long-lived process, kept up with backoff as the appshot
 * helper's monitor is: a second after it dies, doubling to thirty, back to
 * one once it says `ready`. A base built before the engine has no `aim`: its
 * `tc-computer` exits without ever saying `ready`, and after two such runs
 * the engine is called unsupported and nothing starts it again, so the old
 * helper can go on answering the double ⌘ (appshots.ts).
 */

export const BACKOFF_START_MS = 1_000
export const BACKOFF_MAX_MS = 30_000
/** Runs that may end with no `ready` before the engine is called unsupported. */
export const UNREADY_RUNS = 2

export interface EngineDeps {
  /** Start the child with these arguments; its stdin and stdout are pipes. */
  spawn(args: string[]): ChildProcess
  /** The arguments now: they follow his settings, so they are asked at each start. */
  args(): string[]
  onLine(line: AimOut): void
  /** The child ended, by itself or by `stop`: an aim under way is over. */
  onDown(): void
  /** No `aim` in this base. */
  onUnsupported(): void
  setTimeout?: (fn: () => void, ms: number) => { unref?: () => void }
}

export class AimEngine {
  private child: ChildProcess | null = null
  private backoffMs = BACKOFF_START_MS
  private unready = 0
  private stopped = false
  private unsupported = false
  private startedWith = ''
  ready = false

  constructor(private readonly deps: EngineDeps) {}

  get up(): boolean {
    return this.child !== null
  }

  start(): void {
    if (this.child || this.unsupported) return
    this.stopped = false
    const args = this.deps.args()
    this.startedWith = args.join('\0')
    let child: ChildProcess
    try {
      child = this.deps.spawn(args)
    } catch {
      return this.down(null)
    }
    this.child = child
    let said = false
    let buf = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      buf += chunk.toString()
      let nl: number
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = parseAimLine(buf.slice(0, nl))
        buf = buf.slice(nl + 1)
        if (!line || this.child !== child) continue
        if (line.type === 'ready') {
          said = true
          this.ready = true
          this.unready = 0
          this.backoffMs = BACKOFF_START_MS
        }
        this.deps.onLine(line)
      }
    })
    // A write to a child that is going must not throw into the process.
    child.stdin?.on('error', () => undefined)
    const ended = (): void => {
      if (this.child !== child) return // superseded or stopped
      if (!said) this.unready += 1
      this.down(child)
    }
    child.on('exit', ended)
    child.on('error', ended)
  }

  private down(child: ChildProcess | null): void {
    if (child && this.child !== child) return
    this.child = null
    this.ready = false
    this.deps.onDown()
    if (this.stopped) return
    if (this.unready >= UNREADY_RUNS) {
      this.unsupported = true
      return this.deps.onUnsupported()
    }
    const wait = this.backoffMs
    this.backoffMs = Math.min(this.backoffMs * 2, BACKOFF_MAX_MS)
    const timer = (this.deps.setTimeout ?? setTimeout)(() => {
      if (!this.stopped) this.start()
    }, wait)
    timer.unref?.()
  }

  /** One line to the engine; false when it is not up. */
  write(input: AimIn): boolean {
    const stdin = this.child?.stdin
    if (!stdin || stdin.destroyed) return false
    stdin.write(aimLine(input))
    return true
  }

  /** His settings changed what the engine is started with: start it again, between aims. */
  restartIfChanged(): void {
    if (!this.child || this.deps.args().join('\0') === this.startedWith) return
    const child = this.child
    this.child = null
    this.ready = false
    child.kill()
    this.deps.onDown()
    this.start()
  }

  stop(): void {
    this.stopped = true
    const child = this.child
    this.child = null
    this.ready = false
    child?.kill()
  }
}
