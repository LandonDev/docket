import { readEmail } from '@shared/work/guestAccess'
import type { ProvenVisitor } from '@shared/work/guestProof'
import { text, type Provider } from './provider'

/**
 * Google's sign-in (docs/agents/work-guests.md "Sign-in"). An address counts as proven only when Google says it is
 * verified AND Google is the one who knows: a Gmail address, or an account its organisation manages (`hd` equal to
 * the address's own domain). A personal Google account made on a work address has no `hd`: Google checked that
 * mailbox once, when the account was made, and nothing since. It is refused, and the page offers a code.
 */

const GMAIL: ReadonlySet<string> = new Set(['gmail.com', 'googlemail.com'])

export function googleVisitor(claims: Record<string, unknown>): ProvenVisitor | null {
  if (claims.email_verified !== true) return null
  const email = readEmail(typeof claims.email === 'string' ? claims.email : '')
  const sub = text(claims.sub, 255)
  if (!email || !sub) return null
  const domain = email.slice(email.lastIndexOf('@') + 1)
  const hd = typeof claims.hd === 'string' ? claims.hd.trim().toLowerCase() : undefined
  if (!GMAIL.has(domain) && hd !== domain) return null
  const name = text(claims.name, 200)
  const picture = text(claims.picture, 2000)
  return { email, via: 'google', issuer: { iss: 'https://accounts.google.com', sub, ...(hd ? { hostedDomain: hd } : {}) }, ...(name ? { name } : {}), ...(picture ? { picture } : {}) }
}

/** Google's own picture host, over https: the one place a guest's picture is ever fetched from. */
export const googlePicture = (url: URL): boolean => url.protocol === 'https:' && !url.username && !url.password && !url.port && /(^|\.)googleusercontent\.com$/.test(url.hostname)

export const GOOGLE: Provider = {
  way: 'google',
  token: 'https://oauth2.googleapis.com/token',
  jwks: 'https://www.googleapis.com/oauth2/v3/certs',
  issuer: (iss) => iss === 'https://accounts.google.com' || iss === 'accounts.google.com',
  visitor: googleVisitor,
  picture: googlePicture
}
