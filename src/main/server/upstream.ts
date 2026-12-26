import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { subscribe } from 'node:diagnostics_channel'
import type { ClientHttp2Stream } from 'node:http2'
import { Pool, fetch as undiciFetch, type Dispatcher } from 'undici'
import { GzipBodies } from './gzipBodies'
import { longUpload, type ChromiumRequest } from './longUpload'

/**
 * The gateway's upstream connections. aliax-core's `forward` calls one
 * configured fetch for every request it sends on; this module is that fetch.
 *
 * Two paths:
 *   - api.anthropic.com (and the fake provider standing in for it) rides a
 *     keep-alive pool per (origin, account): undici's Pool with HTTP/2 when
 *     the provider negotiates it, a bounded socket count, and a free-socket
 *     TTL kept under the provider's own idle close (the server's
 *     `keep-alive: timeout=` hint, when it sends one, caps ours). A pool
 *     is keyed by the Authorization header's digest, so one account's turns
 *     share sockets and a pre-connect for an account warms that account's
 *     sockets, nobody else's.
 *   - chatgpt.com stays on Electron's `net.fetch`: Cloudflare refuses Node's
 *     TLS there, and Chromium keeps its own pool (and `ses.preconnect`).
 *     A Codex turn's send of `LONG_UPLOAD_BYTES` and more goes by `net.request`,
 *     the same stack, which says how much of it has left (longUpload.ts).
 *
 * Every pooled request learns whether its socket had carried a request
 * before: undici publishes `undici:request:create` synchronously inside
 * `dispatch` (so the request object can be tied to the caller's trace
 * record) and `undici:client:sendHeaders` with the socket the bytes went
 * on. The gateway reads the record from `upstreamTrace` for its
 * TEMP_CODE_GATEWAY_TRACE line.
 */

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/** What one forwarded request learned about its connection. */
export interface UpstreamTrace {
  /** true: a socket that had carried a request before; false: a fresh connection; null: off the pools (Chromium's stack) or nothing sent yet. */
  reused: boolean | null
  /** TLS ALPN (`h2`, `http/1.1`), `http` for plain, null off the pools. */
  protocol: string | null
  /** The pool key the request rode (origin + account digest), null off the pools. */
  pool: string | null
  /** The request waited in the pool's queue for a busy socket (every socket of the cap was running). */
  queued: boolean
  /** The gateway's client hung up (gatewayCore.ts `handle`): aborted, it cancels the upstream fetch too. */
  hangup?: AbortSignal
  /** Gateway timing seams. A replay resets the first byte for its own answer. */
  dispatch?: () => void
  firstByteAt?: number
  /** The call and its last send, for the line in the log (modelCalls.ts). */
  model?: string | null
  sends?: number
  body?: number | null
  sent?: number | null
  gzip?: 'yes' | 'no' | 'refused'
  zipMs?: number | null
  sentAt?: number
  leftAt?: number
}

export const newTrace = (): UpstreamTrace => ({ reused: null, protocol: null, pool: null, queued: false })

/** Run `fn` with a trace record the upstream fetches inside it fill in. */
export const upstreamTrace = new AsyncLocalStorage<UpstreamTrace>()

export interface UpstreamOptions {
  /** Electron's `net.fetch`, for the origins Node's TLS cannot reach (chatgpt.com); Chromium pools those itself. */
  chromiumFetch: Fetch
  /** Electron's `net.request`, for a Codex turn's large sends (`LONG_UPLOAD_BYTES`); without it they go by `chromiumFetch` too. */
  chromiumRequest?: ChromiumRequest
  /** Electron's `ses.preconnect` for the same origins; nothing when absent. */
  chromiumPreconnect?: (origin: string) => void
  /** The URL as this instance reaches it (TEMP_CODE_FAKE_PROVIDERS swaps the origin). Identity by default. */
  rewrite?: (url: string) => string
  /** Which original origins ride the pools. Default: api.anthropic.com only. */
  pooled?: (origin: string) => boolean
  /** The bodies of pooled calls go as gzip (gzipBodies.ts). Off by default. */
  gzip?: boolean | GzipBodies
  /** Sockets per (origin, account) pool; a request past the cap waits for one. Default 32. */
  maxSockets?: number
  /** How long a free socket is kept. Default 90 s; the server's keep-alive hint lowers it. */
  freeSocketTtlMs?: number
  /** A pool untouched this long with nothing running is closed. Default 2 × TTL. */
  idlePoolMs?: number
  /** Least time between two pre-connects of one account. Default 60 s. */
  preconnectEveryMs?: number
  /** Time to response headers, from the last piece of the body that left (`inPieces`, `longUpload`) or, before any, from
   *  the send, the pool queue included. Default 60 s; a Codex turn's stream waits at least `CODEX_STREAM_HEADERS_MS`. */
  headersTimeoutMs?: number
  /** Longest gap between body chunks. Default 120 s; a Codex turn's stream is given at least `CODEX_STREAM_IDLE_MS`. */
  bodyIdleMs?: number
  /** Total request deadline, including the body. Default 10 min; a Codex turn's stream has none. */
  requestTimeoutMs?: number
  now?: () => number
}

/**
 * A Codex turn's stream (`POST …/codex/responses`) is held to looser
 * deadlines than any other request. A persistent GPT-6.3 Astra turn may run
 * for a day, and one sampling call may think in silence for minutes; Codex
 * has its own stream idle timeout (300 s) and reconnects by itself. A gateway
 * deadline shorter than Codex's cuts a healthy stream, and every cut costs
 * the whole request again and, after Codex's five tries, the turn. So such a
 * stream has no total deadline, and its header wait and body-idle deadline
 * are never shorter than these (a launch day queues requests for minutes
 * before the first byte). A stream that truly hangs ends on Codex's own
 * timeout, or on these.
 */
export const CODEX_STREAM_HEADERS_MS = 300_000
export const CODEX_STREAM_IDLE_MS = 300_000

/**
 * From this size, as sent, a Codex turn's body is watched on its way out, and the wait for headers starts again while it
 * leaves. A history full of pictures reaches 25 MB and more: on a slow line the 300 s ran out while it was still leaving,
 * and Codex sent it all again, up to 30 times.
 */
export const LONG_UPLOAD_BYTES = 4 * 1024 * 1024

/** Whether a request is a Codex turn's stream, by its path alone (the origin may be a stand-in). */
export function isCodexStream(url: string): boolean {
  try {
    return /\/codex\/responses\/?$/.test(new URL(url).pathname)
  } catch {
    return false
  }
}

export class UpstreamTimeout extends Error {
  constructor(public readonly stage: 'headers' | 'body' | 'total', public readonly timeoutMs: number) {
    super(`Upstream ${stage} timed out after ${timeoutMs} ms`)
    this.name = 'UpstreamTimeout'
  }
}

const envMs = (name: string, fallback: number): number => {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value > 0 ? value : fallback
}

/** Undici nests its timeout code under fetch's TypeError. Any other code goes into the words: `fetch failed` alone tells
 *  no log whether the connection never opened, was reset or was closed. */
function timeoutError(error: unknown, headersMs: number, bodyMs: number): unknown {
  const code = (error as { code?: string; cause?: { code?: string } } | null)?.cause?.code ?? (error as { code?: string } | null)?.code
  if (code === 'UND_ERR_HEADERS_TIMEOUT') return new UpstreamTimeout('headers', headersMs)
  if (code === 'UND_ERR_BODY_TIMEOUT') return new UpstreamTimeout('body', bodyMs)
  if (error instanceof TypeError && error.message === 'fetch failed') {
    // HTTP/2 has one code for every way a stream ends; the name in its words says which.
    const why = /NGHTTP2_\w+/.exec(String((error.cause as Error | undefined)?.message))?.[0] ?? code
    if (why) return new TypeError(`fetch failed (${why})`, { cause: error.cause })
  }
  return error
}

/** A request's body goes to its connection in pieces of this size: 37 at once, and `LOST_MAX`, come to less than the 10 MB
 *  (`maxSessionMemory`) Node's HTTP/2 session may hold. */
const PIECE_BYTES = 192 * 1024
/** A pool whose ended calls left this much behind gives way to another. */
const LOST_MAX = 2 * 1024 * 1024

/** One request's body on its way. `piece`: the bytes handed over that have not left; `left`: told as each piece has. */
interface Upload {
  signal: AbortSignal
  piece: number
  left: () => void
}
/** The request whose fetch is running. */
const uploading = new AsyncLocalStorage<Upload>()

/**
 * A body in pieces. Undici asks for the next only once the socket (or the HTTP/2 stream) has drained the last, so `left`
 * means the kernel has taken it: what is still in the kernel's own buffer is not seen.
 * Whole, a history of some MB was one write. On a slow line the wait for headers ran out while it was still leaving; and it
 * lay in Node's HTTP/2 session, which with over 10 MB in it resets every stream an answer arrives on: a tiny call beside it
 * read `fetch failed` (NGHTTP2_ENHANCE_YOUR_CALM), and the CLI sent its own history again. Nor does Node give back what a
 * call that ended early had not sent (`lose`): three histories cut at 60 s, and no answer came over that connection again.
 */
async function* inPieces(body: AsyncIterable<Uint8Array>, upload: Upload): AsyncGenerator<Uint8Array> {
  for await (const chunk of body)
    for (let at = 0; at < chunk.byteLength; at += PIECE_BYTES) {
      const piece = chunk.subarray(at, at + PIECE_BYTES)
      upload.piece = piece.byteLength
      yield piece
      // Asked on because the call was cut, not because the piece left: it stays in the count (`lose`).
      if (upload.signal.aborted) return
      upload.piece = 0
      upload.left()
    }
}

export type PreconnectOutcome =
  /** A connection was opened. */
  | 'opened'
  /** A free socket was already there; the probe refreshed its TTL. */
  | 'refreshed'
  /** This account pre-connected less than a minute ago. */
  | 'throttled'
  /** The origin is Chromium's; its preconnect was asked. */
  | 'chromium'
  | 'failed'

export interface PoolStatus {
  key: string
  origin: string
  connected: number
  free: number
  running: number
  /** ms since the pool last carried a request. */
  idleMs: number
}

const DEFAULT_POOLED = (origin: string): boolean => origin === 'https://api.anthropic.com'

/** Every provider origin a fake provider (TEMP_CODE_FAKE_PROVIDERS) stands in for; api.meta.ai is the Meta Model API. */
const PROVIDER_ORIGIN = /^https:\/\/(api\.anthropic\.com|platform\.claude\.com|claude\.ai|chatgpt\.com|auth\.openai\.com|cursor\.com|api\.meta\.ai)/

/** A provider URL as an instance reaches it: itself, or the fake provider's origin in its place. */
export const fakeProviderRewrite =
  (fake: string | null | undefined) =>
  (url: string): string =>
    fake ? url.replace(PROVIDER_ORIGIN, fake) : url

interface Entry {
  key: string
  origin: string
  pool: Pool
  dispatcher: Dispatcher
  lastUsed: number
  /** Bytes handed to the pool that had not left when their call ended (`lose`). */
  lost: number
  /** The pool that takes over, its connection on the way. */
  next?: Entry
}

/** The record the dispatch in flight belongs to, for the synchronous `request:create` window. */
let pending: UpstreamTrace | null = null
/** Whether the dispatch in flight made its request object (false: the pool queued it). */
let created = false
const records = new WeakMap<object, UpstreamTrace>()
/** Sockets that have carried at least one request. */
const used = new WeakSet<object>()
let subscribed = false

function subscribeOnce(): void {
  if (subscribed) return
  subscribed = true
  subscribe('undici:request:create', (message) => {
    const request = (message as { request?: object }).request
    if (!pending) return
    created = true
    if (request) records.set(request, pending)
  })
  subscribe('undici:client:sendHeaders', (message) => {
    const { request, socket } = message as { request?: object; socket?: { alpnProtocol?: string | false; encrypted?: boolean } }
    if (!request || !socket) return
    const record = records.get(request)
    if (!record) return
    record.reused = used.has(socket)
    record.protocol = socket.alpnProtocol || (socket.encrypted ? 'http/1.1' : 'http')
    used.add(socket)
  })
  // A server may refuse a call in full (a 401, a 429) and reset its stream while the body still waits. Node then closes the
  // stream but never destroys it, and what waited stays in memory until the connection goes.
  subscribe('http2.client.stream.created', (message) => {
    const { stream } = message as { stream: ClientHttp2Stream }
    stream.once('end', () => setImmediate(() => { if (stream.closed && !stream.destroyed) stream.destroy() }))
  })
}

/** A short digest of the Authorization header: the pool key's account part. Never the token. */
export function authKey(headers: RequestInit['headers'] | undefined): string {
  let authorization: string | null = null
  if (!headers) authorization = null
  else if (headers instanceof Headers) authorization = headers.get('authorization')
  else if (Array.isArray(headers)) authorization = headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1] ?? null
  else authorization = Object.entries(headers).find(([k]) => k.toLowerCase() === 'authorization')?.[1] ?? null
  if (!authorization) return 'anon'
  return createHash('sha256').update(authorization).digest('hex').slice(0, 12)
}

export class Upstream {
  private readonly pools = new Map<string, Entry>()
  private readonly lastPreconnect = new Map<string, number>()
  private sweeper: NodeJS.Timeout | null = null
  private readonly now: () => number
  private readonly rewrite: (url: string) => string
  private readonly pooled: (origin: string) => boolean
  private readonly maxSockets: number
  private readonly ttl: number
  private readonly idlePoolMs: number
  private readonly preconnectEveryMs: number
  private readonly requestTimeoutMs: number
  private readonly headersTimeoutMs: number
  private readonly bodyIdleMs: number
  private readonly gzip: GzipBodies | null

  constructor(private readonly options: UpstreamOptions) {
    this.now = options.now ?? Date.now
    this.rewrite = options.rewrite ?? ((u) => u)
    this.pooled = options.pooled ?? DEFAULT_POOLED
    this.maxSockets = options.maxSockets ?? 32
    this.ttl = options.freeSocketTtlMs ?? 90_000
    this.idlePoolMs = options.idlePoolMs ?? this.ttl * 2
    this.preconnectEveryMs = options.preconnectEveryMs ?? 60_000
    this.requestTimeoutMs = options.requestTimeoutMs ?? 600_000
    this.headersTimeoutMs = options.headersTimeoutMs ?? envMs('TEMP_CODE_UPSTREAM_HEADERS_MS', 60_000)
    this.bodyIdleMs = options.bodyIdleMs ?? envMs('TEMP_CODE_UPSTREAM_BODY_IDLE_MS', 120_000)
    this.gzip = options.gzip === true ? new GzipBodies() : options.gzip || null
    subscribeOnce()
  }

  /** The configured fetch aliax-core forwards through. */
  fetch: Fetch = (input, init) => {
    // The client behind the gateway's request gone, nothing reads the answer: cut it upstream as well.
    const hangup = upstreamTrace.getStore()?.hangup
    if (hangup) init = { ...init, signal: init?.signal ? AbortSignal.any([init.signal, hangup]) : hangup }
    const origin = originOf(input)
    const target = this.rewrite(input)
    if (!origin || !this.pooled(origin)) return this.withDeadlines(this.chromium(target, init?.body), target, init)
    // The pool is asked for at the send: another may have taken over while the body was made smaller.
    const trace = upstreamTrace.getStore()
    const askedAt = performance.now()
    let wentSmaller = false
    const go = (now: RequestInit | undefined): Promise<Response> => {
      if (trace) {
        const smaller = now?.body !== init?.body
        // A plain send after a smaller one: the encoding was refused.
        trace.gzip = smaller ? 'yes' : wentSmaller ? 'refused' : 'no'
        wentSmaller ||= smaller
        trace.zipMs = smaller ? performance.now() - askedAt : null
        trace.body = sizeOf(init?.body)
      }
      return this.send(this.entryFor(new URL(target).origin, authKey(now?.headers)), target, now)
    }
    return this.gzip ? this.gzip.send(init, go) : go(init)
  }

  /** Chromium's way for one call: `net.fetch`, or `net.request` for a Codex turn's large send (TEMP_CODE_LONG_UPLOADS=0: never). */
  private chromium(url: string, body: unknown): Fetch {
    const request = this.options.chromiumRequest
    if (!request || process.env.TEMP_CODE_LONG_UPLOADS === '0' || !(body instanceof Uint8Array) || body.byteLength < LONG_UPLOAD_BYTES || !isCodexStream(url)) return this.options.chromiumFetch
    return (input, init) => longUpload(request, input, { ...init, body }, uploading.getStore()!.left)
  }

  /**
   * Open a connection for `authorization` at `origin` (an original origin,
   * before any rewrite), or refresh the free one, so the next turn does not
   * pay the handshake. One per account per minute; a `GET /` is the probe
   * (api.anthropic.com answers 404 with 132 bytes in one round trip and the
   * socket stays; a HEAD would make undici drop the socket after it).
   */
  async preconnect(origin: string, authorization: string | null): Promise<PreconnectOutcome> {
    const target = this.rewrite(origin)
    const key = `${new URL(target).origin}|${authKey(authorization ? { authorization } : undefined)}`
    const last = this.lastPreconnect.get(key)
    const now = this.now()
    if (last !== undefined && now - last < this.preconnectEveryMs) return 'throttled'
    this.lastPreconnect.set(key, now)
    if (!this.pooled(origin)) {
      this.options.chromiumPreconnect?.(new URL(target).origin)
      return 'chromium'
    }
    const entry = this.entryFor(new URL(target).origin, authKey(authorization ? { authorization } : undefined))
    const trace = newTrace()
    try {
      const res = await upstreamTrace.run(trace, () =>
        this.send(entry, `${entry.origin}/`, { method: 'GET', headers: authorization ? { authorization } : {} })
      )
      await res.arrayBuffer()
    } catch {
      return 'failed'
    }
    return trace.reused ? 'refreshed' : 'opened'
  }

  /** The pre-connect throttle, without a probe: whether one for `key` would go now. Tests and status. */
  lastPreconnectAt(origin: string, authorization: string | null): number | null {
    const key = `${new URL(this.rewrite(origin)).origin}|${authKey(authorization ? { authorization } : undefined)}`
    return this.lastPreconnect.get(key) ?? null
  }

  status(): PoolStatus[] {
    const now = this.now()
    return [...this.pools.values()].map((e) => {
      const s = e.pool.stats
      return { key: e.key, origin: e.origin, connected: s.connected, free: s.free, running: s.running, idleMs: now - e.lastUsed }
    })
  }

  /** Close pools nobody used for `idlePoolMs` with nothing in flight. Runs on a timer; callable for tests. */
  sweep(): number {
    const now = this.now()
    let closed = 0
    for (const [key, e] of this.pools) {
      const s = e.pool.stats
      if (s.running > 0 || s.pending > 0 || s.queued > 0) continue
      if (now - e.lastUsed < this.idlePoolMs) continue
      this.pools.delete(key)
      void e.pool.close().catch(() => {})
      closed++
    }
    if (this.pools.size === 0 && this.sweeper) {
      clearInterval(this.sweeper)
      this.sweeper = null
    }
    return closed
  }

  async close(): Promise<void> {
    if (this.sweeper) clearInterval(this.sweeper)
    this.sweeper = null
    const entries = [...this.pools.values()]
    this.pools.clear()
    await Promise.all(entries.map((e) => e.pool.close().catch(() => {})))
  }

  /** Cut every pool at once, requests in flight included: what a process on its way out does to its sockets. */
  async destroy(): Promise<void> {
    if (this.sweeper) clearInterval(this.sweeper)
    this.sweeper = null
    const entries = [...this.pools.values()]
    this.pools.clear()
    await Promise.all(entries.map((e) => e.pool.destroy().catch(() => {})))
  }

  private entryFor(origin: string, account: string): Entry {
    const key = `${origin}|${account}`
    let entry = this.pools.get(key)
    if (entry) return entry
    entry = this.open(key, origin)
    this.pools.set(key, entry)
    if (!this.sweeper) {
      this.sweeper = setInterval(() => this.sweep(), Math.max(1_000, Math.min(this.ttl, 60_000)))
      this.sweeper.unref()
    }
    return entry
  }

  private open(key: string, origin: string): Entry {
    const pool = new Pool(origin, {
      connections: this.maxSockets,
      pipelining: 1,
      keepAliveTimeout: this.ttl,
      keepAliveMaxTimeout: this.ttl,
      keepAliveTimeoutThreshold: 2_000,
      allowH2: true,
      headersTimeout: this.headersTimeoutMs,
      bodyTimeout: this.bodyIdleMs
    })
    return { key, origin, pool, dispatcher: tracing(pool, this.headersTimeoutMs, this.bodyIdleMs), lastUsed: this.now(), lost: 0 }
  }

  /**
   * Node's HTTP/2 session counts the unsent bytes of a call that ended early against its 10 MB for good. Before they fill
   * it another pool takes over: once its connection stands, or ten calls at that moment would open ten; at twice the
   * loss, whether it stands or not.
   */
  private lose(entry: Entry, bytes: number): void {
    entry.lost += bytes
    if (entry.lost < LOST_MAX) return
    if (entry.next) return entry.lost < 2 * LOST_MAX ? undefined : this.replace(entry, entry.next)
    const next = (entry.next = this.open(entry.key, entry.origin))
    void upstreamTrace.run(newTrace(), () => this.send(next, `${entry.origin}/`, { method: 'GET' }))
      .then((res) => res.arrayBuffer())
      .catch(() => {})
      .then(() => {
        this.replace(entry, next)
        // Swept or closed meanwhile: nothing would send over it.
        return this.pools.get(entry.key) === next ? undefined : next.pool.close()
      })
      .catch(() => {})
  }

  /** `entry` takes no new call, and closes when its running ones have ended. */
  private replace(entry: Entry, next: Entry): void {
    if (this.pools.get(entry.key) !== entry) return
    this.pools.set(entry.key, next)
    void entry.pool.close().catch(() => {})
  }

  private send(entry: Entry, url: string, init: RequestInit | undefined): Promise<Response> {
    entry.lastUsed = this.now()
    const trace = upstreamTrace.getStore()
    if (trace) {
      trace.pool = entry.key
      trace.reused = null
      trace.queued = false
    }
    // undici's RequestInit is the fetch spec's with its own Dispatcher type; the shapes core sends match.
    return this.withDeadlines(
      (target, options) => undiciFetch(target, { ...(options as object), dispatcher: entry.dispatcher } as Parameters<typeof undiciFetch>[1]) as unknown as Promise<Response>,
      url,
      init,
      entry
    )
  }

  /** The deadlines one request is held to: `total` null for a Codex turn's stream, which may run a day. */
  deadlinesFor(url: string): { headersMs: number; bodyIdleMs: number; totalMs: number | null } {
    if (!isCodexStream(url)) return { headersMs: this.headersTimeoutMs, bodyIdleMs: this.bodyIdleMs, totalMs: this.requestTimeoutMs }
    return { headersMs: Math.max(this.headersTimeoutMs, CODEX_STREAM_HEADERS_MS), bodyIdleMs: Math.max(this.bodyIdleMs, CODEX_STREAM_IDLE_MS), totalMs: null }
  }

  /** Keep the deadlines alive until the body ends or its reader cancels. */
  private async withDeadlines(fetch: Fetch, url: string, init?: RequestInit, entry?: Entry): Promise<Response> {
    const trace = upstreamTrace.getStore()
    const { headersMs, bodyIdleMs, totalMs } = this.deadlinesFor(url)
    const abort = new AbortController()
    let body: TransformStreamDefaultController<Uint8Array> | undefined
    let idle: ReturnType<typeof setTimeout> | undefined
    let rejectAbort: (reason: unknown) => void = () => {}
    const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = reject })
    const cancel = (reason: unknown): void => {
      if (abort.signal.aborted) return
      abort.abort(reason)
      body?.error(reason)
      rejectAbort(reason)
    }
    const timer = (stage: UpstreamTimeout['stage'], ms: number): ReturnType<typeof setTimeout> => {
      const handle = setTimeout(() => cancel(new UpstreamTimeout(stage, ms)), ms)
      handle.unref?.()
      return handle
    }
    let headers = timer('headers', headersMs)
    let waiting = true
    /** The wait for headers starts again with each piece that left: a slow upload lives, one that stands still ends. */
    const left = (): void => {
      if (trace?.sends === send) trace!.leftAt = performance.now()
      if (!waiting || abort.signal.aborted) return
      clearTimeout(headers)
      headers = timer('headers', headersMs)
    }
    /** Which send of the call this is: a late piece or byte of an earlier one is not this one's. */
    let send = 0
    const upload: Upload = { signal: abort.signal, piece: 0, left }
    const total = totalMs === null ? undefined : timer('total', totalMs)
    const onAbort = (): void => cancel(init?.signal?.reason)
    const cleanup = (): void => {
      waiting = false
      clearTimeout(headers)
      clearTimeout(total)
      clearTimeout(idle)
      init?.signal?.removeEventListener('abort', onAbort)
      if (entry && upload.piece) this.lose(entry, upload.piece)
      upload.piece = 0
    }
    const resetIdle = (): void => {
      clearTimeout(idle)
      idle = timer('body', bodyIdleMs)
    }
    init?.signal?.addEventListener('abort', onAbort, { once: true })
    try {
      if (init?.signal?.aborted) onAbort()
      const response = await Promise.race([
        aborted,
        Promise.resolve().then(() => {
          if (abort.signal.aborted) throw abort.signal.reason
          if (trace?.dispatch) {
            trace.firstByteAt = undefined
            trace.dispatch()
          }
          if (trace) {
            send = trace.sends = (trace.sends ?? 0) + 1
            trace.sent = sizeOf(init?.body)
            trace.sentAt = performance.now()
            trace.leftAt = undefined
          }
          return uploading.run(upload, () => fetch(url, { ...init, signal: abort.signal }))
        }).then((response) => {
          // A fetch implementation may ignore the signal and reply late.
          if (abort.signal.aborted) {
            void response.body?.cancel(abort.signal.reason).catch(() => {})
            throw abort.signal.reason
          }
          return response
        })
      ])
      waiting = false
      clearTimeout(headers)
      if (!response.body) {
        cleanup()
        return response
      }
      const stream = new TransformStream<Uint8Array, Uint8Array>({
        start(controller) { body = controller },
        transform(chunk, controller) {
          if (trace?.dispatch && trace.sends === send && trace.firstByteAt === undefined && chunk.byteLength > 0)
            trace.firstByteAt = performance.now()
          resetIdle()
          controller.enqueue(chunk)
        },
        flush() { cleanup() }
      })
      resetIdle()
      // Keep the typed error when undici's own deadline fires first. A
      // reader cancellation also cancels the source and clears all timers.
      void response.body.pipeTo(stream.writable, { signal: abort.signal, preventAbort: true }).catch((error) => {
        const reason = abort.signal.aborted ? abort.signal.reason : timeoutError(error, headersMs, bodyIdleMs)
        cancel(reason)
        cleanup()
      })
      return new Response(stream.readable, { status: response.status, statusText: response.statusText, headers: response.headers })
    } catch (error) {
      cleanup()
      throw abort.signal.aborted ? abort.signal.reason : timeoutError(error, headersMs, bodyIdleMs)
    }
  }
}

/**
 * The pool behind a dispatcher that pins the caller's trace record to the
 * request undici is about to create. A request the pool queues (every
 * socket of the cap running) is created later, outside this window: it
 * rides a socket that is busy now, so it counts as reused.
 */
function tracing(pool: Pool, headersTimeout: number, bodyTimeout: number): Dispatcher {
  return new Proxy(pool, {
    get(target, prop) {
      if (prop !== 'dispatch') {
        const value = Reflect.get(target, prop, target)
        return typeof value === 'function' ? value.bind(target) : value
      }
      return (opts: Dispatcher.DispatchOptions, handler: Dispatcher.DispatchHandler): boolean => {
        const record = upstreamTrace.getStore() ?? null
        pending = record
        created = false
        try {
          const upload = uploading.getStore()
          // Fetch hands every body on as an async iterable; its length is already in the headers.
          const body = upload && isIterable(opts.body) ? (inPieces(opts.body, upload) as unknown as Dispatcher.DispatchOptions['body']) : opts.body
          const dispatched = target.dispatch({ ...opts, body, headersTimeout, bodyTimeout }, handler)
          if (record && !created) {
            record.queued = true
            record.reused = true
          }
          return dispatched
        } finally {
          pending = null
        }
      }
    }
  }) as Dispatcher
}

const isIterable = (body: unknown): body is AsyncIterable<Uint8Array> => typeof (body as AsyncIterable<Uint8Array> | null)?.[Symbol.asyncIterator] === 'function'

const sizeOf = (body: unknown): number | null => (body instanceof Uint8Array ? body.byteLength : typeof body === 'string' ? Buffer.byteLength(body) : null)

function originOf(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}
