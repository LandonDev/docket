import type { SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { fencedSession } from '@shared/work/ids'
import type { SessionMeta } from '@shared/events'
import { deferredTool } from '../addons/exposure'
import { tool } from '../claudeSdk'
import { lookPorts } from '../lookPorts'
import { keysHooks, type KeysState } from '../../keys/hooks'
import { KEYS_WORDS } from '../../keys/broker'
import { browserHooks, type BrowserHost } from './hooks'
import { BROWSER_WORDS } from './words'
import { farBrowserHooks, type FarBrowser } from './remote'

/**
 * The browser's tools for a thread (docs/agents/browser.md, plan r7-browser §2): every thread on a computer with
 * Docket's window. The texts follow T3 Code's preview tools (THIRD-PARTY-NOTICES.md): read first, refs that die on
 * navigation, no picture unless asked, browser work only when the request asks for it. A page opens on the web or on
 * the thread's own dev server. There is no tool that runs script in a page, and none that reads its cookies or storage.
 */
import { BOX_DESCRIPTIONS, BOX_SHAPES, BOX_TOOL_NAMES, BROWSER_TOOL_NAMES, BROWSER_SEARCH_HINT, BROWSER_SHAPES, BROWSER_DESCRIPTIONS, READ_TOOLS, SIGN_IN_TOOL_NAMES, type BrowserToolName } from './shapes'
export { BROWSER_TOOL_NAMES, BROWSER_SEARCH_HINT, BROWSER_SHAPES, BROWSER_DESCRIPTIONS, READ_TOOLS, SIGN_IN_TOOL_NAMES, type BrowserToolName }

/** Whether this computer offers sign-in with 1Password now (keys/setting.ts). */
export const signInOn = (keys: KeysState | null = keysHooks.current): boolean => keys?.enabled() ?? false
/** The tools a thread whose pages live here is listed. */
export const localToolNames = (keys: KeysState | null = keysHooks.current): BrowserToolName[] => [...BROWSER_TOOL_NAMES, ...(signInOn(keys) ? SIGN_IN_TOOL_NAMES : [])]

/** Threads that used the browser before: their tools load at spawn (as computer use's do, §27.11). */
const used = new Set<string>()

/** Whether a thread's browser tools load at spawn rather than behind tool search: it used them, or runs a dev server. */
export const markBrowserUsed = (threadId: string): void => void used.add(threadId)

export function eagerBrowser(threadId: string): boolean {
  return used.has(threadId) || lookPorts().some((p) => p.sessionId === threadId)
}

/**
 * A thread that gets no browser in B2: a Work thread, a marked code thread a job's thread started, and any subagent
 * under one. A job's signed-in jar is shared with plain threads of its linked repos, and nothing here holds a fenced
 * thread's acts for his press; a Work thread's browser is the Work mount's, through the Outbox (B3).
 */
export function browserBarred(session: Pick<SessionMeta, 'id' | 'parentId'> & { scope?: SessionMeta['scope']; linkFrom?: SessionMeta['linkFrom'] }, metaOf: (id: string) => (Pick<SessionMeta, 'id' | 'parentId'> & { scope?: SessionMeta['scope']; linkFrom?: SessionMeta['linkFrom'] }) | null | undefined): boolean {
  let at: typeof session | null | undefined = session
  for (let hops = 0; at && hops < 32; hops++) {
    if (fencedSession(at)) return true
    at = at.parentId ? metaOf(at.parentId) : null
  }
  return false
}

/** The thread whose pages a call reaches: a subagent shares its root's. */
export function pageThread(session: Pick<SessionMeta, 'id' | 'parentId'>, metaOf: (id: string) => Pick<SessionMeta, 'id' | 'parentId'> | null | undefined): string {
  let at = session
  for (let hops = 0; at.parentId && hops < 32; hops++) {
    const up = metaOf(at.parentId)
    if (!up) break
    at = up
  }
  return at.id
}

type Args = Record<string, unknown>

/** What a call answers: text, and for `browser_look` its picture. */
export interface BrowserResult {
  text: string
  image?: { data: string; mimeType: string }
}

/** One call: the engine's answer, the timing kept to the journal (never the model's). */
export async function callBrowser(host: BrowserHost, threadId: string, name: string, args: Args, reviewer: boolean, keys: KeysState | null = keysHooks.current): Promise<BrowserResult> {
  const r = await callEngine(host, threadId, name, args, reviewer, keys)
  // Every answer of every page, scrubbed of each value Docket typed for this thread, in every form (keys/scrub.ts).
  return keys ? { ...r, text: keys.secrets.scrub(threadId, r.text) } : r
}

/** keys_list's answer: one line an item, never a secret. */
async function listKeys(keys: KeysState, query: string): Promise<string> {
  const listed = await keys.broker().list(query)
  if (typeof listed === 'string') return listed
  if (!listed.items.length) return query ? `no 1Password login holds ${JSON.stringify(query.slice(0, 80))}` : 'no 1Password logins'
  const lines = listed.items.map((i) => [`${i.id} ${JSON.stringify(i.title)}`, i.username, i.sites.map((s) => s.replace(/^https?:\/\//, '')).join(', ') || 'no saved site', ...(i.vault ? [i.vault] : [])].filter(Boolean).join(' · '))
  return `${lines.join('\n')}${listed.more ? `\n… ${listed.more} more: narrow the query` : ''}`
}

async function callEngine(host: BrowserHost, threadId: string, name: string, args: Args, reviewer: boolean, keys: KeysState | null): Promise<BrowserResult> {
  const why = host.refusal()
  if (why) return { text: why }
  if (reviewer && (!READ_TOOLS.has(name) || (name === 'browser_pages' && args['close']))) return { text: `${BROWSER_WORDS.refused}: a reviewer reads pages and does not act on them` }
  used.add(threadId)
  if ((SIGN_IN_TOOL_NAMES as readonly string[]).includes(name) && !signInOn(keys)) return { text: KEYS_WORDS.off }
  if (name === 'keys_list') return { text: keys ? await listKeys(keys, typeof args['query'] === 'string' ? args['query'] : '') : KEYS_WORDS.none }
  const engine = await host.engine()
  switch (name) {
    case 'browser_open':
      return engine.openTool(threadId, args as Parameters<typeof engine.openTool>[1])
    case 'browser_read':
      return engine.readTool(threadId, args as Parameters<typeof engine.readTool>[1])
    case 'browser_find':
      return engine.findTool(threadId, args as Parameters<typeof engine.findTool>[1])
    case 'browser_act':
      return engine.actTool(threadId, args as Parameters<typeof engine.actTool>[1])
    case 'browser_look':
      return engine.lookTool(threadId, args as Parameters<typeof engine.lookTool>[1])
    case 'browser_logs':
      return engine.logsTool(threadId, args as Parameters<typeof engine.logsTool>[1])
    case 'browser_pages':
      return engine.pagesTool(threadId, args as { close?: string })
    case 'browser_needs_you':
      return engine.needsTool(threadId, args as Parameters<typeof engine.needsTool>[1])
    case 'browser_sign_in':
      if (!keys) return { text: KEYS_WORDS.none }
      return engine.signInTool(threadId, args as { page?: string; item: string }, keys, {
        threadTitle: browserHooks.facts?.title?.(threadId) || 'A thread',
        wake: (text) => browserHooks.wake?.(threadId, keys.secrets.scrub(threadId, text))
      })
    default:
      return { text: `${BROWSER_WORDS.refused}: no tool ${name}` }
  }
}

/** A result as a tool's content: its words, then its picture when it has one. */
export function browserContent(r: BrowserResult): ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[] {
  return [{ type: 'text', text: r.text }, ...(r.image ? [{ type: 'image' as const, ...r.image }] : [])]
}

/**
 * A Claude thread's browser tools. On the box, the box engine's (box/tools.ts: its own offer, Work and reviewer rules).
 * Elsewhere: here where pages open, else on the linked computer its pages are placed on (remote.ts, place.ts), else
 * none, and none for a fenced thread (Work's own browser is its mount's); deferred behind tool search unless the
 * thread is going to use them (`eagerBrowser`).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function browserTools(session: SessionMeta, metaOf: (id: string) => Pick<SessionMeta, 'id' | 'parentId'> | null | undefined, host: BrowserHost | null = browserHooks.current, far: FarBrowser | null = farBrowserHooks.current): SdkMcpToolDefinition<any>[] {
  const box = browserHooks.box
  if (box) return boxTools(session, metaOf, box)
  if (browserBarred(session, metaOf)) return []
  const threadId = pageThread(session, metaOf)
  const local = host && !host.refusal() ? host : null
  const route = local ? null : (far?.routeFor(session.id, threadId) ?? null)
  if (!local && !route) return []
  const eager = eagerBrowser(threadId)
  const reviewer = session.agentType === 'reviewer'
  return (local ? localToolNames() : [...BROWSER_TOOL_NAMES]).filter((name) => !reviewer || READ_TOOLS.has(name)).map((name) => {
    const def = tool(
      name,
      BROWSER_DESCRIPTIONS[name] + (route && name === 'browser_open' ? route.note : ''),
      BROWSER_SHAPES[name] as z.ZodRawShape,
      async (args) => ({ content: browserContent(local ? await callBrowser(local, threadId, name, args as Args, reviewer) : await route!.call(threadId, name, args as Args, reviewer)) }),
      eager ? { alwaysLoad: true } : { searchHint: BROWSER_SEARCH_HINT }
    )
    return eager ? def : deferredTool(def)
  })
}

/** The box engine's four tools, as B3 offers them. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function boxTools(session: SessionMeta, metaOf: (id: string) => Pick<SessionMeta, 'id' | 'parentId'> | null | undefined, box: NonNullable<typeof browserHooks.box>): SdkMcpToolDefinition<any>[] {
  if (!box.offered(session.id)) return []
  const threadId = pageThread(session, metaOf)
  const eager = eagerBrowser(threadId)
  const reviewer = session.agentType === 'reviewer'
  const reviewOnly = reviewer && box.viaWork(session.id)
  return BOX_TOOL_NAMES.filter((name) => !reviewer || (name !== 'browser_act' && (!reviewOnly || name !== 'browser_open'))).map((name) => {
    const def = tool(
      name,
      reviewOnly && name === 'browser_pages' ? 'List the pages your root already has open.' : BOX_DESCRIPTIONS[name],
      reviewOnly && name === 'browser_pages' ? {} : (BOX_SHAPES[name] as z.ZodRawShape),
      async (args, extra) => {
        used.add(threadId)
        const text = await box.call(session.id, name, args, (extra as { signal?: AbortSignal } | undefined)?.signal)
        return { content: [{ type: 'text' as const, text }] }
      },
      eager ? { alwaysLoad: true } : { searchHint: 'browser: open, read, click and type on the web or your dev server' }
    )
    return eager ? def : deferredTool(def)
  })
}
