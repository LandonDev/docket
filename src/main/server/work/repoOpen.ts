import { z } from 'zod'
import { realpathSync } from 'node:fs'
import { projectThread } from '@shared/work/ids'
import { isWorker } from '../../worker'
import type { LinkFrom, SessionMeta, SessionRepo } from '@shared/events'
import type { WorkspaceMeta } from '@shared/domain'
import type { WorkspaceLink } from '@shared/contract-work-links'
import { openedReposOf as checkouts } from '@shared/openedRepos'
import { branchOf, defaultBranchOf, worktreeOf } from '../mergeBranch'
import { linkWorktreeFor, readWorktreeFor } from '../orchestration'
import { noBranchWords, repoFolder } from '../plainFolder'
import { namedRows } from '../projectLinks'
import type { Work, WorkDeps } from './ctx'
import type { WorkTool } from './modules'
import type { StandIns } from './home/standIn'
import { allLinks } from './links/rows'
import { asJob, plainJobNow, plainJobsOf, plainRepoOf, repoLifeosOf, scopeFactsOf } from './scope'
import { codeSideIs, linkBranch, notItsProjectWords, notLinkedWords } from './links/rule'
import { REPO_SEND_RULE, repoNotice } from './preamble'

const input = z.object({ workspaceId: z.string().min(1), projectId: z.string().min(1).optional(), mode: z.enum(['read', 'write']).optional() }).strict()
// No paths cross this boundary. Both computers resolve the grant and checkout themselves.
const name = z.string().min(1).max(255)
const ticket = z.object({
  id: z.string().regex(/^[\w-]+$/), home: name, job: name, sector: name, grant: name, workspaceLink: name,
  projectLink: name.nullable(), target: name, opened: z.boolean(), keyed: z.literal(true).optional()
}).strict()
export type ProjectTicket = z.infer<typeof ticket>
type Asked = z.infer<typeof input>
/** Each job's links as its home was asked for them once, by the job's id here. */
export type AskedLinks = Map<string, Promise<WorkspaceLink[]>>
const own = 'Only your own computers can open a job repo.'
const changed = 'The job, its repo link or the checkout changed. Check the link before continuing.'

/** Only the presence of a link informs discovery. Opening and landing always ask the home. */
export class JobRepos {
  private readonly linked = new Set<string>()
  private readonly opening = new Map<string, Promise<SessionRepo>>()
  constructor(private work: Work, private deps: WorkDeps, private homes: Pick<StandIns, 'repoLinks' | 'projectJob'>) {}

  /** Resolve a remote job first. Only its home may name a checkout to fetch.
   * The stamp sees the local id and this one job's links, as its home just gave them: the thread's repo, and the repo
   * its starter works in, which may be another of the job's. */
  async birth(from: Pick<LinkFrom, 'host' | 'workspaceId'>, workspaceId: string) {
    const { registry, environmentId: host } = this.deps
    const codes = () => registry.listWorkspaces().filter(w => w.kind !== 'work')
    const local = codes().find(w => w.id === workspaceId)
    const matches = (l: WorkspaceLink) => local ? this.matches(l, local) : l.codeWorkspaceId === workspaceId
    const job = await this.homes.projectJob(from, matches)
    const all = (await this.homes.repoLinks(job)).filter(l => from.host === host || l.workWorkspaceId === from.workspaceId)
    const links = all.filter(matches)
    if (links.length !== 1) throw new Error(changed)
    const link = links[0]
    let code = local ?? codes().find(w => this.matches(link, w))
    if (!code && link.codeLinkId && this.deps.fetchJobRepo) {
      const id = await this.deps.fetchJobRepo(link.codeHost, link.codeLinkId)
      code = codes().find(w => w.id === id && this.matches(link, w))
    }
    if (!code || !this.deps.homeRoute?.ownHost?.()) throw new Error(changed)
    return { code, from: { host, workspaceId: job.id }, links: all.map(l => ({ ...l, workHost: host, workWorkspaceId: job.id })) }
  }

  /** Whether a thread's job still holds it: true for one that needs no link. Throws when the job's home does not answer. `asked`: the links already asked for in one pass, by job. */
  async stands(session: SessionMeta, asked?: AskedLinks): Promise<boolean> {
    if (!this.asksHome(session)) return true
    return !!(await this.jobOver(session, asked))
  }

  /** A thread in a repo whose job's home says, each time, whether the repo is still that job's: a project thread, and
   *  his own plain thread on a computer that only stands in for the job (its copy of the link can lag his unlink). */
  private asksHome(session: SessionMeta): boolean {
    return projectThread(session) || !!plainJobNow(scopeFactsOf(this.deps.registry), session)?.home
  }

  async confirm(session: SessionMeta) {
    if (!this.asksHome(session)) return
    const job = await this.jobOver(session)
    if (!job) throw new Error(changed)
    return job
  }

  /** Throws unless the home says the repo of a plain thread is still the job's: for the LifeOS key of that job
   *  (`jobId`, its id here) this computer holds, which the thread uses whether or not he keeps work and code apart, as it uses the repo's at home
   *  (addons/scope.ts `withJobKeys`). */
  async confirmKey(session: SessionMeta, jobId: string): Promise<void> {
    const facts = scopeFactsOf(this.deps.registry)
    const code = plainRepoOf(facts, session)
    const id = code && repoLifeosOf(facts, code.id).find(j => j === jobId)
    const job = id && this.deps.registry.listWorkspaces().find(w => w.id === id)
    if (!code || !job || !(await this.homes.repoLinks(job)).some(l => this.matches(l, code))) throw new Error(changed)
  }

  /** The job of a thread in a repo as its home says it now; null once its link to the repo is gone. */
  private async jobOver(session: SessionMeta, asked: AskedLinks = new Map()): Promise<WorkspaceMeta | null> {
    const { registry, environmentId } = this.deps
    const from = projectThread(session) ? session.linkFrom! : null
    const job = from ? registry.listWorkspaces().find(w => w.id === from.workspaceId && w.kind === 'work') : plainJobNow(scopeFactsOf(registry), session)
    const workspaceId = session.projectId ? registry.getProject(session.projectId)?.workspaceId : session.workspaceId
    const code = registry.listWorkspaces().find(w => w.id === workspaceId)
    if (!job || !code || (from && (from.host !== environmentId || job.sector !== from.projectSector))) return null
    const links = asked.get(job.id) ?? this.homes.repoLinks(job)
    asked.set(job.id, links)
    if (!(await links).some(l => this.matches(l, code))) return null
    return job
  }

  /** Runs `run` for the job a repo was opened for, where the thread's own repo has several (scope.ts `asJob`). */
  private forJobOf<T>(id: string, sector: string, run: () => T): T {
    const row = this.deps.registry.rowOf(id)
    const jobs = row ? plainJobsOf(scopeFactsOf(this.deps.registry), row) : []
    return asJob([id], jobs.length > 1 ? jobs.find(j => j.sector === sector)?.id : null, run)
  }

  /** The job of a project thread by its home's own ids, once the home has confirmed the thread's repo. */
  async homeOf(session: SessionMeta): Promise<Pick<LinkFrom, 'host' | 'workspaceId'>> {
    const { registry, environmentId: host } = this.deps
    const workspaces = registry.listWorkspaces()
    const code = workspaces.find(w => w.id === ((session.projectId ? registry.getProject(session.projectId)?.workspaceId : null) ?? session.workspaceId))
    // The job lives here: this computer's own rows are its word, and nothing outside is asked.
    const own = session.linkFrom?.host === host && workspaces.find(w => w.id === session.linkFrom!.workspaceId && w.kind === 'work' && !w.home)
    if (own && code && own.sector === session.linkFrom!.projectSector && allLinks(this.work.ctx.db).some(l => l.workHost === host && l.workWorkspaceId === own.id && this.matches(l, code)))
      return { host, workspaceId: own.id }
    const job = await this.confirm(session)
    const link = job && code && (await this.homes.repoLinks(job)).find(l => this.matches(l, code))
    if (!link) throw new Error(changed)
    return { host: link.workHost, workspaceId: link.workWorkspaceId }
  }

  async departure(id: string) {
    const { registry } = this.deps
    const row = registry.rowOf(id)
    if (!row || !this.deps.homeRoute?.ownHost?.() || !this.work.ctx.enabled()) throw new Error(own)
    const opened = row.openedRepo
    const repos = checkouts(row)
    if (opened && (row.scope !== 'work' || repos.length !== 1 || repos[0].mode !== 'write'))
      throw new Error('This move can carry only one private branch. The checkouts stay on this computer.')
    const assigned = repos[0]?.branch ?? linkBranch(id)
    if (opened) await this.check(row)
    const job = opened ? this.job(id) : await this.confirm(row)
    const projectId = opened ? opened.projectId : row.projectId
    const project = projectId ? registry.getProject(projectId) : null
    const code = registry.listWorkspaces().find(w => w.id === (opened?.workspaceId ?? project?.workspaceId ?? row.workspaceId))
    if (!job || !code || (projectId && !project?.linkId)) throw new Error(changed)
    const links = await this.homes.repoLinks(job)
    const link = links.find(l => this.matches(l, code) && (!opened || opened.linkId === l.id))
    if (!link?.codeLinkId || code.linkId !== link.codeLinkId) throw new Error('Link this checkout across your computers before moving the thread.')
    const { base, branch } = this.checkout(code, projectId)
    const cwd = opened?.cwd ?? row.cwd
    const tree = await worktreeOf(base, assigned)
    if (!tree || realpathSync(tree) !== realpathSync(cwd) || realpathSync(base) === realpathSync(cwd) ||
        await branchOf(cwd) !== assigned) throw new Error('Move this thread from its own branch and private checkout.')
    const target = branch ?? await defaultBranchOf(base)
    return { cwd, ticket: ticket.parse({ id, home: link.workHost, job: link.workWorkspaceId, sector: job.sector, grant: link.id,
      workspaceLink: link.codeLinkId, projectLink: project?.linkId ?? null, target, opened: !!opened, ...(assigned !== linkBranch(id) ? { keyed: true } : {}) }) }
  }

  async arrival(value: unknown) {
    if (isWorker()) throw new Error("This computer is a worker: a job's thread comes here without its job. Update Docket on the computer that sends it.")
    const t = ticket.parse(value)
    if (t.keyed && (!t.opened || !/^[\w-]+$/.test(t.grant) || t.target === linkBranch(t.id, t.grant))) throw new Error(changed)
    const { registry, homeRoute } = this.deps
    if (!homeRoute?.ownHost?.() || !this.work.ctx.enabled()) throw new Error(own)
    const matches = (l: WorkspaceLink) => l.id === t.grant && l.workHost === t.home && l.workWorkspaceId === t.job &&
      l.workSector === t.sector && l.codeLinkId === t.workspaceLink
    const job = await this.homes.projectJob({ host: t.home, workspaceId: t.job }, matches)
    const link = (await this.homes.repoLinks(job)).find(matches)
    if (!link || job.sector !== t.sector || (job.home ?? this.deps.environmentId) !== t.home) throw new Error(changed)
    const copy = () => registry.listWorkspaces().find(w => w.kind !== 'work' && w.linkId === t.workspaceLink)
    const project = () => registry.listProjects().find(p => p.linkId === t.projectLink && p.workspaceId === copy()?.id && !p.archived)
    if ((!copy() || (t.projectLink && !project())) && this.deps.fetchJobRepo)
      await this.deps.fetchJobRepo(link.codeHost, t.workspaceLink, t.projectLink)
    const code = copy()
    const local = t.projectLink ? project() : null
    if (!code || (t.projectLink && !local)) throw new Error('This computer has no matching checkout for the linked repo.')
    const { base, branch } = this.checkout(code, local?.id)
    if ((branch ?? await defaultBranchOf(base)) !== t.target || t.target === linkBranch(t.id) ||
        !homeRoute.ownHost() || !(await this.homes.repoLinks(job)).some(matches)) throw new Error(changed)
    return { ticket: t, code, job, base, projectId: local?.id ?? null }
  }

  private job(id: string): WorkspaceMeta | undefined {
    const row = this.deps.registry.rowOf(id)
    if (!row || row.agentType === 'reviewer') return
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

  /** An older repo-side row has either a stamped job or a unique
   * reverse link. Never take the union of a shared repo's shelves. */
  private source(id: string) {
    const { registry } = this.deps
    const row = registry.rowOf(id)
    if (!row || row.agentType === 'reviewer' || row.scope === 'work' || projectThread(row)) return
    const workspaceId = row.projectId ? registry.getProject(row.projectId)?.workspaceId : row.workspaceId
    const code = registry.listWorkspaces().find(w => w.id === workspaceId && w.kind !== 'work')
    if (!code) return
    // The job the thread has now: its one, or of several the one this act is for.
    const job = plainJobNow(scopeFactsOf(registry), row)
    const links = allLinks(this.deps.db).filter(l => this.matches(l, code) && (
      job ? (job.home ? l.workHost === job.home && l.workSector === job.sector : l.workHost === this.deps.environmentId && l.workWorkspaceId === job.id)
        : !row.linkFrom || (l.workWorkspaceId === row.linkFrom.workspaceId && l.workHost === row.linkFrom.host)))
    if (links.length !== 1) return
    const link = links[0]
    return { code, link, from: { host: link.workHost, workspaceId: link.workWorkspaceId } }
  }

  listTool(id: string): WorkTool {
    return {
      name: 'repo_list', input: z.object({}).strict(), readOnly: true,
      description: 'List the repos and local projects this thread can open with repo_open.',
      run: async () => {
        const { links } = await this.grants(id)
        const { registry } = this.deps
        const repos = links.map(link => {
          const local = registry.listWorkspaces().find(w => this.matches(link, w))
          return { name: link.codeName, workspaceId: local?.id ?? link.codeWorkspaceId,
            projects: (local ? namedRows(registry.listProjects().filter(p => !p.archived && p.workspaceId === local.id), local) : [])
              .map(p => ({ projectId: p.id, name: p.name })) }
        })
        return { content: [{ type: 'text', text: JSON.stringify(repos) }], structuredContent: { repos } }
      }
    }
  }

  tool(id: string): WorkTool | null {
    if (!this.deps.homeRoute?.ownHost?.()) return null
    const job = this.job(id)
    const source = this.source(id)
    if (!job && !source) return null
    // A job with no LifeOS sector has no shelf to open from: what a thread opens is kept by the job's sector.
    if (source && !source.link.workSector) return null
    // A plain thread's own copy of the link offers the tool, as it did before the thread had its job's others.
    if (job && !source && (job.home ? !this.linked.has(job.id) : !allLinks(this.deps.db).some(l =>
      l.workHost === this.deps.environmentId && l.workWorkspaceId === job.id && l.workSector === job.sector))) return null
    const work = this.deps.registry.rowOf(id)?.scope === 'work'
    const list = work ? 'app_linked_workspaces' : 'repo_list'
    return {
      name: 'repo_open', input, readOnly: false,
      description: `Open a repo from ${list} by workspaceId. Read gives a detached copy of origin HEAD. Write (default) gives a private branch for merge_branch. An optional local projectId picks the target. The house rules it returns are the owner’s: follow them there. ${work ? 'Sends will wait for approval.' : REPO_SEND_RULE}`,
      run: async (args, ctx) => {
        const repo = await this.open(id, input.parse(args), ctx.signal)
        // The same call again reads the brief again: a compaction may have dropped it. Text alone: Claude Code and
        // Codex show the model a result's `structuredContent` in place of its text, and the brief would reach no one.
        return { content: [{ type: 'text', text: [repoNotice(repo, work), this.deps.registry.repoBriefOf(id, repo)].filter(Boolean).join('\n\n') }] }
      }
    }
  }

  private async grants(id: string) {
    const { registry, homeRoute } = this.deps
    const allowed = () => homeRoute?.ownHost?.() && this.work.ctx.enabled()
    if (!allowed()) throw new Error(own)
    const source = this.source(id)
    const job = source ? await this.homes.projectJob(source.from, l => l.id === source.link.id && this.matches(l, source.code)) : this.job(id)
    if (!job?.sector) throw new Error(changed)
    const links = await this.homes.repoLinks(job)
    const row = registry.rowOf(id)
    // A thread of one job opens no other job's repo. One whose own repo has several opens each for the job it names.
    const crosses = row?.openedRepo && row.openedRepo.sector !== job.sector && plainJobsOf(scopeFactsOf(registry), row).length < 2
    if (!allowed() || !row || crosses) throw new Error(changed)
    if (source) {
      const now = this.source(id)
      if (!now || now.link.id !== source.link.id || !links.some(l => l.id === source.link.id &&
          l.workWorkspaceId === source.from.workspaceId && l.workHost === source.from.host && this.matches(l, now.code))) throw new Error(changed)
    } else {
      const now = this.job(id)
      if (now?.id !== job.id || now.sector !== job.sector || now.home !== job.home) throw new Error(changed)
      if (projectThread(row)) {
        const workspaceId = row.projectId ? registry.getProject(row.projectId)?.workspaceId : row.workspaceId
        const code = registry.listWorkspaces().find(w => w.id === workspaceId)
        if (!code || !links.some(l => this.matches(l, code))) throw new Error(changed)
      }
    }
    return { job, links }
  }

  private matches(l: WorkspaceLink, w: WorkspaceMeta) {
    return w.kind !== 'work' && codeSideIs(l, { host: this.deps.environmentId, workspaceId: w.id, linkId: w.linkId })
  }

  private checkout(workspace: WorkspaceMeta, projectId?: string | null) {
    const projects = this.deps.registry.listProjects().filter(p => !p.archived && p.workspaceId === workspace.id)
    const project = projectId ? projects.find(p => p.id === projectId) : null
    if (projectId && !project) throw new Error(notItsProjectWords(projectId, workspace.name, namedRows(projects, workspace)))
    return { base: project?.cwd ?? workspace.path, branch: project?.branch }
  }

  /** Same root and tie breaks as One Docket homeProject, on this host.
   * The chosen project stays pinned even when a newer thread starts. */
  private homeProject(code: WorkspaceMeta, standing: SessionMeta) {
    const normalize = (path: string) => path.replace(/\/+$/, '') || '/'
    const roots = this.deps.registry.listProjects().filter(p => p.workspaceId === code.id && !p.archived &&
      p.mode === 'local' && normalize(p.cwd) === normalize(code.path))
    if (roots.length === 1) return roots[0].id
    if (roots.length === 0) return null
    if (roots.some(p => p.id === standing.projectId)) return standing.projectId
    const newest = this.deps.db.prepare(`SELECT max(created_at) AS at FROM sessions
      WHERE project_id = ? AND parent_id IS NULL AND (master_id IS NULL OR is_master = 1)
      AND moved_to IS NULL AND moving_from IS NULL`)
    const ranked = roots.map(p => ({
      p, at: Number(newest.get(p.id)?.at ?? 0), key: p.linkId ? `link:${p.linkId}` : `${this.deps.environmentId}:${p.id}`
    }))
    return ranked.sort((a, b) => b.at - a.at || a.p.createdAt - b.p.createdAt || (a.key < b.key ? -1 : 1))[0].p.id
  }

  private verify(id: string, repo: SessionRepo): Promise<void> {
    return this.forJobOf(id, repo.sector, () => this.verifyNow(id, repo))
  }
  private async verifyNow(id: string, repo: SessionRepo): Promise<void> {
    if (repo.mode === 'write') {
      const branch = repo.branch
      if (!branch || (branch !== linkBranch(id) && branch !== linkBranch(id, repo.linkId))) throw new Error(changed)
      const tree = await worktreeOf(repo.base, branch)
      if (!tree || realpathSync(tree) !== realpathSync(repo.cwd) || realpathSync(repo.cwd) === realpathSync(repo.base) ||
          await branchOf(repo.cwd) !== branch) throw new Error('This thread no longer has its private checkout on its own branch.')
    } else {
      if (realpathSync(repo.cwd) === realpathSync(repo.base) || await branchOf(repo.cwd)) throw new Error(changed)
    }
    const fallback = await defaultBranchOf(repo.base)
    const { job, links } = await this.grants(id)
    const code = this.deps.registry.listWorkspaces().find(w => w.id === repo.workspaceId)
    if (!code || job.sector !== repo.sector || !links.some(l => l.id === repo.linkId && this.matches(l, code))) throw new Error(changed)
    const { base, branch } = this.checkout(code, repo.projectId)
    if (base !== repo.base || (branch ?? fallback) !== repo.target) throw new Error(changed)
  }

  async check(session: SessionMeta): Promise<void> {
    const row = this.deps.registry.rowOf(session.id)
    const selected = session.openedRepo
    const saved = row && checkouts(row).find(r => r.linkId === selected?.linkId)
    const requested = checkouts(session).find(r => r.linkId === selected?.linkId)
    if (!saved || !selected || saved.mode !== 'write' || requested?.branch !== saved.branch ||
        selected.workspaceId !== saved.workspaceId ||
        selected.projectId !== saved.projectId || selected.cwd !== saved.cwd || selected.base !== saved.base ||
        selected.target !== saved.target || selected.sector !== saved.sector) throw new Error(changed)
    await this.verify(session.id, saved)
  }

  async open(id: string, asked: Asked, signal: AbortSignal): Promise<SessionRepo> {
    if (!/^[\w-]+$/.test(id)) throw new Error(changed)
    // Simultaneous calls must see the same first checkout. A failed call
    // does not take the next request with it.
    const next = () => this.openNow(id, asked, signal)
    const pending = this.opening.get(id)
    const opening = pending ? pending.then(next, next) : next()
    this.opening.set(id, opening)
    try { return await opening }
    finally { if (this.opening.get(id) === opening) this.opening.delete(id) }
  }

  private async openNow(id: string, asked: Asked, signal: AbortSignal): Promise<SessionRepo> {
    signal.throwIfAborted()
    const { registry, store, homeRoute } = this.deps
    const { job, links } = await this.grants(id)
    const workspaces = () => registry.listWorkspaces().filter(w => w.kind !== 'work')
    const named = workspaces().find(w => w.id === asked.workspaceId)
    const candidates = links.filter(l => named ? this.matches(l, named) : l.codeWorkspaceId === asked.workspaceId)
    if (!candidates.length) throw new Error(notLinkedWords(named?.name ?? asked.workspaceId, job.name))
    const link = candidates[0]
    if (candidates.length !== 1 || !/^[\w-]+$/.test(link.id)) throw new Error(changed)
    const row = registry.rowOf(id)!
    const saved = checkouts(row).find(r => r.linkId === link.id)
    const mode = asked.mode ?? 'write'
    if (saved) {
      if ((named && named.id !== saved.workspaceId) || (asked.projectId && asked.projectId !== saved.projectId)) throw new Error(changed)
      await this.verify(id, saved)
      if (saved.mode === mode) return saved
      if (saved.mode === 'write') throw new Error('This repo already has a private write checkout.')
    }
    let code = named ?? workspaces().find(w => this.matches(link, w))
    if (!code && !asked.projectId && link.codeLinkId && this.deps.fetchJobRepo &&
        (homeRoute?.box ? homeRoute.ownedPeer?.(link.codeHost) : homeRoute?.link?.()?.id === link.codeHost)) {
      const local = await this.deps.fetchJobRepo(link.codeHost, link.codeLinkId)
      code = workspaces().find(w => w.id === local && this.matches(link, w))
    }
    if (!code) throw new Error(`No linked copy of ${link.codeName} is available on this computer.`)
    if (!saved && checkouts(row).some(r => r.workspaceId === code.id)) throw new Error(changed)
    const projectId = saved ? saved.projectId : asked.projectId ?? this.homeProject(code, row)
    const { base, branch } = this.checkout(code, projectId)
    const target = branch ?? await defaultBranchOf(base)
    const assigned = linkBranch(id, link.id)
    const folder = target ? null : await repoFolder(base, scopeFactsOf(registry))
    if (folder) throw new Error(noBranchWords(folder, 'open'))
    if (!target || target === assigned) throw new Error('The linked checkout has no separate project branch.')
    signal.throwIfAborted()
    // A fetch or project lookup can outlive the grant used to start it.
    if (!(await this.grants(id)).links.some(l => l.id === link.id && this.matches(l, code))) throw new Error(changed)
    signal.throwIfAborted()
    const cwd = mode === 'read' ? await readWorktreeFor(base, `read-${id}-${link.id}`)
      : await linkWorktreeFor(base, target, assigned.slice(3))
    if (!cwd) throw new Error(`Could not create a private worktree for ${code.name} from ${target}.`)
    const repo = { linkId: link.id, sector: job.sector!, workspaceId: code.id, projectId, target, base, cwd,
      mode, branch: mode === 'read' ? null : assigned }
    // Record the stricter policy before yielding, even after cancellation.
    store.openJobRepo(id, repo)
    // Its undo baseline, before the thread can write there.
    if (mode === 'write') await registry.checkpoints?.opened?.(id, link.id, cwd).catch(() => {})
    await this.verify(id, repo)
    signal.throwIfAborted()
    return repo
  }
}
