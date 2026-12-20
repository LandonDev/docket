import { newProjectLinkId } from '@shared/projectLinks'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectMeta } from '@shared/domain'
import { shipListProblem, type ProjectApply, type ProjectChange, type ProjectCreate, type ProjectCreated, type ProjectList, type ProjectProposal, type ProjectReview, type ProjectSetSteps, type WorkspaceProject } from '@shared/work/workspaceProjects'
import { atomic, digest, emptyMember, inventory, listOf, publicList, saveProject, type Job } from './catalog'
import { editProjects, projectRules, propose, withEarlier } from './proposal'
import type { LifeosProject } from './mirrors'

export interface ProjectPorts {
  check(workspaceId: string): Promise<Job>
  account(): string | null
  life(job: Job): Promise<LifeosProject[]>
  add(job: Job, name: string, key: string): Promise<string>
  code(repoId: string, name: string, repo: NonNullable<ProjectCreate['repo']>, linkId: string, lifeId: string | null): Promise<ProjectMeta>
  file(rowId: string, lifeId: string): void
}
type Write = { id: string; workspace_id: string; fingerprint: string; retry_key: string; repo: string | null; code_link: string | null; owner: string | null }

const stale = () => new Error('The project list changed. Review it again before applying.')

// The caller can always return to the sheet, even if the upstream never settles.
async function bounded<T>(operation: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([operation, new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 3000) })])
  } finally { clearTimeout(timer) }
}

/** One writer per job. Network waits never hold a SQLite transaction. */
export class WorkspaceProjects {
  constructor(private db: DatabaseSync, private ports: ProjectPorts) {}
  private checkouts = new Map<string, Promise<ProjectMeta>>()
  private tails = new Map<string, Promise<void>>()

  private async write<T>(workspaceId: string, run: (job: Job) => Promise<T>): Promise<T> {
    const previous = this.tails.get(workspaceId) ?? Promise.resolve()
    const result = previous.then(async () => run(await this.ports.check(workspaceId)))
    const tail = result.then(() => {}, () => {})
    this.tails.set(workspaceId, tail)
    try { return await result }
    finally { if (this.tails.get(workspaceId) === tail) this.tails.delete(workspaceId) }
  }

  private async confirm(job: Job): Promise<void> {
    if (digest(await this.ports.check(job.workspaceId)) !== digest(job)) throw stale()
  }

  private read(job: Job): ProjectList {
    return listOf(inventory(this.db, job))
  }

  async list(workspaceId: string): Promise<ProjectList> {
    return this.read(await this.ports.check(workspaceId))
  }

  private async review(job: Job, input: ProjectReview): Promise<ProjectProposal> {
    const owner = this.ports.account()
    const life = await bounded(this.ports.life(job)).catch(() => null)
    await this.confirm(job)
    if (this.ports.account() !== owner) throw stale()
    const data = inventory(this.db, job)
    const proposal = propose(data, life, input, Date.now())
    proposal.revision = digest([owner, proposal.revision])
    return proposal
  }

  async propose(input: ProjectReview): Promise<ProjectProposal> {
    return publicList(await this.review(await this.ports.check(input.workspaceId), input))
  }

  private queue(job: Job, p: WorkspaceProject, fingerprint: string, repo?: ProjectCreate['repo']): void {
    const receipt = this.db.prepare('SELECT * FROM workspace_project_receipts WHERE id=?').get(p.id)
    this.db.prepare(`INSERT INTO workspace_project_writes (id,workspace_id,fingerprint,retry_key,repo,code_link,owner)
      VALUES (?,?,?,?,?,?,?)`).run(p.id, job.workspaceId, receipt?.fingerprint ?? fingerprint, receipt?.retry_key ?? randomUUID(), repo ? JSON.stringify(repo) : null,
      repo ? newProjectLinkId() : null, receipt?.owner ?? job.sectorOwner ?? this.ports.account())
  }

  private save(job: Job, before: WorkspaceProject[], after: WorkspaceProject[]): void {
    for (const old of before) {
      const next = after.find(p => p.id === old.id)
      if (!next || next.state === 'archived') {
        // Keep the request identity, never an executable job. A late replay
        // must not resurrect an archived or merged project.
        this.db.prepare(`INSERT OR REPLACE INTO workspace_project_receipts
          SELECT id,fingerprint,CASE WHEN ? THEN retry_key END,owner FROM workspace_project_writes WHERE id=?`)
          .run(+old.pending.includes('lifeos'), old.id)
        this.db.prepare('DELETE FROM workspace_project_writes WHERE id=?').run(old.id)
      }
      if (next) continue
      this.db.prepare('DELETE FROM workspace_project_members WHERE project_id=?').run(old.id)
      this.db.prepare('DELETE FROM workspace_projects WHERE id=? AND sector=?').run(old.id, job.sector)
    }
    for (const p of after) {
      if (digest(before.find(old => old.id === p.id) ?? null) === digest(p)) continue
      saveProject(this.db, job.sector, p)
      if (!p.lifeosProjectId && p.state === 'active' && !p.pending.length) {
        // A split can leave the original without its LifeOS member. It needs a fresh key.
        this.db.prepare('DELETE FROM workspace_project_writes WHERE id=?').run(p.id)
        this.queue(job, p, digest(p))
      }
    }
  }

  apply({ revision, ...review }: ProjectApply): Promise<ProjectList> {
    return this.write(review.workspaceId, async job => {
      const newWrites = new Set<string>()
      if (!this.db.prepare('SELECT 1 FROM workspace_project_reviews WHERE sector=? AND revision=?').get(job.sector, revision)) {
        const proposal = await this.review(job, review)
        if (proposal.lifeosUnavailable) throw new Error('LifeOS is unavailable. Review again before applying.')
        if (revision !== proposal.revision) throw stale()
        for (const item of proposal.toCreate) newWrites.add(item.projectId)
        atomic(this.db, () => {
          this.save(job, inventory(this.db, job).projects, withEarlier(proposal))
          this.db.prepare('INSERT INTO workspace_project_reviews VALUES (?,?)').run(job.sector, revision)
        })
      }
      // A stalled service must not charge the same wait for every row.
      // All remaining writes are durable and the regular retry picks them up.
      const deadline = Date.now() + 3000
      for (const id of newWrites) {
        if (Date.now() >= deadline) break
        await this.finish(job, id)
      }
      return this.read(job)
    })
  }

  edit(input: ProjectChange): Promise<ProjectList> {
    return this.write(input.workspaceId, async job => {
      const data = inventory(this.db, job)
      if (data.revision !== input.revision) throw stale()
      const after = structuredClone(data.projects)
      editProjects(data, after, [input.edit])
      // A new LifeOS project always appears on the review sheet before it is made.
      if (after.some(p => !p.lifeosProjectId && p.state === 'active' && !p.pending.length))
        throw new Error('Preview this change with Review projects first.')
      atomic(this.db, () => this.save(job, data.projects, after))
      return this.read(job)
    })
  }

  /** His press alone (host.ts checks the caller): the project's whole list of ship steps, in order, or none. */
  setSteps(input: ProjectSetSteps): Promise<ProjectList> {
    return this.write(input.workspaceId, async job => {
      const data = inventory(this.db, job)
      if (data.revision !== input.revision) throw stale()
      const project = data.projects.find(p => p.id === input.projectId)
      if (!project || project.state === 'archived' || project.state === 'earlier') throw new Error('That project is not in this workspace.')
      const problem = shipListProblem(input.steps)
      if (problem) throw new Error(problem)
      this.db.prepare('UPDATE workspace_projects SET steps=?, updated_at=? WHERE id=? AND sector=?')
        .run(JSON.stringify(input.steps), Date.now(), project.id, job.sector)
      return this.read(job)
    })
  }

  create(input: ProjectCreate): Promise<ProjectCreated> {
    return this.write(input.workspaceId, async job => {
      const id = digest([job.sector, input.requestId])
      const fingerprint = digest(input)
      const old = this.db.prepare(`SELECT fingerprint FROM workspace_project_writes WHERE id=?
        UNION ALL SELECT fingerprint FROM workspace_project_receipts WHERE id=?`).get(id, id)
      if (old && old.fingerprint !== fingerprint) throw new Error('This request id already names a different project.')
      if (old && !this.read(job).projects.some(p => p.id === id)) throw stale()
      if (!old) {
        const data = inventory(this.db, job)
        const repo = input.repo
        if (repo && !data.repos.some(r => r.homeLinkId === repo.homeLinkId && r.workspaceId))
          throw new Error('Choose a linked repo available on this computer.')
        const p: WorkspaceProject = {
          id, name: input.name, homeLinkId: repo?.homeLinkId ?? null, branch: repo?.mode === 'worktree' ? repo.branch : null,
          lifeosProjectId: null, state: 'active', steps: [], rules: projectRules(input.rules ?? '', data.workspaceRules),
          members: [], threads: 0, updatedAt: 0, pending: []
        }
        atomic(this.db, () => {
          saveProject(this.db, job.sector, p)
          this.queue(job, p, fingerprint, repo)
        })
      }
      await this.finish(job, id)
      return { ...this.read(job), projectId: id }
    })
  }

  async retry(): Promise<void> {
    const rows = this.db.prepare(`SELECT workspace_id,w.id FROM workspace_project_writes w
      JOIN workspace_projects p ON p.id=w.id WHERE w.repo IS NOT NULL OR p.lifeos_project_id IS NULL`).all()
    for (const row of rows) {
      try { await this.write(String(row.workspace_id), job => this.finish(job, String(row.id))) }
      catch { /* The job or its home is no longer available here. */ }
    }
  }

  private async finish(job: Job, only: string): Promise<void> {
    const w = this.db.prepare(`SELECT w.* FROM workspace_project_writes w JOIN workspace_projects p ON p.id=w.id
      WHERE w.workspace_id=? AND p.sector=? AND w.id=? AND (w.repo IS NOT NULL OR p.lifeos_project_id IS NULL)`).get(job.workspaceId, job.sector, only) as Write | undefined
    if (!w) return
    await this.confirm(job)
    const p = inventory(this.db, job).projects.find(row => row.id === w.id)
    if (!p) return
    const account = this.ports.account()
    if (w.owner && account && account !== w.owner) return
    if (!p.lifeosProjectId && account) {
      if (!w.owner) this.db.prepare('UPDATE workspace_project_writes SET owner=? WHERE id=?').run(account, p.id)
      let lifeId: string | null | undefined
      try { lifeId = await bounded(this.ports.add(job, p.name, w.retry_key)) }
      catch { /* Even a lost response is retried with this same key. */ }
      await this.confirm(job)
      if (lifeId && this.ports.account() === account) {
        // Store the code row's stamp in the same transaction as the retry
        // receipt. If the repo was unlinked, keep the write pending.
        const code = w.code_link && !w.repo
          ? inventory(this.db, job).rows.find(m => m.kind === 'code' && m.ref === w.code_link)
          : undefined
        if (w.code_link && !w.repo && !code?.rowId) return
        // An intervening Apply may have put a newly visible mirror in
        // Earlier. Only a keyed reply can now bind it to this project.
        const holder = inventory(this.db, job).projects.find(other =>
          other.members.some(m => m.kind === 'lifeos' && m.ref === lifeId))
        if (holder && (holder.state !== 'earlier' || holder.members.length !== 1)) return
        p.lifeosProjectId = lifeId
        p.members.push(emptyMember('lifeos', lifeId, p.name))
        atomic(this.db, () => {
          if (holder) {
            this.db.prepare('DELETE FROM workspace_project_members WHERE project_id=?').run(holder.id)
            this.db.prepare('DELETE FROM workspace_projects WHERE id=? AND sector=?').run(holder.id, job.sector)
          }
          if (code?.rowId) this.ports.file(code.rowId, lifeId)
          saveProject(this.db, job.sector, p)
        })
      }
    }
    if (!w.code_link || !w.repo) return
    const current = inventory(this.db, job)
    const repo = current.repos.find(r => r.homeLinkId === p.homeLinkId)
    if (!repo?.workspaceId) return
    // The registry may already have inserted the row before a crash.
    let member = current.rows.find(m => m.kind === 'code' && m.ref === w.code_link)
    if (!member) {
      try {
        // A slow checkout may still finish after the wait. Join it on retry.
        const link = w.code_link
        const checkout = this.checkouts.get(link) ??
          this.ports.code(repo.workspaceId, p.name, JSON.parse(w.repo), link, p.lifeosProjectId)
            .finally(() => this.checkouts.delete(link))
        this.checkouts.set(link, checkout)
        if (!await bounded(checkout)) return
      } catch { return }
      await this.confirm(job)
      member = inventory(this.db, job).rows.find(m => m.kind === 'code' && m.ref === w.code_link)
    }
    if (!member?.rowId || member.homeLinkId !== repo.homeLinkId) return
    const rowId = member.rowId
    if (!p.members.some(m => m.kind === 'code' && m.ref === w.code_link)) p.members.push(member)
    p.branch = member.branch
    atomic(this.db, () => {
      if (p.lifeosProjectId) this.ports.file(rowId, p.lifeosProjectId)
      saveProject(this.db, job.sector, p)
      this.db.prepare('UPDATE workspace_project_writes SET repo=NULL WHERE id=?').run(p.id)
    })
  }
}
