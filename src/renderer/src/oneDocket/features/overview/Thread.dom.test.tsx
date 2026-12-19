// @vitest-environment jsdom
import '../../../lib/tcserver/workspaces'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { tooltipChunk, warmTooltips } from '../../../components/ui/tooltip'
import { registry } from '../../../lib/connection'
import { sessionStore } from '../../../lib/tcserver/store'
import type { Item } from './model'
import { previewKeyDown, Thread, Timing } from './Thread'

it('previews Space once and leaves chords and composition alone', () => {
  const preview = vi.fn()
  const view = render(<button onKeyDown={event => previewKeyDown(event, preview)}>Report</button>)
  const row = view.getByRole('button')
  for (const modifiers of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { isComposing: true }]) {
    expect(fireEvent.keyDown(row, { key: ' ', ...modifiers })).toBe(true)
  }
  expect(fireEvent.keyDown(row, { key: 'Enter' })).toBe(true)
  expect(fireEvent.keyDown(row, { key: ' ', repeat: true })).toBe(false)
  expect(preview).not.toHaveBeenCalled()
  expect(fireEvent.keyDown(row, { key: ' ' })).toBe(false)
  expect(fireEvent.keyDown(row, { key: ' ', shiftKey: true })).toBe(false)
  expect(preview).toHaveBeenCalledTimes(2)
  view.unmount()
})

it('leaves the Needs you label to the group, and keeps the reason in Inspector', () => {
  const item = {
    row: { status: 'done', heldNeed: '2 mails to send' }, host: { state: 'online' }, held: 2, state: 'Needs you', group: 'Needs you'
  } as Item
  const view = render(<Timing item={item} now={0} grouped />)
  expect(view.container.textContent).toBe('2 mails to send')
  view.rerender(<Timing item={item} now={0} />)
  expect(view.container.textContent).toContain('Needs you')
  expect(view.container.textContent).toContain('2 mails to send')
  view.unmount()
})

it("says what a thread's agent waits on him for, before any held send, without Needs you twice under the group", () => {
  const item = {
    row: { status: 'running', askNeed: 'An agent has a question', heldNeed: '1 mail to send', latestStep: 'Reading the brief' },
    host: { state: 'online' }, state: 'Needs you', group: 'Needs you'
  } as Item
  const view = render(<Timing item={item} now={0} grouped />)
  expect(view.container.textContent).toBe('An agent has a question')
  view.rerender(<Timing item={item} now={0} />)
  expect(view.container.textContent).toContain('Needs you')
  expect(view.container.textContent).toContain('An agent has a question')
  expect(view.container.textContent).not.toContain('1 mail to send')
  view.unmount()
})

it('keeps the forecast together and puts the progress track across the row', () => {
  const item = {
    key: 'work', state: 'Running', pins: [], space: { name: 'Home' }, host: { state: 'online' }, project: 'Garden',
    row: { status: 'running', title: 'Check work', activeElapsed: 1577000, forecast: { at: 60000 }, estimatedPercent: 47 }
  } as unknown as Item
  const props = { now: 0, scale: 60, active: false, visible: true, open: vi.fn(), preview: vi.fn() }
  const view = render(<Thread item={item} view="Workspaces" {...props} />)
  const row = view.container.querySelector('.ov-row')!
  expect(row.querySelector('.ov-time strong')?.textContent).toBe('47%')
  expect(row.querySelector('.ov-duration')).toBeNull()
  expect(row.querySelector<HTMLElement>(':scope > .ov-progress > span')?.style.width).toBe('47%')
  const result = 'All the labels read cleanly. '.repeat(5).trim()
  view.rerender(<Thread item={{...item, state: 'Finished', row: {...item.row, status: 'done', latestStep: result, forecast: undefined}}} view="Catch-up" {...props} />)
  expect(row.querySelector('.ov-detail')?.textContent).toBe(result)
  expect(row.querySelector('.ov-progress')).toBeNull()
  view.unmount()
})

it('keeps the full model name on the mark when the column hides the label', async () => {
  await act(async () => {
    await tooltipChunk.load()
    warmTooltips()
  })
  const item = {
    key: 'review', state: 'Running', pins: [], host: { state: 'online' },
    row: { status: 'running', title: 'Review completed work', provider: 'claude', model: 'claude-opus-5-5' }
  } as unknown as Item
  const props = { now: 0, scale: 60, active: false, visible: true, open: vi.fn(), preview: vi.fn() }
  const view = render(<Thread item={item} view="Workspaces" {...props} />)
  try {
    const mark = view.container.querySelector<HTMLElement>('.ov-model [data-model]')!
    const label = mark.querySelector<HTMLElement>('[data-model-name]')!
    expect(label.textContent).toBe('Opus 5.5')
    label.style.display = 'none'
    fireEvent.pointerEnter(mark)
    fireEvent.mouseEnter(mark)
    fireEvent.focus(mark)
    await waitFor(() => expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toBe('Claude Opus 5.5'))
  } finally {
    view.unmount()
  }
})

it('names the workspace then the project under the title, and the project alone under a workspace heading', () => {
  const item = {
    key: 'work', state: 'Running', pins: [], space: { name: 'Home' }, host: { state: 'online' }, project: 'Garden',
    row: { status: 'running', title: 'Check work' }
  } as unknown as Item
  const props = { now: 0, scale: 60, active: false, visible: true, open: vi.fn(), preview: vi.fn() }
  const view = render(<Thread item={item} view="Inspector" {...props} />)
  const row = view.container.querySelector('.ov-row')!
  const place = row.querySelector('.ov-space')!
  expect(row.querySelector('.ov-title')!.nextElementSibling).toBe(place)
  expect(place.querySelector('svg')).not.toBeNull()
  expect(place.textContent).toBe('Home/Garden')
  view.rerender(<Thread item={item} view="Workspaces" {...props} />)
  const grouped = row.querySelector('.ov-space')!
  expect(grouped.textContent).toBe('Garden')
  expect(grouped.querySelector('svg')).toBeNull()
  expect(row.querySelector('.ov-detail')).toBeNull()
  view.rerender(<Thread item={{ ...item, project: undefined }} view="Workspaces" {...props} />)
  expect(row.querySelector('.ov-space')).toBeNull()
  view.rerender(<Thread item={{ ...item, master: 'Ship it' }} view="Workspaces" {...props} />)
  expect(row.querySelector('.ov-detail')?.textContent).toBe('Ship it')
  view.unmount()
})

it('puts a repo’s mark before the project word of the place line, and none on a thread of the tab’s own project', () => {
  const mark = { kind: 'code', key: 'code:wl_a', label: 'Garden', copies: [], leader: { id: 'a' } } as unknown as Item['mark']
  const item = {
    key: 'work', state: 'Finished', pins: [], space: { name: 'Home' }, host: { state: 'online' }, project: 'Garden', mark,
    row: { status: 'done', title: 'Check work' }
  } as unknown as Item
  const props = { now: 0, scale: 60, active: false, visible: true, open: vi.fn(), preview: vi.fn() }
  const view = render(<Thread item={item} view="Workspaces" {...props} />)
  const word = view.container.querySelector('.ov-space .ov-project')!
  expect(word.previousElementSibling?.matches('[data-project-mark]')).toBe(true)
  view.rerender(<Thread item={{ ...item, mark: undefined }} view="Workspaces" {...props} />)
  expect(view.container.querySelector('[data-project-mark]')).toBeNull()
  view.unmount()
})

it('stands Clear beside a row that needs him, apart from the row that opens it, and on no other row', () => {
  const holds = vi.spyOn(registry, 'holds').mockReturnValue(true)
  const where = vi.spyOn(sessionStore, 'environmentOf').mockReturnValue('box')
  const ref = { host: 'box', sessionId: 'ask' }
  const item = {
    key: 'ask', state: 'Needs you', pins: [], children: [], space: { name: 'Home' }, host: { state: 'online' },
    row: { ref, status: 'waiting', title: 'Ask', needsYou: true, clear: [{ ref, own: 'waiting' }] }
  } as unknown as Item
  const props = { now: 0, scale: 60, active: false, visible: true, open: vi.fn(), preview: vi.fn() }
  const view = render(<Thread item={item} view="Inspector" {...props} />)
  try {
    const clear = view.getByRole('button', { name: 'Clear Needs you for Ask' })
    // A sibling of the row's button, never inside it: a press on one is not a press on the other.
    expect(clear.closest('.ov-row')).toBeNull()
    expect(clear.closest('.ov-main')?.querySelector('.ov-row')).not.toBeNull()
    view.rerender(<Thread item={{ ...item, state: 'Waiting' }} view="Inspector" {...props} />)
    expect(view.queryByRole('button', { name: /^Clear Needs you/ })).toBeNull()
    holds.mockReturnValue(false)
    view.rerender(<Thread item={{ ...item }} view="Inspector" {...props} />)
    expect(view.queryByRole('button', { name: /^Clear Needs you/ })).toBeNull()
    expect(props.open).not.toHaveBeenCalled()
  } finally {
    view.unmount()
    holds.mockRestore()
    where.mockRestore()
  }
})
