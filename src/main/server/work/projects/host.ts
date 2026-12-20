import { filing, shipOf } from './filing'
import { z } from 'zod'
import type { ClientRequest } from '@shared/contract'
import { builtInSector, handled, NOT_HANDLED } from '@shared/work'
import { mustBePerson } from '../../ownerAccess'
import type { WorkPartDeps } from '../ctx'
import { standIns } from '../home/standIn'
import { allLinks } from '../links/rows'
import { linksOfCode } from '../links/rule'
import { ownerTag } from '../lifeos/bindings'
import { isLifeosRow } from '../outbox/rules'
import { localJobs } from '../home/store'
import { lifeosAddress, lifeosHostOf } from '../lifeos/ctx'
import type { Caller, WorkCtx } from '../modules'
import { WorkspaceProjects } from './service'

const hosts = new WeakMap<WorkCtx, { service: WorkspaceProjects; deps: WorkPartDeps }>()

// projects:create has no retry key. The job's own add_project tool journals the
// key and returns the first result even after a lost response or a host restart.
export function addedProject(result: { content: unknown[]; isError?: boolean }, sector: string): string {
  const part = z.object({ type: z.literal('text'), text: z.string() }).safeParse(result.content[0])
  if (result.isError || !part.success) throw new Error('LifeOS did not confirm the project.')
  return z.object({ id: z.string().min(1), sector: z.literal(sector) }).parse(JSON.parse(part.data.text)).id
}

export function projectsPart(ctx: WorkCtx, deps: WorkPartDeps): void {
  if (!ctx.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_projects'").get()) return
  deps.registry.workspaceProject = (row, session) => filing(ctx, deps.registry.listWorkspaces(), row, session)
  // The batch engine's read of a project's ship steps, here on the job's home where he saved them (batch.ts `ship`).
  deps.registry.workspaceShip = (row, session) => shipOf(ctx, deps.registry.listWorkspaces(), row, session)
  if (deps.homeRoute) deps.registry.remoteProjectRules = (row, session) => {
    if (!ctx.enabled() || row.preambleEnabled === false) return
    const spaces = deps.registry.listWorkspaces()
    const space = spaces.find(w => w.id === row.workspaceId)
    if (!space) return
    if (space.kind === 'work') {
      if (!row.lifeosProjectId || !space.home || space.home === ctx.host) return
      return standIns(ctx).projectRulesFor(row, space, space).catch(() => undefined)
    }
    if (!row.linkId || !space.linkId) return
    // Decide synchronously from the local copies. No link means no promise,
    // timer or request on the path to storing the first user message.
    const from = session.linkFrom
    const job = from?.projectSector
      ? spaces.find(w => w.kind === 'work' && w.id === from.workspaceId && w.sector === from.projectSector)
      : undefined
    if (from?.projectSector && !job?.home) return
    const links = linksOfCode(allLinks(ctx.db), { host: ctx.host, workspaceId: space.id, linkId: space.linkId })
      .filter(l => job ? l.workHost === job.home && l.workSector === job.sector
        : !from || (l.workHost === from.host && l.workWorkspaceId === from.workspaceId))
    const link = links[0]
    if (links.length !== 1 || !link?.workSector || link.workHost === ctx.host) return
    return standIns(ctx).projectRulesFor(row, space, job ?? link).catch(() => undefined)
  }
  const life = () => lifeosHostOf(ctx)
  const service = new WorkspaceProjects(ctx.db, {
    async check(workspaceId) {
      if (!ctx.enabled()) throw new Error('Work is off on this host.')
      const row = deps.registry.listWorkspaces().find(w => w.id === workspaceId)
      if (!row || row.kind !== 'work' || !row.sector || row.home) throw new Error('Open this workspace on its home computer.')
      const sector = row.sector
      const sectorOwner = builtInSector(sector) ? undefined : localJobs(ctx.db, ctx.host, [row])[0]?.sectorOwner
      if (!builtInSector(sector) && (!sectorOwner || (ctx.lifeos.connected() && ctx.lifeos.sectorGrant?.(row.id, sector) !== sectorOwner)))
        throw new Error('Check the LifeOS account for this workspace.')
      await standIns(ctx).checkProjectHome(row, { sector, sectorOwner })
      return { host: ctx.host, workspaceId, sector, sectorOwner }
    },
    account() {
      const account = life()?.directory.account()
      return account ? ownerTag(account) : null
    },
    async life({ sector }) {
      const rows = await ctx.lifeos.owner().query<unknown>('projects:list', { sector })
      return z.array(z.object({ _id: z.string(), name: z.string(), status: z.string(), sector: z.literal(sector) })).parse(rows)
    },
    async add({ workspaceId, sector }, name, key) {
      const ready = life()?.keys.list().find(row => row.workspaceId === workspaceId && row.state === 'ready')
      const id = ready?.addonId
      const addon = id && deps.addons?.get(id)
      if (!id || !ready || !ready.sectors.includes(sector) || ready.sectors.length !== 1 || !deps.addonHost ||
          !deps.addons || !addon || !addon.enabled || addon.workspaceId !== workspaceId ||
          !isLifeosRow(deps.addons, addon, lifeosAddress().mcpUrl))
        throw new Error('The LifeOS connection is not ready.')
      return addedProject(await deps.addonHost.call(id, 'add_project', { sector, name, key }), sector)
    },
    code: (repoId, name, repo, linkId, lifeId) => deps.registry.createProject(repoId, name, repo.mode, {
      linkId, ...(lifeId ? { lifeosProjectId: lifeId } : {}),
      ...(repo.mode === 'worktree' ? { branch: repo.branch, baseRef: repo.baseRef } : {})
    }),
    file: (id, lifeId) => deps.registry.fileCodeProject(id, lifeId)
  })
  hosts.set(ctx, { service, deps })
  deps.whileOn(() => {
    let running = false
    const retry = () => {
      if (running || !ctx.enabled()) return
      running = true
      void service.retry().catch(() => ctx.log('Could not check pending workspace projects.')).finally(() => { running = false })
    }
    const timer = setInterval(retry, 60_000)
    timer.unref()
    const off = life()?.keys.onChange(retry)
    retry()
    return () => { clearInterval(timer); off?.() }
  })
}

export async function workspaceProjectRequest(req: ClientRequest, ctx: WorkCtx, by: Caller) {
  switch (req.method) {
    case 'work.projects.list':
    case 'work.projects.propose':
    case 'work.projects.apply':
    case 'work.projects.create':
    case 'work.projects.edit':
    case 'work.projects.setSteps': {
      mustBePerson(by, req.method === 'work.projects.list' || req.method === 'work.projects.propose' ? 'approve' : 'admin')
      if (by.fromThread || by.client === 'phone' || by.via) throw new Error('Review projects in your own window.')
      const host = hosts.get(ctx)
      if (!host) throw new Error('Workspace projects did not start.')
      const { service, deps } = host
      switch (req.method) {
        case 'work.projects.list': {
          const row = deps.registry.listWorkspaces().find(w => w.id === req.params.workspaceId)
          if (row?.home) return handled((await standIns(ctx).read(row, 'projects')).projects!)
          return handled(await service.list(req.params.workspaceId))
        }
        case 'work.projects.propose': return handled(await service.propose(req.params))
        case 'work.projects.apply': return handled(await service.apply(req.params))
        case 'work.projects.create': return handled(await service.create(req.params))
        case 'work.projects.edit': return handled(await service.edit(req.params))
        case 'work.projects.setSteps': return handled(await service.setSteps(req.params))
      }
    }
    default: return NOT_HANDLED
  }
}
