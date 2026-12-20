import type { SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type { SessionMeta } from '@shared/events'
import { deferredTool } from '../addons/exposure'
import { tool } from '../claudeSdk'
import { lookPorts } from '../lookPorts'
import { browserHooks, type BrowserHost } from './hooks'
import { BROWSER_WORDS } from './words'

/**
 * The browser's tools for a thread (docs/agents/browser.md, plan r7-browser §2) on desktop and box. The texts follow T3 Code's preview tools (THIRD-PARTY-NOTICES.md): read first, refs that die on
 * navigation, no picture unless asked, browser work only when the request asks for it. B1 opens the thread's own dev
 * servers; the open web is B2's.
 */

import { BROWSER_TOOL_NAMES, BROWSER_SEARCH_HINT, BROWSER_SHAPES, BROWSER_DESCRIPTIONS, BOX_DESCRIPTIONS, BOX_SHAPES } from './shapes'
export { BROWSER_TOOL_NAMES, BROWSER_SEARCH_HINT, BROWSER_SHAPES, BROWSER_DESCRIPTIONS }

/** Threads that used the browser before: their tools load at spawn (as computer use's do, §27.11). */
const used = new Set<string>()

/** Whether a thread's browser tools load at spawn rather than behind tool search: it used them, or runs a dev server. */
export function eagerBrowser(threadId: string): boolean {
  return used.has(threadId) || lookPorts().some((p) => p.sessionId === threadId)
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

/** One call: the engine's answer as text, the timing kept to the journal (never the model's). */
export async function callBrowser(host: BrowserHost, threadId: string, name: string, args: Args, reviewer: boolean): Promise<string> {
  const why = host.refusal()
  if (why) return why
  if (reviewer && (name === 'browser_act' || (name === 'browser_pages' && args['close']))) return `${BROWSER_WORDS.refused}: a reviewer reads pages and does not act on them`
  used.add(threadId)
  const engine = await host.engine()
  switch (name) {
    case 'browser_open':
      return (await engine.openTool(threadId, args as { port?: number; path?: string; page?: string })).text
    case 'browser_read':
      return (await engine.readTool(threadId, args as { page?: string; ref?: number; full?: boolean })).text
    case 'browser_act':
      return (await engine.actTool(threadId, args as Parameters<typeof engine.actTool>[1])).text
    case 'browser_pages':
      return engine.pagesTool(threadId, args as { close?: string }).text
    default:
      return `${BROWSER_WORDS.refused}: no tool ${name}`
  }
}

/**
 * A Claude thread gets the box tools on Linux or the desktop tools in Docket's window.
 * Tool search loads them on demand unless the thread already uses them.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function browserTools(session: SessionMeta, metaOf: (id: string) => Pick<SessionMeta, 'id' | 'parentId'> | null | undefined, host: BrowserHost | null = browserHooks.current): SdkMcpToolDefinition<any>[] {
  const box = browserHooks.box
  if (box && !box.offered(session.id)) return []
  if (!box && (!host || host.refusal())) return []
  const threadId = pageThread(session, metaOf)
  const eager = eagerBrowser(threadId)
  const reviewer = session.agentType === 'reviewer'
  const reviewOnly = reviewer && box?.viaWork(session.id)
  return BROWSER_TOOL_NAMES.filter((name) => !reviewer || (name !== 'browser_act' && (!reviewOnly || name !== 'browser_open'))).map((name) => {
    const def = tool(
      name,
      reviewOnly && name === 'browser_pages' ? 'List the pages your root already has open.' : (box ? BOX_DESCRIPTIONS : BROWSER_DESCRIPTIONS)[name],
      reviewOnly && name === 'browser_pages' ? {} : (box ? BOX_SHAPES : BROWSER_SHAPES)[name] as z.ZodRawShape,
      async (args, extra) => {
        if (box) used.add(threadId)
        const text = box ? await box.call(session.id, name, args, (extra as { signal?: AbortSignal } | undefined)?.signal) : await callBrowser(host!, threadId, name, args as Args, reviewer)
        return { content: [{ type: 'text' as const, text }] }
      },
      eager ? { alwaysLoad: true } : { searchHint: box ? 'browser: open, read, click and type on the web or your dev server' : BROWSER_SEARCH_HINT }
    )
    return eager ? def : deferredTool(def)
  })
}
