import type { Eta } from '@shared/contract-eta'
import type { BatchState, MasterBrief, MasterBriefs, MasterStatus } from '@shared/contract-batch'
import type { SessionMeta } from '@shared/events'
import { blockedOf, briefOfBatch, briefOfMeta, landedOf, threadOut } from '@shared/mastersMenu'
import { batchThreadStatus } from '@shared/mastersRules'
import { LIVE_STATUSES } from '@shared/session-lifecycle'

/**
 * This host's masters as the Mac's menu bar item lists them: what
 * `batch.masters` answers, and the first fill of this host's own rows
 * (mastersWatch.ts). One brief per unarchived master, at work or not, and
 * this host's threads out of batches whose master lives elsewhere: a
 * client keeps them current from the pushes it already gets and decides
 * itself which to list (src/shared/mastersMenu.ts).
 *
 * A read that changes nothing. Every dependency is a plain read: the
 * threads undecorated (decorating a watching master, which a batch thread
 * may itself be, loads its batch into the engine, and the stall watch tells
 * the master of every batch the engine holds), the batch without loading
 * it, the status line without its batch's movement. So being asked starts
 * no turn. Its one timer and push are for a line the reader cannot give
 * now: read again every few seconds until it lands, then pushed to whoever
 * asked (`master-line`, boardDigest.ts `onLineRead`).
 */
export interface MastersBriefDeps {
  /** this host's environment id: the host of its own threads */
  hostId: string
  /** every unarchived thread of this host, undecorated */
  listRaw(): readonly SessionMeta[]
  /** a thread's trailing failed turn while it shows (the stored fold's, as a decorated meta carries it) */
  failure(sessionId: string): SessionMeta['failure']
  /** the batch's steps, needs and landings, read without loading it into the engine (batch.ts `peek`) */
  batch(masterId: string): Pick<BatchState, 'steps' | 'needs'> & Partial<Pick<BatchState, 'landed' | 'landedAt' | 'landedCount' | 'finishedAt' | 'doneAt' | 'blocked'>>
  /** the batch's threads on other hosts, as this host last recorded them */
  farThreads(masterId: string): readonly { sessionId: string; environmentId: string; title: string; status: string; landing?: boolean }[]
  /** whether merge_branch's landing of a thread here still runs, however its turn ended (mergeReview.ts `landing`) */
  landing?(sessionId: string): boolean
  /** the master's status line and when it wrote it (boardDigest.ts `lineOf`); one the reader cannot give now is no
   *  line here, read again until it lands, and then pushed to whoever asked (`master-line`, `onLineRead`) */
  line(masterId: string): Promise<Pick<MasterStatus, 'line' | 'at'> | null>
  /** when its batch is expected done, as the host last showed it (eta/host.ts `finishShown`: a read that settles nothing) */
  finish?(masterId: string): Eta | null
  now?: () => number
}

export async function mastersBrief(deps: MastersBriefDeps): Promise<MasterBriefs> {
  const now = (deps.now ?? Date.now)()
  const raw = deps.listRaw()
  const masters: MasterBrief[] = []
  // This read uses undecorated rows. Follow only waiting agents to their
  // roots, including agents nested under other agents.
  const byId = new Map(raw.map(s => [s.id, s]))
  const asks = new Set<string>()
  for (const agent of raw) {
    if (agent.archived || agent.status !== 'waiting') continue
    let id: string | null | undefined = agent.parentId
    while (id && !asks.has(id)) {
      asks.add(id)
      id = byId.get(id)?.parentId
    }
  }
  const flag = (id: string) => asks.has(id) ? { asks: true } : {}
  // The same walk over live agents: a thread at rest over one, or over its own landing, is at work to its batch.
  const live = new Set<string>()
  for (const agent of raw) {
    if (agent.archived || !agent.parentId || !LIVE_STATUSES.has(agent.status)) continue
    let id: string | null | undefined = agent.parentId
    while (id && !live.has(id)) {
      live.add(id)
      id = byId.get(id)?.parentId
    }
  }
  const statusOf = (s: SessionMeta): string => batchThreadStatus(s.status, live.has(s.id) || deps.landing?.(s.id))
  const mine = new Set(raw.filter((s) => s.isMaster && !s.archived && !s.parentId).map((s) => s.id))
  // This host's threads still out of a batch whose master lives elsewhere: its own word of them, whole.
  const out = raw
    .filter((s) => s.masterId && !mine.has(s.masterId) && !s.parentId && !s.archived && (threadOut(statusOf(s)) || asks.has(s.id)))
    .map((s) => ({ id: s.id, title: s.title, status: statusOf(s), masterId: s.masterId!, ...flag(s.id) }))
  const metas = raw.filter((s) => mine.has(s.id))
  // Every line asked at once: each may wait on the reader worker, and one after another they added up to seconds.
  const lines = await Promise.all(metas.map((meta) => deps.line(meta.id).catch(() => null)))
  const own = new Map<string, { id: string; title: string; status: string; host: string; asks?: boolean }[]>()
  for (const s of raw) {
    if (!s.masterId || !mine.has(s.masterId) || s.parentId || s.archived) continue
    let list = own.get(s.masterId)
    if (!list) own.set(s.masterId, (list = []))
    list.push({ id: s.id, title: s.title, status: statusOf(s), host: deps.hostId, ...flag(s.id) })
  }
  metas.forEach((meta, i) => {
    const line = lines[i]
    const all: MasterBrief['threads'] = [
      ...(own.get(meta.id) ?? []),
      ...deps.farThreads(meta.id).map((r) => ({ id: r.sessionId, title: r.title, status: batchThreadStatus(r.status, r.landing), host: r.environmentId }))
    ]
    const threads = all.filter((t) => t.asks || threadOut(t.status))
    const batch = deps.batch(meta.id)
    const { needs, failedStep, runningStep } = briefOfBatch(batch, now)
    const named = all.map((t) => ({ sessionId: t.id, environmentId: t.host, title: t.title }))
    const landed = landedOf(batch.landed, named, batch.finishedAt, batch.landedCount)
    const blocked = blockedOf(batch.blocked, named)
    const finish = deps.finish?.(meta.id) ?? null
    // Where the count of the batch's current pass starts: its last rest, by either of the engine's two records.
    const floor = batch.doneAt ?? batch.finishedAt ?? null
    const { seen: _seen, ...brief } = briefOfMeta({ ...meta, failure: deps.failure(meta.id) })
    masters.push({ ...brief, ...flag(meta.id), ...(batch.landedAt ? { landedAt: batch.landedAt } : {}), ...(floor ? { doneAt: floor } : {}), needs, failedStep, ...(runningStep ? { runningStep } : {}), threads, line: line?.line ?? null, lineAt: line?.at ?? null, ...(landed ? { landed } : {}), ...(blocked ? { blocked } : {}), ...(finish ? { eta: finish } : {}) })
  })
  // With a finish to give, this host also pushes its moves (`master-eta`, index.ts): a reader may show it as current.
  return { masters, out, ...(deps.finish ? { etaLive: true as const } : {}) }
}
