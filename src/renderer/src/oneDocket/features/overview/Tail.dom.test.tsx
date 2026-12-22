// @vitest-environment jsdom
import '../../../lib/tcserver/workspaces'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as hosts from '../../../lib/hostState'
import { devRenders } from '../../../lib/devRenders'
import { sessionStore, type Link } from '../../../lib/tcserver/store'
import type { EventRow, SessionMeta } from '../../../lib/tcserver/types'
import { SessionActionsContext } from '../../../surfaces/threadChat'
import type { Item } from './model'
import { Panel } from './Panel'
import { Tail } from './Tail'

const item = (id: string, state = 'online', environmentId = 'far') => ({
  key: id,
  host: { state },
  row: { environmentId, ref: { sessionId: id, host: environmentId } }
}) as Item
const row = (sessionId: string, seq: number, event: EventRow['event']): EventRow => ({
  sessionId, seq, ts: seq + 1000, event
})
const message = (id: string, seq: number) => row(id, seq, { type: 'user-text', text: id + ' message ' + seq })
const post = (id: string, seq: number) => row(id, seq, { type: 'status-update', line: 'Step ' + seq })

async function attach(ids: string[], rows: (id: string) => EventRow[] | Promise<EventRow[]>, profile: Link['profile'] = 'remote', moreBefore = false) {
  const environmentId = profile === 'remote' ? 'far' : 'local'
  const metas = ids.map(id => ({
    id, title: id, readAt: 14, updatedAt: 101, provider: 'claude', model: 'claude-sonnet-5-5',
    status: 'idle', cwd: '/garden', permission: 'edits', agentType: 'implementer', threadType: 'chat'
  } as SessionMeta))
  const request = vi.fn(async (method: string, params?: { sessionId: string; beforeSeq?: number }) => {
    if (method === 'session.list') return metas
    if (method === 'session.events') return { rows: await rows(params!.sessionId), subscribed: true, moreBefore, moreAfter: false }
    return null
  })
  const noop = () => () => {}
  sessionStore.attach({ environmentId, profile, connected: true, request: request as Link['request'], onPush: noop, onOpen: noop, onClose: noop })
  await sessionStore.ready()
  return request
}

beforeEach(() => {
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600)
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(600)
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
})

it('shows transcript bones until the far host answers and keeps the text through an outage', async () => {
  let answer!: (rows: EventRow[]) => void
  const pending = new Promise<EventRow[]>(resolve => { answer = resolve })
  const request = await attach(['rose'], () => pending)
  const onStatus = vi.fn()
  const view = render(<Tail item={item('rose')} visible onStatus={onStatus} />)
  expect(view.container.querySelector('[data-surface-skeleton="transcript"]')).toBeTruthy()
  await act(async () => answer([post('rose', 1), message('rose', 2), post('rose', 3)]))
  await screen.findByText('rose message 2')
  expect(onStatus).toHaveBeenLastCalledWith('Step 3')
  expect(request.mock.calls.filter(([method]) => method === 'session.events')).toHaveLength(1)
  vi.spyOn(hosts, 'hostStateNow').mockReturnValue({
    id: 'far', name: 'Studio Mac', own: false, link: { is: 'offline', since: null }
  })
  view.rerender(<Tail item={item('rose', 'offline')} visible onStatus={onStatus} />)
  expect(screen.getAllByText('Studio Mac is offline')).toHaveLength(1)
  expect(screen.getByText('rose message 2')).toBeTruthy()
  expect(view.container.querySelector('[data-surface-skeleton]')).toBeNull()
  view.rerender(<Tail item={item('rose')} visible={false} onStatus={onStatus} />)
  expect(onStatus).toHaveBeenLastCalledWith(undefined)
  expect(sessionStore.shownApart().size).toBe(0)
})

it('gives an offline host a line instead of endless bones even without a session', () => {
  const view = render(<Tail item={item('rose', 'stale')} visible onStatus={vi.fn()} />)
  expect(view.container.textContent).toBe('The computer is offline')
  expect(view.container.querySelector('[data-surface-skeleton]')).toBeNull()
})

it('keeps a session with the same id on a different host out of the panel', async () => {
  const request = await attach(['rose'], id => [message(id, 1)])
  render(<Tail item={item('rose', 'online', 'other')} visible onStatus={vi.fn()} />)
  expect(screen.getByText('Transcript unavailable')).toBeTruthy()
  expect(sessionStore.shownApart().size).toBe(0)
  expect(request.mock.calls.some(([method]) => method === 'session.events')).toBe(false)
})

it('uses the newest local post without a second read and clears it on release', async () => {
  const request = await attach(['ivy'], id => [post(id, 1), post(id, 2), message(id, 3)], 'local')
  const onStatus = vi.fn()
  const view = render(<Tail item={item('ivy', 'online', 'local')} visible onStatus={onStatus} />)
  await waitFor(() => expect(onStatus).toHaveBeenLastCalledWith('Step 2'))
  act(() => sessionStore.injectPush({ push: 'event', row: post('ivy', 4) }, 'local'))
  await waitFor(() => expect(onStatus).toHaveBeenLastCalledWith('Step 4'))
  expect(request.mock.calls.filter(([method]) => method === 'session.events')).toHaveLength(1)
  view.unmount()
  expect(onStatus).toHaveBeenLastCalledWith(undefined)
})

it('paints one tail for a push, with four composers mounted, without sending focus or changing any read mark', async () => {
  const ids = ['rose', 'ivy', 'mint', 'sage']
  const request = await attach(ids, id => [message(id, 1)])
  const marks = () => ids.map(id => sessionStore.metaOf(id)?.readAt)
  expect(marks()).toEqual([14, 14, 14, 14])
  // With a way to send, each of the four live panels holds its thread's own composer.
  const view = render(<SessionActionsContext.Provider value={{ onSubmit: vi.fn() } as never}>
    {ids.map(id => <Tail key={id} item={item(id)} visible onStatus={vi.fn()} />)}
  </SessionActionsContext.Provider>)
  await waitFor(() => expect(screen.getAllByText(/message 1/)).toHaveLength(4))
  expect(view.container.querySelectorAll('.ov-composer [data-composer-input]')).toHaveLength(4)
  expect([...sessionStore.shownApart()]).toEqual(ids)
  const before = devRenders.overviewTail
  act(() => sessionStore.injectPush({ push: 'event', row: message('mint', 2) }, 'far'))
  await screen.findByText('mint message 2')
  expect(devRenders.overviewTail - before).toBe(1)
  view.unmount()
  expect(sessionStore.shownApart().size).toBe(0)
  expect(marks()).toEqual([14, 14, 14, 14])
  expect(request.mock.calls.map(([method]) => method)).not.toContain('session.focus')
  expect(request.mock.calls.map(([method]) => method)).not.toContain('session.markRead')
})

it('fills the panel with all loaded blocks and pins the newest at the bottom', async () => {
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(2000)
  const height = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(2250)
  await attach(['fern'], id => Array.from({ length: 15 }, (_, i) => message(id, i + 1)))
  const view = render(<Tail item={item('fern')} visible onStatus={vi.fn()} />)
  await screen.findByText('fern message 15')
  const messages = screen.getAllByText(/^fern message /)
  expect(messages).toHaveLength(15)
  expect(messages.at(-1)?.textContent).toBe('fern message 15')
  const transcript = view.container.querySelector<HTMLElement>('.agent-transcript')!
  expect(transcript.closest('[inert]')).toBeTruthy()
  expect(transcript.hasAttribute('data-clipped')).toBe(true)
  // jsdom does not emit the scroll event after the transcript parks its last prompt.
  act(() => { transcript.dispatchEvent(new Event('scroll')) })
  expect(transcript.scrollTop).toBe(250)
  height.mockReturnValue(2450)
  act(() => { transcript.dispatchEvent(new Event('scroll')) })
  expect(transcript.scrollTop).toBe(450)
})

it('keeps a short reply at the top without a fade', async () => {
  await attach(['bay'], id => [message(id, 1)])
  const view = render(<Tail item={item('bay')} visible onStatus={vi.fn()} />)
  await screen.findByText('bay message 1')
  const transcript = view.container.querySelector<HTMLElement>('.agent-transcript')!
  expect(transcript.scrollTop).toBe(0)
  expect(transcript.hasAttribute('data-clipped')).toBe(false)
})

it('reads exactly one older page if the loaded text still fits, even across a hide and return', async () => {
  let count = 0
  const request = await attach(['bay'], id => [message(id, ++count === 1 ? 701 : 700)], 'remote', true)
  const panel = (visible: boolean) => <Tail item={item('bay')} visible={visible} onStatus={vi.fn()} />
  const view = render(panel(true))
  await screen.findByText('bay message 700')
  expect(screen.getByText('bay message 701')).toBeTruthy()
  view.rerender(panel(false))
  view.rerender(panel(true))
  const transcript = view.container.querySelector<HTMLElement>('.agent-transcript')!
  act(() => { transcript.dispatchEvent(new Event('scroll')) })
  await act(() => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))))
  const reads = request.mock.calls.filter(([method]) => method === 'session.events')
  expect(reads).toHaveLength(2)
  expect(reads[1][1]).toMatchObject({ beforeSeq: 701, tail: expect.any(Number) })
  expect(reads[1][1]).not.toHaveProperty('subscribe')
})

it('leaves older history alone when the loaded rows already overflow', async () => {
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(900)
  const request = await attach(['bay'], id => [message(id, 701)], 'remote', true)
  render(<Tail item={item('bay')} visible onStatus={vi.fn()} />)
  await screen.findByText('bay message 701')
  await act(() => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))))
  expect(request.mock.calls.filter(([method]) => method === 'session.events')).toHaveLength(1)
})

it('stops showing bones when the server confirms that the thread is empty', async () => {
  await attach(['empty'], () => [])
  const view = render(<Tail item={item('empty')} visible onStatus={vi.fn()} />)
  await waitFor(() => expect(sessionStore.get('empty')?.loaded).toBe(true))
  expect(view.container.querySelector('[data-surface-skeleton], .agent-transcript')).toBeNull()
})

it('keeps a post that arrived during the remote read, even after scrolling away and back', async () => {
  let answer!: (rows: EventRow[]) => void
  const pending = new Promise<EventRow[]>(resolve => { answer = resolve })
  const request = await attach(['fern'], () => pending)
  const onStatus = vi.fn()
  const tail = (visible: boolean) => <Tail item={item('fern')} visible={visible} onStatus={onStatus} />
  const view = render(tail(true))
  await waitFor(() => expect(request.mock.calls.some(([method]) => method === 'session.events')).toBe(true))
  act(() => sessionStore.injectPush({ push: 'event', row: post('fern', 3) }, 'far'))
  await act(async () => answer([message('fern', 1), post('fern', 2)]))
  await screen.findByText('fern message 1')
  expect(onStatus).toHaveBeenLastCalledWith('Step 3')
  view.rerender(tail(false))
  expect(onStatus).toHaveBeenLastCalledWith(undefined)
  view.rerender(tail(true))
  expect(onStatus).toHaveBeenLastCalledWith('Step 3')
  act(() => sessionStore.injectPush({ push: 'event', row: row('fern', 4, { type: 'status-update', line: '' }) }, 'far'))
  await waitFor(() => expect(onStatus).toHaveBeenLastCalledWith(undefined))
})

it('replaces the loading skeleton with a recovery line after a failed load', async () => {
  await attach(['fern'], async () => { throw new Error('Read failed') })
  const view = render(<Tail item={item('fern')} visible onStatus={vi.fn()} />)
  await screen.findByText(/Open the thread to retry/)
  expect(view.container.querySelector('[data-surface-skeleton]')).toBeNull()
})

it('falls back to the activity step when a post leaves the latest sixty events', async () => {
  const page = (id: string, count: number) => [post(id, 1), ...Array.from({ length: count }, (_, i) => message(id, i + 2))]
  await attach(['warm', 'active'], id => page(id, id === 'warm' ? 60 : 59))
  const warm = vi.fn()
  const active = vi.fn()
  const panels = (visible: boolean) => <>
    <Tail item={item('warm')} visible={visible} onStatus={warm} />
    <Tail item={item('active')} visible={visible} onStatus={active} />
  </>
  const view = render(panels(true))
  await screen.findByText('warm message 61')
  await waitFor(() => expect(active).toHaveBeenLastCalledWith('Step 1'))
  expect(warm).not.toHaveBeenCalledWith('Step 1')
  act(() => sessionStore.injectPush({ push: 'event', row: message('active', 61) }, 'far'))
  await waitFor(() => expect(active).toHaveBeenLastCalledWith(undefined))
  view.rerender(panels(false))
  view.rerender(panels(true))
  expect(active).toHaveBeenLastCalledWith(undefined)
})

it('shows one offline line in the panel and restores the activity step when the post clears', async () => {
  await attach(['bay'], id => [post(id, 1), message(id, 2)])
  const thread = item('bay')
  Object.assign(thread, {
    state: 'Running', group: 'Running', space: { name: 'Garden' }, pins: [], children: [], pending: []
  })
  Object.assign(thread.row, {
    title: 'Plant the bay', status: 'running', threadType: 'chat', provider: 'claude', latestStep: 'Review the site'
  })
  const props = { visible: true, now: 1000, open: vi.fn(), inspect: vi.fn() }
  const view = render(<Panel {...props} item={thread} />)
  await screen.findByText('bay message 2')
  expect(screen.getByText('Step 1')).toBeTruthy()
  expect(screen.queryByText('Review the site')).toBeNull()
  act(() => sessionStore.injectPush({ push: 'event', row: row('bay', 3, { type: 'status-update', line: '' }) }, 'far'))
  await screen.findByText('Review the site')
  view.rerender(<Panel {...props} item={{ ...thread, host: { state: 'offline' } }} />)
  expect(screen.getAllByText(/offline/i)).toHaveLength(1)
  expect(screen.getByText('bay message 2')).toBeTruthy()
  fireEvent.click(screen.getByLabelText('Preview Plant the bay'))
  expect(props.inspect).toHaveBeenCalledWith(thread.row.ref)
  expect(props.open).not.toHaveBeenCalled()
})

it('shows only saved blocks in panels waiting behind two Work docks', async () => {
  const ids = ['rose', 'ivy', 'mint', 'sage']
  const request = await attach(ids, id => [message(id, 701)], 'remote', true)
  await sessionStore.ensureLoaded('mint', 'test')
  request.mockClear()
  sessionStore.showApart('dock1', true)
  sessionStore.showApart('dock2', true)
  try {
    const view = render(<SessionActionsContext.Provider value={{ onSubmit: vi.fn() } as never}>
      {ids.map(id => <Tail item={item(id)} key={id} visible onStatus={vi.fn()} />)}
    </SessionActionsContext.Provider>)
    await screen.findByText('ivy message 701')
    // Only a live panel holds the thread's composer; a waiting one shows saved text alone.
    expect([...view.container.querySelectorAll('.ov-live')].map(live => !!live.querySelector('.ov-composer [data-composer-input]')))
      .toEqual([true, true, false, false])
    expect(screen.getByText('mint message 701')).toBeTruthy()
    expect(view.container.querySelectorAll('.ov-live')[3].textContent).toBe('')
    expect([...sessionStore.shownApart()]).toEqual(['dock1', 'dock2', 'rose', 'ivy'])
    await act(() => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))))
    expect(request.mock.calls.some(([, params]) => ['mint', 'sage'].includes(params?.sessionId ?? ''))).toBe(false)
    act(() => sessionStore.injectPush({ push: 'event', row: message('mint', 702) }, 'far'))
    expect(screen.queryByText('mint message 702')).toBeNull()
    act(() => sessionStore.showApart('dock2', false))
    await screen.findByText('mint message 702')
    view.unmount()
  } finally {
    act(() => sessionStore.showApart('dock1', false))
    act(() => sessionStore.showApart('dock2', false))
  }
})

it('defers ResizeObserver pinning to the next animation frame without triggering scroll-quiet', async () => {
  const callbacks: ResizeObserverCallback[] = []
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: ResizeObserverCallback) { callbacks.push(cb) }
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  const { installScrollActivity, QUIET_ATTR } = await import('../../../lib/scrollActivity')
  const stopScroll = installScrollActivity(document)
  try {
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400)
    const height = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(600)
    await attach(['pine'], id => [message(id, 1)])
    const view = render(<Tail item={item('pine')} visible onStatus={vi.fn()} />)
    await screen.findByText('pine message 1')
    const transcript = view.container.querySelector<HTMLElement>('.agent-transcript')!
    // Deliver the initial observation after AgentTranscript parks the prompt.
    act(() => { for (const cb of callbacks) cb([], {} as ResizeObserver) })
    await act(() => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))))
    expect(transcript.scrollTop).toBe(200)
    height.mockReturnValue(800)
    // ResizeObserver must not synchronously write scrollTop inside its delivery pass.
    act(() => { for (const cb of callbacks) cb([], {} as ResizeObserver) })
    expect(transcript.scrollTop).toBe(200)
    await act(() => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))))
    expect(transcript.scrollTop).toBe(400)
    // Programmatic pinning via restoreScrollTop must not arm data-scroll-quiet on the scroller.
    act(() => { transcript.dispatchEvent(new Event('scroll')) })
    expect(transcript.hasAttribute(QUIET_ATTR)).toBe(false)
    view.unmount()
  } finally {
    stopScroll()
  }
})
