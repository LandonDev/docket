import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { spawnClean } from './childPriority'
import { randomBytes, randomUUID } from 'node:crypto'
import { ANTIGRAVITY_SERVICE, antigravityAccounts, saveAntigravityAccount, vault } from 'aliax-core'
import { environmentId } from 'aliax-core/config'
import { ACCOUNT_COLORS, randomAccountColor } from 'aliax-core/shared/colors'
import { setAntigravityHost } from '@shared/antigravity'
import { agyCodeLine, agyLoginEmail, agyLoginRefusal, parseAgyLoginLink } from '@shared/antigravitySignIn'
import type { AntigravityAccountView, AntigravityCodeResult, AntigravityPathState, AntigravityStartResult } from '@shared/contract-antigravity'
import { agyAcpArgs, agyEnv, profileDir, removeProfile } from './antigravityProfiles'
import { agyDoctorRow, resolveAgyBinary } from './drivers/binaries'
import { noBrowser } from './drivers/harness/antigravityEngine'

/**
 * Google sign-in and sign-out for Antigravity accounts on this host
 * (docs/agents/antigravity.md, "Sign-in and sign-out"). Docket runs the
 * unmodified `agy acp --login` in the account's profile folder with no
 * display, hands its accounts.google.com link to whoever asked, and writes
 * the code he pastes to that login's stdin alone. agy talks to Google and
 * keeps the token in the folder; nothing here opens a file agy writes, and
 * neither the code nor agy's output is logged or kept past the login.
 */
type StoredProfile = ReturnType<typeof vault.profiles>[number]

export interface AntigravitySignInDeps {
  binary: () => Promise<{ path: string }>
  spawn: (path: string, args: string[], env: NodeJS.ProcessEnv) => ChildProcessWithoutNullStreams
  profileDir: (slot: string) => string
  removeProfile: (slot: string) => void
  /** This host's rows (G3). */
  rows: () => StoredProfile[]
  save: (input: { slot: string; label: string; email?: string; color?: string }) => StoredProfile
  deleteRow: (name: string) => void
  /** Told whether any account here is signed in (G1's offered rule). */
  setSignedIn: (signedIn: boolean) => void
  /** An account just signed in: its models and quota are read (G9). */
  onSignedIn?: (slot: string) => void
  /** How long a login waits for its link, then for its code. */
  linkTimeoutMs?: number
  loginTimeoutMs?: number
  /** How long a signed-in answer is kept. */
  checkTtlMs?: number
  now?: () => number
}

interface Login {
  slot: string
  /** A slot made for this sign-in: its folder goes when the sign-in does not end signed in. */
  fresh: boolean
  child: ChildProcessWithoutNullStreams
  out: string
  exited: Promise<number | null>
  timer: ReturnType<typeof setTimeout>
}

const LINK_TIMEOUT_MS = 30_000
const LOGIN_TIMEOUT_MS = 10 * 60_000
const CHECK_TTL_MS = 10 * 60_000
const CHECK_TIMEOUT_MS = 20_000
const EXIT_WAIT_MS = 3_000
const OUT_MAX = 64 * 1024
const LABEL_MAX = 60

export class AntigravitySignIn {
  private readonly logins = new Map<string, Login>()
  private readonly checks = new Map<string, { signedIn: boolean | null; at: number }>()
  private readonly checking = new Map<string, Promise<boolean | null>>()

  constructor(private readonly deps: AntigravitySignInDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  /** This host's accounts, each with whether agy is signed in there (null: agy could not say). */
  async accounts(): Promise<{ installed: boolean; accounts: AntigravityAccountView[] }> {
    const installed = await this.deps.binary().then(
      () => true,
      () => false
    )
    const rows = this.deps.rows()
    const accounts = await Promise.all(
      rows.map(async (row) => ({
        name: row.name,
        slot: row.accountId,
        label: row.nickname || row.accountId,
        ...(row.email ? { email: row.email } : {}),
        ...(row.color ? { color: row.color } : {}),
        signedIn: installed ? await this.signedIn(row.accountId) : null
      }))
    )
    this.report()
    return { installed, accounts }
  }

  /**
   * Whether agy is signed in for one account, read the cheapest way that opens
   * no file: ACP `initialize` then `session/new`, which a signed-out agy
   * refuses with -32000 "Authentication required" (about 0.2 s). Kept ten
   * minutes, one run at a time per account.
   */
  signedIn(slot: string): Promise<boolean | null> {
    const kept = this.checks.get(slot)
    if (kept && this.now() - kept.at < (this.deps.checkTtlMs ?? CHECK_TTL_MS)) return Promise.resolve(kept.signedIn)
    let run = this.checking.get(slot)
    if (!run) {
      run = this.check(slot).then((signedIn) => {
        this.checks.set(slot, { signedIn, at: this.now() })
        this.checking.delete(slot)
        this.report()
        return signedIn
      })
      this.checking.set(slot, run)
    }
    return run
  }

  /** A thread heard agy refuse this account: it reads signed out until it signs in again. */
  markSignedOut(slot: string): void {
    this.checks.set(slot, { signedIn: false, at: this.now() })
    this.report()
  }

  /** The slots the last check or a thread's refusal found signed out. */
  signedOutSlots(): string[] {
    return [...this.checks].filter(([, c]) => c.signedIn === false).map(([slot]) => slot)
  }

  /** Every account checked again, then G1 told; at boot. */
  async refresh(): Promise<void> {
    this.checks.clear()
    await this.accounts().catch(() => undefined)
  }

  /**
   * Starts agy's login for a new account, or again for one of this host's
   * (`slot`), and answers with its link. agy waits for the code until
   * `code`, `cancel` or ten minutes.
   */
  async start(input: { slot?: string }): Promise<AntigravityStartResult> {
    if (input.slot && !this.deps.rows().some((r) => r.accountId === input.slot)) throw new Error('That Google account is not on this computer')
    const { path } = await this.deps.binary()
    const fresh = !input.slot
    const slot = input.slot ?? `g-${randomBytes(6).toString('hex')}`
    for (const [id, login] of this.logins) if (login.slot === slot) await this.end(id)
    const dir = this.deps.profileDir(slot)
    // agy prints the link in place of opening a browser when it believes it runs over SSH, as every thread's child does
    // (`noBrowser`), on every platform: a PC has no DISPLAY to drop. No display either, for good measure.
    const env = noBrowser(agyEnv(dir))
    delete env.DISPLAY
    delete env.WAYLAND_DISPLAY
    const child = this.deps.spawn(path, [...agyAcpArgs(dir), '--login'], env)
    const loginId = randomUUID()
    const exited = new Promise<number | null>((resolve) => {
      child.once('exit', (code) => resolve(code))
      child.once('error', () => resolve(null))
    })
    const login: Login = { slot, fresh, child, out: '', exited, timer: setTimeout(() => void this.end(loginId), this.deps.loginTimeoutMs ?? LOGIN_TIMEOUT_MS) }
    this.logins.set(loginId, login)
    const heard = (chunk: Buffer | string): void => {
      if (login.out.length < OUT_MAX) login.out += String(chunk)
    }
    child.stdout.on('data', heard)
    child.stderr.on('data', heard)
    child.stdin.on('error', () => undefined)

    const url = await new Promise<string | null>((resolve) => {
      const done = (value: string | null): void => {
        clearTimeout(wait)
        child.stdout.off('data', look)
        child.stderr.off('data', look)
        resolve(value)
      }
      const look = (): void => {
        const link = parseAgyLoginLink(login.out)
        if (link) done(link)
      }
      const wait = setTimeout(() => done(null), this.deps.linkTimeoutMs ?? LINK_TIMEOUT_MS)
      child.stdout.on('data', look)
      child.stderr.on('data', look)
      void exited.then(() => done(parseAgyLoginLink(login.out)))
      look()
    })
    if (url) return { loginId, url }
    const code = await Promise.race([exited, Promise.resolve(undefined)])
    if (code === 0) return { loginId, url: null, account: this.signedInNow(login, loginId) }
    const refusal = code === undefined ? 'agy gave no sign-in link.' : agyLoginRefusal(login.out)
    await this.end(loginId)
    throw new Error(refusal)
  }

  /**
   * His code, written to this login's agy and no other; answers once agy
   * ends. A refused code ends agy's login, so trying again needs a new link.
   * A new account needs a name that reads alone: no other account here has it.
   */
  async code(input: { loginId: string; code: string; label?: string }): Promise<AntigravityCodeResult> {
    const login = this.logins.get(input.loginId)
    if (!login) return { ok: false, error: 'That sign-in has ended. Get a new link.', field: 'code', ended: true }
    const line = agyCodeLine(input.code)
    if (!line) return { ok: false, error: 'Paste the code Google showed, or the address of the page it opened.', field: 'code', ended: false }
    const named = login.fresh ? this.labelRefusal(input.label ?? '') : null
    if (named && 'error' in named) return { ok: false, error: named.error, field: 'label', ended: false }
    login.child.stdin.write(`${line}\n`)
    const code = await login.exited
    if (code !== 0) {
      const error = agyLoginRefusal(login.out)
      await this.end(input.loginId)
      return { ok: false, error, field: 'code', ended: true }
    }
    return { ok: true, account: this.signedInNow(login, input.loginId, named?.label) }
  }

  /** Stops a login: agy killed, and a new account's folder gone. */
  cancel(loginId: string): Promise<void> {
    return this.end(loginId)
  }

  /** Signs an account out: ACP `logout` to agy, then its folder, then its row. */
  async signOut(slot: string): Promise<void> {
    const row = this.deps.rows().find((r) => r.accountId === slot)
    if (!row) throw new Error('That Google account is not on this computer')
    for (const [id, login] of this.logins) if (login.slot === slot) await this.end(id)
    const binary = await this.deps.binary().catch(() => null)
    // agy forgets its own sign-in; a folder whose agy cannot answer is removed all the same.
    if (binary) await this.acp(binary.path, slot, (call) => call('logout', {})).catch(() => undefined)
    this.deps.removeProfile(slot)
    this.deps.deleteRow(row.name)
    this.checks.delete(slot)
    this.report()
  }

  /** Every login stopped; at shutdown. */
  close(): void {
    for (const id of [...this.logins.keys()]) void this.end(id)
  }

  private labelRefusal(raw: string, own?: string): { label: string } | { error: string } {
    const label = raw.trim().replace(/\s+/g, ' ')
    if (!label) return { error: 'Name this account.' }
    if (label.length > LABEL_MAX) return { error: `Keep the name under ${LABEL_MAX} characters.` }
    const taken = this.deps.rows().some((r) => r.accountId !== own && (r.nickname || r.accountId).toLowerCase() === label.toLowerCase())
    if (taken) return { error: 'Another Google account here has that name.' }
    return { label }
  }

  private signedInNow(login: Login, loginId: string, label?: string): AntigravityAccountView {
    const rows = this.deps.rows()
    const existing = rows.find((r) => r.accountId === login.slot)
    // A new account takes a colour of its own, one no other Google account here wears when one is free.
    const color = existing?.color ?? randomAccountColor(rows.map((r) => r.color))
    const row = this.deps.save({ slot: login.slot, label: existing?.nickname || label || login.slot, email: agyLoginEmail(login.out), color })
    clearTimeout(login.timer)
    this.logins.delete(loginId)
    this.checks.set(login.slot, { signedIn: true, at: this.now() })
    this.report()
    this.deps.onSignedIn?.(login.slot)
    return { name: row.name, slot: login.slot, label: row.nickname || login.slot, ...(row.email ? { email: row.email } : {}), ...(row.color ? { color: row.color } : {}), signedIn: true }
  }

  /**
   * His name and colour for one of this host's accounts: the label is all he has to tell them apart, since agy
   * gives no email. A refusal throws in his words; the row is left as it was.
   */
  edit(input: { slot: string; label?: string; color?: string }): AntigravityAccountView {
    const row = this.deps.rows().find((r) => r.accountId === input.slot)
    if (!row) throw new Error('That Google account is not on this computer')
    let label = row.nickname || row.accountId
    if (input.label !== undefined) {
      const named = this.labelRefusal(input.label, input.slot)
      if ('error' in named) throw new Error(named.error)
      label = named.label
    }
    if (input.color !== undefined && !ACCOUNT_COLORS.some((c) => c.value === input.color)) throw new Error('Pick one of the colours shown.')
    const saved = this.deps.save({ slot: input.slot, label, color: input.color ?? row.color })
    const signedIn = this.checks.get(input.slot)?.signedIn ?? null
    return { name: saved.name, slot: input.slot, label, ...(saved.email ? { email: saved.email } : {}), ...(saved.color ? { color: saved.color } : {}), signedIn }
  }

  /** agy stopped and, for a new account, its folder removed once agy has exited (it writes there as it stops). */
  private async end(loginId: string): Promise<void> {
    const login = this.logins.get(loginId)
    if (!login) return
    this.logins.delete(loginId)
    clearTimeout(login.timer)
    login.child.kill()
    const hard = setTimeout(() => login.child.kill('SIGKILL'), EXIT_WAIT_MS)
    await login.exited
    clearTimeout(hard)
    if (login.fresh) this.deps.removeProfile(login.slot)
  }

  /** G1 hears whether any account here is signed in; one agy could not answer for counts, since it signed in. */
  private report(): void {
    this.deps.setSignedIn(this.deps.rows().some((r) => this.checks.get(r.accountId)?.signedIn !== false))
  }

  private async check(slot: string): Promise<boolean | null> {
    const binary = await this.deps.binary().catch(() => null)
    if (!binary) return null
    return this.acp(binary.path, slot, async (call) => {
      try {
        await call('session/new', { cwd: this.deps.profileDir(slot), mcpServers: [] })
        return true
      } catch (err) {
        if (err instanceof AcpError && (err.code === -32000 || /no browser/i.test(err.message))) return false
        return null
      }
    }).catch(() => null)
  }

  /** One short `agy acp` run in the account's folder: `initialize`, then `fn`, then the child killed. */
  private acp<T>(path: string, slot: string, fn: (call: AcpCall) => Promise<T>): Promise<T> {
    const dir = this.deps.profileDir(slot)
    const child = this.deps.spawn(path, agyAcpArgs(dir), agyEnv(dir))
    const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
    let buffer = ''
    let next = 0
    const failAll = (err: Error): void => {
      for (const p of pending.values()) p.reject(err)
      pending.clear()
    }
    child.stdout.on('data', (chunk: Buffer | string) => {
      buffer += String(chunk)
      for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
        const line = buffer.slice(0, i)
        buffer = buffer.slice(i + 1)
        let msg: { id?: unknown; result?: unknown; error?: { code?: number; message?: string } }
        try {
          msg = JSON.parse(line)
        } catch {
          continue
        }
        const p = typeof msg.id === 'number' ? pending.get(msg.id) : undefined
        if (!p) continue
        pending.delete(msg.id as number)
        if (msg.error) p.reject(new AcpError(msg.error.code ?? 0, msg.error.message ?? ''))
        else p.resolve(msg.result)
      }
    })
    child.stdin.on('error', () => undefined)
    const ended = new Promise<void>((resolve) => {
      child.once('exit', () => resolve())
      child.once('error', () => resolve())
    })
    void ended.then(() => failAll(new Error('agy ended')))
    const call: AcpCall = (method, params) =>
      new Promise((resolve, reject) => {
        const id = ++next
        pending.set(id, { resolve, reject })
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      })
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('agy did not answer')), CHECK_TIMEOUT_MS)
    })
    const run = (async () => {
      await call('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'docket', version: '1' } })
      return fn(call)
    })()
    // agy writes to its folder as it stops, so the run ends once agy has: a sign-out removes the folder after.
    return Promise.race([run, timeout]).finally(async () => {
      clearTimeout(timer)
      child.kill()
      const hard = setTimeout(() => child.kill('SIGKILL'), EXIT_WAIT_MS)
      await ended
      clearTimeout(hard)
    })
  }
}

type AcpCall = (method: string, params: unknown) => Promise<unknown>

class AcpError extends Error {
  constructor(
    readonly code: number,
    message: string
  ) {
    super(message)
  }
}

/**
 * The path his `antigravity.binaryPath` setting names, and the agy threads run now: the lookup's answer after the
 * setting (`resolveAgyBinary`), which also sets the host's installed fact. docs/agents/antigravity.md "Finding agy".
 */
export async function agyPathState(setting: string | null, doctor: typeof agyDoctorRow = agyDoctorRow): Promise<AntigravityPathState> {
  const row = await doctor()
  return {
    setting: setting?.trim() || null,
    ...(row.found && row.path ? { using: { path: row.path, version: row.version ?? '' } } : {}),
    ...(row.error ? { error: row.error } : {})
  }
}

/** The service on this host's real agy, Aliax rows and G1 fact. */
export function antigravitySignIn(onSignedIn?: (slot: string) => void): AntigravitySignIn {
  const host = (): string | null => environmentId()
  return new AntigravitySignIn({
    binary: resolveAgyBinary,
    spawn: (path, args, env) => spawnClean(path, args, { env, stdio: 'pipe' }),
    profileDir,
    removeProfile,
    rows: () => {
      const id = host()
      return id ? antigravityAccounts(id) : []
    },
    save: saveAntigravityAccount,
    deleteRow: (name) => vault.deleteProfile(ANTIGRAVITY_SERVICE, name),
    setSignedIn: (signedIn) => setAntigravityHost({ signedIn }),
    onSignedIn
  })
}
