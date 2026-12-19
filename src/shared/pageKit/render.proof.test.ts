// @vitest-environment node
/**
 * Kit pages in a real browser: the rule in a page's head stops every request, and every part fits a 320px frame
 * and the 768px column. Needs headless Chrome (scripts/lib/pageShots.ts); skips where there is none.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chromePath, openPageBrowser, type PageBrowser } from '../../../scripts/lib/pageShots'
import { DEFAULT_TOKENS, htmlRenderTheme, injectHtmlRenderBootstrap } from '../htmlRender'
import { renderKitDocument } from './render'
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
  { callout: "Overview's two views waits on your pick", text: 'Two looks are pinned. The build starts when you choose one.', tone: 'warn' }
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

  it('lays scores two a row and stacks the wide table into records under 520px', async () => {
    await browser.load(page, 320, dark)
    const narrow = await browser.eval<[number, string]>(`[new Set([...document.querySelectorAll('.k-scores > div')].map((d) => d.getBoundingClientRect().top)).size, getComputedStyle(document.querySelector('.k-stack tr')).display]`)
    expect(narrow).toEqual([2, 'block'])
    await browser.load(page, 768, dark)
    const wide = await browser.eval<[number, string]>(`[new Set([...document.querySelectorAll('.k-scores > div')].map((d) => d.getBoundingClientRect().top)).size, getComputedStyle(document.querySelector('.k-stack tr')).display]`)
    expect(wide).toEqual([1, 'table-row'])
  }, 30_000)
})
