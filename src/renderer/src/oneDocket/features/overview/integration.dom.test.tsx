// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { registry, IDLE_STATUS } from '../../../lib/connection'
import { HELLO } from '../../../lib/connection/testing'
import { newTab } from '../../../lib/layout'
import { subagentPort } from '../../../lib/subagentPort'
import { sessionStore } from '../../../lib/tcserver/store'
import { workspaceStore } from '../../../lib/tcserver/workspaces'
import { project } from '../../../stores/project'
import { initialWorkspaceTabsState, workspace, workspaceTabsStore } from '../../../stores/workspace'
import Frame from '../../frame/Frame'
import { scope, section, sections } from '../sidebar/scope'
import { dataset, needing, running } from './model'
import { workspaceIdentity } from '../../identity'
import type { WorkspaceMeta } from '../../../lib/tcserver/types'
import type { HostItem } from '../../../work/outbox/store'
import type { ActivitySnapshot, ActivityRow } from '../activity/activity'

afterEach(() => {
  cleanup()
  subagentPort.closeSubagent('report')
  workspaceTabsStore.setState(initialWorkspaceTabsState(), true)
  sessionStore.reset()
  workspaceStore.reset()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

it('lists under Running and Needs you the families the side column puts in those sections', () => {
  const target = { host: 'box', workspaceId: 'a' }
  const elsewhere = { host: 'mac', workspaceId: 'b' }
  function item(id: string, extra: Partial<ActivityRow> = {}) {
    return {
      title: id,
      ref: { host: 'box', sessionId: id },
      status: 'idle',
      pendingChildren: [],
      workspace: target,
      updatedAt: 10,
      readAt: 10,
      ...extra
    } as ActivityRow
  }
  const batch = item('Batch', { isMaster: true })
  const sub = item('Nested', { isMaster: true, master: batch.ref, housed: true })
  const child = item('Leaf', { master: sub.ref, workspace: elsewhere, housed: true, status: 'running', model: 'model-only-on-child' })
  const rows = [
    child,
    sub,
    batch,
    item('Linked', { workspace: elsewhere, linkFrom: { ...target, by: 'thread' }, status: 'queued' }),
    item('Unread', { readAt: 0 }),
    item('Remote', { workspace: elsewhere, status: 'running' }),
    item('Help', { status: 'waiting' }),
    item('Sent for review', { status: 'done', ref: { host: 'mac', sessionId: 'send' }, workspace: elsewhere }),
    item('Pending', { isMaster: true, pendingChildren: [{ ref: { host: 'mac', sessionId: 'q' }, title: 'Soon', status: 'queued' }] })
  ]
  const activity: ActivitySnapshot = { version: 1, revision: 1, hosts: [], rows }
  const identity = workspaceIdentity({
    primary: 'mac', box: 'box', ownOrder: [], workOn: new Set(['box']), reachable: new Set(['mac', 'box']),
    workspaces: [{ id: 'a', environmentId: 'box', name: 'a', kind: 'work', sector: 'school' },
      { id: 'b', environmentId: 'mac', name: 'b', path: '/b' }] as WorkspaceMeta[],
    links: [{ workHost: 'box', workWorkspaceId: 'a', codeHost: 'mac', codeWorkspaceId: 'b' } as never]
  })
  const held = [{ ref: { at: 'host', id: 'h1' }, sessionId: 'send', environmentId: 'box', sector: 'school', state: 'held' }] as HostItem[]
  const data = dataset(activity, identity, undefined, {}, 0, [], held)
  // The job holds a linked repo, so its list is divided by project, not by state.
  const states = (waiting: HostItem[]) => {
    const view = scope('job:school', identity, activity, undefined, {}, 0, true, waiting)
    const all = [...view.groups.values()].flat()
    return { view, all, ids: (name: string) => all.filter(i => (section(i) ?? 'Recent') === name).map(i => i.row.ref.sessionId) }
  }
  const sidebar = states(held)
  expect([...sidebar.view.groups.keys()]).toEqual([...sidebar.view.projects!.keys()])
  expect(sidebar.ids('Needs you')).toContain('send')
  expect(data.items.find(i => i.row.ref.sessionId === 'send')).toMatchObject({ state: 'Needs you', held: 1 })
  expect(states([]).ids('Recent')).toContain('send')
  expect(data.spaces.map(s => s.key)).toEqual(['job:school'])
  // Overview's two lists are the side column's own two sections of the tab, family for family.
  const ids = (items: { row: ActivityRow }[]) => items.map(i => i.row.ref.sessionId).sort()
  const places = running(data.items, data.spaces)
  expect(ids(places.flatMap(place => [...place.masters, ...place.threads]))).toEqual([...sidebar.ids('Running')].sort())
  expect(ids(places.flatMap(place => place.masters))).toEqual(['Batch'])
  expect(ids(needing(data.items, data.spaces).map(need => need.item))).toEqual([...sidebar.ids('Needs you')].sort())
  expect(sections).toContain('Running')
})

it('uses the registered frame slots and live result and activity stores for an anchored round trip', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe(target: Element) {
        this.cb([{ target, contentRect: new DOMRect(0, 0, 900, 740) } as ResizeObserverEntry], this as never)
      }
      disconnect() {}
      unobserve() {}
    }
  )
  const now = Date.now()
  const hello = { ...HELLO, environmentId: 'box', name: 'Box', features: ['reviewPins', 'eta.summaries'], caps: ['read', 'operate'] }
  const online = { ...IDLE_STATUS, transport: 'open' as const, fresh: true, lastHello: hello }
  vi.spyOn(registry, 'statusOf').mockReturnValue(online as never)
  vi.spyOn(registry, 'statuses').mockReturnValue(new Map([['box', online]]) as never)
  const env = { id: 'box', name: 'Box', routes: [], credentialRef: null }
  vi.spyOn(registry, 'environment').mockReturnValue(env)
  vi.spyOn(registry, 'environmentsSnapshot').mockReturnValue([env])
  const pin = { ref: { host: 'box', sessionId: 'report', seq: 41 }, ts: now, available: true }
  const request = vi.fn(async (method: string, { sessionIds = [] }: { sessionIds?: string[] } = {}) => {
    if (method === 'computer.sessions') return { sessions: [] }
    if (method === 'session.events') return { rows: [] }
    if (method === 'reviewPins.list') return { revision: 3, pins: [pin] }
    if (method === 'eta.summaries')
      return {
        asOf: now,
        rows: sessionIds
          .filter((id) => id === 'build')
          .map((sessionId) => ({
            sessionId,
            run: now - 4000,
            phase: 'thread',
            time: { at: now + 45000, low: now, high: now + 60000, asOf: now, progress: { worked: 50000, total: 100000, rate: 0 } }
          }))
      }
    return {}
  })
  const off = () => () => {}
  const link = { environmentId: 'box', connected: true, transport: { hello }, request, onOpen: off, onPush: off, onClose: off }
  vi.spyOn(registry, 'onLink').mockImplementation((listener) => {
    listener(link as never, 'added')
    return () => {}
  })
  const repo = { id: 'repo', name: 'Source', path: '/src', git: true, createdAt: 1 }
  project.setProjectCwd(repo.path)
  const sessions = ['build', 'report', 'master', 'child'].map((id) => ({
    id,
    title: id === 'build' ? 'Build tools' : id === 'report' ? 'Final report' : id,
    isMaster: id === 'master',
    masterId: id === 'child' ? 'master' : null,
    threadType: 'chat',
    model: 'gpt-6.3-astra',
    provider: 'codex',
    status: id === 'build' || id === 'child' ? 'running' : 'idle',
    busySince: id === 'build' ? now - 4000 : null,
    createdAt: 1,
    updatedAt: now,
    readAt: id === 'report' ? 0 : now,
    cwd: repo.path,
    workspaceId: 'repo',
    projectId: null,
    archived: false,
    parentId: null
  }))
  const hosts = [{ environmentId: 'box', workspaces: [repo], projects: [], sessions, cursor: null, writtenAt: 1 }]
  workspaceStore.hydrate(hosts)
  sessionStore.hydrate(hosts as never)
  sessionStore.mutate(sessions.map((s) => sessionStore.get(s.id)!))
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900)
  const tabs = sessions.map((s) => newTab(s.id))
  workspaceTabsStore.setState(initialWorkspaceTabsState(tabs), true)
  const thread = vi.fn(async (id: string) => workspace.setActiveTabId(tabs.find((t) => t.focusedId === id)!.id))
  vi.spyOn(registry, "holds").mockReturnValue(true)
  const actions = {
    onSelectProject: vi.fn(),
    thread,
    activateTab: vi.fn(),
    newThread: vi.fn(),
    back: vi.fn(),
    restore: vi.fn(),
    chats: vi.fn(),
    workChats: vi.fn(),
    draft: vi.fn()
  }
  render(<Frame actions={actions} backRef={{ current: null }} park={vi.fn()} activityOpen={false} setActivityOpen={vi.fn()} />)
  await waitFor(() => expect(document.querySelector('.one-status')).toBeTruthy(), { timeout: 4000 })
  const sidebar = await waitFor(() => {
    const column = screen.getByLabelText('Workspace activity')
    expect(within(column).getByText('Saved result')).toBeTruthy()
    return column
  }, { timeout: 5000 })
  const percent = await within(sidebar).findByText(/\d+%/)
  const estimate = percent.textContent!.match(/\d+%/)![0]
  // The status line counts what the page lists first: the threads at work. Unread is the tabs' to say.
  // The line reads activity at most once a second (`sampled`, footer/StatusLine.tsx).
  await waitFor(() => expect(document.querySelector('.one-status')!.textContent).toMatch(/Working\s*2/), { timeout: 3000 })
  // The line says the tabs' counts summed: the one tab's two threads at work.
  expect(within(screen.getByRole('navigation', { name: 'Workspaces' })).getAllByText('2').length).toBeGreaterThan(0)
  // The page's chunk may land after the button: a visit before it shows the plain list, and the next one the page.
  const button = () => screen.getByRole('button', { name: /Overview/ })
  const paged = () => within(screen.getByRole('region', { name: 'Overview' })).queryAllByRole('tab').length > 0
  for (let tries = 0; tries < 40; tries++) {
    fireEvent.click(button())
    await act(() => new Promise(resolve => setTimeout(resolve, 50)))
    if (paged()) break
    fireEvent.click(button())
    await act(() => new Promise(resolve => setTimeout(resolve, 50)))
  }
  expect(paged()).toBe(true)
  const overview = within(screen.getByRole('region', { name: 'Overview' }))
  // The view's name says the same number as the button and the tab.
  await waitFor(() => expect(overview.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Running2', 'Needs you']))
  // The same estimate the side column said.
  expect(await overview.findByText(estimate)).toBeTruthy()
  // The batch reads as its board; the thread with no master is a live panel.
  expect(overview.getByRole('list', { name: 'Threads at work in master' })).toBeTruthy()
  fireEvent.click(overview.getByLabelText('Preview Build tools'))
  expect(overview.getByLabelText('Thread peek')).toBeTruthy()
  expect(thread).not.toHaveBeenCalled()
  fireEvent.keyDown(overview.getByLabelText('Close peek'), { key: 'Escape' })
  expect(document.activeElement?.getAttribute('aria-current')).toBe('true')
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(overview.queryByLabelText('Thread peek')).toBeNull()
  expect(request.mock.calls.some(([method]) => method === 'session.markRead' || method === 'reviewPins.set')).toBe(false)
  // Enter opens the thread whole, with the page's order behind it.
  fireEvent.keyDown(overview.getByRole('button', { name: 'Build tools' }), { key: 'Enter' })
  await waitFor(() => expect(thread.mock.calls[0]?.[0]).toBe('build'))
  await waitFor(() => expect(document.querySelector('.one-status')).toBeTruthy(), { timeout: 4000 })
  const controls = within(await screen.findByRole('group', { name: 'Overview results' }))
  expect(controls.getByRole('status').textContent).toBe('3 of 3')
  fireEvent.click(controls.getByLabelText('Previous result'))
  await waitFor(() => expect(controls.getByRole('status').textContent).toBe('2 of 3'))
  await waitFor(() => expect(thread).toHaveBeenLastCalledWith('child', undefined, expect.any(Number)))
  fireEvent.click(controls.getByLabelText('Next result'))
  await waitFor(() => expect(controls.getByRole('status').textContent).toBe('3 of 3'))
  fireEvent.keyDown(controls.getByLabelText('Back to Overview'), { key: 'Escape' })
  await waitFor(() => expect((document.activeElement as HTMLElement).dataset.overviewKey).toBe(JSON.stringify(['box', 'build'])))
  expect(overview.getByRole('tab', { name: /^Running/ }).getAttribute('aria-selected')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  await waitFor(() => expect(workspaceTabsStore.getState().activeTabId).toBe(tabs[0].id))
}, 12000)
