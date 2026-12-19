// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { dueClock } from '@shared/etaWords'
import { TooltipProvider } from '../../../components/ui/tooltip'
import type { ActivityRow } from './activity'
import { EstimatedProgress, FinishWords, NO_FINISH, estimatedPercent, finishOf, passPercent } from './progress'

afterEach(cleanup)
const now = Date.UTC(2026, 11, 19, 21, 42)
const forecast = { at: now + 38 * 60000, low: now + 30 * 60000, high: now + 55 * 60000, asOf: now } as ActivityRow['forecast']
const row = { forecast, estimatedPercent: 62, heldBy: null, job: undefined }
const held = { title: 'Maps', more: 0, why: 'no-time' } as const
const words = (finish: NonNullable<ReturnType<typeof finishOf>>, percent: number | null) =>
  render(<TooltipProvider><FinishWords finish={finish} percent={percent} /></TooltipProvider>)

it('reads the host’s percent only with a live finish, on a computer in reach, that nothing holds', () => {
  expect(estimatedPercent(row, true)).toBe(62)
  expect(estimatedPercent(row, false)).toBeNull()
  expect(estimatedPercent({ ...row, forecast: null }, true)).toBeNull()
  expect(estimatedPercent({ ...row, heldBy: held }, true)).toBeNull()
  // A finish with nothing to make a percent of says none: never zero, never a guess.
  expect(estimatedPercent({ ...row, estimatedPercent: null }, true)).toBeNull()
})

it('says a master’s percent only while a pass is on', () => {
  expect(passPercent(80, { total: 4 })).toBe(80)
  // Between passes there is a count and no pass for a percent to be of.
  expect(passPercent(80, { total: 0 })).toBeNull()
  expect(passPercent(null, { total: 4 })).toBeNull()
})

it('reads a finish as one about-time, as why there is none, or as nothing', () => {
  expect(finishOf(row, true, now)).toEqual({ when: '~' + dueClock(forecast!.at, now), range: null })
  // A weak forecast's range is the tip's, never the line's.
  const weak = finishOf({ ...row, job: { weak: true } as ActivityRow['job'] }, true, now)
  expect(weak).toMatchObject({ when: '~' + dueClock(forecast!.at, now) })
  expect((weak as { range: string | null }).range).toBeTruthy()
  expect(finishOf({ ...row, heldBy: held }, true, now)).toEqual({ none: expect.stringContaining('Maps') })
  expect(finishOf({ ...row, forecast: null }, true, now)).toBeNull()
  // Out of reach, no time is made up and none is said to be missing.
  expect(finishOf(row, false, now)).toBeNull()
  expect(finishOf({ ...row, heldBy: held }, false, now)).toBeNull()
})

it('ends a progress line with the percent and one time', () => {
  const view = words(finishOf(row, true, now)!, 62)
  expect(view.container.textContent).toBe('Estimated progress 62%Estimated finish ~' + dueClock(forecast!.at, now))
  view.unmount()
  // With no percent the time stands alone.
  expect(words(finishOf(row, true, now)!, null).container.textContent).toBe('Estimated finish ~' + dueClock(forecast!.at, now))
})

it('says No finish yet with no percent and no time, and why for a reader and in its tip', () => {
  const finish = finishOf({ ...row, heldBy: held }, true, now)!
  const view = words(finish, 62)
  const said = view.container.querySelector('[data-no-finish]')!
  expect(view.container.textContent).toBe(NO_FINISH)
  expect(said.getAttribute('aria-description')).toContain('Maps')
  expect(view.container.querySelector('strong')).toBeNull()
})

it('draws a thread’s percent and its bar from one number', () => {
  for (const percent of [0, 37, 99]) {
    const view = render(<EstimatedProgress percent={percent} barClassName="bar" />)
    expect(view.container.querySelector<HTMLElement>('.bar > span')!.style.width).toBe(percent + '%')
    expect(view.container.querySelector('strong')?.textContent).toBe('Estimated progress ' + percent + '%')
    view.unmount()
  }
})
