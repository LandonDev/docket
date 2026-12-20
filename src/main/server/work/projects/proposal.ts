import type { MemberKey, ProjectEdit, ProjectMember, ProjectProposal, ProjectReview, WorkspaceProject } from '@shared/work/workspaceProjects'
import type { LifeosProject } from './mirrors'
import { count, digest, emptyMember, listOf, revision, type Inventory, type StoredMember } from './catalog'

export function projectRules(text: string, workspace: string[]): string {
  const lines = new Set(workspace.flatMap(block => block.split(/\r?\n/).map(line => line.trim())))
  const rules = text.split(/\r?\n/).filter(line => !lines.has(line.trim())).join('\n').trim()
  if (Buffer.byteLength(rules) > 2048) throw new Error('Project rules can use up to 2,048 bytes.')
  return rules
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
const byKey = (a: MemberKey, b: MemberKey) => a.kind === b.kind && a.ref === b.ref
const lifeId = (members: ProjectMember[]) => members.find(m => m.kind === 'lifeos')?.ref ?? null

function draft(sector: string, name: string, m: ProjectMember): WorkspaceProject {
  return {
    id: digest([sector, m.kind, m.ref]), name, lifeosProjectId: lifeId([m]), homeLinkId: m.homeLinkId,
    branch: m.branch, state: 'active', steps: [], rules: '', updatedAt: 0, members: [m], threads: m.threads, pending: []
  }
}

/** Edits name only rows in this server-built list. A client never supplies a grant, a LifeOS id to adopt or a checkout. */
export function editProjects(data: Inventory, projects: WorkspaceProject[], edits: ProjectEdit[]): void {
  function get(id: string, cancelling = false) {
    const p = projects.find(item => item.id === id)
    if (!p) throw new Error('Review the project list again.')
    if (p.pending.length && !cancelling) throw new Error('This project is still syncing. Try again when both sides are ready.')
    return p
  }
  for (const edit of edits) {
    const p = get(edit.projectId, edit.op === 'archive' && edit.archived)
    switch (edit.op) {
      case 'rename': p.name = edit.name; break
      case 'rules': p.rules = projectRules(edit.rules, data.workspaceRules); break
      case 'archive': {
        p.state = edit.archived ? 'archived' : 'active'
        p.pending = []
        break
      }
      case 'setHome': {
        if (edit.homeLinkId && !data.repos.some(r => r.homeLinkId === edit.homeLinkId))
          throw new Error('Choose a repo linked to this workspace.')
        p.homeLinkId = edit.homeLinkId
        p.branch = p.homeLinkId ? edit.branch : null
        break
      }
      case 'merge': {
        const into = get(edit.into)
        if (p === into) throw new Error('Choose another project to merge into.')
        const { members, pending: _pending, threads: _threads, updatedAt: _updated, ...origin } = p
        for (const m of members as StoredMember[]) {
          m.origins = [...m.origins ?? [], origin]
          into.members.push(m)
        }
        into.lifeosProjectId ??= p.lifeosProjectId
        into.threads = count(into)
        projects.splice(projects.indexOf(p), 1)
        break
      }
      case 'moveOut': {
        // Each merge adds a level, so undoing a nested merge restores the
        // previous group with its own undo still intact.
        const members: StoredMember[] = p.members
        const selected = members.find(m => byKey(m, edit.member))
        const source = selected?.origins?.at(-1)
        if (source) {
          const moving = members.filter(m => m.origins?.at(-1)?.id === source.id)
          for (const m of moving) m.origins!.pop()
          p.members = members.filter(m => !moving.includes(m))
          if (!p.members.some(m => m.kind === 'lifeos' && m.ref === p.lifeosProjectId)) p.lifeosProjectId = lifeId(p.members)
          p.threads = count(p)
          const restored = { ...source, members: moving, pending: [], updatedAt: 0, threads: 0 }
          if (edit.name && !source.lifeosProjectId) restored.name = edit.name
          restored.threads = count(restored)
          projects.push(restored)
          break
        }
        if (!selected || members.some(m => m.origins?.length)) throw new Error('Choose a member from the merged project.')
        // Older lists without an origin can still split an explicit group.
        const wanted = [edit.member, ...edit.with ?? []]
        const moving = p.members.filter(m => wanted.some(k => k.kind === m.kind && k.ref === m.ref))
        if (moving.length !== wanted.length || moving.length === p.members.length)
          throw new Error('Choose a member of a merged project.')
        p.members = p.members.filter(row => !moving.includes(row))
        p.lifeosProjectId = lifeId(p.members)
        p.threads = count(p)
        const m = moving.find(row => row.kind === 'code') ?? moving[0]!
        const separate = draft(data.sector, edit.name ?? m.name, m)
        separate.members = moving
        separate.threads = count(separate)
        separate.lifeosProjectId = lifeId(moving)
        separate.id = digest([p.id, 'move', wanted, p.updatedAt, projects.map(item => item.id)])
        projects.push(separate)
        break
      }
    }
  }
  const seen = new Set<string>()
  for (const p of projects) for (const m of p.members) {
    const key = m.kind + ':' + m.ref
    if (seen.has(key)) throw new Error('This row belongs to two projects. Review its links.')
    seen.add(key)
  }
}

export function propose(data: Inventory, life: LifeosProject[] | null, review: ProjectReview, now: number): ProjectProposal {
  const cutoff = now - (review.days ?? 60) * 86_400_000
  const earlier: ProjectProposal['earlier'] = []
  // Earlier rows retain their own group for history and search. Reconsider them
  // on every review in case one was reopened or used since the last press.
  const projects = structuredClone(data.projects.filter(p => p.state !== 'earlier'))
  const used = (row: ProjectMember) => projects.some(p => p.members.some(m => byKey(row, m)))
  const candidates: ProjectMember[] = []
  const code = data.rows.filter(m => m.kind === 'code')
  for (const m of code) {
    if (used(m)) continue
    if (m.archived || m.lastUsed === null || m.lastUsed < cutoff) {
      earlier.push({ ...m, reason: m.archived ? 'archived' : 'idle' })
    } else candidates.push(m)
  }
  const repoName = (m: ProjectMember) => data.repos.find(r => r.homeLinkId === m.homeLinkId)?.name
  const added = candidates.map(m => {
    const alone = code.filter(other => other.homeLinkId === m.homeLinkId && !other.archived).length === 1
    return draft(data.sector, alone ? repoName(m) ?? m.name : m.name, m)
  })
  projects.push(...added)
  const mirrors = data.rows.filter(m => m.kind === 'lifeos')
  for (const row of life ?? []) {
    // A lost add reply can already be visible in the feed. Do not adopt a
    // same-name row by guesswork while the keyed write resolves its identity.
    if (projects.some(p => p.pending.includes('lifeos') && same(p.name, row.name))) continue
    const mirror = mirrors.find(m => m.ref === row._id)
    const member = mirror ?? emptyMember('lifeos', row._id, row.name)
    if (used(member) || row.status !== 'active') continue
    // A shared repo name alone does not identify one of its branches.
    const names = added.filter(p => same(p.members[0]!.name, row.name))
    const matches = names.length ? names : added.filter(p => same(repoName(p.members[0]!) ?? '', row.name))
    const match = matches.length === 1 ? matches[0] : undefined
    if (match && !match.lifeosProjectId) {
      match.members.push(member)
      match.name = row.name
      match.lifeosProjectId = row._id
      match.threads = count(match)
    } else {
      const project = draft(data.sector, row.name, member)
      const retired = code.filter(m => m.archived && (same(m.name, row.name) ||
        (/\s+\d+$/.test(m.name) && row.name.toLowerCase().endsWith(' ' + m.name.toLowerCase()))))
      if (mirror?.archived || retired.length === 1) project.state = 'done'
      projects.push(project)
    }
  }
  for (const m of mirrors) {
    if (used(m)) continue
    earlier.push({ ...m, reason: 'finished' })
  }
  editProjects(data, projects, review.edits ?? [])
  const list = { ...listOf(data), projects }
  const toCreate = !life ? [] : projects.filter(p => !p.lifeosProjectId && p.state === 'active' && !p.pending.length)
    .map(p => ({ projectId: p.id, name: p.name }))
  return { ...list, savedRevision: data.revision, lifeosUnavailable: !life, revision: digest([!!life, revision(list), data.revision, review, toCreate, earlier.map(m => [m.kind, m.ref, m.reason])]), earlier, toCreate }
}

export function withEarlier(proposal: ProjectProposal): WorkspaceProject[] {
  const history = proposal.earlier.map(({ reason: _reason, ...m }) => {
    const group = draft(proposal.sector, m.name, m)
    group.state = 'earlier'
    return group
  })
  return [...proposal.projects, ...history]
}
