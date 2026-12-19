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
