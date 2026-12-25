import { expect, it } from 'vitest'
import { dateFrom } from './dateFrom.testkit'

const START = new Date(2026, 11, 7, 15, 0)
dateFrom(START)

it('starts at the time given and runs on, and leaves a date that was given one alone', async () => {
  const first = Date.now()
  expect(first - START.getTime()).toBeGreaterThanOrEqual(0)
  expect(first - START.getTime()).toBeLessThan(60_000)
  expect(new Date().toDateString()).toBe(START.toDateString())
  expect(new Date(2020, 0, 2).getFullYear()).toBe(2020)
  await new Promise((r) => setTimeout(r, 20))
  expect(Date.now()).toBeGreaterThan(first)
})
