// @vitest-environment node
/**
 * Kit pages in a real browser: the rule in a page's head stops every request, and every part fits a 320px frame
 * and the 768px column. Needs headless Chrome (scripts/lib/pageShots.ts); skips where there is none.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chromePath, openPageBrowser, type PageBrowser } from '../../../scripts/lib/pageShots'
import { DEFAULT_TOKENS, htmlRenderTheme, injectHtmlRenderBootstrap } from '../htmlRender'
import { renderKitDocument } from './render'
import { KIT_SCRIPT } from './runtime'
import { readParts } from './schema'

const dark = htmlRenderTheme(DEFAULT_TOKENS.dark, 'dark')
const light = htmlRenderTheme(DEFAULT_TOKENS.light, 'light')

/** Every part, with long words where a part could overflow. */
export const EVERY_PART = [
  'The batch landed four of six builds in a day. Reviews took the longest wait, and one build still needs a pick.',
  { scores: [{ value: '4 of 6', label: 'Builds landed' }, { value: '9.2', label: 'Median review score', note: 'out of 10' }, { value: '3 hr 40 min', label: 'Waiting on reviews' }, { value: '1', label: 'Needs you', tone: 'warn' }] },
  { heading: 'Each build', detail: 'Sorted by how long it waited' },
  { table: { columns: ['Build', 'State', { name: 'Score', end: true }, { name: 'Waited', end: true }, { name: 'Rounds', end: true }], rows: [['Side column', { text: 'Landed', tone: 'ok' }, 9.5, '42 min', 2], ["Overview's two views with a long name", { text: 'Needs a pick', tone: 'warn' }, 8.5, '1 hr 53 min', 4], ['Usage at the side foot', { text: 'Failed its gate', tone: 'bad' }, null, '12 min', 1]] } },
  { facts: [['Landings', 'Side by side'], ['Median wait', '9 min'], ['A long value', 'averyveryverylongwordwithoutanybreakthatcouldpushthepagewiderthanitsframe']] },
  '## Where the time went',
  { chart: { kind: 'bars', unit: 'min', rows: [['Waiting on reviews', 220], ['Building', 156], ['Waiting on him', 84, 'warn'], ['Landing', 20]] } },
  { callout: "Overview's two views waits on your pick", text: 'Two looks are pinned. The build starts when you choose one.', tone: 'warn' },
  { steps: [['Plan', 'One planner, his picks', 'done'], ['Build', 'In its own worktree', 'now'], ['Review', 'Opus, 9 or more'], ['Land', "On the master's word"]] },
  { steps: ['One', 'Two', 'Three', 'Four', 'Five', 'Six with a long name that wraps past one line of the column'] },
  { timeline: [['9:02 AM', 'Batch started', 'Six threads, two rounds'], ['11:40 AM', 'Side column landed', 'Score 9.5 after two rounds', 'ok'], ['2:15 PM', 'Overview stopped for a pick', null, 'warn']] },
  { compare: { before: { facts: [['Landings', 'One at a time'], ['Median wait', '48 min']] }, after: { code: 'if (all === 0) return undefined\nreturn Math.round((done / all) * 100) // a long line that must scroll inside its own block' } } },
  { checklist: [['Land the side column', true], 'Pick a look for Overview'] },
  { board: { filter: true, lanes: [{ lane: 'Waiting', items: [["Overview's two views", 'Needs a pick']] }, { lane: 'At work', items: [['Usage at the side foot', 'Fixing its gate']] }, { lane: 'Landed', items: ['Side column', 'Progress line'] }] } },
  { code: 'bun run gate --tier commit && bun scripts/release.ts --a-flag-long-enough-to-pass-the-width-of-a-narrow-frame', file: 'scripts/a/very/long/path/to/a/file/that/runs/past/the/frame.ts' },
  { diff: '--- a/src/shared/progress.ts\n+++ b/src/shared/progress.ts\n@@ -41,3 +41,4 @@\n export function percent(done: number, all: number) {\n-  return Math.round(done / all * 100)\n+  if (all === 0) return undefined\n+  return Math.round((done / all) * 100) // and a comment long enough to wrap in a narrow frame\n }' },
  { fold: 'Every run', open: true, parts: [{ table: { columns: ['Run', { name: 'Score', end: true }], rows: [['One', 9.1]], sort: true, filter: true } }] },
  { tabs: [{ tab: 'Dark', parts: ['One'] }, { tab: 'Light', parts: ['Two'] }, { tab: 'A tab with a long name', parts: ['Three'] }, { tab: 'Phone', parts: ['Four'] }, { tab: 'Tablet', parts: ['Five'] }] },
  { chart: { kind: 'line', x: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], series: { 'A series with a long name': [3, -2, -8, 1, 5, 9, 4, -3, null, 6, 12, 8], Codex: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 1] }, unit: '%' } },
  { chart: { kind: 'columns', unit: 'min', x: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed'], series: { Wait: [1420, 65, 113, 12, 30, 8, 0, 51, 77, 20] } } }
]

describe.skipIf(!chromePath())('kit pages in headless Chrome', () => {
  let browser: PageBrowser
  beforeAll(async () => {
    browser = await openPageBrowser()
  }, 30_000)
  afterAll(async () => {
    await browser?.close()
  })

  const page = injectHtmlRenderBootstrap(renderKitDocument(readParts(EVERY_PART), 'Every part'))

  it('reaches nothing: a picture, a fetch and a style from the web are all stopped', async () => {
    await browser.load(page, 768, dark)
    const got = await browser.eval<string[]>(`Promise.all([
      new Promise((r) => { const i = new Image(); i.onload = () => r('loaded'); i.onerror = () => r('blocked'); i.src = 'https://example.com/x.png' }),
      fetch('https://example.com/').then(() => 'loaded', () => 'blocked'),
      new Promise((r) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://example.com/x.css'; l.onload = () => r('loaded'); l.onerror = () => r('blocked'); document.head.appendChild(l) })
    ])`)
    expect(got).toEqual(['blocked', 'blocked', 'blocked'])
    expect(browser.reach()).toEqual([])
  }, 30_000)

  it("keeps every chart's names inside the frame, and names each line in a narrow one", async () => {
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
    const doc = injectHtmlRenderBootstrap(
      renderKitDocument(
        readParts([
          { chart: { kind: 'line', x: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], series: { 'Claude Opus': [12, 18, 16, 28, 31, 26], 'Claude Fable': [4, 7, 14, 12, 21, 19] } } },
          { chart: { kind: 'columns', x: [...days, ...days], series: { Wait: [42, 65, 113, 12, 30, 8, 0, 51, 77, 20, 5, 9, 14, 22] } } },
          { chart: { kind: 'columns', unit: 'min', x: [...days, ...days.slice(0, 3)], series: { Wait: [42, 65, 113, 12, 30, 8, 0, 51, 77, 20] } } }
        ]),
        'Charts'
      )
    )
    const read = `(() => { const shown = (e) => getComputedStyle(e).display !== 'none'; const names = [...document.querySelectorAll('.k-x span')].filter(shown).map((e) => e.getBoundingClientRect()); return [Math.round(Math.min(...names.map((r) => r.left))), Math.round(Math.max(...names.map((r) => r.right))), shown(document.querySelector('.k-legend')), [...document.querySelectorAll('.k-ends span > span')].some(shown)] })()`
    await browser.load(doc, 320, dark)
    const [left, right, legend, endNames] = await browser.eval<[number, number, boolean, boolean]>(read)
    expect(left).toBeGreaterThanOrEqual(0)
    expect(right).toBeLessThanOrEqual(320)
    expect([legend, endNames]).toEqual([true, false])
    await browser.load(doc, 768, dark)
    const wide = await browser.eval<[number, number, boolean, boolean]>(read)
    expect(wide[1]).toBeLessThanOrEqual(768)
    expect([wide[2], wide[3]]).toEqual([false, true])
  }, 30_000)

  it('runs the kit script by its hash, and no script that differs by a letter', async () => {
    await browser.load(page, 768, dark)
    const ran = `(() => { const b = document.querySelector('.k-sort th button'); b.click(); return b.parentElement.getAttribute('aria-sort') })()`
    expect(await browser.eval<string | null>(ran)).toBe('ascending')
    await browser.load(page.replace(`<script>${KIT_SCRIPT}</script>`, `<script>${KIT_SCRIPT};window.extra=1</script>`), 768, dark)
    expect(await browser.eval<string | null>(ran)).toBeNull()
    expect(await browser.eval<unknown>('window.extra')).toBeUndefined()
  }, 30_000)

  it('still takes its theme from the frame, so the bootstrap ran ahead of the rule', async () => {
    await browser.load(page, 768, light)
    expect(await browser.eval<string>(`getComputedStyle(document.documentElement).getPropertyValue('--card').trim()`)).toBe(DEFAULT_TOKENS.light.card)
  }, 30_000)

  it.each([320, 768])('fits a %ipx frame, in both themes', async (width) => {
    for (const theme of [dark, light]) {
      await browser.load(page, width, theme)
      const facts = await browser.lint('width')
      expect(facts.width!.scroll, facts.width!.el).toBeLessThanOrEqual(facts.width!.client)
    }
  }, 30_000)

  it('keeps every column of a table with long names and lines under them inside a 768px frame', async () => {
    const long = 'A thread whose name runs on and on, as his real ones do, well past what one line of a column can hold'
    const doc = injectHtmlRenderBootstrap(
      renderKitDocument(readParts([{ table: { columns: ['Working', 'Model', { name: 'Done', end: true }, { name: 'Done by', end: true }], rows: [[{ text: long, detail: `${long} ${long}` }, 'Fable 5.2 High', { text: '94%', detail: '15 of 16 tasks' }, { text: '10:59 PM', detail: '28 min late' }]] } }]), 'Board')
    )
    await browser.load(doc, 768, dark)
    const wide = await browser.eval<[number, number, number]>(`(() => { const s = document.querySelector('.k-scroll'); const last = document.querySelector('tbody td:last-child').getBoundingClientRect(); return [s.scrollWidth, s.clientWidth, Math.round(last.right)] })()`)
    expect(wide[0]).toBeLessThanOrEqual(wide[1])
    expect(wide[2]).toBeLessThanOrEqual(768)
    // Stacked at 320, a cell's second line sits under its value, in the value's column.
    await browser.load(doc, 320, dark)
    const narrow = await browser.eval<[number, number]>(`(() => { const td = document.querySelector('tbody td:nth-child(3)'); const sub = td.querySelector('.k-sub').getBoundingClientRect(); return [Math.round(sub.left), Math.round(td.getBoundingClientRect().left)] })()`)
    expect(narrow[0]).toBe(narrow[1] + 96 + 12)
  }, 30_000)

  it('wraps pictures that do not fit a wide frame so none is hidden, and stacks them in a narrow one', async () => {
    // Four wide pictures, as his screenshots are: 800 by 500, drawn as SVG data.
    const svg = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="gray"/></svg>')}`
    const body = renderKitDocument(readParts([{ pictures: ['/tmp/a.png', '/tmp/b.png', '/tmp/c.png', '/tmp/d.png'] }]), 'Pictures').replaceAll(/\/tmp\/[a-d]\.png/g, svg)
    const doc = injectHtmlRenderBootstrap(body)
    await browser.load(doc, 768, dark)
    const wide = await browser.eval<number[]>(`[...document.querySelectorAll('.k-pics img')].map((i) => Math.round(i.getBoundingClientRect().right))`)
    expect(Math.max(...wide)).toBeLessThanOrEqual(768)
    expect(new Set(await browser.eval<number[]>(`[...document.querySelectorAll('.k-pics img')].map((i) => Math.round(i.getBoundingClientRect().top))`)).size).toBe(2)
    // Narrow: one a row at the column's width, nothing behind a sideways scroll.
    await browser.load(doc, 320, dark)
    const narrow = await browser.eval<[number, number, number, number]>(`(() => { const u = document.querySelector('.k-pics'); const imgs = [...u.querySelectorAll('img')].map((i) => i.getBoundingClientRect()); return [u.scrollWidth > u.clientWidth ? 1 : 0, document.documentElement.scrollWidth, new Set(imgs.map((r) => Math.round(r.top))).size, Math.round(imgs[0].width)] })()`)
    expect(narrow).toEqual([0, 320, 4, 320])
  }, 30_000)

  it('lays scores two a row and stacks the wide table into records under 520px', async () => {
    await browser.load(page, 320, dark)
    const narrow = await browser.eval<[number, string]>(`[new Set([...document.querySelectorAll('.k-scores > div')].map((d) => d.getBoundingClientRect().top)).size, getComputedStyle(document.querySelector('.k-stack tr')).display]`)
    expect(narrow).toEqual([2, 'block'])
    await browser.load(page, 768, dark)
    const wide = await browser.eval<[number, string]>(`[new Set([...document.querySelectorAll('.k-scores > div')].map((d) => d.getBoundingClientRect().top)).size, getComputedStyle(document.querySelector('.k-stack tr')).display]`)
    expect(wide).toEqual([1, 'table-row'])
  }, 30_000)
})
