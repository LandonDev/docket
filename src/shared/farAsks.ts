import { mayAct, type Caller, type Target } from './computerKind'
import type { MacBridgeRequest } from './contract-macbridge'

/**
 * Asks answered from afar (lane D1a, docs/agents/several-computers.md "Asks answered from afar"). A Mac-bridge ask
 * waits on the computer that raised it; that computer tells the box what waits (`macBridge.asks.report`), the box
 * shows each to the windows and phones that may answer it (`macBridge.far.list`, the `macBridge.far` push) and
 * carries an answer down (`macBridge.far.decide`, then `macBridge.farDecide` on the computer). The rule is
 * `farAnswerRefusal`, asked on the box and again on the computer, over two rows of `mayAct`: `answer` for a plain
 * ask, `answerFloor` for an always-ask.
 */

/** One ask as the box holds it: the computer it waits on, that computer's kind and name, and the card. */
export interface FarAsk {
  /** The computer the ask waits on (not `request.environmentId`, which is the host whose thread asks). */
  computer: string
  computerName: string
  /** The computer's kind on the box. */
  target: Target
  /** Why it is an always-ask (`sudo`, `launchctl`, a credential read), or null for a plain ask. */
  floor: string | null
  request: MacBridgeRequest
}

/** What the computer sends up: its pending asks, the floor marked. Code cards never leave it. */
export type FarAskReport = Pick<FarAsk, 'floor' | 'request'>

/** The `macBridge.far` push: every far ask this socket may answer, whole. */
export interface FarAsksPush {
  push: 'macBridge.far'
  asks: FarAsk[]
}

/** A caller as the far path reads it: `mayAct`'s, and an `mcp` key, which is never a window. */
export type FarCaller = Caller | 'mcp'

/** The words for a read or write of a credential path (macBridge.ts `macDenied`) on the floor. */
export const CREDENTIAL_PATH = 'a credential path'

/**
 * Why `caller` may not answer an ask raised on `target`, or null when it may. The floor (`floor` set) is the giver's
 * window's, or the phone's after Face ID (`faceId`); a plain ask is also another `own` computer's, never the giver's.
 */
export function farAnswerRefusal(caller: FarCaller, target: Target, ask: { floor: string | null }, opts: { faceId?: boolean } = {}): string | null {
  switch (caller) {
    case 'thread':
      return "forbidden: a thread's tool never answers an ask"
    case 'box':
      return "forbidden: the box's own socket never answers an ask"
    case 'mcp':
      return 'forbidden: an mcp key never answers an ask'
    case 'given':
      return 'forbidden: a given computer never answers an ask'
    case 'managed':
      return 'forbidden: a managed computer never answers an ask'
    case 'admin':
      return 'forbidden: an old full key never answers an ask'
  }
  if (ask.floor) {
    if (!mayAct(caller, target, 'answerFloor')) return `forbidden: ${ask.floor} is answered at that computer, on the giver or on his phone`
    if (caller === 'phone' && !opts.faceId) return `forbidden: ${ask.floor} needs Face ID on the phone`
    return null
  }
  if (mayAct(caller, target, 'answer')) return null
  return target === 'giver' ? 'forbidden: an ask on the giver is answered there or on his phone' : 'forbidden: one of his own computers answers only another of his own computers\' asks'
}

/** The far asks `caller` may answer, less those raised on its own computer (its window shows them already). */
export function farAsksFor(asks: readonly FarAsk[], caller: FarCaller, own: string | null): FarAsk[] {
  // Face ID is asked when he answers; a floor ask is shown to the phone and gated then.
  return asks.filter((a) => a.computer !== own && farAnswerRefusal(caller, a.target, a, { faceId: true }) === null)
}
