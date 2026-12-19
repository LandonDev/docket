import { describe, expect, it } from 'vitest'
import { capSecrets, maskValues, MASKED_VALUE, SECRET_MAX_CHARS, SECRETS_MAX } from './mask'

describe('password values dotted out (T3 Code\'s dottedPattern)', () => {
  it('hides each value as is and JSON-escaped, longest first, and a short one only as a word', () => {
    expect(maskValues('[3] text "You typed hunter2"', ['hunter2'])).toBe(`[3] text "You typed ${MASKED_VALUE}"`)
    expect(maskValues('"a\\"b"', ['a"b'])).toBe(`"${MASKED_VALUE}"`)
    expect(maskValues('cat category', ['cat'])).toBe(`${MASKED_VALUE} category`)
    expect(maskValues('nothing here', [])).toBe('nothing here')
    expect(maskValues('abcdef abc', ['abc', 'abcdef'])).toBe(`${MASKED_VALUE} ${MASKED_VALUE}`)
  })

  it('keeps a page from making main hold or match much: the newest sixteen values, each cut short', () => {
    const many = Array.from({ length: 1_000 }, (_, i) => `secret-${i}`)
    const kept = capSecrets([...many, 'x'.repeat(1_000_000), 'secret-999', ''])
    expect(kept).toHaveLength(SECRETS_MAX)
    expect(kept.at(-1)).toBe('secret-999')
    expect(kept.at(-2)).toHaveLength(SECRET_MAX_CHARS)
    expect(kept).not.toContain('secret-0')
  })
})
