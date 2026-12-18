import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { fits, foldName, personKey, readEmail } from '@shared/work/guestAccess'
import { CODE_HANDLE, CODE_MS, CODE_TRIES, type GuestCodeAsked, type GuestCodeChecked, type GuestCodeState } from '@shared/work/guestCode'
import type { ProvenVisitor } from '@shared/work/guestProof'
import type { Admitted } from './people'
import { isLive, type GuestStore, type StoredLink } from './store'

/**
 * The mailed code of a gated guest link (docs/agents/work-guests.md "The code"). Docket owns it: six digits made
 * here, kept as a hash beside the hash of the asking browser's handle, good for ten minutes and five wrong tries.
 * A new ask for the same mailbox replaces the code before it. LifeOS only carries the mail (`CodeMailer`).
 *
 * Under a rule of named emails every address gets one answer, `sent`, in the same time: an address the rule does
 * not name gets a row no digits open and no mail, its asks and wrong tries are counted as a named one's are, and a
 * named address's mail goes without being waited for. So nothing a holder of the link can ask tells them who is
 * named. A domain rule is said on the gate itself, so its answers are plain.
 *
 * No code is mailed for a link he has not covered (`covered_at`: his Create, his change of the rule, his Send of
 * its address, his own Copy address): a thread that made a link cannot make mail go to anyone by itself.
 *
 * The counts live in the database, so a restart forgets none of them.
 */

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/** The caps main holds (the service holds a caller's: `LIMITS.codes`, `LIMITS.failures`). A day is the last 24 hours. */
export const CODE_CAPS = {
  /** asks for one mailbox on one link */
  asks: { soon: 3, soonMs: 15 * MIN, day: 6 },
  /** wrong codes for one mailbox on one link, a day: past it no code for that mailbox is judged */
  wrong: 20,
  /** code mails one link sends */
  sends: { hour: 30, day: 60 }
} as const

/** Why no code can be mailed for a link, as he is told it. */
export type NoCodeWhy = 'account' | 'outlook' | 'lifeos' | 'job' | 'capped'

/** LifeOS's part (`guestPublic:*`, docs/agents/work-lifeos.md): whether the job's account can send, one mail, where a mail is. */
export interface CodeMailer {
  ready(sector: string): Promise<{ ready: true } | { ready: false; why: 'account' | 'outlook' }>
  send(o: { sector: string; linkId: string; to: string; code: string }): Promise<{ mail: string } | { unavailable: 'account' | 'outlook' } | { capped: 'link' | 'all' | 'address' }>
  state(mailId: string): Promise<'queued' | 'sending' | 'sent' | 'failed' | 'gone'>
}

export interface CodeDeps {
  db: DatabaseSync
  store: GuestStore
  mailer: CodeMailer
  owner(): string
  /** the job a link's item is in, as LifeOS names it, when its account can mail a code now; else why not */
  ready(link: StoredLink): Promise<{ sector: string } | { why: NoCodeWhy }>
  /** the one door for a proven visitor (links.ts `admit`) */
  admit(linkId: string, visitor: ProvenVisitor, typedName?: string): Promise<Admitted>
  /** a guest asked and no code could go: he is told, once a day a job */
  cannot(link: StoredLink, why: NoCodeWhy): void
  now?(): number
  /** six digits (a test's own) */
  digits?(): string
}

export function ensureGuestCodeTables(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS work_guest_codes (
    link_id TEXT NOT NULL,
    key TEXT NOT NULL,
    email TEXT NOT NULL,
    name TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    handle_hash TEXT NOT NULL,
    made_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    tries INTEGER NOT NULL DEFAULT 0,
    mail TEXT,
    PRIMARY KEY (link_id, key)
  )`)
  db.exec('CREATE INDEX IF NOT EXISTS work_guest_codes_handle ON work_guest_codes (link_id, handle_hash)')
  db.exec(`CREATE TABLE IF NOT EXISTS work_guest_code_log (
    link_id TEXT NOT NULL,
    key TEXT NOT NULL,
    what TEXT NOT NULL,
    at INTEGER NOT NULL
  )`)
  db.exec('CREATE INDEX IF NOT EXISTS work_guest_code_log_at ON work_guest_code_log (link_id, what, at)')
}

type CodeRow = { link_id: string; key: string; email: string; name: string; code_hash: string; handle_hash: string; made_at: number; expires_at: number; tries: number; mail: string | null }
type Logged = 'ask' | 'send' | 'wrong'

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')
const codeHash = (linkId: string, key: string, code: string): string => sha(`${linkId}|${key}|${code}`)
const handleHash = (linkId: string, handle: string): string => sha(`${linkId}|${handle}`)
const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const sixDigits = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0')
const tidyName = (name: unknown): string => (typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').slice(0, 80) : '')

/** Drops what is over: a code past its ten minutes, a count past its day. At every ask, and at the guests' own pass. */
export const pruneCodes = (db: DatabaseSync, now: number): void => {
  db.prepare('DELETE FROM work_guest_codes WHERE expires_at <= ?').run(now)
  db.prepare('DELETE FROM work_guest_code_log WHERE at < ?').run(now - DAY)
}
const log = (db: DatabaseSync, linkId: string, key: string, what: Logged, now: number): void => {
  db.prepare('INSERT INTO work_guest_code_log (link_id, key, what, at) VALUES (?, ?, ?, ?)').run(linkId, key, what, now)
}
/** How many of a kind a link logged since a moment: for one mailbox, or for the link. */
const logged = (db: DatabaseSync, linkId: string, what: Logged, since: number, key?: string): number =>
  key === undefined
    ? (db.prepare('SELECT COUNT(*) AS n FROM work_guest_code_log WHERE link_id = ? AND what = ? AND at > ?').get(linkId, what, since) as { n: number }).n
    : (db.prepare('SELECT COUNT(*) AS n FROM work_guest_code_log WHERE link_id = ? AND what = ? AND at > ? AND key = ?').get(linkId, what, since, key) as { n: number }).n

const rowOf = (db: DatabaseSync, linkId: string, key: string): CodeRow | undefined => db.prepare('SELECT * FROM work_guest_codes WHERE link_id = ? AND key = ?').get(linkId, key) as CodeRow | undefined
const put = (db: DatabaseSync, r: Omit<CodeRow, 'tries' | 'mail'>): void => {
  db.prepare('INSERT OR REPLACE INTO work_guest_codes (link_id, key, email, name, code_hash, handle_hash, made_at, expires_at, tries, mail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)').run(
    r.link_id,
    r.key,
    r.email,
    r.name,
    r.code_hash,
    r.handle_hash,
    r.made_at,
    r.expires_at
  )
}

/** A link that asks who its guest is, or `gone`: a link with no rule has no code, and answers as one that opens nothing. */
function gatedLink(d: CodeDeps, linkId: string, now: number): StoredLink & { access: NonNullable<StoredLink['access']> } {
  const link = d.store.get(linkId)
  if (!link || !isLive(link, now) || !link.access) throw new Error('gone')
  return link as StoredLink & { access: NonNullable<StoredLink['access']> }
}

/** A guest asks for a code (`who-code`). */
export async function askCode(d: CodeDeps, ask: { linkId: string; email: string; name: string; handle: string }): Promise<GuestCodeAsked> {
  const now = d.now?.() ?? Date.now()
  const link = gatedLink(d, ask.linkId, now)
  if (!CODE_HANDLE.test(ask.handle)) throw new Error('gone')
  const email = readEmail(ask.email)
  if (!email) return { state: 'email' }
  const name = tidyName(ask.name)
  if (!name) return { state: 'noname' }
  // His own name is refused before anything is mailed; another person's is judged at the proof (people.ts `admit`),
  // where saying so tells nothing to someone who has not proved a mailbox.
  if (foldName(name) === foldName(d.owner())) return { state: 'name' }
  const named = link.access.kind === 'emails'
  const fit = fits(link.access, email)
  if (!named && !fit) return { state: 'domain' }
  // A link no press of his covers mails nobody, and says only that no code can go.
  if (link.coveredAt === null) return { state: 'unavailable' }
  const ready = await d.ready(link)
  if ('why' in ready) {
    d.cannot(link, ready.why)
    return { state: 'unavailable' }
  }
  pruneCodes(d.db, now)
  const key = personKey(email)
  // Counted for every address alike, named or not, so a cap says nothing of the rule.
  if (logged(d.db, link.id, 'ask', now - CODE_CAPS.asks.soonMs, key) >= CODE_CAPS.asks.soon || logged(d.db, link.id, 'ask', now - DAY, key) >= CODE_CAPS.asks.day || logged(d.db, link.id, 'wrong', now - DAY, key) >= CODE_CAPS.wrong)
    return { state: 'capped' }
  log(d.db, link.id, key, 'ask', now)
  const row = { link_id: link.id, key, name, handle_hash: handleHash(link.id, ask.handle), made_at: now, expires_at: now + CODE_MS }
  /** A row no digits open: what an address the rule does not name gets, and a named one whose mail did not go. */
  const blank = (): void => put(d.db, { ...row, email: '', code_hash: randomBytes(32).toString('hex') })
  // Read before the rule is, so a named address and an unnamed one cost the same work.
  const full = logged(d.db, link.id, 'send', now - HOUR) >= CODE_CAPS.sends.hour || logged(d.db, link.id, 'send', now - DAY) >= CODE_CAPS.sends.day
  if (named && !fit) {
    blank()
    return { state: 'sent' }
  }
  if (full) {
    d.cannot(link, 'capped')
    if (!named) return { state: 'capped' }
    blank()
    return { state: 'sent' }
  }
  // A person he removed is mailed nothing until he allows them again, and is answered as anyone at the domain is:
  // only a proven mailbox is told it was removed (an open under the pass it still holds, a code asked before).
  if (d.store.personByKey(link.id, key)?.removedWhy === 'him') {
    blank()
    return { state: 'sent' }
  }
  const code = d.digits?.() ?? sixDigits()
  const code_hash = codeHash(link.id, key, code)
  put(d.db, { ...row, email, code_hash })
  log(d.db, link.id, key, 'send', now)
  const going = d.mailer
    .send({ sector: ready.sector, linkId: link.id, to: email, code })
    .catch((): { unavailable: 'lifeos' } => ({ unavailable: 'lifeos' }))
    .then((got) => {
      if ('mail' in got) d.db.prepare('UPDATE work_guest_codes SET mail = ? WHERE link_id = ? AND key = ? AND code_hash = ?').run(got.mail, link.id, key, code_hash)
      else {
        // Nothing was mailed. Under a domain rule the row goes and the page is told; under named emails it stays, as an unnamed address's does.
        if (!named) d.db.prepare('DELETE FROM work_guest_codes WHERE link_id = ? AND key = ? AND code_hash = ?').run(link.id, key, code_hash)
        // One mailbox at LifeOS's own day cap is that mailbox's matter, not the job's.
        if (!('capped' in got && got.capped === 'address')) d.cannot(link, 'unavailable' in got ? got.unavailable : 'capped')
      }
      return got
    })
  if (named) {
    void going
    return { state: 'sent' }
  }
  const got = await going
  return { state: 'mail' in got ? 'sent' : 'capped' in got ? 'capped' : 'unavailable' }
}

/** A guest types a code (`who-code-check`). The right digits, from the browser that asked, within the tries: then `admit`. */
export async function checkCode(d: CodeDeps, ask: { linkId: string; email: string; code: string; handle: string; name?: string }): Promise<GuestCodeChecked> {
  const now = d.now?.() ?? Date.now()
  const link = gatedLink(d, ask.linkId, now)
  const email = readEmail(ask.email)
  if (!email) return { state: 'expired' }
  const key = personKey(email)
  const row = rowOf(d.db, link.id, key)
  if (!row || row.expires_at <= now) return { state: 'expired' }
  if (logged(d.db, link.id, 'wrong', now - DAY, key) >= CODE_CAPS.wrong) return { state: 'locked' }
  // Another browser's ask holds this code: this one can neither use it nor spend its tries.
  if (!same(row.handle_hash, handleHash(link.id, String(ask.handle)))) return { state: 'replaced' }
  if (row.tries >= CODE_TRIES) return { state: 'locked' }
  // A row with no address is one no digits open (an address the rule does not name): judged as a wrong code is.
  if (!row.email || !/^\d{6}$/.test(ask.code) || !same(row.code_hash, codeHash(link.id, key, ask.code))) {
    d.db.prepare('UPDATE work_guest_codes SET tries = tries + 1 WHERE link_id = ? AND key = ?').run(link.id, key)
    log(d.db, link.id, key, 'wrong', now)
    return { state: 'wrong', left: Math.max(0, CODE_TRIES - row.tries - 1) }
  }
  // Used once: the row goes before the door is asked, so a second check in flight finds no code.
  d.db.prepare('DELETE FROM work_guest_codes WHERE link_id = ? AND key = ?').run(link.id, key)
  const got = await d.admit(link.id, { email: row.email, via: 'code', issuer: { iss: 'docket:code', sub: key } }, tidyName(ask.name) || row.name)
  // The name is the one thing a proven visitor may give again: the code stands for it, unless a newer ask took its place.
  if (!got.ok && (got.why === 'name' || got.why === 'noname')) {
    d.db
      .prepare('INSERT OR IGNORE INTO work_guest_codes (link_id, key, email, name, code_hash, handle_hash, made_at, expires_at, tries, mail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(row.link_id, row.key, row.email, row.name, row.code_hash, row.handle_hash, row.made_at, row.expires_at, row.tries, row.mail)
    return { state: got.why }
  }
  if (got.ok) return { state: 'ok', pass: got.pass }
  if (got.why === 'gone') throw new Error('gone')
  return { state: got.why === 'full' ? 'full' : 'removed' }
}

/** Where the code a browser asked for stands (`who-code-state`), by its handle. */
export async function codeState(d: CodeDeps, ask: { linkId: string; handle: string }): Promise<GuestCodeState> {
  const now = d.now?.() ?? Date.now()
  const link = gatedLink(d, ask.linkId, now)
  const row = d.db.prepare('SELECT * FROM work_guest_codes WHERE link_id = ? AND handle_hash = ? ORDER BY made_at DESC LIMIT 1').get(link.id, handleHash(link.id, String(ask.handle))) as CodeRow | undefined
  if (!row || row.expires_at <= now || row.tries >= CODE_TRIES) return { code: 'none' }
  // Named emails: nothing of the mail, which an unnamed address never has.
  if (link.access.kind !== 'domain') return { code: 'live' }
  // A removed person's row has no mail: said as any other's is, so the state tells nobody who was removed.
  if (!row.email) return { code: 'live', mail: 'sent' }
  const mail = row.mail ? await d.mailer.state(row.mail).catch(() => 'queued' as const) : 'queued'
  return { code: 'live', mail: mail === 'sent' ? 'sent' : mail === 'failed' || mail === 'gone' ? 'failed' : 'queued' }
}
