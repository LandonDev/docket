import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { ownerLinkKey } from './linkDefaults'
import type { Duplex } from 'node:stream'
import { hostLabel } from '../../hostLabel'
import { WebSocketServer, type WebSocket } from 'ws'
import { remoteDeflateOptions } from '../wire'
import { currentLag } from '../stalls'
import { refusedTicketCounts, ticketServerTiming } from './windowTicket'
import { ZodError } from 'zod'
import { CONTRACT_VERSION, allows, type Principal } from '@shared/capabilities'
import { NewClientSchema, NewPairingSchema, PairBodySchema } from '@shared/contract-remote'
import type { Store } from '../db'
import type { BuildFacts } from '@shared/deployDrift'
import { RELAY_HOST_QUERY, type HostPresence } from '@shared/contract-relay'
import { VIDEO_PATH } from '@shared/contract-video'
import { SERVER_STREAM_PATH } from '@shared/servers/wire'
import { VIDEO_PUBLISH_PATH } from '@shared/contract-videopublish'
import { FAREWELL_CLOSE, KIND_CHANGED_CLOSE } from '@shared/contract-devices'
import { laneRefusedTo } from '@shared/computerKind'
import { refuseVideoUpgrade, type VideoSockets } from '../video/sockets'
import type { ServerStreams } from '../servers/streams'
import { COOKIE_NAME, RemoteAuth, RemoteAuthError, SESSION_TTL_MS, type Verified } from './auth'
import { isTempCodeBrowserHost, readLocalTempCodeOrigins } from './tempcodeOrigins'
import { originAliases } from '@shared/publicHosts'
import { pairingOrigin, readRemoteSettings, writeRemoteSettings } from './handlers'
import { SetupError, type SetupPairings } from '../devices/setupPairings'
import { SetupClaimBodySchema, SetupCodeBodySchema } from '@shared/devices/setupLink'
import { resumeAskOf, type ResumeAsk } from '@shared/resumeAsk'

/**
 * The fixed loopback port behind the Cloudflare tunnel (plan 5jtfkIC45Cbr).
 * TLS ends at Cloudflare; everything here is plain http on 127.0.0.1, and
 * the proxy's `CF-Connecting-IP` / `X-Forwarded-Proto` are believed only
 * because the socket itself is loopback. The route table is the plan's:
 * hello and pairing are public, tickets take a bearer key, management
 * takes admin, the WebSocket upgrade takes a ticket or the session cookie,
 * and `/ui`, `/pair`, `/asset/*` go to the ui handler (ui.ts).
 */

/** TEMP_CODE_REMOTE_TRACE=1: one log line per request on top of the auth decisions. */
const TRACE = process.env.TEMP_CODE_REMOTE_TRACE === '1'
const MAX_BODY = 1024 * 1024
const PING_MS = 30_000
const MISSED_PONGS = 2

const log = (line: string): void => console.log(`[remote] ${line}`)

export interface RequestContext {
  req: IncomingMessage
  res: ServerResponse
  /** Path without the query. */
  path: string
  query: URLSearchParams
  /** The caller as the proxy reports it, else the socket's address. */
  ip: string
  /** `https` when the proxy says so, else `http`. */
  proto: 'http' | 'https'
  host: string
  /** `<proto>://<host>`: what a same-site Origin header must equal. */
  origin: string
  /** The cookie or bearer principal, resolved once per request. A bad credential throws 401. */
  principal: () => Promise<Verified | null>
  /** Set-Cookie for a session value (or clear it with null). */
  setCookie: (value: string | null) => void
}

/** The ui handler's contract (ui.ts): true when it answered the request. */
export type UiHandler = (ctx: RequestContext) => Promise<boolean>

export interface RemoteListenerOptions {
  /** 0 asks for an ephemeral port (tests). */
  port: number
  auth: RemoteAuth
  store: Store
  environmentId: string
  version: string
  /** What this host runs (buildInfo.ts); answered with the version to a caller the host knows. */
  build?: BuildFacts
  /**
   * A socket for this host, or with `host` a relayed lane to that host (remote/relay.ts attachRelayed).
   * Only origin-free ticket upgrades can carry main-process endpoint announcements. `resume`: the thread the
   * window's dial named (src/shared/resumeAsk.ts), never on a relayed lane.
   */
  attach: (ws: WebSocket, principal: Principal & { kind: 'remote' }, host?: string, peerSocket?: boolean, resume?: ResumeAsk | null) => void
  /** A pairing just made a key for one of his own desktops (a client key with admin, not a phone's, no given computer's): F-default-allow.md row 4. */
  ownerPaired?: () => void
  /** Whether `host` is registered with the relay offer right now; a `?host=` upgrade for one that is not answers 503. */
  relayOnline?: (envId: string) => boolean
  /** Live video's own sockets (video/sockets.ts): `/video/<stream>?ticket=…`, ahead of the `/ws` check. */
  video?: Pick<VideoSockets, 'upgrade'>
  /** A machine of his publishing a window's video to this host (video/published.ts): `/video-publish/<id>?ticket=…`. */
  videoPublish?: { upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): 400 | 401 | 403 | 404 | null }
  /** A server terminal's or file's own socket (servers/streams.ts): `/server-stream/<stream>?ticket=…`. */
  serverStreams?: Pick<ServerStreams, 'upgrade'>
  /** The relayed hosts with their presence, for `/api/hello` to a caller the host knows. */
  hosts?: () => HostPresence[]
  /** The last owner routes peers acknowledged, or undefined while a move is pending. */
  browserEndpoints?: () => import('@shared/browserEndpoints').BrowserEndpoints | undefined
  ui?: UiHandler
  /** The MCP endpoint (mcp.ts): answers `/mcp` for bot keys. */
  mcp?: UiHandler
  /**
   * `POST /api/farewell` (devices/farewell.ts): the one route a key in
   * farewell reaches, with its bearer key; the body is the handler's to
   * check. Absent, the route is a 404.
   */
  farewell?: (principal: Principal & { kind: 'remote' }, body: unknown) => unknown
  /**
   * The setup link's routes (devices/setupPairings.ts): `/api/setup/peek`,
   * `/challenge` and `/claim` take the code in the body and no credential;
   * `/status` takes the pending key's bearer. Absent, they are 404s.
   */
  setup?: Pick<SetupPairings, 'peek' | 'challenge' | 'claim' | 'status'>
}

/**
 * `GET /setup`: a browser that opens a setup link reads this and runs
 * nothing, so the fragment (the secret) is never read by a page of ours.
 */
export const SETUP_PAGE = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Docket</title><p style="font:16px system-ui;margin:3em auto;max-width:28em">Paste this link into Docket on the computer you are setting up.</p>'
const SETUP_PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff'
}

export interface RemoteListener {
  /** The bound port; 0 when the listener failed to bind. */
  port: number
  error: string | null
  /** Live contract sockets, by key id. */
  sockets: Map<string, Set<WebSocket>>
  closeBrowserSockets: () => void
  close: () => Promise<void>
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly headers: Record<string, string> = {}
  ) {
    super(message)
  }
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const isLoopbackHost = (host: string): boolean => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name]
  return Array.isArray(value) ? value[0] : value
}

/** The parts of a request every route reads, with the proxy headers trusted only from loopback. */
export function describeRequest(req: IncomingMessage, fallbackPort: number): Omit<RequestContext, 'res' | 'principal' | 'setCookie'> {
  const url = new URL(req.url ?? '/', 'http://x')
  const fromLoopback = LOOPBACK.has(req.socket.remoteAddress ?? '')
  const cfIp = fromLoopback ? header(req, 'cf-connecting-ip') : undefined
  const forwardedProto = fromLoopback ? header(req, 'x-forwarded-proto') : undefined
  const host = header(req, 'host') || `127.0.0.1:${fallbackPort}`
  const proto: 'http' | 'https' = forwardedProto?.split(',')[0].trim() === 'https' ? 'https' : 'http'
  return {
    req,
    path: url.pathname,
    query: url.searchParams,
    ip: cfIp?.trim() || req.socket.remoteAddress || 'unknown',
    proto,
    host,
    origin: `${proto}://${host}`
  }
}

export function sessionCookie(value: string | null, secure: boolean): string {
  const base = `${COOKIE_NAME}=${value ?? ''}; Path=/; HttpOnly; SameSite=Lax`
  const age = value === null ? 'Max-Age=0' : `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
  return `${base}; ${age}${secure ? '; Secure' : ''}`
}

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store', ...headers })
  res.end(text)
}

/** A bare 404: nothing that names the app. */
export function notFound(res: ServerResponse): void {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': 9 })
  res.end('not found')
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(new HttpError(413, 'body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      if (!text.trim()) return resolve({})
      try {
        resolve(JSON.parse(text))
      } catch {
        reject(new HttpError(400, 'body is not JSON'))
      }
    })
    req.on('error', reject)
  })
}

export async function startRemoteListener(options: RemoteListenerOptions): Promise<RemoteListener> {
  const { auth, store, attach } = options
  const sockets = new Map<string, Set<WebSocket>>()
  const browserSockets = new Set<WebSocket>()
  const closeBrowserSockets = (): void => {
    for (const ws of browserSockets) ws.terminate()
    browserSockets.clear()
  }
  // Every socket here is a remote client: permessage-deflate as wire.ts
  // sizes it, and attach() gives the principal the remote profile.
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: remoteDeflateOptions() })
  let boundPort = 0
  const browserHostStatus = (ctx: Pick<RequestContext, 'req' | 'host' | 'proto'>): 403 | 503 | null => {
    const endpoints = options.browserEndpoints
      ? options.browserEndpoints()
      : readLocalTempCodeOrigins(store, options.port, boundPort)
    if (!endpoints) return 503
    return header(ctx.req, 'host') !== undefined && isTempCodeBrowserHost(ctx.host, ctx.proto, endpoints) ? null : 403
  }

  /** The proxy's view of this host, remembered for pairing links. Taught
   *  only by an admin's own authenticated request (R2 L1): the Host of an
   *  unauthenticated loopback request is anyone's to choose. The other public
   *  name of the one learned (src/shared/publicHosts.ts) teaches nothing, so
   *  links keep the name they carry. */
  const learnOrigin = (ctx: Pick<RequestContext, 'host' | 'origin' | 'req'>): void => {
    if (!LOOPBACK.has(ctx.req.socket.remoteAddress ?? '') || isLoopbackHost(ctx.host)) return
    if (!header(ctx.req, 'x-forwarded-proto')) return
    const learned = readRemoteSettings(store).learnedOrigin
    if (learned !== null && originAliases(learned).includes(ctx.origin)) return
    writeRemoteSettings(store, { learnedOrigin: ctx.origin })
  }

  const refuseLimited = (ctx: Pick<RequestContext, 'ip'>): void => {
    const wait = auth.retryAfter(ctx.ip)
    if (wait > 0) throw new HttpError(429, 'too many failed attempts', { 'Retry-After': String(wait) })
  }

  /** The caller must be same-site when it rides on the ambient cookie. */
  const checkOrigin = (ctx: RequestContext, verified: Verified | null): void => {
    if (!verified?.session) return
    const origin = header(ctx.req, 'origin')
    if (origin !== undefined && origin !== ctx.origin) throw new HttpError(403, 'cross-site request refused')
  }

  const requireClient = (verified: Verified | null): Verified => {
    if (!verified) throw new HttpError(401, 'credential required')
    if (verified.principal.audience !== 'client') throw new HttpError(403, 'mcp keys use /mcp')
    return verified
  }
  const requireAdmin = async (ctx: RequestContext): Promise<Verified> => {
    refuseLimited(ctx)
    const verified = requireClient(await ctx.principal())
    if (ctx.req.method !== 'GET') checkOrigin(ctx, verified)
    if (!allows(verified.principal.caps, 'admin')) throw new HttpError(403, 'admin required')
    return verified
  }

  const route = async (ctx: RequestContext): Promise<void> => {
    const { req, res, path } = ctx
    const method = req.method ?? 'GET'
    if (path === '/healthz' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Length': 2, 'Cache-Control': 'no-store' })
      return void res.end('ok')
    }
    if (path === '/api/hello' && method === 'GET') {
      let verified: Verified | null = null
      try {
        verified = await ctx.principal()
      } catch {
        /* a bad credential still gets the public answer */
      }
      const p = verified?.principal
      // The hostname, version and build are for a caller the host knows (R2 L2).
      return json(res, 200, {
        environmentId: options.environmentId,
        contract: CONTRACT_VERSION,
        ...(p
          ? {
              name: hostLabel(),
              version: options.version,
              ...(options.build ? { build: options.build } : {}),
              key: { id: p.keyId, name: p.name, caps: p.caps, audience: p.audience },
              ...(options.hosts ? { hosts: options.hosts() } : {})
            }
          : {})
      })
    }
    if (path === '/api/pair' && method === 'POST') {
      refuseLimited(ctx)
      const body = PairBodySchema.parse(await readJson(req))
      let out
      try {
        out = await auth.exchange(body.code, { ...body, userAgent: header(req, 'user-agent') ?? null })
      } catch (err) {
        if (err instanceof RemoteAuthError && err.status === 401) auth.recordFailure(ctx.ip)
        throw err
      }
      if (out.kind === 'key') {
        log(`pair: key ${out.key.id} (${out.key.name}, ${out.key.caps.join(',')}) issued to ${ctx.ip}`)
        if (out.key.audience === 'client' && body.client !== 'phone' && ownerLinkKey(out.key.caps)) options.ownerPaired?.()
        return json(res, 200, { key: out.token, keyId: out.key.id, name: out.key.name, caps: out.key.caps, audience: out.key.audience, environmentId: options.environmentId })
      }
      log(`pair: session ${out.session.id} on key ${out.key.id} (${out.key.name}) for ${ctx.ip}`)
      ctx.setCookie(out.cookie)
      return json(res, 200, { caps: out.session.caps, environmentId: options.environmentId })
    }
    if (path === '/api/ticket' && method === 'POST') {
      const started = performance.now()
      refuseLimited(ctx)
      const verified = requireClient(await ctx.principal())
      if (verified.session) throw new HttpError(400, 'tickets are for bearer keys; the cookie upgrades /ws directly')
      // The asker's `ticket` line splits the box's own time and its loop's worst lag from the tunnel's.
      return json(res, 200, auth.mintTicket(verified.principal), { 'Server-Timing': ticketServerTiming(performance.now() - started, currentLag().maxMs) })
    }
    if (path === '/api/logout' && method === 'POST') {
      const verified = await ctx.principal()
      checkOrigin(ctx, verified)
      if (verified?.session) auth.revokeSession(verified.session.id)
      ctx.setCookie(null)
      return json(res, 200, { ok: true })
    }
    if (path.startsWith('/api/keys')) {
      const verified = await requireAdmin(ctx)
      const id = path.slice('/api/keys/'.length)
      if (path === '/api/keys' && method === 'GET') return json(res, 200, auth.listKeys())
      if (path === '/api/keys' && method === 'POST') {
        const body = NewClientSchema.parse(await readJson(req))
        const created = await auth.createKey({ ...body, createdBy: verified.principal.keyId, ceiling: verified.principal.caps })
        log(`key ${created.key.id} (${body.name}, ${created.key.caps.join(',')}) created by ${verified.principal.keyId}`)
        return json(res, 200, created)
      }
      if (id && method === 'DELETE') {
        const ok = auth.revokeByOwner(id)
        if (ok) log(`key ${id} revoked by ${verified.principal.keyId}`)
        return json(res, ok ? 200 : 404, { ok })
      }
    }
    if (path.startsWith('/api/pairings')) {
      const verified = await requireAdmin(ctx)
      const id = path.slice('/api/pairings/'.length)
      if (path === '/api/pairings' && method === 'GET') return json(res, 200, auth.listPairings())
      if (path === '/api/pairings' && method === 'POST') {
        const { ttlMinutes, setup, ...body } = NewPairingSchema.parse(await readJson(req))
        if (setup) throw new HttpError(400, 'a setup link is made over the giver\'s link')
        const { pairing, code } = auth.createPairing({ ...body, createdBy: verified.principal.keyId, ceiling: verified.principal.caps, ttlMs: ttlMinutes ? ttlMinutes * 60_000 : undefined })
        const origin = pairingOrigin(readRemoteSettings(store), boundPort)
        return json(res, 200, { pairing, code, url: `${origin}/pair#${code}`, expiresAt: pairing.expiresAt })
      }
      if (id && method === 'DELETE') return json(res, 200, { ok: auth.revokePairing(id) })
    }
    if (path.startsWith('/api/sessions')) {
      await requireAdmin(ctx)
      const id = path.slice('/api/sessions/'.length)
      if (path === '/api/sessions' && method === 'GET') return json(res, 200, auth.listSessions())
      if (id && method === 'DELETE') return json(res, 200, { ok: auth.revokeSession(id) })
    }
    if (path === '/api/farewell' && method === 'POST' && options.farewell) {
      refuseLimited(ctx)
      const verified = requireClient(await ctx.principal())
      if (verified.session) throw new HttpError(400, 'farewell is for bearer keys')
      return json(res, 200, await options.farewell(verified.principal, await readJson(req)))
    }
    if (path === '/setup' && method === 'GET') {
      res.writeHead(200, { ...SETUP_PAGE_HEADERS, 'Content-Length': Buffer.byteLength(SETUP_PAGE) })
      return void res.end(SETUP_PAGE)
    }
    if (path.startsWith('/api/setup/') && method === 'POST' && options.setup) {
      refuseLimited(ctx)
      const setup = options.setup
      const body = await readJson(req)
      if (path === '/api/setup/peek') return json(res, 200, setup.peek(SetupCodeBodySchema.parse(body), ctx.ip))
      if (path === '/api/setup/challenge') return json(res, 200, setup.challenge(SetupCodeBodySchema.parse(body), ctx.ip))
      if (path === '/api/setup/claim') return json(res, 200, await setup.claim(SetupClaimBodySchema.parse(body), ctx.ip))
      if (path === '/api/setup/status') {
        const verified = requireClient(await ctx.principal())
        // The pending key asks until Allow; once activated, the same key (now a device key) reads 'active'.
        if (!verified.principal.caps.includes('pending') && !verified.principal.caps.includes('device')) throw new HttpError(403, 'status is for a setup link\'s key')
        return json(res, 200, setup.status(verified.principal))
      }
    }
    if (path === '/mcp' && options.mcp) return void (await options.mcp(ctx))
    if (path === '/ui' || path.startsWith('/ui/')) {
      const status = browserHostStatus(ctx)
      if (status) throw new HttpError(status, status === 503 ? 'browser routes are being shared with linked computers' : 'browser host refused')
    }
    if (options.ui && (await options.ui(ctx))) return
    notFound(res)
  }

  const server = createServer((req, res) => {
    const base = describeRequest(req, boundPort)
    let verified: Promise<Verified | null> | null = null
    const ctx: RequestContext = {
      ...base,
      res,
      principal: () =>
        (verified ??= auth
          .principalFor({ authorization: header(req, 'authorization'), cookie: header(req, 'cookie') }, base.ip)
          .then((v) => {
            // A key in farewell (devices/farewell.ts) reaches only its farewell route.
            if (v && auth.inFarewell(v.principal.keyId) && base.path !== '/api/farewell') throw new HttpError(403, 'farewell: this key reaches only /api/farewell')
            // A setup link's pending key (devices/setupPairings.ts) reaches /api/setup/* alone until Allow.
            if (v && v.principal.caps.includes('pending') && !base.path.startsWith('/api/setup/')) throw new HttpError(403, 'a pending key reaches only /api/setup/*')
            if (v && !v.session && v.principal.audience === 'client' && allows(v.principal.caps, 'admin')) learnOrigin(ctx)
            return v
          })),
      setCookie: (value) => res.setHeader('Set-Cookie', sessionCookie(value, base.proto === 'https'))
    }
    if (TRACE) log(`${req.method} ${base.path} from ${base.ip} (${base.origin})`)
    void route(ctx)
      .then(async () => {
        // A cookie that slid past its daily mark goes back out renewed.
        const v = verified ? await verified.catch(() => null) : null
        if (v?.session?.renewed && !res.headersSent) ctx.setCookie(header(req, 'cookie')!.match(new RegExp(`${COOKIE_NAME}=([^;]+)`))?.[1] ?? null)
      })
      .catch((err: unknown) => {
        if (res.headersSent) return res.end()
        if (err instanceof SetupError) {
          if (err.status === 403 || err.status === 404) log(`${err.status} ${req.method} ${base.path} from ${base.ip}: ${err.message}`)
          return json(res, err.status, { error: err.message, ...err.extra }, err.status === 429 ? { 'Retry-After': String(err.extra.retryAfter ?? 60) } : {})
        }
        if (err instanceof HttpError) {
          if (err.status === 401 || err.status === 429) log(`${err.status} ${req.method} ${base.path} from ${base.ip}: ${err.message}`)
          return json(res, err.status, { error: err.message }, err.headers)
        }
        if (err instanceof RemoteAuthError) {
          if (err.status === 401) log(`401 ${req.method} ${base.path} from ${base.ip}: ${err.message}`)
          return json(res, err.status, { error: err.message })
        }
        if (err instanceof ZodError) return json(res, 400, { error: `bad request: ${err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}` })
        console.error('[remote] request failed', err)
        json(res, 500, { error: err instanceof Error ? err.message : 'internal error' })
      })
  })

  const refuseUpgrade = (socket: Duplex, status: number, text: string): void => {
    socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
    socket.destroy()
  }

  server.on('upgrade', (req, socket, head) => {
    const base = describeRequest(req, boundPort)
    void (async () => {
      // A live video stream's own socket: its single-use stream ticket is the whole credential.
      if (options.video && base.path.startsWith(VIDEO_PATH)) {
        if (auth.retryAfter(base.ip) > 0) return refuseVideoUpgrade(socket, 429)
        const refused = options.video.upgrade(req, socket, head, 'remote')
        if (refused === null) return
        if (refused === 401) auth.recordFailure(base.ip)
        log(`video upgrade refused from ${base.ip}: ${refused}`)
        return refuseVideoUpgrade(socket, refused)
      }
      // A machine of his dialing in to publish a stream this host asked it for: the ticket the ask carried is the whole credential.
      if (options.videoPublish && base.path.startsWith(VIDEO_PUBLISH_PATH)) {
        if (auth.retryAfter(base.ip) > 0) return refuseVideoUpgrade(socket, 429)
        const refused = options.videoPublish.upgrade(req, socket, head)
        if (refused === null) return
        if (refused === 401) auth.recordFailure(base.ip)
        log(`video publish refused from ${base.ip}: ${refused}`)
        return refuseVideoUpgrade(socket, refused)
      }
      // A server stream's own socket, as live video's is: its single-use ticket is the whole credential.
      if (options.serverStreams && base.path.startsWith(SERVER_STREAM_PATH)) {
        if (auth.retryAfter(base.ip) > 0) return refuseVideoUpgrade(socket, 429)
        const refused = options.serverStreams.upgrade(req, socket, head, 'remote')
        if (refused === null) return
        if (refused === 401) auth.recordFailure(base.ip)
        log(`server stream upgrade refused from ${base.ip}: ${refused}`)
        return refuseVideoUpgrade(socket, refused)
      }
      if (base.path !== '/ws') return refuseUpgrade(socket, 404, 'Not Found')
      if (auth.retryAfter(base.ip) > 0) return refuseUpgrade(socket, 429, 'Too Many Requests')
      let principal: (Principal & { kind: 'remote' }) | null = null
      const ticket = base.query.get('ticket')
      // Browser sockets use the session cookie; origin-bearing ticket requests are browser traffic too.
      let browser = !ticket || header(req, 'origin') !== undefined
      const browserStatus = browser ? browserHostStatus(base) : null
      if (browserStatus) return refuseUpgrade(socket, browserStatus, browserStatus === 503 ? 'Service Unavailable' : 'Forbidden')
      if (ticket) {
        principal = auth.consumeTicket(ticket)
        if (!principal) {
          if (refusedTicketCounts(ticket, base.query)) auth.recordFailure(base.ip)
        }
        // A ticket a socket minted (`remote.ticket`) opens a window's socket, Origin or not: never more than the asker had.
        else if (principal.windowTicket) browser = true
      } else {
        let verified: Verified | null = null
        try {
          verified = await auth.principalFor({ cookie: header(req, 'cookie') }, base.ip)
        } catch {
          verified = null
        }
        if (verified?.session) {
          const origin = header(req, 'origin')
          if (origin !== undefined && origin !== base.origin) {
            log(`upgrade refused from ${base.ip}: origin ${origin} is not ${base.origin}`)
            return refuseUpgrade(socket, 403, 'Forbidden')
          }
          principal = verified.principal
        }
      }
      if (!principal) {
        log(`upgrade refused from ${base.ip}: no valid ticket or session`)
        return refuseUpgrade(socket, 401, 'Unauthorized')
      }
      if (principal.audience !== 'client' || principal.caps.includes('pending')) return refuseUpgrade(socket, 403, 'Forbidden')
      if (auth.inFarewell(principal.keyId)) {
        log(`upgrade refused from ${base.ip}: key ${principal.keyId} is in farewell`)
        return refuseUpgrade(socket, 403, 'Forbidden')
      }
      // A relayed lane (remote/relay.ts): the host must be registered with the relay offer right now.
      const host = base.query.get(RELAY_HOST_QUERY) || undefined
      // A device key's relayed lane skips the box's per-socket proof: only a ticket its proved socket minted opens one.
      if (host && principal.caps.includes('device') && !principal.provedEnv) {
        log(`upgrade refused from ${base.ip}: key ${principal.keyId} opens a relayed lane only with a proved ticket`)
        return refuseUpgrade(socket, 403, 'Forbidden')
      }
      // A given or managed computer's window sees only itself and the box (several-computers.md "A window sees every computer").
      if (host && laneRefusedTo(principal.caps)) {
        log(`upgrade refused from ${base.ip}: key ${principal.keyId} is a given computer's and opens no lane to another`)
        return refuseUpgrade(socket, 403, 'Forbidden')
      }
      if (host && !options.relayOnline?.(host)) {
        log(`upgrade refused from ${base.ip}: host ${host} is not reachable from here`)
        return refuseUpgrade(socket, 503, 'Host Unreachable')
      }
      // Cookie verification awaited, so check again before admitting a browser.
      const currentStatus = browser ? browserHostStatus(base) : null
      if (currentStatus) return refuseUpgrade(socket, currentStatus, currentStatus === 503 ? 'Service Unavailable' : 'Forbidden')
      wss.handleUpgrade(req, socket, head, (ws) => {
        const keyId = principal.keyId
        let set = sockets.get(keyId)
        if (!set) sockets.set(keyId, (set = new Set()))
        set.add(ws)
        if (browser) browserSockets.add(ws)
        let missed = 0
        ws.on('pong', () => (missed = 0))
        const timer = setInterval(() => {
          if (missed >= MISSED_PONGS) return ws.terminate()
          missed++
          ws.ping()
        }, PING_MS)
        ws.on('close', () => {
          clearInterval(timer)
          set.delete(ws)
          browserSockets.delete(ws)
          if (set.size === 0) sockets.delete(keyId)
          log(`socket closed: key ${keyId} (${principal.name})`)
        })
        log(`socket open: key ${keyId} (${principal.name}, ${principal.caps.join(',')}) from ${base.ip}${host ? ` to ${host}` : ''}`)
        attach(ws, principal, host, Boolean(ticket && header(req, 'origin') === undefined && !principal.windowTicket), host ? null : resumeAskOf(base.query))
      })
    })().catch((err) => {
      console.error('[remote] upgrade failed', err)
      refuseUpgrade(socket, 500, 'Internal Server Error')
    })
  })

  const offRevoke = auth.onRevoke((keyId) => {
    for (const ws of sockets.get(keyId) ?? []) ws.close(4001, 'key revoked')
  })
  // Its computer's kind moved (`own` on or off): the sockets open again and hold what the box now says.
  const offCaps = auth.onCapsChanged((keyId) => {
    for (const ws of sockets.get(keyId) ?? []) ws.close(KIND_CHANGED_CLOSE, 'kind changed')
  })
  // Not 4001: a computer in farewell retries, and finds its way to /api/farewell.
  const offFarewell = auth.onFarewell((keyId) => {
    for (const ws of sockets.get(keyId) ?? []) ws.close(FAREWELL_CLOSE, 'farewell')
  })
  const sweep = setInterval(() => auth.sweep(), 60_000)
  sweep.unref()

  const close = async (): Promise<void> => {
    offRevoke()
    offCaps()
    offFarewell()
    clearInterval(sweep)
    for (const set of sockets.values()) for (const ws of set) ws.terminate()
    sockets.clear()
    browserSockets.clear()
    if (boundPort === 0) return
    await new Promise<void>((ok) => server.close(() => ok()))
    server.closeAllConnections?.()
  }

  server.requestTimeout = 0
  server.headersTimeout = 0
  server.setTimeout(0)
  try {
    await new Promise<void>((ok, bad) => {
      server.once('error', bad)
      server.listen(options.port, '127.0.0.1', ok)
    })
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    const error = code === 'EADDRINUSE' ? `port ${options.port} is in use` : (err as Error).message
    log(`not listening: ${error}`)
    return { port: 0, error, sockets, closeBrowserSockets, close }
  }
  const address = server.address()
  boundPort = typeof address === 'object' && address ? address.port : 0
  log(`listening on 127.0.0.1:${boundPort}`)
  return { port: boundPort, error: null, sockets, closeBrowserSockets, close }
}
