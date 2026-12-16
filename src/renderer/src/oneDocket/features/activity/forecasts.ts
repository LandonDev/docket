import {
  ActivityTimeSchema,
  ETA_SUMMARY_LIMIT,
  EtaSummariesResultSchema,
  type EtaSummary
} from '@shared/contract-eta'
import type { BoardDigest } from '@shared/contract-batch'
import type { Link } from '../../../lib/connection/link'
import type { ServerPush, SessionMeta } from '../../../lib/tcserver/types'

type Demand = {
  stamp: string
  run: number | null
  master: boolean
  masterId?: string | null
  summary?: EtaSummary
  digest?: BoardDigest
}

function demand(m: SessionMeta, children?: readonly string[]): Demand {
  const run = m.busySince ?? null
  const stamp = JSON.stringify([
    run,
    m.status,
    m.masterId,
    m.isMaster,
    m.provider,
    m.model,
    m.reasoning,
    m.threadType,
    m.tasks?.current,
    m.tasks?.done,
    m.tasks?.total,
    m.after,
    m.failure?.resume?.state,
    children
  ])
  return { run, stamp, master: !!m.isMaster, masterId: m.masterId }
}

/** One queue for one link generation. An answer only belongs to the exact demand that sent it. */
export class Forecasts {
  readonly visible = new Map<string, Demand>()
  private queued = new Set<string>()
  private flight?: AbortController
  private oldHost = false
  failed = false
  asOf = Date.now()

  constructor(
    private link: Link,
    private changed: () => void
  ) {}

  get supported(): boolean {
    return !this.oldHost
  }

  sync(
    metas: readonly SessionMeta[],
    children: ReadonlyMap<string, string[]>,
    supported: boolean,
    tick: boolean
  ): void {
    const ids = new Set(metas.map((m) => m.id))
    for (const id of this.visible.keys()) {
      if (ids.has(id)) continue
      this.visible.delete(id)
      this.queued.delete(id)
    }
    for (const m of metas) {
      const current = this.visible.get(m.id)
      const next = demand(m, children.get(m.id))
      if (current?.stamp !== next.stamp) {
        this.visible.set(m.id, next)
        this.queued.add(m.id)
      } else if (tick) this.queued.add(m.id)
    }
    if (!ids.size) {
      this.clear()
      return
    }
    if (supported && !this.oldHost && !this.flight && this.queued.size) void this.read()
  }

  clear(): void {
    this.flight?.abort()
    this.flight = undefined
    this.queued.clear()
    this.visible.clear()
    this.failed = false
  }

  push(p: ServerPush): void {
    if (p.push !== 'board' && p.push !== 'board-eta' && p.push !== 'master-eta') return
    const id = p.push === 'board' ? p.sessionId : p.masterId
    const item = this.visible.get(id)
    if (!item || item.master !== (p.push !== 'board')) return
    if (p.push === 'board' && item.masterId !== p.masterId) return
    const batch = p.push === 'board-eta' ? p.eta : undefined
    const raw = p.push === 'board' ? p.digest.eta : p.push === 'master-eta' ? p.eta : batch?.finish
    const parsed = ActivityTimeSchema.nullable().safeParse(
      raw && batch ? { ...raw, progress: batch.progress } : (raw ?? null)
    )
    if (!parsed.success) return
    const time = batch?.heldBy ? null : parsed.data
    const before = item.summary?.time
    if (time && before && time.asOf < before.asOf) return
    if (
      p.push === 'master-eta' &&
      time &&
      before &&
      time.asOf === before.asOf &&
      time.at === before.at
    )
      time.progress = before.progress
    const heldBy = !time && p.push === 'master-eta' ? item.summary?.heldBy : batch?.heldBy
    const summary: EtaSummary = {
      sessionId: id,
      run: item.run,
      time,
      heldBy,
      phase: item.master ? (heldBy ? 'held' : 'batch') : time?.finishing ? 'finishing' : 'thread'
    }
    this.visible.set(id, { ...item, summary, digest: p.push === 'board' ? p.digest : undefined })
    if (p.push === 'master-eta' && !time?.progress) this.queued.add(id)
    else this.queued.delete(id)
    this.changed()
  }

  private async read(): Promise<void> {
    const controller = new AbortController()
    this.flight = controller
    const sessionIds = [...this.queued].slice(0, ETA_SUMMARY_LIMIT)
    const sent = new Map(sessionIds.map((id) => [id, this.visible.get(id)!]))
    for (const id of sessionIds) this.queued.delete(id)
    try {
      const answer = await this.link.request(
        'eta.summaries',
        { sessionIds },
        { signal: controller.signal, retry: false }
      )
      if (controller.signal.aborted) return
      const result = EtaSummariesResultSchema.parse(answer)
      const rows = new Map(result.rows.map((row) => [row.sessionId, row]))
      for (const [id, item] of sent) {
        if (this.visible.get(id) !== item) continue
        const row = rows.get(id)
        if (
          !row ||
          row.run !== item.run ||
          item.master !== (row.phase === 'batch' || row.phase === 'held')
        ) {
          item.summary = undefined
          continue
        }
        item.summary = row
      }
      this.failed = false
      this.asOf = Date.now()
    } catch (error) {
      if (controller.signal.aborted) return
      if (![...sent].some(([id, item]) => this.visible.get(id) === item)) return
      if (
        error instanceof Error &&
        /^(bad request|unknown method|forbidden|refused|unsupported)/i.test(error.message)
      )
        this.oldHost = true
      else {
        if (!this.failed) this.asOf = Date.now()
        this.failed = true
      }
      this.queued.clear()
      for (const item of this.visible.values()) item.summary = undefined
    } finally {
      if (!controller.signal.aborted) {
        this.flight = undefined
        this.changed()
      }
    }
  }
}
