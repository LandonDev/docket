import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { benchPages, median } from './cost'
import { readParts } from './schema'

const dir = join(import.meta.dirname, 'bench')

describe('what a page costs a thread to send', () => {
  const pages = benchPages(dir)

  it('has a bench of the commonest shapes, each a page by hand and the same page as parts', () => {
    expect(pages.map((p) => p.name)).toEqual(['bars', 'pictures', 'scores', 'table'])
    for (const page of pages) expect(() => readParts(JSON.parse(readFileSync(join(dir, `${page.name}.json`), 'utf8'))), page.name).not.toThrow()
  })

  it('takes at most 40% of the bytes as parts, at the median', () => {
    expect(median(pages.map((p) => p.partsBytes / p.htmlBytes))).toBeLessThanOrEqual(0.4)
  })
})
