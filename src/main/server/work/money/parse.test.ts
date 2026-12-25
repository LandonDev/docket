import { describe, expect, it } from 'vitest'
import { parseReceipt } from '@shared/work/money'
import { FIXTURES, FIXTURE_TODAY, linesOf } from './fixtures/receipts'

/* The one parser on every made-up receipt, from the lines a reader gives back for it. */
describe('parseReceipt on the fixtures', () => {
  it.each(FIXTURES.map((f) => [f.file, f] as const))('%s', (_name, f) => {
    expect(parseReceipt(linesOf(f), { sector: f.sector, today: FIXTURE_TODAY })).toEqual(f.expected)
  })

})
