import type { ClaimAnswer, ClaimArgs, ClaimHolder, CrossHostCaller } from '@shared/contract-crosshost'
import type { SessionMeta } from '@shared/events'
import { mayRead, type FleetPeer } from './threads'

/**
 * Branch claims (lane N2), kept on the box: one claim per linked project and branch. A thread on any of his computers
 * that makes a worktree branch claims it here; a branch another computer's thread holds is answered with who holds
 * it, and the thread is told to take another name. A claim is freed when its thread lands, removes the worktree or is
 * archived, and lapses after CLAIM_STALE_MS so a thread lost with its computer holds no name for ever.
 */

export const CLAIMS_KEY = 'fleet.claims'
export const CLAIM_STALE_MS = 7 * 24 * 60 * 60_000
/** Claims kept at most; the oldest go first. */
export const CLAIMS_MAX = 2000

interface Claim {
  linkId: string
  branch: string
  host: string
  sessionId: string
  title: string
  at: number
}

export interface ClaimsDeps {
  store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }
  hostName(envId: string): string
  /** Each registered computer and its kind, to refuse one that may not hold a claim. */
  peers(): FleetPeer[]
  now?: () => number
}

export class FleetClaims {
  private readonly now: () => number
  constructor(private readonly deps: ClaimsDeps) {
    this.now = deps.now ?? Date.now
  }

  private read(): Claim[] {
    try {
      const parsed = JSON.parse(this.deps.store.getSetting(CLAIMS_KEY) ?? '[]') as unknown
      return Array.isArray(parsed) ? (parsed as Claim[]).filter((c) => c && typeof c.branch === 'string' && typeof c.linkId === 'string') : []
    } catch {
      return []
    }
  }

  private write(claims: Claim[]): void {
    const live = claims.filter((c) => this.now() - c.at < CLAIM_STALE_MS).slice(-CLAIMS_MAX)
    this.deps.store.setSetting(CLAIMS_KEY, live.length ? JSON.stringify(live) : null)
  }

  /** thread.claim from `from` (a computer's socket), or from this host's own thread with `from` its own id. */
  serve(args: ClaimArgs, from: string, self: string): ClaimAnswer {
    if (from !== self) {
      const kind = this.deps.peers().find((p) => p.id === from)?.kind ?? 'admin'
      if (!mayRead({ kind }, 'box')) throw new Error(`refused: ${this.deps.hostName(from)} holds no branch claims`)
    }
    return args.op === 'claim' ? this.claim(from, args) : this.release(from, args)
  }

  private claim(host: string, a: Extract<ClaimArgs, { op: 'claim' }>): ClaimAnswer {
    const claims = this.read()
    const held = claims.find((c) => c.linkId === a.linkId && c.branch === a.branch && this.now() - c.at < CLAIM_STALE_MS)
    if (held && !(held.host === host && held.sessionId === a.sessionId)) return { ok: false, holder: this.holder(held) }
    const rest = claims.filter((c) => !(c.linkId === a.linkId && c.branch === a.branch))
    this.write([...rest, { linkId: a.linkId, branch: a.branch, host, sessionId: a.sessionId, title: a.title, at: this.now() }])
    return { ok: true }
  }

  private release(host: string, a: Extract<ClaimArgs, { op: 'release' }>): ClaimAnswer {
    const claims = this.read()
    const rest = claims.filter((c) => !(c.host === host && c.sessionId === a.sessionId && (!a.branch || c.branch === a.branch)))
    if (rest.length !== claims.length) this.write(rest)
    return { ok: true }
  }

  /** Who holds a claim, in the words a thread reads. */
  private holder(c: Claim): ClaimHolder {
    return { host: c.host, hostName: this.deps.hostName(c.host), threadId: `${c.host}:${c.sessionId}`, title: c.title }
  }
}

/** What a thread is told when the branch it made is held by another. */
export function claimClashLine(branch: string, holder: ClaimHolder): string {
  return `<branch-claim>Branch ${branch} is already held by "${holder.title}" (${holder.threadId}) on ${holder.hostName}. Take another name before you commit: git branch -m ${branch} <new name>.</branch-claim>`
}

export interface ClaimerDeps {
  environmentId: string
  session(id: string): SessionMeta | null
  /** The link id of a thread's project across hosts; null: not a linked project, so no claim. */
  linkIdOf(session: SessionMeta): string | null
  /** The box's claims when this host is the box. */
  local(): FleetClaims | null
  /** This host's link to the box, when it has one. */
  box(): string | null
  call(envId: string, caller: CrossHostCaller, args: ClaimArgs): Promise<ClaimAnswer>
  whisper(sessionId: string, text: string): void
  log?: (line: string) => void
}

/** A host's side: a branch made or freed by one of its threads, said to the box. A claim is advice: a failure is logged. */
export class BranchClaimer {
  constructor(private readonly deps: ClaimerDeps) {}

  private async send(session: SessionMeta, args: ClaimArgs): Promise<ClaimAnswer | null> {
    const local = this.deps.local()
    if (local) return local.serve(args, this.deps.environmentId, this.deps.environmentId)
    const box = this.deps.box()
    if (!box) return null
    const caller: CrossHostCaller = { environmentId: this.deps.environmentId, sessionId: session.id, title: session.title, permission: session.permission }
    return this.deps.call(box, caller, args)
  }

  /** A worktree branch `branch` made by `sessionId`'s command. */
  async made(sessionId: string, branch: string): Promise<void> {
    const session = this.deps.session(sessionId)
    const linkId = session ? this.deps.linkIdOf(session) : null
    if (!session || !linkId) return
    try {
      const r = await this.send(session, { op: 'claim', linkId, branch, sessionId, title: session.title })
      if (r && !r.ok) this.deps.whisper(sessionId, claimClashLine(branch, r.holder))
    } catch (err) {
      this.deps.log?.(`claim ${branch} for ${sessionId}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  /** Its worktree removed (`branch`), or the thread landed or archived (every branch it holds). */
  async freed(sessionId: string, branch?: string): Promise<void> {
    const session = this.deps.session(sessionId)
    if (!session || !this.deps.linkIdOf(session)) return
    try {
      await this.send(session, { op: 'release', sessionId, ...(branch ? { branch } : {}) })
    } catch (err) {
      this.deps.log?.(`release ${branch ?? 'every branch'} of ${sessionId}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
}
