import { createHash, randomBytes } from 'node:crypto'
import { SIGNIN_MS, type SigninWay } from '../../../../../shared/work/guestSignin'

/**
 * Sign-ins a guest's page started and has not finished (docs/agents/work-guests.md "Sign-in"), kept in this
 * process's memory alone: the `state` the provider hands back, the PKCE verifier and the nonce. The verifier and the
 * nonce never leave this process but to main, with the code, when the sign-in comes back.
 *
 * A state lasts ten minutes and is spent on first use, whatever comes of it: an answer from the provider replayed,
 * or fed to this route twice, finds nothing. A restart forgets them all, and a guest starts again.
 */
export interface PendingSignin {
  linkId: string
  way: SigninWay
  verifier: string
  nonce: string
  until: number
}

const random = (): string => randomBytes(32).toString('base64url')
/** PKCE's S256: the challenge a provider is shown for a verifier it sees only at the exchange. */
export const challengeOf = (verifier: string): string => createHash('sha256').update(verifier, 'ascii').digest('base64url')

export class PendingSignins {
  private readonly held = new Map<string, PendingSignin>()

  constructor(
    /** the most kept at once; past it the oldest goes (a Map keeps insertion order), so a flood costs a bounded map */
    private readonly max = 5000,
    private readonly ms = SIGNIN_MS,
    /** the most one link holds; past it that link's own oldest goes, so a flood on one link evicts no other link's guest */
    private readonly perLink = 200
  ) {}

  /** A new sign-in for a link: its state, nonce and challenge to send to the provider. The verifier stays here. */
  start(linkId: string, way: SigninWay, now = Date.now()): { state: string; nonce: string; challenge: string } {
    for (const [state, p] of this.held) {
      if (p.until > now) break
      this.held.delete(state)
    }
    let ofLink = 0
    let oldest: string | null = null
    for (const [state, p] of this.held) {
      if (p.linkId !== linkId) continue
      ofLink++
      oldest ??= state
    }
    if (ofLink >= this.perLink && oldest) this.held.delete(oldest)
    while (this.held.size >= this.max) this.held.delete(this.held.keys().next().value!)
    const state = random()
    const verifier = random()
    const nonce = random()
    this.held.set(state, { linkId, way, verifier, nonce, until: now + this.ms })
    return { state, nonce, challenge: challengeOf(verifier) }
  }

  /**
   * The sign-in a state names, once: it is gone from here whether or not it is handed back. Null for a state never
   * made, already used, past its ten minutes, or started under another link.
   */
  take(state: string, linkId: string, now = Date.now()): PendingSignin | null {
    const p = this.held.get(state)
    if (!p) return null
    this.held.delete(state)
    return p.until > now && p.linkId === linkId ? p : null
  }

  get size(): number {
    return this.held.size
  }
  clear(): void {
    this.held.clear()
  }
}
