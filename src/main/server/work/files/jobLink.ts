import { sweepHistory } from './jobHistory'
import { clearAbandonedJobCopies, dropJobCopies } from './farCopy'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { StandInRequest } from '@shared/contract-work-home'
import { fencedSession, projectThread, sessionScopeOf, type WorkScope } from '@shared/work'
import { builtInSector } from '@shared/work/ids'
import { jobName } from '../../jobAuthority'
import type { WorkPartDeps } from '../ctx'
import { sameJob } from '../home/rule'
import { standIns } from '../home/standIn'
import type { WorkCtx } from '../modules'
import { scopeFactsOf, workspaceOfSession } from '../scope'

export const JOB_FILES = 'jobFolder'
export const TAKE_JOB_FILES = 'takeJobFolder'
const denied = 'Only a running Work thread of this job on one of your own computers can use its folder.'
const check = (ok: unknown): void => { if (!ok) throw new Error(denied) }
const id = z.string().min(1).max(200)
const envelope = z.object({
  source: id, session: id, workspace: id, home: id, job: StandInRequest.shape.job, request: z.unknown()
}).strict()
type Envelope = z.infer<typeof envelope>
type Send = (host: string, verb: string, ticket: string) => Promise<unknown>

/**
 * The socket is the identity. A request carries only a random, single-use
 * ticket. Call back over the registered link for the live thread's request.
 * A window cannot supply a sector, a session, a path or a press on this wire.
 * Between desktops the box checks both registrations and the home map.
 */
export function jobFileLink(ctx: WorkCtx, deps: WorkPartDeps, send: Send) {
  const route = deps.homeRoute
  deps.whileOn(() => {
    clearAbandonedJobCopies(ctx)
    sweepHistory(ctx)
    const close = (thread: string) => dropJobCopies(ctx, undefined, thread)
    const offMeta = deps.registry.onMeta?.(session => { if (session.archived) close(session.id) })
    const offRemoved = deps.registry.onRemoved?.(ids => ids.forEach(close))
    return () => {
      offMeta?.()
      offRemoved?.()
      dropJobCopies(ctx)
    }
  })
  const facts = scopeFactsOf(deps.registry)
  const pending = new Map<string, { host: string; take: () => Envelope | Promise<Envelope> }>()
  const peer = (host: string) => !!route?.ownHost?.() && (route.box ? !!route.ownedPeer?.(host)
    : route.link?.()?.id === host && !!route.link()?.connected)
  const checkHome = (e: Envelope) => {
    check(ctx.enabled() && route?.ownHost?.() && e.source !== e.home)
    if (!route?.box) return
    const row = ctx.db.prepare('SELECT home, sector_owner FROM work_job_homes WHERE sector=?').get(e.job.sector)
    check(row && row.home === e.home && (row.sector_owner ?? undefined) === e.job.sectorOwner)
    check(e.source === ctx.host || peer(e.source))
    check(e.home === ctx.host || peer(e.home))
  }
  async function offer(host: string, take: () => Envelope | Promise<Envelope>) {
    check(peer(host))
    const ticket = randomUUID()
    pending.set(ticket, { host, take })
    try {
      const answer = await send(host, JOB_FILES, ticket)
      check(peer(host))
      return answer
    } finally { pending.delete(ticket) }
  }

  return {
    async start(scope: WorkScope, home: string, request: unknown, signal?: AbortSignal) {
      const current = async () => {
        const thread = deps.registry.get(scope.sessionId)
        if (signal?.aborted || !thread || thread.archived || !fencedSession(thread) || thread.agentType === 'reviewer') throw new Error(denied)
        // A project runs in the code checkout. The home must confirm the
        // grant again when it takes the ticket, before it sees the request.
        const row = sessionScopeOf(thread) === 'work' ? workspaceOfSession(facts, thread)
          : projectThread(thread) ? await deps.registry.projectSites?.confirm(thread) : null
        if (signal?.aborted || !row || row.kind !== 'work' || row.id !== scope.workspaceId || row.home !== home ||
            !row.sector || row.sector !== scope.sector) throw new Error(denied)
        const job = standIns(ctx).checkLocal(row)
        const e = { source: ctx.host, session: thread.id, workspace: row.id, home, job, request }
        checkHome(e)
        return e
      }
      try {
        const before = await current()
        const next = route?.box ? home : route?.link?.()?.id
        if (!next) throw new Error(denied)
        const result = await offer(next, async () => {
          const now = await current()
          check(sameJob(before.job, now.job))
          return now
        })
        check(sameJob(before.job, (await current()).job))
        return result
      } catch (err) {
        if (signal?.aborted) throw new Error('Cancelled.')
        dropJobCopies(ctx, home)
        throw new Error(`The job folder on ${jobName(ctx.db, home)} is out of reach. Retry when Work is available there. ${err instanceof Error ? err.message : ''}`)
      }
    },
    async receive(from: string, verb: string, raw: unknown) {
      if (!ctx.enabled() || !peer(from) || typeof raw !== 'string') throw new Error(denied)
      if (verb === TAKE_JOB_FILES) {
        const entry = pending.get(raw)
        if (!entry || entry.host !== from) throw new Error(denied)
        pending.delete(raw)
        return entry.take()
      }
      check(verb === JOB_FILES)
      const e = envelope.parse(await send(from, TAKE_JOB_FILES, raw))
      const validate = () => {
        check(peer(from) && (route?.box ? e.source === from : e.home === ctx.host))
        checkHome(e)
      }
      validate()
      if (e.home !== ctx.host) {
        const answer = await offer(e.home, () => { validate(); return e })
        validate()
        return answer
      }
      const { serveJobFolder } = await import('./jobFolder')
      const workspace = () => {
        validate()
        const row = facts.workspaces().find(w => w.kind === 'work' && !w.home && w.sector === e.job.sector)
        if (!row || !sameJob(e.job, standIns(ctx).checkLocal(row)) ||
            (!builtInSector(e.job.sector) && ctx.lifeos.sectorGrant?.(row.id, e.job.sector) !== e.job.sectorOwner))
          throw new Error(denied)
        return row
      }
      const row = workspace()
      const guard = () => {
        const now = workspace()
        check(now.id === row.id && now.path === row.path)
      }
      const reply = await serveJobFolder(ctx, row, [e.source, e.workspace, e.session], e.request, guard)
        .catch(err => ({ result: { isError: true, content: [{ type: 'text', text: err instanceof Error ? err.message : 'This file could not be opened.' }] } }))
      guard()
      return reply
    }
  }
}
