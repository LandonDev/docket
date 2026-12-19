import { describe, expect, it } from 'vitest'
import { maskValues, MASKED_VALUE } from './mask'

describe('password values dotted out (T3 Code\'s dottedPattern)', () => {
  it('hides each value as is and JSON-escaped, longest first, and a short one only as a word', () => {
    expect(maskValues('[3] text "You typed hunter2"', ['hunter2'])).toBe(`[3] text "You typed ${MASKED_VALUE}"`)
    expect(maskValues('"a\\"b"', ['a"b'])).toBe(`"${MASKED_VALUE}"`)
    expect(maskValues('cat category', ['cat'])).toBe(`${MASKED_VALUE} category`)
    expect(maskValues('nothing here', [])).toBe('nothing here')
    expect(maskValues('abcdef abc', ['abc', 'abcdef'])).toBe(`${MASKED_VALUE} ${MASKED_VALUE}`)
  })
})
