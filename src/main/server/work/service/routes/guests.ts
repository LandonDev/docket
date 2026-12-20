import { createHash, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isAbsolute, join } from 'node:path'
import { createCollabVerifier, type VerifiedClaims } from 'work-kit/collab-server'
import { DOCUMENT_FRAGMENT, findQuote, knownSchema, SCHEMA_PARAM, setThreadMark } from 'work-kit/collab'
import { guestOf, guestPrincipal } from '../../../../../shared/work/guestAccess'
import { CODE_HANDLE, type GuestCodeChecked } from '../../../../../shared/work/guestCode'
import { authorizeUrl, isSigninWay, SIGNIN_CALLBACK, SIGNIN_STATE, type GuestSigninDone, type GuestSigninStarted } from '../../../../../shared/work/guestSignin'
import { projectionLists } from '../../../../../shared/work/guestProjection'
import { DOWNLOAD_REFUSALS, DOWNLOADS_OF, GUEST_DOWNLOAD_MAX_BYTES, GUEST_DOWNLOADS_PER_MINUTE, isDownloadRefusal, type GuestDownload } from '../../../../../shared/work/guestDownloads'
import type { GuestDownloadFile, GuestFace, GuestWhoOpened } from '../wire'
import { ensureDocUid, fileUid } from '../../guests/fileIdent'
import { facePersonIn, guestAuthorName, PICTURE_TYPES, type GuestLinkFacts, type GuestServiceLink } from '../../guests/wire'
import { encodeStateAsUpdate } from 'yjs'
import { BUDGET, Bucket, Buckets, CLOSE_FULL, CLOSE_TOO_MUCH, GATED, tooMuchWords } from './budget'
import { guestSocket, type GuestSocket } from './guestSocket'
import { PendingSignins } from './guestSignin'
import { HOSTED_CSP } from './hosted'
import { hostOf as sheetHost } from './internalSheet'
import { BASE_HEADERS, refuseUpgrade, RouteError, sendText, type InternalRoute, type PublicRoute, type RouteCtx } from './route'
import { callerKey, callerOf, Window } from './public'
import { noteOpened, notePerson, noteSockets, noteWaiting, noteWrote, seen, takeSeen } from './seen'
import { sheetRoute } from './sheet'

/**
 * The guest's routes on the public listener (architecture §8.6,
 * docs/agents/work-guests.md "The routes"). A guest holds a link id and its
 * secret (the address's fragment, which no request carries) and nothing
 * else: no key, no thread, no other item. Every check reads the links main
 * last sent (`ctx.links()`), which hold only live links: a revoked or ended
 * one is simply gone.
 *
 *   GET  /g/<id>            the page (the same for any well-formed id: it says nothing of the link)
 *   POST /g/<id>/open       {secret} → who and what, and a token for the item; failed secrets are counted per caller
 *                           under a link that asks who its guest is ("Who can open"): {secret, pass}; with no pass that
 *                           stands, 401 {error: 'who', gate, ways, owner} and nothing of the item; 403 {error: 'removed'}
 *   POST /g/<id>/who/code   {secret, email, name, handle, website} → a code is mailed (shared/work/guestCode.ts); six asks
 *                           a caller in ten minutes; a filled `website` (no person sees that field) is answered and dropped
 *   POST /g/<id>/who/code/check   {secret, email, code, handle, name?} → the pass, or why not; a wrong code counts as a failed secret does
 *   POST /g/<id>/who/code/state   {secret, handle} → whether the asked code still stands
 *   POST /g/<id>/who/start  {secret, way} → the provider's sign-in address and a `state` (shared/work/guestSignin.ts); only
 *                           for a way he turned on; ten starts a caller in ten minutes
 *   GET  /g/auth/callback   where a provider sends the browser back: the page, which finds what it stashed by `state`
 *   POST /g/<id>/who/finish {secret, state, code} → the pass, or why not: the state is spent on first use, and main
 *                           trades the code and checks the answer; or {secret, ticket, name} for a proof that lacked a name
 *   GET  /g/ws/<id>         the item's socket, bound to the link's item whatever the client names
 *   GET  /g/<id>/threads    a document's comments (Bearer: the token)
 *   POST /g/<id>/comment    {quote, text} or {threadId, text}: plain words; the service builds the comment and marks the words
 *   POST /g/<id>/download   {format, sheet?} (Bearer): the item as it stands, as a file main makes (guests/downloads.ts)
 *   GET  /g/<id>/face/<tag>   a person's own picture, from their sign-in; the tag is its key (an <img> sends no token) and names no person
 *
 * A project's link (view only; "A project's link" in the same doc) opens to
 * the projection main last sent for it and nothing else of the project:
 *
 *   POST /g/<id>/open       {secret} → who and what, and the projection; asked again every 15 s
 *   POST /g/<id>/item       {secret, table, id} → one document or sheet the projection lists: a document's text as it stands now, a sheet's view token
 *   GET  /g/ws/<id>/sheets/<sheet>   that sheet's socket, read only, while the projection lists it
 *
 * A project's document is handed as its present text and never as its live
 * room: the room's state keeps words that were deleted and the marks of his
 * comments, and a guest of the whole project is shown neither. Nothing on
 * these routes writes for a project's link, and a document or sheet outside
 * the projection answers as gone, like an unknown link.
 *
 * A start is not an end. Until main has sent its links since this service
 * started (`ctx.settled()`), nothing here can tell a link that ended from one
 * main has not named yet: every route that would answer "gone" answers 503
 * `{error: 'starting'}` instead, counts no failed secret, and the page tries
 * again. Once main has spoken, a link that is not in its list is gone at once.
 *
 * Callers are told apart by `CF-Connecting-IP` (every request reaches us
 * from cloudflared on 127.0.0.1), else the peer address.
 */

const ID = '([A-Za-z0-9_-]{1,40})'
const PAGE = new RegExp(`^/g/${ID}$`)
const ACTION = new RegExp(`^/g/${ID}/(open|item|threads|comment|download)$`)
const CODE = new RegExp(`^/g/${ID}/who/code(/check|/state)?$`)
const SIGNIN = new RegExp(`^/g/${ID}/who/(start|finish)$`)
const FACE = new RegExp(`^/g/${ID}/face/([A-Za-z0-9_-]{16,64})$`)
const SOCKET = new RegExp(`^/g/ws/${ID}(?:/sheets/([A-Za-z0-9]{1,64}))?$`)
const MAX_BODY = 16 * 1024
export const COMMENT_MAX = 4000

// ── limits ─────────────────────────────────────────────────────────────

// The fixed-window count and the caller's key are every public route's (routes/public.ts).
export { Window, callerOf, callerKey }

/** Requests per caller per minute, failed secrets per caller per ten minutes, comments and downloads per link per minute (comments per person under a link that asks who its guest is). */
export const LIMITS = {
  requests: new Window(240, 60_000),
  failures: new Window(10, 10 * 60_000),
  comments: new Window(20, 60_000),
  downloads: new Window(GUEST_DOWNLOADS_PER_MINUTE, 60_000),
  /** asks for a mailed code, a caller: main holds the caps by address and by link (guests/codes.ts) */
  codes: new Window(6, 10 * 60_000),
  /** sign-ins started, a caller: each is a state kept here for ten minutes and, come back, one ask of main */
  signins: new Window(10, 10 * 60_000)
}

/** Sign-ins started and not yet finished: this process's memory alone (guestSignin.ts). */
export const SIGNINS = new PendingSignins()

/** Bytes each link's document sockets may send (budget.ts): one bucket a link, whatever sockets it holds; under a link that asks who its guest is, one a person. */
export const DOC_BYTES = new Buckets((now) => new Bucket(BUDGET.bytes, BUDGET.bytesPerMinute / 60_000, now))
/** Over a gated link's people, the link's own ceiling: so many people's buckets, whoever spends them. */
export const LINK_BYTES = new Buckets((now) => new Bucket(GATED.ceiling * BUDGET.bytes, (GATED.ceiling * BUDGET.bytesPerMinute) / 60_000, now))

/** A live document's size as its state, measured at most every ten seconds a document: what a guest may not grow past `BUDGET.docBytes`. */
const sizes = new Map<string, { at: number; bytes: number }>()
function docBytes(ctx: RouteCtx, doc: string, now = Date.now()): number {
  const held = sizes.get(doc)
  if (held && now - held.at < 10_000) return held.bytes
  const live = ctx.collab.hocuspocus.documents.get(doc)
  const bytes = live ? encodeStateAsUpdate(live).byteLength : 0
  if (sizes.size > 2000) sizes.clear()
  sizes.set(doc, { at: now, bytes })
  return bytes
}

/**
 * Whether a frame of the collaboration wire adds to the document: a change, or a sync answer that carries one
 * (after the document's name: kind 0 or 4, then 1 or 2, then the update, which is two bytes when it holds nothing).
 */
export function addsContent(bytes: Uint8Array): boolean {
  let at = 0
  const varUint = (): number | null => {
    let n = 0
    for (let shift = 0; at < bytes.length && shift < 35; shift += 7) {
      const b = bytes[at++]!
      n |= (b & 0x7f) << shift
      if (b < 0x80) return n >>> 0
    }
    return null
  }
  const name = varUint()
  if (name === null) return false
  at += name
  // Sync (0) and its reply (4) both carry a change: Hocuspocus applies either.
  const kind = varUint()
  if (kind !== 0 && kind !== 4) return false
  const step = varUint()
  if (step !== 1 && step !== 2) return false
  const size = varUint()
  return size !== null && size > 2
}

// ── what the service saw ───────────────────────────────────────────────

/** Main asks it for the audit list: when each link was last opened and how many sockets it holds. */
export const internalGuestRoutes: InternalRoute[] = [
  { path: '/internal/guests/seen', milestone: 31, run: async () => ({ seen: takeSeen() }) },
  {
    // The id a `.tcdoc` or `.tcsheet` carries inside it, made here when it has none: this process is the file's one
    // writer (guests/fileIdent.ts). A sheet is named as its workbook is, by the spelling main gives, in its own lane.
    path: '/internal/guests/ident',
    milestone: 31,
    async run(body, ctx) {
      const path = body.path
      if (typeof path !== 'string' || !isAbsolute(path) || !/\.tc(doc|sheet)$/i.test(path)) throw new RouteError(400, 'path is an absolute .tcdoc or .tcsheet')
      if (!existsSync(path)) throw new RouteError(404, 'there is no file there')
      return { uid: /\.tcsheet$/i.test(path) ? await sheetHost(ctx).ident({ tcsheet: path }) : ensureDocUid(path) }
    }
  }
]

// ── helpers ────────────────────────────────────────────────────────────

const sha = (s: string): Buffer => createHash('sha256').update(s, 'utf8').digest()
const sameHash = (secret: string, hex: string): boolean => {
  const want = Buffer.from(hex, 'hex')
  const got = sha(secret)
  return want.length === got.length && timingSafeEqual(got, want)
}

/** A sheet socket reached through a guest link's own address: the sheet route takes only that link's token on it. */
export type GuestBound = IncomingMessage & { guestLink?: string; guestEnter?: GuestSocket['enter'] }

/**
 * A live guest link by id, or null (a ticket's pass is never one). A file's link is live only while the file at its
 * path is the one he shared (guests/fileIdent.ts): another file put there opens for nobody, from the first request.
 */
export function guestLink(ctx: RouteCtx, id: string, now = Date.now()): (GuestServiceLink & { guest: NonNullable<GuestServiceLink['guest']> }) | null {
  const l = ctx.links().get(id) as GuestServiceLink | undefined
  if (!l?.guest || l.revokedAt !== null || l.expiresAt <= now) return null
  if (l.guest.file && fileUid(l.guest.file.path) !== l.guest.file.uid) return null
  return l as GuestServiceLink & { guest: NonNullable<GuestServiceLink['guest']> }
}

export function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { ...BASE_HEADERS, 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

export function readJson(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        resolve(null)
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
        resolve(v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
      } catch {
        resolve(null)
      }
    })
    req.on('error', () => resolve(null))
  })
}

/** The page: one file for every guest and for the owner's hosted editor; it reads the address itself. */
export function sendPage(req: IncomingMessage, res: ServerResponse, ctx: RouteCtx): void {
  let page: Buffer
  try {
    page = readFileSync(join(ctx.config().hostedDir, 'guest', 'index.html'))
  } catch {
    return sendText(res, 503, 'the page is not built on this host')
  }
  res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': HOSTED_CSP, 'X-Robots-Tag': 'noindex' })
  res.end(req.method === 'HEAD' ? undefined : page)
}

/** Plain words a guest typed, as a comment body of one paragraph per line: no links, no marks, nothing but text. */
export function plainBody(text: string): string {
  const lines = text
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f​-‏‪-‮⁦-⁩]/g, '')
    .split('\n')
  return JSON.stringify(lines.map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line, styles: {} }] : [] })))
}

/** LifeOS's `docs.threads` rows as the guest's editor reads them, with every author but the owner and this guest made anonymous. */
interface LifeosThread {
  thread: { _id: string; quote?: string; resolved: boolean; resolvedAt?: number; at: number; editedAt: number; deletedAt?: number }
  comments: Array<{ _id: string; author?: string; externalAuthor?: { name: string }; body: string; at: number; editedAt: number; deletedAt?: number }>
}
export function guestThreads(rows: readonly LifeosThread[], me: string, owner: string, people?: GuestLinkFacts['people']) {
  const names: Record<string, string> = { owner, [me]: 'You' }
  const ids = new Map<string, string>([
    ['owner', 'owner'],
    [me, me]
  ])
  const idOf = (author: string): string => {
    let id = ids.get(author)
    if (!id) {
      id = `p${ids.size}`
      ids.set(author, id)
      // Another guest is "A guest", but for a person of the same gated link, named as they named themselves there.
      names[id] = author.startsWith('guest:') ? guestAuthorName(author, me, people) : author.startsWith('external:') ? author.slice(9).slice(0, 80) || 'Someone' : author.startsWith('agent:') ? `${owner}'s assistant` : owner
    }
    return id
  }
  const out = rows
    .filter((r) => !r.thread.deletedAt)
    .map(({ thread, comments }) => ({
      thread: {
        publicId: thread._id,
        ...(thread.quote !== undefined ? { quote: thread.quote } : {}),
        resolved: thread.resolved,
        resolvedAt: thread.resolvedAt ?? null,
        resolvedByMemberId: null,
        createdAt: thread.at,
        updatedAt: thread.editedAt,
        deletedAt: null
      },
      comments: comments.map((c) => ({
        publicId: c._id,
        body: c.deletedAt ? '[]' : c.body,
        authorMemberId: idOf(c.author ?? `external:${c.externalAuthor?.name ?? 'Someone'}`),
        reactions: [],
        createdAt: c.at,
        updatedAt: c.editedAt,
        deletedAt: c.deletedAt ?? null
      }))
    }))
  return { rows: out, names }
}

const hostOf = (origin: string): string | null => {
  try {
    return new URL(origin).host
  } catch {
    return null
  }
}

/**
 * Once guest pages have an origin of their own (docs/agents/work-guests.md "The guest origin"), they are served
 * there alone: the origin a request reached us on that is not it, or null. A page asked for elsewhere is sent on
 * (308: an address already handed out keeps opening, and a browser carries its fragment across), and nothing else
 * of a guest's answers there.
 */
export function elsewhere(req: IncomingMessage, ctx: RouteCtx): string | null {
  const guest = ctx.origins().guest
  if (!guest) return null
  const host = req.headers.host
  return typeof host === 'string' && host.toLowerCase() !== hostOf(guest) ? guest : null
}

/** 308 to the same path on the guest pages' origin. */
export function sendOn(res: ServerResponse, origin: string, path: string): void {
  res.writeHead(308, { ...BASE_HEADERS, Location: `${origin}${path}` })
  res.end()
}

/** What a route answers (503) while main has not named its links since this service started. */
export const STARTING = { error: 'starting' } as const

// ── the route ──────────────────────────────────────────────────────────

let verifierFor: { ctx: RouteCtx; verify: ReturnType<typeof createCollabVerifier> } | null = null
const verifier = (ctx: RouteCtx): ReturnType<typeof createCollabVerifier> => {
  if (verifierFor?.ctx !== ctx) verifierFor = { ctx, verify: createCollabVerifier(() => ctx.config().trusted) }
  return verifierFor.verify
}

/** The bearer token of a request, checked: this link's, for its item, live. */
async function bearer(req: IncomingMessage, ctx: RouteCtx, id: string): Promise<{ link: NonNullable<ReturnType<typeof guestLink>>; claims: VerifiedClaims } | null> {
  const link = guestLink(ctx, id)
  const auth = req.headers.authorization
  if (!link || typeof auth !== 'string' || !auth.startsWith('Bearer ')) return null
  try {
    const claims = await verifier(ctx).verify(auth.slice(7))
    if (claims.link !== id || guestOf(claims.principal)?.link !== id) return null
    // The link still stands, this token is no older than its address, and it is whose the link takes now: its one
    // guest's, or a person's who still stands under it.
    if (!ctx.claimLive(claims)) return null
    // A project's link has no token of its own: its items' tokens open their sockets and nothing here.
    if ('project' in link.item || 'resource' in link.item) return null
    if ('doc' in link.item ? claims.doc !== link.item.doc : claims.sheet !== link.item.sheet) return null
    return { link, claims }
  } catch {
    return null
  }
}

type LiveLink = NonNullable<ReturnType<typeof guestLink>>
type Proven = Extract<GuestWhoOpened, { state: 'ok' }>

/**
 * Who a gated link's visitor is, asked of main with the pass their device holds ("A person under a link"): the
 * person and their own token, or null with the answer already sent. No pass, or one that ended, meets the gate (401
 * `who`: the rule's kind, a domain rule's domains, the ways in and his name; never a title, never a named address);
 * a person he removed is told so. Main holds the people and signs: this process only carries its answer.
 */
async function proven(res: ServerResponse, ctx: RouteCtx, link: LiveLink, id: string, body: Record<string, unknown> | null, sheet?: string): Promise<Proven | null> {
  const who = { error: 'who', gate: link.guest.gate, ways: link.guest.ways ?? [], owner: link.guest.owner }
  const pass = typeof body?.pass === 'string' && body.pass.length <= 200 ? body.pass : ''
  const say = (status: number, answer: unknown): null => {
    json(res, status, answer)
    return null
  }
  if (!pass) return say(401, who)
  if (!ctx.guestAsk) return say(503, STARTING)
  let got: GuestWhoOpened
  try {
    got = (await ctx.guestAsk({ what: 'who-open', linkId: id, pass, ...(sheet ? { sheet } : {}) })) as GuestWhoOpened
  } catch (err) {
    return err instanceof Error && err.message === 'gone' ? say(403, { error: 'gone' }) : say(503, STARTING)
  }
  if (got?.state === 'ok') return got
  return got?.state === 'removed' ? say(403, { error: 'removed' }) : say(401, who)
}

async function open(req: IncomingMessage, res: ServerResponse, ctx: RouteCtx, id: string): Promise<void> {
  const caller = callerOf(req)
  if (LIMITS.failures.over(caller)) return json(res, 429, { error: 'Too many tries from here. Try again in a few minutes.' })
  const body = await readJson(req)
  const secret = typeof body?.secret === 'string' && body.secret.length <= 100 ? body.secret : ''
  const link = guestLink(ctx, id)
  // One answer for every refusal: whether the link was never made, ended, was revoked or the secret is wrong.
  if (!link || !secret || !sameHash(secret, link.guest.secretHash)) {
    LIMITS.failures.take(caller)
    return json(res, 403, { error: 'gone' })
  }
  // A link that asks who its guest is hands nothing over until a pass of this device proves one of its people.
  const who = link.guest.gate ? await proven(res, ctx, link, id, body) : null
  if (link.guest.gate && !who) return
  const me = guestPrincipal(id, who?.person)
  const name = who?.name ?? link.guest.name
  noteOpened(id, who?.person)
  if ('project' in link.item) {
    // The projection is main's last read of LifeOS's cut; until it lands (a service just started) the page tries again.
    const shown = ctx.projects().get(id)
    if (!shown) return json(res, 503, { error: 'This page cannot be reached right now.' })
    return json(res, 200, { kind: 'project', role: 'view', name, title: shown.projection.project.name, owner: link.guest.owner, expiresAt: link.expiresAt, me, projection: shown.projection })
  }
  if ('resource' in link.item) {
    // A page or picture set as main drew it (resources/share.ts): no token, no socket, nothing else to fetch.
    const view = ctx.resources().get(id)
    if (!view) return json(res, 503, { error: 'This page cannot be reached right now.' })
    return json(res, 200, { ...view, role: 'view', name, owner: link.guest.owner, expiresAt: link.expiresAt, me })
  }
  json(res, 200, {
    kind: 'doc' in link.item ? 'doc' : 'sheet',
    role: link.role,
    name,
    title: link.guest.title,
    owner: link.guest.owner,
    expiresAt: link.expiresAt,
    // A person's own token, signed by main for this open; else the link's one token.
    token: who ? who.token : link.guest.token,
    tokenExp: who ? who.exp : link.guest.tokenExp,
    me,
    ...('doc' in link.item ? { doc: link.item.doc } : {}),
    // A document kept as a file keeps its comments where the page cannot reach them: the page draws none.
    ...(link.guest.comments === false ? { comments: false } : {}),
    // What the page offers to download; none drawn when empty.
    downloads: link.guest.downloads ?? []
  })
}

const TOO_MANY_TRIES = { error: 'Too many tries from here. Try again in a few minutes.' } as const

/**
 * The mailed code of a gated link ("The code"): an ask for one, a typed one, and where an asked one stands. The
 * secret is checked as `open` checks it, and a link with no rule answers as an unknown one: there is no code to ask
 * for. This process holds a caller to its limits and passes the rest to main, which makes, keeps and judges the code;
 * nothing here knows a rule's addresses, so nothing here can tell a named one from another.
 */
async function code(req: IncomingMessage, res: ServerResponse, ctx: RouteCtx, id: string, step: '' | '/check' | '/state'): Promise<void> {
  const caller = callerOf(req)
  if (LIMITS.failures.over(caller)) return json(res, 429, TOO_MANY_TRIES)
  const body = await readJson(req)
  const secret = typeof body?.secret === 'string' && body.secret.length <= 100 ? body.secret : ''
  const link = guestLink(ctx, id)
  if (!link || !body || !secret || !sameHash(secret, link.guest.secretHash)) {
    LIMITS.failures.take(caller)
    return json(res, 403, { error: 'gone' })
  }
  if (!link.guest.gate) return json(res, 403, { error: 'gone' })
  const text = (key: string, max: number): string | null => (typeof body[key] === 'string' && (body[key] as string).length <= max ? (body[key] as string) : null)
  const bad = (): void => json(res, 400, { error: 'bad request' })
  const handle = text('handle', 64)
  if (!handle || !CODE_HANDLE.test(handle)) return bad()
  const ask = async (what: Parameters<NonNullable<RouteCtx['guestAsk']>>[0]): Promise<unknown | undefined> => {
    if (!ctx.guestAsk) return void json(res, 503, STARTING)
    try {
      return await ctx.guestAsk(what)
    } catch (err) {
      if (err instanceof Error && err.message === 'gone') return void json(res, 403, { error: 'gone' })
      // Main was asked and did not answer: it may have mailed the code or used it. The page asks again by itself only
      // where asking twice is safe (the state); an ask and a check are the person's to press again.
      return void (step === '/state' ? json(res, 503, STARTING) : json(res, 504, { error: 'This page cannot be reached right now.' }))
    }
  }
  if (step === '/state') {
    const got = await ask({ what: 'who-code-state', linkId: id, handle })
    return got === undefined ? undefined : json(res, 200, got)
  }
  const email = text('email', 254)
  if (email === null) return bad()
  if (step === '') {
    const name = text('name', 200)
    if (name === null) return bad()
    if (!LIMITS.codes.take(caller)) return json(res, 429, { error: 'Too many codes asked for from here. Try again in a few minutes.' })
    // A field no person sees or fills: what fills it is no person, and is answered as one would be with nothing asked of main.
    if (body.website !== undefined && body.website !== '') return json(res, 200, { state: 'sent' })
    const got = await ask({ what: 'who-code', linkId: id, email, name, handle })
    return got === undefined ? undefined : json(res, 200, got)
  }
  const digits = text('code', 6)
  const name = body.name === undefined ? undefined : text('name', 200)
  if (!digits || !/^\d{6}$/.test(digits) || name === null) return bad()
  const got = (await ask({ what: 'who-code-check', linkId: id, email, code: digits, handle, ...(name ? { name } : {}) })) as GuestCodeChecked | undefined
  if (got === undefined) return
  // A wrong code is a failed try from here, as a wrong secret is: ten in ten minutes and this caller waits.
  if (got.state === 'wrong') LIMITS.failures.take(caller)
  json(res, 200, got)
}

/**
 * Google's or Microsoft's sign-in at a gated link's gate ("Sign-in"). `start` makes the state, the PKCE verifier and
 * the nonce, keeps them ten minutes and answers the provider's address, built from fixed endpoints and the client id
 * main named for a way he turned on. `finish` spends the state and hands main the code, the verifier and the nonce:
 * main holds the client's secret, checks the provider's answer and lets the visitor in. The secret is checked as
 * `open` checks it, and a link with no rule answers as an unknown one.
 */
async function signin(req: IncomingMessage, res: ServerResponse, ctx: RouteCtx, id: string, step: 'start' | 'finish'): Promise<void> {
  const caller = callerOf(req)
  if (LIMITS.failures.over(caller)) return json(res, 429, TOO_MANY_TRIES)
  const body = await readJson(req)
  const secret = typeof body?.secret === 'string' && body.secret.length <= 100 ? body.secret : ''
  const link = guestLink(ctx, id)
  if (!link || !body || !secret || !sameHash(secret, link.guest.secretHash)) {
    LIMITS.failures.take(caller)
    return json(res, 403, { error: 'gone' })
  }
  if (!link.guest.gate) return json(res, 403, { error: 'gone' })
  const bad = (): void => json(res, 400, { error: 'bad request' })
  if (step === 'start') {
    const way = body.way
    if (!isSigninWay(way)) return bad()
    // Only a way he turned on: its client id is in the link's facts, and the gate offered it.
    const facts = link.guest.signin
    const clientId = link.guest.ways?.includes(way) ? facts?.clients[way] : undefined
    if (!facts || !clientId) return json(res, 409, { error: 'That way of signing in is off.' })
    if (!LIMITS.signins.take(caller)) return json(res, 429, { error: 'Too many sign-ins started from here. Try again in a few minutes.' })
    const made = SIGNINS.start(id, way)
    return json(res, 200, { url: authorizeUrl(way, { clientId, redirect: facts.redirect, state: made.state, nonce: made.nonce, challenge: made.challenge }), state: made.state } satisfies GuestSigninStarted)
  }
  if (!ctx.guestAsk) return json(res, 503, STARTING)
  const done = async (ask: Parameters<NonNullable<RouteCtx['guestAsk']>>[0]): Promise<void> => {
    let got: GuestSigninDone
    try {
      got = (await ctx.guestAsk!(ask)) as GuestSigninDone
    } catch (err) {
      if (err instanceof Error && err.message === 'gone') return json(res, 403, { error: 'gone' })
      // Main did not answer: the provider's code may be used up by now, so the guest starts the sign-in again.
      got = { state: 'failed' }
    }
    json(res, 200, got)
  }
  // A proof main holds for want of a name: only the name is new.
  if (body.ticket !== undefined) {
    const ticket = typeof body.ticket === 'string' && SIGNIN_STATE.test(body.ticket) ? body.ticket : null
    const name = typeof body.name === 'string' && body.name.length <= 200 ? body.name : null
    if (!ticket || name === null) return bad()
    return done({ what: 'who-name', linkId: id, ticket, name })
  }
  const state = typeof body.state === 'string' && SIGNIN_STATE.test(body.state) ? body.state : null
  const code = typeof body.code === 'string' && body.code.length > 0 && body.code.length <= 4096 ? body.code : null
  if (!state || !code) return bad()
  // Spent here, before main is asked: the same answer from a provider opens nothing a second time.
  const started = SIGNINS.take(state, id)
  if (!started) return json(res, 200, { state: 'expired' } satisfies GuestSigninDone)
  return done({ what: 'who-exchange', linkId: id, way: started.way, code, verifier: started.verifier, nonce: started.nonce })
}

/** A project link's document or sheet, while the projection lists it: a document's text now, a sheet's view token. Anything else answers as an unknown link does. */
async function item(req: IncomingMessage, res: ServerResponse, ctx: RouteCtx, id: string): Promise<void> {
  const caller = callerOf(req)
  if (LIMITS.failures.over(caller)) return json(res, 429, { error: 'Too many tries from here. Try again in a few minutes.' })
  const body = await readJson(req)
  const secret = typeof body?.secret === 'string' && body.secret.length <= 100 ? body.secret : ''
  const link = guestLink(ctx, id)
  if (!link || !secret || !sameHash(secret, link.guest.secretHash)) {
    LIMITS.failures.take(caller)
    return json(res, 403, { error: 'gone' })
  }
  const table = body?.table === 'docs' || body?.table === 'sheets' ? body.table : null
  const itemId = typeof body?.id === 'string' && /^[A-Za-z0-9]{1,64}$/.test(body.id) ? body.id : ''
  // The same gate as `open`, before anything of the project is read: a sheet's token is then the person's own.
  const who = link.guest.gate ? await proven(res, ctx, link, id, body, table === 'sheets' && itemId ? itemId : undefined) : null
  if (link.guest.gate && !who) return
  const shown = 'project' in link.item ? ctx.projects().get(id) : undefined
  if (!shown || !table || !itemId || !projectionLists(shown.projection, table, itemId)) return json(res, 403, { error: 'gone' })
  const p = shown.projection
  const facts = { role: 'view', name: who?.name ?? link.guest.name, owner: link.guest.owner, expiresAt: link.expiresAt, me: guestPrincipal(id, who?.person) }
  if (table === 'docs') {
    if (!ctx.config().lifeos.here) return json(res, 503, { error: 'This page cannot be reached right now.' })
    // The text as it stands, read from the live document: no socket, so no deleted words, no comment marks and no one's caret.
    const text = await ctx.collab.read(itemId)
    // Listed still, now that the read is done: a document that left meanwhile is not handed over.
    const still = ctx.projects().get(id)?.projection
    if (!still || !projectionLists(still, 'docs', itemId) || !guestLink(ctx, id)) return json(res, 403, { error: 'gone' })
    return json(res, 200, { ...facts, kind: 'doc', title: p.docs.find((d) => d.id === itemId)?.title ?? p.project.name, doc: itemId, markdown: text.markdown })
  }
  const token = who ? { token: who.token, exp: who.exp } : shown.tokens[`sheets:${itemId}`]
  if (!token?.token) return json(res, 403, { error: 'gone' })
  json(res, 200, { ...facts, kind: 'sheet', title: p.sheets.find((s) => s.id === itemId)!.title, token: token.token, tokenExp: token.exp, sheet: itemId })
}

/** Whether a live document holds these words on one line; a document kept as a file is opened as that file. */
async function quoteIn(ctx: RouteCtx, doc: string, quote: string, file?: { path: string }): Promise<boolean> {
  if (!file) return ctx.collab.hasQuote(doc, quote)
  let found = false
  await ctx.collab.edit(doc, 'owner', (d) => void (found = findQuote(d.getXmlFragment(DOCUMENT_FRAGMENT), quote) !== null), { path: file.path })
  return found
}

/** A thread's mark put on those words as `principal` (the service's write for a guest who may not write the text). */
async function markIn(ctx: RouteCtx, doc: string, principal: string, quote: string, threadId: string, file?: { path: string }): Promise<boolean> {
  if (!file) return ctx.collab.markThread(doc, principal, quote, threadId)
  let marked = false
  await ctx.collab.edit(
    doc,
    principal,
    (d) => {
      const fragment = d.getXmlFragment(DOCUMENT_FRAGMENT)
      d.transact(() => {
        const range = findQuote(fragment, quote)
        marked = !!range && setThreadMark(fragment, range, threadId)
      })
    },
    { path: file.path }
  )
  return marked
}

/** What main answered about a file document, as the route's answer: its words when it refused, 503 when it could not be asked. */
async function askMain(res: ServerResponse, ctx: RouteCtx, ask: Parameters<NonNullable<RouteCtx['guestAsk']>>[0]): Promise<unknown | undefined> {
  if (!ctx.guestAsk) return void json(res, 503, { error: 'This page cannot be reached right now.' })
  try {
    return await ctx.guestAsk(ask)
  } catch (err) {
    const words = err instanceof Error ? err.message : ''
    if (words === 'gone') return void json(res, 403, { error: 'gone' })
    if (words === 'That comment is gone.') return void json(res, 404, { error: words })
    if (words === 'This link can view, not comment.') return void json(res, 403, { error: words })
    ctx.log(`[guests] a file document's comments: ${words}`)
    return void json(res, 503, { error: 'This page cannot be reached right now.' })
  }
}

async function threads(req: IncomingMessage, res: ServerResponse, ctx: RouteCtx, id: string): Promise<void> {
  const got = await bearer(req, ctx, id)
  if (!got || !('doc' in got.link.item)) return json(res, 403, { error: 'gone' })
  // A document kept as a file: its comments are rows only main holds (guests/comments.ts).
  if (got.link.item.doc.startsWith('file:')) {
    const person = guestOf(got.claims.principal)?.person
    const answer = await askMain(res, ctx, { what: 'threads', linkId: id, ...(person ? { person } : {}) })
    return answer === undefined ? undefined : json(res, 200, answer)
  }
  const docId = got.link.item.doc
  const rows = (await ctx.convex('query', 'docs:threads', { docId })) as LifeosThread[]
  json(res, 200, guestThreads(rows, got.claims.principal, got.link.guest.owner, got.link.guest.people))
}

async function comment(req: IncomingMessage, res: ServerResponse, ctx: RouteCtx, id: string): Promise<void> {
  const got = await bearer(req, ctx, id)
  if (!got || !('doc' in got.link.item)) return json(res, 403, { error: 'gone' })
  // A view link writes nothing at all, comments included.
  if (got.link.role === 'view') return json(res, 403, { error: 'This link can view, not comment.' })
  // Whose comment it is: the token's own principal, the link's one guest or a person under it.
  const author = got.claims.principal
  const person = guestOf(author)?.person
  const asker = person ? { person } : {}
  if (!LIMITS.comments.take(person ? author : id)) return json(res, 429, { error: 'Too many comments at once. Try again in a minute.' })
  const body = await readJson(req)
  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  if (!text || text.length > COMMENT_MAX) return json(res, 400, { error: `A comment is 1 to ${COMMENT_MAX} characters.` })
  const docId = got.link.item.doc
  const file = docId.startsWith('file:')
  // Asked again right before anything is written: a link revoked, ended, given a new address or a new role while the body was read writes nothing.
  const stands = (): boolean => {
    const now = guestLink(ctx, id)
    return !!now && now.role !== 'view' && now.role === got.link.role && ctx.claimLive(got.claims)
  }
  if (!file && !ctx.config().lifeos.here) return json(res, 503, { error: 'This page cannot be reached right now.' })
  if (typeof body?.threadId === 'string') {
    if (!stands()) return json(res, 403, { error: 'gone' })
    if (file) {
      const made = await askMain(res, ctx, { what: 'comment', linkId: id, ...asker, body: plainBody(text), threadId: body.threadId.slice(0, 64) })
      return made === undefined ? undefined : json(res, 200, made)
    }
    // A reply goes only on a thread of this document.
    const rows = (await ctx.convex('query', 'docs:threads', { docId })) as LifeosThread[]
    const thread = rows.find((r) => r.thread._id === body.threadId && !r.thread.deletedAt)
    if (!thread) return json(res, 404, { error: 'That comment is gone.' })
    if (!stands()) return json(res, 403, { error: 'gone' })
    const made = (await ctx.convex('mutation', 'docs:addComment', { threadId: thread.thread._id, body: plainBody(text), author })) as string | { commentId: string }
    return json(res, 200, { commentId: typeof made === 'string' ? made : made.commentId })
  }
  const quote = typeof body?.quote === 'string' ? body.quote : ''
  if (!quote || quote.length > 2000) return json(res, 400, { error: 'Pick the words the comment is about.' })
  // The words are looked for in the live document; a file's is opened as its file (the link's own, by its resolved path).
  const at = file ? got.link.guest.file : undefined
  if (file && !at) return json(res, 503, { error: 'This page cannot be reached right now.' })
  if (!(await quoteIn(ctx, docId, quote, at).catch(() => false))) return json(res, 400, { error: 'Those words are no longer in the document.' })
  if (!stands()) return json(res, 403, { error: 'gone' })
  let threadId: string
  if (file) {
    const made = (await askMain(res, ctx, { what: 'comment', linkId: id, ...asker, body: plainBody(text), quote })) as { threadId: string } | undefined
    if (made === undefined) return
    threadId = made.threadId
  } else threadId = ((await ctx.convex('mutation', 'docs:createThread', { docId, body: plainBody(text), quote, author })) as { threadId: string }).threadId
  // The guest may not write the document, so the service marks the words; an edit link's editor marks them itself.
  if (got.link.role === 'comment' && !(await markIn(ctx, docId, author, quote, threadId, at).catch(() => false))) ctx.log(`[guests] ${docId}: thread ${threadId} was made but its words could not be marked`)
  json(res, 200, { threadId })
}

/** The formats a link allows of its item now, as main last said. */
const allowed = (link: NonNullable<ReturnType<typeof guestLink>>): readonly GuestDownload[] => link.guest.downloads ?? []

/**
 * A download of the link's item as it stands (docs/agents/work-guests.md "Downloads"): on the guest's token, as the
 * comments are; only a format the link allows; ten a minute a link; made by main, which holds the exporters, and
 * handed back only while the link still stands and still allows it, at most 25 MiB.
 */
async function download(req: IncomingMessage, res: ServerResponse, ctx: RouteCtx, id: string): Promise<void> {
  const got = await bearer(req, ctx, id)
  if (!got) return json(res, 403, { error: 'gone' })
  const body = await readJson(req)
  const kind = 'doc' in got.link.item ? 'doc' : 'sheet'
  const format = DOWNLOADS_OF[kind].find((f) => f === body?.format)
  if (!format || !allowed(got.link).includes(format)) return json(res, 403, { error: DOWNLOAD_REFUSALS.off })
  // eslint-disable-next-line no-control-regex
  const sheet = kind === 'sheet' && format === 'csv' && typeof body?.sheet === 'string' && /^[^\u0000-\u001f\u007f]{1,64}$/.test(body.sheet) ? body.sheet : undefined
  if (!LIMITS.downloads.take(id)) return json(res, 429, { error: DOWNLOAD_REFUSALS.busy })
  if (!ctx.guestAsk) return json(res, 503, { error: DOWNLOAD_REFUSALS.failed })
  let file: GuestDownloadFile
  try {
    const person = guestOf(got.claims.principal)?.person
    file = (await ctx.guestAsk({ what: 'download', linkId: id, ...(person ? { person } : {}), format, ...(sheet ? { sheet } : {}) })) as GuestDownloadFile
  } catch (err) {
    const words = err instanceof Error ? err.message : ''
    if (words === 'gone') return json(res, 403, { error: 'gone' })
    if (words === DOWNLOAD_REFUSALS.off) return json(res, 403, { error: words })
    if (words === DOWNLOAD_REFUSALS.tooBig) return json(res, 413, { error: words })
    if (isDownloadRefusal(words)) return json(res, 422, { error: words })
    ctx.log(`[guests] ${id}: a ${format} download was not made: ${words}`)
    return json(res, 503, { error: DOWNLOAD_REFUSALS.failed })
  }
  // Asked again now that the file is made: a link revoked, given a new address or narrowed meanwhile hands nothing over.
  const now = guestLink(ctx, id)
  if (!now || !ctx.claimLive(got.claims) || !allowed(now).includes(format)) return json(res, 403, { error: 'gone' })
  const bytes = Buffer.from(typeof file?.data === 'string' ? file.data : '', 'base64')
  if (bytes.byteLength > GUEST_DOWNLOAD_MAX_BYTES) return json(res, 413, { error: DOWNLOAD_REFUSALS.tooBig })
  const name = typeof file?.name === 'string' && file.name ? file.name.slice(0, 200) : `download.${format}`
  // The name as plain ASCII for old clients, and whole in UTF-8 for the rest.
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  res.writeHead(200, {
    ...BASE_HEADERS,
    'Content-Type': typeof file?.type === 'string' ? file.type : 'application/octet-stream',
    'Content-Length': String(bytes.byteLength),
    'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
  })
  res.end(bytes)
}

// ── a person's picture ─────────────────────────────────────────────────

/** A picture read from main, or the read still under way (`bytes` 0 until it lands). */
interface HeldFace {
  read: Promise<{ type: string; bytes: Buffer } | null>
  bytes: number
}
/**
 * Pictures read from main, by `link|person|tag`: main is asked once for each, and the bytes live in this process's
 * memory alone. Only a picture is kept: a refusal and an ask main did not answer are forgotten, so the next request
 * asks again. The newest read is last.
 */
export const FACES = new Map<string, HeldFace>()
/** The most kept, by count and by bytes (each 2 MiB at most, most a few kilobytes); past either the one read longest ago goes. */
export const FACE_LIMITS = { kept: 64, bytes: 16 * 1024 * 1024 }

function trimFaces(): void {
  let bytes = 0
  for (const held of FACES.values()) bytes += held.bytes
  for (const [key, held] of FACES) {
    if (FACES.size <= FACE_LIMITS.kept && bytes <= FACE_LIMITS.bytes) return
    FACES.delete(key)
    bytes -= held.bytes
  }
}

const sameTag = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/**
 * The links' facts as main just sent them (serve.ts `setLinks`): a picture whose person no longer wears its tag
 * under a live link that asks who its guest is (removed, a new picture, an ended link, a rule taken off) is dropped
 * from memory now, not when 64 others push it out.
 */
export function pruneFaces(links: ReadonlyMap<string, unknown>, now = Date.now()): void {
  for (const key of [...FACES.keys()]) {
    const [id, person, tag] = key.split('|') as [string, string, string]
    const l = links.get(id) as GuestServiceLink | undefined
    const live = l?.guest?.gate && l.revokedAt === null && l.expiresAt > now
    if (!live || l.guest!.people?.[person]?.face !== tag) FACES.delete(key)
  }
}

/**
 * A person's own picture, the one their sign-in gave ("Pictures"): `GET /g/<id>/face/<tag>`. The tag is random, lives
 * on the person's row and is handed out only inside the item's presence, so the address is its own key and names no
 * person. Whose it is is read from the link's facts as main last sent them, before anything else is read: a wrong
 * tag, a removed person, an ended link, a link with no rule and a person with no picture all answer the same 404.
 * Main is asked once for a picture and the bytes are kept here; they are served as an image and nothing else.
 */
async function face(res: ServerResponse, ctx: RouteCtx, id: string, tag: string, head: boolean): Promise<void> {
  const none = (): void => sendText(res, 404, 'not found')
  const wearer = (): string | null => {
    const guest = guestLink(ctx, id)?.guest
    return guest?.gate ? facePersonIn(guest, tag, sameTag) : null
  }
  const person = wearer()
  if (!person) return none()
  const key = `${id}|${person}|${tag}`
  let held = FACES.get(key)
  if (held) {
    // Read again: it is the newest now.
    FACES.delete(key)
    FACES.set(key, held)
  } else {
    if (!ctx.guestAsk) return void json(res, 503, STARTING)
    const mine: HeldFace = {
      bytes: 0,
      read: ctx.guestAsk({ what: 'face', linkId: id, person, tag }).then((got) => {
        const g = got as GuestFace | undefined
        const bytes = Buffer.from(typeof g?.data === 'string' ? g.data : '', 'base64')
        return typeof g?.type === 'string' && PICTURE_TYPES.has(g.type) && bytes.byteLength > 0 ? { type: g.type, bytes } : null
      })
    }
    FACES.set(key, (held = mine))
    trimFaces()
    // Kept only once it is a picture, and only while this read is still the one held: a refusal (a person removed
    // while main was asked, who may be let in again under the same tag) and an ask main did not answer are asked again.
    const drop = (): void => void (FACES.get(key) === mine && FACES.delete(key))
    mine.read.then((picture) => {
      if (!picture) return drop()
      if (FACES.get(key) !== mine) return
      mine.bytes = picture.bytes.byteLength
      trimFaces()
    }, drop)
  }
  const picture = await held.read.catch(() => null)
  // Asked again now that the bytes are here: a person removed, or a link ended, while main was asked gets nothing.
  if (!picture || wearer() !== person) return none()
  res.writeHead(200, {
    ...BASE_HEADERS,
    'Content-Type': picture.type,
    'Content-Length': String(picture.bytes.byteLength),
    // The address changes with the picture, so a page may keep what it read for a while; no shared cache does.
    'Cache-Control': 'private, max-age=3600',
    'Content-Security-Policy': "default-src 'none'; sandbox"
  })
  res.end(head ? undefined : picture.bytes)
}

/** A guest's leaving cuts a version at most every five minutes per link and document: reconnecting in a loop makes no pile of them. */
const lastCut = new Map<string, number>()
export function cutDue(key: string, now = Date.now()): boolean {
  if ((lastCut.get(key) ?? 0) > now - 5 * 60_000) return false
  if (lastCut.size > 5000) lastCut.clear()
  lastCut.set(key, now)
  return true
}

/** The sockets each caller holds on a gated link with no token read yet, by `link|caller`. */
export const WAITING = new Map<string, number>()
const sockets = (id: string): { people: number; waiting: number } => {
  const s = seen.get(id)
  return { people: (s?.open ?? 0) - (s?.waiting ?? 0), waiting: s?.waiting ?? 0 }
}

/**
 * One socket of a link that asks who its guest is, counted as its person's when its token is first read ("Budgets by
 * person"): a person holds a few sockets and none while they wait out what they overdrew. A socket is one person's
 * for as long as it stands. Until its token is read it waits, as its caller's and nobody's: a short while, then it
 * is let go.
 */
function socketOf(id: string, socket: import('node:stream').Duplex, gate?: { caller: string }): GuestSocket {
  let waits = !!gate
  const key = `${id}|${gate?.caller}`
  const timer = gate ? setTimeout(() => socket.destroy(), GATED.waitMs) : undefined
  timer?.unref()
  const waited = (): void => {
    if (!waits) return
    waits = false
    clearTimeout(timer)
    noteWaiting(id, -1)
    const n = (WAITING.get(key) ?? 1) - 1
    if (n > 0) WAITING.set(key, n)
    else WAITING.delete(key)
  }
  if (gate) {
    noteWaiting(id, 1)
    WAITING.set(key, (WAITING.get(key) ?? 0) + 1)
    socket.once('close', waited)
  }
  const at: GuestSocket = {
    link: id,
    enter(principal) {
      if (at.principal !== undefined) return at.principal === principal ? null : { code: 4403, reason: 'the token is another person\'s' }
      const person = guestOf(principal)?.person
      if (!person || socket.destroyed) return { code: 4403, reason: 'the link was revoked' }
      // The page takes a close it does not know as a dropped line, and comes back paced.
      if ((seen.get(id)?.people?.[person] ?? 0) >= GATED.personSockets || sockets(id).people >= GATED.sockets) return { code: 1013, reason: 'too many pages are open' }
      const wait = DOC_BYTES.of(principal).held()
      if (wait > 0) return { code: CLOSE_TOO_MUCH, reason: tooMuchWords(wait) }
      at.principal = principal
      waited()
      notePerson(id, person, 1)
      socket.once('close', () => notePerson(id, person, -1))
      return null
    }
  }
  return at
}

function upgrade(req: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer, ctx: RouteCtx, id: string, sheet?: string): void {
  const link = guestLink(ctx, id)
  if (!link) return refuseUpgrade(socket, 404, 'gone')
  // A project's link opens only a sheet its projection lists (its documents have no socket); any other link only its own item.
  let item: { doc: string } | { sheet: string }
  if ('project' in link.item) {
    const shown = ctx.projects().get(id)?.projection
    if (!sheet || !shown || !projectionLists(shown, 'sheets', sheet)) return refuseUpgrade(socket, 404, 'gone')
    item = { sheet }
  } else {
    if (sheet || 'resource' in link.item) return refuseUpgrade(socket, 404, 'gone')
    item = link.item
  }
  // A link holds a few sockets at a time, and none while it waits out what it overdrew (budget.ts). One that asks
  // who its guest is holds more, a few a person (`socketOf`), under the link's own ceiling.
  const gate = !!link.guest.gate
  const caller = callerOf(req)
  const full = gate
    ? sockets(id).people >= GATED.sockets || sockets(id).waiting >= GATED.waiting || (WAITING.get(`${id}|${caller}`) ?? 0) >= GATED.callerWaiting
    : (seen.get(id)?.open ?? 0) >= BUDGET.sockets
  if (full) return refuseUpgrade(socket, 429, 'too many pages are open on this link')
  if ((gate ? LINK_BYTES : DOC_BYTES).of(id).held() > 0) return refuseUpgrade(socket, 429, 'too much at once: wait a minute')
  noteSockets(id, 1)
  socket.once('close', () => noteSockets(id, -1))
  const at = socketOf(id, socket, gate ? { caller } : undefined)
  if ('sheet' in item) {
    // The sheet's own route, on the link's sheet: it checks the token, the link each second and every op,
    // and takes only a token of the link this address names.
    req.url = `/w/sheet/${item.sheet}`
    ;(req as GuestBound).guestLink = id
    ;(req as GuestBound).guestEnter = at.enter
    return sheetRoute.upgrade!(req, socket, head, ctx, /.*/.exec(req.url)!)
  }
  const doc = item.doc
  ctx.wss.handleUpgrade(req, socket, head, (ws) => {
    const headers = new Headers()
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v)
    // The guest's editor says the document schema it knows in its socket's address: carried through, and nothing
    // else of the address (work-kit's schema gate; a guest that says none knows 0 and is refused a styled document).
    const known = knownSchema(new URL(req.url ?? '/', 'http://localhost').searchParams.get(SCHEMA_PARAM))
    // Every frame is read inside this socket's record: the service's verifier names the person there (serve.ts).
    at.close = (code, reason) => ws.close(code, reason)
    const accepted = guestSocket.run(at, () => ctx.collab.accept(ws, new Request(`http://localhost/w/doc/${encodeURIComponent(doc)}${known > 0 ? `?${SCHEMA_PARAM}=${known}` : ''}`, { headers }), { doc, link: id }))
    // The budget a frame is counted against: the link's one bucket; under a gate the person's own, and over every
    // person the link's ceiling. A frame sent before the token is read is nobody's yet: it counts against this
    // socket's own few bytes and nothing a person shares.
    let early = 0
    const spend = (n: number): number => {
      if (!gate) return DOC_BYTES.of(id).take(n)
      if (!at.principal) return (early += n) > GATED.waitBytes ? GATED.waitMs : 0
      const own = DOC_BYTES.of(at.principal).take(n)
      return own > 0 ? own : LINK_BYTES.of(id).take(n)
    }
    ws.on('message', (data: Buffer | ArrayBuffer | Buffer[]) => {
      const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data)
      const frame = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      // The link's budget, before the document sees the frame: one over it is not passed on, and the page is told how long to wait.
      const wait = spend(frame.byteLength)
      if (wait > 0) return ws.close(CLOSE_TOO_MUCH, tooMuchWords(wait))
      // A guest adds nothing to a document that is as large as a guest may make it; reading it, and the owner's own edits, go on.
      const adds = link.role === 'edit' && addsContent(frame)
      if (adds && docBytes(ctx, doc) > BUDGET.docBytes) return ws.close(CLOSE_FULL, 'the document is as large as a guest can make it')
      if (adds) noteWrote(id, at.principal ? guestOf(at.principal)?.person : undefined)
      guestSocket.run(at, () => accepted.message(frame))
    })
    ws.on('close', (code: number, reason: Buffer) => {
      accepted.close(code, reason.toString())
      ctx.docLeft(doc)
      // What an edit link's guest wrote is a version of its own (M19's `guest-end`); nothing written cuts nothing.
      // A file's document is cut by its file: the name alone opens no file (work-kit `fileFits`).
      const file = link.guest?.file ? { file: { path: link.guest.file.path } } : undefined
      if (link.role === 'edit' && cutDue(`${doc}|${id}`)) void ctx.history.cut(doc, 'guest-end', file).catch((err: Error) => ctx.log(`[guests] ${doc}: the guest-end version was not cut: ${err.message}`))
    })
    ws.on('error', () => ws.terminate())
  })
}

export const guestsRoute: PublicRoute = {
  name: 'guest links',
  milestone: 31,
  match: /^\/g(\/.*)?$/,
  async http(req, res, ctx) {
    if (!LIMITS.requests.take(callerOf(req))) return json(res, 429, { error: 'Too many requests from here. Try again in a minute.' })
    const path = new URL(req.url ?? '/', 'http://service').pathname
    const other = elsewhere(req, ctx)
    if (PAGE.test(path)) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'read only')
      if (other) return sendOn(res, other, path)
      return sendPage(req, res, ctx)
    }
    // Where a provider sends the browser back: the page itself, which reads what it stashed. Served only while some
    // link offers a sign-in: until he sets one, there is no such address.
    if (path === SIGNIN_CALLBACK) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'read only')
      if (other) return sendText(res, 404, 'not found')
      if (!ctx.settled()) return json(res, 503, STARTING)
      for (const l of ctx.links().values()) if ((l as GuestServiceLink).guest?.signin) return sendPage(req, res, ctx)
      return sendText(res, 404, 'not found')
    }
    const s = other ? null : SIGNIN.exec(path)
    if (s) {
      if (req.method !== 'POST') return sendText(res, 405, 'POST only')
      if (!ctx.settled()) return json(res, 503, STARTING)
      const from = req.headers.origin
      if (typeof from === 'string' && from !== 'null' && hostOf(from) !== req.headers.host) return json(res, 403, { error: 'refused' })
      return signin(req, res, ctx, s[1]!, s[2] as 'start' | 'finish')
    }
    const c = other ? null : CODE.exec(path)
    if (c) {
      if (req.method !== 'POST') return sendText(res, 405, 'POST only')
      if (!ctx.settled()) return json(res, 503, STARTING)
      const from = req.headers.origin
      if (typeof from === 'string' && from !== 'null' && hostOf(from) !== req.headers.host) return json(res, 403, { error: 'refused' })
      return code(req, res, ctx, c[1], (c[2] ?? '') as '' | '/check' | '/state')
    }
    const f = other ? null : FACE.exec(path)
    if (f) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'read only')
      if (!ctx.settled()) return json(res, 503, STARTING)
      return face(res, ctx, f[1]!, f[2]!, req.method === 'HEAD')
    }
    const m = ACTION.exec(path)
    if (!m || other) return sendText(res, 404, 'not found')
    const [, id, what] = m as unknown as [string, string, 'open' | 'item' | 'threads' | 'comment' | 'download']
    if (what === 'threads' ? req.method !== 'GET' : req.method !== 'POST') return sendText(res, 405, what === 'threads' ? 'GET only' : 'POST only')
    if (!ctx.settled()) return json(res, 503, STARTING)
    // A body from a page of another origin is refused: the guest's page is this origin's.
    const origin = req.headers.origin
    if (what !== 'threads' && typeof origin === 'string' && origin !== 'null' && hostOf(origin) !== req.headers.host) return json(res, 403, { error: 'refused' })
    if (what === 'open') return open(req, res, ctx, id)
    if (what === 'item') return item(req, res, ctx, id)
    if (what === 'threads') return threads(req, res, ctx, id)
    if (what === 'download') return download(req, res, ctx, id)
    return comment(req, res, ctx, id)
  },
  upgrade(req, socket, head, ctx) {
    const path = (req.url ?? '').split('?')[0]
    const m = SOCKET.exec(path)
    if (!m || elsewhere(req, ctx)) return refuseUpgrade(socket, 404, 'not found')
    if (!LIMITS.requests.take(callerOf(req))) return refuseUpgrade(socket, 503, 'too many requests')
    if (!ctx.settled()) return refuseUpgrade(socket, 503, 'starting')
    upgrade(req, socket, head, ctx, m[1]!, m[2])
  }
}
