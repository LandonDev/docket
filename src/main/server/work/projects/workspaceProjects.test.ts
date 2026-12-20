import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectMeta, WorkspaceMeta } from '@shared/domain'
import type { ClientRequest } from '@shared/contract'
import type { SessionMeta } from '@shared/events'
import { projectCreate, projectEdit, projectOfRow, type ProjectCreate, type ProjectReview } from '@shared/work/workspaceProjects'
import { decidePreamble } from '../../projectPreamble'
import { addLink, ensureLinksRows } from '../links/store'
import type { Caller, WorkCtx } from '../modules'
import { addRule, ensureRulesTables } from '../rules/store'
import { ensureCatalog } from './catalog'
import { filing, shipOf } from './filing'
import { addedProject, workspaceProjectRequest } from './host'
import { openMirror, type LifeosProject } from './mirrors'
import { projectRules } from './proposal'
import { WorkspaceProjects, type ProjectPorts } from './service'

const job = { sector: 'life', host: 'here', workspaceId: 'job' }
const review = { workspaceId: job.workspaceId }
const create: ProjectCreate = { ...review, requestId: '34ea9adc-bd88-4912-92ce-74a746385b41', name: 'Summer', repo: { mode: 'local', homeLinkId: 'repo-link' } }
let db: DatabaseSync
let ports: ProjectPorts
let host: WorkspaceProjects
let life: LifeosProject[]
let receipts: Map<string, string>
let online = true
const row = (id: string, name: string, days = 0, archived = false, link: string | null = id, mirror: string | null = null) => {
  const made = Date.now() - days * 86_400_000
  db.prepare('INSERT INTO projects VALUES (?,?,?,?,?,?,?,?,?)')
    .run(id, mirror ? 'job' : 'repo', name, link, mirror, +archived, 'local', 'main', made)
  db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?)').run('s-' + id, null, id, null, made)
}
beforeEach(() => {
  db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE workspaces(id PRIMARY KEY,name,kind,sector,link_id,home,preamble,preamble_enabled);
    INSERT INTO workspaces VALUES ('job','Workshop','work','life',NULL,NULL,'Keep notes',1),('repo','Forest','code',NULL,'repo-link',NULL,NULL,1);
    CREATE TABLE projects(id PRIMARY KEY,workspace_id,name,link_id,lifeos_project_id,archived,mode,branch,created_at);
    CREATE TABLE sessions(id PRIMARY KEY,parent_id,project_id,workspace_id,updated_at);
    INSERT INTO sessions VALUES ('loose',NULL,NULL,'job',1),('child','loose',NULL,'job',1);`)
  ensureCatalog(db)
  ensureLinksRows(db)
  ensureRulesTables(db)
  addRule(db, 'job', 'Stay brief')
  addLink(db, { workHost: 'here', workWorkspaceId: 'job', workSector: 'life', workName: 'Workshop',
    codeHost: 'here', codeWorkspaceId: 'repo', codeLinkId: 'repo-link', codeName: 'Forest' })
  online = true
  life = []
  receipts = new Map()
  ports = {
    check: async () => job,
    account: () => online ? 'owner' : null,
    life: async () => life,
    add: vi.fn(async (_job, name, key) => {
      if (!receipts.has(key)) {
        const id = 'life-' + receipts.size
        receipts.set(key, id)
        life.push({ _id: id, name, status: 'active' })
      }
      return receipts.get(key)!
    }),
    code: vi.fn(async (repoId, name, repo, link, lifeId) => {
      const branch = repo.mode === 'local' ? 'main' : repo.branch
      db.prepare('INSERT INTO projects VALUES (?,?,?,?,?,?,?,?,?)').run('new', repoId, name, link, lifeId, 0, repo.mode, branch, Date.now())
      return { id: 'new' } as ProjectMeta
    }),
    file: (id, lifeId) => { db.prepare('UPDATE projects SET lifeos_project_id=? WHERE id=?').run(lifeId, id) }
  }
  host = new WorkspaceProjects(db, ports)
})
afterEach(() => db.close())

it('proposes from roots, names lone rows after the repo, and keeps Earlier and loose threads separate', async () => {
  row('first', 'Catch all', 80, false, null)
  row('old', 'Old', 121, true)
  life.push({ _id: 'l', name: 'Forest', status: 'active' }, { _id: 'f', name: 'Past', status: 'done' })
  const extended = { ...review, days: 120 }
  const initial = await host.propose(extended)
  expect(initial.projects).toMatchObject([{ name: 'Forest', lifeosProjectId: 'l', threads: 1, members: [{ ref: 'local:here:first' }, { ref: 'l' }] }])
  expect(initial.looseThreads).toBe(1)
  expect(initial.earlier).toMatchObject([{ rowId: 'old', reason: 'archived' }])
  expect((await host.propose(review)).earlier).toHaveLength(2)
  expect((await host.list('job')).projects).toEqual([])
  expect(ports.add).not.toHaveBeenCalled()
  await host.apply({ ...extended, revision: initial.revision })
  db.exec("UPDATE projects SET link_id='paired' WHERE id='first'")
  const list = await host.list('job')
  expect(projectOfRow(list, 'here', { id: 'old' }, 'code')?.state).toBe('earlier')
  expect(projectOfRow(list, 'far', { id: 'other', linkId: 'paired' }, 'code')?.name).toBe('Forest')
  expect(projectOfRow(list, 'far', { id: 'first' }, 'code')).toBeUndefined()
})

it('preserves shared branches, shows the origin, and applies a reviewed merge once with no legacy edits', async () => {
  row('one', 'First')
  row('two', 'Second')
  row('three', 'Retired', 2, true)
  row('mirror', 'Topic', 4, false, null, 'topic')
  life.push({ _id: 'retired', name: 'Retired', status: 'active' }, { _id: 'topic', name: 'Topic', status: 'active' })
  const before = db.prepare('SELECT * FROM projects').all()
  const initial = await host.propose(review)
  expect(initial.toCreate.map(p => p.name).sort()).toEqual(['First', 'Second'])
  expect(initial.projects.find(p => p.name === 'Retired')?.state).toBe('done')
  const [one, two] = initial.toCreate
  const edits: ProjectReview = { ...review, edits: [
    { op: 'merge', projectId: two.projectId, into: one.projectId },
    { op: 'rename', projectId: one.projectId, name: 'Together' },
    { op: 'rules', projectId: one.projectId, rules: 'Stay brief\nKeep notes\nCheck spelling' }
  ] }
  const proposal = await host.propose(edits)
  expect(proposal.toCreate).toEqual([{ name: 'Together', projectId: one.projectId }])
  const input = { ...edits, revision: proposal.revision }
  const [list] = await Promise.all([host.apply(input), host.apply(input)])
  expect(projectOfRow(list, job.host, { id: 'two' }, 'code')).toMatchObject({ name: 'Together', threads: 2, rules: 'Check spelling' })
  expect(projectOfRow(list, 'far', { id: 'remote', lifeosProjectId: 'topic' }, 'work')?.threads).toBe(1)
  expect((await host.propose(review)).toCreate).toEqual([])
  expect(ports.add).toHaveBeenCalledTimes(1)
  expect(db.prepare('SELECT * FROM projects').all()).toEqual(before)
  const split = { op: 'moveOut' as const, projectId: one.projectId, member: { kind: 'code' as const, ref: 'two' }, name: 'Separate' }
  await expect(host.edit({ ...review, revision: list.revision, edit: split })).rejects.toThrow('Preview')
  const separate = await host.propose({ ...review, edits: [split] })
  expect(separate.toCreate.map(p => p.name)).toEqual(['Separate'])
  const after = await host.apply({ ...review, edits: [split], revision: separate.revision })
  expect(projectOfRow(after, 'here', { id: 'two' }, 'code')?.name).toBe('Separate')
  expect(receipts.size).toBe(2)
})

it('checks stale presses and repo grants, then changes only the saved project', async () => {
  row('r', 'Start')
  const first = await host.propose(review)
  life.push({ _id: 'life1', name: 'Start', status: 'active' })
  await expect(host.apply({ ...review, revision: first.revision })).rejects.toThrow('changed')
  expect(ports.add).not.toHaveBeenCalled()
  const next = await host.propose(review)
  const projectId = next.projects[0].id
  const saved = await host.apply({ ...review, revision: next.revision })
  const edit = { op: 'setHome' as const, homeLinkId: 'missing', branch: 'trunk', projectId }
  await expect(host.edit({ ...review, revision: saved.revision, edit })).rejects.toThrow('linked')
  const moved = await host.edit({ ...review, revision: saved.revision, edit: { ...edit, homeLinkId: 'repo-link' } })
  expect(moved.projects[0].branch).toBe('trunk')
  const archived = await host.edit({ ...review, revision: moved.revision, edit: { op: 'archive', archived: true, projectId } })
  expect(archived.projects[0].state).toBe('archived')
  await expect(host.edit({ ...review, revision: moved.revision, edit })).rejects.toThrow('changed')
  expect(db.prepare('SELECT archived FROM projects').get()?.archived).toBe(0)
})

it('uses the same LifeOS key after a lost reply and a restart and creates one root row', async () => {
  const add = ports.add
  ports.add = async (...args) => { await add(...args); throw new Error('lost') }
  const first = await host.create(create)
  expect(first.projects[0].pending).toEqual(['lifeos'])
  expect(receipts.size).toBe(1)
  expect((await host.propose(review)).projects).toMatchObject([{ id: first.projectId, pending: ['lifeos'] }])
  ports.add = add
  host = new WorkspaceProjects(db, ports)
  await host.retry()
  const final = await host.create(create)
  expect(final.projects).toMatchObject([{ lifeosProjectId: 'life-0', branch: 'main', pending: [] }])
  expect(db.prepare('SELECT lifeos_project_id FROM projects').get()?.lifeos_project_id).toBe('life-0')
  expect(receipts.size).toBe(1)
  expect(ports.code).toHaveBeenCalledTimes(1)
  await expect(host.create({ ...create, name: 'Other' })).rejects.toThrow('request id')
})

it('queues the LifeOS half offline and retries the worktree after a checkout error', async () => {
  online = false
  const code = ports.code
  ports.code = async () => { throw new Error('checkout failed') }
  const input = { ...create, repo: { mode: 'worktree' as const, homeLinkId: 'repo-link', branch: 'oak' } }
  expect((await host.create(input)).projects[0].pending).toEqual(['lifeos', 'repo'])
  ports.code = code
  await host.retry()
  expect((await host.list('job')).projects[0]).toMatchObject({ branch: 'oak', pending: ['lifeos'] })
  online = true
  await host.retry()
  expect((await host.list('job')).projects[0].pending).toEqual([])
  expect(ports.add).toHaveBeenCalledOnce()
  expect(ports.code).toHaveBeenCalledOnce()
})

it('creates projects without repos and refuses a foreign repo before making anything', async () => {
  await expect(host.create({ ...create, repo: { mode: 'local', homeLinkId: 'far' } })).rejects.toThrow('linked')
  const list = await host.create({ ...create, repo: undefined })
  expect(list.projects[0]).toMatchObject({ homeLinkId: null, members: [{ kind: 'lifeos' }] })
  expect(ports.code).not.toHaveBeenCalled()
  expect(ports.add).toHaveBeenCalledOnce()
})

it('uses UTF-8 bytes, drops repeated workspace lines, and keeps the original preamble when there are no extra rules', async () => {
  expect(projectRules('Same\n' + '🌲'.repeat(512), [' Same '])).toHaveLength(1024)
  expect(() => projectRules('🌲'.repeat(513), [])).toThrow('2,048')
  const result = await host.create({ ...create, rules: 'Keep notes\nCheck spelling' })
  const ref = result.projects[0].members.find(m => m.kind === 'code')!.ref
  const code = { id: 'new', workspaceId: 'repo', linkId: ref, lifeosProjectId: 'life-0', name: 'Summer' } as ProjectMeta
  const spaces = [{ id: 'repo', kind: 'code', linkId: 'repo-link', preamble: 'Keep notes' }, { id: 'job', kind: 'work', sector: 'life' }] as WorkspaceMeta[]
  const ctx = { db, host: 'here', enabled: () => true, lifeos: { owner: () => ({ query: async () => life }) } } as unknown as WorkCtx
  const resolve = (row: ProjectMeta) => filing(ctx, spaces, row)
  const stamp = () => decidePreamble({
    session: { title: 'Check', projectId: 'new' } as SessionMeta, text: 'Check',
    store: { getProject: () => code, listWorkspaces: () => spaces, getSession: () => null, firstUserPreamble: () => null },
    workspaceProjectRules: row => resolve(row)?.rules
  })!.text
  expect(stamp()).toBe('Keep notes\nCheck spelling')
  expect(Buffer.byteLength(stamp())).toBe(25)
  const registry = { listProjects: () => [code], createProject: vi.fn(), workspaceProject: resolve }
  expect(await openMirror(ctx, registry, spaces[1], 'life-0')).toBe(code)
  expect(registry.createProject).not.toHaveBeenCalled()
  expect(resolve(code)?.fromJob?.workspaceId).toBe('job')
  db.exec('DELETE FROM work_links_rows')
  expect(stamp()).toBe('Keep notes')
})

it('accepts only a sector-matching LifeOS result', () => {
  const reply = { content: [{ type: 'text', text: '{"sector":"life","id":"lp"}' }] }
  expect(addedProject(reply, 'life')).toBe('lp')
  expect(() => addedProject(reply, 'other')).toThrow()
  expect(() => addedProject({ ...reply, isError: true }, 'life')).toThrow()
})

it.each(['apply', 'create', 'edit', 'list', 'propose', 'setSteps'])('keeps %s out of thread, peer and MCP calls', async verb => {
  const req = { method: 'work.projects.' + verb, params: review } as ClientRequest
  const caps = ['admin', 'approve']
  const callers: Caller[] = [
    { kind: 'model', caps }, { kind: 'remote', caps, peer: 'host', audience: 'client' },
    { kind: 'remote', caps, audience: 'mcp' }, { kind: 'local', caps, fromThread: true }, { kind: 'local', caps: [] },
    { kind: 'remote', caps, audience: 'client', client: 'phone' }, { kind: 'local', caps, via: 'box' }
  ]
  for (const by of callers) await expect(workspaceProjectRequest(req, {} as WorkCtx, by)).rejects.toThrow(/only|window/)
})

it('keeps finished mirrors in Earlier and marks a numbered release with a unique archived row as done', async () => {
  row('retired', 'Release 7', 3, true)
  row('past', 'History', 2, true, null, 'old')
  life.push({ _id: 'seven', name: 'Garden Release 7', status: 'active' }, { _id: 'old', name: 'History', status: 'done' })
  const p = await host.propose(review)
  expect(p.projects).toMatchObject([{ name: 'Garden Release 7', state: 'done' }])
  expect(p.earlier.map(m => m.reason)).toEqual(['archived', 'finished'])
  const list = await host.apply({ ...review, revision: p.revision })
  expect(list.projects.filter(item => item.state === 'earlier')).toHaveLength(2)
  expect((await host.propose(review)).projects).toHaveLength(1)
  expect(ports.add).not.toHaveBeenCalled()
})

it('replays a lost filing transaction without losing the stamp or adding a second project', async () => {
  online = false
  await host.create(create)
  online = true
  const file = ports.file
  ports.file = () => { throw new Error('interrupted') }
  await host.retry()
  expect((await host.list('job')).projects[0].pending).toEqual(['lifeos'])
  expect(receipts.size).toBe(1)
  ports.file = file
  await new WorkspaceProjects(db, ports).retry()
  expect(db.prepare('SELECT lifeos_project_id FROM projects').get()?.lifeos_project_id).toBe('life-0')
  expect(receipts.size).toBe(1)
})

it('never sends a pending press to a different account', async () => {
  const add = ports.add
  ports.add = async () => { throw new Error('unavailable') }
  await host.create(create)
  ports.add = add
  ports.account = () => 'different'
  await host.retry()
  expect(add).not.toHaveBeenCalled()
  expect((await host.list('job')).projects[0].pending).toEqual(['lifeos'])
  await cancelPending()
})

it('can undo a saved merge with the original LifeOS member and no new writes there', async () => {
  row('a', 'One')
  row('b', 'Two')
  const first = await host.propose(review)
  const saved = await host.apply({ ...review, revision: first.revision })
  const [a, b] = saved.projects
  const steps = [{ id: 'test', name: 'Check', kind: 'shell', run: 'check' }]
  db.prepare("UPDATE workspace_projects SET name='Winter',rules='Stay warm',steps=?,state='done' WHERE id=?").run(JSON.stringify(steps), b.id)
  const current = await host.list(job.workspaceId)
  const merged = await host.edit({ ...review, revision: current.revision, edit: { op: 'merge', projectId: b.id, into: a.id } })
  expect(db.prepare('SELECT id FROM workspace_project_writes WHERE id=?').get(b.id)).toBeUndefined()
  expect(merged.projects[0].members.find(m => m.ref === b.members[0].ref)?.undo).toEqual({ id: b.id, name: 'Winter' })
  expect(JSON.stringify(merged)).not.toContain('Stay warm')
  host = new WorkspaceProjects(db, ports)
  const undone = await host.edit({ ...review, revision: merged.revision, edit: {
    op: 'moveOut', projectId: a.id, member: { kind: 'code', ref: b.members[0].ref }
  } })
  expect(undone.projects[1]).toMatchObject({ id: b.id, name: 'Winter', lifeosProjectId: b.lifeosProjectId,
    state: 'done', steps, rules: 'Stay warm', homeLinkId: b.homeLinkId, branch: b.branch, members: current.projects[1].members })
  expect(ports.add).toHaveBeenCalledTimes(2)
})

async function cancelPending() {
  const proposal = await host.propose(review)
  const projectId = proposal.projects.find(p => p.pending.length)!.id
  const list = await host.edit({ ...review, revision: proposal.savedRevision, edit: { op: 'archive', projectId, archived: true } })
  expect(list.projects.find(p => p.id === projectId)).toMatchObject({ state: 'archived', pending: [] })
  expect(db.prepare('SELECT id FROM workspace_project_writes WHERE id=?').get(projectId)).toBeUndefined()
  await host.retry()
  expect((await host.propose(review)).projects.find(p => p.id === projectId)?.pending).toEqual([])
  expect((await host.create(create)).projects.find(p => p.id === projectId)?.state).toBe('archived')
}

it('lets the owner cancel when a repo disappears during setup', async () => {
  ports.code = async () => { throw new Error('unlinked') }
  await host.create(create)
  db.exec('DELETE FROM work_links_rows')
  await host.retry()
  await cancelPending()
})

it('can review and apply other projects even when a sector key never becomes ready', async () => {
  ports.add = async () => { throw new Error('key not ready') }
  await host.create(create)
  row('second', 'Another')
  const next = await host.propose(review)
  expect(next.toCreate).toMatchObject([{ name: 'Another' }])
  await host.apply({ ...review, revision: next.revision })
  await cancelPending()
})

it('bounds a lost write and an unreachable list and permits archive without authorizing a partial Apply', async () => {
  vi.useFakeTimers()
  try {
    ports.add = () => new Promise(() => {})
    ports.life = () => new Promise(() => {})
    const start = host.create(create)
    await vi.advanceTimersByTimeAsync(3000)
    expect((await start).projects[0].pending).toEqual(['lifeos'])
    const sheet = host.propose(review)
    await vi.advanceTimersByTimeAsync(3000)
    const result = await sheet
    expect(result).toMatchObject({ lifeosUnavailable: true, toCreate: [], projects: [{ pending: ['lifeos'] }] })
    ports.life = async () => { throw new Error('offline') }
    await expect(host.apply({ ...review, revision: result.revision })).rejects.toThrow('unavailable')
    await cancelPending()
  } finally { vi.useRealTimers() }
})

it('rejects oversized rules on the wire before checking repeated lines', () => {
  const rules = 'A'.repeat(8193)
  expect(projectCreate.safeParse({ ...create, rules }).success).toBe(false)
  expect(projectEdit.safeParse({ op: 'rules', projectId: 'one', rules }).success).toBe(false)
})

it('retains prior merge origins through another merge and undo', async () => {
  for (const name of ['A', 'B', 'C']) row(name, name)
  const preview = await host.propose(review)
  let list = await host.apply({ ...review, revision: preview.revision })
  const [a, b, c] = list.projects
  for (const [from, into] of [[b, a], [a, c]]) {
    list = await host.edit({ ...review, revision: list.revision, edit: { op: 'merge', projectId: from.id, into: into.id } })
  }
  for (const group of [c, a]) {
    list = await host.edit({ ...review, revision: list.revision, edit: { op: 'moveOut', projectId: group.id, member: { kind: 'code', ref: 'B' } } })
  }
  expect(list.projects.map(p => p.id).sort()).toEqual([a.id, b.id, c.id].sort())
  expect(receipts.size).toBe(3)
})

it('keeps a replayed create from bringing a merged project back', async () => {
  const first = await host.create(create)
  const other = await host.create({ ...create, name: 'More', repo: undefined, requestId: 'be0e6e12-ebad-4175-8fdb-3a89cbada732' })
  await host.edit({ ...review, revision: other.revision, edit: { op: 'merge', projectId: first.projectId, into: other.projectId } })
  await expect(host.create(create)).rejects.toThrow('changed')
  expect(receipts.size).toBe(2)
  expect((await host.list('job')).projects).toHaveLength(1)
})

it('keeps a lost reply and its new mirror in one group across a later Apply', async () => {
  const add = ports.add
  ports.add = async (...args) => { await add(...args); throw new Error('lost') }
  await host.create(create)
  row('mirror', create.name, 1, false, null, 'life-0')
  const sheet = await host.propose(review)
  await host.apply({ ...review, revision: sheet.revision })
  ports.add = add
  await host.retry()
  const list = await host.list(job.workspaceId)
  expect(list.projects).toMatchObject([{ lifeosProjectId: 'life-0', threads: 1, pending: [] }])
  expect(receipts.size).toBe(1)
})

it('reserves the code member while a checkout is late and joins that checkout on retry', async () => {
  vi.useFakeTimers()
  try {
    const code = ports.code
    let resume!: () => void
    const wait = new Promise<void>(resolve => { resume = resolve })
    ports.code = vi.fn(async (...args: Parameters<ProjectPorts['code']>) => { await wait; return code(...args) })
    const start = host.create(create)
    await vi.advanceTimersByTimeAsync(3000)
    expect((await start).projects[0].pending).toEqual(['repo'])
    const retry = host.retry()
    await vi.advanceTimersByTimeAsync(3000)
    await retry
    expect(ports.code).toHaveBeenCalledOnce()
    resume()
    await vi.advanceTimersByTimeAsync(0)
    const sheet = await host.propose(review)
    expect(sheet.earlier).toEqual([])
    expect(sheet.projects).toHaveLength(1)
    await host.retry()
    expect((await host.list(job.workspaceId)).projects[0].pending).toEqual([])
    expect(ports.code).toHaveBeenCalledOnce()
  } finally { vi.useRealTimers() }
})

it('does not multiply the timeout by the number of projects in a review', async () => {
  vi.useFakeTimers()
  try {
    for (const name of ['A', 'B', 'C']) row(name, name)
    ports.add = () => new Promise(() => {})
    const preview = await host.propose(review)
    const apply = host.apply({ ...review, revision: preview.revision })
    await vi.advanceTimersByTimeAsync(3000)
    expect((await apply).projects.map(p => p.pending)).toEqual([['lifeos'], ['lifeos'], ['lifeos']])
    expect((await host.propose(review)).toCreate).toEqual([])
  } finally { vi.useRealTimers() }
})

describe('ship steps', () => {
  const gate = { id: 'gate', name: 'Gate', kind: 'gate' } as const
  const smoke = { id: 'smoke', name: 'Smoke', kind: 'shell', run: 'bun run smoke', cwd: 'app' } as const

  async function saved() {
    row('a', 'One')
    const first = await host.propose(review)
    return host.apply({ ...review, revision: first.revision })
  }

  it('saves his whole list against the revision he read, and a stale sheet writes nothing', async () => {
    const list = await saved()
    const project = list.projects[0]
    const after = await host.setSteps({ ...review, revision: list.revision, projectId: project.id, steps: [gate, smoke] })
    expect(after.projects[0].steps).toEqual([gate, smoke])
    await expect(host.setSteps({ ...review, revision: list.revision, projectId: project.id, steps: [] })).rejects.toThrow('changed')
    expect((await host.list(job.workspaceId)).projects[0].steps).toEqual([gate, smoke])
    const none = await host.setSteps({ ...review, revision: after.revision, projectId: project.id, steps: [] })
    expect(none.projects[0].steps).toEqual([])
  })

  it.each([
    [[{ ...smoke, cwd: '../elsewhere' }], 'climb out'],
    [[{ ...smoke, cwd: 'a/../../b' }], 'climb out'],
    [[{ ...smoke, cwd: '~/bin' }], 'in full'],
    [[{ ...smoke, run: '' }], 'no run'],
    [[{ ...gate, cwd: '/tmp' }], 'takes no folder'],
    [[gate, { ...gate, id: 'again' }], 'one per built-in kind'],
    [[smoke, smoke], 'used twice']
  ])('refuses a list a step of which breaks the rules (%#)', async (steps, words) => {
    const list = await saved()
    await expect(host.setSteps({ ...review, revision: list.revision, projectId: list.projects[0].id, steps: steps as never })).rejects.toThrow(words)
    expect((await host.list(job.workspaceId)).projects[0].steps).toEqual([])
  })

  it('refuses a project that is not one of this workspace\'s, or one archived', async () => {
    const list = await saved()
    await expect(host.setSteps({ ...review, revision: list.revision, projectId: 'nope', steps: [gate] })).rejects.toThrow('not in this workspace')
    db.prepare("UPDATE workspace_projects SET state='archived'").run()
    const now = await host.list(job.workspaceId)
    await expect(host.setSteps({ ...review, revision: now.revision, projectId: now.projects[0].id, steps: [gate] })).rejects.toThrow('not in this workspace')
  })

  it('the engine reads the steps of the project a row files under, only through a live link, and none when it has none', async () => {
    const list = await saved()
    const project = list.projects[0]
    const code = { id: 'a', workspaceId: 'repo', linkId: 'a', name: 'One' } as ProjectMeta
    const spaces = [{ id: 'repo', kind: 'code', linkId: 'repo-link' }, { id: 'job', kind: 'work', sector: 'life' }] as WorkspaceMeta[]
    const ctx = { db, host: 'here', enabled: () => true, lifeos: {} } as unknown as WorkCtx
    expect(shipOf(ctx, spaces, code)).toBeNull()
    await host.setSteps({ ...review, revision: list.revision, projectId: project.id, steps: [gate, smoke] })
    expect(shipOf(ctx, spaces, code)).toMatchObject({ id: project.id, name: project.name, steps: [gate, smoke] })
    // Steps a hand wrote into the row that are not steps: none, never a guess.
    db.prepare("UPDATE workspace_projects SET steps='[{\"id\":\"x\"}]'").run()
    expect(shipOf(ctx, spaces, code)).toBeNull()
    db.prepare('UPDATE workspace_projects SET steps=?').run(JSON.stringify([gate]))
    // A thread born from another job is never given this job's steps, as for its rules.
    expect(shipOf(ctx, spaces, code, { linkFrom: { projectSector: 'other' } } as SessionMeta)).toBeNull()
    expect(shipOf(ctx, spaces, code, { linkFrom: { projectSector: 'life' } } as SessionMeta)).toMatchObject({ steps: [gate] })
    db.exec('DELETE FROM work_links_rows')
    expect(shipOf(ctx, spaces, code)).toBeNull()
  })
})
