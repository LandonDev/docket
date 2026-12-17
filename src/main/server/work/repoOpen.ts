import { z } from 'zod'
import { realpathSync } from 'node:fs'
import type { SessionMeta } from '@shared/events'
import type { WorkspaceMeta } from '@shared/domain'
import type { WorkspaceLink } from '@shared/contract-work-links'
import { branchOf, defaultBranchOf, worktreeOf } from '../mergeBranch'
import { linkWorktreeFor } from '../orchestration'
import type { Work, WorkDeps } from './ctx'
import type { WorkTool } from './modules'
import type { StandIns } from './home/standIn'
import { allLinks } from './links/rows'
import { codeSideIs, linkBranch, notItsProjectWords, notLinkedWords } from './links/rule'
import { repoNotice } from './preamble'

const input = z.object({ workspaceId: z.string().min(1), projectId: z.string().min(1).optional() }).strict()
type Asked = z.infer<typeof input>
type Repo = NonNullable<SessionMeta['openedRepo']>
const own = 'Only your own computers can open a job repo.'
const changed = 'The job, its repo link or the checkout changed. Check the link before continuing.'
const one = 'This thread already opened a repo. Use a separate thread for another checkout.'

/** Only the presence of a link informs discovery. Opening and landing always ask the home. */
export class JobRepos {
  private readonly linked = new Set<string>()
  private readonly opening = new Set<string>()
  constructor(private work: Work, private deps: WorkDeps, private homes: Pick<StandIns, 'repoLinks'>) {}

  private job(id: string): WorkspaceMeta | undefined {
    const row = this.deps.registry.rowOf(id)
    if (row?.scope !== 'work' || row.agentType === 'reviewer') return
    const scope = this.work.ctx.scopeOf(id)
    if (!scope?.workspaceId || !scope.sector) return
    return this.deps.registry.listWorkspaces().find(w => w.kind === 'work' && w.id === scope.workspaceId && w.sector === scope.sector)
  }

  async prepare(id: string): Promise<void> {
    const job = this.job(id)
    if (!job?.home) return
    const links = await this.homes.repoLinks(job).catch(() => [])
    if (links.length) this.linked.add(job.id)
    else this.linked.delete(job.id)
  }

  tool(id: string): WorkTool | null {
    const job = this.job(id)
    if (!job || !this.deps.homeRoute?.ownHost?.()) return null
    if (job.home ? !this.linked.has(job.id) : !allLinks(this.deps.db).some(l =>
      l.workHost === this.deps.environmentId && l.workWorkspaceId === job.id && l.workSector === job.sector)) return null
    return {
      name: 'repo_open', input, readOnly: false,
      description: 'Open one repo linked to this job in a private worktree. Use a workspaceId from app_linked_workspaces and optionally a local projectId. This permanently makes sends wait for approval and enables merge_branch.',
      run: async (args, ctx) => {
        const repo = await this.open(id, input.parse(args), ctx.signal)
        return { content: [{ type: 'text', text: repoNotice(repo, id) }], structuredContent: { cwd: repo.cwd, branch: linkBranch(id), target: repo.target } }
      }
    }
  }

  private async grants(id: string) {
    const job = this.job(id)
    const allowed = () => this.deps.homeRoute?.ownHost?.() && this.work.ctx.enabled()
    if (!allowed()) throw new Error(own)
    if (!job) throw new Error(changed)
    const links = await this.homes.repoLinks(job)
    const now = this.job(id)
    if (!allowed() || now?.id !== job.id || now.sector !== job.sector || now.home !== job.home) throw new Error(changed)
    return { job, links }
  }

  private matches(l: WorkspaceLink, w: WorkspaceMeta) {
    return w.kind !== 'work' && codeSideIs(l, { host: this.deps.environmentId, workspaceId: w.id, linkId: w.linkId })
  }

  private checkout(workspace: WorkspaceMeta, projectId?: string | null) {
    const projects = this.deps.registry.listProjects().filter(p => !p.archived && p.workspaceId === workspace.id)
    const project = projectId ? projects.find(p => p.id === projectId) : null
    if (projectId && !project) throw new Error(notItsProjectWords(projectId, workspace.name, projects))
    return { base: project?.cwd ?? workspace.path, branch: project?.branch }
  }

  private async verify(id: string, repo: Repo) {
    const tree = await worktreeOf(repo.base, linkBranch(id))
    if (!tree || realpathSync(tree) !== realpathSync(repo.cwd) || await branchOf(repo.cwd) !== linkBranch(id))
      throw new Error('This thread no longer has its private checkout on its own branch.')
    const fallback = await defaultBranchOf(repo.base)
    const { job, links } = await this.grants(id)
    const code = this.deps.registry.listWorkspaces().find(w => w.id === repo.workspaceId)
    if (!code || job.sector !== repo.sector || !links.some(l => l.id === repo.linkId && this.matches(l, code))) throw new Error(changed)
    const { base, branch } = this.checkout(code, repo.projectId)
    if (base !== repo.base || (branch ?? fallback) !== repo.target) throw new Error(changed)
  }

  async check(session: SessionMeta): Promise<void> {
    const saved = this.deps.registry.rowOf(session.id)?.openedRepo
    if (!saved || JSON.stringify(session.openedRepo) !== JSON.stringify(saved)) throw new Error(changed)
    await this.verify(session.id, saved)
  }

  async open(id: string, asked: Asked, signal: AbortSignal): Promise<Repo> {
    if (!/^[\w-]+$/.test(id) || this.opening.has(id)) throw new Error('This thread cannot open another repo now.')
    this.opening.add(id)
    try {
      const { registry, store, homeRoute } = this.deps
      const { job, links } = await this.grants(id)
      const workspaces = () => registry.listWorkspaces().filter(w => w.kind !== 'work')
      const named = workspaces().find(w => w.id === asked.workspaceId)
      const link = links.find(l => named ? this.matches(l, named) : l.codeWorkspaceId === asked.workspaceId)
      if (!link) throw new Error(notLinkedWords(named?.name ?? asked.workspaceId, job.name))
      const saved = registry.rowOf(id)?.openedRepo
      if (saved) {
        if (link.id !== saved.linkId || (named && named.id !== saved.workspaceId) ||
            (asked.projectId && asked.projectId !== saved.projectId)) throw new Error(one)
        await this.verify(id, saved)
        return saved
      }
      let code = named ?? workspaces().find(w => this.matches(link, w))
      if (!code && !asked.projectId && link.codeLinkId && this.deps.fetchJobRepo &&
          (homeRoute?.box ? homeRoute.ownedPeer?.(link.codeHost) : homeRoute?.link?.()?.id === link.codeHost)) {
        const local = await this.deps.fetchJobRepo(link.codeHost, link.codeLinkId)
        code = workspaces().find(w => w.id === local && this.matches(link, w))
      }
      if (!code) throw new Error(`No linked copy of ${link.codeName} is available on this computer.`)
      const { base, branch } = this.checkout(code, asked.projectId)
      const target = branch ?? await defaultBranchOf(base)
      if (!target || target === linkBranch(id)) throw new Error('The linked checkout has no separate project branch.')
      signal.throwIfAborted()
      const cwd = await linkWorktreeFor(base, target, `link-${id}`)
      if (!cwd) throw new Error(`Could not create a private worktree for ${code.name} from ${target}.`)
      const repo = { linkId: link.id, sector: job.sector!, workspaceId: code.id, projectId: asked.projectId ?? null, target, base, cwd }
      // The tree now exists. Persist the stricter policy before yielding, even if
      // the tool is cancelled or the link disappears during the final check.
      store.openJobRepo(id, repo)
      await this.verify(id, repo)
      signal.throwIfAborted()
      return repo
    } finally {
      this.opening.delete(id)
    }
  }
}
