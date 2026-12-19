import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { benchPages, fieldReport, median, readPageCalls, type PageCall } from './cost'
import { readParts } from './schema'

const dir = join(import.meta.dirname, 'bench')

describe('what a page costs a thread to send', () => {
  const pages = benchPages(dir)

  it('has a bench of the commonest shapes, each a page by hand and the same page as parts', () => {
    expect(pages.map((p) => p.name)).toEqual(['bars', 'compare', 'facts', 'gallery', 'ledger', 'pictures', 'prose', 'review', 'scores', 'stacked', 'status', 'table'])
    for (const page of pages) expect(() => readParts(JSON.parse(readFileSync(join(dir, `${page.name}.json`), 'utf8'))), page.name).not.toThrow()
  })

  it('takes at most 40% of the bytes as parts, at the median', () => {
    expect(median(pages.map((p) => p.partsBytes / p.htmlBytes))).toBeLessThanOrEqual(0.4)
  })
})

describe('the field report', () => {
  const day = (d: number, h = 12) => Date.UTC(2026, 11, d, h)
  const call = (over: Partial<PageCall>): PageCall => ({ at: day(14), tool: 'html_render', mode: 'html', kit: false, bytes: 1000, findings: 0, sessionId: 'a', ...over })

  it('counts a page with the previews its thread made before it, and a file once', () => {
    const calls = [
      // Thread a, by hand: two previews, then the page. 3,000 bytes for one page.
      call({ at: day(14, 9), tool: 'html_preview' }),
      call({ at: day(14, 10), tool: 'html_preview' }),
      call({ at: day(14, 11), findings: 2 }),
      // Thread b, parts, sent once: 300 bytes.
      call({ at: day(15), sessionId: 'b', mode: 'parts', kit: true, bytes: 300 }),
      // Thread c, a file named twice: its 40-byte paths and its 2,000 bytes once.
      call({ at: day(16, 9), sessionId: 'c', tool: 'html_preview', mode: 'path', bytes: 40, fileBytes: 2000 }),
      call({ at: day(16, 10), sessionId: 'c', mode: 'path', bytes: 40, fileBytes: 2000 }),
      // The week after: one parts page.
      call({ at: day(22), sessionId: 'b', mode: 'parts', kit: true, bytes: 500 })
    ]
    expect(fieldReport(calls)).toEqual([
      { week: '2026-12-14', pages: 3, kitShare: 1 / 3, bytesPerPage: 2080, findingsPerPage: 2 / 3 },
      { week: '2026-12-21', pages: 1, kitShare: 1, bytesPerPage: 500, findingsPerPage: 0 }
    ])
    expect(fieldReport(calls, day(20)).map((w) => w.week)).toEqual(['2026-12-21'])
  })

  it('reads a calls file, skipping a torn line', () => {
    const text = `${JSON.stringify(call({}))}\n{"at": 1, "tool": "html_re\nnot json\n${JSON.stringify(call({ sessionId: 'b' }))}\n`
    expect(readPageCalls(text).map((c) => c.sessionId)).toEqual(['a', 'b'])
  })
})
