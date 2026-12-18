/**
 * A visitor who proved an email, however they did (docs/agents/work-guests.md "A person under a link"). Every way
 * of proving ends in one value of this shape, handed to `admit` (guests/people.ts): a way never writes a person
 * itself. `hub` is the seam for Purdue's hub sign-in, which is not built.
 */
export const GUEST_WAYS = ['code', 'google', 'microsoft', 'hub'] as const
export type GuestWay = (typeof GUEST_WAYS)[number]

const WAY_NAMES = { google: 'Google', microsoft: 'Microsoft' } as const

/**
 * How a gated link's guests prove their address, as a clause, by the ways the host reports ready for it: "by a mailed
 * code", "by signing in with Google", "by a mailed code, or by signing in with Google or Microsoft". No way known
 * (the host did not say, or none is ready): only that they prove it. A mailed code is named only where the link can
 * mail one: a link whose only way is a sign-in never promises mail.
 */
export function provingWords(ways: readonly GuestWay[] | null | undefined): string {
  const signins = (['google', 'microsoft'] as const).filter((way) => ways?.includes(way)).map((way) => WAY_NAMES[way])
  const by = [...(ways?.includes('code') ? ['by a mailed code'] : []), ...(signins.length ? [`by signing in with ${signins.join(' or ')}`] : [])]
  return by.length ? `proving their address ${by.join(', or ')}` : 'proving their address'
}

export interface ProvenVisitor {
  /** lower-cased, read strictly (guestAccess.ts `readEmail`) */
  email: string
  name?: string
  /** a URL the provider gave; main fetches it once */
  picture?: string
  via: GuestWay
  issuer: { iss: string; sub: string; tenant?: string; hostedDomain?: string }
}
