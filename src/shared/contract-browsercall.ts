import { z } from 'zod'

/**
 * `browser.call`: a thread on a computer where pages cannot open (the box) drives a page on a linked computer of his
 * where they can (docs/agents/browser.md "A page on another computer"). One peer call per tool call; the far side runs
 * the same `callBrowser` (browser/tools.ts) and keys the pages by the calling computer and thread. Peer only: the
 * phone's wire never carries it.
 */
export const BROWSER_CALL_METHOD = 'browser.call' as const
export const BROWSER_CALL_PEER_METHODS = [BROWSER_CALL_METHOD] as const
export type BrowserCallPeerMethod = (typeof BROWSER_CALL_PEER_METHODS)[number]
export const isBrowserCallPeerMethod = (m: string): m is BrowserCallPeerMethod => m === BROWSER_CALL_METHOD

/** In a computer's peer.register offers while its pages open (its `refusal()` is null). */
export const BROWSER_PAGES_OFFER = 'browser.pages'

/** The longest one call may take: twenty steps that each wait their 10 s, the read after, and the link. */
export const BROWSER_CALL_DEADLINE_MS = 5 * 60_000

const id = z.string().min(1).max(200)

export const BrowserCallParamsSchema = z.object({
  /** the calling thread (a subagent's own id), named as every bridge call names it (bridgeForward.ts reads `thread.id`) */
  thread: z.object({ id }),
  /** the root whose pages it uses (`pageThread` on the caller's side) */
  rootId: id,
  tool: z.string().min(1).max(40),
  args: z.record(z.string(), z.unknown()),
  /** the caller's row says reviewer: reads alone, judged again here */
  reviewer: z.boolean(),
  /** the root thread's workspace key on the caller: its sign-ins here are kept per caller computer and workspace */
  workspace: z.string().min(1).max(200).optional(),
  /** set by the box when it carries the call from another computer (bridgeForward.ts) */
  forwarded: z.unknown().optional()
})
export type BrowserCallParams = z.infer<typeof BrowserCallParamsSchema>

const ms = z.number().nonnegative()

export const BrowserCallAnswerSchema = z.object({
  text: z.string(),
  image: z.object({ data: z.string(), mimeType: z.string().max(40) }).optional(),
  /** the far side's engine call, handler entry to answer */
  engineMs: ms
})
export type BrowserCallAnswer = z.infer<typeof BrowserCallAnswerSchema>

/** One call's legs, journaled on the caller's computer and never shown to the model. */
export const BrowserCallTimingSchema = z.object({
  /** waiting behind the thread's call before it */
  queueMs: ms,
  /** the round trip less the far engine */
  linkMs: ms,
  engineMs: ms
})
export type BrowserCallTiming = z.infer<typeof BrowserCallTimingSchema>
