// @vitest-environment jsdom
// Enter the tabGroups cycle from the same side as domSetup’s async Markdown import.
import '../../../lib/tcserver/workspaces'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { masterFeed } from '../../../lib/masters'
import { devRenders } from '../../../lib/devRenders'
import { clockTime, dayTime } from '../../../lib/duration'
import * as clock from '../../../lib/turnClock'
import * as marks from '../../../lib/sessionSeen'
import { sessionStore } from '../../../lib/tcserver/store'
import type { FramePorts, ThreadRef, ActivitySnapshot } from '../../ports'
import type { ActivityRow } from '../activity/activity'
import entry from './entry'
import { views } from './model'
import { overviewPosition } from './navigation'

const Overview = entry.slots.overview
const host = { host: 'server', environmentId: 'server', name: 'Office Box', state: 'online', asOf: 1234 }
const workspace = { host: host.host, workspaceId: 'Work' }
function item(id: string, extra: Partial<ActivityRow> = {}) {
  return {
    ref: { host: host.host, sessionId: id },
    environmentId: host.environmentId,
    workspace,
    title: id,
    status: 'done',
    threadType: 'chat',
    updatedAt: 1234,
    readAt: 0,
    provider: 'codex',
    model: 'gpt-6.3-astra',
    pendingChildren: [],
    ...extra
  } as ActivityRow
}
const run = item('Compile', {
  status: 'running',
  latestStep: 'Checking types',
  estimatedPercent: 62,
  activeElapsed: 240000,
  forecast: { at: Date.now() + 600000 } as ActivityRow['forecast']
})
const result = item('Report')
const pin = { ref: { ...result.ref, seq: 21 }, ts: 1020, available: true }
const store = (value: unknown) => ({ getSnapshot: () => value })
function setup(rows = [run, result], available = true) {
  let activity = { version: 1, revision: 3, rows, hosts: [host] }
  let active = true
  const release = vi.fn()
  const interest = vi.fn(() => release)
  const openThread = vi.fn()
  const save = vi.fn().mockResolvedValue('applied')
  const ports = {
    activity: { getSnapshot: () => activity },
    interest,
    navigate: ({ thread, anchor }: { thread: ThreadRef; anchor?: number }) => openThread(thread, anchor),
    openThread,
    getRoute: () => (active ? { kind: 'overview', version: 2 } : { kind: 'thread', version: 2, thread: run.ref }),
    results: {
      ...store({ version: 1, pins: [{ ...pin, available }], changes: [], hosts: [{ ...host, writable: true, revision: 7 }] }),
      set: save
    }
  } as unknown as FramePorts
  function Harness() {
    const [previewed, preview] = useState<ThreadRef | null>(null)
    if (!active && previewed) preview(null)
    return <Overview ports={{ ...ports, previewed: active ? previewed : null, preview }} />
  }
  const screen = render(<Harness />)
  return {
    ports,
    openThread,
    save,
    interest,
    release,
    screen,
    refresh: () => screen.rerender(<Harness />),
    update: (next: ActivityRow[], visible = true) => {
      active = visible
      activity = { ...activity, rows: next, revision: activity.revision + 1 }
      screen.rerender(<Harness />)
    }
  }
}
beforeEach(() => {
  vi.spyOn(marks, 'markSessionsSeen').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
})
function row(name: string) {
  return screen.getByText(name, { selector: '.ov-row .ov-title > span' }).closest('button')!
}
it.each(views)('keeps filters, preview, reads and live forecasts separate in %s', async (view) => {
  localStorage.setItem('docket.overview.view', view)
  const { openThread, ports, save, interest, release, update } = setup()
  expect(screen.getByRole('combobox', { name: 'View' }).textContent).toContain(view)
  expect(row('Compile').textContent).toContain('62%')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'astra' } })
  fireEvent.keyDown(row('Report'), { key: ' ' })
  const preview = screen.getByRole('complementary', { name: 'Thread peek' })
  expect(within(preview).getByLabelText('Review later')).toBeTruthy()
  expect(openThread).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
  expect(marks.markSessionsSeen).not.toHaveBeenCalled()
  fireEvent.click(within(preview).getByLabelText('Close peek'))
  expect(document.activeElement).toBe(row('Report'))
  fireEvent.click(screen.getByRole('button', { name: 'Running 1' }))
  expect(interest).toHaveBeenLastCalledWith([run.ref])
  expect(screen.queryByText('Report')).toBeNull()
  update([{ ...run, estimatedPercent: 73 }, result])
  expect(row('Compile').textContent).toContain('73%')
  fireEvent.keyDown(row('Compile'), { key: 'Enter' })
  expect(openThread).toHaveBeenCalledWith(run.ref, undefined)
  expect(overviewPosition(ports)).toMatchObject({ view, index: 0, criteria: { filter: 'Running', query: 'astra' } })
  const before = release.mock.calls.length
  update([run, result], false)
  expect(release.mock.calls.length).toBe(before + 1)
  expect(marks.markSessionsSeen).not.toHaveBeenCalled()
})
it('defaults to Workspaces, releases folded groups, and opens the observed saved event', () => {
  localStorage.setItem('docket.overview.view', 'wrong')
  const { interest, openThread } = setup()
  expect(screen.getByRole('combobox', { name: 'View' }).textContent).toContain('Workspaces')
  const heading = screen.getByRole('button', { name: 'Work 2' })
  const arrow = heading.lastElementChild!
  expect(arrow.classList.contains('rotate-90')).toBe(true)
  fireEvent.click(heading)
  expect(heading.lastElementChild).toBe(arrow)
  expect(arrow.classList.contains('rotate-90')).toBe(false)
  expect(interest).toHaveBeenLastCalledWith([])
  fireEvent.click(screen.getByRole('button', { name: 'Review later 1' }))
  fireEvent.keyDown(row('Report'), { key: 'Enter' })
  expect(openThread).toHaveBeenCalledWith(result.ref, 21)
})
it('marks the Unread filter\'s threads read in one press, leaving one that changed since it was listed', () => {
  const next = item('Tomorrow', { updatedAt: 2000 })
  const moved = item('Moved', { updatedAt: 1500 })
  vi.spyOn(sessionStore, 'hostIdOf').mockReturnValue(host.host)
  vi.spyOn(sessionStore, 'get').mockReturnValue(undefined)
  vi.spyOn(sessionStore, 'metaOf').mockImplementation(id =>
    ({ id, environmentId: host.environmentId, updatedAt: id === 'Moved' ? 1600 : id === 'Tomorrow' ? 2000 : 1234 }) as never)
  setup([run, result, next, moved])
  expect(screen.queryByRole('button', { name: 'Mark all read' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Unread 3' }))
  fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }))
  expect(marks.markSessionsSeen).toHaveBeenCalledOnce()
  expect(new Set(vi.mocked(marks.markSessionsSeen).mock.calls[0][0])).toEqual(new Set(['Report', 'Tomorrow']))
  expect(vi.mocked(marks.markSessionsSeen).mock.calls[0][1]).toBe(2000)
})
it('holds Mark all read while no unread thread\'s computer is in reach, and drops it with nothing unread', () => {
  const far = item('Far', { ref: { host: 'away', sessionId: 'Far' }, environmentId: 'away' })
  const { update } = setup([far])
  fireEvent.click(screen.getByRole('button', { name: 'Unread 1' }))
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Mark all read' }).disabled).toBe(true)
  update([far, result])
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Mark all read' }).disabled).toBe(false)
  update([item('Report', { readAt: 1234 }), item('Far', { readAt: 1234 })])
  expect(screen.queryByRole('button', { name: 'Mark all read' })).toBeNull()
})
it('restores the nearest row when the unread thread leaves the captured order', async () => {
  const next = item('Tomorrow')
  const { ports, update } = setup([result, next])
  fireEvent.click(screen.getByRole('button', { name: 'Unread 2' }))
  fireEvent.keyDown(row('Report'), { key: 'Enter' })
  update([next], false)
  update([next])
  await waitFor(() => expect(document.activeElement).toBe(row('Tomorrow')))
  expect(overviewPosition(ports)?.order.map((t) => t.thread)).toEqual([result.ref, next.ref])
})
it('places the shared finish date under the model for a row without a project', () => {
  const updatedAt = Date.now() - 2 * 86400000
  setup([{ ...result, updatedAt }])
  expect(row('Report').hasAttribute('data-resting')).toBe(true)
  expect(row('Report').querySelector('.ov-time')?.textContent).toContain(dayTime(updatedAt))
})

it('pages deep lists, supports keyboard movement, and clears an empty search', () => {
  const { screen: view } = setup(Array.from({ length: 108 }, (_, i) => item('Thread ' + i)))
  fireEvent.click(screen.getByText('Show more threads'))
  const rows = view.container.querySelectorAll<HTMLElement>('.ov-row')
  expect(rows).toHaveLength(108)
  fireEvent.keyDown(rows[0], { key: 'ArrowDown' })
  expect(document.activeElement).toBe(rows[1])
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nothing here' } })
  fireEvent.click(screen.getByText('Clear filters'))
  expect(screen.getByText('Show more threads')).toBeTruthy()
})
it('doesn’t open the latest thread in place of an unavailable saved event', () => {
  const { openThread } = setup([result], false)
  fireEvent.click(screen.getByRole('button', { name: 'Review later 1' }))
  fireEvent.keyDown(row('Report'), { key: 'Enter' })
  expect(openThread).not.toHaveBeenCalled()
  expect(screen.getByText('Unavailable result')).toBeTruthy()
  expect(screen.queryByLabelText('Open thread')).toBeNull()
})

it('applies the exact time range boundary even when the clock advances within one minute', async () => {
  const now = 60 * 60000 + 15000
  const time = vi.spyOn(clock, 'useMinuteClock').mockReturnValue(now)
  const { refresh } = setup([{ ...result, updatedAt: now - 30 * 60000 }])
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Time range' }), { key: 'ArrowDown' })
  const option = await screen.findByRole('option', { name: '30 minutes' })
  await act(async () => {
    fireEvent.pointerDown(option, { pointerType: 'mouse' })
    fireEvent.click(option)
  })
  expect(screen.getByRole('combobox', { name: 'Time range' }).textContent).toContain('30 minutes')
  expect(row('Report')).toBeTruthy()
  time.mockReturnValue(now + 1)
  refresh()
  expect(screen.queryByText('Report', { selector: '.ov-row .ov-title > span' })).toBeNull()
})

it.each(views)('folds nested threads in %s without losing the child forecast, result anchor or return order', (view) => {
  localStorage.setItem('docket.overview.view', view)
  const root = item('Master', { isMaster: true, readAt: 1234 })
  const sub = item('Nested', { isMaster: true, master: root.ref, housed: true })
  const child = { ...run, master: sub.ref, housed: true }
  const saved = { ...result, master: sub.ref, housed: true }
  const { interest, openThread, ports } = setup([saved, child, sub, root])
  expect(interest).toHaveBeenLastCalledWith([root.ref])
  expect(screen.getByLabelText('Running 1')).toBeTruthy()
  fireEvent.click(screen.getByLabelText('Threads in Master'))
  fireEvent.click(screen.getByLabelText('Threads in Nested'))
  expect(interest).toHaveBeenLastCalledWith([root.ref, sub.ref, saved.ref, child.ref])
  expect(row('Compile').textContent).toContain('62%')
  fireEvent.keyDown(row('Compile'), { key: 'Enter' })
  expect(overviewPosition(ports)?.order.map((o) => o.thread)).toEqual([root.ref, sub.ref, saved.ref, child.ref])
  expect(overviewPosition(ports)).toMatchObject({ ranks: [1, 2, 3, 4], total: 4 })
  expect(screen.getByLabelText('All 1')).toBeTruthy()
  expect(overviewPosition(ports)?.expanded).toHaveLength(2)
  fireEvent.click(screen.getByLabelText('Threads in Master'))
  expect(interest).toHaveBeenLastCalledWith([root.ref])
  fireEvent.click(screen.getByLabelText('Review later 1'))
  fireEvent.keyDown(row('Report'), { key: 'Enter' })
  expect(openThread).toHaveBeenLastCalledWith(result.ref, 21)
})

it('shows one status in the focused Inspector panel from 960px', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(960)
  localStorage.setItem('docket.overview.view', 'Inspector')
  setup([item('Check release', { status: 'waiting' }), run])
  const preview = within(screen.getByRole('complementary'))
  expect(preview.getAllByText('Needs you')).toHaveLength(1)
  act(() => row('Compile').focus())
  expect(preview.getByText('Compile')).toBeTruthy()
  fireEvent.click(row('Compile'))
  expect(screen.queryByLabelText('Focused thread')).toBeNull()
  expect(screen.getByLabelText('Thread peek')).toBeTruthy()
})

it('uses one device clock for Timeline labels and finished rows', () => {
  const now = new Date(2026, 11, 16, 10, 10).getTime()
  vi.spyOn(clock, 'useMinuteClock').mockReturnValue(now)
  localStorage.setItem('docket.overview.view', 'Timeline')
  setup([{ ...result, updatedAt: now - 60000 }])
  expect(Array.from(document.querySelectorAll('.ov-ticks span'), (el) => el.textContent)).toEqual([
    clockTime(now - 20 * 60000),
    clockTime(now - 10 * 60000),
    'Now',
    clockTime(now + 10 * 60000)
  ])
  expect(row('Report').textContent).toContain(clockTime(now - 60000))
})

it('dates both ends of a Timeline that crosses midnight', () => {
  const now = new Date(2026, 11, 31, 23, 55).getTime()
  vi.spyOn(clock, 'useMinuteClock').mockReturnValue(now)
  localStorage.setItem('docket.overview.view', 'Timeline')
  setup([{ ...result, updatedAt: now - 60000 }])
  const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
  expect(Array.from(document.querySelectorAll('.ov-ticks small'), (el) => el.textContent)).toEqual([
    day.format(now - 20 * 60000),
    day.format(now + 10 * 60000)
  ])
})

it('restores a pending child by identity even when it starts running during the visit', async () => {
  const root = item('Batch', {
    isMaster: true,
    pendingChildren: [{ title: run.title, ref: run.ref, status: 'queued' }]
  })
  const { update, ports, openThread } = setup([root])
  const fold = screen.getByLabelText('Threads in Batch')
  const arrow = fold.firstElementChild!
  expect(arrow.classList.contains('rotate-90')).toBe(false)
  fireEvent.click(fold)
  expect(fold.firstElementChild).toBe(arrow)
  expect(arrow.classList.contains('rotate-90')).toBe(true)
  expect(screen.getByText('Queued')).toBeTruthy()
  fireEvent.keyDown(screen.getByText('Compile'), { key: ' ' })
  const preview = within(screen.getByRole('complementary'))
  expect(preview.getByText('Queued')).toBeTruthy()
  expect(preview.queryByText('Office Box')).toBeNull()
  expect(openThread).not.toHaveBeenCalled()
  expect(marks.markSessionsSeen).not.toHaveBeenCalled()
  fireEvent.click(preview.getByLabelText('Close peek'))
  fireEvent.click(screen.getByLabelText('Preview Compile'))
  fireEvent.click(within(screen.getByRole('complementary')).getByLabelText('Open thread'))
  expect(openThread).toHaveBeenCalledWith(run.ref, undefined)
  expect(overviewPosition(ports)).toMatchObject({ index: 1, order: [{ thread: root.ref }, { thread: run.ref }] })
  update([root], false)
  update([root, { ...run, master: root.ref, housed: true }])
  await waitFor(() => expect(document.activeElement).toBe(row('Compile')))
})

it.each([null, 'own'])('only constrains a saved child to its own project (%s)', (projectId) => {
  const root = item('Master', { isMaster: true, project: { ...workspace, projectId: 'batch' }, projectId: 'batch' })
  const project = projectId ? { ...workspace, projectId } : null
  const { ports } = setup([
    root,
    { ...result, master: root.ref, housed: true, project, projectId },
    item('Hidden', { parentId: root.ref.sessionId, project: root.project })
  ])
  expect(screen.getByLabelText('All 1')).toBeTruthy()
  fireEvent.click(screen.getByLabelText('Review later 1'))
  fireEvent.keyDown(row('Report'), { key: 'Enter' })
  expect(overviewPosition(ports)?.order[0]).toEqual({
    thread: result.ref,
    anchor: 21,
    target: project ?? workspace,
    unavailable: false
  })
})

it('keeps the chosen event and both levels of expansion while another workspace stays folded', async () => {
  const root = item('Master', { isMaster: true })
  const sub = item('Nested', { isMaster: true, master: root.ref, housed: true })
  const saved = { ...result, master: sub.ref, housed: true }
  const other = item('Other', { workspace: { host: host.host, workspaceId: 'Archive' } })
  const rows = [root, sub, saved, other]
  const { ports, update, openThread } = setup(rows)
  fireEvent.click(screen.getByLabelText('Archive 1'))
  fireEvent.click(screen.getByLabelText('Threads in Master'))
  fireEvent.click(screen.getByLabelText('Threads in Nested'))
  fireEvent.click(screen.getByLabelText('Preview Report'))
  fireEvent.click(screen.getByLabelText('Review later'))
  fireEvent.click(await screen.findByText(/Saved result/))
  expect(openThread).toHaveBeenCalledWith(saved.ref, 21)
  const visit = overviewPosition(ports)!
  expect(visit.collapsed).toHaveLength(1)
  expect(visit.expanded).toHaveLength(2)
  expect(visit.order[visit.index]).toMatchObject({ thread: saved.ref, target: workspace, anchor: 21 })
  update(rows, false)
  update([other, root, sub, saved])
  await waitFor(() => expect(document.activeElement).toBe(row('Report')))
  expect(screen.getByLabelText('Archive 1').getAttribute('aria-expanded')).toBe('false')
  expect(screen.getByLabelText('Threads in Nested').getAttribute('aria-expanded')).toBe('true')
})

it('ignores a stale DOM key and focuses the list if all unread rows vanish', async () => {
  const { update, ports } = setup([result])
  fireEvent.click(screen.getByLabelText('Unread 1'))
  const list = screen.getByLabelText('Overview results')
  const stale = document.createElement('div')
  stale.dataset.overviewKey = 'stale'
  list.prepend(stale)
  fireEvent.keyDown(row('Report'), { key: 'Enter' })
  expect(overviewPosition(ports)?.order).toHaveLength(1)
  stale.remove()
  update([], false)
  update([{ ...result, readAt: result.updatedAt }])
  await waitFor(() => expect(document.activeElement).toBe(list))
})

it('holds the return offset through late forecasts and read marks until the reader scrolls', async () => {
  const next = item('Tomorrow')
  const { update } = setup([result, next])
  const list = screen.getByLabelText('Overview results')
  const original = row('Report')
  let top = 1000
  vi.spyOn(original, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, top - list.scrollTop, 200, 40))
  list.scrollTop = 850
  fireEvent.keyDown(original, { key: 'Enter' })
  update([result, next], false)
  update([result, next])
  await waitFor(() => expect(document.activeElement).toBe(original))
  top += 14
  update([result, next])
  expect(list.scrollTop).toBe(864)
  update([next])
  expect(document.activeElement).toBe(row('Tomorrow'))
  list.scrollTop = 90
  fireEvent.scroll(list)
  update([next, result])
  expect(list.scrollTop).toBe(90)
})

it('returns to the focused second-page thread at the same viewport offset', async () => {
  const items = Array.from({ length: 108 }, (_, i) => item('Thread ' + i))
  const { ports, update, screen: view } = setup(items)
  fireEvent.click(screen.getByText('Show more threads'))
  const rows = view.container.querySelectorAll<HTMLElement>('.ov-row')
  const list = view.container.querySelector<HTMLElement>('.ov-list')!
  const target = rows[102]
  fireEvent.keyDown(rows[101], { key: 'ArrowDown' })
  expect(document.activeElement).toBe(target)
  list.scrollTop = 3000
  let top = 72
  vi.spyOn(target, 'getBoundingClientRect').mockImplementation(() => ({ top }) as DOMRect)
  fireEvent.keyDown(target, { key: 'Enter' })
  expect(overviewPosition(ports)?.offset).toBe(72)
  update(items, false)
  top = 108
  update(items)
  await waitFor(() => expect(document.activeElement).toBe(target))
  expect(list.scrollTop).toBe(3036)
})

it('keeps a read result that still matches beyond page two without subscribing to every page', async () => {
  localStorage.setItem('docket.overview.view', 'Timeline')
  const items = Array.from({ length: 307 }, (_, i) => item('Record ' + i, { updatedAt: 1000 - i }))
  items[0] = { ...items[0], isMaster: true }
  items.push(item('Nested child', { master: items[0].ref, housed: true }))
  const { update, interest } = setup(items)
  fireEvent.click(screen.getByLabelText('All 307'))
  fireEvent.click(screen.getByText('Show more threads'))
  fireEvent.click(screen.getByLabelText('Threads in Record 0'))
  fireEvent.keyDown(row('Record 104'), { key: 'Enter' })
  const read = items.map((item, i) => i === 104 ? { ...item, readAt: item.updatedAt } : item)
  update(read, false)
  update(read)
  await waitFor(() => expect(document.activeElement).toBe(row('Record 104')))
  expect(interest).toHaveBeenLastCalledWith(expect.objectContaining({ length: 202 }))
  expect(document.querySelectorAll('.ov-row')[105]).toBe(row('Record 104'))
  expect(screen.queryByText('Record 225')).toBeNull()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Record 225' } })
  expect(screen.queryByText('Record 104')).toBeNull()
  expect(row('Record 225')).toBeTruthy()
})

it('counts unloaded rows inside a workspace before the next visible group', () => {
  localStorage.setItem('docket.overview.view', 'Workspaces')
  const items = Array.from({ length: 106 }, (_, i) => item('Thread ' + String(i).padStart(3, '0'), {
    workspace: { ...workspace, workspaceId: i % 2 ? 'B' : 'A' }
  }))
  const { ports } = setup(items)
  const list = document.querySelector('.ov-list')!
  expect(Array.from(list.querySelectorAll('button')).filter(b => b.tabIndex === 0)).toHaveLength(1)
  expect(list.querySelectorAll('.ov-row')).toHaveLength(100)
  fireEvent.keyDown(row('Thread 001'), { key: 'Enter' })
  const pos = overviewPosition(ports)!
  expect(pos.total).toBe(106)
  expect(pos.ranks?.[pos.index]).toBe(54)
  expect(pos.identities?.[pos.index].title).toBe('Thread 001')
})

it.each(views)('uses the same status words and causes in %s', (view) => {
  localStorage.setItem('docket.overview.view', view)
  setup([item('Fault', { status: 'error', latestStep: 'Usage cap' }), item('Review', { status: 'waiting', latestStep: 'Approve Bash' })])
  expect(row('Fault').querySelector('[data-state="failed"]')?.textContent).toContain('Usage cap')
  expect(row('Review').querySelector('[data-state="waiting"]')?.textContent).toContain('Approve Bash')
  expect(screen.queryByText('Needs me')).toBeNull()
})

it('keeps counts stable across filters and expanded batches', () => {
  const root = item('Master', { isMaster: true })
  const child = { ...run, master: root.ref, housed: true }
  const { ports } = setup([root, child, result])
  const counts = () => ['All 2', 'Running 1'].forEach(name => expect(screen.getByLabelText(name)).toBeTruthy())
  counts()
  fireEvent.click(screen.getByLabelText('Threads in Master'))
  counts()
  fireEvent.click(screen.getByLabelText('Running 1'))
  counts()
  fireEvent.keyDown(row('Master'), { key: 'Enter' })
  expect(overviewPosition(ports)?.total).toBe(2)
  fireEvent.click(screen.getByLabelText('All 2'))
  counts()
})

it('keeps computer names out of Inspector across pages', () => {
  localStorage.setItem('docket.overview.view', 'Inspector')
  const list = Array.from({ length: 101 }, (_, i) => item('Item ' + i, { updatedAt: 2000 - i }))
  list[100] = item('Last', { ref: { host: 'other', sessionId: 'last' }, updatedAt: 100 })
  setup(list)
  expect(screen.queryByText('Host')).toBeNull()
  expect(screen.queryByText('Office Box')).toBeNull()
  expect(document.querySelectorAll('.ov-row')).toHaveLength(100)
  fireEvent.click(screen.getByText('Show more threads'))
  expect(row('Last')).toBeTruthy()
  expect(screen.queryByText('Host')).toBeNull()
  expect(screen.queryByText('Office Box')).toBeNull()
})

it('reserves room for a quiet project on the first page and keeps the full rank on open', () => {
  const busy = Array.from({ length: 110 }, (_, i) => item('Busy ' + i))
  const quiet = item('Quiet report', { workspace: { host: 'server', workspaceId: 'Quiet' }, updatedAt: 1 })
  const { ports } = setup([...busy, quiet])
  expect(document.querySelectorAll('.ov-row')).toHaveLength(100)
  expect(screen.getByRole('button', { name: 'Quiet 1' })).toBeTruthy()
  fireEvent.keyDown(row('Quiet report'), { key: 'Enter' })
  const position = overviewPosition(ports)!
  expect(position.ranks?.[position.index]).toBe(111)
})

it('shows the current step used by the project list before the broader task', () => {
  setup([{ ...run, currentTask: 'Ship the update' }])
  expect(row('Compile').textContent).toContain('Checking types')
  expect(row('Compile').textContent).not.toContain('Ship the update')
})

it.each(views)('defaults to Active in %s, searches hidden rows and reveals the difference from All', view => {
  localStorage.setItem('docket.overview.view', view)
  const read = item('Earlier', { readAt: 1234 })
  const lead = item('Lead', { isMaster: true, readAt: 1234 })
  const { interest, update } = setup([run, lead, read, result])
  expect(screen.getByLabelText('Active 3').getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByLabelText('Unread 1')).toBeTruthy()
  expect(screen.queryByLabelText('Preview Earlier')).toBeNull()
  expect(row('Lead')).toBeTruthy()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'earlier' } })
  expect(interest).toHaveBeenLastCalledWith([read.ref])
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } })
  expect(screen.queryByRole('button', { name: /^(Show|Hide) \d+ finished$/ })).toBeNull()
  fireEvent.click(screen.getByLabelText('All 4'))
  expect(row('Earlier')).toBeTruthy()
  expect(screen.getByLabelText('All 4').getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(screen.getByLabelText('Active 3'))
  update([run, lead, read, { ...result, readAt: 1234 }])
  expect(screen.getByLabelText('Active 2').getAttribute('aria-pressed')).toBe('true')
  expect(screen.queryByLabelText('Preview Report')).toBeNull()
  fireEvent.click(screen.getByLabelText('Finished 3'))
  expect(row('Earlier')).toBeTruthy()
  expect(row('Report')).toBeTruthy()
  expect(screen.queryByLabelText('Preview Compile')).toBeNull()
})

it('remembers the reveal on remount and keeps the open thread when it becomes read', () => {
  const read = item('Earlier', { readAt: 1234 })
  const first = setup([read])
  expect(screen.getByText('No open threads')).toBeTruthy()
  expect(screen.queryByText('Clear filters')).toBeNull()
  fireEvent.click(screen.getByLabelText('All 1'))
  first.screen.unmount()
  const { ports, refresh } = setup([read])
  expect(row('Earlier')).toBeTruthy()
  fireEvent.click(screen.getByLabelText('Active 0'))
  ports.openRef = read.ref
  refresh()
  expect(row('Earlier')).toBeTruthy()
  expect(screen.getByLabelText('Unread 0')).toBeTruthy()
})

it('skips unaffected rows when one thread finishes and opens with the new order', () => {
  const { update, ports } = setup([run, result])
  const before = devRenders.overviewThread
  update([{ ...run, status: 'done', forecast: null, readAt: 1234 }, { ...result }])
  expect(devRenders.overviewThread).toBe(before)
  fireEvent.keyDown(row('Report'), { key: 'Enter' })
  expect(overviewPosition(ports)?.total).toBe(1)
})

it('keeps a read child in view under a master beyond the first page, until folded by hand', () => {
  const master = item('Lead', { isMaster: true, readAt: 1234 })
  const child = item('Open child', { master: master.ref, housed: true, readAt: 1234 })
  const rows = Array.from({ length: 105 }, (_, i) => item('Run ' + i, { status: 'running' }))
  const { ports, refresh, interest } = setup([...rows, master, child])
  ports.openRef = child.ref
  refresh()
  expect(row('Open child')).toBeTruthy()
  expect(interest).toHaveBeenLastCalledWith(expect.objectContaining({ length: 102 }))
  fireEvent.click(screen.getByLabelText('Threads in Lead'))
  expect(screen.queryByLabelText('Preview Open child')).toBeNull()
})

it('clears a search without overwriting the saved All choice', () => {
  const read = item('Earlier', { readAt: 1234 })
  const first = setup([read])
  fireEvent.click(screen.getByLabelText('All 1'))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'absent' } })
  expect(screen.getByText('No matching threads')).toBeTruthy()
  fireEvent.click(screen.getByText('Clear filters'))
  expect(row('Earlier')).toBeTruthy()
  first.screen.unmount()
  setup([read])
  expect(screen.getByLabelText('All 1').getAttribute('aria-pressed')).toBe('true')
})

it('fits the filtered roots, keeps one tab stop and follows the grid by key', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(720)
  const rows = ['A','B','C'].map(id => item(id,{status:'running'}))
  const {update} = setup(rows)
  const cells = () => [...document.querySelectorAll<HTMLButtonElement>('.ov-hit')]
  expect(cells()).toHaveLength(3)
  expect(cells().filter(b => b.tabIndex === 0)).toHaveLength(1)
  cells()[0].focus()
  for (const [key, index] of [['ArrowRight',1],['ArrowDown',2],['ArrowUp',0],['End',2],['Home',0]] as const) {
    fireEvent.keyDown(document.activeElement!, {key})
    expect(document.activeElement).toBe(cells()[index])
  }
  const first = cells()[0]
  update([{...rows[2],updatedAt:Date.now()},rows[0],rows[1]])
  expect(cells()[0]).toBe(first)
  fireEvent.change(screen.getByRole('searchbox'), { target:{value:'B'} })
  expect(cells()).toHaveLength(1)
})

it('holds data changes, animates once, and applies a search immediately without motion', () => {
  vi.useFakeTimers()
  try {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(720)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.matches('.ov-tail') ? new DOMRect(40, 128, 350, 224) : new DOMRect()
    })
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      return this.closest('[data-form="panels"]') ? 60 : 0
    })
    const animate = vi.fn((_frames: Keyframe[]) => ({cancel: vi.fn(), finished:Promise.resolve()}))
    const original = HTMLElement.prototype.animate
    Object.defineProperty(HTMLElement.prototype,'animate',{configurable:true,writable:true,value:animate})
    try {
      const rows = ['One','Two','Three','Four','Five'].map(id => item(id,{status:'running'}))
      const { update } = setup(rows.slice(0,4))
      const form = () => document.querySelector<HTMLElement>('.ov-list')!.dataset.form
      expect(form()).toBe('panels')
      update(rows)
      act(()=>vi.advanceTimersByTime(1499))
      expect(form()).toBe('panels')
      act(()=>vi.advanceTimersByTime(1))
      expect(form()).toBe('briefs')
      const moves = animate.mock.calls.flatMap(([frames]) => frames.map(frame => frame.transform))
      expect(moves).toContain('translate(60px,0px)')
      expect(moves.join(' ')).not.toContain('scale')
      const ghost = document.querySelector<HTMLElement>('.ov-cell > .ov-tail[aria-hidden]')!
      expect([ghost.style.left, ghost.style.top, ghost.style.width, ghost.style.height]).toEqual(['40px','128px','350px','224px'])
      animate.mockClear()
      fireEvent.change(screen.getByRole('searchbox'),{target:{value:'One'}})
      expect(form()).toBe('panels')
      expect(animate).not.toHaveBeenCalled()
    } finally {
      HTMLElement.prototype.animate = original
    }
  } finally { vi.useRealTimers() }
})

it('makes every grid movement an opacity change with reduced motion', () => {
  localStorage.setItem('docket.motion','reduced')
  vi.useFakeTimers()
  const original = HTMLElement.prototype.animate
  const animate = vi.fn((_frames: Keyframe[])=>({cancel:vi.fn(),finished:Promise.resolve()}))
  Object.defineProperty(HTMLElement.prototype,'animate',{configurable:true,writable:true,value:animate})
  try {
    vi.spyOn(HTMLElement.prototype,'offsetWidth','get').mockReturnValue(900)
    vi.spyOn(HTMLElement.prototype,'offsetHeight','get').mockReturnValue(720)
    const rows = ['First','Second'].map(id => item(id,{status:'running'}))
    const {update}=setup(rows.slice(0,1))
    animate.mockClear()
    update(rows)
    act(()=>vi.advanceTimersByTime(1500))
    expect(animate).toHaveBeenCalled()
    for(const [frames] of animate.mock.calls) expect(frames.every(frame=>!frame.transform)).toBe(true)
  } finally {
    HTMLElement.prototype.animate=original
    vi.useRealTimers()
  }
})

it('opens the matching queued child from a panel without selecting its master', () => {
  vi.spyOn(HTMLElement.prototype,'offsetWidth','get').mockReturnValue(1440)
  vi.spyOn(HTMLElement.prototype,'offsetHeight','get').mockReturnValue(720)
  const child={ref:item('child').ref,title:'Child',status:'queued'}
  const {openThread}=setup([item('Master',{isMaster:true,pendingChildren:[child]})])
  fireEvent.click(screen.getByLabelText('Preview Child'))
  expect(within(screen.getByRole('complementary')).getByText('Queued')).toBeTruthy()
  expect(openThread).not.toHaveBeenCalled()
  fireEvent.click(screen.getByLabelText('Open thread'))
  expect(openThread.mock.calls[0][0]).toEqual(child.ref)
})

it.each([undefined, {version: 1, revision: 0, hosts: [], rows: []}])('ends a stalled first read and recovers on the next snapshot', (initial) => {
  vi.useFakeTimers()
  try {
    const {ports, refresh, update} = setup([])
    const snapshot = vi.spyOn(ports.activity!, 'getSnapshot').mockReturnValue(initial as ActivitySnapshot)
    refresh()
    expect(document.querySelector('.ov-list [aria-busy="true"]')).toBeTruthy()
    act(() => vi.advanceTimersByTime(5000))
    expect(screen.getByText('Activity unavailable')).toBeTruthy()
    expect(document.querySelector('.ov-list [aria-busy="true"]')).toBeNull()
    snapshot.mockRestore()
    update([run])
    expect(row('Compile')).toBeTruthy()
  } finally { vi.useRealTimers() }
})

it('releases the master feed when the Overview row is hidden', () => {
  const release = vi.fn()
  const subscribe = vi.spyOn(masterFeed, 'subscribe').mockReturnValue(release)
  const rows = [item('Lead', {isMaster:true, status:'running'})]
  const {update} = setup(rows)
  expect(subscribe).toHaveBeenCalledTimes(1)
  update(rows, false)
  expect(release).toHaveBeenCalledTimes(1)
  update(rows)
  expect(subscribe).toHaveBeenCalledTimes(2)
})

it('peeks from a tile, keeps a single list stop before the header and restores the current tile', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(720)
  const { openThread } = setup()
  const list = screen.getByLabelText('Overview results')
  const first = list.querySelector<HTMLElement>('.ov-hit')!
  const next = list.querySelectorAll<HTMLElement>('.ov-hit')[1].dataset.overviewKey
  list.scrollTop = 63
  fireEvent.click(first, { detail: 1 })
  const pane = screen.getByLabelText('Thread peek')
  expect(pane.hasAttribute('data-slide')).toBe(true)
  expect(list.querySelector('.ov-hit')).toBeNull()
  expect([...list.querySelectorAll<HTMLButtonElement>('.ov-side')].filter(el => el.tabIndex === 0)).toHaveLength(1)
  const side = list.querySelector<HTMLElement>('[aria-current=true]')!
  expect(document.activeElement).toBe(side)
  expect(side.compareDocumentPosition(within(pane).getByLabelText('Open thread')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(fireEvent.keyDown(side, { key: 'Tab' })).toBe(true)
  fireEvent.keyDown(side, { key: 'ArrowRight' })
  expect(document.activeElement).not.toBe(side)
  list.scrollTop = 7
  fireEvent.keyDown(document.activeElement!, { key: ' ' })
  expect(screen.queryByLabelText('Thread peek')).toBeNull()
  expect((document.activeElement as HTMLElement).dataset.overviewKey).toBe(next)
  expect(list.scrollTop).toBe(63)
  expect(openThread).not.toHaveBeenCalled()
})

it('opens the original thread on a second click over the new layout', () => {
  const { openThread, ports } = setup()
  const list = screen.getByLabelText('Overview results')
  const target = row('Report')
  list.scrollTop = 200
  vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 82, 400, 60))
  fireEvent.click(target, { detail: 1 })
  expect(openThread).not.toHaveBeenCalled()
  fireEvent.click(screen.getByLabelText('Close peek'), { detail: 2 })
  expect(openThread).toHaveBeenCalledExactlyOnceWith(result.ref, undefined)
  expect(overviewPosition(ports)).toMatchObject({ offset: 82, scroll: 200 })
})

it('keeps the live thread selected on finish, and Enter still opens it after it leaves Active', () => {
  const { update, openThread } = setup()
  fireEvent.click(row('Compile'))
  update([item('Compile', { readAt: run.updatedAt }), result])
  expect(screen.getByLabelText('Active 1')).toBeTruthy()
  expect(document.activeElement?.textContent).toContain('Compile')
  expect(screen.getByRole('heading', { name: /Compile/ })).toBeTruthy()
  fireEvent.keyDown(document.activeElement!, { key: 'Enter' })
  expect(openThread).toHaveBeenCalledWith(run.ref, undefined)
  expect(marks.markSessionsSeen).not.toHaveBeenCalled()
})

it('gives a narrow Inspector its whole table and opens a peek by key without sliding', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(959)
  localStorage.setItem('docket.overview.view', 'Inspector')
  setup()
  expect(screen.queryByLabelText('Focused thread')).toBeNull()
  fireEvent.keyDown(row('Compile'), { key: ' ' })
  expect(screen.getByLabelText('Thread peek').hasAttribute('data-slide')).toBe(false)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Report' } })
  expect(screen.queryByLabelText('Thread peek')).toBeNull()
  expect(row('Report')).toBeTruthy()
})
