import { describe, expect, it } from 'vitest'
import { pageFindings } from './lint'

describe('pageFindings', () => {
  it('says nothing about a page that is fine', () => {
    expect(pageFindings({ main: { mock: false, sizes: [[14, 3, 'p'], [16, 1, 'h1']] }, narrow: { mock: false, width: { client: 320, scroll: 320 } } })).toEqual([])
  })

  it('puts width first and reach last, one line each', () => {
    const lines = pageFindings({
      narrow: { mock: false, width: { client: 320, scroll: 512, el: 'div.grid' } },
      main: { mock: false, sizes: [[13, 1, 'p'], [17, 2, 'h1 "Title"']], boxes: { count: 2, examples: [['div.card', 'div.inner']] } },
      reach: ['fonts.googleapis.com', 'fonts.googleapis.com']
    })
    expect(lines).toEqual([
      'wider than the frame at 320px: 512px (div.grid)',
      'sizes off the scale (12, 13, 14, 15, 16px): 17px h1 "Title"',
      'a box inside a box: 2 places, div.inner in div.card',
      'it reaches the web: fonts.googleapis.com'
    ])
  })

  it('checks a mock for width and reach only', () => {
    expect(pageFindings({ main: { mock: true, sizes: [[9, 1, 'span']], colours: { count: 4, examples: [] } }, reach: ['x.example'] })).toEqual(['it reaches the web: x.example'])
  })

  it('names the theme a contrast finding is in, and caps the lines', () => {
    const many = Array.from({ length: 20 }, (_, i) => [10 + i * 0.5, 1, `e${i}`] as const)
    const lines = pageFindings({
      main: { mock: false, sizes: many, contrast: { count: 1, examples: [[2.1, 'span']] } },
      appearance: 'dark',
      other: { appearance: 'light', facts: { mock: false, contrast: { count: 2, examples: [[3.2, 'p']] } } }
    })
    expect(lines).toContain('low contrast in dark: 1 place, 2.1:1 span')
    expect(lines).toContain('low contrast in light: 2 places, 3.2:1 p')
  })
})
