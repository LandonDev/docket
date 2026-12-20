import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectList, ProjectMember, WorkspaceProject } from '@shared/work/workspaceProjects'
import { allLinks } from '../links/rows'
import { codeSideIs } from '../links/rule'
import { activeRules } from '../rules/store'

type Origin = Pick<WorkspaceProject, 'id' | 'name' | 'lifeosProjectId' | 'homeLinkId' | 'branch' | 'state' | 'steps' | 'rules'>
export type StoredMember = ProjectMember & { origins?: Origin[] }

export type Job = { host: string; workspaceId: string; sector: string; sectorOwner?: string }
export type Inventory = ProjectList & { rows: ProjectMember[]; workspaceRules: string[] }

export function ensureCatalog(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspace_projects (
      id TEXT PRIMARY KEY, sector TEXT NOT NULL, name TEXT NOT NULL, lifeos_project_id TEXT,
      home_link_id TEXT, branch TEXT, state TEXT NOT NULL, steps TEXT NOT NULL, rules TEXT NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS workspace_projects_sector ON workspace_projects(sector);
    CREATE TABLE IF NOT EXISTS workspace_project_members (
      project_id TEXT NOT NULL REFERENCES workspace_projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, ref TEXT NOT NULL, origins TEXT, PRIMARY KEY(project_id, kind, ref)
    );
    CREATE TABLE IF NOT EXISTS workspace_project_writes (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
      retry_key TEXT NOT NULL, repo TEXT, code_link TEXT, owner TEXT
    );
    CREATE TABLE IF NOT EXISTS workspace_project_receipts (
      id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, retry_key TEXT, owner TEXT
    );
    CREATE TABLE IF NOT EXISTS workspace_project_reviews (
      sector TEXT NOT NULL, revision TEXT NOT NULL, PRIMARY KEY(sector, revision)
    );
  `)
  if (!db.prepare('PRAGMA table_info(workspace_project_members)').all().some(c => c.name === 'origins'))
    db.exec('ALTER TABLE workspace_project_members ADD COLUMN origins TEXT')
}

export const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
export const localRef = (host: string, id: string) => `local:${host}:${id}`
export const count = (p: WorkspaceProject) => p.members.reduce((sum, m) => sum + m.threads, 0)
export const emptyMember = (kind: ProjectMember['kind'], ref: string, name: string): ProjectMember =>
  ({ kind, ref, name, rowId: null, homeLinkId: null, branch: null, mode: null, threads: 0, lastUsed: null, archived: false })

/** Counts can change while the sheet is open. Membership and what the press writes cannot. */
export function revision(list: ProjectList): string {
  return digest([list.host, list.sector, list.repos, list.projects.map(({ members, threads: _threads, ...p }) =>
    [p, members.map(({ threads: _count, lastUsed: _last, ...m }) => m)])])
}

type Row = {
  id: string; workspace_id: string; name: string; link_id: string | null; lifeos_project_id: string | null
  archived: number; mode: ProjectMember['mode']; branch: string | null; threads: number; last_used: number | null
}

export function inventory(db: DatabaseSync, job: Job): Inventory {
  const { host, workspaceId, sector } = job
  const links = allLinks(db).filter(l => l.workHost === host && l.workWorkspaceId === workspaceId &&
    l.workSector === sector && l.sectorOwner === job.sectorOwner)
  const spaces = db.prepare('SELECT id, name, link_id, kind, preamble, preamble_enabled FROM workspaces ORDER BY id').all() as
    { id: string; name: string; link_id: string | null; kind: string; preamble: string | null; preamble_enabled: number }[]
  const repos: ProjectList['repos'] = []
  const aliases = new Map<string, string>()
  for (const l of links) {
    const w = spaces.find(s => s.kind !== 'work' && codeSideIs(l, { host, workspaceId: s.id, linkId: s.link_id }))
    const homeLinkId = w?.link_id || l.codeLinkId || localRef(l.codeHost, l.codeWorkspaceId)
    if (!repos.some(r => r.homeLinkId === homeLinkId))
      repos.push({ homeLinkId, name: w?.name ?? l.codeName, workspaceId: w?.id ?? null })
    if (w) aliases.set(localRef(host, w.id), homeLinkId)
  }
  const ids = [workspaceId, ...repos.flatMap(r => r.workspaceId ? [r.workspaceId] : [])]
  const slots = ids.map(() => '?').join(',')
  const looseThreads = Number(db.prepare(`SELECT count(*) AS n FROM sessions WHERE parent_id IS NULL AND project_id IS NULL
    AND workspace_id IN (${slots})`).get(...ids)?.n)
  const source = db.prepare(`SELECT p.id, p.workspace_id, p.name, p.link_id, p.lifeos_project_id, p.archived,
    p.mode, p.branch, count(s.id) AS threads, max(s.updated_at) AS last_used
    FROM projects p LEFT JOIN sessions s ON s.project_id=p.id AND s.parent_id IS NULL
    WHERE p.workspace_id IN (${slots}) GROUP BY p.id ORDER BY p.created_at, p.id`).all(...ids) as Row[]
  const rows: ProjectMember[] = []
  for (const p of source) {
    const mirror = p.workspace_id === workspaceId
    const ref = mirror ? p.lifeos_project_id : p.link_id || localRef(host, p.id)
    if (!ref) continue
    rows.push({ kind: mirror ? 'lifeos' : 'code', ref, name: p.name, rowId: p.id,
      homeLinkId: repos.find(r => r.workspaceId === p.workspace_id)?.homeLinkId ?? null,
      mode: mirror ? null : p.mode, branch: p.branch, archived: !!p.archived, threads: p.threads, lastUsed: p.last_used })
  }

  const members = db.prepare(`SELECT m.* FROM workspace_project_members m JOIN workspace_projects p
    ON m.project_id=p.id WHERE p.sector=? ORDER BY m.rowid`).all(sector) as { project_id: string; kind: ProjectMember['kind']; ref: string; origins: string | null }[]
  const saved = db.prepare(`SELECT p.*, w.repo, w.code_link FROM workspace_projects p LEFT JOIN workspace_project_writes w
    ON w.id=p.id WHERE p.sector=? ORDER BY p.rowid`).all(sector) as {
    id: string; name: string; lifeos_project_id: string | null; home_link_id: string | null; branch: string | null
    state: WorkspaceProject['state']; steps: string; rules: string; updated_at: number; repo: string | null; code_link: string | null
  }[]
  const projects = saved.map((p): WorkspaceProject => {
    const project: WorkspaceProject = {
      id: p.id, name: p.name, lifeosProjectId: p.lifeos_project_id, state: p.state,
      homeLinkId: p.home_link_id && (aliases.get(p.home_link_id) ?? p.home_link_id), branch: p.branch,
      steps: JSON.parse(p.steps), rules: p.rules, updatedAt: p.updated_at, threads: 0,
      pending: [], members: members.filter(m => m.project_id === p.id).map((m): StoredMember => {
        const live = rows.find(r => r.kind === m.kind && (r.ref === m.ref || (r.kind === 'code' && r.rowId && localRef(host, r.rowId) === m.ref)))
          ?? emptyMember(m.kind, m.ref, p.name)
        return m.origins ? { ...live, origins: JSON.parse(m.origins) } : live
      })
    }
    if (!p.lifeos_project_id && p.state === 'active') project.pending.push('lifeos')
    if (p.repo) {
      project.pending.push('repo')
      // The checkout can finish after our wait. Its reserved link already
      // belongs here, so a concurrent review cannot draft a second group.
      const ready = rows.find(m => m.kind === 'code' && m.ref === p.code_link && m.homeLinkId === project.homeLinkId)
      if (ready && !project.members.some(m => m.kind === 'code' && m.ref === ready.ref)) project.members.push(ready)
    }
    project.threads = count(project)
    return project
  })
  const w = spaces.find(s => s.id === workspaceId)
  const workspaceRules = [...activeRules(db, workspaceId), ...(w?.preamble && w.preamble_enabled !== 0 ? [w.preamble] : [])]
  const list = { sector, host, projects, repos, looseThreads, revision: '' }
  return { ...list, revision: revision(list), rows, workspaceRules }
}

export function listOf({ rows: _rows, workspaceRules: _rules, ...list }: Inventory): ProjectList {
  return publicList(list)
}

/** Never send the source project's saved rules or commands along with a member. */
export function publicList<T extends ProjectList>(list: T): T {
  return { ...list, projects: list.projects.map(p => ({
    ...p, members: p.members.map(({ origins, ...member }: StoredMember) => {
      const source = origins?.at(-1)
      return source ? { ...member, undo: { id: source.id, name: source.name } } : member
    })
  })) }
}

export function saveProject(db: DatabaseSync, sector: string, p: WorkspaceProject): void {
  db.prepare(`INSERT INTO workspace_projects (id,sector,name,lifeos_project_id,home_link_id,branch,state,steps,rules,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, lifeos_project_id=excluded.lifeos_project_id,
      home_link_id=excluded.home_link_id, branch=excluded.branch, state=excluded.state, steps=excluded.steps,
      rules=excluded.rules, updated_at=excluded.updated_at WHERE sector=excluded.sector`)
    .run(p.id, sector, p.name, p.lifeosProjectId, p.homeLinkId, p.branch, p.state, JSON.stringify(p.steps), p.rules, Date.now())
  db.prepare('DELETE FROM workspace_project_members WHERE project_id=?').run(p.id)
  const add = db.prepare('INSERT INTO workspace_project_members (project_id,kind,ref,origins) VALUES (?,?,?,?)')
  for (const m of p.members as StoredMember[]) add.run(p.id, m.kind, m.ref, m.origins?.length ? JSON.stringify(m.origins) : null)
}

export function atomic(db: DatabaseSync, write: () => void): void {
  db.exec('SAVEPOINT workspace_project_save')
  try {
    write()
    db.exec('RELEASE workspace_project_save')
  } catch (err) {
    db.exec('ROLLBACK TO workspace_project_save; RELEASE workspace_project_save')
    throw err
  }
}
