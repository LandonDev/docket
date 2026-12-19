import type { ProjectMeta, WorkspaceMeta } from '@shared/domain'
import type { SessionMeta } from '@shared/events'
import { builtInSector } from '@shared/work'
import type { WorkCtx } from '../modules'
import { codeSideIs } from '../links/rule'
import { allLinks } from '../links/rows'
import { activeRules } from '../rules/store'
import { localRef } from './catalog'
import { projectRules } from './proposal'

/** Membership never grants repo access. A revoked link also stops supplying rules. */
export function filing(ctx: WorkCtx, spaces: WorkspaceMeta[], row: ProjectMeta, session?: SessionMeta) {
  const space = spaces.find(w => w.id === row.workspaceId)
  if (!space || !ctx.enabled()) return
  const work = space.kind === 'work'
  const ref = work ? row.lifeosProjectId : row.linkId
  if (work && !ref) return
  const fallback = work ? ref! : localRef(ctx.host, row.id)
  const hits = ctx.db.prepare(`SELECT p.sector, p.rules, p.state, p.id FROM workspace_projects p
    JOIN workspace_project_members m ON p.id=m.project_id WHERE m.kind=? AND m.ref IN (?,?)`)
    .all(work ? 'lifeos' : 'code', ref ?? fallback, fallback)
  const jobs = hits.flatMap(hit => {
    const job = spaces.find(w => w.sector === hit.sector && w.kind === 'work' && !w.home)
    if (!job?.sector || (session?.linkFrom?.projectSector && job.sector !== session.linkFrom.projectSector)) return []
    const sectorOwner = builtInSector(job.sector) ? undefined : ctx.lifeos.sectorGrant?.(job.id, job.sector)
    if (!builtInSector(job.sector) && !sectorOwner) return []
    if (work ? job.id !== space.id : !allLinks(ctx.db).some(l => l.workHost === ctx.host && l.workWorkspaceId === job.id &&
        l.workSector === job.sector && l.sectorOwner === sectorOwner &&
        codeSideIs(l, { host: ctx.host, workspaceId: space.id, linkId: space.linkId }))) return []
    return [{ job, hit }]
  })
  if (jobs.length !== 1) return
  const { job, hit } = jobs[0]!
  const linked = row.lifeosProjectId && ctx.db.prepare(`SELECT 1 FROM workspace_project_members
    WHERE project_id=? AND kind='lifeos' AND ref=?`).get(hit.id!, row.lifeosProjectId)
  return {
    fromJob: !work && linked && !row.archived && hit.state === 'active' ? { host: ctx.host, workspaceId: job.id } : undefined,
    rules: hit.rules ? projectRules(String(hit.rules), [...activeRules(ctx.db, job.id), job.preamble ?? '', space.preamble ?? '', row.preamble ?? '']) : ''
  }
}
