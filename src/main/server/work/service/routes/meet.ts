import { readFileSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { HOSTED_CSP } from './hosted'
import { sendPublic } from './public'
import { BASE_HEADERS, sendText, type PublicRoute, type RouteCtx } from './route'

/**
 * The public meeting pages (docs/agents/work-meet.md "The public routes"), on their own origin and nowhere else
 * (routes/index.ts `routeFor`):
 *
 *   GET /p/<id>              a poll's page
 *   GET /b/<slug>[/<type>]   a booking page, or one of its lengths
 *   GET /d/<id>              a booking's details
 *   …   /m/*                 the pages' JSON calls
 *
 * The three pages are one file, out/hosted/meet/index.html, which reads its own address; its title tags are
 * filled per request and nothing of a poll, a page or a booking is ever in the HTML.
 */

/** A poll's or a booking's public id: 12 random bytes, base64url. */
export const MEET_ID = /^[A-Za-z0-9_-]{16}$/
/** A booking page's address, his to choose: lower-case letters, digits and dashes. */
export const MEET_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/
/** One length of a booking page. */
export const MEET_TYPE = /^[A-Za-z0-9_-]{1,40}$/

export type MeetPage = { kind: 'poll'; id: string } | { kind: 'page'; slug: string; type?: string } | { kind: 'booking'; id: string }

/** Which page an address names, or null: an address of no shape we made serves nothing. */
export function meetPageOf(pathname: string): MeetPage | null {
  const parts = pathname.split('/')
  if (parts.length < 3 || parts.length > 4 || parts[0] !== '') return null
  const [, at, first, second] = parts as [string, string, string, string | undefined]
  if (at === 'p') return second === undefined && MEET_ID.test(first) ? { kind: 'poll', id: first } : null
  if (at === 'd') return second === undefined && MEET_ID.test(first) ? { kind: 'booking', id: first } : null
  if (at !== 'b' || !MEET_SLUG.test(first)) return null
  if (second === undefined) return { kind: 'page', slug: first }
  return MEET_TYPE.test(second) ? { kind: 'page', slug: first, type: second } : null
}

const TITLE_TOKEN = /__MEET_TITLE__/g
const DESC_TOKEN = /__MEET_DESC__/g
const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** The page's file with its title tags filled, escaped: the only words of his that reach the HTML. */
export const fillShell = (html: string, title: string, desc: string): string => html.replace(TITLE_TOKEN, () => escapeHtml(title)).replace(DESC_TOKEN, () => escapeHtml(desc))

let shell: { path: string; mtime: number; html: string } | null = null
function shellOf(ctx: RouteCtx): string | null {
  const path = join(ctx.config().hostedDir, 'meet', 'index.html')
  try {
    const mtime = statSync(path).mtimeMs
    if (shell?.path !== path || shell.mtime !== mtime) shell = { path, mtime, html: readFileSync(path, 'utf8') }
    return shell.html
  } catch {
    return null
  }
}

export const DEFAULT_TITLE = 'Find a time'

function sendShell(req: IncomingMessage, res: ServerResponse, ctx: RouteCtx, title: string, desc: string): void {
  const html = shellOf(ctx)
  if (html === null) return sendText(res, 503, 'The meeting page is not built on this host.')
  res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': HOSTED_CSP, 'X-Robots-Tag': 'noindex' })
  res.end(req.method === 'HEAD' ? undefined : fillShell(html, title, desc))
}

export const meetRoute: PublicRoute = {
  name: 'the public meeting pages',
  milestone: 67,
  match: /^\/(p|b|d|m)(\/.*)?$/,
  async http(req, res, ctx, m) {
    const method = req.method ?? 'GET'
    const pathname = new URL(req.url ?? '/', 'http://service').pathname
    if (m[1] === 'm') return sendPublic(res, { status: 404, body: { error: 'There is nothing here.' } })
    if (method !== 'GET' && method !== 'HEAD') return sendText(res, 405, 'Not allowed.')
    if (!meetPageOf(pathname)) return sendText(res, 404, 'There is nothing here.')
    sendShell(req, res, ctx, DEFAULT_TITLE, '')
  }
}
