import { sweepHistory } from './jobHistory'
import { clearAbandonedJobCopies, dropJobCopies } from './farCopy'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { StandInRequest } from '@shared/contract-work-home'
import { fencedSession, projectThread, sessionScopeOf, type WorkScope } from '@shared/work'
import { builtInSector } from '@shared/work/ids'
import { jobName } from '../../jobAuthority'
import type { WorkPartDeps } from '../ctx'
import { accountTag } from '../lifeos/ctx'
import { sameJob } from '../home/rule'
import { standIns } from '../home/standIn'
import type { WorkspaceMeta } from '@shared/domain'
import type { WorkCtx } from '../modules'
import { asJob, plainJobNow, scopeFactsOf, workspaceOfSession } from '../scope'

export const JOB_FILES = 'jobFolder'
export const TAKE_JOB_FILES = 'takeJobFolder'
/** The same single-use ticket, for a LifeOS document that the box serves (docs/far.ts). */
export const JOB_DOCS = 'jobDocuments'
/** The same ticket, for a LifeOS call or the list of LifeOS's tools, which the job's home answers under the key it holds (lifeos/far.ts). */
export const JOB_LIFEOS = 'jobLifeos'
const docsDenied = 'Only a running thread of a job on one of your own computers can ask for its documents.'

/** A call that did not come back. `sent`: the other computer took the request, so what it did is not known here. */
export class DocsAway extends Error {
  constructor(words: string, readonly sent: boolean) {
    super(words)
  }
}
/** The job's home did not answer a LifeOS call. `sent`: it took the request, so what LifeOS did is not known here. */
export class LifeosAway extends Error {
  constructor(words: string, readonly sent: boolean) {
    super(words)
  }
}
const lifeosDenied = 'Only a running thread of this job on one of your own computers can use its LifeOS.'
const denied = 'Only a running thread of this job on one of your own computers can use its folder.'
const check = (ok: unknown): void => { if (!ok) throw new Error(denied) }
const offline = 'That computer is not connected.'
const linked = (ok: unknown): void => { if (!ok) throw new Error(offline) }

/** The job's folder refused this thread: asking again changes nothing. */
export class FolderRefused extends Error {}
/** The home did not answer. `sent`: the request had left this computer, so what the home did is not known here. */
export class FolderAway extends Error {
  constructor(words: string, readonly sent: boolean) {
    super(words)
  }
}
const id = z.string().min(1).max(200)
const envelope = z.object({
  source: id, session: id, workspace: id, home: id, job: StandInRequest.shape.job, request: z.unknown()
}).strict()
type Envelope = z.infer<typeof envelope>
type Send = (host: string, verb: string, ticket: string) => Promise<unknown>

/** What a LifeOS ask stands on, read afresh each time it is looked at: this computer's stand-in of the job, the thread, and the request. */
export interface LifeosAsk { job: WorkspaceMeta; session: string; request: unknown }
const links = new WeakMap<WorkCtx, ReturnType<typeof jobFileLink>>()
/** This host's side of the link, for the parts beside the files pillar (lifeos/far.ts). */
export const jobLinkOf = (ctx: WorkCtx) => links.get(ctx)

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
  const checkHome = (e: Envelope, docs = false) => {
    // A document is the box's to serve, also for a thread on the job's own home.
    check(ctx.enabled() && route?.ownHost?.() && (docs || e.source !== e.home))
    if (!route?.box) return
    const row = ctx.db.prepare('SELECT home, sector_owner FROM work_job_homes WHERE sector=?').get(e.job.sector)
    check(row && row.home === e.home && (row.sector_owner ?? undefined) === e.job.sectorOwner)
    check(e.source === ctx.host || peer(e.source))
    linked(docs || e.home === ctx.host || peer(e.home))
  }
  async function offer(host: string, take: () => Envelope | Promise<Envelope>, verb = JOB_FILES) {
    linked(peer(host))
    const ticket = randomUUID()
    pending.set(ticket, { host, take })
    try {
      const answer = await send(host, verb, ticket)
      linked(peer(host))
      return answer
    } finally { pending.delete(ticket) }
  }

  /** The thread's call as it stands now: its own live row, its job and that job's binding, checked at each look. */
  const callOf = async (scope: WorkScope, home: string | null, request: unknown, signal?: AbortSignal): Promise<Envelope> => {
    const docs = home === null
    const no = docs ? docsDenied : denied
    const thread = deps.registry.get(scope.sessionId)
    const plain = !!thread && !fencedSession(thread)
    if (signal?.aborted || !thread || thread.archived || thread.agentType === 'reviewer') throw new Error(no)
    // A project, or his own plain thread there, runs in the code checkout. The home must confirm the
    // grant again when it takes the ticket, before it sees the request.
    const row = sessionScopeOf(thread) === 'work' ? workspaceOfSession(facts, thread)
      : projectThread(thread) ? await deps.registry.projectSites?.confirm(thread) : plain ? await asJob([thread.id], scope.workspaceId, async () => (await deps.registry.projectSites?.confirm(thread)) ?? plainJobNow(facts, thread)) : null
    if (signal?.aborted || !row || row.kind !== 'work' || row.id !== scope.workspaceId || (!docs && row.home !== home) ||
        !row.sector || row.sector !== scope.sector) throw new Error(no)
    const e = { source: ctx.host, session: thread.id, workspace: row.id, home: row.home ?? ctx.host, job: standIns(ctx).checkLocal(row), request }
    checkHome(e, docs)
    return e
  }

  const link = {
    /** Asks the job's home for LifeOS: its tools, or one call of a thread here. `ask` throws once the thread may not. */
    async lifeos(ask: () => LifeosAsk, signal?: AbortSignal) {
      let sent = false
      const look = (): Envelope => {
        if (signal?.aborted) throw new Error('Cancelled.')
        const { job, session, request } = ask()
        if (!job.home) throw new Error(lifeosDenied)
        const e = { source: ctx.host, session, workspace: job.id, home: job.home, job: standIns(ctx).checkLocal(job), request }
        checkHome(e)
        return e
      }
      const before = look()
      try {
        const next = route?.box ? before.home : route?.link?.()?.id
        linked(next)
        return await offer(next!, () => {
          const now = look()
          check(sameJob(before.job, now.job) && before.home === now.home)
          sent = true
          return now
        }, JOB_LIFEOS)
      } catch (err) {
        const why = err instanceof Error ? err.message : String(err)
        if (signal?.aborted) throw new Error('Cancelled.')
        if (why === denied) throw new Error(lifeosDenied)
        if (/unknown Work method/i.test(why)) throw new LifeosAway(`Update Docket on ${jobName(ctx.db, before.home)} first.`, false)
        // The box says so of a home it has no link to: it took the request and could not pass it on.
        throw new LifeosAway(why === offline ? '' : why.replace(/\s+/g, ' '), sent && why !== offline)
      }
    },
    /** Asks the box, which serves LifeOS's documents, to run a document tool for this thread. */
    async docs(scope: WorkScope, server: string, ask: unknown, signal?: AbortSignal) {
      let sent = false
      const request = { ...(ask as object), account: accountTag(ctx) }
      try {
        const before = await callOf(scope, null, request, signal)
        if (route?.box || route?.link?.()?.id !== server) throw new Error(docsDenied)
        return await offer(server, async () => {
          const now = await callOf(scope, null, request, signal)
          check(sameJob(before.job, now.job))
          sent = true
          return now
        }, JOB_DOCS)
      } catch (err) {
        // The folder's own refusal says nothing of a document; what is told is that the box did not answer.
        const why = err instanceof Error ? err.message : String(err)
        throw new DocsAway(why === denied || why === offline ? '' : why, sent)
      }
    },
    async start(scope: WorkScope, home: string, request: unknown, signal?: AbortSignal) {
      const current = () => callOf(scope, home, request, signal)
      let asked = false
      let sent = false
      try {
        const before = await current()
        asked = true
        const next = route?.box ? home : route?.link?.()?.id
        if (!next) throw new Error(offline)
        const result = await offer(next, async () => {
          const now = await current()
          check(sameJob(before.job, now.job))
          sent = true
          return now
        })
        check(sameJob(before.job, (await current()).job))
        return result
      } catch (err) {
        if (signal?.aborted) throw new Error('Cancelled.')
        const why = err instanceof Error ? err.message : ''
        // A thread refused before the home was asked says nothing of the home: no other thread's copy closes for it.
        dropJobCopies(ctx, home, asked ? undefined : scope.sessionId)
        const words = `The job folder on ${jobName(ctx.db, home)} is out of reach. Retry when Work is available there. ${why}`
        // The box says so of a home it has no link to: it took the request and could not pass it on.
        throw why === denied ? new FolderRefused(words) : new FolderAway(words, sent && why !== offline)
      }
    },
    async receive(from: string, verb: string, raw: unknown) {
      if (!ctx.enabled()) throw new Error('Work is off on that computer.')
      if (!peer(from) || typeof raw !== 'string') throw new Error(denied)
      if (verb === TAKE_JOB_FILES) {
        const entry = pending.get(raw)
        if (!entry || entry.host !== from) throw new Error(denied)
        pending.delete(raw)
        return entry.take()
      }
      if (verb === JOB_DOCS) {
        // The box alone serves LifeOS's documents, and it alone knows whose computer asks and where the job lives.
        check(route?.box)
        const e = envelope.parse(await send(from, TAKE_JOB_FILES, raw))
        const { no, serveDocs } = await import('../docs/far')
        try {
          check(peer(from) && e.source === from)
          checkHome(e, true)
        } catch {
          return no(docsDenied)
        }
        return serveDocs(ctx, { source: e.source, session: e.session, sector: e.job.sector }, e.request)
      }
      check(verb === JOB_FILES || verb === JOB_LIFEOS)
      const e = envelope.parse(await send(from, TAKE_JOB_FILES, raw))
      const validate = () => {
        check(peer(from) && (route?.box ? e.source === from : e.home === ctx.host))
        checkHome(e)
      }
      validate()
      if (e.home !== ctx.host) {
        const answer = await offer(e.home, () => { validate(); return e }, verb)
        validate()
        return answer
      }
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
      if (verb === JOB_LIFEOS) {
        const { serveLifeos } = await import('../lifeos/far')
        const answer = await serveLifeos(ctx, deps, row, { source: e.source, session: e.session }, e.request)
        guard()
        return answer
      }
      const { serveJobFolder } = await import('./jobFolder')
      const reply = await serveJobFolder(ctx, row, [e.source, e.workspace, e.session], e.request, guard)
        .catch(err => ({ result: { isError: true, content: [{ type: 'text', text: err instanceof Error ? err.message : 'This file could not be opened.' }] } }))
      guard()
      return reply
    }
  }
  links.set(ctx, link)
  return link
}
