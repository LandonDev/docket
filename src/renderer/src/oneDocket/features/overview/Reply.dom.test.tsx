// @vitest-environment jsdom
import '../../../lib/tcserver/workspaces'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as asks from '../../../chrome/composerAsks'
import { borrowComposerDraft, registerDraftField, saveComposerDraft, takeComposerDraft } from '../../../lib/composerDrafts'
import { IS_MAC } from '../../../lib/platform'
import { chipPort } from '../../../lib/contextChips'
import { sessionStore } from '../../../lib/tcserver/store'
import { SessionActionsContext, type SessionActions } from '../../../surfaces/threadChat'
import { threadKey } from '../../navigation/routes'
import type { Item } from './model'
import { Reply, useReplyFocus } from './Reply'
import { peekKey } from './SideList'

const ids = ['seed-list', 'bed-plan', 'tool-shed']
const status: Record<string, string> = {}
const onSubmit = vi.fn<SessionActions['onSubmit']>()
const text = (segments: { text: string }[]) => ({ segments, attachments: [] })

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  onSubmit.mockReset()
  for (const id of ids) {
    takeComposerDraft(id)
    delete status[id]
  }
})

function item(id: string, state = 'online'): Item {
  const ref = { host: 'studio', sessionId: id }
  return { key: threadKey(ref), host: { state }, row: { ref, environmentId: 'studio', title: id } } as unknown as Item
}
function Cells({ order }: { order: string[] }) {
  useReplyFocus()
  return (
    <SessionActionsContext.Provider value={{ onSubmit } as unknown as SessionActions}>
      {order.map(id => (
        <div className="ov-tile" key={id} data-thread={id}>
          <button className="ov-hit" data-overview-key={id} />
          <Reply item={item(id)} />
        </div>
      ))}
    </SessionActionsContext.Provider>
  )
}
function mount(order = ids.slice(0, 2), refusal: string | null = null) {
  vi.spyOn(sessionStore, 'metaOf').mockImplementation(
    id => ({ id, status: status[id] ?? 'done', provider: 'claude', environmentId: 'studio' }) as never
  )
  vi.spyOn(asks, 'useComposerAsks').mockReturnValue({ refusal, accessModes: [], mayCompact: true } as never)
  const view = render(<Cells order={order} />)
  const field = (id: string) => view.container.querySelector<HTMLTextAreaElement>(`[data-thread="${id}"] textarea`)
  const type = (id: string, value: string) => fireEvent.input(field(id)!, { target: { value } })
  return { ...view, field, type, order: (next: string[]) => view.rerender(<Cells order={next} />) }
}

it('keeps each field with its thread when the grid re-forms, and gives the caret back', () => {
  const view = mount()
  view.type('seed-list', 'Sow the peas first')
  view.type('bed-plan', 'Move the beans')
  const el = view.field('bed-plan')!
  act(() => el.focus())
  // A re-form moves the cell in the document, which drops the caret.
  const cell = el.closest('.ov-tile')!
  const parent = cell.parentNode!
  parent.removeChild(cell)
  expect(document.activeElement).toBe(document.body)
  parent.insertBefore(cell, parent.firstChild)
  view.order(['bed-plan', 'seed-list'])
  expect(view.field('bed-plan')).toBe(el)
  expect(document.activeElement).toBe(el)
  expect(el.value).toBe('Move the beans')
  expect(view.field('seed-list')!.value).toBe('Sow the peas first')

  fireEvent.keyDown(el, { key: 'Enter' })
  expect(onSubmit).toHaveBeenCalledTimes(1)
  expect(onSubmit).toHaveBeenCalledWith('bed-plan', 'Move the beans', [], { intent: 'send' })
  expect(el.value).toBe('')
  expect(view.field('seed-list')!.value).toBe('Sow the peas first')
})

it('saves the words of a panel that leaves while he types, and sends nothing', () => {
  const view = mount()
  view.type('bed-plan', 'Half written')
  act(() => view.field('bed-plan')!.focus())
  view.order(['seed-list', 'tool-shed'])
  expect(onSubmit).not.toHaveBeenCalled()
  expect(view.field('seed-list')!.value).toBe('')
  expect(view.field('tool-shed')!.value).toBe('')
  // The caret does not land in another thread's field.
  expect(document.activeElement).toBe(document.body)
  fireEvent.keyDown(document.body, { key: 'Enter' })
  expect(onSubmit).not.toHaveBeenCalled()
  expect(takeComposerDraft('bed-plan')).toEqual(text([{ text: 'Half written' }]))
  // Back in a panel, the thread has its words again.
  saveComposerDraft('bed-plan', text([{ text: 'Half written' }]))
  view.order(['seed-list', 'bed-plan'])
  expect(view.field('bed-plan')!.value).toBe('Half written')
})

it('shares the one draft with the peek and the full thread', () => {
  saveComposerDraft('seed-list', text([{ text: 'From the thread' }]))
  const view = mount()
  expect(view.field('seed-list')!.value).toBe('From the thread')
  expect(takeComposerDraft('seed-list')).toBeUndefined()
  view.type('seed-list', 'From the thread, then the panel')
  // A composer that opens over the panel borrows the field's words…
  let release!: () => void
  act(() => { release = borrowComposerDraft('seed-list') })
  expect(view.field('seed-list')!.value).toBe('')
  expect(takeComposerDraft('seed-list')).toEqual(text([{ text: 'From the thread, then the panel' }]))
  // …and gives back what he left there.
  saveComposerDraft('seed-list', text([{ text: 'Edited in the peek' }]))
  act(() => release())
  expect(view.field('seed-list')!.value).toBe('Edited in the peek')
})

it('leaves a draft with files or chips whole for the thread own composer', () => {
  const file = { id: 'a', name: 'plan.pdf' }
  const draft = { segments: [{ text: 'See the plan' }], attachments: [file] } as never
  saveComposerDraft('seed-list', draft)
  const view = mount()
  expect(view.field('seed-list')).toBeNull()
  expect(view.field('bed-plan')).not.toBeNull()
  view.unmount()
  expect(takeComposerDraft('seed-list')).toEqual(draft)
})

it('borrows from the thread own composer kept under Overview, and hands the words on', () => {
  // The full thread's composer, still mounted, holds the draft.
  let kept: ReturnType<typeof text> | undefined = text([{ text: 'Typed in the thread' }])
  const restore = vi.fn((draft: ReturnType<typeof text>) => { kept = draft })
  const leave = registerDraftField('seed-list', {
    hasChips: () => false,
    take: () => {
      const draft = kept ?? text([])
      kept = undefined
      return draft
    },
    restore: restore as never
  })
  const view = mount()
  expect(kept).toBeUndefined()
  expect(view.field('seed-list')!.value).toBe('Typed in the thread')
  view.type('seed-list', 'Typed in the thread and the panel')
  // The panel goes (the peek or the thread opens): its words are the
  // composer's again before anything else can borrow them.
  view.order(['bed-plan'])
  expect(kept).toEqual(text([{ text: 'Typed in the thread and the panel' }]))
  expect(takeComposerDraft('seed-list')).toBeUndefined()
  // An empty field clears nothing.
  view.order(['bed-plan', 'seed-list'])
  view.type('seed-list', '')
  saveComposerDraft('seed-list', text([{ text: 'Given meanwhile' }]))
  view.order(['bed-plan'])
  expect(kept).toEqual(text([{ text: 'Given meanwhile' }]))
  leave()
})

it('queues or steers while the thread runs, as the composer does', () => {
  status['seed-list'] = 'running'
  const view = mount()
  view.type('seed-list', 'Also the carrots')
  fireEvent.keyDown(view.field('seed-list')!, { key: 'Enter', shiftKey: true })
  expect(onSubmit).not.toHaveBeenCalled()
  fireEvent.keyDown(view.field('seed-list')!, { key: 'Enter' })
  const plain = onSubmit.mock.calls[0][3]?.intent
  expect(['queue', 'steer']).toContain(plain)
  view.type('seed-list', 'And the leeks')
  fireEvent.keyDown(view.field('seed-list')!, { key: 'Enter', metaKey: IS_MAC, ctrlKey: !IS_MAC })
  const other = onSubmit.mock.calls[1][3]?.intent
  expect(['queue', 'steer']).toContain(other)
  expect(other).not.toBe(plain)
})

it('keeps his words and says why when the send is refused', () => {
  onSubmit.mockReturnValue('Studio is read-only')
  const view = mount()
  view.type('seed-list', 'Water at dusk')
  fireEvent.keyDown(view.field('seed-list')!, { key: 'Enter' })
  expect(view.field('seed-list')!.value).toBe('Water at dusk')
  expect(view.getByRole('status').textContent).toBe('Not sent: Studio is read-only')
  view.type('seed-list', 'Water at dusk.')
  expect(view.queryByRole('status')).toBeNull()
})

it('owns its keys: Overview hears none, and Escape returns to the panel', () => {
  const view = mount()
  const el = view.field('seed-list')!
  const heard = vi.fn()
  view.container.addEventListener('keydown', event => {
    // Overview's handlers act on a row or a tile's button alone.
    const target = event.target as HTMLElement
    if (target.closest('[data-overview-key], .ov-hit')) heard(event.key)
  })
  act(() => el.focus())
  for (const key of [' ', 'ArrowDown', 'ArrowUp', 'Enter']) fireEvent.keyDown(el, { key })
  expect(heard).not.toHaveBeenCalled()
  expect(onSubmit).not.toHaveBeenCalled()
  expect(peekKey(' ', 'peek', true)).toBeNull()
  fireEvent.keyDown(el, { key: 'Escape' })
  expect(document.activeElement).toBe(el.closest('.ov-tile')!.querySelector('.ov-hit'))
})

it.each([
  ['a computer that is offline', () => render(<Reply item={item('seed-list', 'offline')} />)],
  ['a computer that refuses sends', () => mount(ids.slice(0, 1), 'Open it on Studio to write')],
  ['a thread that is archived', () => {
    const view = mount(ids.slice(0, 1))
    vi.spyOn(sessionStore, 'metaOf').mockImplementation(id => ({ id, status: 'done', provider: 'claude', archived: true }) as never)
    view.order(ids.slice(0, 1))
    return view
  }],
  ['a thread with context chips', () => {
    vi.spyOn(chipPort, 'get').mockReturnValue({ count: () => 1 } as never)
    return mount(ids.slice(0, 1))
  }]
])('shows no way to send on %s', (_name, show) => {
  const view = show()
  expect(view.container.querySelector('textarea')).toBeNull()
  expect(view.container.querySelector('button:not(.ov-hit)')).toBeNull()
})
