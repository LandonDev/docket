import { randomUUID } from 'node:crypto'
import type { SessionMeta } from '@shared/events'
import type { LinkRows } from '@shared/contract-crosshost'
import { repoKey, type LinkProposal, type ProposalArgs } from '@shared/linkProposal'
import { protectedBatchThread } from '@shared/work/ids'
import { codeSideIs } from './work/links/rule'
import type { ScopeFacts } from './work/scope'

type Caller = Pick<SessionMeta, 'scope' | 'linkFrom' | 'openedRepo' | 'projectPress' | 'farStarter'>
export const refusesProposal = 'refused: only your own code threads started outside a job can propose links'

export function canPropose(caller: Caller | undefined | null): boolean {
  return !!caller && caller.scope !== 'work' && !caller.linkFrom && !protectedBatchThread(caller)
}

// Never forward a workspace's preamble, account pins or other settings.
export function linkRows(host: string, facts: ScopeFacts): LinkRows {
  return {
    host,
    workspaces: facts.workspaces().map(({ id, name, path, githubRepo, linkId, kind, home, sector }) =>
      ({ id, name, path: kind === 'work' ? '' : path, githubRepo, linkId, kind, home, sector })),
    links: [...(facts.links?.() ?? [])]
  }
}

type Member = LinkRows['workspaces'][number] & { host: string }
type Group = { key: string; copies: Member[] }
const fold = (s: string) => s.toLowerCase().replace(/[ _-]/g, '')
const leaf = (s: string) => s.split(/[\\/]/).at(-1) ?? ''

function matches(groups: Map<string, Group>, value: string): Group[] {
  const exact = groups.get(value)
  if (exact) return [exact]
  const all = [...groups.values()]
  const path = all.filter(g => g.copies.some(w => w.path && w.path === value))
  if (path.length) return path
  const token = fold(value)
  return all.filter(g => g.copies.some(w => {
    const aliases = w.kind === 'work' ? [w.name, w.sector] : [w.name, leaf(w.path), w.githubRepo, leaf(w.githubRepo ?? '')]
    return aliases.some(s => s && token && fold(s) === token)
  }))
}

export function resolveProposal(args: ProposalArgs, hosts: LinkRows[], missed: string[]): LinkProposal {
  const repos = new Map<string, Group>()
  const jobs = new Map<string, Group>()
  for (const { host, workspaces } of hosts) {
    for (const w of workspaces) {
      const work = w.kind === 'work'
      const key = work ? 'job:' + (w.sector || host + ':' + w.id) : repoKey(host, w.id, w.linkId)
      const groups = work ? jobs : repos
      const group = groups.get(key) ?? { key, copies: [] as Member[] }
      group.copies.push({ ...w, host })
      groups.set(key, group)
    }
  }
  // Prefer the job home's current rows. When it is offline a known copy
  // still keeps that repo out of rest.
  const reached = new Set(hosts.map(h => h.host))
  const links = hosts.flatMap(h => h.links.filter(l => l.workHost === h.host || !reached.has(l.workHost)))
  const grants = (repo: Group) => links.filter(l => repo.copies.some(w =>
    codeSideIs(l, { host: w.host, workspaceId: w.id, linkId: w.linkId })))
  const rows: LinkProposal['rows'] = []
  const unresolved: string[] = []
  const reserved = new Set<Group>()
  function add(repos: Group[], job: string, rest: boolean) {
    const found = matches(jobs, job)
    const owner = found.length === 1 ? found[0] : null
    const marks = new Set(owner?.copies.flatMap(w => w.home ? [w.home] : []))
    const home = owner?.copies.find(w => !w.home && (!marks.size || (marks.size === 1 && marks.has(w.host))))
    if (!owner || !home) {
      unresolved.push(`Job “${job}” ${found.length > 1 ? 'matches several jobs' : found.length ? 'has no reachable home' : 'was not found'}.`)
      return
    }
    for (const repo of repos) {
      if (rows.some(r => r.job.key === owner.key && r.repo.key === repo.key)) continue
      const copy = repo.copies.find(w => w.host === home.host) ?? repo.copies[0]
      rows.push({
        job: { key: owner.key, host: home.host, workspaceId: home.id, name: home.name, sector: home.sector ?? null },
        repo: { key: repo.key, host: copy.host, workspaceId: copy.id, name: copy.name, linkId: copy.linkId ?? null },
        linked: grants(repo).some(l => owner.copies.some(w => w.host === l.workHost && w.id === l.workWorkspaceId)),
        rest
      })
    }
  }
  for (const { repo, job } of args.pairs) {
    const found = matches(repos, repo)
    for (const group of found) reserved.add(group)
    if (found.length !== 1) unresolved.push(`Repo “${repo}” ${found.length ? 'matches several repos' : 'was not found'}.`)
    add(found.length === 1 ? found : [], job, false)
  }
  if (args.rest) add([...repos.values()].filter(g => !reserved.has(g) && !grants(g).length), args.rest, true)
  return { id: randomUUID(), rows, unresolved, missed }
}

// Also the plain transcript for phone clients.
export function proposalWords(p: LinkProposal): string {
  return [
    'Proposed links',
    ...p.rows.map(r => `${r.repo.name} → ${r.job.name}${r.linked ? ' (already linked)' : ''}`),
    ...p.unresolved, ...p.missed.map(name => `Could not check ${name}.`),
    p.rows.some(r => !r.linked) ? 'Review and link on a computer.' : 'No new links.'
  ].join('\n')
}
