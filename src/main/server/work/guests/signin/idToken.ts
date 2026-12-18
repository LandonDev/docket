import { webcrypto } from 'node:crypto'

/**
 * An OpenID Connect id token, checked by hand (docs/agents/work-guests.md "Sign-in"): the signature (RS256 alone, by
 * WebCrypto, against the provider's own published keys), then who issued it, whom it is for, when, and the nonce this
 * sign-in was started with. No library: a dependency here would be code between an outsider and his data that
 * nobody on this side reads.
 *
 * Every refusal is an `IdTokenError` with the check that failed; a caller tells a guest only that the sign-in did
 * not go through.
 */

export type IdTokenFault = 'shape' | 'alg' | 'key' | 'signature' | 'iss' | 'key issuer' | 'aud' | 'exp' | 'iat' | 'nonce' | 'jwks'
export class IdTokenError extends Error {
  constructor(readonly why: IdTokenFault) {
    super(`id token: ${why}`)
  }
}

/** A provider's keys are kept this long, and read once more when a token names a key that is not among them. */
export const JWKS_KEPT_MS = 60 * 60_000
/** An unknown key id, or a read that failed, asks the provider again at most this often: made-up key ids and a provider that is down cannot make this host hammer it. */
export const JWKS_AGAIN_MS = 60_000
/** A read that fails past the hour goes on with the keys kept, for this long: a provider's keys outlive an hour by far, and one bad minute at its key address should refuse nobody. */
export const JWKS_GRACE_MS = 6 * 60 * 60_000
/** Clocks differ a little: a token may be this far ahead of ours, or this far past its end. */
export const SKEW_MS = 60_000
/** A token is the answer to a code exchange a moment ago: one issued longer ago than this is not that answer. */
export const FRESH_MS = 10 * 60_000
const TOKEN_MAX = 16 * 1024
const JWKS_MAX = 256 * 1024

/** A published signing key. `issuer`: Microsoft's own field, the issuer whose tokens the key may sign. */
export type Jwk = webcrypto.JsonWebKey & { kid?: string; use?: string; alg?: string; kty?: string; issuer?: unknown }

/** A provider's signing keys by address, kept an hour. One cache a runtime: a test hands in its own fetch and clock. */
export class JwksCache {
  /** `at`: when the keys were read; `tried`: when the provider was last asked, answered or not */
  private readonly kept = new Map<string, { at: number; tried: number; keys: Jwk[] }>()

  constructor(
    private readonly fetchFn: typeof fetch = (input, init) => fetch(input, init),
    private readonly now: () => number = Date.now
  ) {}

  private async read(url: string): Promise<Jwk[]> {
    let body: string
    try {
      const res = await this.fetchFn(url, { redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { Accept: 'application/json' } })
      if (!res.ok) throw new Error(String(res.status))
      body = await res.text()
    } catch {
      throw new IdTokenError('jwks')
    }
    if (body.length > JWKS_MAX) throw new IdTokenError('jwks')
    let keys: unknown
    try {
      keys = (JSON.parse(body) as { keys?: unknown }).keys
    } catch {
      throw new IdTokenError('jwks')
    }
    if (!Array.isArray(keys)) throw new IdTokenError('jwks')
    return keys.filter((k): k is Jwk => !!k && typeof k === 'object' && typeof (k as Jwk).kid === 'string')
  }

  /**
   * The key a token names, from what is kept; the provider is asked when nothing is kept, the hour is up, or the key
   * is not there. A read that fails leaves the kept keys standing for a grace of some hours, and fails only when
   * there are none (or they are older than that). The provider is not asked twice inside a minute.
   */
  async key(url: string, kid: string): Promise<Jwk> {
    const now = this.now()
    let held = this.kept.get(url)
    const stale = !held || now - held.at >= JWKS_KEPT_MS
    const unknown = !!held && !held.keys.some((k) => k.kid === kid)
    // A key id not among them: the provider may have rolled its keys since. Asked once more, and not in a loop.
    if (stale || unknown) {
      if (!held || now - held.tried >= JWKS_AGAIN_MS) {
        try {
          held = { at: now, tried: now, keys: await this.read(url) }
        } catch (err) {
          if (!held) throw err
          held = { ...held, tried: now }
        }
        this.kept.set(url, held)
      }
      // No answer from the provider, and what is kept is too old to go on.
      if (now - held.at >= JWKS_KEPT_MS + JWKS_GRACE_MS) throw new IdTokenError('jwks')
    }
    const found = held!.keys.find((k) => k.kid === kid)
    if (!found) throw new IdTokenError('key')
    return found
  }
}

const part = (text: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object')
    return v as Record<string, unknown>
  } catch {
    throw new IdTokenError('shape')
  }
}

export interface IdTokenChecks {
  /** where the provider publishes its signing keys */
  jwksUrl: string
  jwks: JwksCache
  /** whether the token's issuer is the provider's (Microsoft's names the tenant, so it is read with the claims) */
  issuer(iss: string, claims: Record<string, unknown>): boolean
  /**
   * Whether the key that signed the token may sign for its issuer, by the key's own published facts (Microsoft
   * names an issuer on each key; Google names none and has no such check). Asked after the signature holds.
   */
  keyFits?(jwk: Jwk, claims: Record<string, unknown>): boolean
  /** our client id: the token must be for this app and no other */
  audience: string
  /** the nonce this sign-in was started with */
  nonce: string
  now?: () => number
}

/** The claims of an id token that passed every check; throws `IdTokenError` for one that did not. */
export async function verifyIdToken(token: string, o: IdTokenChecks): Promise<Record<string, unknown>> {
  const now = o.now?.() ?? Date.now()
  if (typeof token !== 'string' || token.length > TOKEN_MAX) throw new IdTokenError('shape')
  const parts = token.split('.')
  if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) throw new IdTokenError('shape')
  const [head, body, sig] = parts as [string, string, string]
  const header = part(head)
  // RS256 and nothing else: never `none`, never a shared-secret algorithm that would take the public key as its secret.
  if (header.alg !== 'RS256') throw new IdTokenError('alg')
  if (typeof header.kid !== 'string' || !header.kid || header.kid.length > 200) throw new IdTokenError('key')
  const jwk = await o.jwks.key(o.jwksUrl, header.kid)
  if (jwk.kty !== 'RSA' || (jwk.use !== undefined && jwk.use !== 'sig') || (jwk.alg !== undefined && jwk.alg !== 'RS256')) throw new IdTokenError('key')
  let good = false
  try {
    const key = await webcrypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
    good = await webcrypto.subtle.verify('RSASSA-PKCS1-v1_5', key, Buffer.from(sig, 'base64url'), Buffer.from(`${head}.${body}`, 'ascii'))
  } catch {
    throw new IdTokenError('key')
  }
  if (!good) throw new IdTokenError('signature')
  // Signed by the provider: only now is anything it says read.
  const claims = part(body)
  if (typeof claims.iss !== 'string' || !o.issuer(claims.iss, claims)) throw new IdTokenError('iss')
  if (o.keyFits && !o.keyFits(jwk, claims)) throw new IdTokenError('key issuer')
  // For this app and no other: our client id, alone. A token that names a second audience is refused, whoever its
  // authorised party is: this host trusts no other audience.
  const aud = claims.aud
  const forUs = typeof aud === 'string' ? aud === o.audience : Array.isArray(aud) && aud.length === 1 && aud[0] === o.audience
  if (!forUs || (claims.azp !== undefined && claims.azp !== o.audience)) throw new IdTokenError('aud')
  if (typeof claims.exp !== 'number' || claims.exp * 1000 + SKEW_MS <= now) throw new IdTokenError('exp')
  if (typeof claims.iat !== 'number' || claims.iat * 1000 - SKEW_MS > now || claims.iat * 1000 + FRESH_MS + SKEW_MS < now) throw new IdTokenError('iat')
  if (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || claims.nbf * 1000 - SKEW_MS > now)) throw new IdTokenError('iat')
  if (typeof claims.nonce !== 'string' || !o.nonce || claims.nonce !== o.nonce) throw new IdTokenError('nonce')
  return claims
}
