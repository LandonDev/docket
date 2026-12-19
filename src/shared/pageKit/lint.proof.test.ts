// @vitest-environment node
/**
 * The page check in a real browser: each finding on a page made to have it, and none on a page of bare tags. It
 * needs headless Chrome (scripts/lib/pageShots.ts) and skips where there is none.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chromePath, openPageBrowser, type PageBrowser } from '../../../scripts/lib/pageShots'
import { DEFAULT_TOKENS, htmlRenderTheme, injectHtmlRenderBootstrap } from '../htmlRender'
import { pageFindings } from './lint'

const dark = htmlRenderTheme(DEFAULT_TOKENS.dark, 'dark')
const light = htmlRenderTheme(DEFAULT_TOKENS.light, 'light')

describe.skipIf(!chromePath())('the page check in headless Chrome', () => {
  let browser: PageBrowser
  beforeAll(async () => {
    browser = await openPageBrowser()
  }, 30_000)
  afterAll(async () => {
    await browser?.close()
  })

  /** The host's findings for a page: full read in dark at 768, contrast in light, width at 320. */
  const check = async (body: string, head = '') => {
    const html = injectHtmlRenderBootstrap(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`)
    await browser.load(html, 320, dark)
    const narrow = await browser.lint('width')
    await browser.load(html, 768, light)
    const other = await browser.lint('contrast')
    await browser.load(html, 768, dark)
    const main = await browser.lint('full')
    return pageFindings({ main, appearance: 'dark', other: { appearance: 'light', facts: other }, narrow, reach: browser.reach() })
  }

  it('finds nothing on a page of bare tags', async () => {
    const findings = await check(
      '<h1>Builds</h1><p>Four of six landed.</p><table><thead><tr><th>Build</th><th>Score</th></tr></thead><tbody><tr><td>Side column</td><td>9.5</td></tr></tbody></table><pre><code>bun run gate</code></pre><dl><dt>Waited</dt><dd>42 min</dd></dl><figure><figcaption>At rest</figcaption></figure><blockquote>A quote</blockquote>'
    )
    expect(findings).toEqual([])
  }, 30_000)

  it('names a page wider than the frame at 320, and the element that is', async () => {
    const [line] = await check('<div class="wide" style="width:600px">x</div>')
    expect(line).toMatch(/^wider than the frame at 320px: 600px \(div\.wide/)
  }, 30_000)

  it('names sizes off the scale, text under 11px, and too many sizes', async () => {
    const sizes = [9, 14, 17, 20, 22, 30].map((px) => `<p style="font-size:${px}px">s${px}</p>`).join('')
    const findings = await check(sizes)
    expect(findings.find((l) => l.startsWith('text under 11px'))).toContain('9px')
    expect(findings.find((l) => l.startsWith('sizes off the scale'))).toContain('17px')
    expect(findings.some((l) => /^6 text sizes/.test(l))).toBe(true)
  }, 30_000)

  it('names colours written as values, but not a variable with a fallback', async () => {
    const findings = await check('<p class="a">a</p><p class="b">b</p>', '<style>.a{color:#ff0000}.b{color:var(--foreground,#fff)}</style>')
    const line = findings.find((l) => l.startsWith('colours written as values'))
    expect(line).toContain('1 place')
    expect(line).toContain('.a')
  }, 30_000)

  it('names low contrast in each theme it fails in', async () => {
    const findings = await check('<p style="color:var(--card)">hard to read</p>')
    expect(findings.some((l) => l.startsWith('low contrast in dark'))).toBe(true)
    expect(findings.some((l) => l.startsWith('low contrast in light'))).toBe(true)
  }, 30_000)

  it('names a box inside a box, a glow, a gradient and a colour bar', async () => {
    const findings = await check(
      '<div class="outer"><div class="inner">x</div></div><div class="glow">g</div><div class="grad">g</div><div class="bar">b</div>',
      '<style>div{min-height:40px;width:200px}.outer{background:var(--card);padding:16px}.inner{border:1px solid var(--border)}.glow{box-shadow:0 0 12px var(--accent)}.grad{background-image:linear-gradient(var(--card),var(--muted))}.bar{border-left:3px solid var(--accent)}</style>'
    )
    expect(findings.find((l) => l.startsWith('a box inside a box'))).toContain('div.inner in div.outer')
    expect(findings.some((l) => l.startsWith('a glow'))).toBe(true)
    expect(findings.some((l) => l.startsWith('a gradient'))).toBe(true)
    expect(findings.some((l) => l.startsWith('a colour bar down a side'))).toBe(true)
  }, 30_000)

  it('names a font of its own and a background on the page', async () => {
    const findings = await check('<p style="font-family:Georgia">serif</p>', '<style>body{background:#000}</style>')
    expect(findings.find((l) => l.startsWith('a font of its own'))).toContain('Georgia')
    expect(findings.some((l) => l.startsWith('a background on the page itself (body)'))).toBe(true)
  }, 30_000)

  it('checks a mock of a screen for width and reach only', async () => {
    const html = (body: string) => injectHtmlRenderBootstrap(`<!doctype html><html data-kit="off"><head><style>p{color:#f00;font-size:9px}</style></head><body>${body}</body></html>`)
    await browser.load(html('<p>mock</p>'), 768, dark)
    const main = await browser.lint('full')
    await browser.load(html('<div style="width:500px">w</div>'), 320, dark)
    const narrow = await browser.lint('width')
    expect(pageFindings({ main, narrow })).toEqual(['wider than the frame at 320px: 500px (div "w")'])
  }, 30_000)

  it('styles bare tags in the house look, and a page rule still wins', async () => {
    await browser.load(injectHtmlRenderBootstrap('<h1>Title</h1><h2 style="font-size:20px">Big</h2><table><tr><th>A</th></tr></table>'), 768, dark)
    const got = await browser.eval<string[]>(
      `[getComputedStyle(document.querySelector('h1')).fontSize, getComputedStyle(document.querySelector('h1')).lineHeight, getComputedStyle(document.querySelector('h2')).fontSize, getComputedStyle(document.querySelector('th')).fontWeight]`
    )
    expect(got).toEqual(['16px', '24px', '20px', '500'])
    await browser.load(injectHtmlRenderBootstrap('<html data-kit="off"><body><h1>Title</h1></body></html>'), 768, dark)
    expect(await browser.eval<string>(`getComputedStyle(document.querySelector('h1')).fontSize`)).toBe('28px')
  }, 30_000)
})
