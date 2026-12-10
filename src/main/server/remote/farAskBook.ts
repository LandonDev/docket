import type { ServerPush } from '@shared/contract'
import type { MacDecideRemember } from '@shared/contract-macbridge-rules'
import type { Target } from '@shared/computerKind'
import { farAnswerRefusal, farAsksFor, type FarAsk, type FarAskReport, type FarCaller } from '@shared/farAsks'

/** Who a socket is, as the far path reads it: its kind, its own computer (whose asks its window shows already) and its name. */
export interface FarWho {
  caller: FarCaller
  own: string | null
  by: string
}

export interface FarAskBookDeps {
  /** A computer's kind on the box (its binding's, the giver's, else an old full key's as given); null for none. */
  targetOf: (envId: string) => Target | null
  nameOf: (envId: string) => string
  /** `mac.farDecide` down the computer's registered link. */
  call: (envId: string, args: Record<string, unknown>) => Promise<unknown>
  log?: (line: string) => void
}

/**
 * The box's book of asks waiting on his computers (lane D1a, shared/farAsks.ts). Each computer's registered link
 * says what waits there (`macBridge.asks.report`), whole; the book keeps it for that link's life. A socket that asked
 * `macBridge.far.list` hears `macBridge.far` with what it may answer at every change. An answer is judged here, then
 * carried to the computer, which judges it again.
 */
export class FarAskBook {
  private readonly byComputer = new Map<string, { connection: number; asks: FarAsk[] }>()
  private readonly watchers = new Map<number, { who: () => FarWho; send: (push: ServerPush) => void }>()

  constructor(private readonly deps: FarAskBookDeps) {}

  /** A computer's report, from the socket it registered on; a computer of no kind here keeps nothing. */
  report(envId: string, connection: number, asks: readonly FarAskReport[]): { ok: true } {
    const target = this.deps.targetOf(envId)
    if (!target || target === 'box') {
      this.byComputer.delete(envId)
    } else {
      const computerName = this.deps.nameOf(envId)
      this.byComputer.set(envId, { connection, asks: asks.map((a) => ({ computer: envId, computerName, target, floor: a.floor, request: a.request })) })
    }
    this.moved()
    return { ok: true }
  }

  /** A socket closed: a computer's asks go with its link, a watcher with its socket. */
  closed(connection: number): void {
    this.watchers.delete(connection)
    let moved = false
    for (const [envId, entry] of this.byComputer)
      if (entry.connection === connection) {
        this.byComputer.delete(envId)
        moved = true
      }
    if (moved) this.moved()
  }

  /** Every ask, oldest first. */
  all(): FarAsk[] {
    return [...this.byComputer.values()].flatMap((e) => e.asks).sort((a, b) => a.request.createdAt - b.request.createdAt)
  }

  /** What `who` may answer; the socket hears every change from now on. */
  list(connection: number, who: () => FarWho, send: (push: ServerPush) => void): FarAsk[] {
    this.watchers.set(connection, { who, send })
    const w = who()
    return farAsksFor(this.all(), w.caller, w.own)
  }

  /** Judge an answer, then carry it down; the computer's refusal comes back as this call's. */
  async decide(who: FarWho, p: { computer: string; id: string; allow: boolean; remember?: MacDecideRemember; faceId?: boolean }): Promise<{ ok: true }> {
    const ask = this.byComputer.get(p.computer)?.asks.find((a) => a.request.id === p.id)
    if (!ask) throw new Error('that ask is no longer waiting')
    const refusal = farAnswerRefusal(who.caller, ask.target, ask, { faceId: p.faceId === true })
    const line = `${ask.computerName} (${p.computer}) ask ${p.id} answered by ${who.by} (${who.caller})`
    if (refusal) {
      this.deps.log?.(`${line} → refused (${refusal})`)
      throw new Error(refusal)
    }
    await this.deps.call(p.computer, {
      id: p.id,
      allow: p.allow,
      ...(p.remember !== undefined ? { remember: p.remember } : {}),
      ...(p.faceId ? { faceId: true } : {}),
      caller: who.caller,
      by: who.by
    })
    this.deps.log?.(`${line} → ${p.allow ? 'allowed' : 'denied'}`)
    return { ok: true }
  }

  private moved(): void {
    const all = this.all()
    for (const w of this.watchers.values()) {
      const who = w.who()
      w.send({ push: 'macBridge.far', asks: farAsksFor(all, who.caller, who.own) })
    }
  }
}
