import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { ghCodeOf, scrubGhCodes, GH_LOGIN_ARGS, toolWay, type GhLogin, type Tool, type ToolHave, type ToolResult } from '@shared/tools'
import type { Ran } from '@shared/readiness'

/**
 * Tools and the GitHub sign-in on this computer, from his window or from afar (plan two, lane M3; docs/agents/pc-setup.md
 * "Tools and the GitHub sign-in"). `host.tools.install` installs one tool by the user-level way shared/tools.ts names,
 * one at a time, never under `sudo`, with stdin closed so nothing waits on a prompt; a way that needs an admin password
 * comes back as `listed` with its command. `host.gh.login` runs gh's own browser sign-in here and hands its one-time
 * code to whoever asked, who shows it on a card: he types it in any browser, gh finishes here and keeps its token in
 * its own store. Neither the code nor gh's output is logged or kept past the sign-in.
 *
 * For the giver and his own computers: the manage table carries both from afar (shared/manage.ts), and this host
 * refuses them when it is a given or managed computer, or the box.
 */

export interface HostToolsDeps {
  /** `process.platform`, or `box` for the headless agent host. */
  platform: string
  /** What this computer is to the box: only the giver and his own computers take these. */
  target: () => 'giver' | 'own' | 'given' | 'managed' | 'box'
  /** A short command (a `--version`), as readiness reads one. */
  run: (file: string, args: string[]) => Promise<Ran>
  /** A long one with its stdin closed. */
  spawn: (file: string, args: string[], env: NodeJS.ProcessEnv) => ChildProcessWithoutNullStreams
  env: () => Promise<NodeJS.ProcessEnv>
  /** A tool just landed: the PATH children get is read again, and Ready for work with it. */
  onInstalled?: () => void
  installTimeoutMs?: number
  codeTimeoutMs?: number
  loginTimeoutMs?: number
  now?: () => number
}

const INSTALL_TIMEOUT_MS = 15 * 60_000
const CODE_TIMEOUT_MS = 30_000
/** GitHub's device codes last 15 minutes. */
const LOGIN_TIMEOUT_MS = 15 * 60_000
const OUT_MAX = 64 * 1024

/** What this computer has to install with: Homebrew on a Mac or Linux, winget on Windows. */
export async function toolHave(platform: string, run: (file: string, args: string[]) => Promise<Ran>): Promise<ToolHave> {
  const [brew, winget] = await Promise.all([
    platform === 'win32' || platform === 'box' ? false : run('brew', ['--version']).then((r) => r.ok),
    platform === 'win32' ? run('winget', ['--version']).then((r) => r.ok) : false
  ])
  return { brew, winget }
}

const lastLine = (out: string): string =>
  out
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .pop()
    ?.slice(0, 300) ?? ''
const versionOf = (out: string): string => /\d+\.\d+(?:\.\d+)?/.exec(out)?.[0] ?? 'Installed'

interface Login {
  child: ChildProcessWithoutNullStreams
  state: GhLogin
  timer: ReturnType<typeof setTimeout>
}

export class HostTools {
  private installing: Promise<unknown> = Promise.resolve()
  private starting: Promise<GhLogin> | null = null
  private login: Login | null = null
  /** The last sign-in's end, kept for the card that asks after it. */
  private ended: GhLogin = { state: 'none' }

  constructor(private readonly deps: HostToolsDeps) {}

  private refusal(): string | null {
    const target = this.deps.platform === 'box' ? 'box' : this.deps.target()
    if (target === 'box') return 'The box keeps its own tools.'
    if (target === 'given' || target === 'managed') return 'Tools and the GitHub sign-in are set up from afar only on his own computers.'
    return null
  }


  /** Install one tool, after any install already running here. */
  install(tool: Tool): Promise<ToolResult> {
    const refused = this.refusal()
    if (refused) return Promise.reject(new Error(refused))
    const next = this.installing.then(() => this.installOne(tool))
    this.installing = next.catch(() => undefined)
    return next
  }

  private async installOne(tool: Tool): Promise<ToolResult> {
    const before = await this.deps.run(tool, ['--version'])
    if (before.ok) return { tool, state: 'present', line: versionOf(before.out) }
    const way = toolWay(tool, this.deps.platform, await toolHave(this.deps.platform, this.deps.run))
    if (way.kind === 'listed') return { tool, state: 'listed', line: way.line }
    const env = { ...(await this.deps.env()), NONINTERACTIVE: '1', HOMEBREW_NO_AUTO_UPDATE: '1' }
    const ran = await this.runLong(way.file, way.args, env)
    if (!ran.ok) return { tool, state: 'failed', line: ran.missing ? `${way.file} is not on this computer` : lastLine(ran.out) || 'The installer stopped with no words' }
    this.deps.onInstalled?.()
    const after = await this.deps.run(tool, ['--version'])
    if (after.ok) return { tool, state: 'installed', line: versionOf(after.out) }
    return { tool, state: 'failed', line: 'Installed, but Docket does not find it yet: restart Docket on that computer' }
  }

  private runLong(file: string, args: string[], env: NodeJS.ProcessEnv): Promise<Ran> {
    return new Promise((resolve) => {
      let out = ''
      let child: ChildProcessWithoutNullStreams
      try {
        child = this.deps.spawn(file, args, env)
      } catch {
        resolve({ ok: false, out: '', missing: true })
        return
      }
      const heard = (chunk: Buffer | string): void => {
        out = (out + String(chunk)).slice(-OUT_MAX)
      }
      child.stdout.on('data', heard)
      child.stderr.on('data', heard)
      child.stdin.on('error', () => undefined)
      child.stdin.end()
      const timer = setTimeout(() => {
        out += '\nIt ran past 15 minutes and was stopped'
        child.kill()
      }, this.deps.installTimeoutMs ?? INSTALL_TIMEOUT_MS)
      child.once('error', (err: NodeJS.ErrnoException) => {
        clearTimeout(timer)
        resolve({ ok: false, out, ...(err.code === 'ENOENT' ? { missing: true } : {}) })
      })
      child.once('close', (code) => {
        clearTimeout(timer)
        resolve({ ok: code === 0, out })
      })
    })
  }

  /** The sign-in as it stands: waiting with its code, its end, or none. */
  read(): GhLogin {
    return this.login?.state ?? this.ended
  }

  /**
   * Start gh's browser sign-in here, or answer the one already waiting. Answers once gh printed its code, or with
   * gh's own reason when it ended first.
   */
  async start(): Promise<GhLogin> {
    const refused = this.refusal()
    if (refused) throw new Error(refused)
    if (this.starting) return this.starting
    if (this.login) return this.login.state
    const starting = this.startLogin()
    this.starting = starting
    try {
      return await starting
    } finally {
      if (this.starting === starting) this.starting = null
    }
  }

  private async setupGit(account: string | null): Promise<GhLogin> {
    // Keep only the exit status. Readiness checks the actual helper on the next read.
    const ok = await this.deps.run('gh', ['auth', 'setup-git', '--hostname', 'github.com']).then(r => r.ok, () => false)
    return ok ? { state: 'done', account } : { state: 'done', account, gitSetupFailed: true }
  }

  private async startLogin(): Promise<GhLogin> {
    const status = await this.deps.run('gh', ['auth', 'status', '--hostname', 'github.com'])
    if (status.missing) throw new Error('Install gh on that computer first.')
    if (status.ok) return (this.ended = await this.setupGit(/Logged in to \S+ (?:account|as) (\S+)/.exec(status.out)?.[1] ?? null))
    // No browser opens there: the code is typed in his. A command that does nothing stands in for one.
    const env: NodeJS.ProcessEnv = { ...(await this.deps.env()), GH_BROWSER: this.deps.platform === 'win32' ? 'cmd /c rem' : 'true' }
    delete env.DISPLAY
    delete env.WAYLAND_DISPLAY
    const child = this.deps.spawn('gh', GH_LOGIN_ARGS, env)
    const now = this.deps.now ?? Date.now
    const timeout = this.deps.loginTimeoutMs ?? LOGIN_TIMEOUT_MS
    const login: Login = { child, state: { state: 'none' }, timer: setTimeout(() => this.cancel('The code was not typed in time.'), timeout) }
    this.login = login
    let out = ''
    const heard = (chunk: Buffer | string): void => {
      if (out.length < OUT_MAX) out += String(chunk)
      if (login.state.state === 'none') {
        const code = ghCodeOf(out)
        if (code) login.state = { state: 'waiting', ...code, until: now() + timeout }
      }
    }
    child.stdout.on('data', heard)
    child.stderr.on('data', heard)
    child.stdin.on('error', () => undefined)
    // gh asks for Enter before it opens a browser only at a terminal; stdin closed, it goes straight on.
    child.stdin.end()
    const ended = new Promise<void>((resolve) => {
      let finished = false
      const finish = async (code: number | null): Promise<void> => {
        if (finished) return
        finished = true
        clearTimeout(login.timer)
        if (this.login !== login) return resolve()
        const account = /Logged in as (\S+)/.exec(out)?.[1] ?? null
        const result: GhLogin = code === 0 ? await this.setupGit(account) : { state: 'failed', reason: lastLine(scrubGhCodes(out)) || 'gh stopped before the sign-in finished.' }
        if (this.login === login) {
          this.login = null
          this.ended = result
        }
        resolve()
      }
      child.once('close', finish)
      child.once('error', () => finish(null))
    })
    await new Promise<void>((resolve) => {
      const wait = setTimeout(resolve, this.deps.codeTimeoutMs ?? CODE_TIMEOUT_MS)
      const look = (): void => {
        if (login.state.state !== 'none') done()
      }
      const done = (): void => {
        clearTimeout(wait)
        child.stdout.off('data', look)
        child.stderr.off('data', look)
        resolve()
      }
      child.stdout.on('data', look)
      child.stderr.on('data', look)
      void ended.then(done)
      look()
    })
    if (login.state.state !== 'none') return login.state
    if (this.login === login) this.cancel('gh gave no code.')
    await ended
    if (this.ended.state === 'failed') throw new Error(this.ended.reason)
    return this.ended
  }

  /** Stop a sign-in that waits for its code. */
  cancel(reason = 'Stopped.'): GhLogin {
    const login = this.login
    if (!login) return this.ended
    this.login = null
    this.starting = null
    clearTimeout(login.timer)
    login.child.kill()
    this.ended = { state: 'failed', reason }
    return this.ended
  }

  /** The server is going: no sign-in outlives it. */
  close(): void {
    this.cancel()
  }
}
