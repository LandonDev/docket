// @vitest-environment jsdom
import '../../../lib/tcserver/workspaces'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { registry } from '../../../lib/connection'
import { takeComposerDraft } from '../../../lib/composerDrafts'
import { devRenders } from '../../../lib/devRenders'
import * as marks from '../../../lib/sessionSeen'
import { sessionStore, type Link } from '../../../lib/tcserver/store'
import type { EventRow, SessionMeta } from '../../../lib/tcserver/types'
import { SessionActionsContext, type SessionActions } from '../../../surfaces/threadChat'
import type { FramePorts, ThreadRef } from '../../ports'
import type { ActivityRow } from '../activity/activity'
import { Overview } from './Overview'

// One computer, as a far window holds it: the store's own records, so the app's real composer mounts.
const env = 'far'
const ref = (sessionId: string) => ({ host: env, sessionId })
const ids = ['lead', 'kid', 'rose', 'ivy', 'mint', 'sage', 'fern']
const onSubmit = vi.fn<SessionActions['onSubmit']>()
const message = (id: string, seq: number): EventRow => ({ sessionId: id, seq, ts: seq + 1000, event: { type: 'user-text', text: id + ' message ' + seq } })

async function attach() {
  const metas = ids.map(id => ({
    id, title: id, readAt: 14, updatedAt: 101, provider: 'claude', model: 'claude-sonnet-5-5', status: 'running',
    cwd: '/garden', permission: 'edits', agentType: 'implementer', threadType: 'chat', isMaster: id === 'lead'
  } as SessionMeta))
  const request = vi.fn(async (method: string, params?: { sessionId: string }) => {
    if (method === 'session.list') return metas
    if (method === 'session.events') return { rows: [message(params!.sessionId, 1)], subscribed: true, moreBefore: false, moreAfter: false }
    return null
  })
  const noop = () => () => {}
  sessionStore.attach({ environmentId: env, profile: 'remote', connected: true, request: request as Link['request'], onPush: noop, onOpen: noop, onClose: noop })
  await sessionStore.ready()
  return request
}
function row(id: string, extra: Partial<ActivityRow> = {}) {
  return {
    ref: ref(id), environmentId: env, workspace: { host: env, workspaceId: 'Garden' }, title: id, status: 'running', atWork: 1,
    threadType: 'chat', updatedAt: 101, readAt: 14, provider: 'claude', model: 'claude-sonnet-5-5', pendingChildren: [],
    latestStep: 'Working on ' + id, ...extra
  } as ActivityRow
}
const lead = row('lead', { isMaster: true, atWork: 0, createdAt: 5 })
const kid = row('kid', { master: lead.ref })
const loose = (...names: string[]) => names.map((id, i) => row(id, { busySince: 100 + i }))

function setup(rows: ActivityRow[]) {
  let activity = { version: 1, revision: 3, rows, hosts: [{ host: env, environmentId: env, name: 'Far', state: 'online', asOf: 1 }] }
  const ports = {
    activity: { getSnapshot: () => activity },
    interest: () => () => {},
    navigate: vi.fn(),
    getRoute: () => ({ kind: 'overview', version: 2 })
  } as unknown as FramePorts
  function Harness() {
    const [previewed, preview] = useState<ThreadRef | null>(null)
    return (
      <SessionActionsContext.Provider value={{ onSubmit, onStop: vi.fn() } as unknown as SessionActions}>
        <Overview ports={{ ...ports, previewed, preview }} />
      </SessionActionsContext.Provider>
    )
  }
  const view = render(<Harness />)
  return {
    view,
    update: (next: ActivityRow[]) => {
      activity = { ...activity, rows: next, revision: activity.revision + 1 }
      view.rerender(<Harness />)
    }
  }
}
const field = (key: string) => document.querySelector<HTMLElement>(`[data-live-id="${key}"] [data-composer-input]`)
const fields = () => [...document.querySelectorAll<HTMLElement>('[data-live-id]')].filter(cell => cell.querySelector('[data-composer-input]')).map(cell => cell.dataset.liveId)
const chip = (title: string) => [...document.querySelectorAll<HTMLElement>('.ov-chip')].find(el => el.querySelector('.ov-title')?.textContent === title)!
function type(id: string, text: string) {
  const el = field(id)!
  act(() => el.focus())
  el.textContent = text
  fireEvent.input(el)
}

beforeEach(() => {
  vi.spyOn(marks, 'markSessionsSeen').mockImplementation(() => {})
  vi.spyOn(registry, 'statusOf').mockReturnValue({ ...registry.statusOf(env), transport: 'open' })
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600)
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(600)
  // Every panel is in view.
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private notify: IntersectionObserverCallback) {}
    observe(target: Element) {
      this.notify([{ target, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
    }
    disconnect() {}
  })
})
afterEach(() => {
  cleanup()
  sessionStore.reset()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  onSubmit.mockReset()
  for (const id of ids) takeComposerDraft(id)
})

it('puts the master’s own composer under its block, and sends his words to the master alone', async () => {
  await attach()
  setup([lead, kid, ...loose('rose')])
  await waitFor(() => expect(field('lead')).toBeTruthy())
  const bar = document.querySelector<HTMLElement>('.ov-batch .ov-batch-bar')!
  // Under the block's thread rows, and the app's whole composer: the + menu, the model and access row.
  expect(bar.previousElementSibling!.matches('.ov-threads')).toBe(true)
  expect(bar.querySelector('[aria-label="Add"]')).toBeTruthy()
  expect([...bar.querySelectorAll('button')].some(b => (b.getAttribute('aria-label') ?? '').startsWith('Permission mode'))).toBe(true)
  // It shows no transcript: the block's rows are its body.
  expect(bar.querySelector('.agent-transcript')).toBeNull()
  type('lead', 'Hold the release')
  await act(async () => fireEvent.keyDown(field('lead')!, { key: 'Enter' }))
  expect(onSubmit).toHaveBeenCalledOnce()
  expect(onSubmit.mock.calls[0]![0]).toBe('lead')
  expect(onSubmit.mock.calls[0]![1]).toBe('Hold the release')
  expect(marks.markSessionsSeen).not.toHaveBeenCalled()
})

it('counts the master’s composer within the four live fields, and offers one line that a press makes live', async () => {
  await attach()
  setup([lead, kid, ...loose('rose', 'ivy', 'mint', 'sage')])
  // The master's field first, then the threads with no master in the page's order: four in all.
  await waitFor(() => expect(fields()).toEqual(['lead', 'rose', 'ivy', 'mint']))
  expect(document.querySelectorAll('.ov-tail')).toHaveLength(3)
  // He picks two briefs: the master's field gives way last of all to his own picks, and then is one line.
  fireEvent.click(screen.getByRole('button', { name: 'sage' }))
  fireEvent.click(chip('kid'))
  fireEvent.click(screen.getByRole('button', { name: 'mint' }))
  await waitFor(() => expect(fields().sort()).toEqual(['kid', 'lead', 'mint', 'sage']))
  fireEvent.click(screen.getByRole('button', { name: 'ivy' }))
  fireEvent.click(screen.getByRole('button', { name: 'rose' }))
  await waitFor(() => expect(fields()).not.toContain('lead'))
  const line = screen.getByRole('button', { name: 'Message lead' })
  expect(line.closest('.ov-batch-bar')).toBeTruthy()
  fireEvent.click(line)
  await waitFor(() => expect(fields()).toContain('lead'))
  expect(fields()).toHaveLength(4)
})

it('keeps the master’s draft through a push, a re-order, a peek and another panel opening', async () => {
  await attach()
  const rows = [lead, kid, ...loose('rose', 'ivy')]
  const { update } = setup(rows)
  await waitFor(() => expect(field('lead')).toBeTruthy())
  type('lead', 'Ship after the checks')
  const el = field('lead')!
  // A push to the master and to another thread: the same field, the same words.
  act(() => sessionStore.injectPush({ push: 'event', row: message('lead', 2) }, env))
  act(() => sessionStore.injectPush({ push: 'event', row: message('rose', 2) }, env))
  update(rows.map(r => (r === kid ? { ...r, latestStep: 'A new step' } : r)))
  expect(field('lead')).toBe(el)
  expect(el.textContent).toBe('Ship after the checks')
  // A re-order: the loose threads swap places.
  update([lead, kid, row('ivy', { busySince: 50 }), row('rose', { busySince: 60 })])
  expect(field('lead')).toBe(el)
  expect(el.textContent).toBe('Ship after the checks')
  // Another panel opens under the block.
  fireEvent.click(chip('kid'))
  await waitFor(() => expect(field('kid')).toBeTruthy())
  expect(field('lead')).toBe(el)
  expect(el.textContent).toBe('Ship after the checks')
  // A peek takes the page: every field leaves and its words go to its thread's draft. Closing it brings them back.
  fireEvent.click(screen.getByLabelText('Preview rose'))
  await waitFor(() => expect(screen.getByRole('complementary', { name: 'Thread peek' })).toBeTruthy())
  expect(field('lead')).toBeNull()
  fireEvent.click(screen.getByLabelText('Close peek'))
  await waitFor(() => expect(field('lead')).toBeTruthy())
  expect(field('lead')!.textContent).toBe('Ship after the checks')
  expect(onSubmit).not.toHaveBeenCalled()
})

it('never takes the live slot of a panel he types in: a new pick waits as a brief', async () => {
  await attach()
  setup([...loose('rose', 'ivy', 'mint', 'sage', 'fern')])
  await waitFor(() => expect(fields()).toEqual(['rose', 'ivy', 'mint', 'sage']))
  // He types in the last live panel, the one a new pick would take the slot of.
  type('sage', 'Water the east bed')
  const el = field('sage')!
  fireEvent.click(screen.getByRole('button', { name: 'fern' }))
  await waitFor(() => expect(fields()).toContain('fern'))
  expect(fields()).toContain('sage')
  expect(field('sage')).toBe(el)
  expect(el.textContent).toBe('Water the east bed')
  // The panel before it gave way instead.
  expect(fields()).not.toContain('mint')
  // He leaves the field with its words in it: it still holds its slot against the next pick.
  act(() => el.blur())
  fireEvent.click(screen.getByRole('button', { name: 'mint' }))
  await waitFor(() => expect(fields()).toContain('mint'))
  expect(fields()).toContain('sage')
  expect(field('sage')!.textContent).toBe('Water the east bed')
  // Emptied and left, it is a panel like any other again.
  type('sage', '')
  act(() => field('sage')!.blur())
  fireEvent.click(screen.getByRole('button', { name: 'ivy' }))
  fireEvent.click(screen.getByRole('button', { name: 'rose' }))
  fireEvent.click(screen.getByRole('button', { name: 'fern' }))
  await waitFor(() => expect(fields()).not.toContain('sage'))
})

it('moves no read mark and asks no focus while he types in a panel and a push lands', async () => {
  const request = await attach()
  setup([lead, kid, ...loose('rose')])
  await waitFor(() => expect(field('rose')).toBeTruthy())
  const marked = () => ids.map(id => sessionStore.metaOf(id)?.readAt)
  type('rose', 'Half a thought')
  expect(document.activeElement).toBe(field('rose'))
  act(() => sessionStore.injectPush({ push: 'event', row: message('rose', 2) }, env))
  act(() => sessionStore.injectPush({ push: 'event', row: message('lead', 2) }, env))
  await screen.findByText('rose message 2')
  expect(marked()).toEqual(ids.map(() => 14))
  expect(marks.markSessionsSeen).not.toHaveBeenCalled()
  const asked = request.mock.calls.map(([method]) => method)
  expect(asked).not.toContain('session.markRead')
  expect(asked).not.toContain('session.focus')
  expect(document.activeElement).toBe(field('rose'))
})

it('draws the block again only for its own data while he types under it', async () => {
  await attach()
  const rows = [lead, kid, ...loose('rose')]
  const { update } = setup(rows)
  await waitFor(() => expect(field('lead')).toBeTruthy())
  const before = devRenders.overviewBatch
  type('lead', 'One')
  type('lead', 'One two')
  update(rows.map(r => (r.title === 'rose' ? { ...r, latestStep: 'Another step' } : r)))
  expect(devRenders.overviewBatch - before).toBeLessThanOrEqual(1)
})
