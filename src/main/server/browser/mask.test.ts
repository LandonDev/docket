import { describe, expect, it } from 'vitest'
import { capSecrets, maskValues, MASKED_VALUE, SECRET_MAX_CHARS, SECRETS_MAX_BYTES } from './mask'

describe('password values dotted out (T3 Code\'s dottedPattern)', () => {
  it('hides each value as is and JSON-escaped, longest first, and a short one only as a word', () => {
    expect(maskValues('[3] text "You typed hunter2"', ['hunter2'])).toBe(`[3] text "You typed ${MASKED_VALUE}"`)
    expect(maskValues('"a\\"b"', ['a"b'])).toBe(`"${MASKED_VALUE}"`)
    expect(maskValues('cat category', ['cat'])).toBe(`${MASKED_VALUE} category`)
    expect(maskValues('nothing here', [])).toBe('nothing here')
    expect(maskValues('abcdef abc', ['abc', 'abcdef'])).toBe(`${MASKED_VALUE} ${MASKED_VALUE}`)
    // as a page's address or a form's body carries it
    expect(maskValues('GET 200 https://example.com/login?p=p%40ss%20word', ['p@ss word'])).toBe(`GET 200 https://example.com/login?p=${MASKED_VALUE}`)
    expect(maskValues('body p=p%40ss+word', ['p@ss word'])).toBe(`body p=${MASKED_VALUE}`)
  })

  it('keeps a page from making main hold or match much: values cut short, and no more than a few kilobytes of them', () => {
    const many = Array.from({ length: 5_000 }, (_, i) => `secret-${i}-${'x'.repeat(300)}`)
    const kept = capSecrets([...many, ''])
    expect(kept.every((v) => v.length <= SECRET_MAX_CHARS)).toBe(true)
    expect(kept.reduce((n, v) => n + Buffer.byteLength(v), 0)).toBeLessThanOrEqual(SECRETS_MAX_BYTES)
    expect(new Set(kept).size).toBe(kept.length)
  })

  it('never lets decoy password fields push a real value out of the mask', () => {
    // his value was seen first; the page then adds twenty decoys, and then twenty thousand
    const real = 'correct horse battery staple'
    const twenty = Array.from({ length: 20 }, (_, i) => `decoy-${i}`)
    const after = capSecrets([real, ...twenty])
    expect(after).toContain(real)
    expect(after).toHaveLength(21)
    expect(maskValues(`[9] text "your password is ${real}"`, after)).toBe(`[9] text "your password is ${MASKED_VALUE}"`)
    const flood = Array.from({ length: 20_000 }, (_, i) => `decoy-${i}-${'d'.repeat(250)}`)
    expect(capSecrets([...after, ...flood])).toContain(real)
    // and a flood that came first does not keep out what the thread itself typed: the caller gives that first
    const flooded = capSecrets(flood)
    expect(capSecrets(['typed-by-the-thread', ...flooded])).toContain('typed-by-the-thread')
  })
})
