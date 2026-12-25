import type { ProjectMeta, WorkspaceMeta } from '@shared/domain'
import type { SessionMeta } from '@shared/events'
import { BatchStepSpecSchema, type ProjectShip } from '@shared/contract-batch'
import { z } from 'zod'
import { builtInSector } from '@shared/work'
import type { WorkCtx } from '../modules'
import { compiled } from '../../compiled'
import { codeSideIs } from '../links/rule'
import { allLinks } from '../links/rows'
import { activeRules } from '../rules/store'
import { localRef } from './catalog'
import { projectRules } from './proposal'

/** The one workspace project a row files under, found through a live link of the job: none when two or none match. */
function matchOf(ctx: WorkCtx, spaces: WorkspaceMeta[], row: ProjectMeta, session?: SessionMeta) {
  const space = spaces.find(w => w.id === row.workspaceId)
  if (!space || !ctx.enabled()) return
  const work = space.kind === 'work'
  const ref = work ? row.lifeosProjectId : row.linkId
  if (work && !ref) return
  const fallback = work ? ref! : localRef(ctx.host, row.id)
  const hits = compiled(ctx.db, `SELECT p.sector, p.rules, p.state, p.id, p.name, p.steps, p.rowid AS ord FROM workspace_projects p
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
  return { space, work, ...jobs[0]! }
}

/** Membership never grants repo access. A revoked link also stops supplying rules. */
export function filing(ctx: WorkCtx, spaces: WorkspaceMeta[], row: ProjectMeta, session?: SessionMeta) {
  const found = matchOf(ctx, spaces, row, session)
  if (!found) return
  const { space, work, job, hit } = found
  const linked = row.lifeosProjectId && compiled(ctx.db, `SELECT 1 FROM workspace_project_members
    WHERE project_id=? AND kind='lifeos' AND ref=?`).get(hit.id!, row.lifeosProjectId)
  return {
    fromJob: !work && linked && !row.archived && hit.state === 'active' ? { host: ctx.host, workspaceId: job.id } : undefined,
    rules: hit.rules ? projectRules(String(hit.rules), [...activeRules(ctx.db, job.id), job.preamble ?? '', space.preamble ?? '', row.preamble ?? '']) : ''
  }
}

const storedSteps = z.array(BatchStepSpecSchema).max(32)

/**
 * The ship steps of the project a row files under (docs/agents/master-threads.md), as he saved them: none for a project
 * with no steps, a finished one, or a row no live link files. With the thread's session, a thread born from one job
 * is never given another job's steps (`linkFrom.projectSector`), as for its rules. A row that cannot be read is no steps, never a guess.
 */
export function shipOf(ctx: WorkCtx, spaces: WorkspaceMeta[], row: ProjectMeta, session?: SessionMeta): ProjectShip | null {
  const found = matchOf(ctx, spaces, row, session)
  if (!found || found.hit.state !== 'active') return null
  let steps
  try {
    steps = storedSteps.parse(JSON.parse(String(found.hit.steps)))
  } catch {
    return null
  }
  if (!steps.length) return null
  return { id: String(found.hit.id), name: String(found.hit.name), order: Number(found.hit.ord), steps }
}
