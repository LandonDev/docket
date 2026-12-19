// @vitest-environment jsdom
import '../../../lib/tcserver/workspaces'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Composer } from '../../../chrome/Composer'
import { registry } from '../../../lib/connection'
import { draftField, saveComposerDraft, takeComposerDraft } from '../../../lib/composerDrafts'
import { IS_MAC } from '../../../lib/platform'
import { newSession } from '../../../lib/session'
import * as marks from '../../../lib/sessionSeen'
import { sessionStore } from '../../../lib/tcserver/store'
import { SessionActionsContext, type SessionActions } from '../../../surfaces/threadChat'
import { PanelComposer } from './Composer'

const host = 'studio'
const ids = ['seed-list', 'bed-plan']
const status: Record<string, string> = {}
const onSubmit = vi.fn<SessionActions['onSubmit']>()
const onStop = vi.fn()
const words = (text: string) => ({ segments: [{ text }], attachments: [] })

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  onSubmit.mockReset()
  onStop.mockReset()
  for (const id of ids) {
    takeComposerDraft(id)
    delete status[id]
  }
})

function mount(shown = ids, offline = false) {
  vi.spyOn(registry, 'statusOf').mockReturnValue({ ...registry.statusOf(host), transport: 'open' })
  vi.spyOn(marks, 'markSessionsSeen').mockImplementation(() => {})
  vi.spyOn(sessionStore, 'ensureLoaded').mockResolvedValue(undefined)
  const sessions = new Map(ids.map(id => [id, {
    ...newSession(host), id, loaded: true, status: status[id] ?? 'done', busy: status[id] === 'running',
    blocks: [{ id: 'note', role: 'assistant' as const, text: 'The beds are dug.', seq: 9 }]
  }]))
  vi.spyOn(sessionStore, 'get').mockImplementation(id => sessions.get(id) as never)
  vi.spyOn(sessionStore, 'metaOf').mockImplementation(id =>
    ({ id, status: status[id] ?? 'done', provider: 'claude', environmentId: host, title: id }) as never)
  const actions = { onSubmit, onStop } as unknown as SessionActions
  const scene = (list: string[], away = offline) => (
    <SessionActionsContext.Provider value={actions}>
      {list.map(id => <div key={id} data-thread={id}><PanelComposer id={id} environmentId={host} offline={away} /></div>)}
    </SessionActionsContext.Provider>
  )
  const view = render(scene(shown))
  const field = (id: string) => view.container.querySelector<HTMLElement>(`[data-thread="${id}"] [data-composer-input]`)
  function type(id: string, text: string) {
    const el = field(id)!
    el.textContent = text
    fireEvent.input(el)
  }
  return { ...view, field, type, show: (list: string[], away = offline) => view.rerender(scene(list, away)) }
}

it('is the thread’s own composer: files, the model and access, and it sends his words to its thread alone', async () => {
  saveComposerDraft('seed-list', words('Sow the peas first'))
  const view = mount()
  const cell = view.container.querySelector<HTMLElement>('[data-thread="seed-list"]')!
  // The full bar, not a one-line field: the + menu for files, the row of model and access under the box.
  expect(cell.querySelector('[aria-label="Add"]')).toBeTruthy()
  expect(cell.querySelector('[data-intent]')?.getAttribute('data-intent')).toBe('send')
  const names = [...cell.querySelectorAll('button')].map(b => b.getAttribute('aria-label') ?? '')
  expect(names.some(name => name.includes('effort'))).toBe(true)
  expect(names.some(name => name.startsWith('Permission mode'))).toBe(true)
  expect(view.field('seed-list')!.textContent).toBe('Sow the peas first')
  expect(view.field('bed-plan')!.textContent).toBe('')
  await act(async () => fireEvent.keyDown(view.field('seed-list')!, { key: 'Enter' }))
  expect(onSubmit).toHaveBeenCalledOnce()
  expect(onSubmit).toHaveBeenCalledWith('seed-list', 'Sow the peas first', [], expect.objectContaining({ intent: 'send' }))
  expect(marks.markSessionsSeen).not.toHaveBeenCalled()
})

it('steers or queues while the thread’s turn runs, as its own page does', async () => {
  status['bed-plan'] = 'running'
  const view = mount()
  // With no words the bar's one button stops the turn.
  expect(view.container.querySelector('[data-thread="bed-plan"] [data-intent]')?.getAttribute('data-intent')).toBe('pause')
  view.type('bed-plan', 'Leave room for the beans')
  await act(async () => fireEvent.keyDown(view.field('bed-plan')!, { key: 'Enter' }))
  const first = onSubmit.mock.calls[0]![3] as { intent: string }
  expect(['steer', 'queue']).toContain(first.intent)
  view.type('bed-plan', 'And the squash')
  await act(async () => fireEvent.keyDown(view.field('bed-plan')!, { key: 'Enter', [IS_MAC ? 'metaKey' : 'ctrlKey']: true }))
  const second = onSubmit.mock.calls[1]![3] as { intent: string }
  // ⌘Enter is the other mid-turn act.
  expect(['steer', 'queue']).toContain(second.intent)
  expect(second.intent).not.toBe(first.intent)
  expect(onSubmit.mock.calls.every(call => call[0] === 'bed-plan')).toBe(true)
})

it('keeps each draft with its thread when a panel leaves, and takes it back when the panel returns', () => {
  const view = mount()
  view.type('seed-list', 'Sow the peas first')
  view.type('bed-plan', 'Move the beans')
  // The panel gives way (a pick took its live slot): its words go to the store, under its thread alone.
  view.show(['bed-plan'])
  expect(view.field('bed-plan')!.textContent).toBe('Move the beans')
  view.show(ids)
  expect(view.field('seed-list')!.textContent).toBe('Sow the peas first')
  expect(view.field('bed-plan')!.textContent).toBe('Move the beans')
  view.unmount()
  expect(takeComposerDraft('seed-list')).toEqual(words('Sow the peas first'))
  expect(takeComposerDraft('bed-plan')).toEqual(words('Move the beans'))
  expect(onSubmit).not.toHaveBeenCalled()
})

it('shows the words the peek or the thread’s page saved, and hands its own back to them', () => {
  // The 536 fault: a draft saved by a peek never reached the panel that came back.
  saveComposerDraft('seed-list', words('Typed in the peek'))
  const view = mount(['seed-list'])
  expect(view.field('seed-list')!.textContent).toBe('Typed in the peek')
  view.type('seed-list', 'Typed in the panel')
  view.unmount()
  expect(takeComposerDraft('seed-list')).toEqual(words('Typed in the panel'))
})

it('borrows the words of the thread’s own composer kept under Overview, and returns the edits to it', () => {
  const noop = vi.fn()
  saveComposerDraft('seed-list', words('First draft'))
  const parked = render(
    <Composer sessionId="seed-list" focused={false} harness="claude" model="claude-opus-5-5"
      runtimeMode="supervised" cwd="/work" executionCwd="/work" onFocus={noop} onCwdChange={noop}
      onModelChange={noop} onRuntimeModeChange={noop} onSubmit={noop} />
  )
  const input = parked.container.querySelector<HTMLElement>('[data-composer-input]')!
  const owner = draftField('seed-list')
  const view = mount(['seed-list'])
  expect(view.field('seed-list')!.textContent).toBe('First draft')
  expect(input.textContent).toBe('')
  view.type('seed-list', 'Changed draft')
  view.unmount()
  expect(draftField('seed-list')).toBe(owner)
  expect(input.textContent).toBe('Changed draft')
  parked.unmount()
})

it('takes nothing while the thread’s computer is out of reach, and keeps his words', () => {
  const view = mount(['seed-list'])
  view.type('seed-list', 'Sow the peas first')
  view.show(['seed-list'], true)
  expect(view.field('seed-list')!.closest('[inert]')).toBeTruthy()
  expect(view.field('seed-list')!.textContent).toBe('Sow the peas first')
})

it('draws no composer for a thread this window has not loaded', () => {
  vi.spyOn(sessionStore, 'ensureLoaded').mockResolvedValue(undefined)
  vi.spyOn(sessionStore, 'get').mockReturnValue(undefined)
  render(
    <SessionActionsContext.Provider value={{ onSubmit } as unknown as SessionActions}>
      <PanelComposer id="seed-list" environmentId={host} offline={false} />
    </SessionActionsContext.Provider>
  )
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(document.querySelector('[data-composer-input]')).toBeNull()
})
