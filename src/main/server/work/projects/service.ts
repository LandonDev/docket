import { newProjectLinkId } from '@shared/projectLinks'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectMeta } from '@shared/domain'
import type { ProjectApply, ProjectChange, ProjectCreate, ProjectCreated, ProjectList, ProjectProposal, ProjectReview, WorkspaceProject } from '@shared/work/workspaceProjects'
import { atomic, digest, emptyMember, inventory, listOf, saveProject, type Job } from './catalog'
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

/** One writer per job. Network waits never hold a SQLite transaction. */
export class WorkspaceProjects {
  constructor(private db: DatabaseSync, private ports: ProjectPorts) {}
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
    const life = await this.ports.life(job)
    await this.confirm(job)
    if (this.ports.account() !== owner) throw stale()
    const data = inventory(this.db, job)
    // A lost reply may already appear in projects:list. Only the retry key can
    // identify it safely. The saved list stays available throughout recovery.
    if (data.projects.some(p => p.pending.length)) throw new Error('A project is still syncing. Review again after it finishes.')
    const proposal = propose(data, life, input, Date.now())
    proposal.revision = digest([owner, proposal.revision])
    return proposal
  }

  async propose(input: ProjectReview): Promise<ProjectProposal> {
    return this.review(await this.ports.check(input.workspaceId), input)
  }

  private queue(job: Job, p: WorkspaceProject, fingerprint: string, repo?: ProjectCreate['repo']): void {
    this.db.prepare(`INSERT INTO workspace_project_writes (id,workspace_id,fingerprint,retry_key,repo,code_link,owner)
      VALUES (?,?,?,?,?,?,?)`).run(p.id, job.workspaceId, fingerprint, randomUUID(), repo ? JSON.stringify(repo) : null,
      repo ? newProjectLinkId() : null, job.sectorOwner ?? this.ports.account())
  }

  private save(job: Job, before: WorkspaceProject[], after: WorkspaceProject[]): void {
    for (const old of before) {
      if (after.some(p => p.id === old.id)) continue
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
      if (!this.db.prepare('SELECT 1 FROM workspace_project_reviews WHERE sector=? AND revision=?').get(job.sector, revision)) {
        const proposal = await this.review(job, review)
        if (revision !== proposal.revision) throw stale()
        atomic(this.db, () => {
          this.save(job, this.read(job).projects, withEarlier(proposal))
          this.db.prepare('INSERT INTO workspace_project_reviews VALUES (?,?)').run(job.sector, revision)
        })
      }
      await this.finish(job)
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

  create(input: ProjectCreate): Promise<ProjectCreated> {
    return this.write(input.workspaceId, async job => {
      const id = digest([job.sector, input.requestId])
      const fingerprint = digest(input)
      const old = this.db.prepare('SELECT fingerprint FROM workspace_project_writes WHERE id=?').get(id)
      if (old && old.fingerprint !== fingerprint) throw new Error('This request id already names a different project.')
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
    const rows = this.db.prepare(`SELECT DISTINCT workspace_id FROM workspace_project_writes w
      JOIN workspace_projects p ON p.id=w.id WHERE w.repo IS NOT NULL OR p.lifeos_project_id IS NULL`).all()
    for (const row of rows) {
      try { await this.write(String(row.workspace_id), job => this.finish(job)) }
      catch { /* The job or its home is no longer available here. */ }
    }
  }

  private async finish(job: Job, only?: string): Promise<void> {
    const writes = this.db.prepare(`SELECT w.* FROM workspace_project_writes w JOIN workspace_projects p ON p.id=w.id
      WHERE w.workspace_id=? AND p.sector=? AND (w.repo IS NOT NULL OR p.lifeos_project_id IS NULL)`).all(job.workspaceId, job.sector) as Write[]
    for (const w of writes) {
      if (only && w.id !== only) continue
      await this.confirm(job)
      const p = this.read(job).projects.find(row => row.id === w.id)
      if (!p) continue
      const account = this.ports.account()
      if (w.owner && account && account !== w.owner) continue
      if (!p.lifeosProjectId && account) {
        if (!w.owner) this.db.prepare('UPDATE workspace_project_writes SET owner=? WHERE id=?').run(account, p.id)
        let lifeId: string | undefined
        try { lifeId = await this.ports.add(job, p.name, w.retry_key) }
        catch { /* Even a lost response is retried with this same key. */ }
        await this.confirm(job)
        if (lifeId && this.ports.account() === account) {
          // Store the code row's stamp in the same transaction as the retry
          // receipt. If the repo was unlinked, keep the write pending.
          const code = w.code_link && !w.repo
            ? inventory(this.db, job).rows.find(m => m.kind === 'code' && m.ref === w.code_link)
            : undefined
          if (w.code_link && !w.repo && !code?.rowId) continue
          p.lifeosProjectId = lifeId
          p.members.push(emptyMember('lifeos', lifeId, p.name))
          atomic(this.db, () => {
            if (code?.rowId) this.ports.file(code.rowId, lifeId)
            saveProject(this.db, job.sector, p)
          })
        }
      }
      if (!w.code_link || !w.repo) continue
      const current = inventory(this.db, job)
      const repo = current.repos.find(r => r.homeLinkId === p.homeLinkId)
      if (!repo?.workspaceId) continue
      // The registry may already have inserted the row before a crash.
      let member = current.rows.find(m => m.kind === 'code' && m.ref === w.code_link)
      if (!member) {
        try {
          await this.ports.code(repo.workspaceId, p.name, JSON.parse(w.repo), w.code_link, p.lifeosProjectId)
        } catch { continue }
        await this.confirm(job)
        member = inventory(this.db, job).rows.find(m => m.kind === 'code' && m.ref === w.code_link)
      }
      if (!member?.rowId || member.homeLinkId !== repo.homeLinkId) continue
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
}
