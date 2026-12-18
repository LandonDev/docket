// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { initial } from '../overview/model'
import { openFromOverview, overviewPosition } from '../overview/navigation'
import type { FramePorts } from '../../ports'
import { ReturnControls } from './entry'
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
  expect(prev.getAttribute('aria-disabled')).toBe('true')
  expect(prev.tabIndex).toBe(next.tabIndex)
  expect(button.classList.contains('mr-2')).toBe(true)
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

it('retains source order, computer and event until a new native pane commits', () => {
  const first = { thread: { host: 'mac', sessionId: 'same' }, target: { host: 'mac', workspaceId: 'job' }, anchor: 41 }
  const second = { thread: { host: 'box', sessionId: 'same' }, target: { host: 'box', workspaceId: 'repo' }, anchor: 29 }
  const position = {
    view: 'Inspector' as const,
    criteria: initial,
    scale: 30,
    expanded: [],
    collapsed: [],
    index: 0,
    order: [first, second],
    offset: 340,
    scroll: 2300
  }
  const navigate = vi.fn()
  const route = (item: typeof first) => ({ version: 2 as const, kind: 'thread' as const, ...item })
  const ports = {
    navigate,
    getRoute: () => route(first),
    interest: vi.fn(),
    back: vi.fn()
  } as unknown as FramePorts
  openFromOverview(ports, position)
  const { rerender } = render(<ReturnControls ports={ports} />)
  fireEvent.click(screen.getByLabelText('Next result'))
  expect(navigate).toHaveBeenLastCalledWith(route(second), 'replace')
  expect(overviewPosition(ports)?.index).toBe(0)
  rerender(<ReturnControls ports={{ ...ports, getRoute: () => route(second) }} />)
  expect(overviewPosition(ports)?.index).toBe(1)
  fireEvent.click(screen.getByLabelText('Previous result'))
  expect(navigate).toHaveBeenLastCalledWith(route(first), 'replace')
  expect(overviewPosition({ ...ports, interest: vi.fn() })).toBeUndefined()
})

it.each(['late mount', 'pointerdown', 'keydown'])('respects composer focus after %s', async (reason) => {
  render(<><ReturnBar back={vi.fn()} open={vi.fn()} /><input data-composer-input="" /></>)
  const field = screen.getByRole('textbox')
  if (reason === 'pointerdown') fireEvent.pointerDown(field)
  if (reason === 'keydown') fireEvent.keyDown(document.activeElement!, { key: 'Tab' })
  field.focus()
  await Promise.resolve()
  expect(document.activeElement).toBe(reason === 'late mount' ? screen.getByLabelText('Back to Overview') : field)
})

it('shows the open thread and its full rank at the end of a loaded page', () => {
  const open = vi.fn()
  const identity = { title: 'Review schedule', space: 'Planning', host: 'Studio', environmentId: 'studio',
    isMaster: false, threadType: 'chat' as const, provider: 'codex' as const, model: 'gpt-5' }
  render(<ReturnBar back={vi.fn()} open={open} sequence={{
    order: [{ thread: { host: 'studio', sessionId: 'last' } }], index: 0,
    identities: [identity], ranks: [137], total: 420
  }} />)
  expect(screen.getByText('Review schedule')).toBeTruthy()
  expect(screen.queryByText('Planning')).toBeNull()
  expect(screen.getByRole('group').querySelector('[data-model]')).toBeNull()
  expect(screen.queryByText('Studio')).toBeNull()
  expect(screen.getByRole('status').textContent).toBe('137 of 420')
  expect(screen.getByRole('status').style.minWidth).toBe('calc(6ch + var(--ov-between, 4ch))')
  const next = screen.getByLabelText('Next result')
  expect(next.getAttribute('aria-disabled')).toBe('true')
  expect(next.getAttribute('aria-description')).toBe('More results are in Overview')
  fireEvent.click(next)
  expect(open).not.toHaveBeenCalled()
})
