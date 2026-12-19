/**
 * What a page costs a thread to send, before the house kit and after: the bench pages (src/shared/pageKit/bench)
 * by hand and as parts, in bytes and estimated tokens. A page by hand went out twice (html_preview, then
 * html_render); as parts it goes out once, since the host owns the layout.
 *
 *   bun scripts/page-cost.ts
 *
 * With `--since <YYYY-MM-DD>` it prints the field report in place of the bench: week by week from the calls the
 * host recorded (`<userData>/html-renders/calls.jsonl`, named by `--calls <file>`): pages published, the share
 * that were kit pages, the median bytes a thread sent per published page with its previews counted, and findings
 * per page. Read a copy of the file, never the installed app's own.
 *
 *   bun scripts/page-cost.ts --since 2026-12-21 --calls /tmp/calls.jsonl
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { benchPages, fieldReport, median, readPageCalls, tokens } from '../src/shared/pageKit/cost'

const { values } = parseArgs({ options: { since: { type: 'string' }, calls: { type: 'string' } } })
if (values.since) {
  if (!values.calls) throw new Error('--since needs --calls <a copy of html-renders/calls.jsonl>')
  const weeks = fieldReport(readPageCalls(readFileSync(values.calls, 'utf8')), Date.parse(`${values.since}T00:00:00Z`))
  console.log(['week', 'pages', 'kit pages', 'bytes per page', 'tokens', 'findings per page'].join('\t'))
  for (const w of weeks) console.log([w.week, w.pages, `${Math.round(w.kitShare * 100)}%`, Math.round(w.bytesPerPage), tokens(w.bytesPerPage), w.findingsPerPage.toFixed(1)].join('\t'))
  if (!weeks.length) console.log('no pages published since then')
  process.exit(0)
}

const pages = benchPages(join(import.meta.dirname, '../src/shared/pageKit/bench'))
const rows = pages.map((p) => [p.name, p.htmlBytes, tokens(p.htmlBytes), tokens(p.htmlBytes * 2), p.partsBytes, tokens(p.partsBytes), `${Math.round((p.partsBytes / p.htmlBytes) * 100)}%`, `${Math.round((p.partsBytes / (2 * p.htmlBytes)) * 100)}%`])
console.log(['page', 'by hand B', 'tokens', 'sent twice', 'parts B', 'tokens', 'bytes', 'per page'].join('\t'))
for (const row of rows) console.log(row.join('\t'))
console.log(`median: parts are ${Math.round(median(pages.map((p) => p.partsBytes / p.htmlBytes)) * 100)}% of the bytes, ${Math.round(median(pages.map((p) => p.partsBytes / (2 * p.htmlBytes))) * 100)}% of what a page cost with its preview`)
