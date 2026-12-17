// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { Item } from './model'
import { previewKeyDown, Timing } from './Thread'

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
