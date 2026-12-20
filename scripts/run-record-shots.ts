/**
 * Pictures of the run record on made-up batches (run.fixtures.ts): each master's page, drawn as the host stores it
 * (runPage.ts), at 1440 and 390 in dark and light, and what the page check finds in it. Fixtures only, so the
 * pictures hold no names of his and may be committed.
 *
 *   bun scripts/run-record-shots.ts --out .handoff-pictures
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { DEFAULT_TOKENS, htmlRenderTheme, injectHtmlRenderBootstrap } from '../src/shared/htmlRender'
import { pageFindings } from '../src/shared/pageKit/lint'
import { renderKitDocument } from '../src/shared/pageKit/render'
import { madeUpSources, RUN_NOW, RUN_ZONE } from '../src/main/server/work/resources/run.fixtures'
import { packRun, runFacts, unpackRun } from '../src/main/server/work/resources/runFacts'
import { openPageBrowser } from './lib/pageShots'

const { values } = parseArgs({ options: { out: { type: 'string' } } })
const out = values.out ?? '/tmp/run-record-shots'
mkdirSync(out, { recursive: true })

const MASTERS = { 'm-guide': 'live', 'm-phone': 'finished', 'm-sheets': 'stopped' } as const
const theme = (a: 'dark' | 'light') => htmlRenderTheme(DEFAULT_TOKENS[a], a)
const browser = await openPageBrowser()
const report: string[] = []
try {
  for (const [masterId, name] of Object.entries(MASTERS)) {
    const facts = (await runFacts(madeUpSources(), masterId, RUN_NOW))!
    const run = unpackRun(packRun(facts, RUN_ZONE).bytes)
    const html = injectHtmlRenderBootstrap(renderKitDocument(run.parts, run.title))
    for (const width of [1440, 390])
      for (const appearance of ['dark', 'light'] as const) {
        await browser.load(html, width, theme(appearance))
        writeFileSync(join(out, `run-${name}-${width}-${appearance}.png`), await browser.shot())
      }
    await browser.load(html, 390, theme('dark'))
    const narrow = await browser.lint('width')
    await browser.load(html, 1440, theme('light'))
    const other = await browser.lint('contrast')
    await browser.load(html, 1440, theme('dark'))
    const main = await browser.lint('full')
    const findings = pageFindings({ main, appearance: 'dark', other: { appearance: 'light', facts: other }, narrow, reach: browser.reach() })
    report.push(`${name}: ${findings.length ? `\n  - ${findings.join('\n  - ')}` : 'nothing found'}`)
  }
} finally {
  await browser.close()
}
console.log(report.join('\n'))
