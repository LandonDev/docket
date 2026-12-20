import { access, constants } from 'node:fs/promises'
import type { KeyItem } from '@shared/keys'
import type { KeysSource, SignInSecret } from './broker'

/**
 * 1Password itself, through its CLI (`op`) signed in by the desktop app: the app's "Integrate with 1Password CLI"
 * setting, so every use is unlocked by his Touch ID in 1Password's own prompt and no token is ever stored. The plan
 * names the SDK first and the CLI as the known fallback; the CLI comes first here because it needs no new package in a
 * public repo, it works with a Personal account, and its list carries each login's username without revealing a
 * secret (`additional_information`). UNPROVEN: no 1Password was touched to build this (docs/agents/browser-b4-handoff.md
 * names his steps to try it).
 *
 * The session: 1Password binds the CLI's approval to the terminal it runs in (its tty and that tty's start time) and keeps
 * it up to 12 hours. A thread's shell runs with no terminal, as a bare-pipe `op` would, so the two could count as one
 * session and his whole vault would open to the thread with no prompt. So every `op` runs on a pseudo-terminal of its
 * own that only main holds and that ends with the call (`runOnPty`): no thread has that tty, and no approval outlives
 * the call. UNPROVEN until he tries it (the hand-off's steps: a thread's own `op item list` must ask him again).
 *
 * Walls: the binary is one of two fixed paths, never looked up on PATH; it runs with no shell and a bare environment;
 * an item id must look like 1Password's own (26 letters and digits), so nothing a thread names becomes a flag; its
 * output is parsed here and never logged, and its errors are dropped, never quoted.
 */

const OP_PATHS = ['/opt/homebrew/bin/op', '/usr/local/bin/op']
const ID = /^[a-z0-9]{26}$/
const TIMEOUT_MS = 60_000
const MAX_BYTES = 8 * 1024 * 1024

interface OpListed {
  id: string
  title?: string
  vault?: { id?: string; name?: string }
  additional_information?: string
  urls?: { href?: string }[]
}
interface OpField {
  id?: string
  type?: string
  purpose?: string
  value?: string
  totp?: string
}

export type Run = (file: string, args: string[]) => Promise<string>

/** The part of node-pty the runner uses: a terminal of its own for one program. */
export interface PtyLike {
  onData(fn: (data: string) => void): unknown
  onExit(fn: (e: { exitCode: number }) => void): unknown
  kill(): void
}
export type SpawnPty = (file: string, args: string[], opts: { name: string; cols: number; rows: number; cwd: string; env: Record<string, string> }) => PtyLike

/** The fixed environment `op` runs in: nothing of Docket's or a thread's. */
export const opEnv = (): Record<string, string> => ({
  HOME: process.env['HOME'] ?? '',
  USER: process.env['USER'] ?? '',
  TMPDIR: process.env['TMPDIR'] ?? '/tmp',
  LANG: 'en_US.UTF-8',
  PATH: '/usr/bin:/bin',
  TERM: 'dumb',
  NO_COLOR: '1'
})

/**
 * One `op` on a pseudo-terminal of its own, held by main alone and gone with the call: no shell, the fixed
 * environment, at most `MAX_BYTES` read, killed past `TIMEOUT_MS`. A failure is one fixed error, never its output.
 */
export const runOnPty =
  (spawnPty: () => Promise<SpawnPty>): Run =>
  async (file, args) => {
    const spawn = await spawnPty()
    return new Promise((resolve, reject) => {
      const p = spawn(file, args, { name: 'dumb', cols: 4096, rows: 24, cwd: process.env['HOME'] || '/', env: opEnv() })
      let out = ''
      let over = false
      const timer = setTimeout(() => p.kill(), TIMEOUT_MS)
      p.onData((d) => {
        if (out.length + d.length > MAX_BYTES) {
          over = true
          p.kill()
        } else out += d
      })
      p.onExit(({ exitCode }) => {
        clearTimeout(timer)
        if (exitCode !== 0 || over) reject(new Error('op failed'))
        else resolve(out.replace(/\r\n/g, '\n'))
      })
    })
  }

/** The JSON a terminal carried, from its first bracket: a terminal may put a line of its own before it. */
export function jsonOf<T>(text: string): T {
  const at = text.search(/[[{]/)
  if (at < 0) throw new Error('op answered no JSON')
  return JSON.parse(text.slice(at)) as T
}

const run: Run = runOnPty(async () => (await import('node-pty')).spawn as unknown as SpawnPty)

export class OnePasswordCli implements KeysSource {
  readonly name = '1Password'
  private vaults = new Map<string, string>()
  private bin: string | null = null
  /** the account every call names, so a Mac with two accounts asks the one he uses: the first `op account list` gives */
  private account: string | null = null

  constructor(
    private readonly exec: Run = run,
    private readonly paths: readonly string[] = OP_PATHS,
    private readonly exists: (path: string) => Promise<boolean> = (p) => access(p, constants.X_OK).then(() => true, () => false)
  ) {}

  async available(): Promise<string | null> {
    if (process.platform !== 'darwin' && this.paths === OP_PATHS) return 'needs you: sign-in with 1Password runs on his Mac first'
    for (const p of this.paths) {
      if (!(await this.exists(p))) continue
      this.bin = p
      if (!this.account) {
        const accounts = await this.exec(p, ['account', 'list', '--format', 'json']).then((t) => jsonOf<{ account_uuid?: string }[]>(t), () => [])
        const first = accounts.find((a) => typeof a.account_uuid === 'string' && /^[A-Z0-9]{26}$/.test(a.account_uuid))
        if (!first) return 'needs you: the 1Password CLI has no account on this Mac; ask him to turn on "Integrate with 1Password CLI" in 1Password'
        this.account = first.account_uuid!
      }
      return null
    }
    return 'needs you: the 1Password CLI is not installed on this Mac; ask him (browser_needs_you)'
  }

  async list(): Promise<KeyItem[]> {
    if (!this.bin && (await this.available())) throw new Error('op missing')
    const listed = jsonOf<OpListed[]>(await this.exec(this.bin!, ['item', 'list', '--account', this.account!, '--categories', 'Login', '--format', 'json']))
    this.vaults = new Map()
    return listed
      .filter((i) => typeof i.id === 'string' && ID.test(i.id))
      .map((i) => {
        if (i.vault?.id && ID.test(i.vault.id)) this.vaults.set(i.id, i.vault.id)
        return { id: i.id, title: i.title ?? '', username: i.additional_information ?? '', sites: (i.urls ?? []).map((u) => u.href ?? '').filter(Boolean), vault: i.vault?.name ?? '' }
      })
  }

  async reveal(item: KeyItem): Promise<SignInSecret> {
    if (!ID.test(item.id) || !this.bin) throw new Error('refused')
    const vault = this.vaults.get(item.id)
    if (!this.account) throw new Error('refused')
    const args = ['item', 'get', item.id, '--account', this.account, ...(vault ? ['--vault', vault] : []), '--format', 'json', '--reveal']
    const got = jsonOf<{ id?: string; fields?: OpField[] }>(await this.exec(this.bin, args))
    if (got.id !== item.id) throw new Error('refused')
    const fields = got.fields ?? []
    const by = (f: (x: OpField) => boolean): string => fields.find(f)?.value ?? ''
    return {
      username: by((f) => f.purpose === 'USERNAME' || f.id === 'username'),
      password: by((f) => f.purpose === 'PASSWORD' || f.id === 'password'),
      totp: fields.find((f) => f.type === 'OTP' && typeof f.totp === 'string')?.totp ?? ''
    }
  }
}
