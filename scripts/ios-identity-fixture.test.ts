import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import type { WorkspaceLink } from '../src/shared/contract-work-links'
import type { HeldMaster } from '../src/shared/mastersRules'
import type { ProjectMeta, SessionMeta, WorkspaceMeta } from '../src/renderer/src/lib/tcserver/types'
import { projectActivity, threadKey, type ActivitySnapshot } from '../src/renderer/src/oneDocket/features/activity/activity'
import { visibleByDefault } from '../src/renderer/src/oneDocket/features/activity/membership'
import { column } from '../src/renderer/src/oneDocket/features/sidebar/column'
import { activityRoots, scope } from '../src/renderer/src/oneDocket/features/sidebar/scope'
import { workspaceOrder, type Row } from '../src/renderer/src/oneDocket/frame/rows'
import { unreadByTab, workingByTab, workspaceIdentity, type WorkspaceKey } from '../src/renderer/src/oneDocket/identity'

/* The phone lists jobs and repos by One Docket's rules (ios/TempCodeClient/Sources/TempCodeClient/Shell/
 * WorkspaceIdentity.swift and WorkspaceThreads.swift). This test runs the desktop's own code over small made-up
 * worlds and holds Fixtures/identity.json to its answers: a desktop rule changed and not carried to the phone fails
 * here, and WorkspaceIdentityTests fails the phone that differs from the file. UPDATE_FIXTURES=1 writes it. */

const FIXTURE = resolve(join(__dirname, '../ios/TempCodeClient/Tests/TempCodeClientTests/Fixtures/identity.json'))

type Space = Partial<WorkspaceMeta> & { id: string }
type Thread = Partial<SessionMeta> & { id: string }
interface World {
  name: string
  box: string | null
  order: string[]
  hosts: { id: string; workOn?: boolean; reachable?: boolean; workspaces: Space[]; projects?: { id: string; workspaceId: string }[]; threads?: Thread[] }[]
  links?: Partial<WorkspaceLink>[]
  /** What he has seen, by thread; `floor` stands for the rest. */
  seen?: Record<string, number>
  saved?: string[]
}

const FLOOR = 100
const job = (id: string, sector: string | null, more: Partial<Space> = {}): Space => ({ id, kind: 'work', sector, name: `Job ${id}`, ...more })
const repo = (id: string, linkId: string | null = null, more: Partial<Space> = {}): Space => ({ id, linkId, name: `Repo ${id}`, ...more })

const link = (l: Partial<WorkspaceLink>): WorkspaceLink => ({
  id: 'link', madeAt: 1, workHost: 'box', workWorkspaceId: 'garden', workSector: 'garden', workName: 'Garden',
  codeHost: 'mac', codeWorkspaceId: 'site', codeLinkId: null, codeName: 'Site', ...l
})

const garden = job('garden', 'garden')
const shop = job('shop', 'shop')
const site = repo('site', 'wl_site', { createdAt: 4 })
const farSite = repo('site2', 'wl_site')

const named: World[] = [
  { name: 'copies of one repo are one row, the oldest copy first', box: 'box', order: ['mac', 'mini'], hosts: [
    { id: 'mac', workspaces: [site] }, { id: 'box', workspaces: [farSite] }, { id: 'mini', workspaces: [repo('extra', 'wl_site', { createdAt: 2 })] }] },
  { name: 'a younger copy on the same computer stands alone', box: 'box', order: ['mac'], hosts: [
    { id: 'box', workspaces: [repo('dup', 'wl_site', { createdAt: 6 }), farSite] }, { id: 'mac', workspaces: [site] }] },
  { name: 'a job goes by its sector, and an old stamp on it joins nothing', box: 'box', order: ['mac', 'mini'], hosts: [
    { id: 'box', workspaces: [farSite, { ...garden, linkId: 'wl_site' }] }, { id: 'mac', workspaces: [job('garden', 'garden')] },
    { id: 'mini', workspaces: [job('alone', null)] }] },
  { name: 'a job is served by the computer its copies name, else by the box', box: 'box', order: ['mac', 'mini'], hosts: [
    { id: 'mac', workspaces: [garden, { ...shop, home: 'box' }] }, { id: 'box', workspaces: [{ ...garden, home: 'mac' }, shop] }] },
  { name: 'marks that disagree leave a job with no home', box: 'box', order: ['mac', 'mini'], hosts: [
    { id: 'mac', workspaces: [{ ...garden, home: 'mini' }] }, { id: 'mini', workspaces: [garden] }, { id: 'box', workspaces: [{ ...garden, home: 'mac' }] }] },
  { name: 'a home with Work off or out of reach serves nothing', box: 'box', order: ['mac', 'mini'], hosts: [
    { id: 'mac', workOn: false, workspaces: [garden] }, { id: 'mini', workspaces: [garden] }, { id: 'box', reachable: false, workspaces: [garden] }] },
  { name: 'linked repos stand inside their jobs, in link order', box: 'box', order: ['mac'], hosts: [
    { id: 'mac', workspaces: [site], threads: [
      { id: 'first', workspaceId: 'site', status: 'running', busySince: 5 },
      { id: 'fromShop', workspaceId: 'site', status: 'idle', updatedAt: 300, linkFrom: { host: 'box', workspaceId: 'shop', by: 'owner' } }] },
    { id: 'box', workspaces: [farSite, repo('tools'), garden, shop], threads: [
      { id: 'own', workspaceId: 'garden', scope: 'work', status: 'idle', updatedAt: 250 },
      { id: 'chat', scope: 'work', status: 'waiting' }, { id: 'plain', status: 'idle', updatedAt: 200 }] }],
    links: [
      { id: 'third', madeAt: 3, codeHost: 'box', codeWorkspaceId: 'tools' },
      { id: 'join', madeAt: 1, codeLinkId: 'wl_site' },
      { id: 'join2', madeAt: 2, codeLinkId: 'wl_site', workWorkspaceId: 'shop', workSector: 'shop' }] },
  { name: 'a link finds its job and its repo by sector and stamp when the named copies are away', box: 'box', order: ['mac', 'mini'], hosts: [
    { id: 'box', workspaces: [farSite] }, { id: 'mini', workspaces: [garden] }],
    links: [{ codeLinkId: 'wl_site' }] },
  { name: 'a repo is alone again once its job is gone', box: 'box', order: ['mac'], hosts: [
    { id: 'box', workspaces: [farSite] }], links: [{ codeLinkId: 'wl_site' }] },
  { name: 'a master leads its place, its threads on two computers counted under it', box: 'box', order: ['mac'], hosts: [
    { id: 'mac', workspaces: [site], threads: [
      { id: 'away', workspaceId: 'site', masterId: 'boss', status: 'running', busySince: 9 },
      { id: 'asks', workspaceId: 'site', masterId: 'boss', status: 'waiting', busySince: 8 }] },
    { id: 'box', workspaces: [farSite], threads: [
      { id: 'boss', workspaceId: 'site2', isMaster: true, status: 'idle', updatedAt: 90 },
      { id: 'here', workspaceId: 'site2', masterId: 'boss', status: 'done', updatedAt: 400 },
      { id: 'late', workspaceId: 'site2', masterId: 'boss', status: 'done', updatedAt: 400, unreported: true },
      { id: 'agent', workspaceId: 'site2', parentId: 'here', status: 'running' },
      { id: 'read', workspaceId: 'site2', status: 'done', updatedAt: 50 }] }] },
  { name: 'a need he cleared waits, a limit is not his to answer, an old failure is out of sight', box: 'box', order: [], hosts: [
    { id: 'box', workspaces: [farSite], threads: [
      { id: 'cleared', workspaceId: 'site2', status: 'waiting', clearedNeed: { at: 1, own: 'waiting' } },
      { id: 'limit', workspaceId: 'site2', status: 'stopped', updatedAt: 60, failure: { kind: 'rate_limited', summary: 'Out', cause: 'limit' } as never },
      { id: 'old', workspaceId: 'site2', status: 'error', updatedAt: 60 }, { id: 'new', workspaceId: 'site2', status: 'error', updatedAt: 160 },
      { id: 'parent', workspaceId: 'site2', status: 'idle', updatedAt: 60, treeHasLiveWork: true }, { id: 'asker', parentId: 'parent', status: 'waiting' }] }] },
  { name: 'a new job stands after the last job, a new repo at the end', box: 'box', order: ['mac'], saved: ['code:box:site2', 'job:garden', 'code:gone', 'code:wl_site'], hosts: [
    { id: 'box', workspaces: [farSite, garden, shop, repo('tools'), job('field', 'field')], threads: [
      { id: 't', workspaceId: 'tools', updatedAt: 9 }, { id: 'f', workspaceId: 'field', scope: 'work', updatedAt: 80 }] }] }
]

/** Small random worlds, the same ones at every run. */
function random(count: number): World[] {
  let seed = 7
  const next = (): number => ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648)
  const pick = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]!
  const worlds: World[] = []
  for (let n = 0; n < count; n++) {
    const hosts = ['box', 'mac', 'mini'].slice(0, 1 + Math.floor(next() * 3)).map((id) => {
      const workspaces: Space[] = []
      const threads: Thread[] = []
      for (let w = 0; w < 4; w++) {
        const at = `${id}-w${w}`
        workspaces.push(next() < 0.4 ? job(at, pick(['garden', 'shop', null])) : repo(at, pick(['one', 'two', null]), { createdAt: Math.floor(next() * 5) }))
      }
      const projects = [{ id: `${id}-p`, workspaceId: `${id}-w0` }]
      for (let t = 0; t < 8; t++) {
        const status = pick(['idle', 'done', 'running', 'waiting', 'watching', 'queued', 'paused', 'stopped', 'error', 'starting'] as const)
        const thread: Thread = { id: `${id}-t${t}`, status, updatedAt: 50 + Math.floor(next() * 200), createdAt: Math.floor(next() * 50) }
        if (next() < 0.85) thread.workspaceId = `${id}-w${Math.floor(next() * 4)}`
        if (next() < 0.2) thread.projectId = `${id}-p`
        if (next() < 0.3) thread.scope = 'work'
        if (status !== 'idle' && status !== 'done') thread.busySince = Math.floor(next() * 90)
        if (t === 0) thread.isMaster = true
        // A batch thread, on this computer or another; a failed one he has read is the one rule the two lists part on.
        else if (next() < 0.25) Object.assign(thread, { masterId: `${pick(['box', id])}-t0` }, status === 'error' || status === 'stopped' ? { updatedAt: 200 } : {})
        else if (next() < 0.15) thread.parentId = `${id}-t${t - 1}`
        if (next() < 0.1) thread.treeHasLiveWork = true
        threads.push(thread)
      }
      return { id, workOn: next() < 0.8, reachable: next() < 0.8, workspaces, projects, threads }
    })
    const all = hosts.flatMap((h) => h.workspaces.map((w) => ({ host: h.id, w })))
    const jobs = all.filter((a) => a.w.kind === 'work')
    const repos = all.filter((a) => a.w.kind !== 'work')
    const links: Partial<WorkspaceLink>[] = []
    for (let l = 0; l < 3 && jobs.length && repos.length; l++) {
      const a = pick(jobs), b = pick(repos)
      links.push({ id: `l${l}`, madeAt: Math.floor(next() * 3), workHost: a.host, workWorkspaceId: a.w.id, workSector: a.w.sector ?? null, codeHost: b.host, codeWorkspaceId: b.w.id, codeLinkId: b.w.linkId ?? null })
    }
    for (const host of hosts) for (const thread of host.threads) if (jobs.length && next() < 0.2) { const from = pick(jobs); thread.linkFrom = { host: from.host, workspaceId: from.w.id, by: 'owner' } }
    worlds.push({ name: `made up ${n + 1}`, box: 'box', order: ['mac', 'mini'], hosts, links })
  }
  return worlds
}

function answer(world: World) {
  const workspaces = world.hosts.flatMap((h) => h.workspaces.map((w) => ({ path: `/${h.id}/${w.id}`, git: true, createdAt: 1, name: w.id, ...w, environmentId: h.id }) as WorkspaceMeta))
  const links = (world.links ?? []).map(link)
  const identity = workspaceIdentity({
    primary: '', box: world.box, ownOrder: world.order, workspaces, links,
    workOn: new Set(world.hosts.filter((h) => h.workOn !== false).map((h) => h.id)),
    reachable: new Set(world.hosts.filter((h) => h.reachable !== false).map((h) => h.id))
  })
  const metas = world.hosts.flatMap((h) => (h.threads ?? []).map((t) => ({ title: t.id, status: 'idle', archived: false, parentId: null, createdAt: 1, updatedAt: 10, ...t, environmentId: h.id }) as SessionMeta))
  const projects = world.hosts.flatMap((h) => (h.projects ?? []).map((p) => ({ ...p, name: p.id, environmentId: h.id }) as ProjectMeta))
  const hosts = world.hosts.map((h) => ({ host: h.id, environmentId: h.id, name: h.id, state: 'online' as const, asOf: 0 }))
  const briefs = new Map(metas.filter((m) => m.isMaster).map((m) => [threadKey({ host: m.environmentId, sessionId: m.id }), {
    id: m.id, status: m.status, needs: [], threads: metas.filter((t) => t.masterId === m.id && !t.parentId).map((t) => ({ id: t.id, host: t.environmentId, title: t.title, status: t.status }))
  } as unknown as HeldMaster]))
  const rows = projectActivity({ metas, projects, hosts, briefs, summaries: new Map(), digests: new Map() }, 1_000)
  const activity: ActivitySnapshot = { version: 1, revision: 1, hosts, rows }
  const seen = world.seen ?? {}
  const roots = [...activityRoots(undefined, activity, undefined, seen, FLOOR).values()]
  const counts = (map: ReadonlyMap<WorkspaceKey, number>) => Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : 1)))
  const ids = (items: { row: { ref: { sessionId: string } } }[]) => items.map((i) => i.row.ref.sessionId)
  const order = workspaceOrder((world.saved ?? []) as WorkspaceKey[], identity.tabs.map((t) => ({ key: t.key, label: t.label }) as Row), identity,
    roots.map((r) => ({ updatedAt: r.row.updatedAt, row: { workspace: r.row.workspace } })))
  return {
    tabs: identity.tabs.map((t) => ({
      key: t.key, label: t.label, home: t.job?.home ? [t.job.home.environmentId, t.job.home.id] : null,
      code: t.code.map((c) => ({ key: c.key, label: c.label, copies: c.copies.map((w) => [w.environmentId, w.id]) }))
    })),
    order,
    unread: counts(unreadByTab(identity, roots)),
    working: counts(workingByTab(identity, roots)),
    pages: identity.tabs.map((t) => {
      const groups = scope(t.key, identity, activity, undefined, seen, FLOOR, true).groups
      const shown = new Map([...groups].map(([name, items]) => [name, items.filter((i) => visibleByDefault(i))]))
      const { needs, places } = column(shown)
      return {
        key: t.key,
        needs: needs.map((n) => n.item!.row.ref.sessionId),
        running: [...places.values()].flatMap((p) => ids(p.working)),
        places: [...places].map(([name, p]) => ({ key: name === 'Threads' ? (t.job ?? t.code[0]!).key : name, resting: ids(p.resting), rest: groups.get(name)!.length - shown.get(name)!.length }))
      }
    })
  }
}

it('the phone’s identity cases are the desktop’s answers', () => {
  const worlds = [...named, ...random(30)].map((world) => ({ ...world, floor: FLOOR, links: (world.links ?? []).map(link), answer: answer(world) }))
  const computed = `[\n${worlds.map((w) => JSON.stringify(w)).join(',\n')}\n]\n`
  if (process.env.UPDATE_FIXTURES === '1') writeFileSync(FIXTURE, computed)
  expect(readFileSync(FIXTURE, 'utf8'), 'run with UPDATE_FIXTURES=1, then carry the change to WorkspaceIdentity.swift or WorkspaceThreads.swift').toBe(computed)
})
