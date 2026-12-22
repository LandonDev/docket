import { expect, it } from 'vitest'
import { workspaceIdentity } from '../../identity'
import type { WorkspaceMeta, ProjectMeta } from '../../../lib/tcserver/types'
import type { HostItem } from '../../../work/outbox/store'
import type { ActivityRow } from '../activity/activity'
import { threadKey } from '../../navigation/routes'
import { batchThreads, dataset, leads, liveForecast, livePanels, needing, pickedOf, running, watched, WATCH_RESTED } from './model'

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
  expect(data.spaces.map((s) => s.name)).toEqual(['School', 'Chats across jobs', 'Chats'])
  expect(data.items.filter((i) => i.space.key === 'job:school')).toHaveLength(5)
  expect(data.items[0].row).toBe(run)
})
it('keeps saves by host and event, independent of the native unread rule', () => {
  const saved = data.items.filter((i) => i.pins.length)
  expect(saved.map((i) => i.row)).toEqual([done])
  expect(saved[0].pins.map((p) => p.ref.seq)).toEqual([5, 2])
  const seen = dataset(
    { version: 1, revision: 1, hosts: [], rows: [done] },
    undefined,
    { version: 1, hosts: [], pins, changes: [] },
    { report: now },
    0
  )
  expect(seen.items[0]).toMatchObject({ unread: false, pins: [pins[1], pins[0]] })
})
it('lists under Running only what is at work, and under Needs you only what waits on him', () => {
  // Of nine rows: one runs, one asks. The finished, the queued and the saved are on neither list.
  expect(running(data.items, data.spaces).flatMap((place) => [...place.masters, ...place.threads]).map((i) => i.row.title)).toEqual(['first'])
  expect(needing(data.items, data.spaces).map((need) => need.item.row.title)).toEqual(['ask'])
})
it('drops the finish when the host goes stale, even if the last snapshot had an estimate', () => {
  const item = data.items[0]
  expect(liveForecast(item)).toBe(run.forecast)
  expect(liveForecast({ ...item, host: { ...box, state: 'stale' } })).toBeNull()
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
  // The held act is its writer's need: one row, the batch thread's, and none for its master.
  expect(needing(live.items, live.spaces).map((need) => [need.item.row.title, need.item.apart])).toEqual([['report', true]])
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

it('lists a failed run under Needs you whatever he has read, and never as unread', () => {
  const failure = activity('failed', { status: 'error', needsYou: true, clear: [{ ref: { host: 'server', sessionId: 'failed' }, own: 'error' }] })
  const list = (seen: number) => dataset({ version: 1, revision: 1, hosts: [box], rows: [failure] }, identity, undefined, { failed: seen }, 0)
  for (const seen of [0, now]) {
    const { items, spaces } = list(seen)
    expect(items[0].unread).toBe(false)
    expect(needing(items, spaces).map((need) => need.item.row.title)).toEqual(['failed'])
    expect(running(items, spaces)).toEqual([])
  }
})

it('carries the repo of a thread in a job tab for its mark, and none for the tab’s own group', () => {
  const mail = activity('mail', { workspace: linked, scope: 'work' })
  const { items } = dataset({ version: 1, revision: 1, hosts: [box], rows: [run, mail] }, identity, undefined, {}, 0, projects)
  expect(items.map((i) => [i.repo, i.mark?.key])).toEqual([['Research', 'code:wl_shared'], [undefined, undefined]])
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
  expect(children.map(child => [child.space.key, child.mark?.key])).toEqual([
    ['job:school', 'code:wl_shared'],
    ['job:school', 'code:wl_tools']
  ])
})

it("counts a master's batch by its current pass, in the side column's words, and the whole batch between passes", () => {
  const parent = activity('batch', { isMaster: true, status: 'idle', passFloor: 1_000 })
  const member = (id: string, extra: Partial<ActivityRow>) => activity(id, { master: parent.ref, createdAt: 2_000, ...extra })
  const rows = [
    parent,
    member('old', { createdAt: 100, updatedAt: 900 }),
    member('landed', { updatedAt: 2_500 }),
    member('working', { status: 'running', updatedAt: 2_600 })
  ]
  const live = dataset({ version: 1, revision: 1, hosts: [], rows }, identity, undefined, {}, 0, [], [])
  expect(live.items.find((item) => item.row.ref.sessionId === 'batch')?.count).toBe('1/2 threads')
  expect(live.items.find((item) => item.row.ref.sessionId === 'batch')?.pass).toEqual({ done: 1, total: 2 })
  const rested = rows.map((row) => (row.status === 'running' ? { ...row, status: 'done' } : row))
  const still = dataset({ version: 1, revision: 1, hosts: [], rows: rested }, identity, undefined, {}, 0, [], [])
  expect(still.items.find((item) => item.row.ref.sessionId === 'batch')?.count).toBe('3 threads')
  expect(still.items.find((item) => item.row.ref.sessionId === 'batch')?.pass).toEqual({ done: 0, total: 0 })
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
  const read = Object.fromEntries(items.map(item => [item.row.title, [item.space.name, item.project]]))
  expect(read).toEqual({
    own: ['Tools', undefined],
    first: ['School', 'Research'],
    filed: ['School', 'Term plan'],
    loose: ['School', undefined]
  })
})

const at = { host: 'server', sessionId: '' }
const due = (minutes: number) => ({ at: now + minutes * 60000, low: now, high: now + 2 * minutes * 60000, asOf: now }) as ActivityRow['forecast']
function busy() {
  const master = activity('Lead', { status: 'running', isMaster: true, createdAt: 10, pendingChildren: [
    { ref: { ...at, sessionId: 'next' }, title: 'next', status: 'queued' },
    { ref: { ...at, sessionId: 'soon' }, title: 'soon', status: 'running' }
  ] })
  const member = (id: string, extra: Partial<ActivityRow>) => activity(id, { master: master.ref, createdAt: 20, ...extra })
  return [
    master,
    member('slow', { status: 'running', forecast: due(40), busySince: 300 }),
    member('quick', { status: 'running', forecast: due(5), busySince: 700 }),
    member('untimed', { status: 'running', busySince: 500 }),
    member('asks', { status: 'waiting', needsYou: true, clear: [{ ref: { ...at, sessionId: 'asks' }, own: 'waiting' }] }),
    member('queued', { status: 'queued' }),
    member('landed', { updatedAt: now - 1 }),
    activity('Older lead', { status: 'running', isMaster: true, createdAt: 5, pendingChildren: [{ ref: { ...at, sessionId: 'p' }, title: 'p', status: 'running' }] }),
    activity('late start', { status: 'running', busySince: 900 }),
    activity('early start', { status: 'running', busySince: 100 }),
    activity('alone', { status: 'running', isMaster: true, busySince: 500 }),
    activity('chat', { status: 'running', workspace: null })
  ]
}
const live = () => dataset({ version: 1, revision: 1, hosts: [box], rows: busy() }, identity, undefined, {}, 0)

it('draws a master as its board only while its batch has threads out, and its threads at work as the board groups them', () => {
  const { items } = live()
  const lead = items.find((item) => item.row.title === 'Lead')!
  expect(leads(lead)).toBe(true)
  expect(leads(items.find((item) => item.row.title === 'alone')!)).toBe(false)
  const { shown, waiting } = batchThreads(lead)
  // The one that needs him, then the ones at work in the order their runs began, never by finish time, with the
  // one that has no row yet last; the queued are a count; the landed are nowhere.
  expect(shown.map((thread) => [thread.title, thread.group])).toEqual([
    ['asks', 'needs'], ['slow', 'working'], ['untimed', 'working'], ['quick', 'working'], ['soon', 'working']
  ])
  // A finish that moves swaps no rows.
  const moved = dataset({ version: 1, revision: 2, hosts: [box], rows: busy().map((row) => ({ ...row, forecast: row.title === 'slow' ? due(1) : row.forecast })) }, identity, undefined, {}, 0)
  expect(batchThreads(moved.items.find((item) => item.row.title === 'Lead')!).shown.map((thread) => thread.title)).toEqual(shown.map((thread) => thread.title))
  expect(waiting).toBe(2)
  const soon = shown.find((thread) => thread.title === 'soon')!
  expect([soon.item, soon.status]).toEqual([undefined, 'running'])
})

it('stands his picks of a batch under its block in the order of its rows, whatever order he picked them in', () => {
  const lead = live().items.find((item) => item.row.title === 'Lead')!
  const key = (title: string) => lead.children.find((child) => child.row.title === title)!.key
  const rows = batchThreads(lead).shown.filter((thread) => thread.item).map((thread) => thread.title)
  expect(rows).toEqual(['asks', 'slow', 'untimed', 'quick'])
  expect(pickedOf(lead, [key('quick'), key('asks'), key('slow')]).map((item) => item.row.title)).toEqual(['asks', 'slow', 'quick'])
  // A pick that has come to rest keeps its panel, after the ones at work.
  expect(pickedOf(lead, [key('landed'), key('quick')]).map((item) => item.row.title)).toEqual(['quick', 'landed'])
})

it('orders Running by workspace in the tab bar’s order, masters newest first, then threads by when their runs began', () => {
  const { items, spaces } = live()
  const places = running(items, spaces)
  expect(places.map((place) => [place.space.name, place.masters.map((i) => i.row.title), place.threads.map((i) => i.row.title)])).toEqual([
    ['School', ['Lead', 'Older lead'], ['early start', 'alone', 'late start']],
    ['Chats', [], ['chat']]
  ])
  // A finish that moves reorders nothing: the same rows with every time changed stand where they stood.
  const later = dataset({ version: 1, revision: 2, hosts: [box], rows: busy().map((row) => ({ ...row, updatedAt: now + 5, forecast: row.forecast && due(1) })) }, identity, undefined, {}, 0)
  expect(running(later.items, later.spaces).map((place) => place.threads.map((i) => i.row.title))).toEqual(places.map((place) => place.threads.map((i) => i.row.title)))
})

it('keeps four live fields: the ones he types in, his picks, each master’s composer, then the threads with no master', () => {
  const { items, spaces } = live()
  const places = running(items, spaces)
  const key = (title: string) => threadKey({ host: 'server', sessionId: title })
  const keys = (...titles: string[]) => titles.map(key)
  // The two masters' own composers come before the loose threads: most of his messages go to masters.
  expect(livePanels([], places)).toEqual(keys('Lead', 'Older lead', 'early start', 'alone'))
  // A pick of a batch thread comes first and takes the last slot; a pick of one already live moves nothing out.
  expect(livePanels([key('quick')], places)).toEqual(keys('quick', 'Lead', 'Older lead', 'early start'))
  expect(livePanels([key('chat'), key('quick')], places)).toEqual(keys('chat', 'quick', 'Lead', 'Older lead'))
  // A thread that left the page, and one with no row yet, hold no slot.
  expect(livePanels([key('gone'), key('soon')], places)).toEqual(keys('Lead', 'Older lead', 'early start', 'alone'))
  expect(livePanels(keys('quick', 'slow', 'untimed', 'asks', 'chat'), places)).toHaveLength(4)
})

it('never takes the slot of a field he types in: a new pick waits as a brief', () => {
  const { items, spaces } = live()
  const places = running(items, spaces)
  const key = (title: string) => threadKey({ host: 'server', sessionId: title })
  const keys = (...titles: string[]) => titles.map(key)
  // He types in the fourth live field: a pick takes the slot before it, never its own.
  expect(livePanels([key('quick')], places, [key('alone')])).toEqual(keys('alone', 'quick', 'Lead', 'Older lead'))
  // With words in all four, a new pick finds no room.
  const held = keys('Lead', 'Older lead', 'early start', 'alone')
  expect(livePanels([key('quick')], places, held)).toEqual(held)
  // A held field whose thread left the page holds nothing.
  expect(livePanels([], places, [key('gone')])).toEqual(keys('Lead', 'Older lead', 'early start', 'alone'))
})

it('says each need once: a batch thread on its own row, and its master only for what the board raised', () => {
  const { items, spaces } = live()
  // With no brief the master is not said again for the thread listed under it.
  expect(needing(items, spaces).map((need) => [need.item.row.title, need.item.master, need.item.apart, need.words])).toEqual([['asks', 'Lead', true, undefined]])
  const raised = (item: (typeof items)[number]) => item.row.title === 'Lead'
    ? [{ kind: 'thread' as const, id: 'asks', host: 'server', title: 'asks' }, { kind: 'step' as const, name: 'gate', at: 1 }, { kind: 'thread' as const, id: 'far', host: 'mac', title: 'A far thread' }]
    : undefined
  const words = (need: { kind: string }) => 'said ' + need.kind
  // The failed step is the master's own row; the thread it already lists is skipped for the first need not said.
  expect(needing(items, spaces, raised, words).map((need) => [need.item.row.title, need.words])).toEqual([['asks', undefined], ['Lead', 'said step']])
  const far = (item: (typeof items)[number]) => item.row.title === 'Lead' ? [{ kind: 'thread' as const, id: 'far', host: 'mac', title: 'A far thread' }] : undefined
  expect(needing(items, spaces, far, words).map((need) => [need.item.row.title, need.words])).toEqual([['asks', undefined], ['Lead', 'said thread']])
})

it('keeps a master that needs him on Running while its batch works, and lists it on both views once each', () => {
  const master = activity('Lead', { status: 'waiting', isMaster: true, needsYou: true, clear: [{ ref: { ...at, sessionId: 'Lead' }, own: 'waiting' }] })
  const child = activity('build', { master: master.ref, status: 'running' })
  const { items, spaces } = dataset({ version: 1, revision: 1, hosts: [box], rows: [master, child] }, identity, undefined, {}, 0)
  expect(items[0]).toMatchObject({ state: 'Needs you', working: true })
  expect(running(items, spaces)[0].masters.map((i) => i.row.title)).toEqual(['Lead'])
  expect(needing(items, spaces).map((need) => need.item.row.title)).toEqual(['Lead'])
})

it('draws a master with every thread at rest as a thread at work, not as an empty board', () => {
  const master = activity('Lead', { status: 'running', isMaster: true })
  const rows = [master, activity('landed', { master: master.ref }), activity('older', { master: master.ref })]
  const { items, spaces } = dataset({ version: 1, revision: 1, hosts: [box], rows }, identity, undefined, {}, 0)
  expect(leads(items[0])).toBe(false)
  const [place] = running(items, spaces)
  expect([place.masters, place.threads.map((i) => i.row.title)]).toEqual([[], ['Lead']])
  // With one thread queued it reads as its board again.
  const queued = dataset({ version: 1, revision: 2, hosts: [box], rows: [...rows, activity('next', { master: master.ref, status: 'queued' })] }, identity, undefined, {}, 0)
  expect(leads(queued.items[0])).toBe(true)
})

it('asks times for the threads of the pass and the newest at rest, so one between review rounds reads as at work', () => {
  // The batch last landed at 5,000: a thread at rest before then is an earlier pass's, yet it may still be in review.
  const master = activity('Lead', { status: 'running', isMaster: true, passFloor: 5_000 })
  const member = (id: string, extra: Partial<ActivityRow>) => activity(id, { master: master.ref, ...extra })
  const old = Array.from({ length: 30 }, (_, i) => member('old' + i, { updatedAt: 1_000 + i }))
  const rows = [master, member('working', { status: 'running', createdAt: 6_000 }), member('landed', { updatedAt: 7_000 }), member('review', { updatedAt: 4_000 }), ...old]
  const lead = () => dataset({ version: 1, revision: 1, hosts: [box], rows }, identity, undefined, {}, 0).items[0]
  const asked = watched(lead()).map((i) => i.row.title)
  expect(asked.slice(0, 3)).toEqual(['working', 'landed', 'review'])
  // A fixed few of the rest, the newest first: never the batch's whole history.
  expect(asked).toHaveLength(2 + WATCH_RESTED)
  expect(asked).toContain('old29')
  expect(asked).not.toContain('old0')
  // Before its time is known the thread in review is at rest, and the block does not draw it.
  expect(batchThreads(lead()).shown.map((t) => t.title)).toEqual(['working'])
  // The host's time says its job is between review and landing: it reads as at work, as its board groups it.
  rows[3] = member('review', { updatedAt: 4_000, forecast: due(30), job: { now: 'review', between: true } as ActivityRow['job'] })
  expect(batchThreads(lead()).shown.map((t) => t.title).sort()).toEqual(['review', 'working'])
})
