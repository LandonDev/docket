// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { sessionStore } from '../../../lib/tcserver/store'
import { snapshot, useLivePanel, useLivePeek } from './live'

const panel = { current: document.createElement('div') }

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  expect([...sessionStore.shownApart()]).toEqual([])
})

it('grants four panels, fills a vacancy and gives the peek sole use until it closes', () => {
  const calls = vi.spyOn(sessionStore, 'showApart')
  const panels = ['a', 'b', 'c', 'd', 'e'].map(id => renderHook(() => useLivePanel(id, panel)))
  expect(panels.map(p => p.result.current)).toEqual(['a', 'b', 'c', 'd', snapshot])
  panels[1].unmount()
  expect(panels[4].result.current).toBe('e')
  expect([...sessionStore.shownApart()]).toEqual(['a', 'c', 'd', 'e'])
  const peek = renderHook((id: string | null) => useLivePeek(id), { initialProps: 'x' as string | null })
  expect(peek.result.current).toBe('x')
  expect([...sessionStore.shownApart()]).toEqual(['x'])
  expect(panels[0].result.current).toBeNull()
  peek.rerender('y')
  expect([...sessionStore.shownApart()]).toEqual(['y'])
  peek.rerender(null)
  expect([...sessionStore.shownApart()]).toEqual(['a', 'c', 'd', 'e'])
  let count = 0
  for (const [, shown] of calls.mock.calls) {
    count += shown ? 1 : -1
    expect(count).toBeLessThanOrEqual(4)
  }
})

it('keeps a shared hold until the last owner leaves', () => {
  const a = renderHook(() => useLivePanel('a', panel))
  const b = renderHook(() => useLivePanel('a', panel))
  a.unmount()
  expect([...sessionStore.shownApart()]).toEqual(['a'])
  b.unmount()
  expect(sessionStore.shownApart().size).toBe(0)
})

it('waits for intersection and releases on scroll, window hide, Overview hide and unmount', () => {
  const callbacks: IntersectionObserverCallback[] = []
  const disconnect = vi.fn()
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: IntersectionObserverCallback) { callbacks.push(cb) }
    observe() {}
    disconnect = disconnect
  })
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const show = (isIntersecting: boolean) => act(() => callbacks[0]([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver))
  const view = renderHook((visible: boolean) => useLivePanel(visible ? 'a' : null, panel), { initialProps: true })
  expect(view.result.current).toBeNull()
  show(true)
  expect(view.result.current).toBe('a')
  show(false)
  expect(sessionStore.shownApart().size).toBe(0)
  show(true)
  for (const value of [true, false]) {
    hidden.mockReturnValue(value)
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(view.result.current).toBe(value ? null : 'a')
  }
  view.rerender(false)
  expect(disconnect).toHaveBeenCalled()
  show(true)
  expect(sessionStore.shownApart().size).toBe(0)
})

it('counts an existing Work dock against the cap and leaves it held', () => {
  sessionStore.showApart('dock', true)
  try {
    const dock = renderHook(() => useLivePanel('dock', panel))
    dock.unmount()
    expect([...sessionStore.shownApart()]).toEqual(['dock'])
    const views = ['a', 'b', 'c', 'd'].map(id => renderHook(() => useLivePanel(id, panel)))
    expect(views.map(v => v.result.current)).toEqual(['a', 'b', 'c', snapshot])
    expect([...sessionStore.shownApart()]).toEqual(['dock', 'a', 'b', 'c'])
  } finally {
    act(() => sessionStore.showApart('dock', false))
  }
})

it('keeps a dock that opens after the panel, even when both hold the same session', () => {
  const view = renderHook(() => useLivePanel('bay', panel))
  act(() => sessionStore.showApart('bay', true))
  try {
    view.unmount()
    expect([...sessionStore.shownApart()]).toEqual(['bay'])
  } finally {
    act(() => sessionStore.showApart('bay', false))
  }
})

it('returns and reclaims a slot as a dock opens and closes', () => {
  const views = ['a', 'b', 'c', 'd'].map(id => renderHook(() => useLivePanel(id, panel)))
  act(() => sessionStore.showApart('dock', true))
  try {
    expect([...sessionStore.shownApart()]).toEqual(['a', 'b', 'c', 'dock'])
    expect(views[3].result.current).toBe(snapshot)
  } finally {
    act(() => sessionStore.showApart('dock', false))
  }
  expect(views[3].result.current).toBe('d')
})
