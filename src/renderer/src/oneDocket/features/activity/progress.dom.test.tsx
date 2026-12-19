// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { ActivityRow } from './activity'
import { EstimatedProgress, PassProgress, estimatedPercent, passCount } from './progress'

afterEach(cleanup)
const forecast = { at: 9000, low: 8000, high: 9500, asOf: 1000 } as ActivityRow['forecast']

it('reads the host’s percent only with a live finish, on a computer in reach, that nothing holds', () => {
  const row = { forecast, estimatedPercent: 62, heldBy: null }
  expect(estimatedPercent(row, true)).toBe(62)
  expect(estimatedPercent(row, false)).toBeNull()
  expect(estimatedPercent({ ...row, forecast: null }, true)).toBeNull()
  expect(estimatedPercent({ ...row, heldBy: { title: 'Maps', more: 0, why: 'no-time' } }, true)).toBeNull()
  // A finish with nothing to make a percent of says none: never zero, never a guess.
  expect(estimatedPercent({ ...row, estimatedPercent: null }, true)).toBeNull()
})

it('fills a master’s bar by the estimated percent of the pass, never by the share of threads done', () => {
  // A pass of unequal threads: one of four is done, and it was most of the work.
  const view = render(<PassProgress pass={{ done: 1, total: 4 }} percent={80} when="~9:40 AM" barClassName="bar" />)
  const fill = view.container.querySelector<HTMLElement>('.bar > span')!
  expect(fill.style.width).toBe('80%')
  expect(view.container.querySelector('.bar')?.getAttribute('data-progress')).toBe('80')
  expect(view.container.querySelector('strong')?.textContent).toBe('Estimated progress 80%')
  // The count is words beside it, once; a quarter is drawn nowhere.
  expect(view.container.textContent).toBe('1/4 threadsEstimated progress 80%Estimated finish ~9:40 AM')
  expect(view.container.innerHTML).not.toContain('25')
})

it('draws no fill and says no percent with no estimate, and keeps the count', () => {
  const view = render(<PassProgress pass={{ done: 2, total: 11 }} percent={null} barClassName="bar" />)
  expect(view.container.querySelector<HTMLElement>('.bar > span')!.style.width).toBe('0%')
  expect(view.container.querySelector('strong')).toBeNull()
  expect(view.container.textContent).toBe('2/11 threads')
})

it('says a pass of one in the singular and nothing with no pass on', () => {
  expect(passCount({ done: 0, total: 1 })).toBe('0/1 thread')
  const view = render(<PassProgress pass={{ done: 0, total: 0 }} percent={null} barClassName="bar" />)
  expect(view.container.textContent).toBe('')
})

it('draws a thread’s percent and its bar from one number', () => {
  for (const percent of [0, 37, 99]) {
    const view = render(<EstimatedProgress percent={percent} barClassName="bar" />)
    expect(view.container.querySelector<HTMLElement>('.bar > span')!.style.width).toBe(percent + '%')
    expect(view.container.querySelector('strong')?.textContent).toBe('Estimated progress ' + percent + '%')
    view.unmount()
  }
})
