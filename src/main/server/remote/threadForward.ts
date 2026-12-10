import { CrossHostCallerSchema, isCrossHostPeerMethod, isCrossHostReportMethod, type ThreadForward } from '@shared/contract-crosshost'
import type { HostKind } from '@shared/computerKind'
import { FORWARD_MAX_MS, forwardRefusal, forwardedKey, type ForwardAsker, type ForwardRecord } from '@shared/forwarding'
import type { HostTransport } from './hostLinks'

/**
 * The box's side of a call one of his computers makes to another (docs/box.md "Through the box", lane E4). Macs never
 * link to each other; the asker sends `thread.forward` on its own link and the box:
 *
 *  - judges it by kind (`forwardRefusal`, `mayAct`'s `command` row): a given, managed or unknown asker or target is
 *    refused, and so are the asker itself and the box; the target judges it again by its own rules for that asker;
 *  - carries one hop: a call that came through the box is never sent on again;
 *  - keeps who asked for each thread it carried a start or spawn for (`crossHost.forwarded.<target>.<sessionId>`), and
 *    lets the asker reach only those;
 *  - carries a report (crossHost.*) back only to the asker of the thread it is about, and keeps a settle for an asker
 *    out of reach until that computer registers again (`crossHost.forwardOwed.<asker>`), newest per thread.
 *
 * Plan two's `bridge.forward` (N3) and move (N5) reuse the asker (`ForwardAsker`) and the record.
 */

/** The thread.* calls the box carries; the batch's own asks (join, adopt, askRule, rules) stay between linked hosts. */
export const FORWARDED_METHODS: ReadonlySet<string> = new Set([
  'thread.start',
  'thread.spawn',
  'thread.send',
  'thread.list',
  'thread.events',
  'thread.read',
  'thread.check',
  'thread.wait',
  'thread.interrupt',
  'thread.answer',
  'thread.pause',
  'thread.resume',
  'thread.archive'
])

export const FORWARD_OWED_PREFIX = 'crossHost.forwardOwed.'
/** How many settles the box keeps for one asker out of reach. */
const OWED_MAX = 200

type Owed = { from: string; sessionId: string; params: unknown }

export interface ThreadForwardDeps {
  /** The box's own environment id. */
  environmentId: string
  store: {
    getSetting(key: string): string | null
    setSetting(key: string, value: string | null): void
  }
  /** A computer's kind on the box's binding (server/index.ts `kindHere`). */
  kindOf: (envId: string) => HostKind | null
  /** How the box reaches a computer (remote/hostLinks.ts). */
  links: Pick<HostTransport, 'call' | 'refusal'>
  log?: (line: string) => void
}

export class ThreadForwardRelay {
  private readonly log: (line: string) => void

  constructor(private readonly deps: ThreadForwardDeps) {
    this.log = deps.log ?? ((line) => console.log(`[forward] ${line}`))
  }

  /** `thread.forward` from the computer that registered the socket (`asker`). */
  async forward(asker: string, req: ThreadForward): Promise<unknown> {
    const deadline = Math.min(req.deadlineMs ?? FORWARD_MAX_MS, FORWARD_MAX_MS)
    if (isCrossHostReportMethod(req.method)) return this.report(asker, req, deadline)
    if (!isCrossHostPeerMethod(req.method) || !FORWARDED_METHODS.has(req.method)) throw new Error(`forbidden: ${req.method} is not carried through the box`)
    const params = (req.params ?? {}) as { caller?: unknown; args?: Record<string, unknown>; forwarded?: unknown }
    if (params.forwarded !== undefined) throw new Error('forbidden: a call that came through the box goes no further')
    const caller = CrossHostCallerSchema.parse(params.caller)
    if (caller.environmentId !== asker) throw new Error('the call names another computer as its caller')
    const askerKind = this.deps.kindOf(asker)
    const refused = forwardRefusal({ asker, askerKind, target: req.target, targetKind: this.deps.kindOf(req.target), box: this.deps.environmentId, verb: 'command' })
    if (refused || !askerKind) throw new Error(`forbidden: ${refused ?? 'unknown computer'}`)
    const args = params.args ?? {}
    // Work's asks across hosts run between the hosts a job is linked on, never through the box.
    if (req.method === 'thread.start' && args.work !== undefined) throw new Error('forbidden: a Work ask is not carried through the box')
    for (const id of namedThreads(args))
      if (this.askerOf(req.target, id) !== asker) throw new Error(`forbidden: ${req.target}:${id} is not a thread this computer started there`)
    const childId = typeof args.childId === 'string' ? args.childId : null
    if (childId) {
      const had = this.askerOf(req.target, childId)
      if (had && had !== asker) throw new Error(`forbidden: ${req.target}:${childId} is another computer's thread`)
      this.keep(req.target, childId, asker)
    }
    const target = this.deps.links.refusal(req.target)
    if (target) throw new Error(target.startsWith('host offline') ? target.replace('this host', 'the box') : target)
    const forwarded: ForwardAsker = { environmentId: asker, kind: askerKind }
    const result = await this.deps.links.call<unknown>(req.target, req.method, { ...params, forwarded }, deadline)
    const made = (result as { sessionId?: unknown } | null)?.sessionId
    if ((req.method === 'thread.start' || req.method === 'thread.spawn') && typeof made === 'string') {
      this.keep(req.target, made, asker)
      this.log(`${asker} → ${req.target}: ${req.method} ${made}`)
    }
    return result
  }

  /** Who asked for a thread the box carried a start for, or null. */
  askerOf(target: string, sessionId: string): string | null {
    const raw = this.deps.store.getSetting(forwardedKey(target, sessionId))
    if (!raw) return null
    try {
      const rec = JSON.parse(raw) as ForwardRecord
      return typeof rec?.asker === 'string' ? rec.asker : null
    } catch {
      return null
    }
  }

  private keep(target: string, sessionId: string, asker: string): void {
    const rec: ForwardRecord = { asker, at: Date.now() }
    this.deps.store.setSetting(forwardedKey(target, sessionId), JSON.stringify(rec))
  }

  /**
   * A report from the computer a thread runs on, back to the thread's asker: only for a thread the box carried, only
   * to its asker, once. A settle for an asker out of reach waits here; another report fails, and its sender tries again.
   */
  private async report(from: string, req: ThreadForward, deadline: number): Promise<unknown> {
    const params = (req.params ?? {}) as { from?: unknown; sessionId?: unknown; starterId?: unknown }
    if (params.from !== from) throw new Error('the report names another computer')
    // A build started from a carried thread is reported under the thread it was started from.
    const about = req.method === 'crossHost.child' ? params.starterId : params.sessionId
    if (typeof about !== 'string' || this.askerOf(from, about) !== req.target)
      throw new Error(`forbidden: ${req.target} did not start that thread through the box`)
    const refusal = this.deps.links.refusal(req.target)
    if (refusal && req.method === 'crossHost.settled') {
      this.owe(req.target, { from, sessionId: about, params: req.params })
      return { ok: true }
    }
    if (refusal) throw new Error(`host offline: ${req.target} has no live link to the box`)
    return this.deps.links.call<unknown>(req.target, req.method, req.params, deadline)
  }

  private owedOf(asker: string): Owed[] {
    try {
      const parsed = JSON.parse(this.deps.store.getSetting(`${FORWARD_OWED_PREFIX}${asker}`) ?? '[]') as unknown
      return Array.isArray(parsed) ? (parsed as Owed[]) : []
    } catch {
      return []
    }
  }

  private setOwed(asker: string, owed: Owed[]): void {
    this.deps.store.setSetting(`${FORWARD_OWED_PREFIX}${asker}`, owed.length ? JSON.stringify(owed.slice(-OWED_MAX)) : null)
  }

  private owe(asker: string, settle: Owed): void {
    const owed = this.owedOf(asker).filter((o) => !(o.from === settle.from && o.sessionId === settle.sessionId))
    this.setOwed(asker, [...owed, settle])
    this.log(`settle of ${settle.from}:${settle.sessionId} kept for ${asker}, out of reach`)
  }

  /** A computer registered: the settles kept for it go now, oldest first; one it does not take stays for next time. */
  async registered(asker: string): Promise<void> {
    const owed = this.owedOf(asker)
    const sent: Owed[] = []
    for (const o of owed) {
      try {
        await this.deps.links.call(asker, 'crossHost.settled', o.params, FORWARD_MAX_MS)
        sent.push(o)
      } catch (err) {
        this.log(`settle of ${o.from}:${o.sessionId} for ${asker} not taken (${(err as Error).message})`)
      }
    }
    if (!sent.length) return
    // A newer settle of the same thread kept while these went out stays.
    const same = (a: Owed, b: Owed): boolean => a.from === b.from && a.sessionId === b.sessionId && JSON.stringify(a.params) === JSON.stringify(b.params)
    this.setOwed(asker, this.owedOf(asker).filter((o) => !sent.some((x) => same(x, o))))
  }
}

/** The threads a call's args name, which the asker must have started through the box. */
function namedThreads(args: Record<string, unknown>): string[] {
  const out: string[] = []
  if (typeof args.sessionId === 'string') out.push(args.sessionId)
  if (Array.isArray(args.sessionIds)) for (const id of args.sessionIds) if (typeof id === 'string') out.push(id)
  return out
}
