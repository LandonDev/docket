import { describe, expect, it } from 'vitest'
import { escapeHtml, inline } from './inline'

describe('inline', () => {
  it('draws the four marks', () => {
    expect(inline('a **b** *c* _d_ `e` [f](https://x.example/p?q=1&r=2)')).toBe(
      'a <strong>b</strong> <em>c</em> <em>d</em> <code>e</code> <a href="https://x.example/p?q=1&amp;r=2">f</a>'
    )
  })

  it('never lets words become markup', () => {
    const hostile = '<img src=x onerror=alert(1)> **<script>x</script>** `<b>` [x](javascript:alert(1)) [y](https://a"onmouseover="z)'
    const out = inline(hostile)
    expect(out).not.toMatch(/<(?!\/?(strong|code|em|a)\b)/)
    expect(out).not.toContain('href="javascript')
    expect(out.match(/<a /g)).toBeNull()
    expect(out).not.toContain('onmouseover="')
    expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  it('leaves a lone star or underscore in a word as text', () => {
    expect(inline('2 * 3 and snake_case_name')).toBe('2 * 3 and snake_case_name')
  })

  it('escapes quotes for attributes', () => {
    expect(escapeHtml(`"'<>&`)).toBe('&quot;&#39;&lt;&gt;&amp;')
  })
})
