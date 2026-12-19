/**
 * Proof pictures of agent pages, before and after a change to how the host draws them: each page at 320 and
 * 768 in dark and light, the old drawing above the new, as one sheet per page, and what the check finds in the
 * new one. "Before" is the stored file as it is, themed as the frame themed it (`--old`, a folder with the old
 * src/shared/htmlRender.ts); "after" is the same page with its old bootstrap swapped for today's, as a publish
 * would store it now. Pictures stay where `--out` says: they hold his names, so they are never committed.
 *
 *   bun scripts/page-shots.ts --out /tmp/shots --old /tmp/old page.html…
 *
 * A page written `stored.html::parts.json` is drawn another way: the stored page above, and under it the same
 * content as a kit page from the parts file, as a publish would store it (`parts-NN.png`). That is the kit's
 * proof on his own pages.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { parseArgs } from 'node:util'
import { PNG } from 'pngjs'
import { DEFAULT_TOKENS, htmlRenderTheme, injectHtmlRenderBootstrap, type HtmlRenderTheme } from '../src/shared/htmlRender'
import { inlineLocalImages } from '../src/main/server/htmlRender'
import { pageFindings } from '../src/shared/pageKit/lint'
import { renderKitDocument } from '../src/shared/pageKit/render'
import { readParts } from '../src/shared/pageKit/schema'
import { openPageBrowser } from './lib/pageShots'

const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: 'string' }, old: { type: 'string' }, max: { type: 'string' } } })
const out = values.out ?? '/tmp/page-shots'
mkdirSync(out, { recursive: true })
const MAX_HEIGHT = Number(values.max ?? 1600)

/** A stored page with the bootstrap of its day taken out, so today's can go in. */
const BOOTSTRAP = /(?:<meta charset="utf-8">)?(?:<meta name="viewport" content="width=device-width, initial-scale=1">)?<style id="tc-theme">[\s\S]*?<\/style>(?:<style id="tc-house">[\s\S]*?<\/style>)?<script>\(function\(\)\{var s=document\.getElementById\("tc-theme"\)[\s\S]*?<\/script>/
export const republished = (stored: string) => injectHtmlRenderBootstrap(stored.replace(BOOTSTRAP, ''))

type Theme = (appearance: 'dark' | 'light') => HtmlRenderTheme
const now: Theme = (a) => htmlRenderTheme(DEFAULT_TOKENS[a], a)
const old: Theme = values.old
  ? await import(join(values.old, 'htmlRender.ts')).then((m) => (a: 'dark' | 'light') => m.htmlRenderTheme(m.DEFAULT_TOKENS[a], a) as HtmlRenderTheme)
  : now

const WIDTHS = [320, 768] as const
const THEMES = ['dark', 'light'] as const
const GAP = 24

/** Pictures laid in a row, each cut to `MAX_HEIGHT`, on a neutral ground. */
function row(pictures: PNG[]): PNG {
  const height = Math.max(...pictures.map((p) => Math.min(p.height, MAX_HEIGHT * 2)))
  const width = pictures.reduce((n, p) => n + p.width, 0) + GAP * (pictures.length - 1)
  const sheet = new PNG({ width, height, fill: true })
  sheet.data.fill(128)
  let x = 0
  for (const picture of pictures) {
    PNG.bitblt(picture, sheet, 0, 0, picture.width, Math.min(picture.height, height), x, 0)
    x += picture.width + GAP
  }
  return sheet
}

function stack(rows: PNG[]): PNG {
  const width = Math.max(...rows.map((r) => r.width))
  const height = rows.reduce((n, r) => n + r.height, 0) + GAP * 2 * (rows.length - 1)
  const sheet = new PNG({ width, height, fill: true })
  sheet.data.fill(200)
  let y = 0
  for (const r of rows) {
    PNG.bitblt(r, sheet, 0, 0, r.width, r.height, 0, y)
    y += r.height + GAP * 2
  }
  return sheet
}

const browser = await openPageBrowser()
const report: string[] = []
try {
  let pairs = 0
  let pages = 0
  for (const entry of positionals) {
    const [file, partsFile] = entry.split('::') as [string, string | undefined]
    const stored = readFileSync(file, 'utf8')
    const after = partsFile
      ? (await inlineLocalImages(injectHtmlRenderBootstrap(renderKitDocument(readParts(JSON.parse(readFileSync(partsFile, 'utf8'))), 'Page')))).html
      : republished(stored)
    const rows: PNG[] = []
    for (const [html, theme] of [[stored, old], [after, now]] as const) {
      const pictures: PNG[] = []
      for (const width of WIDTHS)
        for (const appearance of THEMES) {
          await browser.load(html, width, theme(appearance))
          pictures.push(PNG.sync.read(await browser.shot()))
        }
      rows.push(row(pictures))
    }
    const name = partsFile ? `parts-${String(++pairs).padStart(2, '0')}` : `page-${String(++pages).padStart(2, '0')}`
    writeFileSync(join(out, `${name}.png`), PNG.sync.write(stack(rows)))
    await browser.load(after, 320, now('dark'))
    const narrow = await browser.lint('width')
    await browser.load(after, 768, now('light'))
    const other = await browser.lint('contrast')
    await browser.load(after, 768, now('dark'))
    const main = await browser.lint('full')
    const findings = pageFindings({ main, appearance: 'dark', other: { appearance: 'light', facts: other }, narrow, reach: browser.reach() })
    report.push(`${name} (${basename(file)}): ${findings.length ? `\n  - ${findings.join('\n  - ')}` : 'nothing found'}`)
  }
} finally {
  await browser.close()
}
writeFileSync(join(out, 'findings.txt'), `${report.join('\n')}\n`)
console.log(report.join('\n'))
