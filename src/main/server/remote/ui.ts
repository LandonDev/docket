import { createHash, randomBytes } from 'node:crypto'
import { lifeosAddress, withLifeosConnect } from '@shared/pagePolicy'
import { createReadStream, existsSync, readFileSync, statSync, type Stats } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import * as zlib from 'node:zlib'
import { ASSET_SCHEME } from '@shared/assets'
import type { RequestContext, UiHandler } from './listener'
import { notFound } from './listener'
import type { Verified } from './auth'
import { pairPageCsp, pairPageHtml } from './pairPage'

/**
 * The browser face of the fixed port (plan 5jtfkIC45Cbr): `/pair` signs a
 * browser in with a pairing code, `/ui/` serves the BUILT renderer
 * (out/renderer, the same bundle the desktop window loads) behind the
 * session cookie. The bundle runs in web mode there (lib/nativeWeb.ts),
 * talks to `/ws` on its own origin, and the CSP meta is rewritten per host
 * so Safari, which does not stretch 'self' to wss:, connects too.
 */

/** Module scripts and workers need a JavaScript type; a file:// fetch would
 *  sniff one, but spelling it keeps the renderer's loads deterministic.
 *  appScheme.ts (tempcode-app://) uses the same table. */
const MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm'
}

export function mimeFor(path: string): string | undefined {
  return MIME[extname(path).toLowerCase()]
}

/** Text the wire shrinks; pictures and woff fonts are packed already. */
const COMPRESSIBLE = new Set(['.js', '.mjs', '.css', '.html', '.json', '.map', '.svg', '.wasm', '.ttf', '.ico'])

export type Coding = 'zstd' | 'gzip'

const gzip = promisify(zlib.gzip)
const zstd = typeof zlib.zstdCompress === 'function' ? promisify(zlib.zstdCompress) : null

/** The coding a request's Accept-Encoding takes, zstd first where this Node has it; null sends the file as it is. */
export function codingFor(accept: string | string[] | undefined, withZstd = zstd !== null): Coding | null {
  const taken = new Set<string>()
  for (const part of (Array.isArray(accept) ? accept.join(',') : (accept ?? '')).split(',')) {
    const [name, ...params] = part.trim().toLowerCase().split(';')
    const q = params.map((x) => /^\s*q=([\d.]+)\s*$/.exec(x)?.[1]).find((x) => x !== undefined)
    if (name && (q === undefined || Number(q) > 0)) taken.add(name)
  }
  if (withZstd && taken.has('zstd')) return 'zstd'
  return taken.has('gzip') || taken.has('*') ? 'gzip' : null
}

/** An If-None-Match that names this ETag, or is `*`. */
export function etagMatches(header: string | string[] | undefined, etag: string): boolean {
  if (!header) return false
  const bare = etag.replace(/^W\//, '')
  return (Array.isArray(header) ? header.join(',') : header).split(',').some((t) => {
    const tag = t.trim()
    return tag === '*' || tag.replace(/^W\//, '') === bare
  })
}

/** A file past this is streamed as before: no copy in memory, a weak ETag from its size and time. */
const PACK_MAX_FILE = 8 * 1024 * 1024

interface Packed {
  etag: string
  raw: Buffer
  coded: Partial<Record<Coding, Promise<Buffer>>>
  bytes: number
}

/**
 * The renderer's files as served over /ui: each read once, its ETag a hash of
 * its bytes, and its gzip or zstd made once per coding off the loop (zlib's
 * pool). Keyed by path, inode, size and mtime, so a rebuilt file is a new
 * entry; least recently used first out past `maxBytes`.
 */
export class UiFileCache {
  private entries = new Map<string, Promise<Packed>>()
  private sizes = new Map<string, number>()
  private total = 0

  constructor(private readonly maxBytes = 64 * 1024 * 1024) {}

  get bytes(): number {
    return this.total
  }

  async read(file: string, st: Pick<Stats, 'ino' | 'size' | 'mtimeMs'>): Promise<Packed> {
    const key = `${file}\0${st.ino}\0${st.size}\0${st.mtimeMs}`
    let entry = this.entries.get(key)
    if (entry) {
      this.entries.delete(key)
      this.entries.set(key, entry)
      return entry
    }
    entry = readFile(file).then((raw) => ({
      etag: `"${createHash('sha256').update(raw).digest('base64url').slice(0, 27)}"`,
      raw,
      coded: {},
      bytes: raw.length
    }))
    this.entries.set(key, entry)
    entry.then((packed) => this.grew(key, packed.bytes), () => this.drop(key))
    return entry
  }

  async coded(file: string, st: Pick<Stats, 'ino' | 'size' | 'mtimeMs'>, coding: Coding): Promise<Buffer> {
    const packed = await this.read(file, st)
    const key = `${file}\0${st.ino}\0${st.size}\0${st.mtimeMs}`
    let body = packed.coded[coding]
    if (!body) {
      // Made once a file: zstd at 9 is 14% under gzip on the first load's 5.8 MB, in 90 ms off the loop.
      body = coding === 'zstd' && zstd ? zstd(packed.raw, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 9 } }) : gzip(packed.raw)
      packed.coded[coding] = body
      body.then(
        (out) => {
          packed.bytes += out.length
          this.grew(key, packed.bytes)
        },
        () => delete packed.coded[coding]
      )
    }
    return body
  }

  private grew(key: string, bytes: number): void {
    if (!this.entries.has(key)) return
    this.total += bytes - (this.sizes.get(key) ?? 0)
    this.sizes.set(key, bytes)
    for (const old of this.entries.keys()) {
      if (this.total <= this.maxBytes || old === key) break
      this.drop(old)
    }
  }

  private drop(key: string): void {
    this.entries.delete(key)
    this.total -= this.sizes.get(key) ?? 0
    this.sizes.delete(key)
  }
}

/** A path under `root`, or null when `pathname` escapes it (same rule as assets.ts's fenced). */
export function fencedUnder(root: string, pathname: string): string | null {
  let relative: string
  try {
    relative = decodeURIComponent(pathname.replace(/^\/+/, ''))
  } catch {
    return null
  }
  if (!relative || relative.includes('\0')) return null
  const base = resolve(root)
  const target = resolve(join(base, relative))
  return target === base || target.startsWith(base + sep) ? target : null
}

/**
 * The served index.html's CSP must let the page reach its own host over
 * WebSocket and https: `'self'` covers https everywhere, but WebKit does
 * not extend it to wss:, so the host is spelled into connect-src.
 */
export function rewriteCsp(html: string, host: string, proto: 'http' | 'https'): string {
  // The host comes from the request. Only a plain name or address, with a port, is ever written
  // into the page: anything else could end the attribute or add a source of its own.
  if (!/^(?:[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?|\[[0-9a-f:.]{2,45}\])(?::\d{1,5})?$/i.test(host)) return html
  const ws = proto === 'https' ? 'wss' : 'ws'
  return html.replace(/(<meta\s+http-equiv="Content-Security-Policy"\s+content=")([^"]*)(")/i, (_m, open: string, policy: string, close: string) => {
    const extra = `${ws}://${host} ${proto}://${host}`
    let rewritten = policy.includes('connect-src')
      ? policy.replace(/connect-src([^;]*)/, (_c, rest: string) => `connect-src${rest} ${extra}`)
      : `${policy}; connect-src 'self' ${extra}`
    // Agent pages come from /asset/page on this origin here, not from the asset scheme.
    if (/frame-src(?![^;]*'self')/.test(rewritten)) rewritten = rewritten.replace(/frame-src/, "frame-src 'self'")
    return `${open}${rewritten}${close}`
  })
}

export interface UiOptions {
  /** The built renderer: out/renderer under the app path. */
  rendererDir: string
  /** The tempcode-asset:// handler (src/main/assets.ts), when the host has one; `/asset/*` mirrors it. */
  assets?: (request: Request) => Promise<Response>
}

/** `/asset/<host>/<path>?q` → the `tempcode-asset://<host>/<path>?q` request the protocol handler takes. */
export function assetRequestFor(url: string, req: { method?: string; headers: Record<string, string | string[] | undefined> }): Request | null {
  const m = /^\/asset\/([a-z]+)(\/[^?]*)?(\?.*)?$/.exec(url)
  if (!m) return null
  const range = req.headers.range
  return new Request(`${ASSET_SCHEME}://${m[1]}${m[2] ?? '/'}${m[3] ?? ''}`, {
    method: req.method === 'HEAD' ? 'HEAD' : 'GET',
    headers: typeof range === 'string' ? { range } : {}
  })
}

function send(res: RequestContext['res'], status: number, body: string, type: string, extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), ...extra })
  res.end(body)
}

/** Routes `/pair`, `/ui` and `/ui/*`; true when answered. */
export function createUiHandler(options: UiOptions): UiHandler {
  const root = resolve(options.rendererDir)
  const indexPath = join(root, 'index.html')
  const files = new UiFileCache()
  return async (ctx) => {
    const { req, res, path } = ctx
    if (req.method !== 'GET' && req.method !== 'HEAD') return false
    if (path === '/pair') {
      // The policy rides the header too: the meta alone leaves the document's
      // own headers unspoken, and a header is what a scanner reads.
      const nonce = randomBytes(16).toString('base64')
      send(res, 200, pairPageHtml(nonce), 'text/html; charset=utf-8', { 'Cache-Control': 'no-store', 'Content-Security-Policy': pairPageCsp(nonce) })
      return true
    }
    const isAsset = path.startsWith('/asset/')
    if (path !== '/ui' && !path.startsWith('/ui/') && !isAsset) return false

    let verified: Verified | null = null
    // A credential the host refused (an expired or revoked cookie) is a
    // browser that was signed in; no credential at all is a new one.
    let refused = false
    try {
      verified = await ctx.principal()
    } catch {
      refused = true
    }
    const isDocument = path === '/ui' || path === '/ui/' || path === '/ui/index.html'
    // The asset mirror also answers an app key sent as a bearer: the phone
    // loads logos and media with its key, never with a cookie. Bot keys stay out.
    const bearerAsset = isAsset && verified !== null && !verified.session && verified.principal.audience === 'client'
    if (!verified?.session && !bearerAsset) {
      // The document sends the browser to sign in; an asset without a cookie
      // is a plain 401, so a stale tab fails fast instead of redirecting scripts.
      if (isDocument) {
        res.writeHead(302, { Location: refused ? '/pair?signed-out' : '/pair', 'Cache-Control': 'no-store' })
        res.end()
      } else send(res, 401, 'sign in at /pair', 'text/plain; charset=utf-8', { 'Cache-Control': 'no-store' })
      return true
    }
    if (isAsset) {
      const request = options.assets ? assetRequestFor(req.url ?? '', req) : null
      if (!request) return void notFound(res), true
      const out = await options.assets!(request)
      const headers: Record<string, string> = {}
      out.headers.forEach((value, name) => {
        headers[name] = value
      })
      // A thread's page or file loaded top-level here would run on this origin with his cookie, and its socket could
      // press Send (the hold's ninth review). Sandboxed, its origin is opaque: the socket's Origin is null and refused.
      // A PDF keeps its viewer, which a sandbox blocks, and runs no script of the page's.
      if (!/^application\/pdf\b/i.test(headers['content-type'] ?? '')) headers['content-security-policy'] = 'sandbox allow-scripts allow-forms'
      headers['x-content-type-options'] = 'nosniff'
      res.writeHead(out.status, headers)
      if (!out.body || req.method === 'HEAD') return void res.end(), true
      Readable.fromWeb(out.body as import('node:stream/web').ReadableStream).pipe(res)
      return true
    }
    if (!existsSync(indexPath)) {
      send(res, 503, 'build the renderer first (electron-vite build)', 'text/plain; charset=utf-8', { 'Cache-Control': 'no-store' })
      return true
    }
    if (path === '/ui') {
      // Relative asset URLs in index.html need the trailing slash.
      res.writeHead(302, { Location: '/ui/', 'Cache-Control': 'no-store' })
      res.end()
      return true
    }
    if (isDocument) {
      // The page may fetch from this host and, for Mail's bodies and pictures, from the LifeOS it talks to.
      const html = withLifeosConnect(rewriteCsp(readFileSync(indexPath, 'utf8'), ctx.host, ctx.proto), lifeosAddress().url)
      send(res, 200, html, 'text/html; charset=utf-8', {
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "frame-ancestors 'none'"
      })
      return true
    }
    const file = fencedUnder(root, path.slice('/ui/'.length))
    if (!file) return void notFound(res), true
    let st
    try {
      st = statSync(file)
    } catch {
      return void notFound(res), true
    }
    if (!st.isFile()) return void notFound(res), true
    const headers: Record<string, string> = {
      'Content-Type': mimeFor(file) ?? 'application/octet-stream',
      // Vite hashes everything under assets/; the rest (boot.js, the logo) is revalidated by its ETag.
      'Cache-Control': path.startsWith('/ui/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
    }
    if (st.size > PACK_MAX_FILE) {
      headers.ETag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`
      if (etagMatches(req.headers['if-none-match'], headers.ETag)) return void notModified(res, headers), true
      res.writeHead(200, { ...headers, 'Content-Length': String(st.size) })
      if (req.method === 'HEAD') return void res.end(), true
      createReadStream(file).pipe(res)
      return true
    }
    const packed = await files.read(file, st)
    const compressible = COMPRESSIBLE.has(extname(file).toLowerCase())
    const coding = compressible ? codingFor(req.headers['accept-encoding']) : null
    if (compressible) headers.Vary = 'Accept-Encoding'
    // Each coding is its own body, so its own tag.
    headers.ETag = coding ? packed.etag.replace(/"$/, `-${coding}"`) : packed.etag
    if (etagMatches(req.headers['if-none-match'], headers.ETag)) return void notModified(res, headers), true
    const body = coding ? await files.coded(file, st, coding) : packed.raw
    if (coding) headers['Content-Encoding'] = coding
    res.writeHead(200, { ...headers, 'Content-Length': String(body.length) })
    res.end(req.method === 'HEAD' ? undefined : body)
    return true
  }
}

function notModified(res: RequestContext['res'], headers: Record<string, string>): void {
  const { 'Content-Type': _type, ...rest } = headers
  res.writeHead(304, rest)
  res.end()
}
