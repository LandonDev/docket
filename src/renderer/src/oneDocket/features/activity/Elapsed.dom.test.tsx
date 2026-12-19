// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PaneVisibilityContext } from '../../../hooks/paneVisibility'
import { devRenders } from '../../../lib/devRenders'
import { clockForTest } from '../../../lib/turnClock'
import { Elapsed } from './Elapsed'

// jsdom has no IntersectionObserver: one the test drives.
let report: ((entries: IntersectionObserverEntry[]) => void) | undefined
class Watcher {
  constructor(cb: (entries: IntersectionObserverEntry[]) => void) {
    report = cb
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}
const hidden = { value: false }
Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden.value })
const start = Date.UTC(2026, 0, 1, 12)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(start)
  vi.stubGlobal('IntersectionObserver', Watcher)
  hidden.value = false
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const running = { activeSince: start - 67_000, activeElapsed: null }
const second = () => act(() => void vi.advanceTimersByTime(1000))

it('moves a running time every second on one shared timer and stops it with the last row', () => {
  const view = render(
    <>
      <Elapsed row={running} />
      <Elapsed row={{ activeSince: start - 5000, activeElapsed: null }} />
    </>
  )
  expect(clockForTest.listeners()).toBe(2)
  expect(vi.getTimerCount()).toBe(1)
  const seen = [view.container.textContent]
  for (let i = 0; i < 3; i++) {
    second()
    seen.push(view.container.textContent)
  }
  expect(seen).toEqual(['1m 7s5s', '1m 8s6s', '1m 9s7s', '1m 10s8s'])
  expect(vi.getTimerCount()).toBe(1)
  view.unmount()
  expect(clockForTest.listeners()).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
})

it('reads no clock for a span that stands still, and draws nothing with no time', () => {
  const view = render(<Elapsed row={{ activeSince: null, activeElapsed: 644_000 }} />)
  const before = devRenders.activityElapsed
  expect(view.container.textContent).toBe('10m 44s')
  expect(clockForTest.listeners() + clockForTest.slowListeners()).toBe(0)
  second()
  expect(devRenders.activityElapsed).toBe(before)
  view.rerender(<Elapsed row={{ activeSince: null, activeElapsed: null }} />)
  expect(view.container.innerHTML).toBe('')
})

it('rests the second hand while the time cannot be seen and keeps its text on the half-minute hand', () => {
  const view = render(<Elapsed row={running} />)
  const span = view.container.querySelector('span')!
  const hands = () => [clockForTest.listeners(), clockForTest.slowListeners()]
  expect(hands()).toEqual([1, 0])
  act(() => report?.([{ target: span, isIntersecting: false } as unknown as IntersectionObserverEntry]))
  expect(hands()).toEqual([0, 1])
  expect(view.container.textContent).toBe('1m 7s')
  act(() => report?.([{ target: span, isIntersecting: true } as unknown as IntersectionObserverEntry]))
  expect(hands()).toEqual([1, 0])
  act(() => {
    hidden.value = true
    document.dispatchEvent(new Event('visibilitychange'))
  })
  // A hidden window moves no hand, and the text it holds is a true time, never a zero.
  expect(hands()).toEqual([0, 0])
  expect(vi.getTimerCount()).toBe(0)
  expect(view.container.textContent).toBe('1m 7s')
  act(() => {
    vi.advanceTimersByTime(90_000)
    hidden.value = false
    document.dispatchEvent(new Event('visibilitychange'))
  })
  expect(hands()).toEqual([1, 0])
  expect(view.container.textContent).toBe('2m 37s')
  view.rerender(
    <PaneVisibilityContext.Provider value={false}>
      <Elapsed row={running} />
    </PaneVisibilityContext.Provider>
  )
  expect(clockForTest.listeners()).toBe(0)
})
