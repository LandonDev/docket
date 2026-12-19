// @vitest-environment jsdom
import '../../../lib/tcserver/workspaces'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import * as asks from '../../../chrome/composerAsks'
import { borrowComposerDraft, registerDraftField, saveComposerDraft, takeComposerDraft } from '../../../lib/composerDrafts'
import { IS_MAC } from '../../../lib/platform'
import { chipPort } from '../../../lib/contextChips'
import { sessionStore } from '../../../lib/tcserver/store'
import { SessionActionsContext, type SessionActions } from '../../../surfaces/threadChat'
import { threadKey } from '../../navigation/routes'
import { useRowKeys } from '../useRowKeys'
import type { Item } from './model'
import { Reply, useReplyFocus } from './Reply'
import { peekKey } from './SideList'

const ids = ['seed-list', 'bed-plan', 'tool-shed', 'cold-frame']
const status: Record<string, string> = {}
const onSubmit = vi.fn<SessionActions['onSubmit']>()
const open = vi.fn()
const text = (segments: { text: string }[]) => ({ segments, attachments: [] })
const words = (value: string) => text(value ? [{ text: value }] : [])
// What a test turns on under a mounted field.
const panel = { live: true, host: 'online', away: undefined as string | undefined }

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  onSubmit.mockReset()
  open.mockReset()
  Object.assign(panel, { live: true, host: 'online', away: undefined })
  for (const id of ids) {
    takeComposerDraft(id)
    delete status[id]
  }
})

function item(id: string, state = panel.host): Item {
  const ref = { host: 'studio', sessionId: id }
  return { key: threadKey(ref), host: { state }, row: { ref, environmentId: 'studio', title: id } } as unknown as Item
}
function Cells({ order }: { order: string[] }) {
  useReplyFocus()
  const list = useRef<HTMLDivElement>(null)
  const keys = useRowKeys(list, '[data-overview-key]')
  return (
    <SessionActionsContext.Provider value={{ onSubmit } as unknown as SessionActions}>
      <div ref={list} {...keys}>
        {order.map(id => (
          <div className="ov-tile" key={id} data-thread={id}>
            <button className="ov-hit" data-overview-key={id} />
            <Reply item={item(id)} live={panel.live} away={panel.away} onOpen={open} />
          </div>
        ))}
      </div>
    </SessionActionsContext.Provider>
  )
}
// The thread's own composer, still mounted under Overview.
function parkedComposer(id: string, held = '') {
  const state = { kept: words(held) }
  const leave = registerDraftField(id, {
    hasChips: () => false,
    take: () => {
      const draft = state.kept
      state.kept = words('')
      return draft
    },
    restore: (draft => { state.kept = draft as never }) as never
  })
  return { state, leave }
}
function mount(first = ids.slice(0, 2), refusal: string | null = null) {
  vi.spyOn(sessionStore, 'metaOf').mockImplementation(
    id => ({ id, status: status[id] ?? 'done', provider: 'claude', environmentId: 'studio' }) as never
  )
  vi.spyOn(asks, 'useComposerAsks').mockReturnValue({ refusal, accessModes: [], mayCompact: true } as never)
  const view = render(<Cells order={first} />)
  const field = (id: string) => view.container.querySelector<HTMLTextAreaElement>(`[data-thread="${id}"] textarea`)
  const type = (id: string, value: string) => fireEvent.input(field(id)!, { target: { value } })
  const order = (next: string[]) => view.rerender(<Cells order={next} />)
  const line = (id: string) => view.container.querySelector<HTMLElement>(`[data-thread="${id}"] .ov-reply:not([hidden])`)
  // Space on a panel: the grid gives way to the side list and the peek's
  // composer mounts over the covered one. Escape: in one commit the peek's
  // composer saves in its layout cleanup, then the grid's fields mount, and
  // the covered composer's borrow is released after.
  function throughPeek(id: string, back: string[], edit?: string) {
    order([])
    const release = borrowComposerDraft(id)
    const taken = takeComposerDraft(id)
    registerDraftField(id, { hasChips: () => false, take: () => words(''), restore: () => {} })()
    const left = edit === undefined ? taken : words(edit)
    if (left) saveComposerDraft(id, left)
    order(back)
    release?.()
  }
  return { ...view, field, line, type, order, throughPeek }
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

it('keeps a draft with files or chips whole, behind one line that opens it', () => {
  const file = { id: 'a', name: 'plan.pdf' }
  const draft = { segments: [{ text: 'See the plan' }], attachments: [file] } as never
  saveComposerDraft('seed-list', draft)
  const view = mount()
  expect(view.field('seed-list')!.hidden).toBe(true)
  expect(view.field('bed-plan')!.hidden).toBe(false)
  fireEvent.click(view.getByRole('button', { name: 'Open draft' }))
  expect(open).toHaveBeenCalledWith({ host: 'studio', sessionId: 'seed-list' })
  // The peek's composer takes it whole; what it leaves is words alone.
  let release!: () => void
  act(() => { release = borrowComposerDraft('seed-list')! })
  expect(takeComposerDraft('seed-list')).toEqual(draft)
  saveComposerDraft('seed-list', words('See the plan'))
  act(() => release())
  expect(view.queryByRole('button', { name: 'Open draft' })).toBeNull()
  expect(view.field('seed-list')!.hidden).toBe(false)
  expect(view.field('seed-list')!.value).toBe('See the plan')
})

it('opens the draft whole once chips wait for the thread, and keeps the words typed', () => {
  const view = mount(ids.slice(0, 1))
  view.type('seed-list', 'With the chart')
  vi.spyOn(chipPort, 'get').mockReturnValue({ count: () => 1 } as never)
  view.order(ids.slice(0, 1))
  expect(view.field('seed-list')!.hidden).toBe(true)
  fireEvent.click(view.getByRole('button', { name: 'Open draft' }))
  expect(open).toHaveBeenCalledTimes(1)
  fireEvent.keyDown(view.field('seed-list')!, { key: 'Enter' })
  expect(onSubmit).not.toHaveBeenCalled()
  view.order([])
  expect(takeComposerDraft('seed-list')).toEqual(words('With the chart'))
})

it.each([
  { name: 'typed in the panel, the peek opened and closed', panel: 'Typed in the panel', want: 'Typed in the panel' },
  { name: 'typed in the panel, then in the peek', panel: 'Typed in the panel', peek: 'Typed in the panel, then the peek', want: 'Typed in the panel, then the peek' },
  { name: 'typed in the peek alone', peek: 'Typed in the peek', want: 'Typed in the peek' },
  { name: 'words cleared in the peek', panel: 'Typed in the panel', peek: '', want: '' },
  { name: 'nothing typed anywhere', want: '' },
  { name: 'words the thread held, the peek opened and closed', held: 'Typed in the thread', want: 'Typed in the thread' }
].flatMap(row => [{ ...row, parked: true }, ...('held' in row ? [] : [{ ...row, parked: false }])]))(
  'keeps his words through a peek over the panel: $name (composer under Overview: $parked)',
  ({ panel: typed, peek, held, want, parked }) => {
    const under = parked ? parkedComposer('seed-list', held) : null
    const view = mount(['seed-list', 'bed-plan'])
    if (typed) view.type('seed-list', typed)
    // The grid comes back in another order, then re-forms again.
    view.throughPeek('seed-list', ['bed-plan', 'seed-list'], peek)
    const back = view.field('seed-list')!
    expect(back.value).toBe(want)
    view.order(['seed-list', 'tool-shed', 'bed-plan'])
    expect(view.field('seed-list')).toBe(back)
    const where = {
      field: back.value, other: view.field('bed-plan')!.value, under: under?.state.kept, store: takeComposerDraft('seed-list')
    }
    under?.leave()
    expect(where).toEqual({ field: want, other: '', under: under ? words('') : undefined, store: undefined })
    // A second peek loses nothing either.
    view.throughPeek('seed-list', ['seed-list'])
    expect(view.field('seed-list')!.value).toBe(want)
  }
)

it('hands his words to the full thread opened from the panel, and takes them back', () => {
  const under = parkedComposer('seed-list')
  const view = mount(['seed-list', 'bed-plan'])
  view.type('seed-list', 'Typed in the panel')
  // Overview closes over the thread: its own composer has the words.
  view.order([])
  expect(under.state.kept).toEqual(words('Typed in the panel'))
  expect(takeComposerDraft('seed-list')).toBeUndefined()
  under.state.kept = words('Typed in the panel, then the thread')
  // Overview opens again, in another order, and re-forms.
  view.order(['bed-plan', 'seed-list'])
  view.order(['seed-list', 'bed-plan'])
  expect(view.field('seed-list')!.value).toBe('Typed in the panel, then the thread')
  expect(view.field('bed-plan')!.value).toBe('')
  expect(under.state.kept).toEqual(words(''))
  under.leave()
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

const blocks: [string, string, (view: ReturnType<typeof mount>) => void][] = [
  ['its computer leaves', 'Studio is offline', () => Object.assign(panel, { host: 'offline', away: 'Studio is offline' })],
  ['its computer refuses sends', 'Open it on Studio to write', () =>
    vi.spyOn(asks, 'useComposerAsks').mockReturnValue({ refusal: 'Open it on Studio to write', accessModes: [], mayCompact: true } as never)],
  ['the thread is archived', 'Archived', () =>
    vi.spyOn(sessionStore, 'metaOf').mockImplementation(id => ({ id, status: 'done', provider: 'claude', archived: true }) as never)]
]

it.each(blocks)('shows no field when %s', (_name, _why, block) => {
  const view = mount(ids.slice(0, 1))
  block(view)
  view.order(ids.slice(0, 1))
  expect(view.line('seed-list')).toBeNull()
})

it.each(blocks)('keeps a field that holds words when %s, read-only, with the reason', (_name, why, block) => {
  const view = mount(ids.slice(0, 1))
  const el = view.field('seed-list')!
  view.type('seed-list', 'Half a thought')
  act(() => el.focus())
  block(view)
  view.order(ids.slice(0, 1))
  expect(view.field('seed-list')).toBe(el)
  expect(view.line('seed-list')).not.toBeNull()
  expect(el.value).toBe('Half a thought')
  expect(el.readOnly).toBe(true)
  expect(document.activeElement).toBe(el)
  expect(view.getByRole('status').textContent).toBe(why)
  fireEvent.keyDown(el, { key: 'Enter' })
  expect(onSubmit).not.toHaveBeenCalled()
  view.unmount()
  expect(takeComposerDraft('seed-list')).toEqual(words('Half a thought'))
})

it('keeps a field that holds words when the panel loses its live transcript, and hides an empty one', () => {
  const view = mount()
  view.type('seed-list', 'Still mine')
  panel.live = false
  view.order(ids.slice(0, 2))
  expect(view.line('bed-plan')).toBeNull()
  expect(view.line('seed-list')).not.toBeNull()
  fireEvent.keyDown(view.field('seed-list')!, { key: 'Enter' })
  expect(onSubmit).toHaveBeenCalledWith('seed-list', 'Still mine', [], { intent: 'send' })
})

it('shows no field without a way to send', () => {
  const view = render(<Reply item={item('seed-list')} live onOpen={open} />)
  expect(view.container.querySelector('textarea')).toBeNull()
})

it('moves through four panels by keys: into the second field, out by Escape, then the arrows', () => {
  const view = mount(ids)
  const hit = (id: string) => view.container.querySelector<HTMLElement>(`[data-thread="${id}"] .ov-hit`)!
  act(() => hit('bed-plan').focus())
  // Tab is the browser's: the field follows its panel's button in the document.
  expect(fireEvent.keyDown(hit('bed-plan'), { key: 'Tab' })).toBe(true)
  const el = view.field('bed-plan')!
  expect(hit('bed-plan').compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(hit('tool-shed').compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
  act(() => el.focus())
  view.type('bed-plan', 'Second panel')
  for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End']) fireEvent.keyDown(el, { key })
  expect(document.activeElement).toBe(el)
  fireEvent.keyDown(el, { key: 'Escape' })
  expect(document.activeElement).toBe(hit('bed-plan'))
  fireEvent.keyDown(hit('bed-plan'), { key: 'ArrowDown' })
  expect(document.activeElement).toBe(hit('tool-shed'))
  fireEvent.keyDown(hit('tool-shed'), { key: 'ArrowDown' })
  expect(document.activeElement).toBe(hit('cold-frame'))
  fireEvent.keyDown(hit('cold-frame'), { key: 'Home' })
  expect(document.activeElement).toBe(hit('seed-list'))
  expect(onSubmit).not.toHaveBeenCalled()
  expect(ids.map(id => view.field(id)!.value)).toEqual(['', 'Second panel', '', ''])
})
