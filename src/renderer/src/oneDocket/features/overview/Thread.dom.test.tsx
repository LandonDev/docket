// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { previewKeyDown } from './Thread'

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
