// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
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
    row: { status: 'done' }, host: { state: 'online' }, held: 2, state: 'Needs you', group: 'Needs you'
  } as Item
  const view = render(<Timing item={item} now={0} grouped />)
  expect(view.container.textContent).toBe('2 items in Outbox')
  view.rerender(<Timing item={item} now={0} />)
  expect(view.container.textContent).toContain('Needs you')
  expect(view.container.textContent).toContain('2 items in Outbox')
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
  expect(row.querySelector('.ov-detail')?.textContent).toBe('Garden')
  const result = 'All the labels read cleanly. '.repeat(5).trim()
  view.rerender(<Thread item={{...item, state: 'Finished', row: {...item.row, status: 'done', latestStep: result, forecast: undefined}}} view="Catch-up" {...props} />)
  expect(row.querySelector('.ov-detail')?.textContent).toBe(result)
  expect(row.querySelector('.ov-progress')).toBeNull()
  view.unmount()
})
