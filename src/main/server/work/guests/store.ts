import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { canonicalPath } from '../service/ctx'
import { GUEST_KEEP_MS, type GuestDownload, type GuestLinkRow, type GuestLinkSource, type GuestRole } from '@shared/contract-work-guests'
import { accessOf, guestOf, NOBODY, type GuestGate } from '@shared/work/guestAccess'
import type { GuestWay, ProvenVisitor } from '@shared/work/guestProof'
import { hostAddressKey, seal, unseal, type AddressKey } from './addressKey'

/**
 * The guest link rows (`work_guest_links`, architecture §8.6). The secret is
 * 32 random bytes in the address's fragment. The service checks it by its
 * SHA-256: a guess has 2^256 to cover, so no slow hash is needed. The row also
 * keeps it sealed with this host's address key (addressKey.ts), so the host can
 * give the owner the address again; never a thread. Rows are never deleted
 * while they matter: a revoked or ended one stays listed a week.
 */

export const GUEST_LINKS_TABLE = 'work_guest_links'
export const GUEST_MARKS_TABLE = 'work_guest_marks'
/** The people who proved an email under a gated link, and each device's proof (docs/agents/work-guests.md "A person under a link"). */
export const GUEST_PEOPLE_TABLE = 'work_guest_people'
export const GUEST_SESSIONS_TABLE = 'work_guest_sessions'

export function ensureGuestTables(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS ${GUEST_LINKS_TABLE} (
    id TEXT PRIMARY KEY,
    secret_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    source TEXT NOT NULL,
    title TEXT NOT NULL,
    role TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER,
    by_session TEXT
  )`)
  // What this host has marked shared in LifeOS: a project link marks every document and sheet the
  // project shows, and only this remembers them once the link is over and the host has restarted.
  db.exec(`CREATE TABLE IF NOT EXISTS ${GUEST_MARKS_TABLE} (key TEXT PRIMARY KEY)`)
  // A file link's file, by the id inside it (fileIdent.ts); null for a LifeOS row's link, and for a file's made before the rule.
  const columns = new Set((db.prepare(`PRAGMA table_info(${GUEST_LINKS_TABLE})`).all() as { name: string }[]).map((c) => c.name))
  if (!columns.has('file_uid')) db.exec(`ALTER TABLE ${GUEST_LINKS_TABLE} ADD COLUMN file_uid TEXT`)
  // When the link was first opened, and when its guest last changed the item: what the owner has been told of (tells.ts).
  if (!columns.has('first_opened_at')) db.exec(`ALTER TABLE ${GUEST_LINKS_TABLE} ADD COLUMN first_opened_at INTEGER`)
  if (!columns.has('last_wrote_at')) db.exec(`ALTER TABLE ${GUEST_LINKS_TABLE} ADD COLUMN last_wrote_at INTEGER`)
  // What the guest may download (a JSON list; null, as for every link made before downloads: none), and their last one.
  if (!columns.has('downloads')) db.exec(`ALTER TABLE ${GUEST_LINKS_TABLE} ADD COLUMN downloads TEXT`)
  if (!columns.has('last_download_at')) db.exec(`ALTER TABLE ${GUEST_LINKS_TABLE} ADD COLUMN last_download_at INTEGER`)
  if (!columns.has('last_download_format')) db.exec(`ALTER TABLE ${GUEST_LINKS_TABLE} ADD COLUMN last_download_format TEXT`)
  // The secret sealed with this host's address key (addressKey.ts); null for a link made before, or where no key could be kept.
  if (!columns.has('secret_sealed')) db.exec(`ALTER TABLE ${GUEST_LINKS_TABLE} ADD COLUMN secret_sealed TEXT`)
  // Who may open the link (a JSON rule, guestAccess.ts; null, as for every link made before: anyone with the address),
  // and his press that covers its code mails.
  if (!columns.has('access')) db.exec(`ALTER TABLE ${GUEST_LINKS_TABLE} ADD COLUMN access TEXT`)
  if (!columns.has('covered_at')) db.exec(`ALTER TABLE ${GUEST_LINKS_TABLE} ADD COLUMN covered_at INTEGER`)
  // One row a mailbox a link (`key`: the address with its +tag dropped). Kept on this host alone, gone with its link's row.
  db.exec(`CREATE TABLE IF NOT EXISTS ${GUEST_PEOPLE_TABLE} (
    id TEXT PRIMARY KEY,
    link_id TEXT NOT NULL,
    email TEXT NOT NULL,
    key TEXT NOT NULL,
    name TEXT NOT NULL,
    via TEXT NOT NULL,
    iss TEXT,
    sub TEXT,
    tenant TEXT,
    proved_at INTEGER NOT NULL,
    last_seen_at INTEGER,
    first_opened_at INTEGER,
    last_wrote_at INTEGER,
    removed_at INTEGER,
    removed_why TEXT,
    cut_at INTEGER,
    picture BLOB,
    picture_type TEXT,
    picture_tag TEXT,
    UNIQUE (link_id, key)
  )`)
  // A device's proof: the hash of the pass its page keeps. Bound to one link and one person.
  db.exec(`CREATE TABLE IF NOT EXISTS ${GUEST_SESSIONS_TABLE} (
    id TEXT PRIMARY KEY,
    link_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    made_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    last_used_at INTEGER,
    ended_at INTEGER,
    ended_why TEXT
  )`)
  db.exec(`CREATE INDEX IF NOT EXISTS ${GUEST_SESSIONS_TABLE}_person ON ${GUEST_SESSIONS_TABLE} (link_id, person_id)`)
}

/** A link's row as main keeps it: the public row and what only the host may read. */
export interface StoredLink extends Omit<GuestLinkRow, 'lastOpenedAt' | 'open' | 'downloads' | 'lastDownload' | 'access' | 'people' | 'peopleCount'> {
  /** who may open it; null for anyone with the address */
  access: GuestGate | null
  /** his press that covers this link's code mails; null until one */
  coveredAt: number | null
  downloads: GuestDownload[]
  lastDownload: { format: GuestDownload; at: number } | null
  secretHash: string
  /** the thread whose request his press granted; null for his own */
  bySession: string | null
  /** a file link's file, by the id inside it; null for any other link, and until an older file link's is read */
  fileUid: string | null
  /** when the link was first opened, as the owner was told; null until it is */
  firstOpenedAt: number | null
  /** when its guest last changed the item, as last told; null until they do */
  lastWroteAt: number | null
}

type Raw = {
  id: string
  secret_hash: string
  name: string
  source: string
  title: string
  role: string
  created_at: number
  expires_at: number
  revoked_at: number | null
  by_session: string | null
  file_uid?: string | null
  first_opened_at?: number | null
  last_wrote_at?: number | null
  downloads?: string | null
  last_download_at?: number | null
  last_download_format?: string | null
  access?: string | null
  covered_at?: number | null
}

/** A person under a gated link, as main keeps them. The email never leaves this host. */
export interface StoredPerson {
  id: string
  linkId: string
  /** the address as proven */
  email: string
  /** the mailbox: the address with any +tag dropped */
  key: string
  name: string
  via: GuestWay
  tenant: string | null
  provedAt: number
  lastSeenAt: number | null
  /** when he was told of this person's first open; null until he is */
  firstOpenedAt: number | null
  /** when this person last changed the item, as last told; null until they do */
  lastWroteAt: number | null
  removedAt: number | null
  /** his Remove, or a rule he tightened past them */
  removedWhy: 'him' | 'rule' | null
  /** tokens signed before this are dead */
  cutAt: number | null
  /** the tag of the picture their own sign-in gave (`setPicture`); null while they have none */
  pictureTag: string | null
}

type RawPerson = { id: string; link_id: string; email: string; key: string; name: string; via: string; tenant: string | null; proved_at: number; last_seen_at: number | null; first_opened_at: number | null; last_wrote_at: number | null; removed_at: number | null; removed_why: string | null; cut_at: number | null; picture_tag: string | null }

// The picture's bytes are read only when its face is served (`picture`); a tag with no picture names nothing.
const PERSON_COLUMNS = 'id, link_id, email, key, name, via, tenant, proved_at, last_seen_at, first_opened_at, last_wrote_at, removed_at, removed_why, cut_at, CASE WHEN picture IS NOT NULL THEN picture_tag END AS picture_tag'

const personOf = (r: RawPerson): StoredPerson => ({
  id: r.id,
  linkId: r.link_id,
  email: r.email,
  key: r.key,
  name: r.name,
  via: r.via as GuestWay,
  tenant: r.tenant,
  provedAt: r.proved_at,
  lastSeenAt: r.last_seen_at,
  firstOpenedAt: r.first_opened_at,
  lastWroteAt: r.last_wrote_at,
  removedAt: r.removed_at,
  removedWhy: r.removed_at === null ? null : r.removed_why === 'rule' ? 'rule' : 'him',
  cutAt: r.cut_at,
  pictureTag: r.picture_tag
})

/** The image types a person's picture may be kept and served as: none a browser would run as a page. */
export const PICTURE_TYPES: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
/** The most a person's picture holds (the fetch's own cap). */
export const PICTURE_MAX_BYTES = 2 * 1024 * 1024

/** A device's proof as main reads it back from a pass. */
export interface StoredSession {
  id: string
  linkId: string
  personId: string
  expiresAt: number
}

/** Why a session ended: his Remove, a rule tightened or dropped, a new address, a revoke. */
export type SessionEnd = 'removed' | 'rule' | 'rekey' | 'revoked'

/** How often a person's last-seen and a session's last-used are written at most. */
const SEEN_EVERY_MS = 60_000

const downloadsOf = (json: string | null | undefined): GuestDownload[] => {
  try {
    const v = JSON.parse(json ?? '[]') as unknown
    return Array.isArray(v) ? (v.filter((f) => typeof f === 'string') as GuestDownload[]) : []
  } catch {
    return []
  }
}

const rowOf = (r: Raw): StoredLink => ({
  id: r.id,
  secretHash: r.secret_hash,
  name: r.name,
  source: JSON.parse(r.source) as GuestLinkSource,
  title: r.title,
  role: r.role as GuestRole,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  revokedAt: r.revoked_at,
  by: r.by_session ? 'agent' : 'owner',
  bySession: r.by_session,
  fileUid: r.file_uid ?? null,
  firstOpenedAt: r.first_opened_at ?? null,
  lastWroteAt: r.last_wrote_at ?? null,
  downloads: downloadsOf(r.downloads),
  lastDownload: r.last_download_at && r.last_download_format ? { format: r.last_download_format as GuestDownload, at: r.last_download_at } : null,
  // A kept rule that cannot be read opens for nobody, never for anyone.
  access: r.access != null ? (accessOf(r.access) ?? NOBODY) : null,
  coveredAt: r.covered_at ?? null
})

export const hashSecret = (secret: string): string => createHash('sha256').update(secret, 'utf8').digest('hex')

/** Two short texts compared in the same time whatever they hold. */
export function sameText(a: string, b: string): boolean {
  const x = createHash('sha256').update(a, 'utf8').digest()
  const y = createHash('sha256').update(b, 'utf8').digest()
  return timingSafeEqual(x, y)
}

export const isLive = (l: Pick<StoredLink, 'revokedAt' | 'expiresAt'>, now = Date.now()): boolean => l.revokedAt === null && now < l.expiresAt

/** A link's item as a key: a LifeOS row's `<table>:<id>` (as LifeOS's marks are named), a file's `file:<id>`. */
export const sourceKey = (s: Pick<GuestLinkSource, 'at' | 'table' | 'id'>): string => (s.at === 'file' ? `file:${s.id}` : `${s.table}:${s.id}`)

/** A file's id among the links: a digest of its resolved path, so two spellings of one file are one item. */
export const fileLinkId = (resolved: string): string => createHash('sha256').update(resolved, 'utf8').digest('hex').slice(0, 40)

export class GuestStore {
  constructor(
    private readonly db: DatabaseSync,
    /** what seals each secret in its row; a test hands in its own */
    private readonly key: AddressKey = hostAddressKey
  ) {}

  private sealed(id: string, secret: string): string | null {
    const key = this.key.get()
    return key ? seal(key, id, secret) : null
  }

  /** A live link's secret, unsealed for its owner's Copy address; null for a link not live, or one whose secret was never kept. */
  secret(id: string, now = Date.now()): string | null {
    const r = this.db.prepare(`SELECT secret_sealed FROM ${GUEST_LINKS_TABLE} WHERE id = ? AND revoked_at IS NULL AND expires_at > ?`).get(id, now) as { secret_sealed?: string | null } | undefined
    const key = r?.secret_sealed ? this.key.get() : null
    return key && r?.secret_sealed ? unseal(key, id, r.secret_sealed) : null
  }

  /** A new link and its secret; the secret is returned here and nowhere else. */
  create(
    o: { name: string; source: GuestLinkSource; title: string; role: GuestRole; expiresAt: number; bySession: string | null; fileUid?: string | null; downloads?: readonly GuestDownload[]; access?: GuestGate | null; covered?: boolean },
    now = Date.now()
  ): { link: StoredLink; secret: string } {
    const id = randomBytes(12).toString('base64url')
    const secret = randomBytes(32).toString('base64url')
    this.db
      .prepare(`INSERT INTO ${GUEST_LINKS_TABLE} (id, secret_hash, name, source, title, role, created_at, expires_at, revoked_at, by_session, file_uid, secret_sealed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`)
      .run(id, hashSecret(secret), o.name, JSON.stringify(o.source), o.title, o.role, now, o.expiresAt, o.bySession, o.fileUid ?? null, this.sealed(id, secret))
    if (o.downloads?.length) this.setDownloads(id, o.downloads, now)
    if (o.access) this.setAccess(id, o.access, now)
    if (o.covered) this.cover(id, now)
    return { link: this.get(id)!, secret }
  }

  /** What a live link's guest may download, changed; false for a link that is not live. */
  setDownloads(id: string, downloads: readonly GuestDownload[], now = Date.now()): boolean {
    return Number(this.db.prepare(`UPDATE ${GUEST_LINKS_TABLE} SET downloads = ? WHERE id = ? AND revoked_at IS NULL AND expires_at > ?`).run(downloads.length ? JSON.stringify(downloads) : null, id, now).changes) > 0
  }

  /** The guest's last download: what his lists say of the link ("downloaded as PDF Dec 1"). */
  noteDownload(id: string, format: GuestDownload, at = Date.now()): void {
    this.db.prepare(`UPDATE ${GUEST_LINKS_TABLE} SET last_download_at = ?, last_download_format = ? WHERE id = ?`).run(at, format, id)
  }

  /** What the owner has been told of a link: its first open, its guest's last change (tells.ts). */
  setSeen(id: string, o: { firstOpenedAt?: number; lastWroteAt?: number }): void {
    if (o.firstOpenedAt !== undefined) this.db.prepare(`UPDATE ${GUEST_LINKS_TABLE} SET first_opened_at = ? WHERE id = ? AND first_opened_at IS NULL`).run(o.firstOpenedAt, id)
    if (o.lastWroteAt !== undefined) this.db.prepare(`UPDATE ${GUEST_LINKS_TABLE} SET last_wrote_at = ? WHERE id = ?`).run(o.lastWroteAt, id)
  }

  /** What the owner has been told of one person under a link: their first open, their last change (tells.ts). */
  setPersonSeen(linkId: string, personId: string, o: { firstOpenedAt?: number; lastWroteAt?: number }): void {
    if (o.firstOpenedAt !== undefined) this.db.prepare(`UPDATE ${GUEST_PEOPLE_TABLE} SET first_opened_at = ? WHERE link_id = ? AND id = ? AND first_opened_at IS NULL`).run(o.firstOpenedAt, linkId, personId)
    if (o.lastWroteAt !== undefined) this.db.prepare(`UPDATE ${GUEST_PEOPLE_TABLE} SET last_wrote_at = ? WHERE link_id = ? AND id = ?`).run(o.lastWroteAt, linkId, personId)
  }

  /** A file link made before links knew their file by its id: the id its file carries now is taken as its own, once. */
  setFileUid(id: string, uid: string): void {
    this.db.prepare(`UPDATE ${GUEST_LINKS_TABLE} SET file_uid = ? WHERE id = ? AND file_uid IS NULL`).run(uid, id)
  }

  get(id: string): StoredLink | null {
    const r = this.db.prepare(`SELECT * FROM ${GUEST_LINKS_TABLE} WHERE id = ?`).get(id) as Raw | undefined
    return r ? rowOf(r) : null
  }

  /** A new secret for a live link: the address shown before opens nothing from now on. Null for a link that is not live. */
  rekey(id: string, now = Date.now()): string | null {
    const secret = randomBytes(32).toString('base64url')
    const changed = this.db
      .prepare(`UPDATE ${GUEST_LINKS_TABLE} SET secret_hash = ?, secret_sealed = ? WHERE id = ? AND revoked_at IS NULL AND expires_at > ?`)
      .run(hashSecret(secret), this.sealed(id, secret), id, now).changes
    return Number(changed) > 0 ? secret : null
  }

  /** A link that was never made: LifeOS did not take its item's `shared`, so nothing of it was ever live. Its people go with its row. */
  forget(id: string): void {
    this.db.prepare(`DELETE FROM ${GUEST_SESSIONS_TABLE} WHERE link_id = ?`).run(id)
    this.db.prepare(`DELETE FROM ${GUEST_PEOPLE_TABLE} WHERE link_id = ?`).run(id)
    this.db.prepare(`DELETE FROM ${GUEST_LINKS_TABLE} WHERE id = ?`).run(id)
  }

  /** Who may open a live link, changed (null: anyone with the address); false for a link that is not live. */
  setAccess(id: string, access: GuestGate | null, now = Date.now()): boolean {
    return Number(this.db.prepare(`UPDATE ${GUEST_LINKS_TABLE} SET access = ? WHERE id = ? AND revoked_at IS NULL AND expires_at > ?`).run(access ? JSON.stringify(access) : null, id, now).changes) > 0
  }

  /** His press that covers this link's code mails, stamped once: the first press stands. */
  cover(id: string, now = Date.now()): void {
    this.db.prepare(`UPDATE ${GUEST_LINKS_TABLE} SET covered_at = ? WHERE id = ? AND covered_at IS NULL`).run(now, id)
  }

  person(linkId: string, personId: string): StoredPerson | null {
    const r = this.db.prepare(`SELECT ${PERSON_COLUMNS} FROM ${GUEST_PEOPLE_TABLE} WHERE link_id = ? AND id = ?`).get(linkId, personId) as RawPerson | undefined
    return r ? personOf(r) : null
  }

  /** The person a mailbox is under a link, removed or not. */
  personByKey(linkId: string, key: string): StoredPerson | null {
    const r = this.db.prepare(`SELECT ${PERSON_COLUMNS} FROM ${GUEST_PEOPLE_TABLE} WHERE link_id = ? AND key = ?`).get(linkId, key) as RawPerson | undefined
    return r ? personOf(r) : null
  }

  /** Everyone who ever proved an email under a link, in the order they came; the removed ones too. */
  people(linkId: string): StoredPerson[] {
    return (this.db.prepare(`SELECT ${PERSON_COLUMNS} FROM ${GUEST_PEOPLE_TABLE} WHERE link_id = ? ORDER BY proved_at, id`).all(linkId) as RawPerson[]).map(personOf)
  }

  /** How many seats a link has taken: its people who are not removed. */
  seats(linkId: string): number {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM ${GUEST_PEOPLE_TABLE} WHERE link_id = ? AND removed_at IS NULL`).get(linkId) as { n: number }).n
  }

  /** A new person under a link, from a proof. */
  addPerson(linkId: string, visitor: ProvenVisitor, key: string, name: string, now = Date.now()): StoredPerson {
    const id = randomBytes(9).toString('base64url')
    this.db
      .prepare(`INSERT INTO ${GUEST_PEOPLE_TABLE} (id, link_id, email, key, name, via, iss, sub, tenant, proved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, linkId, visitor.email, key, name, visitor.via, visitor.issuer.iss, visitor.issuer.sub, visitor.issuer.tenant ?? null, now)
    return this.person(linkId, id)!
  }

  /** The same mailbox proving again: how and when, and the address as proven now. The name stays as first given. `allow`: a removal by a tightened rule ends, since they fit again. */
  reprove(linkId: string, personId: string, visitor: ProvenVisitor, o: { allow?: boolean } = {}, now = Date.now()): void {
    this.db
      .prepare(`UPDATE ${GUEST_PEOPLE_TABLE} SET email = ?, via = ?, iss = ?, sub = ?, tenant = ?, proved_at = ? WHERE link_id = ? AND id = ?`)
      .run(visitor.email, visitor.via, visitor.issuer.iss, visitor.issuer.sub, visitor.issuer.tenant ?? null, now, linkId, personId)
    if (o.allow) this.allowPerson(linkId, personId)
  }

  /**
   * A person out of a link: marked, their tokens dead from `cutAt` (the cut stays, so a later Allow again revives
   * nothing signed before), every device's proof ended. False when they were already out, or are not this link's.
   */
  removePerson(linkId: string, personId: string, why: 'him' | 'rule', cutAt: number, now = Date.now()): boolean {
    const changed = this.db.prepare(`UPDATE ${GUEST_PEOPLE_TABLE} SET removed_at = ?, removed_why = ?, cut_at = ? WHERE link_id = ? AND id = ? AND removed_at IS NULL`).run(now, why, cutAt, linkId, personId).changes
    this.endSessions({ linkId, personId }, why === 'him' ? 'removed' : 'rule', now)
    return Number(changed) > 0
  }

  /** A removed person may prove again. Their old proofs stay ended. False when they were not removed. */
  allowPerson(linkId: string, personId: string): boolean {
    return Number(this.db.prepare(`UPDATE ${GUEST_PEOPLE_TABLE} SET removed_at = NULL, removed_why = NULL WHERE link_id = ? AND id = ? AND removed_at IS NOT NULL`).run(linkId, personId).changes) > 0
  }

  /**
   * The picture a person's own sign-in gave, kept on their row under a fresh tag no one can guess: its address on the
   * guest origin holds the tag, so a new picture has a new address and the old one opens nothing. Null takes it away.
   * A type no page may draw, or bytes past the cap, are kept as no picture. Answers the tag, or null for none.
   */
  setPicture(linkId: string, personId: string, picture: { bytes: Uint8Array; type: string } | null): string | null {
    const type = picture?.type.split(';')[0]!.trim().toLowerCase()
    const keep = picture && type && PICTURE_TYPES.has(type) && picture.bytes.byteLength > 0 && picture.bytes.byteLength <= PICTURE_MAX_BYTES ? { bytes: picture.bytes, type } : null
    const tag = keep ? randomBytes(18).toString('base64url') : null
    const changed = this.db.prepare(`UPDATE ${GUEST_PEOPLE_TABLE} SET picture = ?, picture_type = ?, picture_tag = ? WHERE link_id = ? AND id = ?`).run(keep ? Buffer.from(keep.bytes) : null, keep?.type ?? null, tag, linkId, personId).changes
    return Number(changed) > 0 ? tag : null
  }

  /** A standing person's picture, by the tag its address carries; null for a wrong tag, a removed person or no picture. */
  picture(linkId: string, personId: string, tag: string): { bytes: Uint8Array; type: string } | null {
    const r = this.db.prepare(`SELECT picture, picture_type, picture_tag FROM ${GUEST_PEOPLE_TABLE} WHERE link_id = ? AND id = ? AND removed_at IS NULL AND picture IS NOT NULL`).get(linkId, personId) as { picture: Uint8Array; picture_type: string | null; picture_tag: string | null } | undefined
    if (!r?.picture_tag || !r.picture_type || !sameText(r.picture_tag, tag)) return null
    return { bytes: r.picture, type: r.picture_type }
  }

  /** A person's tokens signed before now are dead, with nothing else changed. */
  cutPerson(linkId: string, personId: string, cutAt: number): void {
    this.db.prepare(`UPDATE ${GUEST_PEOPLE_TABLE} SET cut_at = ? WHERE link_id = ? AND id = ?`).run(cutAt, linkId, personId)
  }

  /** The people of a link whose tokens were cut since `since`: what the service must refuse while such a token could still live. */
  cuts(linkId: string, since: number): Record<string, number> {
    const rows = this.db.prepare(`SELECT id, cut_at FROM ${GUEST_PEOPLE_TABLE} WHERE link_id = ? AND cut_at > ?`).all(linkId, since) as { id: string; cut_at: number }[]
    return Object.fromEntries(rows.map((r) => [r.id, r.cut_at]))
  }

  /** A device's proof for a person: the pass is returned here and nowhere else; the row keeps its hash. */
  addSession(linkId: string, personId: string, expiresAt: number, now = Date.now()): string {
    const pass = randomBytes(32).toString('base64url')
    this.db
      .prepare(`INSERT INTO ${GUEST_SESSIONS_TABLE} (id, link_id, person_id, key_hash, made_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(randomBytes(9).toString('base64url'), linkId, personId, hashSecret(pass), now, expiresAt)
    return pass
  }

  /** The proof a pass names, when it is this link's, not ended and not past its day. A pass of another link names nothing here. */
  session(linkId: string, pass: string, now = Date.now()): StoredSession | null {
    if (typeof pass !== 'string' || pass.length < 20 || pass.length > 200) return null
    const r = this.db
      .prepare(`SELECT id, link_id, person_id, expires_at FROM ${GUEST_SESSIONS_TABLE} WHERE key_hash = ? AND link_id = ? AND ended_at IS NULL AND expires_at > ?`)
      .get(hashSecret(pass), linkId, now) as { id: string; link_id: string; person_id: string; expires_at: number } | undefined
    return r ? { id: r.id, linkId: r.link_id, personId: r.person_id, expiresAt: r.expires_at } : null
  }

  /** Whose proof a pass was and why it ended, when it is this link's and has ended; null for a live or unknown one. */
  ended(linkId: string, pass: string): { personId: string; why: SessionEnd } | null {
    if (typeof pass !== 'string' || pass.length < 20 || pass.length > 200) return null
    const r = this.db.prepare(`SELECT person_id, ended_why FROM ${GUEST_SESSIONS_TABLE} WHERE key_hash = ? AND link_id = ? AND ended_at IS NOT NULL`).get(hashSecret(pass), linkId) as { person_id: string; ended_why: SessionEnd } | undefined
    return r ? { personId: r.person_id, why: r.ended_why } : null
  }

  /** Ends every live proof of a link, or of one person under it. */
  endSessions(of: { linkId: string; personId?: string }, why: SessionEnd, now = Date.now()): void {
    if (of.personId) this.db.prepare(`UPDATE ${GUEST_SESSIONS_TABLE} SET ended_at = ?, ended_why = ? WHERE link_id = ? AND person_id = ? AND ended_at IS NULL`).run(now, why, of.linkId, of.personId)
    else this.db.prepare(`UPDATE ${GUEST_SESSIONS_TABLE} SET ended_at = ?, ended_why = ? WHERE link_id = ? AND ended_at IS NULL`).run(now, why, of.linkId)
  }

  /** A pass opened the link again: the person was seen, the proof used. Written once a minute at most. */
  touch(session: StoredSession, now = Date.now()): void {
    const before = now - SEEN_EVERY_MS
    this.db.prepare(`UPDATE ${GUEST_SESSIONS_TABLE} SET last_used_at = ? WHERE id = ? AND (last_used_at IS NULL OR last_used_at < ?)`).run(now, session.id, before)
    this.db.prepare(`UPDATE ${GUEST_PEOPLE_TABLE} SET last_seen_at = ? WHERE link_id = ? AND id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)`).run(now, session.linkId, session.personId, before)
  }

  /** Answers whether it was live before. */
  revoke(id: string, now = Date.now()): boolean {
    return Number(this.db.prepare(`UPDATE ${GUEST_LINKS_TABLE} SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`).run(now, id).changes) > 0
  }

  /** What the list shows: every live link, and the ones that ended or were revoked within the week. */
  listed(now = Date.now()): StoredLink[] {
    const since = now - GUEST_KEEP_MS
    return (
      this.db
        .prepare(`SELECT * FROM ${GUEST_LINKS_TABLE} WHERE (revoked_at IS NULL AND expires_at > ?) OR MIN(COALESCE(revoked_at, expires_at), expires_at) > ? ORDER BY created_at DESC`)
        .all(now, since) as Raw[]
    ).map(rowOf)
  }

  live(now = Date.now()): StoredLink[] {
    return (this.db.prepare(`SELECT * FROM ${GUEST_LINKS_TABLE} WHERE revoked_at IS NULL AND expires_at > ? ORDER BY created_at`).all(now) as Raw[]).map(rowOf)
  }

  /** A live link's role, changed; false for a link that is not live. */
  setRole(id: string, role: GuestRole, now = Date.now()): boolean {
    return Number(this.db.prepare(`UPDATE ${GUEST_LINKS_TABLE} SET role = ? WHERE id = ? AND revoked_at IS NULL AND expires_at > ?`).run(role, id, now).changes) > 0
  }

  forSource(source: Pick<GuestLinkSource, 'at' | 'table' | 'id'>, now = Date.now()): StoredLink[] {
    return this.listed(now).filter((l) => sourceKey(l.source) === sourceKey(source))
  }

  /** The LifeOS rows (`docs:<id>`, `sheets:<id>`, `projects:<id>`) this host marked shared and has not unmarked. */
  marks(): string[] {
    return (this.db.prepare(`SELECT key FROM ${GUEST_MARKS_TABLE}`).all() as { key: string }[]).map((r) => r.key)
  }

  setMark(key: string, on: boolean): void {
    if (on) this.db.prepare(`INSERT OR IGNORE INTO ${GUEST_MARKS_TABLE} (key) VALUES (?)`).run(key)
    else this.db.prepare(`DELETE FROM ${GUEST_MARKS_TABLE} WHERE key = ?`).run(key)
  }

  name(id: string): string | null {
    return (this.db.prepare(`SELECT name FROM ${GUEST_LINKS_TABLE} WHERE id = ?`).get(id) as { name?: string } | undefined)?.name ?? null
  }
}

/**
 * Whether a live guest link names this file (by `fileLinkId` of its resolved path): someone outside may open it, so
 * an agent's own change to it waits as a suggestion, as on a LifeOS row marked shared. Read by name, as other pillars
 * read this table; a database without it (a test's) has none.
 */
export function fileLinked(db: DatabaseSync | undefined, resolved: string, now = Date.now()): boolean {
  if (!db) return false
  try {
    return !!db.prepare(`SELECT 1 FROM ${GUEST_LINKS_TABLE} WHERE revoked_at IS NULL AND expires_at > ? AND json_extract(source, '$.at') = 'file' AND json_extract(source, '$.id') = ? LIMIT 1`).get(now, fileLinkId(resolved))
  } catch {
    return false
  }
}

/**
 * What ends a guest's edit access to a file, by this host's database: the guests runtime puts itself here
 * (links.ts), so the pillar that is about to send a document's edits on to another file can ask without reaching it.
 */
const editEnders = new WeakMap<object, (resolved: string) => Promise<void>>()
export const setEditEnder = (db: DatabaseSync, end: (resolved: string) => Promise<void>): void => void editEnders.set(db, end)

/**
 * Before a document's edits start going to another file (Save As keeps the two linked, files/saveAs.ts): every guest
 * who could edit it can only view it from now, their sockets closed, so nothing a guest types reaches that file.
 */
export async function endGuestEditOn(db: DatabaseSync | undefined, resolved: string): Promise<void> {
  if (db && fileLinked(db, resolved)) await editEnders.get(db)?.(resolved)
}

/** Which guests have a file open now, by the file's link id, per host database: what the guests runtime last read from the service (links.ts). */
const present = new WeakMap<object, Map<string, string>>()

/** "Dana Lee", "Dana Lee and Sam Ito", "Dana Lee and 2 others": who is in a file, in the words a row says before "is in it". */
export function whoWords(names: readonly string[]): string {
  const [first, second, ...rest] = names
  if (first === undefined) return ''
  if (second === undefined) return first
  return rest.length ? `${first} and ${rest.length + 1} others` : `${first} and ${second}`
}

/** The guests runtime says who is in which file now (every live file link with a socket open). */
export function setGuestsPresent(db: DatabaseSync, links: readonly { source: { at: string; id: string }; name: string; open: number }[]): void {
  const names = new Map<string, string[]>()
  for (const l of links) if (l.source.at === 'file' && l.open > 0) names.set(l.source.id, [...(names.get(l.source.id) ?? []), l.name])
  present.set(db, new Map([...names].map(([id, who]) => [id, whoWords(who)])))
}

/** Who of his guests has this file open now, as last read (within half a minute); null for nobody. The Files place says it in the file's row. */
export function guestsPresentIn(db: DatabaseSync | undefined, resolved: string): string | null {
  return (db && present.get(db)?.get(fileLinkId(resolved))) || null
}

/** `fileLinked` for a canvas source: a file on this disk, by its resolved path. */
export function guestLinkedFile(db: DatabaseSync | undefined, source: { at: string; path?: string }): boolean {
  if (source.at !== 'file' || typeof source.path !== 'string') return false
  return fileLinked(db, canonicalPath(source.path))
}

/**
 * The standing people under a link, by id, with the name each gave there and, where their own sign-in gave a picture,
 * its tag (`face`): what other guests of the link may read. Never an email.
 */
export const peopleNames = (store: GuestStore, linkId: string): Record<string, { name: string; face?: string }> =>
  Object.fromEntries(store.people(linkId).filter((p) => p.removedAt === null).map((p) => [p.id, { name: p.name, ...(p.pictureTag ? { face: p.pictureTag } : {}) }]))

/** A guest principal's name for a list of authors: a link's (`guest:<link>`), or a person's under it (`guest:<link>.<person>`); null when no row names it. */
export function guestNameOf(db: DatabaseSync, principal: string): string | null {
  const guest = guestOf(principal)
  if (!guest) return null
  try {
    const store = new GuestStore(db)
    return guest.person ? (store.person(guest.link, guest.person)?.name ?? null) : store.name(guest.link)
  } catch {
    // No table yet (a test's database).
    return null
  }
}
