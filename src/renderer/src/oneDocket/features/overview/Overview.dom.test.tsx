// @vitest-environment jsdom
// Enter the tabGroups cycle from the same side as domSetup’s async Markdown import.
import '../../../lib/tcserver/workspaces'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { registry } from '../../../lib/connection'
import { devRenders } from '../../../lib/devRenders'
import { masterFeed } from '../../../lib/masters'
import * as marks from '../../../lib/sessionSeen'
import * as commands from '../../../lib/tcserver/commands'
import { sessionStore } from '../../../lib/tcserver/store'
import type { FramePorts, ThreadRef } from '../../ports'
import type { ActivityRow } from '../activity/activity'
import { CLEAR_NO_REACH } from '../clearNeed'
import entry from './entry'
import { views } from './model'
import { overviewPosition } from './navigation'

const Overview = entry.slots.overview
const host = { host: 'server', environmentId: 'server', name: 'Office Box', state: 'online', asOf: 1234 }
const ref = (sessionId: string) => ({ host: host.host, sessionId })
function item(id: string, extra: Partial<ActivityRow> = {}, workspaceId = 'Work') {
  return {
    ref: ref(id),
    environmentId: host.environmentId,
    workspace: { host: host.host, workspaceId },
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
const running = (id: string, extra: Partial<ActivityRow> = {}, workspaceId?: string) =>
  item(id, { status: 'running', atWork: 1, latestStep: 'Working on ' + id, activeElapsed: 240000, ...extra }, workspaceId)
const asks = (id: string, extra: Partial<ActivityRow> = {}, workspaceId?: string) =>
  item(id, { status: 'waiting', needsYou: true, latestStep: 'Which way, for ' + id + '?', clear: [{ ref: ref(id), own: 'waiting' }], ...extra }, workspaceId)
const run = running('Compile', { estimatedPercent: 62, forecast: { at: Date.now() + 600000 } as ActivityRow['forecast'] })
const done = item('Report')
// A master at rest over a working batch reads running and is itself no thread at work.
const lead = running('Lead', { isMaster: true, atWork: 0 })
// Landed came to rest after the pass began (Build's start), so it is a thread of the pass.
const batch = [lead, running('Build', { master: lead.ref, createdAt: 100 }), asks('Ask', { master: lead.ref }), item('Landed', { master: lead.ref })]

function setup(rows: ActivityRow[] = [run, done], hosts = [host]) {
  let activity = { version: 1, revision: 3, rows, hosts }
  let active = true
  const release = vi.fn()
  const interest = vi.fn(() => release)
  const openThread = vi.fn()
  const ports = {
    activity: { getSnapshot: () => activity },
    interest,
    navigate: ({ thread }: { thread: ThreadRef }) => openThread(thread),
    getRoute: () => (active ? { kind: 'overview', version: 2 } : { kind: 'thread', version: 2, thread: run.ref })
  } as unknown as FramePorts
  function Harness() {
    const [previewed, preview] = useState<ThreadRef | null>(null)
    if (!active && previewed) preview(null)
    return <Overview ports={{ ...ports, previewed: active ? previewed : null, preview }} />
  }
  const view = render(<Harness />)
  return {
    ports, openThread, interest, release, view,
    update: (next: ActivityRow[], visible = true) => {
      active = visible
      activity = { ...activity, rows: next, revision: activity.revision + 1 }
      view.rerender(<Harness />)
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
const tab = (name: string) => screen.getByRole('tab', { name: new RegExp('^' + name) })
const hit = (name: string) => screen.getByRole('button', { name })
const live = () => [...document.querySelectorAll('.ov-panels[data-live] .ov-title')].map((node) => node.textContent)
const briefs = () => [...document.querySelectorAll('.ov-panels:not([data-live]) .ov-title')].map((node) => node.textContent)

it('has two views and nothing else, and opens on Running with a count on each name', () => {
  // A stored choice of an older build's view is no part of it.
  localStorage.setItem('docket.overview.view', 'Timeline')
  setup([run, done, asks('Question'), item('Unread result', { readAt: 0, updatedAt: 9000 })])
  expect(views).toEqual(['Running', 'Needs you'])
  expect(screen.getAllByRole('tab').map((node) => node.textContent)).toEqual(['Running1', 'Needs you1'])
  expect(tab('Running').getAttribute('aria-selected')).toBe('true')
  expect(live()).toEqual(['Compile'])
  // Each thing the page gave up is gone from it: the view and filter pickers, the search, Mark all read,
  // the saved results, the finished and the unread, the time range and the pager.
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.queryByRole('searchbox')).toBeNull()
  for (const gone of ['Mark all read', 'Show more threads', 'Clear filters', 'Review later', 'Elapsed', 'Forecast'])
    expect(screen.queryByText(gone)).toBeNull()
  for (const gone of ['Report', 'Unread result']) expect(screen.queryByText(gone)).toBeNull()
  expect(document.querySelector('.ov-axis, .ov-inspector-head, .ov-group, .ov-more')).toBeNull()
  fireEvent.click(tab('Needs you'))
  expect(tab('Needs you').getAttribute('aria-selected')).toBe('true')
  expect(screen.getByText('Question')).toBeTruthy()
  expect(screen.queryByText('Compile')).toBeNull()
  expect(marks.markSessionsSeen).not.toHaveBeenCalled()
})

it('opens on Running at each fresh visit, and returns to the view a thread was opened from', async () => {
  const rows = [run, asks('Question')]
  const { update, openThread, ports } = setup(rows)
  fireEvent.click(tab('Needs you'))
  // He leaves by the top row: the next visit is a fresh one.
  update(rows, false)
  update(rows)
  expect(tab('Running').getAttribute('aria-selected')).toBe('true')
  fireEvent.click(tab('Needs you'))
  fireEvent.keyDown(hit('Question'), { key: 'Enter' })
  expect(openThread).toHaveBeenCalledWith(ref('Question'))
  expect(overviewPosition(ports)).toMatchObject({ view: 'Needs you', index: 0, total: 1 })
  update(rows, false)
  update(rows)
  expect(tab('Needs you').getAttribute('aria-selected')).toBe('true')
  await waitFor(() => expect(document.activeElement).toBe(hit('Question')))
})

it('draws a master as its board and the threads with no master as panels, by workspace', () => {
  setup([...batch, running('Loose'), running('Elsewhere', {}, 'Studio')])
  expect([...document.querySelectorAll('.ov-workspace')].map((node) => node.textContent)).toEqual(['Work', 'Studio'])
  const block = document.querySelector<HTMLElement>('.ov-batch')!
  expect(within(block).getByRole('list', { name: 'Threads at work in Lead' })).toBeTruthy()
  expect([...block.querySelectorAll('.ov-chip .ov-title')].map((node) => node.textContent)).toEqual(['Ask', 'Build'])
  // Its finished thread is the board's alone, and no thread of the batch is a panel until he picks it.
  expect(screen.queryByText('Landed')).toBeNull()
  expect(live()).toEqual(['Loose', 'Elsewhere'])
  // The count is threads at work, as the tabs count them: the batch's one and the two with no master.
  expect(tab('Running').textContent).toBe('Running3')
})

it('holds four live panels and draws the rest as briefs that a press makes live', () => {
  const names = ['One', 'Two', 'Three', 'Four', 'Five', 'Six']
  setup(names.map((name, i) => running(name, { busySince: 100 + i })))
  expect(live()).toEqual(['One', 'Two', 'Three', 'Four'])
  expect(briefs()).toEqual(['Five', 'Six'])
  expect(document.querySelectorAll('.ov-tail')).toHaveLength(4)
  expect(document.querySelector('.ov-panels[data-live]')!.getAttribute('data-live')).toBe('4')
  // A brief says its step and takes no transcript.
  expect(hit('Six').closest('.ov-tile')!.textContent).toContain('Working on Six')
  fireEvent.click(hit('Six'))
  expect(live()).toEqual(['One', 'Two', 'Three', 'Six'])
  expect(briefs()).toEqual(['Four', 'Five'])
  expect(document.querySelectorAll('.ov-tail')).toHaveLength(4)
  fireEvent.click(hit('Five'))
  expect(live()).toEqual(['One', 'Two', 'Five', 'Six'])
  expect(document.querySelectorAll('.ov-tail')).toHaveLength(4)
})

it('makes a batch’s thread a live panel under its master on a press, names its master there, and puts it away on a second', () => {
  setup([...batch, running('Loose')])
  const chip = () => within(document.querySelector<HTMLElement>('.ov-batch')!).getByText('Build').closest('button')!
  expect(live()).toEqual(['Loose'])
  fireEvent.click(chip())
  expect(chip().getAttribute('aria-pressed')).toBe('true')
  expect(live()).toEqual(['Build', 'Loose'])
  const panel = document.querySelector<HTMLElement>('.ov-panels[data-live] .ov-tile')!
  expect(panel.querySelector('.ov-place')!.textContent).toContain('Lead')
  // The panel stands right under its master's block.
  expect(document.querySelector('.ov-batch')!.nextElementSibling!.contains(panel)).toBe(true)
  fireEvent.click(chip())
  expect(chip().getAttribute('aria-pressed')).toBe('false')
  expect(live()).toEqual(['Loose'])
})

it('opens a live panel’s thread on a press of its head, with the page’s order for Previous and Next', () => {
  const { openThread, ports, interest } = setup([...batch, running('Loose')])
  // It asks times for what it draws and for every thread of the pass, so one in review reads as at work.
  expect(interest).toHaveBeenLastCalledWith([lead.ref, ref('Ask'), ref('Build'), ref('Loose'), ref('Landed')])
  fireEvent.click(hit('Loose'))
  expect(openThread).toHaveBeenCalledWith(ref('Loose'))
  expect(overviewPosition(ports)).toMatchObject({ view: 'Running', index: 3, total: 4 })
  expect(overviewPosition(ports)!.order.map((result) => result.thread.sessionId)).toEqual(['Lead', 'Ask', 'Build', 'Loose'])
})

it('peeks by Space without opening or marking, and releases its interest when hidden', () => {
  const { openThread, update, release } = setup([run, done])
  fireEvent.keyDown(hit('Compile'), { key: ' ' })
  expect(screen.getByRole('complementary', { name: 'Thread peek' })).toBeTruthy()
  expect(openThread).not.toHaveBeenCalled()
  expect(marks.markSessionsSeen).not.toHaveBeenCalled()
  fireEvent.click(screen.getByLabelText('Close peek'))
  expect(document.activeElement).toBe(hit('Compile'))
  const before = release.mock.calls.length
  update([run, done], false)
  expect(release.mock.calls.length).toBe(before + 1)
})

it('lists every thread that needs him, across workspaces, with what it needs, the act and Clear', async () => {
  const request = vi.fn(async () => ({}))
  vi.spyOn(registry, 'holds').mockReturnValue(true)
  vi.spyOn(registry, 'link').mockReturnValue({ request } as never)
  vi.spyOn(sessionStore, 'environmentOf').mockReturnValue('server')
  vi.spyOn(sessionStore, 'hostIdOf').mockReturnValue('server')
  vi.spyOn(sessionStore, 'metaOf').mockImplementation((id) =>
    ({ id, title: id, environmentId: 'server', status: id === 'Halted' ? 'stopped' : 'waiting' }) as never)
  const resume = vi.spyOn(commands, 'resume').mockResolvedValue(undefined as never)
  const halted = item('Halted', { status: 'stopped', needsYou: true, latestStep: 'Reading page 212', clear: [{ ref: ref('Halted'), own: 'stopped' }] }, 'Studio')
  const { openThread } = setup([...batch, running('Loose'), asks('Question'), halted])
  expect(tab('Needs you').textContent).toBe('Needs you3')
  fireEvent.click(tab('Needs you'))
  expect([...document.querySelectorAll('.ov-workspace')].map((node) => node.textContent)).toEqual(['Work', 'Studio'])
  const rows = [...document.querySelectorAll<HTMLElement>('.ov-need')]
  expect(rows.map((row) => row.querySelector('.ov-title')!.textContent).sort()).toEqual(['Ask', 'Halted', 'Question'])
  // Each says what it needs in words; the batch's thread names its master, and the master is not said again.
  const row = (name: string) => rows.find((node) => node.querySelector('.ov-title')!.textContent === name)!
  // The view is named Needs you: a plain ask keeps its amber mark and its words, and drops the mark's word.
  expect(row('Question').querySelector('.ov-need-words')!.textContent).toBe('Which way, for Question?')
  expect(row('Question').querySelector('[data-slot="status-mark"]')!.getAttribute('data-state') ?? 'waiting').toBe('waiting')
  // A stopped thread keeps its word. The need stands under the name, on its text edge, and not across the row.
  expect(row('Halted').querySelector('.ov-need-words')!.textContent).toContain('Stopped')
  expect(row('Question').querySelector('.ov-need-name')!.contains(row('Question').querySelector('.ov-need-words'))).toBe(true)
  expect(row('Ask').querySelector('.ov-need-name')!.textContent).toContain('Lead')
  expect(screen.queryByRole('button', { name: 'Lead' })).toBeNull()
  // Clear stands on every row at rest, in words, and writes that thread's own need.
  for (const name of ['Ask', 'Halted', 'Question'])
    expect(within(row(name)).getByRole('button', { name: 'Clear Needs you for ' + name }).textContent).toBe('Clear Needs you')
  fireEvent.click(within(row('Question')).getByRole('button', { name: 'Clear Needs you for Question' }))
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce())
  expect(request).toHaveBeenCalledWith('session.clearNeed', { items: [{ sessionId: 'Question', own: 'waiting' }] }, { retry: false })
  expect(openThread).not.toHaveBeenCalled()
  // The one act: a question is answered in its thread; a stopped thread resumes from the row.
  fireEvent.click(within(row('Halted')).getByRole('button', { name: 'Resume Halted' }))
  expect(resume).toHaveBeenCalledWith('Halted')
  expect(openThread).not.toHaveBeenCalled()
  fireEvent.click(within(row('Question')).getByRole('button', { name: 'Answer Question' }))
  expect(openThread).toHaveBeenCalledWith(ref('Question'))
  expect(marks.markSessionsSeen).not.toHaveBeenCalled()
})

it('lists a master for what its board raised, in the board’s words', () => {
  const brief = { id: 'Lead', status: 'running', threads: [], needs: [{ id: 'n1', title: 'Pick the release date', at: 1 }] }
  vi.spyOn(masterFeed, 'getSnapshot').mockReturnValue({ masters: [{ hostId: 'server', brief }] } as never)
  setup([lead, running('Build', { master: lead.ref })])
  expect(tab('Needs you').textContent).toBe('Needs you1')
  // On Running the master's own need stands in its head.
  expect(document.querySelector('.ov-batch-head')!.textContent).toContain('Pick the release date')
  fireEvent.click(tab('Needs you'))
  expect(document.querySelector('.ov-need')!.textContent).toContain('Pick the release date')
})

it('says one plain line with nothing running, with nothing needing him, and when no computer answers', () => {
  const { update } = setup([done])
  expect(screen.getAllByRole('tab').map((node) => node.textContent)).toEqual(['Running', 'Needs you'])
  const empty = () => document.querySelector('[data-slot="empty"]')!.textContent
  expect(empty()).toBe('Nothing running')
  expect(document.querySelector('.ov-list button')).toBeNull()
  fireEvent.click(tab('Needs you'))
  expect(empty()).toBe('Nothing needs you')
  cleanup()
  const none = render(<Overview ports={{ getRoute: () => ({ kind: 'overview', version: 2 }), interest: () => () => {} } as unknown as FramePorts} />)
  expect(none.container.querySelector('[data-slot="empty"]')!.textContent).toBe('Activity unavailableCheck the connection to your computers.')
  void update
})

it('shows bones in the page’s own shape while the first read is out', async () => {
  const { bonesReady } = await import('../../../components/bones')
  await bonesReady()
  let rows: ActivityRow[] = []
  let revision = 0
  const ports = {
    activity: { getSnapshot: () => activity },
    interest: () => () => {},
    getRoute: () => ({ kind: 'overview', version: 2 })
  } as unknown as FramePorts
  let activity = { version: 1, revision, rows, hosts: [host] }
  const view = render(<Overview ports={ports} />)
  expect(view.container.querySelector('[aria-busy="true"] .ov-panels')).toBeTruthy()
  expect(view.container.querySelector('[data-slot="empty"]')).toBeNull()
  rows = [run]
  revision = 1
  activity = { version: 1, revision, rows, hosts: [host] }
  view.rerender(<Overview ports={{ ...ports }} />)
  expect(view.container.querySelector('[aria-busy="true"] .ov-panels')).toBeNull()
  expect(live()).toEqual(['Compile'])
})

it('draws only the block a push changed', () => {
  const other = running('Other lead', { isMaster: true, createdAt: 1 })
  const rows = [...batch, other, running('Kid', { master: other.ref })]
  const { update } = setup(rows)
  const before = devRenders.overviewBatch
  update(rows.map((row) => (row.title === 'Kid' ? { ...row, latestStep: 'A new step' } : row)))
  expect(devRenders.overviewBatch - before).toBe(1)
})

it('releases the master feed when Overview is hidden', () => {
  const release = vi.fn()
  const subscribe = vi.spyOn(masterFeed, 'subscribe').mockReturnValue(release)
  const { update } = setup(batch)
  const held = subscribe.mock.calls.length
  expect(held).toBeGreaterThan(0)
  update(batch, false)
  expect(release.mock.calls.length).toBeGreaterThanOrEqual(held)
  update(batch)
  expect(subscribe.mock.calls.length).toBeGreaterThan(held)
})

it('holds the return offset through late forecasts until the reader scrolls', async () => {
  const next = running('Tomorrow')
  const { update } = setup([run, next])
  const list = screen.getByRole('tabpanel')
  const original = hit('Compile')
  let top = 1000
  vi.spyOn(original, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, top - list.scrollTop, 200, 40))
  list.scrollTop = 850
  fireEvent.keyDown(original, { key: 'Enter' })
  update([run, next], false)
  update([run, next])
  await waitFor(() => expect(document.activeElement).toBe(original))
  top += 14
  update([{ ...run, latestStep: 'A later step' }, next])
  expect(list.scrollTop).toBe(864)
  list.scrollTop = 90
  fireEvent.scroll(list)
  update([run, next])
  expect(list.scrollTop).toBe(90)
})

it('counts threads at work on the view’s name, never the blocks on the page', () => {
  // One master with six threads at work: one block, and six on the name, as its tab counts them.
  const six = [lead, ...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => running(id, { master: lead.ref }))]
  setup(six)
  expect(document.querySelectorAll('.ov-batch')).toHaveLength(1)
  expect(tab('Running').textContent).toBe('Running6')
})

it('draws Clear off, with why in its tip, where this window may not clear, and keeps its place', () => {
  // No link to the thread's computer: the read-only window's case.
  setup([asks('Question')])
  fireEvent.click(tab('Needs you'))
  const row = document.querySelector<HTMLElement>('.ov-need')!
  const clear = within(row).getByRole('button', { name: 'Clear Needs you for Question' }) as HTMLButtonElement
  expect(clear.getAttribute('aria-disabled')).toBe('true')
  expect(clear.disabled).toBe(false)
  // No link, so the reason is this window's reach, never the computer's "offline".
  expect(clear.getAttribute('aria-description')).toBe(CLEAR_NO_REACH)
  // It stands where the live control stands: after the act, before the preview.
  const acts = [...row.querySelectorAll('.ov-acts button')].map((button) => button.getAttribute('aria-label'))
  expect(acts).toEqual(['Answer Question', 'Clear Needs you for Question', 'Preview Question'])
})

it('keeps a picked batch thread’s row to its name while its panel says the rest', () => {
  setup([...batch, running('Loose')])
  const chip = () => within(document.querySelector<HTMLElement>('.ov-batch')!).getByText('Build').closest('button')!
  expect(chip().textContent).toContain('Working on Build')
  fireEvent.click(chip())
  expect(chip().textContent).toBe('Build')
  expect(document.querySelector('.ov-panels[data-live] .ov-tile')!.textContent).toContain('Working on Build')
})

it('says what a master needs on its Needs you row, never why its batch has no finish', () => {
  const held = { title: 'Build', more: 0, why: 'no-time' } as const
  const asking = running('Lead', { isMaster: true, atWork: 0, status: 'waiting', needsYou: true, heldBy: held,
    latestStep: 'Nothing new starts until you say go.', clear: [{ ref: ref('Lead'), own: 'waiting' }] })
  setup([asking, running('Build', { master: asking.ref })])
  fireEvent.click(tab('Needs you'))
  const words = document.querySelector('.ov-need-words')!.textContent
  expect(words).toBe('Nothing new starts until you say go.')
  expect(words).not.toContain('No finish yet')
})
