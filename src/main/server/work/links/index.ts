import { builtInSector } from '@shared/work/sectors'
import type { LinkCall } from '@shared/contract-crosshost'
import type { LinksAnswer, ProposalPress, WorkspaceLink } from '@shared/contract-work-links'
import { handled, NOT_HANDLED, workspaceKindOf, type WorkToolResult } from '@shared/work'
import type { Caller, WorkCtx, WorkModule } from '../modules'
import { mustBePerson } from '../outbox/person'
import { hostReadOf } from '../peer'
import { linkRunnerOf, linksHostOf, type LinksHost } from './host'
import { LINK_READ_TOOLS, linkJobsOf, notOnAWorker } from './reach'
import { codeSideIs, linksLiveElsewhere, notLinkedWords, ONLY_HE_LINKS, WORK_OFF, WORKER_JOB_READS } from './rule'
import { addLink, allLinks, dropLink, dropWorkspace, ensureLinksRows, onLinksChange, receipts, replaceCopies } from './store'

/**
 * The links pillar (docs/agents/workspace-links.md): a Work workspace of this
 * host joined to code workspaces of any host, by his press alone. A code
 * workspace's host keeps a copy of the rows that name it, pulled from each
 * Work host at start, every five minutes and on `refresh`.
 */

export const LINKS_PULL_MS = 5 * 60_000

const hostOf = (ctx: WorkCtx): LinksHost => {
  const host = linksHostOf(ctx)
  if (!host) throw new Error('work: links did not start on this host')
  return host
}

/** His press, and only his: a thread, a bridge, a peer host or an MCP key never links a workspace. */
export function mustBeHim(by: Caller): void {
  try {
    mustBePerson(by, 'admin')
  } catch {
    throw new Error(ONLY_HE_LINKS)
  }
}

/** The rows a Work host answered of each job that names a workspace of this host: the job's other repos with it, since
 *  a thread there starts into them and a start from one of them is checked here (crossHostThreads.ts `linkedDestination`). */
export function copiesFor(ctx: Pick<WorkCtx, 'host'>, host: Pick<LinksHost, 'workspaces'>, from: string, rows: readonly WorkspaceLink[], coming?: string): WorkspaceLink[] {
  const here = host.workspaces()
  const ids = new Set(here.map((w) => w.id))
  const linkIds = new Set([...(coming ? [coming] : []), ...here.flatMap((w) => (w.linkId ? [w.linkId] : []))])
  const named = rows.filter((l) => l.workHost === from && ((l.codeHost === ctx.host && ids.has(l.codeWorkspaceId)) || (!!l.codeLinkId && linkIds.has(l.codeLinkId))))
  const jobs = new Set(named.map((l) => l.workWorkspaceId))
  return rows.filter((l) => l.workHost === from && jobs.has(l.workWorkspaceId))
}

/** A host the pull could not reach, as his page says it: its name and why. */
export interface Unreached {
  host: string
  name: string
  why: string
}

/**
 * Pulls each reachable host's rows that name this host's workspaces, through the link ask (outside the bridge policy:
 * the link is the grant). A host that does not answer keeps the copy this host had and is returned, with why; so is a
 * host a copy came from that is not reachable now. `coming`: the link id of a repo about to be cloned here, whose link
 * is asked first.
 */
export async function pullLinks(ctx: WorkCtx, only?: string, coming?: string): Promise<Unreached[]> {
  const read = hostReadOf(ctx)
  const host = linksHostOf(ctx)
  if (!read?.link || !host) return []
  const reachable = read.hosts()
  const unreached: Unreached[] = []
  for (const from of only ? [only] : reachable) {
    try {
      const rows = await read.link<WorkspaceLink[]>(from, { op: 'rows' })
      replaceCopies(ctx.db, ctx.host, from, copiesFor(ctx, host, from, rows ?? [], coming))
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      ctx.log(`links: ${from} did not answer: ${why}`)
      unreached.push({ host: from, name: host.hostName(from), why })
    }
  }
  if (!only)
    for (const from of new Set(allLinks(ctx.db).map((l) => l.workHost)))
      if (from !== ctx.host && !reachable.includes(from)) unreached.push({ host: from, name: host.hostName(from), why: 'offline' })
  return unreached
}

/**
 * Another host's links ask, answered by the link and never by the bridge policy (docs/agents/workspace-links.md):
 * `rows`, this host's own rows that may name that host's workspaces (its pull keeps the jobs that do); `changed`, a job
 * host telling this one to pull it now; `call`, a linked code thread's read, checked against this host's own rows.
 */
export async function serveLinkAsk(ctx: WorkCtx, from: string, ask: { op: 'rows' | 'changed' | 'call'; call?: LinkCall }, signal: AbortSignal, coming?: string): Promise<unknown> {
  // Asked with Work off too: a worker confirms a job's code thread by these rows and has nothing else of the job.
  if (ask.op === 'changed') return pullLinks(ctx, from, coming)
  if (!ctx.enabled()) throw new Error(WORK_OFF)
  if (ask.op === 'rows') {
    // Every row of a job that may name a repo of the asker's: its other repos too, one with no link id among them, or a
    // start from that repo would read there as unlinked. The asker keeps the jobs that name its own (`copiesFor`).
    const own = allLinks(ctx.db).filter((l) => l.workHost === ctx.host)
    const jobs = new Set(own.filter((l) => l.codeHost === from || !!l.codeLinkId).map((l) => l.workWorkspaceId))
    return own.filter((l) => jobs.has(l.workWorkspaceId))
  }
  if (!ask.call) throw new Error('refused: a link call names its tool')
  return linkCall(ctx, ask.call, { kind: 'remote', caps: ['read'], peer: from }, signal)
}

/** The other hosts whose code workspaces this host's own rows name. */
export const codeHostsOf = (ctx: Pick<WorkCtx, 'db' | 'host'>): string[] =>
  [...new Set(allLinks(ctx.db).filter((l) => l.workHost === ctx.host && l.codeHost !== ctx.host).map((l) => l.codeHost))]

/** Tells a code workspace's host of a change here, so its copy follows at once; a host that is away pulls when it is back. */
export function tellCodeHost(ctx: WorkCtx, codeHost: string): void {
  if (codeHost === ctx.host) return
  const read = hostReadOf(ctx)
  void read?.link?.(codeHost, { op: 'changed' }).catch((err: unknown) => ctx.log(`links: ${codeHost} was not told of the change: ${err instanceof Error ? err.message : String(err)}`))
}

export async function setLink(ctx: WorkCtx, params: { workWorkspaceId: string; code: { host: string; workspaceId: string; linkId?: string | null; name?: string }; linked: boolean; proposal?: ProposalPress }, by: Caller): Promise<LinksAnswer> {
  mustBeHim(by)
  const host = hostOf(ctx)
  const work = host.workspaces().find((w) => w.id === params.workWorkspaceId)
  if (!work) {
    const copy = allLinks(ctx.db).find((l) => l.workWorkspaceId === params.workWorkspaceId && l.workHost !== ctx.host)
    if (copy) throw new Error(linksLiveElsewhere(copy.workName, host.hostName(copy.workHost), !(hostReadOf(ctx)?.hosts().includes(copy.workHost) ?? false)))
    throw new Error(`unknown workspace: ${params.workWorkspaceId}`)
  }
  if (workspaceKindOf(work) !== 'work') throw new Error(`refused: ${work.name} is not a job; a link starts from one`)
  if (work.home) throw new Error(linksLiveElsewhere(work.name, host.hostName(work.home), false))
  let code = { host: params.code.host, workspaceId: params.code.workspaceId, linkId: params.code.linkId ?? null, name: params.code.name ?? params.code.workspaceId }
  if (code.host === ctx.host) {
    const local = host.workspaces().find((w) => w.id === code.workspaceId)
    if (!local) throw new Error(`unknown workspace: ${code.workspaceId}`)
    if (workspaceKindOf(local) === 'work') throw new Error(`refused: ${local.name} is a job; a job links to repos`)
    code = { ...code, linkId: local.linkId ?? null, name: local.name }
  }
  const pair = { workHost: ctx.host, workWorkspaceId: work.id, codeHost: code.host, codeWorkspaceId: code.workspaceId, codeLinkId: code.linkId }
  let sectorOwner: string | undefined
  if (params.linked && work.sector && !builtInSector(work.sector)) {
    const { lifeosHostOf } = await import('../lifeos/ctx')
    const account = lifeosHostOf(ctx)?.directory.account()
    if (!account || !ctx.lifeos.authorizeSector) throw new Error('LifeOS sector is unavailable')
    const authorization = await ctx.lifeos.authorizeSector(by, work.sector, account)
    authorization.check()
    sectorOwner = ctx.lifeos.sectorGrant?.(work.id, work.sector)
    if (!sectorOwner || !host.workspaces().some(w => w.id === work.id && w.sector === work.sector) ||
      (code.host === ctx.host && !host.workspaces().some(w => w.id === code.workspaceId && (w.linkId ?? null) === code.linkId)))
      throw new Error('Workspace access changed. Review the link again.')
  }
  // A proposal is never authority. The same person check above applies to every row and to Undo.
  const press = params.proposal
  if (press) {
    const saved = receipts(ctx.db, press.id).find(r => r.index === press.index)
    const rows = allLinks(ctx.db).filter(l => codeSideIs(l, code))
    const sameJob = rows.filter(l => l.workHost === ctx.host && l.workWorkspaceId === work.id)
    if (work.name !== press.job || (work.sector ?? null) !== press.sector || code.name !== params.code.name ||
        code.linkId !== (params.code.linkId ?? null) || (params.linked
          ? press.undo || saved || (press.rest && rows.length && !sameJob.length)
          : !press.undo || saved?.grant !== press.undo || sameJob.length !== 1 || sameJob[0].id !== press.undo))
      throw new Error('Workspace access changed. Review the link again.')
  }
  if (params.linked) addLink(ctx.db, { ...pair, ...(sectorOwner ? { sectorOwner } : {}), workName: work.name, workSector: work.sector ?? null, codeName: code.name }, Date.now(), press)
  else dropLink(ctx.db, pair)
  // Every computer that may hold a copy of the repo keeps a copy of the row, not the one it names alone: each hears it
  // now, so a plain thread there gains a job, or loses one to an unlink or a second job, without waiting for its pull.
  for (const host of new Set([code.host, ...(hostReadOf(ctx)?.hosts() ?? [])])) tellCodeHost(ctx, host)
  return { links: allLinks(ctx.db), ...(press && { receipts: receipts(ctx.db, press.id) }) }
}

/**
 * A linked code thread's read of a job here, from its own host (docs/agents/workspace-links.md "See all"). The
 * caller's host is the peer the call came from, never an argument; the job is one this host's own rows link to
 * that host's workspace; the tool is on the list.
 */
export async function linkCall(
  ctx: WorkCtx,
  params: { tool: string; args: Record<string, unknown>; job: string; code: { workspaceId: string; linkId?: string | null }; sessionId: string; host?: string },
  by: Caller,
  signal: AbortSignal
): Promise<WorkToolResult> {
  if (!by.peer) throw new Error("refused: work.links.call is a repo thread's read from another computer")
  if (params.host !== undefined && params.host !== by.peer) throw new Error('refused: the call names another host as its own')
  if (!LINK_READ_TOOLS.has(params.tool)) throw new Error(`refused: ${params.tool} is not a tool a repo's thread reads across a link`)
  if (!WORKER_JOB_READS.has(params.tool) && (linksHostOf(ctx)?.worker(by.peer) ?? true)) throw new Error(notOnAWorker(params.tool))
  const code = { host: by.peer, workspaceId: params.code.workspaceId, linkId: params.code.linkId ?? null }
  const row = linksHostOf(ctx)?.workspaces().find(w => w.kind === 'work' && w.home && w.id === params.job)
  let rows: readonly WorkspaceLink[]
  if (row) {
    const { standIns } = await import('../home/standIn')
    const answer = await standIns(ctx).read(row, 'links')
    rows = answer.links!.map(l => ({ ...l, workHost: ctx.host, workWorkspaceId: row.id }))
  } else rows = allLinks(ctx.db)
  const job = linkJobsOf(rows, code).find((j) => j.host === ctx.host && j.workspaceId === params.job)
  if (!job) throw new Error(notLinkedWords('that workspace', 'this job'))
  const run = linkRunnerOf(ctx)
  if (!run) throw new Error('work: links did not start on this host')
  return run(job, params.tool, params.args, params.sessionId, signal)
}

export const links: WorkModule = {
  id: 'links',
  ensure: ensureLinksRows,
  async handle(req, ctx, by, signal) {
    switch (req.method) {
      case 'work.links.list': {
        const unreached = req.params?.refresh ? await pullLinks(ctx) : []
        return handled({ links: allLinks(ctx.db), ...(req.params?.proposalId && { receipts: receipts(ctx.db, req.params.proposalId) }), ...(unreached.length ? { unreached } : {}) } satisfies LinksAnswer)
      }
      case 'work.links.set':
        return handled(await setLink(ctx, req.params, by))
      case 'work.links.call':
        return handled(await linkCall(ctx, req.params, by, signal ?? new AbortController().signal))
    }
    return NOT_HANDLED
  },
  start(ctx) {
    const off = onLinksChange(() => ctx.push({ push: 'work.links', links: allLinks(ctx.db) }))
    let offReach: (() => void) | undefined
    try {
      // A host's link up, either way round: pull its rows, and tell it of ours so its copy heals a lost tell.
      offReach = hostReadOf(ctx)?.onReach?.((from) => {
        void pullLinks(ctx, from)
        if (codeHostsOf(ctx).includes(from)) tellCodeHost(ctx, from)
      })
    } catch (err) {
      ctx.log(`links: no word of hosts coming back (${err instanceof Error ? err.message : String(err)}); the pull runs on its period`)
    }
    // Once the links are up after a start: pull every job host, and tell every code host of this host's rows.
    const first = setTimeout(() => {
      void pullLinks(ctx)
      for (const host of codeHostsOf(ctx)) tellCodeHost(ctx, host)
    }, 10_000)
    const every = setInterval(() => void pullLinks(ctx), LINKS_PULL_MS)
    first.unref?.()
    every.unref?.()
    return () => {
      off()
      offReach?.()
      clearTimeout(first)
      clearInterval(every)
    }
  },
  workspaceRemoved(id, ctx) {
    dropWorkspace(ctx.db, ctx.host, id)
  }
}
