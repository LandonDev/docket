/**
 * What a page costs a thread to send (round seven, part K): bytes and an estimate of tokens, for a page written
 * by hand against the same page as parts. Tokens are bytes over 3.6, the estimate the count of his 646 stored
 * pages used (.temp-code/reports/r7-house-kit/corpus.md). The bench is made-up pages of the commonest shapes,
 * each written as threads write today and again as parts (src/shared/pageKit/bench/).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const BYTES_PER_TOKEN = 3.6

export interface BenchPage {
  readonly name: string
  readonly htmlBytes: number
  readonly partsBytes: number
}

const bytes = (text: string) => new TextEncoder().encode(text).length

/** Each bench pair: `<name>.html` and `<name>.json`. */
export function benchPages(dir: string): BenchPage[] {
  return readdirSync(dir)
    .filter((file) => file.endsWith('.html'))
    .sort()
    .map((file) => {
      const name = file.slice(0, -'.html'.length)
      return { name, htmlBytes: bytes(readFileSync(join(dir, file), 'utf8')), partsBytes: bytes(readFileSync(join(dir, `${name}.json`), 'utf8')) }
    })
}

export const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

export const tokens = (n: number) => Math.round(n / BYTES_PER_TOKEN)

// ── the field report ─────────────────────────────────────────────────

/** The file under the pages' root that holds one line a call. */
export const PAGE_CALLS_FILE = 'calls.jsonl'

/** One `html_preview` or `html_render` call, as the host records it: never a word of the page. */
export interface PageCall {
  readonly at: number
  readonly tool: 'html_preview' | 'html_render'
  /** How the page came. */
  readonly mode: 'parts' | 'html' | 'path'
  /** Whether it was a kit page (parts, or a .json file of them). */
  readonly kit: boolean
  /** The bytes the call itself carried: the parts, the HTML, or the path. */
  readonly bytes: number
  /** A file's size, when the page came by path: written once, named in each call. */
  readonly fileBytes?: number
  readonly findings: number
  readonly sessionId?: string
  readonly pageId?: string
}

export interface WeekReport {
  /** The Monday the week starts on, as YYYY-MM-DD (UTC). */
  readonly week: string
  readonly pages: number
  /** The share of published pages that were kit pages, 0 to 1. */
  readonly kitShare: number
  /** Median bytes a thread sent per published page: its previews since the thread's last page, and itself. */
  readonly bytesPerPage: number
  readonly findingsPerPage: number
}

const weekOf = (at: number) => {
  const day = new Date(at)
  day.setUTCHours(0, 0, 0, 0)
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7))
  return day.toISOString().slice(0, 10)
}

/** The calls of a `calls.jsonl`, skipping a torn or foreign line. */
export function readPageCalls(text: string): PageCall[] {
  return text.split('\n').flatMap((line) => {
    try {
      const call = JSON.parse(line) as PageCall
      return typeof call.at === 'number' && typeof call.bytes === 'number' && (call.tool === 'html_preview' || call.tool === 'html_render') ? [call] : []
    } catch {
      return []
    }
  })
}

/**
 * Week by week since `since`: pages published, how many were kit pages, and what one cost to send. A page's cost
 * is its own call plus every preview its thread made since its last page; a file named by path is counted once,
 * however many calls named it.
 */
export function fieldReport(calls: readonly PageCall[], since = 0): WeekReport[] {
  const pending = new Map<string, { bytes: number; files: number }>()
  const weeks = new Map<string, { kit: number; costs: number[]; findings: number }>()
  for (const call of [...calls].sort((a, b) => a.at - b.at)) {
    const key = call.sessionId ?? ''
    const sofar = pending.get(key) ?? { bytes: 0, files: 0 }
    sofar.bytes += call.bytes
    sofar.files = Math.max(sofar.files, call.fileBytes ?? 0)
    pending.set(key, sofar)
    if (call.tool !== 'html_render') continue
    pending.delete(key)
    if (call.at < since) continue
    const week = weeks.get(weekOf(call.at)) ?? { kit: 0, costs: [], findings: 0 }
    week.kit += call.kit ? 1 : 0
    week.costs.push(sofar.bytes + sofar.files)
    week.findings += call.findings
    weeks.set(weekOf(call.at), week)
  }
  return [...weeks.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, w]) => ({ week, pages: w.costs.length, kitShare: w.kit / w.costs.length, bytesPerPage: median(w.costs), findingsPerPage: w.findings / w.costs.length }))
}
