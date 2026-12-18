import { readEmail } from '@shared/work/guestAccess'
import type { ProvenVisitor } from '@shared/work/guestProof'
import type { Jwk } from './idToken'
import { text, type Provider } from './provider'

/**
 * Microsoft's sign-in (docs/agents/work-guests.md "Sign-in"). The `email` claim alone is only what an admin typed
 * into a directory: any tenant can put any address there. It counts only with `xms_edov` true, Microsoft's word that
 * the account's tenant owns the address's domain. The tenant (`tid`) is kept on the person. The id token carries no
 * picture, and reading one would take more than sign-in's scopes, so a Microsoft guest has none.
 */

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The issuer of a v2.0 token names its tenant: read with the token's own `tid`, which the signature covers. */
export const microsoftIssuer = (iss: string, claims: Record<string, unknown>): boolean => typeof claims.tid === 'string' && GUID.test(claims.tid) && iss === `https://login.microsoftonline.com/${claims.tid}/v2.0`

/**
 * The key that signed a token must be one Microsoft publishes for that token's issuer. The keys at the `common`
 * address serve every tenant and cloud, and each names whose tokens it signs in its own `issuer`: a fixed issuer, or
 * `https://login.microsoftonline.com/{tenantid}/v2.0` for any tenant. With the token's signed `tid` put in the
 * template's place it must equal `iss` exactly. A key that names no issuer signs for nobody here.
 */
export function microsoftKeyFits(jwk: Jwk, claims: Record<string, unknown>): boolean {
  if (typeof jwk.issuer !== 'string' || !jwk.issuer || typeof claims.tid !== 'string' || !GUID.test(claims.tid)) return false
  return jwk.issuer.replaceAll('{tenantid}', claims.tid) === claims.iss
}

export function microsoftVisitor(claims: Record<string, unknown>): ProvenVisitor | null {
  // Microsoft documents `xms_edov` as a Boolean: true and nothing that reads like it.
  if (claims.xms_edov !== true) return null
  const email = readEmail(typeof claims.email === 'string' ? claims.email : '')
  const sub = text(claims.sub, 255)
  const tid = typeof claims.tid === 'string' && GUID.test(claims.tid) ? claims.tid : null
  if (!email || !sub || !tid) return null
  const name = text(claims.name, 200)
  return { email, via: 'microsoft', issuer: { iss: `https://login.microsoftonline.com/${tid}/v2.0`, sub, tenant: tid }, ...(name ? { name } : {}) }
}

export const MICROSOFT: Provider = {
  way: 'microsoft',
  token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
  jwks: 'https://login.microsoftonline.com/common/discovery/v2.0/keys',
  issuer: microsoftIssuer,
  keyFits: microsoftKeyFits,
  visitor: microsoftVisitor
}
