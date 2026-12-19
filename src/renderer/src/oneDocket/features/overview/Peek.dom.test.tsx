// @vitest-environment jsdom
import '../../../lib/tcserver/workspaces'
import { afterEach, expect, it, vi } from 'vitest'
import { keepPlace, neighbour, peekKey, usePeekPress, SideList, usePeekList } from './SideList'

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { registry } from '../../../lib/connection'
import { Composer } from '../../../chrome/Composer'
import { draftField, saveComposerDraft, takeComposerDraft } from '../../../lib/composerDrafts'
import { newSession } from '../../../lib/session'
import * as marks from '../../../lib/sessionSeen'
import * as jumps from '../../../lib/transcriptJump'
import { transcriptTailCache } from '../../../lib/tcserver/tailCache'
import { sessionStore } from '../../../lib/tcserver/store'
import { SessionActionsContext, type SessionActions } from '../../../surfaces/threadChat'
import { useRef, useState } from 'react'
import type { FramePorts, ThreadRef } from '../../ports'
import type { ResultsSnapshot } from '../results/entry'
import type { Item } from './model'
import { Peek } from './Peek'
import { threadKey } from '../../navigation/routes'

it.each([
  [' ', 'peek', 'close', null],
  ['Enter', 'open', 'open', null],
  ['Escape', null, 'close', 'focus'],
  ['Tab', null, null, null],
  ...['Home', 'End', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].map(key => [key, 'move', 'follow', null])
])('routes %s by focus and leaves editing to the composer', (key, list, side, peek) => {
  expect(peekKey(key!, 'list', true)).toBe(list)
  expect(peekKey(key!, 'side', true)).toBe(side)
  expect(peekKey(key!, 'peek', true)).toBe(peek)
  if (key === 'ArrowLeft' || key === 'ArrowRight') expect(peekKey(key, 'list', false)).toBeNull()
})

const ref = { host: 'studio', sessionId: 'proof-sheet' }
const host = { host: ref.host, environmentId: ref.host, name: 'Studio', state: 'online', asOf: 1000 } as const
const row = { ref, environmentId: ref.host, title: 'Proof sheet', updatedAt: 1000, threadType: 'chat', status: 'done' }
const pin = { ref: { ...ref, seq: 21 }, ts: 42000, available: true }
const item = { key: threadKey(ref), row, host, children: [], pending: [], space: { key: 'chats', name: 'Chats' }, pins: [pin], unread: true, state: 'Finished' } as unknown as Item
const results = { version: 1, hosts: [{ ...host, writable: true, revision: 7 }], changes: [], pins: [pin] } satisfies ResultsSnapshot

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  takeComposerDraft(ref.sessionId)
})

function mount(props: Partial<React.ComponentProps<typeof Peek>> = {}, loaded = false) {
  const save = vi.fn().mockResolvedValue('applied')
  const ports = { results: { set: save } } as unknown as FramePorts
  const open = vi.fn(), close = vi.fn(), gone = vi.fn(), focusRow = vi.fn(), onSubmit = vi.fn()
  const request = vi.fn().mockResolvedValue({ rows: [
    { sessionId: ref.sessionId, seq: 29, event: { type: 'assistant-text', text: 'Printed' } },
    { sessionId: ref.sessionId, seq: 30, event: { type: 'assistant-text', delta: true, text: 'more' } },
    { sessionId: ref.sessionId, seq: 31, event: { type: 'turn-complete' } }
  ] })
  const link = { request }
  vi.spyOn(marks, 'markSessionsSeen').mockImplementation(() => {})
  vi.spyOn(sessionStore, 'linkFor').mockReturnValue(link as never)
  vi.spyOn(sessionStore, 'ensureLoaded').mockResolvedValue(undefined)
  const hold = vi.spyOn(sessionStore, 'showApart').mockImplementation(() => {})
  const meta = vi.spyOn(sessionStore, 'metaOf').mockReturnValue({ ...row, id: ref.sessionId } as never)
  const session = { ...newSession(ref.host), id: ref.sessionId, loaded: true,
    blocks: [{ id: 'note', role: 'assistant' as const, text: 'The proof is ready.', seq: 57 }] }
  if (loaded) vi.spyOn(sessionStore, 'get').mockImplementation(id => id === ref.sessionId ? session : undefined)
  const actions = { onSubmit } as unknown as SessionActions
  function scene(next: typeof props) {
    return <SessionActionsContext.Provider value={actions}>
      <Peek pointer={false} {...{ ports, open, close, gone, focusRow, item, results }} {...props} {...next} />
    </SessionActionsContext.Provider>
  }
  const view = render(scene({}))
  return { ...view, session, refresh: (next: typeof props) => view.rerender(scene(next)), save, open, close, gone, focusRow, request, meta, hold, onSubmit }
}

async function menu() {
  const trigger = screen.getByRole('button', { name: 'Review later' })
  fireEvent.click(trigger)
  return screen.findByRole('menu')
}

it('pins only the durable event and marks read only on request', async () => {
  const { request, save, hold, unmount } = mount({ item: { ...item, pins: [] } })
  const owner = hold.mock.calls[0]?.[2]
  expect(typeof owner).toBe('symbol')
  expect(hold).toHaveBeenCalledWith(ref.sessionId, true, owner)
  const saveLatest = await screen.findByRole('button', { name: 'Review later' })
  expect(request).toHaveBeenCalledWith('session.events', { sessionId: ref.sessionId, afterSeq: 0, tail: 8 }, { retry: false })
  await act(async () => fireEvent.click(saveLatest))
  expect(save).toHaveBeenCalledWith({ ...ref, seq: 29 }, true, 7, expect.any(String))
  expect(marks.markSessionsSeen).not.toHaveBeenCalled()
  fireEvent.click(screen.getByLabelText('Mark read'))
  expect(marks.markSessionsSeen).toHaveBeenCalledWith([ref.sessionId], 1000)
  unmount()
  expect(hold).toHaveBeenLastCalledWith(ref.sessionId, false, owner)
})

it('reads the unread threads a master holds with it, by the newest time, and none of another computer', () => {
  const child = (sessionId: string, updatedAt: number, unread: boolean, at = ref.host, children: Item[] = []) =>
    ({ key: threadKey({ host: at, sessionId }), row: { ...row, ref: { host: at, sessionId }, updatedAt }, unread, children }) as unknown as Item
  const children = [
    child('late', 1400, true),
    child('read', 1900, false),
    child('far', 2000, true, 'elsewhere'),
    child('sub', 900, true, ref.host, [child('inner', 1600, true)])
  ]
  mount({ item: { ...item, pins: [], children } })
  fireEvent.click(screen.getByLabelText('Mark read'))
  expect(marks.markSessionsSeen).toHaveBeenCalledWith([ref.sessionId, 'late', 'sub', 'inner'], 1600)
})

it('rejects a stale owner before marking or offering a result', async () => {
  const { meta, save, refresh } = mount({ item: { ...item, pins: [], state: 'Running' } })
  meta.mockReturnValue({ ...row, environmentId: 'elsewhere' } as never)
  refresh({ item: { ...item, pins: [] } })
  fireEvent.click(screen.getByLabelText('Mark read'))
  expect(screen.getByText(/This thread changed/)).toBeTruthy()
  expect(screen.queryByLabelText('Review later')).toBeNull()
  expect(marks.markSessionsSeen).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
})

it('lists saved times, keeps unavailable results disabled and opens the chosen event', async () => {
  const { open } = mount({ item: { ...item, pins: [pin, { ...pin, ref: { ...ref, seq: 2 }, ts: 0, available: false }] } })
  const list = await menu()
  expect(list.querySelector('time')?.dateTime).toBe(new Date(pin.ts).toISOString())
  expect(screen.getByText(/Unavailable result/).hasAttribute('data-disabled')).toBe(true)
  fireEvent.click(screen.getByText(/Saved result/))
  expect(open).toHaveBeenCalledWith(21)
})

it.each(['conflict', 'unavailable', 'rejection'])('allows retry after a pin %s', async error => {
  const { save } = mount()
  if (error === 'rejection') save.mockRejectedValueOnce(new Error('offline'))
  else save.mockResolvedValueOnce(error)
  await menu()
  fireEvent.click(screen.getByText('Remove'))
  const message = error === 'conflict' ? /Saved results changed/ : /Check the connection and retry/
  expect(await screen.findByText(message)).toBeTruthy()
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  await menu()
  await act(async () => fireEvent.click(screen.getByText('Remove')))
  expect(save).toHaveBeenLastCalledWith(pin.ref, false, 7, expect.any(String))
  expect(save.mock.calls[1][3]).not.toBe(save.mock.calls[0][3])
  expect(screen.queryByText(message)).toBeNull()
  expect(marks.markSessionsSeen).not.toHaveBeenCalled()
})

it('shows a pending child without allocating a session or composer', () => {
  const { hold } = mount({ item: undefined, queued: { ref, title: 'Print', status: 'queued' } })
  expect(screen.getByText('Print')).toBeTruthy()
  expect(screen.getByText('Queued')).toBeTruthy()
  expect(hold).not.toHaveBeenCalled()
  expect(document.querySelector('[data-composer-input]')).toBeNull()
})

it('moves on if a known session disappears, but keeps the header while loading', () => {
  const { meta, refresh, gone } = mount({ results: undefined })
  expect(screen.getByRole('heading').textContent).toContain('Proof sheet')
  expect(gone).not.toHaveBeenCalled()
  meta.mockReturnValue(null)
  refresh({ gone: () => gone() })
  expect(gone).toHaveBeenCalledOnce()
})

it('keeps the shared draft through finish, offline and Escape from the composer', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
  vi.spyOn(registry, 'statusOf').mockReturnValue({ ...registry.statusOf(ref.host), transport: 'open' })
  const draft = { segments: [{ text: 'Use matte paper' }], attachments: [] }
  saveComposerDraft(ref.sessionId, draft)
  const { refresh, focusRow, close, unmount } = mount({ item: { ...item, state: 'Running' }, results: undefined }, true)
  const field = document.querySelector<HTMLElement>('[data-composer-input]')!
  expect(field.textContent).toBe('Use matte paper')
  expect(document.activeElement).not.toBe(field)
  act(() => field.focus())
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(focusRow).toHaveBeenCalledOnce()
  expect(close).not.toHaveBeenCalled()
  refresh({ item })
  expect(document.querySelector('[data-composer-input]')).toBe(field)
  await waitFor(() => expect(document.querySelector('.agent-transcript')?.textContent).toContain('The proof is ready.'))
  refresh({ item: { ...item, host: { ...host, state: 'offline' } } })
  expect(screen.getByText(/Studio is offline/)).toBeTruthy()
  expect(document.querySelector('.agent-transcript')?.textContent).toContain('The proof is ready.')
  expect(field.closest('[inert]')).toBeTruthy()
  unmount()
  expect(takeComposerDraft(ref.sessionId)).toEqual(draft)
})

it('lets the isolated test thread’s own composer submit without opening or marking it', async () => {
  vi.spyOn(registry, 'statusOf').mockReturnValue({ ...registry.statusOf(ref.host), transport: 'open' })
  saveComposerDraft(ref.sessionId, { segments: [{ text: 'Use matte paper' }], attachments: [] })
  const { open, close, onSubmit } = mount({ results: undefined }, true)
  const field = document.querySelector<HTMLElement>('[data-composer-input]')!
  await act(async () => fireEvent.keyDown(field, { key: 'Enter' }))
  expect(onSubmit).toHaveBeenCalledWith(ref.sessionId, 'Use matte paper', [], expect.any(Object))
  expect(open).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  expect(marks.markSessionsSeen).not.toHaveBeenCalled()
})

it('keeps a thread in place when it stops matching and uses its old neighbours on deletion', () => {
  const another = (sessionId: string) => ({ ...item, row: { ...item.row, ref: { ...ref, sessionId } } })
  const before = another('before'), after = another('after'), newest = another('new')
  const place = { row: item, order: [before, item, after].map(i => threadKey(i.row.ref)), index: 1 }
  expect(keepPlace([newest, after, before], place, item)).toEqual([newest, item, after, before])
  expect(keepPlace([item, before, after], place, item)).toEqual([before, item, after])
  expect(neighbour(place, [newest, before, after])).toBe(after)
  expect(neighbour(place, [newest, before])).toBe(before)
  expect(neighbour(place, [item])).toBeUndefined()
})

it('slides once on a pointer press and closes at once by key', () => {
  const { refresh, close } = mount({ pointer: true, results: undefined })
  expect(screen.getByRole('complementary').hasAttribute('data-slide')).toBe(true)
  refresh({ pointer: false })
  expect(screen.getByRole('complementary').hasAttribute('data-slide')).toBe(false)
  fireEvent.click(screen.getByLabelText('Close peek'))
  expect(close).toHaveBeenCalledOnce()
})

it('opens the original result when a double-click lands on the newly mounted chat', () => {
  const open = vi.fn(), send = vi.fn()
  function Layout({ current }: { current: string | null }) {
    const press = usePeekPress(current, open)
    return <div {...press.handlers}>{current ? <button onClick={send}>Send</button> :
      <button data-overview-key="one">First</button>}</div>
  }
  const view = render(<Layout current={null} />)
  fireEvent.click(screen.getByText('First'), { detail: 1 })
  expect(open).not.toHaveBeenCalled()
  view.rerender(<Layout current="one" />)
  fireEvent.mouseDown(screen.getByText('Send'), { detail: 2 })
  fireEvent.click(screen.getByText('Send'), { detail: 2 })
  expect(open).toHaveBeenCalledWith('one')
  expect(send).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Send'), { detail: 1 })
  expect(send).toHaveBeenCalledOnce()
})

function copy(title: string): Item {
  const next = { ...ref, sessionId: title }
  return { ...item, key: threadKey(next), row: { ...item.row, ref: next, title }, pins: [] }
}

function listHarness() {
  const open = vi.fn()
  const start = [copy('First'), copy('Second'), copy('Third')]
  function Layout({ rows, all = rows }: { rows: Item[]; all?: Item[] }) {
    const [previewed, preview] = useState<ThreadRef | null>(null)
    const list = useRef<HTMLDivElement>(null)
    const ports = { previewed, preview } as FramePorts
    const peek = usePeekList({ ports, list, rows, all, visible: true, tiled: true, open })
    const selected = peek.current
    return <div {...peek.handlers}>
      <div ref={list} tabIndex={-1} data-testid="list" onKeyDownCapture={peek.onKeyDown}>
        <SideList rows={peek.side} current={peek.key ?? ''} now={1000} inspect={peek.inspect} />
      </div>
      {selected && 'row' in selected && <Peek item={selected} pointer={peek.slide} ports={ports}
        gone={peek.gone} focusRow={peek.focusRow} open={() => open(selected)} close={peek.close} />}
    </div>
  }
  const view = render(<Layout rows={start} />)
  const list = screen.getByTestId('list')
  const button = (name: string) => Array.from(list.querySelectorAll('button')).find(b => b.textContent?.includes(name))!
  const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key })
  return { list, start, button, open, press, update: (rows: Item[], all = rows) => view.rerender(<Layout {...{ rows, all }} />) }
}

it('follows arrows in the side list, opens with Enter and restores the current row on Escape', () => {
  const { list, button, press, open, start } = listHarness()
  list.scrollTop = 77
  act(() => button('Second').focus())
  press(' ')
  expect(document.activeElement).toBe(button('Second'))
  expect(screen.getByRole('heading').textContent).toContain('Second')
  for (const [key, title] of [['ArrowUp','First'], ['End','Third'], ['ArrowLeft','Second'], ['ArrowRight','Third'], ['Home','First'], ['ArrowDown','Second']]) {
    press(key)
    expect(document.activeElement).toBe(button(title))
    expect(screen.getByRole('heading').textContent).toContain(title)
  }
  list.scrollTop = 240
  press('End')
  press('Enter')
  expect(open).toHaveBeenCalledWith(start[2])
  act(() => screen.getByLabelText('Close peek').focus())
  press('Escape')
  expect(document.activeElement).toBe(button('Third'))
  press('Escape')
  expect(screen.queryByRole('complementary')).toBeNull()
  expect(document.activeElement).toBe(button('Third'))
  expect(list.scrollTop).toBe(77)
})

it('holds the filtered thread until moving and falls forward, back, then to the empty list on deletion', () => {
  const { list, button, start, update, press } = listHarness()
  const [first, second, third] = start
  fireEvent.click(button('Second'), { detail: 1 })
  expect(screen.getByRole('complementary').hasAttribute('data-slide')).toBe(true)
  update([first, third], [first, { ...second, state: 'Finished', unread: false }, third])
  expect(document.activeElement).toBe(button('Second'))
  press('ArrowDown')
  expect(button('Second')).toBeUndefined()
  expect(document.activeElement).toBe(button('Third'))
  update(start)
  fireEvent.click(button('Second'))
  update([first, third])
  expect(document.activeElement).toBe(button('Third'))
  update([first])
  expect(document.activeElement).toBe(button('First'))
  update([])
  expect(document.activeElement).toBe(list)
  expect(screen.queryByRole('complementary')).toBeNull()
})

it('returns edits to a composer already mounted under Overview', () => {
  const noop = vi.fn()
  const file = { id: 'proof', name: 'proof.pdf', mimeType: 'application/pdf', kind: 'file' as const, size: 10 }
  saveComposerDraft(ref.sessionId, { segments: [{ text: 'First draft' }], attachments: [file] })
  const parked = render(
    <Composer sessionId={ref.sessionId} focused={false} harness="claude" model="claude-opus-5-5"
      runtimeMode="supervised" cwd="/work" executionCwd="/work" onFocus={noop} onCwdChange={noop}
      onModelChange={noop} onRuntimeModeChange={noop} onSubmit={noop} />
  )
  const input = parked.container.querySelector<HTMLElement>('[data-composer-input]')!
  const owner = draftField(ref.sessionId)
  expect(owner).toBeTruthy()
  const { container, unmount } = mount({ results: undefined }, true)
  const field = container.querySelector<HTMLElement>('[data-composer-input]')!
  expect(field.textContent).toBe('First draft')
  expect(draftField(ref.sessionId)?.hasChips()).toBe(true)
  expect(owner?.hasChips()).toBe(false)
  expect(input.textContent).toBe('')
  field.textContent = 'Changed draft'
  fireEvent.input(field)
  unmount()
  expect(draftField(ref.sessionId)).toBe(owner)
  expect(input.textContent).toBe('Changed draft')
  parked.unmount()
  expect(takeComposerDraft(ref.sessionId)).toEqual({ segments: [{ text: 'Changed draft' }], attachments: [file] })
})

it('requests the saved event once and leaves no pending jump after closing', () => {
  const jump = vi.spyOn(jumps, 'requestTranscriptJump')
  const { refresh, unmount } = mount({ anchor: 21, results: undefined }, true)
  expect(jump).toHaveBeenCalledWith(ref.sessionId, 21)
  refresh({ item: { ...item, unread: false } })
  expect(jump).toHaveBeenCalledOnce()
  unmount()
  expect(jumps.pendingTranscriptJump(ref.sessionId)).toBeNull()
})

it('holds an archived result without reintroducing it after close', () => {
  const { start, button, press, update } = listHarness()
  const archived = start[1]
  const meta = { ...archived.row, id: archived.row.ref.sessionId, archived: true }
  vi.spyOn(sessionStore, 'metaOf').mockImplementation(id => id === archived.row.ref.sessionId ?
    meta as never : null)
  vi.spyOn(sessionStore, 'ensureLoaded').mockResolvedValue(undefined)
  fireEvent.click(button('Second'))
  update([start[0], start[2]])
  expect(document.activeElement).toBe(button('Second'))
  expect(screen.getByRole('heading').textContent).toContain('Second')
  press(' ')
  expect(screen.queryByRole('complementary')).toBeNull()
  expect(button('Second')).toBeUndefined()
})

it('keeps a thread that left the list in Peek until he closes it, and adds no row for it after', () => {
  const { start, press, button, update, list } = listHarness()
  fireEvent.click(button('Second'))
  const all = start.map((thread, i) => i === 1 ? { ...thread, unread: false } : thread)
  // Read, it leaves the list the page draws; the peek holds it until he moves on.
  update(all.filter(thread => thread.unread), all)
  expect(button('Second')).toBe(document.activeElement)
  expect(list.querySelectorAll('button')).toHaveLength(3)
  press('Escape')
  expect(button('Second')).toBeUndefined()
  expect(list.querySelectorAll('button')).toHaveLength(2)
})

it('fades only an inert copy on pointer dismissal and releases it when motion ends', () => {
  const animation = {} as Animation
  const animate = vi.fn(() => animation)
  const { close } = mount({ pointer: true })
  const pane = screen.getByLabelText('Thread peek')
  pane.animate = animate
  const parent = pane.parentElement!
  const nativeClone = pane.cloneNode.bind(pane)
  vi.spyOn(pane, 'cloneNode').mockImplementation(deep => Object.assign(nativeClone(deep), { animate }))
  fireEvent.click(screen.getByLabelText('Close peek'), { detail: 1 })
  expect(close).toHaveBeenCalledOnce()
  expect(parent.querySelector<HTMLElement>('.ov-peek-exit')?.inert).toBe(true)
  expect(animate.mock.calls[0]).toEqual([[{ opacity: expect.any(String) }, { opacity: 0 }], expect.any(Object)])
  animation.onfinish?.call(animation, {} as AnimationPlaybackEvent)
  expect(parent.querySelector('.ov-peek-exit')).toBeNull()
})

it('stops at the list when every session is gone before activity catches up', () => {
  const { button, list } = listHarness()
  vi.spyOn(sessionStore, 'metaOf').mockReturnValue({ ...row, environmentId: 'other' } as never)
  fireEvent.click(button('Second'))
  expect(screen.queryByLabelText('Thread peek')).toBeNull()
  expect(document.activeElement).toBe(list)
})

it.each([644000, undefined])('shows the reason a master has no finish only once with elapsed %s', activeElapsed => {
  const master: Item = { ...item, state: 'Running', row: {
    ...item.row, isMaster: true, status: 'running', activeElapsed,
    heldBy: { title: 'Proofs', why: 'no-time', more: 0 }
  } }
  render(<SideList rows={[master]} current={master.key} now={1000} inspect={vi.fn()} />)
  const summary = screen.getByRole('button').textContent!
  expect(summary).toContain('No finish yet: Proofs has no estimate')
  expect(summary.match(/no estimate/gi)).toHaveLength(1)
  if (activeElapsed) expect(summary).toContain('10m 44s')
})

it('marks the current owner’s timestamp even when the row lags and pin writes are unavailable', () => {
  const readOnly = { ...results, hosts: [{ ...results.hosts[0], writable: false }] }
  const { meta, request, refresh } = mount({ results: readOnly }, true)
  meta.mockReturnValue({ ...row, id: ref.sessionId, updatedAt: 9999 } as never)
  fireEvent.click(screen.getByLabelText('Mark read'))
  expect(marks.markSessionsSeen).toHaveBeenCalledWith([ref.sessionId], 9999)
  expect(request).not.toHaveBeenCalled()
  refresh({ item: { ...item, host: { ...host, state: 'offline' } } })
  expect(screen.queryByLabelText('Mark read')).toBeNull()
})

it('pins the latest loaded reply without another event read', async () => {
  const { request, save } = mount({ item: { ...item, pins: [] } }, true)
  await act(async () => fireEvent.click(screen.getByLabelText('Review later')))
  expect(save).toHaveBeenCalledWith({ ...ref, seq: 57 }, true, 7, expect.any(String))
  expect(request).not.toHaveBeenCalled()
})

it('uses the cached completion when a loaded turn has no final text', async () => {
  vi.spyOn(transcriptTailCache, 'getSync').mockReturnValue({ rows: [
    { sessionId: ref.sessionId, seq: 59, event: { type: 'turn-complete' } }
  ] } as never)
  const { request, save, session, refresh } = mount({ item: { ...item, pins: [] } }, true)
  session.blocks = []
  refresh({ item: { ...item, pins: [], unread: false } })
  await act(async () => fireEvent.click(screen.getByLabelText('Review later')))
  expect(save).toHaveBeenCalledWith({ ...ref, seq: 59 }, true, 7, expect.any(String))
  expect(request).not.toHaveBeenCalled()
})

it.each([true, false])('restores the starting offset only if the last peeked row fits there (%s)', visible => {
  const { list, button, press } = listHarness()
  list.scrollTop = 100
  fireEvent.click(button('First'))
  press('End')
  const row = button('Third')
  const nearest = vi.fn()
  row.scrollIntoView = nearest
  list.scrollTop = 250
  vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 60, 320, 300))
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, visible ? 100 : 260, 320, 40))
  press('Escape')
  expect(document.activeElement).toBe(row)
  if (visible) {
    expect(list.scrollTop).toBe(100)
    expect(nearest).not.toHaveBeenCalled()
  } else {
    expect(list.scrollTop).toBe(250)
    expect(nearest).toHaveBeenCalledWith({ block: 'nearest' })
  }
})

it('says Clear Needs you in words in the head of a thread that needs him, and sends the need without marking it read', async () => {
  const need = { ...item, state: 'Needs you', row: { ...row, status: 'waiting', needsYou: true, clear: [{ ref, own: 'waiting' }] } } as unknown as Item
  vi.spyOn(registry, 'holds').mockReturnValue(true)
  vi.spyOn(sessionStore, 'environmentOf').mockReturnValue(ref.host)
  const ask = vi.fn(async () => ({}))
  vi.spyOn(registry, 'link').mockReturnValue({ request: ask } as never)
  const { refresh, open, close } = mount()
  expect(screen.queryByRole('button', { name: /^Clear Needs you/ })).toBeNull()
  refresh({ item: need })
  const clear = screen.getByRole('button', { name: 'Clear Needs you for Proof sheet' })
  expect(clear.textContent).toBe('Clear Needs you')
  fireEvent.click(clear)
  await vi.waitFor(() => expect(ask).toHaveBeenCalledOnce())
  expect(ask).toHaveBeenCalledWith('session.clearNeed', { items: [{ sessionId: ref.sessionId, own: 'waiting' }] }, { retry: false })
  expect(marks.markSessionsSeen).not.toHaveBeenCalled()
  expect(open).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
})
