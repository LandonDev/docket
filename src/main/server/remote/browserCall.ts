import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { macComputerKey, parseMacComputerKey } from '@shared/computer/macKey'
import { mayAct, type Caller, type ComputerKind } from '@shared/computerKind'
import type { MacBridgePush } from '@shared/contract-macbridge'
import { BROWSER_CALL_METHOD, BrowserCallParamsSchema, type BrowserCallAnswer } from '@shared/contract-browsercall'
import { ForwardAskerSchema } from '@shared/forwarding'
import { browserArgs } from '../browser/bridgeTools'
import type { BrowserHost } from '../browser/hooks'
import { FAR_WORDS, hasUpload } from '../browser/remote'
import { callBrowser } from '../browser/tools'
import { servePeerCall, type LinkRequest } from './peerCalls'

/**
 * The page's half of `browser.call` (docs/agents/browser.md "A page on another computer"): a linked computer's thread
 * drives a page here. The call is judged here again (`mayAct` for the caller's kind and this computer's, his switch for
 * that caller), then runs through the same `callBrowser` a thread here uses. Its pages are keyed by the calling
 * computer and thread (`macComputerKey`), so no two computers' threads share a page and no thread here reaches one.
 */

export interface BrowserCallServerDeps {
  /** this computer's engine host (browserHooks.current), null where pages cannot open */
  host(): BrowserHost | null
  /** this computer's own kind */
  self(): ComputerKind
  /** how the computer behind a link asks: its kind, BOX_ACTS_AS for the box, null for one this computer does not know */
  callerOf(envId: string): Caller | null
  /** he turned this caller on here: the giver's switch for another of his computers, or the Mac bridge's for the box */
  turnedOn(envId: string): boolean
  /** the box this computer links to, the one that may carry a call from another computer */
  carrier(envId: string): boolean
  now?(): number
}

/** The key a far thread's pages go by here: its computer, then its root thread. */
export const farPageKey = (envId: string, rootId: string): string => macComputerKey(envId, rootId)

/** Where a far thread's downloads land here: under this computer's data, never a thread folder of its own. */
export const farDownloads = (dataDir: string, key: string): string =>
  join(dataDir, 'browser', 'far', createHash('sha256').update(key).digest('hex').slice(0, 24), 'downloads')

const digest = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 24)

/**
 * The sign-in jar a far thread's pages use here: one per calling computer and workspace, named by a hash of both, so
 * the raw key never shows and the same key from another computer is another jar; with no key, the computer's home jar.
 */
export const farJar = (envId: string, workspace?: string): string => (workspace ? `far-${digest(`${envId}\0${workspace}`)}` : `far-${digest(envId)}-home`)

export class BrowserCallServer {
  private readonly now: () => number
  /** each far key's jar, from its last call (the engine's facts read it as the page opens) */
  private readonly jars = new Map<string, string>()

  constructor(private readonly deps: BrowserCallServerDeps) {
    this.now = deps.now ?? Date.now
  }

  /** The jar of a far key's pages: its caller's computer and workspace, else that computer's home jar. */
  jarOf(key: string): string | null {
    const far = parseMacComputerKey(key)
    return far ? (this.jars.get(key) ?? farJar(far.envId)) : null
  }

  /** A `browser.call` down a link: served and answered on the same link, as every peer call is. False for any other push. */
  onPeerPush(from: string, push: { push: string; method?: string }, link: LinkRequest | null): boolean {
    if (push.push !== 'peer.call' || push.method !== BROWSER_CALL_METHOD) return false
    if (link) void servePeerCall(push as Extract<MacBridgePush, { push: 'peer.call' }>, from, (_method, params) => this.handle(params, { from }), link)
    return true
  }

  /** One `browser.call` from the computer behind `from`. Every refusal is an answer in words, as a call here gets. */
  async handle(raw: unknown, ctx: { from: string }): Promise<BrowserCallAnswer> {
    const started = this.now()
    const answer = (text: string): BrowserCallAnswer => ({ text, engineMs: this.now() - started })
    const parsed = BrowserCallParamsSchema.safeParse(raw)
    if (!parsed.success) return answer('refused: this computer does not read that call')
    const p = parsed.data
    // Who asks: the computer behind the link, or the one the box vouches for when it carried the call.
    let env = ctx.from
    let kind = this.deps.callerOf(ctx.from)
    if (p.forwarded !== undefined) {
      const asker = ForwardAskerSchema.safeParse(p.forwarded)
      if (!this.deps.carrier(ctx.from) || !asker.success) return answer('refused: this computer takes a carried call only from the box it links to')
      env = asker.data.environmentId
      kind = asker.data.kind
    }
    if (!kind || !mayAct(kind, this.deps.self(), 'command', { turnedOn: this.deps.turnedOn(env) })) return answer(FAR_WORDS.notHere)
    // `mayAct` lets his own kind act whatever his switch says: here every caller waits for its switch, one rule for all.
    if (!this.deps.turnedOn(env)) return answer(FAR_WORDS.notHere)
    const host = this.deps.host()
    const why = host?.refusal() ?? 'refused: pages do not open on this computer'
    if (!host || host.refusal()) return answer(why)
    const checked = browserArgs(p.tool, p.args)
    if (!checked.ok) return answer(checked.text)
    if (p.tool === 'browser_act' && hasUpload(checked.args)) return answer(FAR_WORDS.upload)
    const key = farPageKey(env, p.rootId)
    this.jars.set(key, farJar(env, p.workspace))
    const result = await callBrowser(host, key, p.tool, checked.args, p.reviewer)
    return { text: result.text, ...(result.image ? { image: result.image } : {}), engineMs: this.now() - started }
  }
}
