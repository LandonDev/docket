import type { GuestDownload, GuestRole } from '@shared/contract-work-guests'
// By its path: the Work service loads this module, and its bundle follows relative imports.
import { guestOf, type GuestGateFacts } from '../../../../shared/work/guestAccess'
import type { GuestWay } from '@shared/work/guestProof'
import type { GuestSigninFacts } from '@shared/work/guestSignin'
import type { ServiceLink } from '../service/wire'

/**
 * What main tells the Work service about each live link and each open
 * ticket, through `supervisor.setLinks` (types only: the service's bundle
 * takes nothing else from here). The service's own checks read the fields
 * of `ServiceLink`; the guest routes read the rest. A link that is revoked
 * or ended is not sent, so it is not live there either.
 */

export interface GuestLinkFacts {
  /** SHA-256 hex of the link's secret */
  secretHash: string
  name: string
  title: string
  /** the owner's name, for the page's line */
  owner: string
  /**
   * a collab token for the link's item, signed by main, `principal: guest:<id>`, `link: <id>`; refreshed before it runs out.
   * A project's link has none (''): its documents' and sheets' tokens go with its projection (`ServiceProject`).
   */
  token: string
  tokenExp: number
  /** a new address was made, or the role changed, at this moment (ms, on a second's edge): a token of this link signed before it opens nothing */
  keyedAt?: number
  /** a sheet kept as a file (`.tcsheet`): its path on this host as the item spelled it, which the live socket opens for this link's token alone */
  sheetFile?: string
  /**
   * a link to a file: the file as the service opens it (its resolved path) and the id it carried when he shared it
   * (guests/fileIdent.ts). The service opens nothing for the link while the file there carries another id, or none.
   */
  file?: { path: string; uid: string }
  /** false: the document keeps no comments a guest can reach (a `.tcdoc`'s are in the app's own database) */
  comments?: false
  /** the formats the guest may download the item as (`POST /g/<id>/download`); none when absent */
  downloads?: GuestDownload[]
  /**
   * A link with a rule ("Who can open"): what a visitor who holds the address and has proved nothing is told. Such a
   * link has no token of its own (`token` is ''): main signs one a person, on ask (`who-open`).
   */
  gate?: GuestGateFacts
  /** the ways of proving an email that are ready on this host for the link */
  ways?: GuestWay[]
  /**
   * Sign-in, while a way of it is on ("Sign-in"): where a provider sends a browser back to, and each way's client id.
   * A client id is public (it is in every sign-in address). The client's secret is never here: it stays in main's vault.
   */
  signin?: GuestSigninFacts
  /**
   * People whose tokens must die: person → a moment (ms, on a second's edge); a token of theirs signed before it
   * opens nothing. An entry lives 15 minutes, longer than any token.
   */
  cuts?: Record<string, number>
  /**
   * the people under the link, by person id: the name presence shows for each and, where their own sign-in gave a
   * picture, its tag (`face`), which is the key of its address on the guest origin (`guestFaceIn`). Never an email.
   */
  people?: Record<string, { name: string; face?: string }>
}

/**
 * The name a guest principal shows under a link's facts: a person's own under a gated link, the link's one name
 * otherwise. A person the facts do not name is "A guest".
 */
export function guestNameIn(facts: Pick<GuestLinkFacts, 'name' | 'people'>, principal: string | null | undefined): string {
  const person = guestOf(principal)?.person
  return person ? (facts.people?.[person]?.name ?? 'A guest') : facts.name
}

/** The image types a person's picture may be kept and served as: none a browser would run as a page. One list for main's store and the service's route. */
export const PICTURE_TYPES: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
/** The most a person's picture holds (the fetch's own cap). */
export const PICTURE_MAX_BYTES = 2 * 1024 * 1024

/**
 * Where a guest principal's own picture is served, by a link's facts: `/g/<link>/face/<tag>` on the guest origin (a
 * path, so a guest's page reads it from its own origin and the page's `img-src 'self'` stands), or null for a link's
 * one guest, a person the facts do not name and a person with no picture. The tag is the picture's key (an `<img>`
 * can send no token): random, and handed out only inside that item's presence. The address names no person: who wears
 * a tag is read here, from the facts (`facePersonIn`).
 */
export function guestFaceIn(linkId: string, facts: Pick<GuestLinkFacts, 'people'>, principal: string | null | undefined): string | null {
  const guest = guestOf(principal)
  const tag = guest?.person && guest.link === linkId ? facts.people?.[guest.person]?.face : undefined
  return tag ? `/g/${linkId}/face/${tag}` : null
}

/** Whose picture a tag is, by a link's facts: the id of the standing person who wears it, or null. `same` compares two tags (the route's, in constant time). */
export function facePersonIn(facts: Pick<GuestLinkFacts, 'people'>, tag: string, same: (a: string, b: string) => boolean = (a, b) => a === b): string | null {
  let found: string | null = null
  // Every person is compared, whoever matches: how long it takes says nothing of where the tag sits.
  for (const [person, p] of Object.entries(facts.people ?? {})) if (typeof p.face === 'string' && same(p.face, tag)) found ??= person
  return found
}

/**
 * How a guest's page, or a file it downloads, names a guest who wrote a comment: a person of the same gated link by the
 * name they gave there, when the reader is a person of it too, and every other guest "A guest". A guest learns no email from here, and no one of another link.
 */
export function guestAuthorName(author: string, me: string, people: GuestLinkFacts['people']): string {
  const them = guestOf(author)
  const mine = guestOf(me)
  // Only a person reads another's name: a plain visitor of a link loosened to anyone reads none of its past people.
  return them?.person && mine?.person && them.link === mine.link ? (people?.[them.person]?.name ?? 'A guest') : 'A guest'
}

/** The owner's hosted editor: a ticket that opens once, then a session renewed by a key the service makes. */
export interface OpenPassFacts {
  ticketHash: string
  /** the ticket opens nothing after this */
  ticketUntil: number
  /** when main made it: a service started after this refuses it, so a restart never lets a used ticket open again */
  issuedAt: number
  title: string
  /** the owner's name, as the link rows carry it: what his hosted page says on his caret */
  owner?: string
  token: string
  tokenExp: number
  /** a sheet kept as a file (`.tcsheet`): its resolved path on this host, which the live socket opens for this pass's token alone */
  sheetFile?: string
}

export type GuestServiceLink = ServiceLink & { role: GuestRole } & ({ guest: GuestLinkFacts; pass?: never } | { pass: OpenPassFacts; guest?: never; item: { doc: string } | { sheet: string } })

/** A pass is listed under this prefix, so no guest link id can be one. */
export const PASS_PREFIX = 'open.'
