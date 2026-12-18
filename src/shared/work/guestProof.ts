/**
 * A visitor who proved an email, however they did (docs/agents/work-guests.md "A person under a link"). Every way
 * of proving ends in one value of this shape, handed to `admit` (guests/people.ts): a way never writes a person
 * itself. `hub` is the seam for Purdue's hub sign-in, which is not built.
 */
export const GUEST_WAYS = ['code', 'google', 'microsoft', 'hub'] as const
export type GuestWay = (typeof GUEST_WAYS)[number]

export interface ProvenVisitor {
  /** lower-cased, read strictly (guestAccess.ts `readEmail`) */
  email: string
  name?: string
  /** a URL the provider gave; main fetches it once */
  picture?: string
  via: GuestWay
  issuer: { iss: string; sub: string; tenant?: string; hostedDomain?: string }
}
