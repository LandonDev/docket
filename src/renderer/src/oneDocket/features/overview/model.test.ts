import { expect, it } from 'vitest'
import { workspaceIdentity } from '../../identity'
import type { WorkspaceMeta, ProjectMeta } from '../../../lib/tcserver/types'
import type { HostItem } from '../../../work/outbox/store'
import type { ActivityRow } from '../activity/activity'
import { dataset, groupBy, initial, select, timeline } from './model'

const now = 5_000_000
const box = { host: 'server', environmentId: 'server', name: 'Studio Box', state: 'online', asOf: now } as const
const workspace = { host: box.host, workspaceId: 'a' }
const copy = { host: 'mac', workspaceId: 'b' }
const linked = { host: 'mac', workspaceId: 'a' }
const identity = workspaceIdentity({
  primary: 'mac', box: 'server', ownOrder: [], workOn: new Set(['mac']), reachable: new Set(['mac', 'server']),
  workspaces: [
    { id: 'a', environmentId: 'server', name: 'Research', path: '/src', linkId: 'wl_shared' },
    { id: 'b', environmentId: 'mac', name: 'Research', path: '/src', linkId: 'wl_shared' },
    { id: 'a', environmentId: 'mac', name: 'School', kind: 'work', sector: 'school' },
    { id: 'c', environmentId: 'server', name: 'School copy', kind: 'work', sector: 'school' }
  ] as WorkspaceMeta[],
  links: [{ workHost: 'mac', workWorkspaceId: 'a', codeHost: 'server', codeWorkspaceId: 'a' } as never]
})
const projects = [{ environmentId: 'server', workspaceId: 'a', id: 'p', name: 'Drafts' }] as ProjectMeta[]
function activity(id: string, extra: Partial<ActivityRow> = {}): ActivityRow {
  return {
    ref: { host: 'server', sessionId: id },
    environmentId: 'server',
    title: id,
    status: 'done',
    scope: 'code',
    workspace,
    updatedAt: now,
    readAt: 0,
    pendingChildren: [],
    ...extra
  } as ActivityRow
}
const run = activity('first', {
  status: 'running',
  provider: 'codex',
  model: 'gpt-6.1-sol',
  project: { ...workspace, projectId: 'p' },
  latestStep: 'Testing fonts',
  linkFrom: linked,
  activeElapsed: 600000,
  forecast: { at: now + 300000 } as ActivityRow['forecast']
})
const done = activity('report', { workspace: copy, ref: { host: 'mac', sessionId: 'report' } })
const pins = [2, 5, 2].map((seq) => ({ ref: { ...done.ref, seq }, ts: seq, available: true }))
const rows = [
  run,
  run,
  done,
  activity('report', { readAt: now }),
  activity('ask', { status: 'waiting' }),
  activity('wait', { status: 'queued' }),
  activity('child', { parentId: 'first' }),
  activity('notes', { workspace: null, scope: 'work', updatedAt: 1 }),
  activity('hi', { workspace: null, housed: true })
]
const data = dataset({ version: 1, revision: 0, hosts: [box], rows }, identity, { version: 1, hosts: [], pins, changes: [] }, {}, 0, projects)
it('groups explicit copies, separates loose homes, and counts a linked thread just once', () => {
  expect(data.spaces.map((s) => s.name)).toEqual(['School', 'Work Chats', 'Chats'])
  expect(groupBy(data.items, (i) => i.space.key).get('job:school')).toHaveLength(5)
  expect(select(data.items, { ...initial, scope: 'job:school', filter: 'All' }, now).selected).toHaveLength(5)
})
it('keeps saves by host and event, independent of the native unread rule', () => {
  const { counts } = select(data.items, initial, now)
  expect(counts).toEqual({ Active: 6, All: 7, Running: 1, Unread: 2, Waiting: 1, 'Needs you': 1, Finished: 4, 'Review later': 1 })
  const { selected } = select(data.items, { ...initial, filter: 'Review later' }, now)
  expect(selected.map((i) => i.row)).toEqual([done])
  expect(selected[0].pins.map((p) => p.ref.seq)).toEqual([5, 2])
  const seen = dataset(
    { version: 1, revision: 1, hosts: [], rows: [done] },
    undefined,
    { version: 1, hosts: [], pins, changes: [] },
    { report: now },
    0
  )
  expect(seen.items[0]).toMatchObject({ unread: false, pins: [pins[1], pins[0]] })
})
it('searches the model label and id, command and project names', () => {
  for (const query of ['SOL', 'gpt-6.1-sol', 'drafts testing school', 'research fonts']) {
    const { selected, counts } = select(data.items, { ...initial, query }, now)
    expect(selected.map((i) => i.row)).toEqual([run])
    expect(counts.All).toBe(1)
  }
})
it.each(['Studio Box', 'server'])('does not find a thread by computer name or ID %s', query => {
  expect(select(data.items, { ...initial, query }, now).selected).toEqual([])
})
it('keeps active work in a time range and leaves the input in provider order', () => {
  expect(select(data.items, { ...initial, minutes: 30 }, now + 3600000).selected).toHaveLength(3)
  expect(select(data.items, { ...initial, sort: 'Oldest' }, now).selected[0].row.title).toBe('notes')
  expect(data.items[0].row).toBe(run)
})
it('clips elapsed time and forecasts to the axis and never invents a finish', () => {
  const item = data.items[0]
  expect(timeline(item, now, 30)).toMatchObject({ elapsed: 1 / 3, forecast: 1 / 6 })
  expect(timeline(item, now, 5)).toMatchObject({ elapsed: 2 / 3, forecast: 1 / 3 })
  expect(timeline({ ...item, row: { ...run, forecast: null } }, now, 5).forecast).toBe(0)
  expect(timeline(data.items[1], now, 5).completed).toBe(2 / 3)
})
it('drops the future stripe when the host goes stale, even if the last snapshot had an estimate', () => {
  const item = data.items[0]
  expect(timeline({ ...item, host: { ...box, state: 'stale' } }, now, 30).forecast).toBe(0)
})

it('attributes shared repo threads to the job they came from and includes every job copy', () => {
  const other = { ...identity.tabs[0], key: 'job:other' as const, job: null }
  const both = { ...identity, tabsFor: (ref: typeof workspace) => [other, ...identity.tabsFor(ref)] }
  const job = activity('mail', { workspace: { host: 'server', workspaceId: 'c' }, scope: 'work' })
  const mixed = dataset({ version: 1, revision: 1, hosts: [], rows: [run, job] },
    { ...both, tabs: [...identity.tabs, other], tabsFor: ref => ref.workspaceId === 'c' ? identity.tabsFor(ref) : both.tabsFor(ref) },
    undefined, {}, 0)
  expect(mixed.items.map(i => i.space.key)).toEqual(['job:school', 'job:school'])
})
it('shows held acts only on the originating thread and rolls a child up once', () => {
  const parent = activity('batch', { isMaster: true })
  const child = { ...done, master: parent.ref }
  const other = activity('report', { readAt: now })
  const waiting = [
    { ref: { at: 'host', id: 'h1' }, sessionId: 'report', state: 'held', environmentId: 'mac' },
    { ref: { at: 'host', id: 'h2' }, sessionId: 'report', state: 'sending', environmentId: 'server' },
    { ref: { at: 'host', id: 'h3' }, sessionId: 'report', state: 'held', scheduledFor: 1, environmentId: 'server' }
  ] as HostItem[]
  const live = dataset({ version: 1, revision: 1, hosts: [], rows: [parent, child, other] }, identity, undefined, {}, 0, [], waiting)
  expect(select(live.items, initial, now).counts['Needs you']).toBe(1)
  expect(live.items[0].children[0]).toMatchObject({ held: 1, state: 'Needs you' })
  expect(live.items[1].state).toBe('Finished')
})
it('finds a send on the job home while its repo thread runs elsewhere', () => {
  const waiting = [{ ref: { at: 'host', id: 'h4' }, sessionId: 'first', sector: 'school', state: 'held', environmentId: 'mac' }] as HostItem[]
  const data = dataset({ version: 1, revision: 1, hosts: [], rows: [run] }, identity, undefined, {}, 0, [], waiting)
  expect(data.items[0]).toMatchObject({ state: 'Needs you', held: 1 })
})
it('finds a sectorless send on a different computer only for a unique writer', () => {
  const waiting = [{ ref: { at: 'host', id: 'h5' }, sessionId: 'first', state: 'held', environmentId: 'home' }] as HostItem[]
  const withRows = (...rows: ActivityRow[]) => dataset({ version: 1, revision: 1, hosts: [], rows }, identity, undefined, {}, 0, [], waiting)
  expect(withRows(run).items[0]).toMatchObject({ state: 'Needs you', held: 1 })
  const duplicate = { ...run, ref: { host: 'mac', sessionId: 'first' } }
  expect(withRows(run, duplicate).items.every(i => !i.held)).toBe(true)
})
it('waits for a missing repo and counts a known sector while its copy loads', () => {
  const workspace = { host: 'gone', workspaceId: 'unlisted' }
  const rows = [activity('missing', { workspace }), activity('known', { workspace, scope: 'work', sector: 'school' })]
  expect(dataset({ version: 1, revision: 1, hosts: [], rows }, identity, undefined, {}, 0).items.map(i => i.space.key)).toEqual(['job:school'])
})

it('uses read marks for failed runs without adding unread dots or hiding outstanding approvals', () => {
  const failure = activity('failed', { status: 'error', needsYou: true })
  const held = [{ ref: { at: 'host', id: 'h6' }, sessionId: 'failed', state: 'held', environmentId: 'server' }] as HostItem[]
  const list = (seen: number, waiting: HostItem[] = []) => {
    const { items } = dataset({ version: 1, revision: 1, hosts: [box], rows: [failure] },
      identity, undefined, { failed: seen }, 0, [], waiting)
    return select(items, initial, now)
  }
  expect(list(0).counts).toMatchObject({ Unread: 0, Active: 1 })
  expect(list(now).counts).toMatchObject({ Unread: 0, Active: 0, All: 1 })
  expect(list(now, held).counts.Active).toBe(1)
})

it('keeps an unread result in Active until its master arrives or the reader sees it', () => {
  const master = activity('Lead', { isMaster: true, readAt: now })
  const child = activity('Build', { master: master.ref, housed: true })
  function list(rows: ActivityRow[]) {
    return select(dataset({ version: 1, revision: 1, hosts: [box], rows }, identity, undefined, {}, 0).items, initial, now)
  }
  expect(list([child]).selected.map(item => item.row)).toEqual([child])
  expect(list([child]).counts.Unread).toBe(0)
  expect(list([{ ...child, readAt: now }]).selected).toEqual([])
  const batch = list([child, master]).selected
  expect(batch.map(item => item.row)).toEqual([master])
  expect(batch[0].children[0].orphanResult).toBe(false)
})

it('carries the repo of a thread in a job tab for its mark, and none for the tab’s own group', () => {
  const mail = activity('mail', { workspace: linked, scope: 'work' })
  const { items } = dataset({ version: 1, revision: 1, hosts: [box], rows: [run, mail] }, identity, undefined, {}, 0, projects)
  expect(items.map((i) => [i.repo, i.mark?.key])).toEqual([['Research', 'code:wl_shared'], [undefined, undefined]])
  // The mark is drawn in the item's own tab, whose colours it takes.
  expect(items.map((i) => i.markTab?.key)).toEqual([items[0].space.key, undefined])
})

it('draws the mark of a master’s child in the tab that holds its repo, when the master’s tab does not', () => {
  const wide = workspaceIdentity({
    primary: 'mac', box: 'server', ownOrder: [], workOn: new Set(['mac']), reachable: new Set(['mac', 'server']),
    workspaces: [
      { id: 'a', environmentId: 'server', name: 'Research', path: '/src', linkId: 'wl_shared' },
      { id: 'd', environmentId: 'server', name: 'Tools', path: '/tools', linkId: 'wl_tools' },
      { id: 'a', environmentId: 'mac', name: 'School', kind: 'work', sector: 'school' }
    ] as WorkspaceMeta[],
    links: [{ workHost: 'mac', workWorkspaceId: 'a', codeHost: 'server', codeWorkspaceId: 'a' } as never]
  })
  const master = activity('master', { workspace: linked, scope: 'work', status: 'running', isMaster: true })
  const rows = [master, ...['a', 'd'].map(workspaceId =>
    activity(`child-${workspaceId}`, { master: master.ref, workspace: { host: 'server', workspaceId } }))]
  const { items } = dataset({ version: 1, revision: 1, hosts: [box], rows }, wide, undefined, {}, 0)
  const children = items.find(item => item.row === master)!.children
  expect(children.map(child => [child.space.key, child.mark?.key, child.markTab?.key])).toEqual([
    ['job:school', 'code:wl_shared', 'job:school'],
    ['job:school', 'code:wl_tools', 'code:wl_tools']
  ])
})

it("words a master's batch by its current pass, with the whole count only where it differs", () => {
  const parent = activity('batch', { isMaster: true, status: 'idle', passFloor: 1_000 })
  const member = (id: string, extra: Partial<ActivityRow>) => activity(id, { master: parent.ref, createdAt: 2_000, ...extra })
  const rows = [
    parent,
    member('old', { createdAt: 100, updatedAt: 900 }),
    member('landed', { updatedAt: 2_500 }),
    member('working', { status: 'running', updatedAt: 2_600 })
  ]
  const live = dataset({ version: 1, revision: 1, hosts: [], rows }, identity, undefined, {}, 0, [], [])
  expect(live.items.find((item) => item.row.ref.sessionId === 'batch')?.batch).toEqual({ count: '1 of 2 threads', all: '3 total' })
  expect(live.items.find((item) => item.row.ref.sessionId === 'batch')?.earlier).toEqual([JSON.stringify([rows[1].ref.host, rows[1].ref.sessionId])])
  const rested = rows.map((row) => (row.status === 'running' ? { ...row, status: 'done' } : row))
  const still = dataset({ version: 1, revision: 1, hosts: [], rows: rested }, identity, undefined, {}, 0, [], [])
  expect(still.items.find((item) => item.row.ref.sessionId === 'batch')?.batch).toEqual({ count: '3 threads', all: null })
  expect(still.items.find((item) => item.row.ref.sessionId === 'batch')?.earlier).toEqual([])
})

it('names on the place line another repo of the tab or a LifeOS project, and never a code project', () => {
  const wide = workspaceIdentity({
    primary: 'mac', box: 'server', ownOrder: [], workOn: new Set(['mac']), reachable: new Set(['mac', 'server']),
    workspaces: [
      { id: 'a', environmentId: 'server', name: 'Research', path: '/src', linkId: 'wl_shared' },
      { id: 'd', environmentId: 'server', name: 'Tools', path: '/tools', linkId: 'wl_tools' },
      { id: 'a', environmentId: 'mac', name: 'School', kind: 'work', sector: 'school' }
    ] as WorkspaceMeta[],
    links: [{ workHost: 'mac', workWorkspaceId: 'a', codeHost: 'server', codeWorkspaceId: 'a' } as never]
  })
  const tools = { host: 'server', workspaceId: 'd' }
  const filed = [
    ...projects,
    { environmentId: 'server', workspaceId: 'd', id: 'q', name: 'Sharpen' },
    { environmentId: 'mac', workspaceId: 'a', id: 'plan', name: 'Term plan', lifeosProjectId: 'lp1' }
  ] as ProjectMeta[]
  const rows = [
    // A code project in a tab of its own repo, one in a repo under a job's tab, and a LifeOS project in the job.
    activity('own', { workspace: tools, project: { ...tools, projectId: 'q' } }),
    run,
    activity('filed', { workspace: linked, scope: 'work', environmentId: 'mac', project: { ...linked, projectId: 'plan' } }),
    activity('loose', { workspace: linked, scope: 'work' })
  ]
  const { items } = dataset({ version: 1, revision: 1, hosts: [box], rows }, wide, undefined, {}, 0, filed)
  const read = Object.fromEntries(items.map(item => [item.row.title, [item.space.name, item.project, item.filed]]))
  expect(read).toEqual({
    own: ['Tools', undefined, 'Sharpen'],
    first: ['School', 'Research', 'Drafts'],
    filed: ['School', 'Term plan', 'Term plan'],
    loose: ['School', undefined, undefined]
  })
  // The search still finds a thread by the code project no row draws.
  expect(select(items, { ...initial, query: 'sharpen' }, now).selected.map(item => item.row.title)).toEqual(['own'])
})

it('marks a batch thread apart only where a search or a save lists it outside its batch', () => {
  const master = activity('master', { status: 'running', isMaster: true })
  const child = activity('seedling', { master: master.ref })
  const saved = { version: 1, hosts: [], pins: [{ ref: { ...child.ref, seq: 1 }, ts: 1, available: true }], changes: [] }
  const { items } = dataset({ version: 1, revision: 1, hosts: [box], rows: [master, child] }, identity, saved, {}, 0)
  const listed = (criteria: Partial<typeof initial>) => select(items, { ...initial, ...criteria }, now).selected
    .map(item => [item.row.title, item.master, item.apart, item.children.map(c => c.apart)])
  // In the list the child sits under its master.
  expect(listed({ filter: 'All' })).toEqual([['master', undefined, undefined, [undefined]]])
  expect(listed({ filter: 'All', query: 'seedling' })).toEqual([['seedling', 'master', true, []]])
  expect(listed({ filter: 'Review later' })).toEqual([['seedling', 'master', true, []]])
})
