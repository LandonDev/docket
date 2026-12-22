import { z } from 'zod'
import type { SessionMeta } from '@shared/events'
import { browserHooks, type BrowserHost } from './hooks'
import { farBrowserHooks } from './remote'
import type { JobGuard } from './desktop/engine'
import { browserBarred, BROWSER_DESCRIPTIONS, BROWSER_SHAPES, BROWSER_TOOL_NAMES, callBrowser, jobGuard, listedFor, pageThread, SIGN_IN_TOOL_NAMES, signInOn, type BrowserResult, type BrowserToolName } from './tools'

/**
 * The browser's tools for a Codex, Muse or Antigravity thread, through the app bridge (docs/agents/browser.md "Every
 * harness"). The bridge asks `app.browserTools` once for its list and sends each call as `app.browser`; the host
 * answers for the thread the request's `appToken` proves (apptools.ts `bridgeCallRefusal`), never for one an argument
 * names, and a subagent reaches its root's pages (`pageThread`). Both are local methods: the phone never calls them.
 */

/** Where a thread's pages live and how one call reaches them: this computer's engine, or a linked computer's (remote.ts). */
export interface BrowserRoute {
  /** null: this computer; else the computer's id */
  at: string | null
  /** what browser_open's text adds for a page on another computer, or '' */
  note: string
  call(threadId: string, name: string, args: Record<string, unknown>, reviewer: boolean, job?: JobGuard): Promise<BrowserResult>
}

type Meta = Pick<SessionMeta, 'id' | 'parentId'>
type MetaOf = (id: string) => Meta | null | undefined

/** This computer's engine as a route, or null where pages cannot open here. */
export function localRoute(host: BrowserHost | null = browserHooks.current): BrowserRoute | null {
  if (!host || host.refusal()) return null
  return { at: null, note: '', call: (threadId, name, args, reviewer, job) => callBrowser(host, threadId, name, args, reviewer, undefined, job) }
}

/** A thread's route: this computer first, else the linked computer its pages are placed on (place.ts), else none; a job's thread this computer alone, where its sends are held. */
export function browserRouteOf(session: Meta, metaOf: MetaOf): BrowserRoute | null {
  if (browserBarred(session, metaOf as never)) return null
  if (jobGuard(session, metaOf as never)) return localRoute()
  return localRoute() ?? farBrowserHooks.current?.routeFor(session.id, pageThread(session, metaOf)) ?? null
}

/** Whether this thread's pages open on this computer in the app's own pane: Work's two tools of the same names then go by others (`WORK_BROWSER_NAMES`). */
export const pagesHere = (session: Meta, metaOf: MetaOf): boolean => !browserHooks.box && !!localRoute() && !browserBarred(session, metaOf as never)

/** Why a thread inside the fence gets no browser here (`browserBarred`). */
export const BROWSER_FENCED = 'refused: this thread has no browser here'

/**
 * The bridge's texts. The full listing (6.6 KB on 2026-12-19) passes the plan's 6,000 bytes for the whole browser, and
 * the bridge has no tool search to defer it, so browser_open keeps its whole text and the others a line each.
 */
export const BROWSER_BRIDGE_LINES: Record<BrowserToolName, string> = {
  browser_open: BROWSER_DESCRIPTIONS.browser_open,
  browser_read: 'Read a page: the screen and near it, a `ref` subtree, or `full`. Refs die when it navigates.',
  browser_find: 'Find words on a page: up to 20 lines with refs.',
  browser_act:
    'Steps in order, then what changed. `do`: click, hover (`ref` or `x`,`y`), type, fill (`text`), press (`key`, no ⌘ or Ctrl chord), scroll (`deltaY`), select (`values`), upload (`paths`), dialog (`accept`), wait, back, forward, reload.',
  browser_look: 'A picture of the page or one `ref`, only when words will not do.',
  browser_logs: 'Console lines and errors since your last call; `kinds` adds requests.',
  browser_pages: 'Your pages; `close` closes one.',
  browser_needs_you: 'A page needs him: a sign-in, password, second factor, captcha or payment. You never type a password; end your turn.',
  keys_list: BROWSER_DESCRIPTIONS.keys_list,
  browser_sign_in: BROWSER_DESCRIPTIONS.browser_sign_in
}

/** Sign-in with 1Password for a route: only to pages on this computer, while his setting is on here. */
const signInFor = (route: BrowserRoute | null): boolean => route?.at === null && signInOn()

export interface ListedTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

/** The listing itself: a reviewer's reads alone; `note` follows browser_open's text for pages on another computer. */
export function browserBridgeList(reviewer: boolean, note = '', signIn = false, job = false): ListedTool[] {
  return listedFor([...BROWSER_TOOL_NAMES, ...(signIn ? SIGN_IN_TOOL_NAMES : [])], reviewer, job).map((name) => ({
    name,
    description: BROWSER_BRIDGE_LINES[name] + (name === 'browser_open' ? note : ''),
    inputSchema: z.toJSONSchema(z.object(BROWSER_SHAPES[name] as z.ZodRawShape)) as Record<string, unknown>
  }))
}

/** app.browserTools: the thread's list, or none where its pages can open nowhere. */
export function appBrowserTools(session: SessionMeta, metaOf: MetaOf, route: BrowserRoute | null = browserRouteOf(session, metaOf)): { tools: ListedTool[] } {
  if (browserBarred(session, metaOf as never)) return { tools: [] }
  return { tools: route ? browserBridgeList(session.agentType === 'reviewer', route.note, signInFor(route), !!jobGuard(session, metaOf as never)) : [] }
}

/** A tool's arguments, checked against its own shape: an undeclared argument (a `threadId`, a `sessionId`) is refused. */
export function browserArgs(name: string, args: unknown, signIn = false): { ok: true; args: Record<string, unknown> } | { ok: false; text: string } {
  if (![...BROWSER_TOOL_NAMES, ...(signIn ? SIGN_IN_TOOL_NAMES : [])].includes(name as BrowserToolName)) return { ok: false, text: `refused: no tool ${name}` }
  const shape = BROWSER_SHAPES[name as BrowserToolName] as z.ZodRawShape
  const parsed = z.object(shape).strict().safeParse(args ?? {})
  if (parsed.success) return { ok: true, args: parsed.data }
  const extra = parsed.error.issues.flatMap((i) => (i.code === 'unrecognized_keys' && i.path.length === 0 ? i.keys : []))
  if (extra.length) return { ok: false, text: `refused: ${name} has no argument ${extra.map((k) => JSON.stringify(k)).join(', ')}. It takes ${Object.keys(shape).join(', ')}.` }
  return { ok: false, text: `refused: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; ')}` }
}

/** app.browser: one call as the token's own thread (its root's pages for a subagent), checked, then routed. */
export async function appBrowserCall(session: SessionMeta, metaOf: MetaOf, p: { tool: string; args: unknown }, route: BrowserRoute | null = browserRouteOf(session, metaOf)): Promise<BrowserResult> {
  // a second wall: a fenced thread's call is refused before any route is asked
  if (browserBarred(session, metaOf as never)) return { text: BROWSER_FENCED }
  const checked = browserArgs(p.tool, p.args, signInFor(route))
  if (!checked.ok) return { text: checked.text }
  const reviewer = session.agentType === 'reviewer'
  if (!route) return { text: (browserHooks.current?.refusal() ?? null) || 'refused: no computer of his that opens pages is awake' }
  return route.call(pageThread(session, metaOf), p.tool, checked.args, reviewer, jobGuard(session, metaOf as never))
}
