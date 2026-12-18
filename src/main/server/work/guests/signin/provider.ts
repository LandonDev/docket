import type { ProvenVisitor } from '@shared/work/guestProof'
import type { SigninWay } from '@shared/work/guestSignin'
import { IdTokenError, verifyIdToken, type Jwk, type JwksCache } from './idToken'

/**
 * One sign-in provider as main uses it (docs/agents/work-guests.md "Sign-in"): where a code is traded for an id
 * token, where its keys are published, who may have issued the token, and what of its claims counts as a proven
 * email. The addresses are fixed in each provider's file; a test hands in its own, on loopback.
 */
export interface Provider {
  way: SigninWay
  /** the token endpoint: the code, the verifier and the client's secret go here, and nowhere else */
  token: string
  jwks: string
  issuer(iss: string, claims: Record<string, unknown>): boolean
  /** whether the signing key's own published facts let it sign for the token's issuer; absent: the provider publishes none */
  keyFits?(jwk: Jwk, claims: Record<string, unknown>): boolean
  /** the visitor an id token's claims prove, or null: an address the provider does not vouch for is no proof */
  visitor(claims: Record<string, unknown>): ProvenVisitor | null
  /** whether a picture address is the provider's own; absent: the provider gives no picture */
  picture?(url: URL): boolean
}

export type Exchanged = { visitor: ProvenVisitor } | { why: 'failed' | 'unverified' }

export interface ExchangeAsk {
  clientId: string
  secret: string
  redirect: string
  code: string
  verifier: string
  nonce: string
  jwks: JwksCache
  fetch?: typeof fetch
  now?: () => number
  /** told why a sign-in failed, for the host's log: a check's name, never a token, a code or the secret */
  log?(why: string): void
}

/**
 * The provider's code traded for an id token, and the token checked: its signature, issuer, audience, time and
 * nonce (idToken.ts), then the provider's own rule for what proves an address. The client secret is sent to the
 * provider's fixed token address alone.
 */
export async function exchange(p: Provider, o: ExchangeAsk): Promise<Exchanged> {
  const fetchFn = o.fetch ?? ((input, init) => fetch(input, init))
  let idToken: unknown
  try {
    const res = await fetchFn(p.token, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: o.code, redirect_uri: o.redirect, client_id: o.clientId, client_secret: o.secret, code_verifier: o.verifier }).toString()
    })
    if (!res.ok) {
      o.log?.(`the token call answered ${res.status}`)
      return { why: 'failed' }
    }
    idToken = ((await res.json()) as { id_token?: unknown }).id_token
  } catch {
    o.log?.('the token call did not answer')
    return { why: 'failed' }
  }
  if (typeof idToken !== 'string') {
    o.log?.('the token call gave no id token')
    return { why: 'failed' }
  }
  let claims: Record<string, unknown>
  try {
    claims = await verifyIdToken(idToken, { jwksUrl: p.jwks, jwks: o.jwks, issuer: p.issuer, ...(p.keyFits ? { keyFits: p.keyFits } : {}), audience: o.clientId, nonce: o.nonce, now: o.now })
  } catch (err) {
    o.log?.(err instanceof IdTokenError ? err.message : 'the id token could not be read')
    return { why: 'failed' }
  }
  const visitor = p.visitor(claims)
  return visitor ? { visitor } : { why: 'unverified' }
}

/** A claim that is a string with something in it, trimmed; else undefined. */
export const text = (v: unknown, max: number): string | undefined => {
  const s = typeof v === 'string' ? v.trim() : ''
  return s && s.length <= max ? s : undefined
}
