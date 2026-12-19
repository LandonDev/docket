/**
 * What a page costs a thread to send, before the house kit and after: the bench pages (src/shared/pageKit/bench)
 * by hand and as parts, in bytes and estimated tokens. A page by hand went out twice (html_preview, then
 * html_render); as parts it goes out once, since the host owns the layout.
 *
 *   bun scripts/page-cost.ts
 */
import { join } from 'node:path'
import { benchPages, median, tokens } from '../src/shared/pageKit/cost'

const pages = benchPages(join(import.meta.dirname, '../src/shared/pageKit/bench'))
const rows = pages.map((p) => [p.name, p.htmlBytes, tokens(p.htmlBytes), tokens(p.htmlBytes * 2), p.partsBytes, tokens(p.partsBytes), `${Math.round((p.partsBytes / p.htmlBytes) * 100)}%`, `${Math.round((p.partsBytes / (2 * p.htmlBytes)) * 100)}%`])
console.log(['page', 'by hand B', 'tokens', 'sent twice', 'parts B', 'tokens', 'bytes', 'per page'].join('\t'))
for (const row of rows) console.log(row.join('\t'))
console.log(`median: parts are ${Math.round(median(pages.map((p) => p.partsBytes / p.htmlBytes)) * 100)}% of the bytes, ${Math.round(median(pages.map((p) => p.partsBytes / (2 * p.htmlBytes))) * 100)}% of what a page cost with its preview`)
