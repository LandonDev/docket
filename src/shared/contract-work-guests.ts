import { z } from 'zod'
import { request, type CapsOf, type RelayOf } from './work/wire'
import { GUEST_ROLES, guestTableOf, isResourceTable, SHARE_REFUSALS, type GuestRole } from './work/guestRoles'
import { downloadsRefusal, GUEST_DOWNLOADS, type GuestDownload } from './work/guestDownloads'
import { accessRefusal, type GuestAccess } from './work/guestAccess'
import type { GuestWay } from './work/guestProof'
import { SIGNIN_WAYS } from './work/guestSignin'

/**
 * The guests pillar's wire (docs/agents/work-guests.md). Its methods are
 * `work.guests.<verb>` and its push `work.guests`; src/shared/work/wire.ts has
 * the helpers and the rules.
 *
 * A guest link lets one named person open one LifeOS document or sheet, or
 * one TempCode document or sheet kept as a file, on the hosted page, with no
 * sign-in, to view, comment or edit, until it ends or the owner revokes it
 * (architecture §8.6); or one LifeOS project, to
 * view: its tasks, and its documents and sheets read-only
 * (src/shared/work/guestProjection.ts). The rows live on the host that
 * serves LifeOS's documents (the box); any other host answers
 * `served elsewhere: <env>` and the client asks that one (§19).
 */

export { GUEST_ROLES, type GuestRole } from './work/guestRoles'
export { defaultDownloads, GUEST_DOWNLOADS, type GuestDownload } from './work/guestDownloads'
export type { GuestAccess } from './work/guestAccess'

/** A LifeOS document, sheet or project. */
export const LifeosGuestSourceSchema = z.object({ at: z.literal('lifeos'), table: z.enum(['docs', 'sheets', 'projects']), id: z.string().regex(/^[A-Za-z0-9]{1,64}$/) })
/**
 * A TempCode document or sheet kept as a file (`.tcdoc`, `.tcsheet`), named as the item that shows it names it: its
 * host and its path there. The host that has the file makes the link, and only one whose pages a guest can reach.
 */
export const FileGuestSourceSchema = z.object({ at: z.literal('file'), host: z.string().min(1).max(200), path: z.string().min(1).max(4096) })
/** What a link can be for: a LifeOS document, sheet or project, or a document or sheet kept as a file. */
export const GuestSourceSchema = z.union([LifeosGuestSourceSchema, FileGuestSourceSchema])
export type GuestSource = z.infer<typeof GuestSourceSchema>
export type LifeosGuestSource = z.infer<typeof LifeosGuestSourceSchema>
export type FileGuestSource = z.infer<typeof FileGuestSourceSchema>

/**
 * A link's item as its row keeps it: a file's with its kind and an id of its own (a digest of the path, so a list
 * can key it and the phone, which reads `at`, `table` and `id`, reads it as any other row).
 */
export type GuestLinkSource = LifeosGuestSource | (FileGuestSource & { table: 'docs' | 'sheets' | 'pages' | 'pictures'; id: string })

export { guestRolesOf, guestTableOf } from './work/guestRoles'

/**
 * What the owner's own hosted editor can open: a LifeOS document or sheet, or a document or sheet kept as a
 * file, named by the canvas item that shows it (a thread's, or a Files tab's), never by a path.
 */
export const TicketSourceSchema = z.union([LifeosGuestSourceSchema, z.object({ at: z.literal('item'), itemId: z.string().min(1).max(100) })])
export type TicketSource = z.infer<typeof TicketSourceSchema>

/** Ends: at least an hour away, at most a year. Thirty days unless he picks. */
export const GUEST_DEFAULT_DAYS = 30
export const GUEST_MIN_MS = 60 * 60_000
export const GUEST_MAX_MS = 366 * 24 * 60 * 60_000
/** An ended or revoked link stays listed this long, muted, so he can make it again. */
export const GUEST_KEEP_MS = 7 * 24 * 60 * 60_000

export const GuestNameSchema = z.string().trim().min(1).max(80)
export const GuestTitleSchema = z.string().trim().min(1).max(200)

/** One person who proved an email under a gated link, as its owner reads them. Never answered to a thread. */
export interface GuestPersonRow {
  id: string
  /** the address as proven */
  email: string
  name: string
  via: GuestWay
  provedAt: number
  lastSeenAt: number | null
  /** how many of their sockets are open now */
  open: number
  /** when he removed them, or a rule he tightened left them out; null while they may open it */
  removedAt: number | null
}

export interface GuestLinkRow {
  id: string
  /** the one person it is for; under a rule, the link's label */
  name: string
  source: GuestLinkSource
  /** the item's title when the link was made */
  title: string
  role: GuestRole
  createdAt: number
  expiresAt: number
  revokedAt: number | null
  /** who made it: the owner in the dialog, or his press on an agent's request */
  by: 'owner' | 'agent'
  /** when the guest last opened it, and how many of their sockets are open now; null when the service is not running */
  lastOpenedAt: number | null
  open: number
  /** the formats the guest may download the item as; none for a project's link, and for a link made before downloads (absent from an older host) */
  downloads?: GuestDownload[]
  /** the guest's last download, as main recorded it; null before any (absent from an older host) */
  lastDownload?: { format: GuestDownload; at: number } | null
  /** who may open it (shared/work/guestAccess.ts); absent for anyone with the address */
  access?: GuestAccess
  /** who proved an email under it, the removed ones too; absent for a link with no rule, and in every answer to a thread */
  people?: GuestPersonRow[]
  /** how many people it holds now, removed ones aside; absent for a link with no rule */
  peopleCount?: number
  /** the job the item is in, as LifeOS names it ("purdue"); absent when no job holds it or LifeOS did not answer */
  sector?: string
}

const linkId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/)
/** The formats a link lets its guest download (shared/work/guestDownloads.ts): a document's Word, PDF and Markdown; a sheet's Excel, CSV and PDF. */
const downloads = z.array(z.enum(GUEST_DOWNLOADS)).max(GUEST_DOWNLOADS.length)
/** The phone's name for one press of Create link, answered once (guests/attempts.ts). */
const attempt = z.string().min(8).max(64)
const personId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)
/**
 * Who may open a link (shared/work/guestAccess.ts). Read loosely here: `guestRefusal` says what is wrong with a
 * list in words a screen shows (an empty one, a bad address, a public domain, too many).
 */
export const GuestAccessSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('anyone') }),
  z.object({ kind: z.literal('emails'), emails: z.array(z.string().max(320)).max(200) }),
  z.object({ kind: z.literal('domain'), domains: z.array(z.string().max(260)).max(50) })
])

export const GuestsRequestSchemas = [
  /** Every link made on this host, live ones first; ended and revoked ones for a week. */
  request('work.guests.list', z.object({})),
  /** One item's links, for its Share sheet. */
  request('work.guests.forItem', z.object({ source: GuestSourceSchema })),
  /**
   * The owner's own link, its address in the answer (and again from `work.guests.address`). `attempt` (the phone's): a
   * repeat of the key makes no second link; it answers `GuestCreatedAgain`, the link with no address.
   */
  request('work.guests.create', z.object({ source: GuestSourceSchema, title: GuestTitleSchema, name: GuestNameSchema, role: z.enum(GUEST_ROLES), expiresAt: z.number().int(), downloads: downloads.optional(), access: GuestAccessSchema.optional(), attempt: attempt.optional() })),
  /** → GuestAttemptAnswer: what became of a Create link named by its `attempt` key, read without making anything. */
  request('work.guests.attempt', z.object({ attempt })),
  /**
   * A new address for a live link, shown once: the one before opens nothing from now on. `attempt` (the phone's): the
   * host answers the key once, as Create's, so a repeat after a lost answer replaces nothing again and answers
   * `{again: true}` with no address; `work.guests.attempt` reads it back.
   */
  request('work.guests.rekey', z.object({ linkId, attempt: attempt.optional() })),
  /**
   * → GuestAddress: a live link's address, for the owner's Copy address and Open, every time he asks (the secret is
   * kept sealed with the host's key, guests/addressKey.ts). Null for a link that is not live, or one made before the
   * host kept its secrets: Replace address… gives that one an address that can be shown again.
   */
  request('work.guests.address', z.object({ linkId })),
  /** Revoked at once: the guest's sockets close within a second. */
  request('work.guests.revoke', z.object({ linkId })),
  /** What a live link lets its guest do, changed at once: the guest's page opens again as the new role; the address stays. */
  request('work.guests.setRole', z.object({ linkId, role: z.enum(GUEST_ROLES) })),
  /** What a live link lets its guest download, changed at once (none: `[]`); a project's link takes none. */
  request('work.guests.setDownloads', z.object({ linkId, downloads })),
  /**
   * Who may open a live link, changed at once. Tightened: everyone the rule no longer fits is out, their pages at the
   * gate. Loosened to anyone: the link opens by its address alone again.
   */
  request('work.guests.setAccess', z.object({ linkId, access: GuestAccessSchema })),
  /** One person out of a gated link at once: their sockets close within a second, and their mailbox stays out until `allowPerson`. */
  request('work.guests.removePerson', z.object({ linkId, personId })),
  /** A removed person may prove their email again. */
  request('work.guests.allowPerson', z.object({ linkId, personId })),
  /** → GuestWho: the people of one item's live links by principal, for his own window's faces and names. His window only: never a thread, never a key. */
  request('work.guests.who', z.object({ source: GuestSourceSchema })),
  /**
   * The origin guest pages are served on (`https://share.landonhale.com`), or null for the host's own. Taken only
   * once that origin has answered as this very host's Work service, so a wrong name cannot break links.
   */
  request('work.guests.setOrigin', z.object({ origin: z.string().max(200).nullable() })),
  /**
   * → GuestSigninSettings: Google's and Microsoft's sign-in at a gated link's gate, as Settings → Files → Guest sign-in
   * reads it on the computer that serves the links: each way's client id, whether its secret is kept (never the
   * secret), and the redirect address to register. His window only.
   */
  request('work.guests.signin.get', z.object({})),
  /**
   * → GuestSigninSettings: one way's client, pasted. An id and a secret turn the way on; an id alone keeps the secret
   * already kept; an empty id takes the way off and forgets its secret. His window only.
   */
  request('work.guests.signin.set', z.object({ way: z.enum(SIGNIN_WAYS), clientId: z.string().max(200), secret: z.string().max(500).optional() })),
  /** The owner's own hosted editor (`/w/open#t=<ticket>`), for the phone: a ticket that opens once, within two minutes. */
  request('work.guests.ticket', z.object({ source: TicketSourceSchema, title: GuestTitleSchema }))
] as const

export interface GuestCreated {
  link: GuestLinkRow
  /** the address with its secret; the host can show it again to its owner (`work.guests.address`), never to a thread */
  url: string
}

export interface GuestAddress {
  url: string | null
}

/**
 * A repeat of a Create link's attempt key once the first has answered: the link it made, as it stands now, and no
 * address, which was shown once and kept only as a hash. Replace address… makes a new one.
 */
export interface GuestCreatedAgain {
  link: GuestLinkRow
  again: true
}

/** What became of a Create link by its attempt key: made (the link's id), refused, or cut off by a restart, in the host's words. */
export interface GuestAttemptAnswer {
  state: 'none' | 'making' | 'made' | 'refused' | 'unknown'
  linkId?: string
  words?: string
}

/** Who each guest principal on an item is: a person under a gated link, by `guest:<link>.<person>`. */
export type GuestWho = Record<string, { email: string; name: string }>

export type GuestsPush = { push: 'work.guests' }

export const GUESTS_CAPS = {
  'work.guests.list': 'read',
  'work.guests.forItem': 'read',
  // Letting someone outside in is an outward act: a key must be able to approve one.
  'work.guests.create': 'approve',
  'work.guests.rekey': 'approve',
  // The address lets someone outside in: as much as making the link.
  'work.guests.address': 'approve',
  // Says whether a press made a link: as much as making it may know.
  'work.guests.attempt': 'approve',
  'work.guests.revoke': 'operate',
  // A role can widen what someone outside may do: as making the link, a key that may approve.
  'work.guests.setRole': 'approve',
  // A download hands a copy outside for good: as widening what a link may do.
  'work.guests.setDownloads': 'approve',
  // A rule can widen who gets in: as making the link.
  'work.guests.setAccess': 'approve',
  // Removing a person only narrows, as revoke.
  'work.guests.removePerson': 'admin',
  'work.guests.allowPerson': 'admin',
  // People's addresses: the host answers its own window alone, whatever a key may do (guests/index.ts).
  'work.guests.who': 'admin',
  // Where every guest's page is served from: the host's own setting, as its other addresses are.
  'work.guests.setOrigin': 'admin',
  // Who may vouch for a guest's address: the host's own setting, and a client's secret goes in with it.
  'work.guests.signin.get': 'admin',
  'work.guests.signin.set': 'admin',
  'work.guests.ticket': 'operate'
} satisfies CapsOf<typeof GuestsRequestSchemas>
export const GUESTS_RELAY = {} satisfies RelayOf<typeof GuestsRequestSchemas>

/** What `share.guestLink` holds: exactly the link that will be made. */
export const GuestLinkActSchema = z.object({
  source: GuestSourceSchema,
  /** a file's id when the thread asked (`fileLinkId` of its resolved path): his press makes the link only for that same file */
  fileId: z.string().max(64).optional(),
  /** the id that file carried inside it then (guests/fileIdent.ts): another file put at the same path since is not the one he was asked about */
  fileUid: z.string().max(64).optional(),
  title: GuestTitleSchema,
  name: GuestNameSchema,
  role: z.enum(GUEST_ROLES),
  expiresAt: z.number().int(),
  /** the formats the guest may download (`defaultDownloads` for the thread's job); none when absent */
  downloads: downloads.optional(),
  /** who may open it; anyone with the address when absent */
  access: GuestAccessSchema.optional()
})
export type GuestLinkAct = z.infer<typeof GuestLinkActSchema>

/** Why a link cannot be made as asked, in words a screen shows; null when it can. */
export function guestRefusal(p: { source: GuestSource; role: GuestRole; expiresAt: number; downloads?: readonly string[]; access?: GuestAccess | null; thread?: boolean }, now = Date.now()): string | null {
  const table = guestTableOf(p.source)
  if (!table) return SHARE_REFUSALS.other
  if (isResourceTable(table)) {
    if (p.role !== 'view') return 'A page or picture set link can view.'
    if (p.downloads?.length) return 'A page or picture set link takes no downloads.'
  }
  const downloads = downloadsRefusal(table, p.downloads)
  if (downloads) return downloads
  if (table === 'projects' && p.role !== 'view') return 'A project link can view.'
  if (table === 'sheets' && p.role === 'comment') return 'A sheet link can view or edit.'
  if (p.expiresAt < now + GUEST_MIN_MS) return 'A link ends at least an hour from now.'
  if (p.expiresAt > now + GUEST_MAX_MS) return 'A link ends within a year.'
  return accessRefusal(p.access, { thread: p.thread })
}
