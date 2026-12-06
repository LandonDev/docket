import type { IncomingMessage, ServerResponse } from 'node:http'
import { BASE_HEADERS, type RouteCtx } from './route'

/**
 * What every public call a stranger's page makes goes through (docs/agents/work-service.md "Public calls"): the
 * meeting pages' `/m/*` and a form's answer. One place for the rules a public POST needs, so no route parses a
 * body or reads a caller its own way:
 *
 *  - a state-changing call names its `Origin`, and it is this very host's: exact scheme, host and port;
 *  - its body is JSON, an object, under the cap;
 *  - the caller is the tunnel's `CF-Connecting-IP`, an IPv6 address by its /64;
 *  - the route has a deadline;
 *  - every answer carries the base headers and sets no cookie.
 *
 * Rate windows are the route's own (`Window`), asked through `before` so a flood costs no body read.
 */

/**
 * A count per key in a fixed window, holding at most `cap` keys: past that the oldest goes (a Map
 * keeps insertion order), so a flood of new callers costs a bounded map and no scan.
 */
export class Window {
  private readonly hits = new Map<string, { n: number; until: number }>()
  constructor(
    private readonly max: number,
    private readonly ms: number,
    private readonly cap = 20_000
  ) {}
  /** Counts one; false once the key is past its limit in this window. */
  take(key: string, now = Date.now()): boolean {
    const h = this.hits.get(key)
    if (!h || h.until <= now) {
      this.hits.delete(key)
      while (this.hits.size >= this.cap) this.hits.delete(this.hits.keys().next().value!)
      this.hits.set(key, { n: 1, until: now + this.ms })
      return true
    }
    h.n++
    return h.n <= this.max
  }
  over(key: string, now = Date.now()): boolean {
    const h = this.hits.get(key)
    return !!h && h.until > now && h.n >= this.max
  }
  get size(): number {
    return this.hits.size
  }
  clear(): void {
    this.hits.clear()
  }
}

/** Who is calling: the tunnel's `CF-Connecting-IP` (every request reaches us from 127.0.0.1), else the peer. */
export const callerOf = (req: IncomingMessage): string => {
  const cf = req.headers['cf-connecting-ip']
  return callerKey(typeof cf === 'string' && cf.length > 0 && cf.length < 64 ? cf : (req.socket.remoteAddress ?? '?'))
}
/** An IPv4 address as it is, an IPv6 one as its /64: a caller with a whole /64 to spend is one caller. */
export function callerKey(address: string): string {
  if (!address.includes(':') || address.startsWith('::ffff:')) return address.replace(/^::ffff:/, '')
  // Expand "::" so the first four groups are the /64.
  const [head, tail] = address.split('::') as [string, string | undefined]
  const left = head ? head.split(':') : []
  const right = tail !== undefined && tail ? tail.split(':') : []
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
  return `${groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, '')).join(':')}::/64`
}

/** The host a request names, as a browser sent it, lower-cased; '' when it names none. */
export const hostOf = (req: IncomingMessage): string => (typeof req.headers.host === 'string' ? req.headers.host.toLowerCase() : '')

const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/
export const isLoopbackHost = (host: string): boolean => LOOPBACK_HOST.test(host)

/**
 * Whether a state-changing call came from a page of this very origin: the `Origin` a browser sends is `https://`
 * and the host the request names (behind the tunnel every page is https), or `http://` and that host when it is
 * loopback (a proof's). Exact: scheme, host and port. No `Origin` is no browser page, and is refused: a script has
 * to say where it is from, and a page of another site cannot say ours.
 */
export function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin
  const host = hostOf(req)
  if (typeof origin !== 'string' || !host) return false
  return origin === `https://${host}` || (isLoopbackHost(host) && origin === `http://${host}`)
}

export const PUBLIC_BODY_MAX = 16 * 1024
export const PUBLIC_DEADLINE_MS = 10_000

export type PublicAnswer = { status: number; body: unknown; close?: true } | { status: number; raw: Buffer | string; type: string; headers?: Record<string, string> }

export interface PublicAsk {
  req: IncomingMessage
  ctx: RouteCtx
  method: string
  url: URL
  /** the caller's key (`callerOf`) */
  caller: string
  /** a state-changing call's body: a JSON object; `{}` for a read */
  body: Record<string, unknown>
  /** aborted at the deadline: a route hands it to what it waits on */
  signal: AbortSignal
}

export interface PublicRules {
  /** the largest body, in bytes (default 16 KiB) */
  bodyMax?: number
  /** how long the route may take (default 10 s) */
  deadlineMs?: number
  /** the words of each refusal the wrapper makes, where a page shows them; each has a plain default */
  words?: Partial<Record<'origin' | 'json' | 'large' | 'empty' | 'slow' | 'failed', string>>
  /** asked once the call's shape is sound and before its body is read: an answer here ends the call (a rate limit) */
  before?(ask: Omit<PublicAsk, 'body'>): PublicAnswer | null
}

const WORDS = {
  origin: 'This page may not send that.',
  json: 'Send it as JSON.',
  large: 'That is too much to send.',
  empty: 'Nothing was sent.',
  slow: 'That took too long. Try again.',
  failed: 'That did not work. Try again in a minute.'
} as const

export function sendPublic(res: ServerResponse, answer: PublicAnswer): void {
  if (res.headersSent) return
  if ('raw' in answer) {
    res.writeHead(answer.status, { ...BASE_HEADERS, 'Content-Type': answer.type, ...(answer.headers ?? {}) })
    return void res.end(answer.raw)
  }
  res.writeHead(answer.status, { ...BASE_HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...(answer.close ? { Connection: 'close' } : {}) })
  res.end(JSON.stringify(answer.body))
}

/** The body as text, or null past `max` bytes or on a broken read. Past the cap nothing more is kept; the caller answers and then cuts the request. */
function readText(req: IncomingMessage, max: number): Promise<string | null> {
  return new Promise((resolve) => {
    let size = 0
    let over = false
    const parts: Buffer[] = []
    req.on('data', (b: Buffer) => {
      if (over) return
      size += b.length
      if (size > max) {
        over = true
        parts.length = 0
        resolve(null)
      } else parts.push(b)
    })
    req.on('end', () => resolve(over ? null : Buffer.concat(parts).toString('utf8')))
    req.on('error', () => resolve(null))
  })
}

const READS = new Set(['GET', 'HEAD'])

/**
 * One public call, held to the rules above, then handed to `run`. A refusal is `{ error }` in the page's words
 * with its status: 403 a foreign or missing origin, 415 not JSON, 413 too large, 400 not an object, 504 past the
 * deadline, 500 a route that threw (logged by its path, told in one sentence).
 */
export async function publicCall(req: IncomingMessage, res: ServerResponse, ctx: RouteCtx, rules: PublicRules, run: (ask: PublicAsk) => Promise<PublicAnswer>): Promise<void> {
  const words = { ...WORDS, ...rules.words }
  const method = req.method ?? 'GET'
  const url = new URL(req.url ?? '/', 'http://service')
  const reads = READS.has(method)
  if (!reads) {
    if (!sameOrigin(req)) return sendPublic(res, { status: 403, body: { error: words.origin } })
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return sendPublic(res, { status: 415, body: { error: words.json } })
  }
  const deadline = new AbortController()
  const timer = setTimeout(() => {
    deadline.abort()
    sendPublic(res, { status: 504, body: { error: words.slow } })
  }, rules.deadlineMs ?? PUBLIC_DEADLINE_MS)
  try {
    const head = { req, ctx, method, url, caller: callerOf(req), signal: deadline.signal }
    const early = rules.before?.(head) ?? null
    if (early) return sendPublic(res, early)
    let body: Record<string, unknown> = {}
    if (!reads) {
      const text = await readText(req, rules.bodyMax ?? PUBLIC_BODY_MAX)
      if (text === null) {
        // Told why, then cut: the rest of an oversized body is not read.
        res.once('finish', () => req.destroy())
        return sendPublic(res, { status: 413, body: { error: words.large }, close: true })
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        return sendPublic(res, { status: 400, body: { error: words.empty } })
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return sendPublic(res, { status: 400, body: { error: words.empty } })
      body = parsed as Record<string, unknown>
    }
    sendPublic(res, await run({ ...head, body }))
  } catch (err) {
    ctx.log(`${url.pathname.replace(/[A-Za-z0-9_-]{12,}/g, '…')}: ${(err as Error).message}`)
    sendPublic(res, { status: 500, body: { error: words.failed } })
  } finally {
    clearTimeout(timer)
  }
}
