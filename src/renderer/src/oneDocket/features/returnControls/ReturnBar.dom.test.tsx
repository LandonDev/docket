// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ReturnBar } from './ReturnBar'

afterEach(cleanup)

it('focuses Back on entry and keeps the same control while stepping through the captured results', () => {
  const back = vi.fn()
  const open = vi.fn()
  const order = [
    { thread: { host: 'box', sessionId: 'first' }, anchor: 17 },
    { thread: { host: 'mac', sessionId: 'second' }, anchor: 29 }
  ]
  const bar = (index: number) => <ReturnBar {...{ back, open }} sequence={{ order, index }} />
  const { rerender } = render(bar(0))
  const button = screen.getByLabelText('Back to Overview')
  expect(document.activeElement).toBe(button)
  const prev = screen.getByLabelText('Previous result')
  const next = screen.getByLabelText('Next result')
  fireEvent.click(prev)
  expect(open).not.toHaveBeenCalled()
  next.focus()
  fireEvent.click(next)
  expect(open).toHaveBeenCalledWith(order[1])
  rerender(bar(1))
  expect(document.activeElement).toBe(next)
  expect(screen.getByRole('status').textContent).toBe('2 of 2')
  fireEvent.click(next)
  expect(open).toHaveBeenCalledTimes(1)
  fireEvent.click(prev)
  expect(open).toHaveBeenLastCalledWith(order[0])
  fireEvent.click(button)
  expect(back).toHaveBeenCalledOnce()
})
