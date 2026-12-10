import type { ServerPush } from '@shared/contract'
import type { HostsAnswer } from '@shared/hostFacts'
import { foldRecords, keepersFor, matches, syncAnswer, type SyncAnswer, type SyncKind, type SyncNowPush, type SyncStatus } from '@shared/syncStatus'

/**
 * One status a sync kind on this computer (docs/agents/several-computers.md "What syncs today"): the legs that keep a
 * record, folded for this computer's host facts; `sync.status`, the box's answer for every computer (through this
 * computer's link to it, else from its own hosts table); and `sync.now {host?, kind?}`, which runs this computer's
 * matching legs and has the box ask each other computer that keeps a matching record, down its link, as
 * `memory.nudge` does. The box cannot run a leg that dials it.
 */
export interface SyncLeg {
  kind: SyncKind
  records(): SyncStatus[]
  /** One round now; `host` is the computer the record is about (a given computer's accounts), else ignored. */
  run(host?: string): Promise<void>
}

export type SyncAsk = { host?: string; kind?: string }

export interface SyncBookDeps {
  legs: SyncLeg[]
  /** This computer's link to the box, when it has one up. */
  box: () => { request<T>(method: string, params?: unknown): Promise<T> } | null
  /** Every computer this host knows (HostsTable.answer). */
  hosts: () => HostsAnswer
  /** A frame down a registered computer's link. */
  push: (envId: string, frame: ServerPush) => void
  /** This computer's facts read the sync part again (HostFactsCollector.syncMoved). */
  moved: () => void
  log?: (line: string) => void
}

export class SyncBook {
  constructor(private readonly deps: SyncBookDeps) {}

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[sync] ${l}`)))(line)
  }

  /** Every record this computer keeps, one a computer and kind; a leg that throws keeps none this read. */
  records(): SyncStatus[] {
    return foldRecords(
      this.deps.legs.flatMap((leg) => {
        try {
          return leg.records()
        } catch (err) {
          this.log(`${leg.kind}: no record (${(err as Error).message})`)
          return []
        }
      })
    )
  }

  /** The legs here that keep a record the ask names, each run once, side by side. */
  async runHere(ask: SyncAsk): Promise<void> {
    const legs = this.deps.legs.filter((leg) => {
      try {
        return leg.records().some((r) => matches(r, ask))
      } catch {
        return false
      }
    })
    if (legs.length === 0) return
    const done = await Promise.allSettled(legs.map((leg) => leg.run(ask.host)))
    done.forEach((d, i) => {
      if (d.status === 'rejected') this.log(`${legs[i].kind}: ${(d.reason as Error)?.message ?? d.reason}`)
    })
    this.deps.moved()
  }

  /** The box's answer, or this host's own when it has no box or the box cannot answer (an older one, or down). */
  async status(): Promise<SyncAnswer> {
    const box = this.deps.box()
    if (box) {
      try {
        return await box.request<SyncAnswer>('sync.status', {})
      } catch (err) {
        this.log(`the box did not answer sync.status (${(err as Error).message}); this computer's own`)
      }
    }
    return syncAnswer(this.deps.hosts())
  }

  /**
   * Sync now: this computer's own legs, awaited; then the box asks the others. On a computer with a box the ask goes
   * there; on the box, each other computer that keeps a matching record and is up is asked, but the one that asked
   * (`from`, which ran its own) and any `may` refuses.
   */
  async now(ask: SyncAsk, from: string | null, may: (envId: string) => boolean): Promise<SyncAnswer> {
    await this.runHere(ask)
    const box = this.deps.box()
    if (box) await box.request('sync.now', ask).catch((err: Error) => this.log(`the box did not take sync.now (${err.message})`))
    else this.nudge(ask, from, may)
    return this.status()
  }

  private nudge(ask: SyncAsk, from: string | null, may: (envId: string) => boolean): void {
    const others = this.deps.hosts().hosts.filter((h) => !h.own && h.link === 'up')
    for (const id of keepersFor(others, ask)) {
      if (id === from || !may(id)) continue
      const frame: SyncNowPush = { push: 'sync.now', ...ask }
      this.deps.push(id, frame)
    }
  }

  /** The box's ask down this computer's link: run the legs it names. */
  onPeerPush(_from: string, push: ServerPush): boolean {
    if (push.push !== 'sync.now') return false
    void this.runHere({ ...(push.host ? { host: push.host } : {}), ...(push.kind ? { kind: push.kind } : {}) })
    return true
  }
}
