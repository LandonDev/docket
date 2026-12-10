import { describe, expect, it } from 'vitest'
import { asciiOnly } from './asciiOutput'

const run = (code: string): unknown => new Function(`return ${asciiOnly(code)?.code ?? code}`)()

describe('asciiOnly', () => {
  it('leaves an ASCII chunk alone', () => {
    expect(asciiOnly('const a = /x/')).toBeNull()
  })

  it('escapes regex literals, classes and ranges to the same matches', () => {
    const sources = ['/✗ (\\S+)/.exec("✗ a.ts")[1]', '/^\\s*[›✓✗■·–] \\S/.test("✓ ok")', '"é".normalize("NFKD").replace(/[̀-ͯ]/g, "")', '/[😀]/u.test("😀")', '/^\\×$/.test("×")']
    for (const source of sources) {
      const out = asciiOnly(source)!.code
      expect(out).toMatch(/^[\x00-\x7f]*$/)
      expect(run(source)).toEqual(new Function(`return ${source}`)())
    }
  })

  it('keeps an escaped backslash before the character', () => {
    expect(run('"\\\\×"')).toBe('\\×')
  })
})
