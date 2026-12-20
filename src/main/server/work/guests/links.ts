import { createHash, randomBytes } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { isResourceTable, SHARE_REFUSALS } from '@shared/work/guestRoles'
import { downloadsRefusal, type GuestDownload } from '@shared/work/guestDownloads'
import { accessRefusal, EMAILS_MAX, fits, gated, gateFacts, GATE_WORDS, guestPrincipal, personKey, PEOPLE_MAX, PURDUE_SECTOR, sameAccess, tidyAccess, type GuestAccess } from '@shared/work/guestAccess'
import type { GuestWay, ProvenVisitor } from '@shared/work/guestProof'
import { SIGNIN_MS, SIGNIN_STATE, SIGNIN_WAYS, SIGNIN_WORDS, signinRedirect, type GuestSigninDone, type GuestSigninFacts, type GuestSigninSettings, type SigninWay } from '@shared/work/guestSignin'
import { guestRefusal, guestTableOf, type GuestCreated, type GuestLinkRow, type GuestLinkSource, type GuestPersonRow, type GuestWho, type GuestRole, type GuestSource, type LifeosGuestSource, type TicketSource } from '@shared/contract-work-guests'
import { guestProjectionOf, projectionItems, type GuestProjection } from '@shared/work/guestProjection'
import { fileDocName, type CollabClaims as KitClaims } from 'work-kit/collab-server'
import { FenceError } from '../../remote/fence'
import { linkedOut, madeFromShared } from '../docs/target'
import { pressesFor, sharedOf, within, workspaceHere } from '../files/policy'
import { hisZone } from '../clock'
import type { Caller, WorkCtx } from '../modules'
import { ActNotSent } from '../outbox/kinds'
import { WORK_OWNER_NAME_SETTING } from '../preamble'
import { BOX_PUBLIC_ORIGIN, GUEST_ORIGIN_SETTING, isIsolatedInstance, servesPublic } from '../service/config'
import { canonicalPath, serviceOf, ServedElsewhere } from '../service/ctx'
import type { ServiceSupervisor } from '../service/supervisor'
import type { LinkSeen } from '../service/routes/seen'
import type { GuestAsk, GuestFace, GuestWhoOpened, ServiceProject, ServiceResource } from '../service/wire'
import { sharedResource, shareRefusal, shareView } from '../resources/share'
import { askCode, checkCode, codeState, pruneCodes, type CodeDeps, type CodeMailer, type NoCodeWhy } from './codes'
import { answerGuestAsk } from './comments'
import { answerDownload } from './downloads'
import { fileUid } from './fileIdent'
import { admit, GUEST_PASS_MS, PURDUE_PASS_MS, type Admitted } from './people'
import { GOOGLE } from './signin/google'
import { JwksCache } from './signin/idToken'
import { MICROSOFT } from './signin/microsoft'
import { fetchPicture } from './signin/picture'
import { exchange, type Provider } from './signin/provider'
import { hostSigninSecrets, signinClient, signinRead, signinWrite, type SigninSecrets } from './signin/settings'
import { fileLinkId, GuestStore, hashSecret, isLive, peopleNames, setEditEnder, setGuestsPresent, sourceKey, type StoredLink } from './store'
import type { AddressKey } from './addressKey'
import { CODES_TELL, codesKey, codesTitle, dayOf, EDITED_TELL, editedKey, editedTitle, OPENED_TELL, openedKey, openedTitle, openOf, seenTells, workspaceOfLink } from './tells'
import { PASS_PREFIX, type GuestServiceLink } from './wire'

/**
 * Guest links on the host that serves LifeOS's documents (architecture §8.6,
 * docs/agents/work-guests.md): made, revoked, listed, and told to the Work
 * service. Main signs every token (the service holds no key); each live link
 * and each open ticket carries one, re-signed before it runs out, and the
 * service hands it out only after the secret checks. A link is told to the
 * service only once LifeOS has marked its item shared, which every write
 * guard reads: a link whose item LifeOS did not mark is not made, and one
 * found so after a restart waits out of the list. Revoking sends the list
 * at once without the link: its document sockets close then, its sheet
 * sockets at the next second's check.
 *
 * A project's link (view only) shows what LifeOS's `projects:guestView`
 * answers, read live here for each project with a live link and sent to the
 * service in a message of its own, with a view token for each sheet it
 * lists (a document is handed as its text and has no token). Every document
 * and sheet it lists is marked shared in LifeOS before the service hears of
 * it, and unmarked once no link shows it: the service told first when
 * something leaves, LifeOS first when something joins. While LifeOS cannot
 * be reached the read may be old, so after a minute a project's link shows
 * nothing until it answers again.
 */

/** A guest's token lasts ten minutes and is signed again with five left. */
export const GUEST_TOKEN_SECONDS = 10 * 60
const RESIGN_MS = 5 * 60_000
/** How often the list is looked over: tokens near their end, links that ended. */
export const TICK_MS = 30_000
/** A ticket opens within two minutes; the session it opens lasts eight hours. */
export const TICKET_MS = 2 * 60_000
export const PASS_MS = 8 * 60 * 60_000
/** How long a new project link waits for LifeOS's first answer of what the project shows. */
export const FIRST_VIEW_MS = 10_000
/** How long a project's link goes on showing its last read while LifeOS cannot be reached. */
export const STALE_VIEW_MS = 60_000
/** A person's cut is told to the service for this long: past it every token signed before the cut has run out. */
const CUT_KEPT_MS = 15 * 60_000
/** Allow again, refused: the link's rule, changed since the person was removed, leaves their address out. */
export const ALLOW_OUTSIDE = "Their address is outside who can open this link now."
export const ALLOW_FULL = "This link is full. Remove someone first."
/** How long the list sent to the service may go on an earlier answer of whether a job's account can mail a code; an ask for a code reads it anew. */
const READY_KEPT_MS = 60_000
/** how long an item's job, read for its links' rows, serves (`sectorKept`) */
const SECTOR_KEPT_MS = 10 * 60_000
/** how long a failed or unfinished read of an item's job waits before the next list asks LifeOS again */
const SECTOR_RETRY_MS = 60_000
const SECTOR_WAIT_MS = 1_500
const withSector = (row: GuestLinkRow, sector: string | null | undefined): GuestLinkRow => (sector ? { ...row, sector } : row)
/** `read`'s answer, or `fallback` once `ms` pass first; `read` must not reject. */
const orAfter = <T>(read: Promise<T>, ms: number, fallback: T): Promise<T> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms)
    void read.then((got) => {
      clearTimeout(timer)
      resolve(got)
    })
  })
/** The most proofs main holds for want of a name, and the names one may try. */
const HELD_MAX = 500
const HELD_TRIES = 8
/** The next whole second: a token's `iat` is in seconds, so a cut there kills everything signed up to now. */
const cutEdge = (now = Date.now()): number => (Math.floor(now / 1000) + 1) * 1000

export const DEFAULT_ORIGIN = BOX_PUBLIC_ORIGIN

/** Where a guest reaches this host: the tunnel's hostname on the box's installed host; a proof's origin when one is named. */
export function publicOrigin(ctx: Pick<WorkCtx, 'service'>, env: NodeJS.ProcessEnv = process.env): string {
  if (env.TEMP_CODE_WORK_PUBLIC_ORIGIN) return env.TEMP_CODE_WORK_PUBLIC_ORIGIN.replace(/\/$/, '')
  if (process.platform === 'linux' && !isIsolatedInstance(env)) return DEFAULT_ORIGIN
  try {
    return ctx.service.url('/').replace(/\/$/, '')
  } catch {
    return DEFAULT_ORIGIN
  }
}

/** The origin guest pages have of their own, when he has set one (`work.guests.setOrigin`); null while they share the host's. */
export function guestOriginSetting(db: WorkCtx['db']): string | null {
  try {
    return (db.prepare('SELECT value FROM settings WHERE key = ?').get(GUEST_ORIGIN_SETTING) as { value?: string } | undefined)?.value?.trim() || null
  } catch {
    return null
  }
}

/**
 * Where a guest's address, and his own hosted editor's, points: the guest pages' own origin once there is one
 * (docs/agents/work-guests.md "The guest origin"), else the host's. Every other address of the host keeps `publicOrigin`.
 */
export const guestOrigin = (ctx: Pick<WorkCtx, 'service' | 'db'>, env: NodeJS.ProcessEnv = process.env): string => guestOriginSetting(ctx.db) ?? publicOrigin(ctx, env)

/** An origin as it is kept: `https://name` (or, on an isolated instance, a loopback `http://` one), nothing after the host. Null for anything else. */
export function originOf(text: string, env: NodeJS.ProcessEnv = process.env): string | null {
  let url: URL
  try {
    url = new URL(text.trim())
  } catch {
    return null
  }
  const loopback = url.protocol === 'http:' && /^(127\.0\.0\.1|localhost|\[::1\])$/.test(url.hostname) && isIsolatedInstance(env)
  if ((url.protocol !== 'https:' && !loopback) || url.username || url.password || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) return null
  return url.origin
}

/** Whether a phone can reach this host's hosted pages at all (service/config.ts). */
export { servesPublic }

export const guestUrl = (origin: string, id: string, secret: string): string => `${origin}/g/${id}#k=${secret}`

/**
 * What a ticket opens: a LifeOS row, or a document or sheet kept as a file on this host. A `.tcdoc` is named
 * by its resolved path, as the docs pillar names its room; a `.tcsheet` by its item's own spelling of the path,
 * as the sheets pillar names its workbook (sheets/held.ts), so the phone and the desktop are on one workbook.
 */
type Opens = { at: 'lifeos'; source: LifeosGuestSource } | { at: 'tcdoc'; path: string } | { at: 'tcsheet'; path: string; real: string }

/** A file sheet's name on the live socket: no path is ever in an address, and main alone says which file a name is (the pass's `sheetFile`). */
export const fileSheetId = (path: string): string => `tc${createHash('sha256').update(path).digest('hex').slice(0, 40)}`

/** The item the service is told a ticket opens, and the claims main signs for it. */
const opensItem = (o: Opens): { doc: string } | { sheet: string } => (o.at === 'lifeos' ? itemOf(o.source) : o.at === 'tcdoc' ? { doc: fileDocName(o.path) } : { sheet: fileSheetId(o.path) })
const opensClaims = (o: Opens): Pick<KitClaims, 'doc' | 'sheet' | 'file'> => (o.at === 'tcdoc' ? { doc: fileDocName(o.path), file: { path: o.path } } : opensItem(o))

/** Why the hosted editor does not open an item on the phone, in the words its screen shows. */
export const TICKET_REFUSALS = {
  gone: 'That item is no longer open.',
  kind: 'The hosted editor opens a document or a sheet.',
  shared: 'This file is in a place others can open, so it stays on the computer that has it.',
  word: 'This document is a Word file. Edit it on your computer.',
  excel: 'This sheet is an Excel file. Edit it on your computer.',
  elsewhere: 'This file opens on the computer that has it.',
  noPage: 'A phone can’t reach this computer’s editor. Edit it on your computer.'
} as const

export { SHARE_REFUSALS }

type Seen = Record<string, LinkSeen>

interface Pass {
  id: string
  issuedAt: number
  ticketHash: string
  ticketUntil: number
  until: number
  opens: Opens
  title: string
  /** the canvas item a file was opened by: while the pass stands, the item must still be open, on that file, in a place of his own */
  itemId?: string
  /**
   * What its token may do. A LifeOS row others can read is edited by his press alone (files/policy.ts `pressesFor`,
   * as docs/index.ts `roleOf` rules for the desktop): a key that may only operate views it.
   */
  role: 'edit' | 'view'
  /** it was asked by his press: a row that comes to be shared later leaves its role as it is */
  press: boolean
}

/** What a guests module keeps while Work is on: tickets, and the tokens it has signed. */
export class GuestRuntime {
  private readonly passes = new Map<string, Pass>()
  private readonly tokens = new Map<string, { token: string; exp: number; signer: unknown }>()
  /** When each link last took a new address; its tokens from before then are refused by the service. */
  private readonly keyedAt = new Map<string, number>()
  /** what LifeOS was last told of each row's `shared`, by `docs:<id>`, `sheets:<id>` or `projects:<id>` */
  private readonly told = new Map<string, boolean>()
  /**
   * Rows read as marked from this host's own record (`work_guest_marks`) and not yet told to LifeOS again since this
   * start. They count as told for what the service hears, so a link is sent at once after a start and no guest waits
   * on LifeOS; each is still told once more, as every row is after a start.
   */
  private readonly unconfirmed = new Set<string>()
  /** the live read of what each project with a live link shows; `undefined` until LifeOS first answers */
  private readonly watched = new Map<string, { stop(): void; since: number; projection: GuestProjection | null | undefined }>()
  /** what the service was last sent for each project link, to send it again only when it changed, and the documents and sheets it named */
  private readonly sent = new Map<string, { json: string; items: Set<string> }>()
  /** what the service was last sent for each page or picture set link, by the file as it stood; `ok` false when it could not be drawn */
  private readonly sentViews = new Map<string, { key: string; ok: boolean }>()
  /** the links that were live at the last tick: one gone from them since is told to his windows */
  private liveWas: Set<string> | null = null
  /** since when LifeOS has not been reachable; null while it is */
  private lifeosDownSince: number | null = null
  private viewWaiters: (() => void)[] = []
  readonly store: GuestStore
  /** each item's job, as last read, until when it serves (`sectorKept`) */
  private readonly sectorAt = new Map<string, { until: number; sector: string | null; reading?: Promise<string | null>; readSince?: number }>()
  /** whether each item's job could mail a code, as last read (`READY_KEPT_MS`) */
  private readonly readyAt = new Map<string, { at: number; got: { sector: string } | { why: NoCodeWhy } }>()
  /** LifeOS's part of a mailed code (`guestPublic:*`); a test's own */
  mailer: CodeMailer = {
    ready: (sector) => this.ctx.lifeos.owner().query('guestPublic:ready', { sector }),
    send: (o) => this.ctx.lifeos.owner().mutation('guestPublic:sendCode', o),
    state: (mailId) => this.ctx.lifeos.owner().query('guestPublic:mailState', { mailId })
  }
  /**
   * The ways of proving an email that are ready on this host for a link's item ("Who can open"). With none, no link
   * takes a rule: a gate nobody can pass is not made. The mailed code is ready when the item's job has an account
   * that can send one now.
   */
  ways: (source: GuestLinkSource, signin?: GuestSigninFacts | null) => Promise<GuestWay[]> = async (source, signin) => [...('sector' in (await this.codeReady(source)) ? (['code'] as const) : []), ...this.signinWays(signin)]
  /** where each sign-in way's client secret is kept: this host's vault (signin/settings.ts); a test's own */
  signinSecrets: SigninSecrets = hostSigninSecrets
  /** each sign-in way's provider: its fixed token and key addresses and its rule; a test's own, on loopback */
  providers: Record<SigninWay, Provider> = { google: GOOGLE, microsoft: MICROSOFT }
  private readonly jwks: JwksCache
  /** proofs that stood but lacked a name the link could take, by the hash of the ticket the page holds; ten minutes each */
  private readonly held = new Map<string, { linkId: string; visitor: ProvenVisitor; until: number; tries: number }>()
  /** the clock the held proofs are timed by; a test's own */
  clock: () => number = Date.now
  /** the picture address last fetched for each person this run (`link|person`): the same address is not fetched again */
  private readonly pictured = new Map<string, string>()
  /** the picture address being fetched now for each person (`link|person`): the one request whose answer is kept */
  private readonly asking = new Map<string, string>()
  /** the picture fetches under way: nothing waits on them but a test (`picturesSettled`) */
  private picturing: Promise<void> = Promise.resolve()

  constructor(
    private readonly ctx: WorkCtx,
    /** the host's Work service; a test hands in its own */
    private readonly service: () => (Pick<ServiceSupervisor, 'tokenSigner' | 'setLinks' | 'setProject'> & Partial<Pick<ServiceSupervisor, 'mark' | 'refreshOrigins' | 'setResource'>>) | undefined = () => serviceOf(ctx),
    /** how an origin is asked for its health mark (a test's own) */
    private readonly fetchFn: typeof fetch = (input, init) => fetch(input, init),
    /** what seals each link's secret in its row (a test's own) */
    key?: AddressKey
  ) {
    this.store = new GuestStore(ctx.db, key)
    this.jwks = new JwksCache(this.fetchFn)
    for (const key of this.store.marks()) {
      this.told.set(key, true)
      this.unconfirmed.add(key)
    }
    setEditEnder(ctx.db, (resolved) => this.endEditOn(resolved))
  }

  /** Every live edit link to this file views from now: its sockets close and its page opens again as a reader (store.ts `endGuestEditOn`). */
  async endEditOn(resolved: string): Promise<void> {
    const id = fileLinkId(resolved)
    for (const l of this.store.live()) if (l.source.at === 'file' && l.source.id === id && l.role === 'edit' && this.store.setRole(l.id, 'view')) await this.retoken(l.id)
  }

  private ownerName(): string {
    try {
      return (this.ctx.db.prepare('SELECT value FROM settings WHERE key = ?').get(WORK_OWNER_NAME_SETTING) as { value?: string } | undefined)?.value?.trim() || 'The owner'
    } catch {
      return 'The owner'
    }
  }

  /** The job an item is in, as LifeOS names it: a LifeOS row's own sector, a file's by the job whose folder holds it. */
  private async sectorOf(source: GuestLinkSource): Promise<string | null> {
    if (source.at === 'lifeos') return (await this.itemRow(source)).sector
    const rows = this.ctx.db.prepare("SELECT path, sector FROM workspaces WHERE kind = 'work'").all() as { path: string | null; sector: string | null }[]
    const real = canonicalPath(source.path)
    return rows.find((w) => w.path && w.sector && within(real, canonicalPath(w.path)))?.sector ?? null
  }

  /**
   * An item's job for a row ("purdue" starts the Share sheet on Purdue's rule): kept a while, since rows are read at
   * every push. One read per item at a time, which every list waiting on it shares; a list waits on it no more than
   * `SECTOR_WAIT_MS`, and is answered meanwhile with the job last read. A read that fails keeps that job and is tried
   * again in a minute, as is one still unanswered after a minute (its late answer is dropped): only LifeOS's own answer
   * of no job takes a job away. A job that changes pushes `work.guests`, so an open sheet reads its rows again.
   */
  private sectorKept(source: GuestLinkSource): Promise<string | null> {
    const key = sourceKey(source)
    const kept = this.sectorAt.get(key)
    if (kept && Date.now() < kept.until) return Promise.resolve(kept.sector)
    const live = kept?.reading && Date.now() - (kept.readSince ?? 0) < SECTOR_RETRY_MS ? kept.reading : undefined
    return orAfter(live ?? this.readSector(key, source), SECTOR_WAIT_MS, kept?.sector ?? null)
  }

  private readSector(key: string, source: GuestLinkSource): Promise<string | null> {
    const keep = (sector: string | null, ms: number): string | null => {
      const was = this.sectorAt.get(key)
      // A read that a newer one replaced answers its own callers and changes nothing.
      if (was?.reading !== reading) return sector
      this.sectorAt.set(key, { until: Date.now() + ms, sector })
      if ((was.sector ?? null) !== sector) this.ctx.push({ push: 'work.guests' })
      return sector
    }
    const reading: Promise<string | null> = this.sectorOf(source).then(
      (sector) => keep(sector, sector ? SECTOR_KEPT_MS : SECTOR_RETRY_MS),
      () => keep(this.sectorAt.get(key)?.sector ?? null, SECTOR_RETRY_MS)
    )
    this.sectorAt.set(key, { until: 0, sector: null, ...this.sectorAt.get(key), reading, readSince: Date.now() })
    return reading
  }

  /**
   * Whether a code can be mailed for an item now: its job's sector when the job's account can send, else why not.
   * `fresh`: asked of LifeOS now (a guest is asking for a code); otherwise an answer up to a minute old serves.
   */
  async codeReady(source: GuestLinkSource, fresh = false): Promise<{ sector: string } | { why: NoCodeWhy }> {
    const key = sourceKey(source)
    const kept = this.readyAt.get(key)
    if (!fresh && kept && Date.now() - kept.at < READY_KEPT_MS) return kept.got
    const read = async (): Promise<{ sector: string } | { why: NoCodeWhy }> => {
      const sector = await this.sectorOf(source)
      if (!sector) return { why: 'job' }
      const got = await this.mailer.ready(sector)
      return got.ready ? { sector } : { why: got.why }
    }
    const got = await read().catch((): { why: NoCodeWhy } => ({ why: 'lifeos' }))
    this.readyAt.set(key, { at: Date.now(), got })
    return got
  }

  private codeDeps(): CodeDeps {
    return {
      db: this.ctx.db,
      store: this.store,
      mailer: this.mailer,
      owner: () => this.ownerName(),
      ready: (link) => this.codeReady(link.source, true),
      admit: (linkId, visitor, typedName) => this.admit(linkId, visitor, typedName),
      cannot: (link, why) => void this.tellNoCodes(link, why).catch((err: Error) => this.ctx.log(`guests: tells: ${err.message}`))
    }
  }

  /** A guest asked for a code and none could go: he is told once a day for the job, in the digest (tells.ts). */
  private async tellNoCodes(link: StoredLink, why: NoCodeWhy): Promise<void> {
    if (!this.ctx.tell) return
    const workspaceId = await workspaceOfLink(this.ctx, link, async (l) => (l.source.at === 'lifeos' ? (await this.itemRow(l.source)).sector : null))
    const job = workspaceId ? (this.ctx.db.prepare('SELECT name FROM workspaces WHERE id = ?').get(workspaceId) as { name?: string } | undefined)?.name : undefined
    this.ctx.tell({ kind: CODES_TELL.kind, workspaceId, title: codesTitle(job?.trim() || link.title, why), key: codesKey(workspaceId ?? link.id, dayOf(Date.now(), hisZone(this.ctx))), open: openOf(link, workspaceId) })
  }

  /**
   * Sign-in as the link facts carry it ("Sign-in"): the one address a provider sends a browser back to and the client
   * id of each way that is on. A way is on once he has pasted its client id and secret, and guest pages have an
   * origin of their own (the redirect is registered with the provider, so it must not move). Null while none is.
   */
  signinFacts(): GuestSigninFacts | null {
    const origin = guestOriginSetting(this.ctx.db)
    if (!origin) return null
    const clients: GuestSigninFacts['clients'] = {}
    for (const way of SIGNIN_WAYS) {
      const client = signinClient(this.ctx.db, this.signinSecrets, way)
      if (client) clients[way] = client.clientId
    }
    return Object.keys(clients).length ? { redirect: signinRedirect(origin), clients } : null
  }

  /**
   * The sign-in ways that are on: dark until he sets one. `facts`: what a caller already read (a pass over every
   * link reads the vault once, never once a link); left out, it is read now.
   */
  signinWays(facts: GuestSigninFacts | null | undefined = this.signinFacts()): SigninWay[] {
    return facts ? SIGNIN_WAYS.filter((way) => !!facts.clients[way]) : []
  }

  /** What Settings → Files → Guest sign-in reads (`work.guests.signin.get`): never a secret. */
  signinGet(): GuestSigninSettings {
    const origin = guestOriginSetting(this.ctx.db)
    return signinRead(this.ctx.db, this.signinSecrets, origin ? signinRedirect(origin) : null)
  }

  /** His paste for one way (`work.guests.signin.set`): kept, and every gated link's page told the way is on or off at once. */
  async signinSet(o: { way: SigninWay; clientId: string; secret?: string }): Promise<GuestSigninSettings> {
    if (o.clientId.trim() && !guestOriginSetting(this.ctx.db)) throw new Error(`${SIGNIN_WORDS.noOrigin} Nothing changed.`)
    signinWrite(this.ctx.db, this.signinSecrets, o)
    await this.sync()
    this.ctx.push({ push: 'work.guests' })
    return this.signinGet()
  }

  /**
   * A sign-in come back from its provider (`who-exchange`): the code traded with the client's secret, the id token
   * checked, the provider's rule applied, and the visitor let in through the one door (`admit`), as a mailed code's
   * is. The secret is read from the vault here and goes to the provider's token address alone.
   */
  private async whoExchange(ask: Extract<GuestAsk, { what: 'who-exchange' }>): Promise<GuestSigninDone> {
    const link = this.store.get(ask.linkId)
    if (!link || !isLive(link) || !link.access) throw new Error('gone')
    const origin = guestOriginSetting(this.ctx.db)
    const client = origin ? signinClient(this.ctx.db, this.signinSecrets, ask.way) : null
    const provider = this.providers[ask.way]
    // A way taken off while the visitor was at the provider: nothing is traded.
    if (!origin || !client || !provider) return { state: 'failed' }
    const got = await exchange(provider, { ...client, redirect: signinRedirect(origin), code: ask.code, verifier: ask.verifier, nonce: ask.nonce, jwks: this.jwks, fetch: this.fetchFn, log: (why) => this.ctx.log(`guests: ${ask.way} sign-in on ${link.id}: ${why}`) })
    if ('why' in got) return { state: got.why }
    const done = await this.letIn(link.id, got.visitor)
    if (!('named' in done)) return done
    // The proof stands and the name does not: held under a ticket only this page gets, so only a name is asked again.
    const now = this.clock()
    for (const [k, h] of this.held) if (h.until <= now) this.held.delete(k)
    while (this.held.size >= HELD_MAX) this.held.delete(this.held.keys().next().value!)
    const ticket = randomBytes(32).toString('base64url')
    this.held.set(hashSecret(ticket), { linkId: link.id, visitor: got.visitor, until: now + SIGNIN_MS, tries: 0 })
    return { state: done.named, ticket }
  }

  /**
   * A proof held for want of a name (`who-name`), finished with the one the visitor typed. The ticket is taken
   * before the door is asked, so of two submissions at the same moment one finds nothing: a held proof lets in
   * once. It is put back only when the name was the trouble again, with the end and the count it had. It stops with
   * its way: a proof held when he turned the way off opens nothing.
   */
  private async whoName(ask: Extract<GuestAsk, { what: 'who-name' }>): Promise<GuestSigninDone> {
    const link = this.store.get(ask.linkId)
    if (!link || !isLive(link) || !link.access) throw new Error('gone')
    const key = hashSecret(ask.ticket)
    const held = this.held.get(key)
    // Another link's ticket is nothing here, and is left where it is.
    if (!held || held.linkId !== link.id) return { state: 'expired' }
    this.held.delete(key)
    if (held.until <= this.clock() || held.tries >= HELD_TRIES) return { state: 'expired' }
    const way = held.visitor.via
    if ((way !== 'google' && way !== 'microsoft') || !guestOriginSetting(this.ctx.db) || !signinClient(this.ctx.db, this.signinSecrets, way)) return { state: 'failed' }
    const done = await this.letIn(link.id, held.visitor, ask.name)
    if (!('named' in done)) return done
    if (!this.held.has(key)) this.held.set(key, { ...held, tries: held.tries + 1 })
    return { state: done.named, ticket: ask.ticket }
  }

  /**
   * A visitor a sign-in proved, through the one door: the pass, or why not. `named` says the proof stands and only
   * the name is the trouble. Let in, a Google visitor's own picture is fetched and kept on their
   * row; the pass does not wait for it.
   */
  private async letIn(linkId: string, visitor: ProvenVisitor, typedName?: string): Promise<{ state: 'ok'; pass: string } | { state: 'rule' | 'full' | 'removed' | 'unverified' } | { named: 'name' | 'noname' }> {
    // Under a domain rule a Google account counts only when that organisation manages it: `hd` is one of the rule's
    // domains. Judged here, against the rule as it stands now, for a fresh proof and a held one alike.
    const rule = this.store.get(linkId)?.access
    if (visitor.via === 'google' && rule?.kind === 'domain' && !rule.domains.includes(visitor.issuer.hostedDomain ?? '')) return { state: 'unverified' }
    const got = await this.admit(linkId, visitor, typedName)
    if (!got.ok) {
      if (got.why === 'gone') throw new Error('gone')
      return got.why === 'name' || got.why === 'noname' ? { named: got.why } : { state: got.why }
    }
    this.picture(linkId, got.person, visitor)
    return { state: 'ok', pass: got.pass }
  }

  /**
   * The picture a sign-in gave, fetched off the answer's path: a slow picture host delays nobody's pass. Not fetched
   * again while the person wears the picture this run fetched from the same address, and one request a person at a
   * time: a second sign-in with the same address waits on the first's fetch, and one with a new address makes the
   * older answer nobody's (it is dropped when it lands, late or not). A fetch that fails leaves what they had: a
   * sign-in that went wrong on Google's side takes nobody's face away.
   */
  private picture(linkId: string, person: { id: string; pictureTag: string | null }, visitor: ProvenVisitor): void {
    const allowed = visitor.via === 'google' || visitor.via === 'microsoft' ? this.providers[visitor.via]?.picture : undefined
    const address = visitor.picture
    if (!address || !allowed) return
    const key = `${linkId}|${person.id}`
    if (person.pictureTag && this.pictured.get(key) === address) return
    // The same picture is already on its way for them.
    if (this.asking.get(key) === address) return
    this.asking.set(key, address)
    const fetched = fetchPicture(address, { allowed, fetch: this.fetchFn })
      .then(async (picture) => {
        // A later sign-in asked for another picture meanwhile: this answer is the older one, and is not kept.
        if (this.asking.get(key) !== address) return
        this.asking.delete(key)
        if (!picture || !(await this.setPicture(linkId, person.id, picture))) return
        if (this.pictured.size >= 2000) this.pictured.clear()
        this.pictured.set(key, address)
      })
      .catch((err: Error) => this.ctx.log(`guests: a sign-in's picture was not kept: ${err.message}`))
    this.picturing = Promise.all([this.picturing, fetched]).then(() => {})
  }

  /** Every picture fetch begun so far has ended: for a test, which reads the person after it. */
  picturesSettled(): Promise<void> {
    return this.picturing
  }

  /** Throws `served elsewhere: <env>` on a host that does not serve LifeOS's documents, as every docs method does. */
  async servedHere(source: GuestSource): Promise<void> {
    if (source.at === 'file') return
    try {
      // Asked as for a document: a project and its documents are served where LifeOS's documents are.
      await this.ctx.service.token({ item: source.table === 'sheets' ? { sheet: source.id } : { doc: source.id }, role: 'view', principal: 'owner' })
    } catch (err) {
      if (err instanceof ServedElsewhere) throw new Error(`served elsewhere: ${err.host}`)
      throw err
    }
  }

  /** The item exists in LifeOS, and its sector and title. */
  async itemRow(source: LifeosGuestSource): Promise<{ sector: string; title: string }> {
    if (source.table === 'projects') {
      const got = await this.ctx.lifeos
        .owner()
        .query<{ project?: { sector?: string; name?: string } } | null>('projects:get', { id: source.id })
        .catch(() => null)
      if (typeof got?.project?.sector !== 'string') throw new Error('LifeOS has no such project')
      return { sector: got.project.sector, title: got.project.name?.trim() || 'Untitled' }
    }
    const row = await this.ctx.lifeos
      .owner()
      .query<{ sector?: string; title?: string } | null>(source.table === 'docs' ? 'docs:get' : 'sheets:get', { id: source.id })
      .catch(() => null)
    if (!row || typeof row.sector !== 'string') throw new Error(`LifeOS has no such ${source.table === 'docs' ? 'document' : 'sheet'}`)
    return { sector: row.sector, title: typeof row.title === 'string' && row.title.trim() ? row.title.trim() : 'Untitled' }
  }

  /**
   * A source as its links are kept: a LifeOS row as it is; a file checked and given its id. A file must be a `.tcdoc`
   * or a `.tcsheet` on this host, within the caller's reach (`by`: a thread's request was checked when it asked), there,
   * in a place of his own (a file others can open is shared where it lives), on a host whose pages a guest can reach.
   */
  resolve(source: GuestSource, by?: Caller, method = 'work.guests.create', role?: GuestRole): GuestLinkSource {
    if (source.at === 'lifeos') return source
    const table = guestTableOf(source)
    if (table !== 'docs' && table !== 'sheets' && table !== 'pages' && table !== 'pictures') throw new Error(SHARE_REFUSALS.other)
    // A file is shared by the host that has it (§19), named by its whole path there.
    if (source.host !== this.ctx.host) throw new Error(`served elsewhere: ${source.host}`)
    if (!isAbsolute(source.path)) throw new Error(SHARE_REFUSALS.gone)
    if (by && !this.ctx.reaches(by, source.path)) throw new FenceError(method)
    if (!existsSync(source.path)) throw new Error(SHARE_REFUSALS.gone)
    // Every rule is read of the file the spelling reaches now, as the service will open it.
    const real = canonicalPath(source.path)
    // The file the spelling reaches is what the service opens and writes: a name that links to a Word file or a workbook is not a document of ours.
    if (guestTableOf({ at: 'file', path: real }) !== table) throw new Error(SHARE_REFUSALS.other)
    // A file others open is shared where it lives, whichever host has it: said before where guests can reach.
    if (sharedOf(this.ctx, { at: 'file', host: source.host, path: source.path }) || sharedOf(this.ctx, { at: 'file', host: source.host, path: real })) throw new Error(SHARE_REFUSALS.shared)
    // A document kept for a Word file in a library, or read from one, is a copy: the truth is the Teams file.
    if (table === 'docs' && madeFromShared(this.ctx, { at: 'file', host: source.host, path: real })) throw new Error(SHARE_REFUSALS.teamsCopy)
    // A page or picture set is shared only as a resource filed here, in reach, never private (resources/share.ts).
    const refused = isResourceTable(table) && shareRefusal(this.ctx, real)
    if (refused) throw new Error(refused)
    if (!servesPublic()) throw new Error(SHARE_REFUSALS.noPage)
    // Save As writes a linked document's edits to another file after each pause: a guest's edits would reach it.
    if (role === 'edit' && table === 'docs' && linkedOut(this.ctx, real)) throw new Error(SHARE_REFUSALS.linkedOut)
    return { at: 'file', table, id: fileLinkId(real), host: this.ctx.host, path: source.path }
  }

  /**
   * The id a file carries inside it (fileIdent.ts), made by the Work service, its one writer, when it has none:
   * what a link remembers of its file, so another file put at the same path is never shown under it. A sheet is
   * asked by its spelling, as the service names its workbook; a document by its resolved path.
   */
  async identOf(source: Extract<GuestLinkSource, { at: 'file' }>): Promise<string> {
    // A page or picture set is known by its resource's id: the service never writes it.
    if (isResourceTable(source.table)) {
      const r = sharedResource(this.ctx, source.path)
      if (!r) throw new Error(SHARE_REFUSALS.notResource)
      return r.row.id
    }
    const path = source.table === 'sheets' ? source.path : canonicalPath(source.path)
    const got = (await this.ctx.service.internal('/internal/guests/ident', { path })) as { uid?: unknown }
    if (typeof got?.uid !== 'string' || !got.uid) throw new Error('The Work service did not name that file. Nothing was made.')
    return got.uid
  }

  /** A thread's file, held to its own workspace's folder: the press that grants it names that file and no other. */
  threadFile(path: string, workspaceId: string | null | undefined): string {
    const home = workspaceId ? workspaceHere(this.ctx.db, workspaceId) : null
    const real = canonicalPath(path)
    if (!home || !isAbsolute(path) || !within(real, canonicalPath(home.path))) throw new Error('That file is not in this workspace.')
    return fileLinkId(real)
  }

  /**
   * Whether a file's link may still be served: the file is there under the spelling it was shared by, still the same
   * file, and still his alone. A link that fails this is not told to the service (its guest is shut out) until it passes.
   */
  private fileServes(l: StoredLink & { source: Extract<GuestLinkSource, { at: 'file' }> }): boolean {
    const s = l.source
    try {
      if (s.host !== this.ctx.host || !existsSync(s.path)) return false
      const real = canonicalPath(s.path)
      if (fileLinkId(real) !== s.id) return false
      // The same file still: one moved or saved over the path carries another id, or none (fileIdent.ts).
      // A page or picture set: still the resource it was made for, in reach, never private since.
      if (isResourceTable(s.table)) return l.fileUid !== null && sharedResource(this.ctx, real)?.row.id === l.fileUid
      if (l.fileUid !== null && fileUid(real) !== l.fileUid) return false
      if (l.role === 'edit' && s.table === 'docs' && linkedOut(this.ctx, real)) return false
      return !(s.table === 'docs' ? madeFromShared : sharedOf)(this.ctx, { at: 'file', host: s.host, path: real })
    } catch {
      return false
    }
  }

  /**
   * A file's link whose file went, moved, now reaches another file or a place others open ends for good: a file put
   * in its place later is never shown under the old link. He makes a new one for it.
   */
  private endFileLinks(now = Date.now()): void {
    let ended = false
    for (const l of this.store.live(now)) {
      if (l.source.at !== 'file' || this.fileServes(l as StoredLink & { source: Extract<GuestLinkSource, { at: 'file' }> })) continue
      if (this.store.revoke(l.id, now)) ended = true
      this.ctx.log(`guests: ${l.id}'s file is not the file it shared any more; the link has ended`)
    }
    if (ended) this.ctx.push({ push: 'work.guests' })
  }

  async create(o: { source: GuestSource; title: string; name: string; role: GuestRole; expiresAt: number; bySession: string | null; by?: Caller; fileId?: string; fileUid?: string; downloads?: GuestDownload[]; access?: GuestAccess | null }): Promise<GuestCreated> {
    // A thread's own rule is held shorter than his: it names people he has not read one by one.
    const refused = guestRefusal({ ...o, thread: o.bySession !== null })
    if (refused) throw new Error(refused)
    const source = this.resolve(o.source, o.by, 'work.guests.create', o.role)
    const access = tidyAccess(o.access)
    if (access && !(await this.ways(source)).length) throw new Error(GATE_WORDS.noWay)
    // His own Create covers the link's code mails. A link a thread asked for is covered when its address goes out
    // by his press (his Send, his Copy address), never by the making alone.
    const covered = !!access && o.bySession === null
    // His press on a thread's request makes the link only for the file the thread named then.
    if (source.at === 'file' && o.fileId !== undefined && o.fileId !== source.id) throw new ActNotSent(SHARE_REFUSALS.moved)
    if (source.at === 'file') {
      const uid = await this.identOf(source)
      // The path the thread named may hold another file by now: his press was asked for the one it held then.
      if (o.fileUid !== undefined && o.fileUid !== uid) throw new ActNotSent(SHARE_REFUSALS.moved)
      // A file is marked by the link itself (store.ts `fileLinked`): there is no LifeOS row to tell.
      const { link, secret } = this.store.create({ ...o, access, covered, source, fileUid: uid })
      await this.settle()
      this.ctx.push({ push: 'work.guests' })
      return { link: this.rowOf(link, {}), url: guestUrl(guestOrigin(this.ctx), link.id, secret) }
    }
    await this.servedHere(source)
    const row = await this.itemRow(source)
    // A project's link is named as LifeOS names the project now, never as a client said.
    const { link, secret } = this.store.create(source.table === 'projects' ? { ...o, access, covered, source, title: row.title.slice(0, 200) } : { ...o, access, covered, source })
    // The item reads shared to every write guard before a guest can reach it: if LifeOS does not take it, no link is made.
    // In the passes' own turn, so this mark and a pass's unmark of the same row never reach LifeOS out of order.
    if (!(await this.inTurn(() => this.tell(sourceKey(source), true)))) {
      this.store.forget(link.id)
      throw new ActNotSent(`LifeOS did not mark ${o.title} as shared, so no guest link was made. Nothing was made.`)
    }
    // A project's link shows what LifeOS answers for it: with no answer there is nothing to show, and no link.
    if (source.table === 'projects' && !(await this.firstView(source.id))) {
      this.store.forget(link.id)
      await this.settle()
      throw new ActNotSent(`LifeOS did not answer what ${o.title} shows a guest, so no guest link was made. Nothing was made.`)
    }
    await this.settle()
    this.ctx.push({ push: 'work.guests' })
    return { link: this.rowOf(link, {}), url: guestUrl(guestOrigin(this.ctx), link.id, secret) }
  }

  /**
   * The origin guest pages are served on, set or put back (null). A name is taken only once it has answered
   * `/w/healthz` with this very service's start mark: one that reaches nothing, or another machine, cannot break
   * links. Links already sent keep working: their old address answers 308 to the same path on the new origin.
   */
  async setOrigin(asked: string | null): Promise<{ origin: string | null }> {
    const supervisor = this.service()
    if (asked === null) {
      this.ctx.db.prepare('DELETE FROM settings WHERE key = ?').run(GUEST_ORIGIN_SETTING)
      supervisor?.refreshOrigins?.()
      this.ctx.push({ push: 'work.guests' })
      return { origin: null }
    }
    const origin = originOf(asked)
    if (!origin) throw new Error('An origin is https:// and a name, with nothing after it. Nothing changed.')
    const mark = supervisor?.mark?.() ?? null
    if (!mark) throw new Error('The Work service is not running on this computer. Nothing changed.')
    let answer: string | null = null
    try {
      const res = await this.fetchFn(`${origin}/w/healthz`, { redirect: 'error', signal: AbortSignal.timeout(10_000) })
      answer = res.ok ? (await res.text()).trim() : null
    } catch {
      answer = null
    }
    if (answer !== mark) throw new Error(`${origin} does not reach this computer's Work service. Nothing changed.`)
    this.ctx.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(GUEST_ORIGIN_SETTING, origin)
    supervisor?.refreshOrigins?.()
    this.ctx.push({ push: 'work.guests' })
    return { origin }
  }

  /** A live link's address, again, for its owner alone; null for a link not live or one whose secret was never kept. */
  address(id: string): string | null {
    const secret = this.store.secret(id)
    return secret ? guestUrl(guestOrigin(this.ctx), id, secret) : null
  }

  /** His own read of a gated link's address covers its code mails (`covered_at`): he holds it and may hand it on. */
  cover(id: string): void {
    const link = this.store.get(id)
    if (link && gated(link.access)) this.store.cover(id)
  }

  /** A new address for a live link (the one before stops opening); null when it is not live. */
  async rekey(id: string): Promise<string | null> {
    const secret = this.store.rekey(id)
    if (!secret) return null
    // Everyone proves again at the new address; their rows stay.
    this.store.endSessions({ linkId: id }, 'rekey')
    await this.retoken(id)
    return guestUrl(guestOrigin(this.ctx), id, secret)
  }

  /**
   * What a live link's guest may do, changed (the address stays): its old tokens stop opening anything as a new
   * address's do, so every socket on it closes and the page opens again as the new role. False for a link not live.
   */
  async setRole(id: string, role: GuestRole): Promise<boolean> {
    const link = this.store.get(id)
    if (!link || !isLive(link)) return false
    const refused = guestRefusal({ source: link.source, role, expiresAt: link.expiresAt })
    if (refused) throw new Error(refused)
    if (link.role === role) return true
    if (role === 'edit' && link.source.at === 'file') this.resolve(link.source, undefined, 'work.guests.setRole', role)
    if (!this.store.setRole(id, role)) return false
    await this.retoken(id)
    return true
  }

  /**
   * What a live link's guest may download, changed at once: the service is told before this answers, so a format
   * turned off is refused from the next request, and an open page learns it when it next asks (on coming forward).
   */
  async setDownloads(id: string, downloads: GuestDownload[]): Promise<boolean> {
    const link = this.store.get(id)
    if (!link || !isLive(link)) return false
    const refused = downloadsRefusal(link.source.table, downloads)
    if (refused) throw new Error(refused)
    if (!this.store.setDownloads(id, downloads)) return false
    await this.sync()
    this.ctx.push({ push: 'work.guests' })
    return true
  }

  /** Every token of a link handed out before now stops opening anything, and the service is told. */
  private async retoken(id: string): Promise<void> {
    // The service refuses a token of this link issued before the next second's edge (tokens carry whole
    // seconds), and main signs new ones from then.
    const at = (Math.floor(Date.now() / 1000) + 1) * 1000
    this.keyedAt.set(id, at)
    for (const key of [...this.tokens.keys()]) if (key === id || key.startsWith(`${id}|`)) this.tokens.delete(key)
    // On the wall clock the tokens carry: a timer may fire a moment early.
    while (Date.now() < at) await new Promise((r) => setTimeout(r, at - Date.now() + 5))
    await this.sync()
    this.ctx.push({ push: 'work.guests' })
  }

  async revoke(id: string): Promise<void> {
    const link = this.store.get(id)
    if (!link) throw new Error('no such guest link on this host')
    if (!this.store.revoke(id)) return
    this.store.endSessions({ linkId: id }, 'revoked')
    // The service first, ahead of any pass that is waiting on LifeOS: the link's sockets close now, whatever LifeOS does next.
    await this.sync()
    await this.settle()
    this.ctx.push({ push: 'work.guests' })
  }

  async list(source?: GuestLinkSource): Promise<GuestLinkRow[]> {
    const rows = source ? this.store.forSource(source) : this.store.listed()
    const [seen, sectors] = await Promise.all([this.seen(), this.sectorsOf(rows)])
    const now = Date.now()
    return rows.map((l) => withSector(this.rowOf(l, seen), sectors.get(sourceKey(l.source)))).sort((a, b) => Number(isLive(b, now)) - Number(isLive(a, now)) || b.createdAt - a.createdAt)
  }

  private async sectorsOf(rows: StoredLink[]): Promise<Map<string, string | null>> {
    const sources = new Map(rows.map((l) => [sourceKey(l.source), l.source]))
    const got = await Promise.all([...sources].map(async ([key, source]) => [key, await this.sectorKept(source)] as const))
    return new Map(got)
  }

  private rowOf(l: StoredLink, seen: Seen | null): GuestLinkRow {
    const { secretHash: _h, bySession: _s, fileUid: _u, firstOpenedAt: _o, lastWroteAt: _w, access, coveredAt: _c, ...row } = l
    // The service forgets what it saw when it restarts; the row remembers the first open.
    const base = { ...row, lastOpenedAt: seen?.[l.id]?.at ?? l.firstOpenedAt, open: seen?.[l.id]?.open ?? 0 }
    // A link with no rule reads as it always has: no rule, no people.
    if (!access) return base
    const sockets = seen?.[l.id]?.people ?? {}
    const people = this.store.people(l.id).map((p): GuestPersonRow => ({ id: p.id, email: p.email, name: p.name, via: p.via, provedAt: p.provedAt, lastSeenAt: p.lastSeenAt, open: sockets[p.id] ?? 0, removedAt: p.removedAt }))
    return { ...base, access, people, peopleCount: people.filter((p) => p.removedAt === null).length }
  }

  /**
   * Who may open a live link, changed ("Who can open"). His press: it covers the link's address for code mails.
   * A rule put on, or taken off, kills every token of the link, as a new address does: each open page meets the
   * gate, or opens again as the plain guest. One rule changed for another ends only the people it leaves out. False
   * for a link not live.
   */
  async setAccess(id: string, asked: GuestAccess | null): Promise<boolean> {
    const link = this.store.get(id)
    if (!link || !isLive(link)) return false
    const refused = accessRefusal(asked)
    if (refused) throw new Error(refused)
    const next = tidyAccess(asked)
    if (next && !(await this.ways(link.source)).length) throw new Error(GATE_WORDS.noWay)
    const now = Date.now()
    // A link with no rule mails no code, so there is nothing for this press to cover.
    if (next) this.store.cover(id, now)
    if (sameAccess(link.access, next)) return true
    if (!this.store.setAccess(id, next, now)) return false
    if (next) {
      const cutAt = cutEdge(now)
      for (const p of this.store.people(id)) {
        if (p.removedAt === null && !fits(next, p.email)) this.cut(id, p.id, 'rule', cutAt, now)
        // A list that names a mailbox he removed lets it prove again.
        else if (p.removedWhy === 'him' && next.kind === 'emails' && next.emails.some((e) => personKey(e) === p.key)) this.store.allowPerson(id, p.id)
      }
    } else this.store.endSessions({ linkId: id }, 'rule', now)
    if (!link.access || !next) await this.retoken(id)
    else {
      await this.sync()
      this.ctx.push({ push: 'work.guests' })
    }
    return true
  }

  /** A person out of a link: marked, every device's proof ended, their tokens dead from the next second's edge. */
  private cut(linkId: string, personId: string, why: 'him' | 'rule', cutAt: number, now: number): void {
    this.store.removePerson(linkId, personId, why, cutAt, now)
    for (const key of [...this.tokens.keys()]) if (key.startsWith(`${linkId}|@${personId}|`)) this.tokens.delete(key)
  }

  /**
   * He removes one person from a link: their pages close within a second and their mailbox proves nothing here
   * until he allows it again. Under a named rule the mailbox also leaves the list, however it was spelled there;
   * a list left with no name opens for nobody. False when the link has no such person.
   */
  async removePerson(linkId: string, personId: string): Promise<boolean> {
    const link = this.store.get(linkId)
    const person = this.store.person(linkId, personId)
    if (!link || !person) return false
    if (person.removedWhy === 'him') return true
    const now = Date.now()
    // One a tightened rule left out is his to block as well.
    if (person.removedAt !== null) this.store.allowPerson(linkId, personId)
    this.cut(linkId, personId, 'him', cutEdge(now), now)
    if (link.access?.kind === 'emails') {
      const emails = link.access.emails.filter((e) => personKey(e) !== person.key)
      if (emails.length !== link.access.emails.length) this.store.setAccess(linkId, { kind: 'emails', emails }, now)
    }
    await this.sync()
    this.ctx.push({ push: 'work.guests' })
    return true
  }

  /**
   * A removed person may prove again: under a named rule their address goes back on the list. Nothing signed before
   * the removal lives again (the cut stays), and no device's proof does: they prove once more. False when the link
   * has no such removed person.
   */
  async allowPerson(linkId: string, personId: string): Promise<boolean> {
    const link = this.store.get(linkId)
    const person = this.store.person(linkId, personId)
    if (!link || !person || person.removedAt === null) return false
    // A rule changed since they were removed may leave them out: let them back only where they may prove.
    if (link.access && link.access.kind !== 'emails' && !fits(link.access, person.email)) throw new Error(ALLOW_OUTSIDE)
    // Back in, they take a seat at once: a link that is full lets no one more in, as a first proof would not.
    if (this.store.seats(linkId) >= PEOPLE_MAX) throw new Error(ALLOW_FULL)
    if (link.access?.kind === 'emails' && isLive(link) && !link.access.emails.includes(person.email)) {
      if (link.access.emails.length >= EMAILS_MAX) throw new Error(`A link names ${EMAILS_MAX} addresses at most.`)
      this.store.setAccess(linkId, { kind: 'emails', emails: [...link.access.emails, person.email] })
    }
    this.store.allowPerson(linkId, personId)
    await this.sync()
    this.ctx.push({ push: 'work.guests' })
    return true
  }

  /**
   * The one door for a proven visitor (people.ts `admit`): the person made or found, a proof for their device, and
   * the service told of them before this answers, so the token they next ask for names someone it knows.
   */
  async admit(linkId: string, visitor: ProvenVisitor, typedName?: string): Promise<Admitted> {
    const asked = this.store.get(linkId)
    if (!asked) return { ok: false, why: 'gone' }
    // A Purdue job's link proves for a week; a job LifeOS cannot read in time counts as Purdue's, the shorter pass.
    const sector = await orAfter(this.sectorOf(asked.source).catch(() => PURDUE_SECTOR), SECTOR_WAIT_MS, PURDUE_SECTOR)
    // The link as it is now, not as it was before the wait: a rule tightened, a revoke or a new address meanwhile holds.
    const link = this.store.get(linkId)
    if (!link || link.secretHash !== asked.secretHash) return { ok: false, why: 'gone' }
    const got = admit(this.store, link, visitor, { typedName, owner: this.ownerName(), passMs: sector === PURDUE_SECTOR ? PURDUE_PASS_MS : GUEST_PASS_MS })
    if (got.ok) {
      await this.sync()
      this.ctx.push({ push: 'work.guests' })
    }
    return got
  }

  /**
   * A device's proof, checked for the service (`who-open`): the pass names a live proof of this link, its person is
   * still in, and their address fits the rule as it stands now. Then that person's token, signed here and nowhere
   * else. A project link's person gets a sheet's view token only for a sheet the link shows.
   */
  private async whoOpen(ask: Extract<GuestAsk, { what: 'who-open' }>): Promise<GuestWhoOpened> {
    const now = Date.now()
    const link = this.store.get(ask.linkId)
    if (!link || !isLive(link, now)) throw new Error('gone')
    if (!link.access) return { state: 'who' }
    const session = this.store.session(link.id, ask.pass, now)
    if (!session) {
      // A pass he ended by removing its person says so, while they stay removed; any other ended pass meets the gate.
      const ended = this.store.ended(link.id, ask.pass)
      return ended?.why === 'removed' && this.store.person(link.id, ended.personId)?.removedWhy === 'him' ? { state: 'removed' } : { state: 'who' }
    }
    const person = this.store.person(link.id, session.personId)
    if (!person || person.removedAt !== null) return { state: person?.removedWhy === 'him' ? 'removed' : 'who' }
    if (!fits(link.access, person.email)) {
      // The rule moved under them by a way that did not sweep (a kept rule read anew): out now, as a tightened rule does.
      this.cut(link.id, person.id, 'rule', cutEdge(now), now)
      void this.sync().catch(() => {})
      return { state: 'who' }
    }
    this.store.touch(session, now)
    const project = link.source.at === 'lifeos' && link.source.table === 'projects'
    if (project && ask.sheet === undefined) return { state: 'ok', person: person.id, name: person.name, token: '', exp: 0 }
    if (project && !this.sent.get(link.id)?.items.has(`sheets:${ask.sheet}`)) throw new Error('gone')
    if (!project && ask.sheet !== undefined) throw new Error('gone')
    // A token signed before the person's cut, or before the link's new address or role, would be dead on arrival.
    const from = Math.max(person.cutAt ?? 0, this.keyedAt.get(link.id) ?? 0)
    while (Date.now() < from) await new Promise((r) => setTimeout(r, from - Date.now() + 5))
    const principal = guestPrincipal(link.id, person.id)
    const t = project
      ? await this.sign(`${link.id}|@${person.id}|sheets:${ask.sheet}`, { sheet: ask.sheet, role: 'view', principal, link: link.id } as KitClaims, from)
      : await this.sign(`${link.id}|@${person.id}|${link.role}`, { ...linkClaims(link.source), role: link.role, principal, link: link.id }, from)
    if (!t) throw new Error('the service cannot sign yet')
    // Asked again now that it is signed: a person removed, a rule tightened or a link ended meanwhile gets nothing.
    const still = this.store.get(link.id)
    const stillIn = this.store.person(link.id, person.id)
    if (!still || !isLive(still) || !still.access || still.role !== link.role || !stillIn || stillIn.removedAt !== null || !fits(still.access, stillIn.email) || !this.store.session(link.id, ask.pass)) return { state: 'who' }
    return { state: 'ok', person: person.id, name: person.name, token: t.token, exp: t.exp }
  }

  /**
   * The picture a person's own sign-in gave (a mailed code gives none), kept on their row under a new tag and told
   * to the service, so their presence names its new address; null takes it away. False when they are not this link's.
   */
  async setPicture(linkId: string, personId: string, picture: { bytes: Uint8Array; type: string } | null): Promise<boolean> {
    if (!this.store.person(linkId, personId)) return false
    this.store.setPicture(linkId, personId, picture)
    await this.sync()
    return true
  }

  /**
   * A person's own picture, for the service's face route (`GuestAsk` `face`): only while the link stands with its
   * rule, the person stands under it and the tag is their picture's. Every other ask is gone, with no word of which.
   */
  private async face(ask: Extract<GuestAsk, { what: 'face' }>): Promise<GuestFace> {
    const link = this.store.get(ask.linkId)
    const picture = link && isLive(link) && link.access ? this.store.picture(link.id, ask.person, ask.tag) : null
    if (!picture) throw new Error('gone')
    return { type: picture.type, data: Buffer.from(picture.bytes).toString('base64') }
  }

  /**
   * The people under an item's live links, by principal: who a comment or a caret is. For his own window alone: it
   * holds emails. A sheet also names the people of each live project link that shows it now (the projection the
   * service was last sent), who select cells there under that link's principal; a sheet a project stops listing
   * loses them at once.
   */
  who(source: GuestLinkSource): GuestWho {
    const out: GuestWho = {}
    const links = this.store.forSource(source)
    if (source.at === 'lifeos' && source.table === 'sheets') {
      const key = sourceKey(source)
      for (const [linkId, sent] of this.sent) {
        const l = sent.items.has(key) ? this.store.get(linkId) : null
        if (l) links.push(l)
      }
    }
    for (const l of links) {
      if (!l.access || !isLive(l)) continue
      for (const p of this.store.people(l.id)) if (p.removedAt === null) out[guestPrincipal(l.id, p.id)] = { email: p.email, name: p.name }
    }
    return out
  }

  /** When each link was last opened and how many sockets it holds, as the service counts them; null when it does not answer. */
  private async seen(): Promise<Seen | null> {
    try {
      const seen = ((await this.ctx.service.internal('/internal/guests/seen', {})) as { seen?: Seen }).seen ?? {}
      // Who is in which file now, for the Files place's rows (store.ts `guestsPresentIn`).
      setGuestsPresent(this.ctx.db, this.store.live().map((l) => ({ source: l.source, name: l.name, open: seen[l.id]?.open ?? 0 })))
      return seen
    } catch {
      return null
    }
  }

  /**
   * What a canvas item opens in the hosted editor, or why not. A LifeOS row is asked as its row. A file must
   * be a `.tcdoc` or a `.tcsheet` on this host, within the caller's reach, in a place only he can open: a
   * file others can open never goes to a phone, and a Word or Excel file is saved by the desktop's own editor.
   */
  private opensOf(itemId: string, by: Caller, method: string): Opens {
    const item = this.ctx.canvas.get(itemId)
    // A closed item keeps its row (canvas/store.ts `close`): it opens nothing more.
    if (!item || item.state !== 'open') throw new Error(TICKET_REFUSALS.gone)
    if (item.kind !== 'document' && item.kind !== 'sheet') throw new Error(TICKET_REFUSALS.kind)
    const s = item.source
    if (s.at === 'lifeos' && (s.table === 'docs' || s.table === 'sheets')) return { at: 'lifeos', source: { at: 'lifeos', table: s.table, id: s.id } }
    if (s.at !== 'file') throw new Error(TICKET_REFUSALS.elsewhere)
    // A file is served by the host it is on (§19): the phone asks that one.
    if (s.host !== this.ctx.host) throw new Error(`served elsewhere: ${s.host}`)
    if (!this.ctx.reaches(by, s.path)) throw new FenceError(method)
    if (sharedOf(this.ctx, s)) throw new Error(TICKET_REFUSALS.shared)
    if (!servesPublic()) throw new Error(TICKET_REFUSALS.noPage)
    const path = canonicalPath(s.path)
    const name = path.toLowerCase()
    if (item.kind === 'document') {
      if (name.endsWith('.tcdoc')) return { at: 'tcdoc', path }
      throw new Error(/\.(docx?|odt|rtf)$/.test(name) ? TICKET_REFUSALS.word : TICKET_REFUSALS.elsewhere)
    }
    // The file its spelling reached when the pass was made: a linked folder pointed elsewhere later ends the pass.
    if (name.endsWith('.tcsheet')) return { at: 'tcsheet', path: s.path, real: path }
    throw new Error(/\.(xlsx?|xlsm|ods|csv)$/.test(name) ? TICKET_REFUSALS.excel : TICKET_REFUSALS.elsewhere)
  }

  /**
   * Whether a file's pass may go on: its item is still open on the same file, and the file is still his alone.
   * Checked at every pass over the list (`TICK_MS`); a pass dropped here opens nothing more: its sheet socket
   * closes at the next second's check, and its document's token is not renewed.
   */
  private stillOpens(p: Pass): boolean {
    if (!p.itemId || p.opens.at === 'lifeos') return true
    const item = this.ctx.canvas.get(p.itemId)
    if (!item || item.state !== 'open') return false
    const s = item.source
    if ( s.at !== 'file' || s.host !== this.ctx.host) return false
    if ((p.opens.at === 'tcdoc' ? canonicalPath(s.path) : s.path) !== p.opens.path) return false
    // A sheet is named by its spelling: the same spelling through a link that now points at another folder is another file.
    if (p.opens.at === 'tcsheet' && canonicalPath(s.path) !== p.opens.real) return false
    return !sharedOf(this.ctx, s)
  }

  /** A ticket for the owner's hosted editor: the address holds it, once. */
  async ticket(source: TicketSource, title: string, by: Caller, method = 'work.guests.ticket'): Promise<{ url: string; expiresAt: number }> {
    const opens: Opens = source.at === 'item' ? this.opensOf(source.itemId, by, method) : { at: 'lifeos', source }
    const press = pressesFor(by)
    let role: Pass['role'] = 'edit'
    if (opens.at === 'lifeos') {
      if (opens.source.table === 'projects') throw new Error(TICKET_REFUSALS.kind)
      await this.servedHere(opens.source)
      if (!press && (await this.othersRead(opens.source))) role = 'view'
    }
    const ticket = randomBytes(32).toString('base64url')
    const now = Date.now()
    const pass: Pass = { id: randomBytes(12).toString('base64url'), issuedAt: now, ticketHash: hashSecret(ticket), ticketUntil: now + TICKET_MS, until: now + PASS_MS, opens, title, role, press, ...(source.at === 'item' && opens.at !== 'lifeos' ? { itemId: source.itemId } : {}) }
    this.passes.set(pass.id, pass)
    await this.sync()
    return { url: `${guestOrigin(this.ctx)}/w/open#t=${ticket}`, expiresAt: pass.ticketUntil }
  }

  /** Whether others can read a LifeOS row (LifeOS's `shared`); a row LifeOS does not answer for is taken as read by others. */
  private async othersRead(source: LifeosGuestSource): Promise<boolean> {
    const row = await this.ctx.lifeos
      .owner()
      .query<{ shared?: unknown } | null>(source.table === 'sheets' ? 'sheets:get' : 'docs:get', { id: source.id })
      .catch(() => undefined)
    return row === undefined || row === null || row.shared !== false
  }

  /**
   * An editing pass a key that is not his press holds on a LifeOS row that others can now read ends: its page cannot
   * renew, and a new ticket views. Asked at every pass over the list, before the list is sent.
   */
  private async dropShared(): Promise<void> {
    for (const p of [...this.passes.values()]) {
      if (p.press || p.role !== 'edit' || p.opens.at !== 'lifeos') continue
      if (await this.othersRead(p.opens.source)) this.passes.delete(p.id)
    }
  }

  /** LifeOS told one row's `shared`. Answers whether LifeOS took it. */
  private async tell(key: string, shared: boolean): Promise<boolean> {
    const [table, id] = key.split(':') as [LifeosGuestSource['table'], string]
    try {
      await this.ctx.lifeos.owner().mutation(`${table}:setShared`, { id, shared })
      this.unconfirmed.delete(key)
      this.told.set(key, shared)
      this.store.setMark(key, shared)
      return true
    } catch (err) {
      this.ctx.log(`guests: ${key} shared=${shared} was not set: ${String(err)}`)
      return false
    }
  }

  /** Every LifeOS row a live link shows: each link's own item, and for a project every document and sheet its projection lists, the description's among them. */
  private wanted(now = Date.now()): Set<string> {
    const out = new Set<string>()
    for (const l of this.store.live(now)) {
      // A file has no LifeOS row to mark: its link is its mark (store.ts `fileLinked`).
      if (l.source.at === 'file') continue
      out.add(sourceKey(l.source))
      const shown = l.source.table === 'projects' ? this.watched.get(l.source.id)?.projection : null
      if (shown) for (const key of projectionItems(shown)) out.add(key)
    }
    return out
  }

  /**
   * LifeOS told each row's `shared` where it differs from what the live links show: every row once
   * after a start, a row a project's link gained, a row no link shows any more (those this host
   * marked before a restart among them). Answers how many were told, and whether a known one changed.
   */
  private async reconcile(now = Date.now()): Promise<{ told: number; changed: boolean }> {
    const wanted = this.wanted(now)
    // A project whose first read has not landed yet: its documents are not known, so nothing is unmarked on a guess. Not for good: a read that never comes stops holding the rest back.
    const unsure = this.store.live(now).some((l) => {
      const held = l.source.table === 'projects' ? this.watched.get(l.source.id) : undefined
      return !!held && held.projection === undefined && now - held.since < FIRST_VIEW_MS
    })
    // What the service was last sent: a document or sheet it still shows keeps its mark until the service has been told it left.
    const shown = new Set([...this.sent.values()].flatMap((s) => [...s.items]))
    const all = [...new Set([...wanted, ...this.told.keys(), ...this.store.listed(now).flatMap((l) => (l.source.at === 'file' ? [] : [sourceKey(l.source)])), ...this.store.marks()])]
    let told = 0
    let changed = false
    const pass = async (keys: string[]): Promise<void> => {
      for (const key of keys) {
        const want = wanted.has(key)
        if ((this.told.get(key) === want && !this.unconfirmed.has(key)) || (!want && (unsure || shown.has(key)))) continue
        changed ||= this.told.has(key) && !this.unconfirmed.has(key)
        if (await this.tell(key, want)) told++
        else if (want && key.startsWith('projects:')) await this.endIfGone(key.slice('projects:'.length))
      }
    }
    // Projects first. LifeOS marks a project's description with the project, both ways, so a project told
    // anything leaves what was told of the documents in doubt: every document a live link shows is told again.
    const before = told
    await pass(all.filter((key) => key.startsWith('projects:')))
    if (told > before) for (const key of wanted) if (key.startsWith('docs:')) this.told.delete(key)
    await pass(all.filter((key) => !key.startsWith('projects:')))
    return { told, changed }
  }

  /** A project LifeOS no longer has shows nothing: its links end here, so they are not retried and not listed as live. */
  private async endIfGone(projectId: string): Promise<void> {
    const gone = await this.ctx.lifeos
      .owner()
      .query<unknown>('projects:get', { id: projectId })
      .then(
        (row) => row === null,
        // LifeOS says "not found" of a row that is gone; any other failure (out of reach) is not that.
        (err: unknown) => /not found/i.test(err instanceof Error ? err.message : String(err))
      )
    if (!gone) return
    for (const l of this.store.live()) if (l.source.table === 'projects' && l.source.id === projectId) this.store.revoke(l.id)
    this.ctx.log(`guests: project ${projectId} is no longer in LifeOS; its guest links have ended`)
    this.ctx.push({ push: 'work.guests' })
  }

  /** One live read of `projects:guestView` for each project a live link shows; a project with none is let go. */
  private watch(now = Date.now()): void {
    const live = new Set(this.store.live(now).flatMap((l) => (l.source.table === 'projects' ? [l.source.id] : [])))
    for (const [id, held] of this.watched) {
      if (live.has(id)) continue
      held.stop()
      this.watched.delete(id)
    }
    for (const id of live) {
      if (this.watched.has(id)) continue
      const held: { stop(): void; since: number; projection: GuestProjection | null | undefined } = { stop: () => {}, since: now, projection: undefined }
      this.watched.set(id, held)
      held.stop = this.ctx.lifeos.subscribe<unknown>('projects:guestView', { id }, (raw) => {
        if (this.watched.get(id) !== held) return
        held.projection = guestProjectionOf(raw)
        // LifeOS answers nothing for a project it does not read as shared: it is told again at the next pass.
        if (!held.projection) this.told.delete(`projects:${id}`)
        for (const w of this.viewWaiters.splice(0)) w()
        void this.settle().catch((err: Error) => this.ctx.log(`guests: ${err.message}`))
      })
    }
  }

  /** Waits for LifeOS's first answer of what a project shows; false when none came in time, or it answered nothing. */
  private async firstView(projectId: string): Promise<boolean> {
    this.watch()
    const end = Date.now() + FIRST_VIEW_MS
    while (!this.watched.get(projectId)?.projection && Date.now() < end) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, Math.max(0, end - Date.now()))
        this.viewWaiters.push(() => (clearTimeout(t), resolve()))
      })
    }
    return !!this.watched.get(projectId)?.projection
  }

  private settling: Promise<void> = Promise.resolve()

  /**
   * Brings the service and LifeOS's marks in step with the links and what their projects show, one
   * run at a time. The service first, so what left (a revoked link, a document moved out of a
   * project) closes before its mark comes off; then the marks; then the service again, so what
   * joined is sent only once LifeOS reads it shared.
   */
  settle(): Promise<{ changed: boolean }> {
    return this.inTurn(async () => {
      this.watch()
      await this.sync()
      const { told, changed } = await this.reconcile()
      if (told) await this.sync()
      return { changed }
    })
  }

  /** One thing at a time that tells LifeOS a mark: a pass, or a new link's own mark. */
  private inTurn<T>(run: () => Promise<T>): Promise<T> {
    const turn = this.settling.then(run)
    this.settling = turn.then(
      () => {},
      () => {}
    )
    return turn
  }

  /** Work went off: the live reads stop. */
  stop(): void {
    for (const held of this.watched.values()) held.stop()
    this.watched.clear()
  }

  private async sign(key: string, claims: KitClaims, since = 0): Promise<{ token: string; exp: number } | null> {
    const signer = this.service()?.tokenSigner()
    if (!signer) return null
    const held = this.tokens.get(key)
    // A token signed before its link took a new address (or, for a person, before their cut) is never handed out again.
    const keyed = Math.max(since, claims.link ? (this.keyedAt.get(claims.link) ?? 0) : 0)
    const issued = held ? held.exp - GUEST_TOKEN_SECONDS * 1000 : 0
    if (held && held.signer === signer && held.exp - Date.now() > RESIGN_MS && issued >= keyed) return held
    const got = await signer.sign(claims, GUEST_TOKEN_SECONDS)
    const next = { token: got.token, exp: got.expiresAt, signer }
    this.tokens.set(key, next)
    return next
  }

  private syncing: Promise<void> = Promise.resolve()

  /**
   * Tells the service every live link and open ticket, each with a token it may hand out. One at a
   * time: a tick's sync that was signing when a revoke came must not send its older list after the
   * revoke's, and what is sent is read again after the signing, so a link revoked meanwhile is out.
   */
  sync(): Promise<void> {
    const run = this.syncing.then(() => this.syncOnce())
    this.syncing = run.catch(() => {})
    return run
  }

  /** A file link from before links knew their file by its id takes the id its file carries now, once. */
  private async adoptIdents(): Promise<void> {
    for (const l of this.store.live()) {
      if (l.source.at !== 'file' || l.fileUid !== null || !this.fileServes(l as StoredLink & { source: Extract<GuestLinkSource, { at: 'file' }> })) continue
      const uid = await this.identOf(l.source).catch(() => null)
      if (uid) this.store.setFileUid(l.id, uid)
    }
  }

  private async syncOnce(): Promise<void> {
    const supervisor = this.service()
    // No signer yet: the service is not up, and a list sent now would be one with no link in it, which it would
    // take for main's word that every link is gone. The first list goes once tokens can be signed.
    if (!supervisor?.tokenSigner()) return
    await this.adoptIdents()
    this.endFileLinks()
    const now = Date.now()
    const owner = this.ownerName()
    const up = this.ctx.lifeos.connected?.() !== false
    this.lifeosDownSince = up ? null : (this.lifeosDownSince ?? now)
    const stale = this.lifeosDownSince !== null && now - this.lifeosDownSince >= STALE_VIEW_MS
    const out: GuestServiceLink[] = []
    const signin = this.signinFacts()
    const projects = new Map<string, ServiceProject>()
    const views = new Map<string, ServiceResource | null>()
    const keep = new Set<string>()
    for (const l of this.store.live(now)) {
      // Not before LifeOS reads its item shared: until then every write guard takes the item for private.
      // A file is read as shared by its live link itself, and is served while it is still the file he shared.
      if (l.source.at === 'file' ? !this.fileServes(l as StoredLink & { source: Extract<GuestLinkSource, { at: 'file' }> }) : this.told.get(sourceKey(l.source)) !== true) continue
      const principal = `guest:${l.id}` as const
      // Under a rule the link has no token of its own: each person's is signed on ask (`whoOpen`) and kept here.
      const gate = l.access
        ? {
            gate: gateFacts(l.access),
            ways: await this.ways(l.source, signin).catch((): GuestWay[] => []),
            ...(signin ? { signin } : {}),
            cuts: this.store.cuts(l.id, now - CUT_KEPT_MS),
            people: peopleNames(this.store, l.id)
          }
        : null
      if (gate) for (const key of this.tokens.keys()) if (key.startsWith(`${l.id}|@`)) keep.add(key)
      if (l.source.at === 'lifeos' && l.source.table === 'projects') {
        // A project's link goes only with what it shows; until LifeOS has answered, the service does not know it.
        const shown = this.watched.get(l.source.id)?.projection
        if (!shown) continue
        // LifeOS out of reach for a minute: the read may be old (a document moved out, a task changed), so the link shows nothing until it answers.
        if (!stale) projects.set(l.id, await this.projectFacts(l.id, shown, keep, !!gate))
        out.push({ linkId: l.id, item: { project: l.source.id }, role: 'view', expiresAt: l.expiresAt, revokedAt: null, guest: { secretHash: l.secretHash, name: l.name, title: l.title, owner, token: '', tokenExp: 0, keyedAt: this.keyedAt.get(l.id) ?? 0, ...gate } })
        continue
      }
      if (l.source.at === 'file' && isResourceTable(l.source.table)) {
        // A page or picture set goes with the view main drew of it (resources/share.ts), and no token.
        if (!(await this.resourceView(l, views))) continue
        out.push({ linkId: l.id, item: { resource: l.id }, role: 'view', expiresAt: l.expiresAt, revokedAt: null, guest: { secretHash: l.secretHash, name: l.name, title: l.title, owner, token: '', tokenExp: 0, keyedAt: this.keyedAt.get(l.id) ?? 0, ...gate } })
        continue
      }
      // A link that cannot be signed is left out, never left as it was: the service then refuses it.
      // Keyed by the role too: a token signed for the role before a change is never handed out for the new one.
      const t = gate ? { token: '', exp: 0 } : await this.sign(`${l.id}|${l.role}`, { ...linkClaims(l.source), role: l.role, principal, link: l.id }).catch((err: Error) => (this.ctx.log(`guests: ${l.id} was not signed: ${err.message}`), null))
      if (!t) continue
      if (!gate) keep.add(`${l.id}|${l.role}`)
      out.push({
        linkId: l.id,
        item: itemOf(l.source),
        role: l.role,
        expiresAt: l.expiresAt,
        revokedAt: null,
        guest: {
          secretHash: l.secretHash,
          name: l.name,
          title: l.title,
          owner,
          token: t.token,
          tokenExp: t.exp,
          keyedAt: this.keyedAt.get(l.id) ?? 0,
          // A sheet kept as a file: the live socket opens that file for this link's token alone.
          ...(l.source.at === 'file' && l.source.table === 'sheets' ? { sheetFile: l.source.path } : {}),
          // The file it was made for, which the service checks as it opens it (fileIdent.ts).
          ...(l.source.at === 'file' && l.fileUid ? { file: { path: canonicalPath(l.source.path), uid: l.fileUid } } : {}),
          ...(l.downloads.length ? { downloads: l.downloads } : {}),
          ...gate
        }
      })
    }
    for (const p of this.passes.values()) {
      // A file's pass ends with what let it be made: the item closed, the file moved, or its place now one others can open.
      if (p.until <= now || !this.stillOpens(p)) {
        this.passes.delete(p.id)
        continue
      }
      const key = PASS_PREFIX + p.id
      const t = await this.sign(key, { ...opensClaims(p.opens), role: p.role, principal: 'owner' }).catch(() => null)
      if (!t) continue
      keep.add(key)
      out.push({
        linkId: key,
        item: opensItem(p.opens),
        role: p.role,
        expiresAt: p.until,
        revokedAt: null,
        pass: { ticketHash: p.ticketHash, ticketUntil: p.ticketUntil, issuedAt: p.issuedAt, title: p.title, owner, token: t.token, tokenExp: t.exp, ...(p.opens.at === 'tcsheet' ? { sheetFile: p.opens.path } : {}) }
      })
    }
    for (const key of this.tokens.keys()) if (!keep.has(key)) this.tokens.delete(key)
    // Read again now that the signing is done: a link revoked, rekeyed or ended meanwhile goes as it now stands.
    const fresh = new Map(this.store.live().map((l) => [l.id, l]))
    // A projection goes before the list that names its link, and is taken away after the list that drops it.
    for (const [linkId, project] of projects) {
      if (!fresh.has(linkId)) continue
      const json = JSON.stringify(project)
      if (this.sent.get(linkId)?.json === json) continue
      supervisor.setProject(linkId, project)
      this.sent.set(linkId, { json, items: new Set(projectionItems(project.projection)) })
    }
    for (const [linkId, view] of views) if (fresh.has(linkId) && view) supervisor.setResource?.(linkId, view)
    supervisor.setLinks(
      out.flatMap((x): GuestServiceLink[] => {
        if (x.pass) return [x]
        const l = fresh.get(x.linkId)
        // A link whose role changed while this list was signed goes at the next sync, on a token of its new role.
        // So does one whose rule was put on or taken off: never a token of the plain guest for a link that now asks who.
        return l && x.guest && l.role === x.role && !!l.access === !!x.guest.gate ? [{ ...x, guest: { ...x.guest, secretHash: l.secretHash } }] : []
      })
    )
    for (const linkId of [...this.sent.keys()]) {
      if (projects.has(linkId) && fresh.has(linkId)) continue
      supervisor.setProject(linkId, null)
      this.sent.delete(linkId)
    }
    for (const linkId of [...this.sentViews.keys()]) {
      if (views.has(linkId) && fresh.has(linkId)) continue
      supervisor.setResource?.(linkId, null)
      this.sentViews.delete(linkId)
    }
  }

  /**
   * Whether a page or picture set's link has a view the service holds, drawn again only when its file changed: a new
   * view goes into `views` to be sent, an unchanged one is marked kept (null). One that cannot be drawn is not sent.
   */
  private async resourceView(l: StoredLink & { source: Extract<GuestLinkSource, { at: 'file' }> }, views: Map<string, ServiceResource | null>): Promise<boolean> {
    const r = sharedResource(this.ctx, l.source.path)
    if (!r) return false
    const st = statSync(r.path)
    const key = `${r.row.id}:${r.row.changedAt}:${st.mtimeMs}:${st.size}`
    const was = this.sentViews.get(l.id)
    if (was?.key === key) {
      views.set(l.id, null)
      return was.ok
    }
    try {
      views.set(l.id, await shareView(this.ctx, r))
      this.sentViews.set(l.id, { key, ok: true })
      return true
    } catch (err) {
      this.ctx.log(`guests: ${l.id}'s view was not drawn: ${(err as Error).message}`)
      if (was?.ok) this.service()?.setResource?.(l.id, null)
      views.set(l.id, null)
      this.sentViews.set(l.id, { key, ok: false })
      return false
    }
  }

  /**
   * What the service is told a project link shows: LifeOS's projection with only the documents and
   * sheets LifeOS already reads as shared (one that just joined waits for its mark), and a view token
   * for each sheet, signed for this link and that sheet. A document has no token: the service hands
   * its text as it stands, never its live room.
   */
  private async projectFacts(linkId: string, shown: GuestProjection, keep: Set<string>, gated = false): Promise<ServiceProject> {
    const marked = (key: string): boolean => this.told.get(key) === true
    const docId = shown.project.docId && marked(`docs:${shown.project.docId}`) ? shown.project.docId : null
    const projection: GuestProjection = { ...shown, project: { ...shown.project, docId }, docs: shown.docs.filter((d) => marked(`docs:${d.id}`)), sheets: shown.sheets.filter((sh) => marked(`sheets:${sh.id}`)) }
    const tokens: ServiceProject['tokens'] = {}
    // Under a rule a sheet's token is a person's, signed on ask.
    if (gated) return { projection, tokens }
    for (const { id } of projection.sheets) {
      const key = `sheets:${id}`
      const claims = { sheet: id, role: 'view', principal: `guest:${linkId}`, link: linkId } as KitClaims
      // A sheet that cannot be signed stays listed and opens nothing: the service answers it as gone.
      const t = await this.sign(`${linkId}|${key}`, claims).catch((err: Error) => (this.ctx.log(`guests: ${linkId} ${key} was not signed: ${err.message}`), null))
      if (!t) continue
      keep.add(`${linkId}|${key}`)
      tokens[key] = { token: t.token, exp: t.exp }
    }
    return { projection, tokens }
  }

  /** What the service asks of a link's own item that only main holds (comments.ts): a file document's comments. */
  answerAsk(ask: GuestAsk): Promise<unknown> {
    if (ask.what === 'who-open') return this.whoOpen(ask)
    if (ask.what === 'who-code') return askCode(this.codeDeps(), ask)
    if (ask.what === 'who-code-check') return checkCode(this.codeDeps(), ask)
    if (ask.what === 'who-code-state') return codeState(this.codeDeps(), ask)
    if (ask.what === 'face') return this.face(ask)
    if (ask.what === 'who-exchange') return this.whoExchange(ask)
    if (ask.what === 'who-name') return SIGNIN_STATE.test(ask.ticket) ? this.whoName(ask) : Promise.resolve<GuestSigninDone>({ state: 'expired' })
    if (ask.what === 'download') return answerDownload(this.ctx, this.store, this.ownerName(), ask)
    return answerGuestAsk(this.ctx, this.store, this.ownerName(), ask)
  }

  /** Every 30 s: links that ended, rows LifeOS has not marked yet, tokens near their end (`settle`), and what the owner is told of. */
  async tick(): Promise<void> {
    await this.dropShared()
    const { changed } = await this.settle()
    // A link that ended while another still shares its item (or a file's, which has no mark) changes nothing `settle`
    // sees: his windows are told all the same, so what they read from the ended link is read again.
    const live = new Set(this.store.live().map((l) => l.id))
    const ended = [...(this.liveWas ?? [])].some((id) => !live.has(id))
    this.liveWas = live
    if (changed || ended) this.ctx.push({ push: 'work.guests' })
    // A code nobody typed keeps its address ten minutes, whether or not another guest asks.
    try {
      pruneCodes(this.ctx.db, Date.now())
    } catch (err) {
      this.ctx.log(`guests: codes: ${(err as Error).message}`)
    }
    await this.tellSeen().catch((err: Error) => this.ctx.log(`guests: tells: ${err.message}`))
  }

  /**
   * Tells him of a link's first open and of a day's edits by its guest (tells.ts), from what the service saw since
   * the last pass. What he was told is kept in the link's row, so a restart tells nothing twice.
   */
  async tellSeen(): Promise<void> {
    const seen = await this.seen()
    if (!seen || !this.ctx.tell) return
    const due = seenTells(this.store.live(), seen, hisZone(this.ctx), (id) => this.store.people(id))
    const job = (link: StoredLink): Promise<string | null> => workspaceOfLink(this.ctx, link, async (l) => (l.source.at === 'lifeos' ? (await this.itemRow(l.source)).sector : null))
    for (const { link, at, tell } of due.opened) {
      if (tell) {
        const workspaceId = await job(link)
        this.ctx.tell({ kind: OPENED_TELL.kind, workspaceId, title: openedTitle(link), key: openedKey(link.id), open: openOf(link, workspaceId) })
      }
      this.store.setSeen(link.id, { firstOpenedAt: at })
    }
    for (const { link, at, day, tell } of due.wrote) {
      if (tell) {
        const workspaceId = await job(link)
        this.ctx.tell({ kind: EDITED_TELL.kind, workspaceId, title: editedTitle(link), key: editedKey(link.id, day), open: openOf(link, workspaceId) })
      }
      this.store.setSeen(link.id, { lastWroteAt: at })
    }
    for (const { link, person, what, at, tell } of due.people) {
      if (tell) {
        const workspaceId = await job(link)
        this.ctx.tell({ kind: what === 'opened' ? OPENED_TELL.kind : EDITED_TELL.kind, workspaceId, title: tell.title, key: tell.key, open: openOf(link, workspaceId) })
      }
      this.store.setPersonSeen(link.id, person.id, what === 'opened' ? { firstOpenedAt: at } : { lastWroteAt: at })
    }
  }
}

/**
 * A document's or a sheet's link as the service names its item; a project's link is built where its projection is.
 * A file is named as its own pillar names it, so the guest and the desktop are on one document or workbook: a
 * `.tcdoc` by its resolved path, a `.tcsheet` by its spelling (`fileSheetId`).
 */
export const itemOf = (s: GuestLinkSource): { doc: string } | { sheet: string } =>
  s.at === 'file' ? (s.table === 'sheets' ? { sheet: fileSheetId(s.path) } : { doc: fileDocName(canonicalPath(s.path)) }) : s.table === 'sheets' ? { sheet: s.id } : { doc: s.id }

/** The claims main signs for a link's item: a `.tcdoc`'s name its resolved path, which the collab server opens. */
const linkClaims = (s: GuestLinkSource): Pick<KitClaims, 'doc' | 'sheet' | 'file'> => {
  const item = itemOf(s)
  return s.at === 'file' && 'doc' in item ? { ...item, file: { path: canonicalPath(s.path) } } : item
}
