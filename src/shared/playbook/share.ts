/**
 * What his playbook costs in a prompt (docs/agents/master-playbook.md "Bytes"): each share has a cap, lines go in his
 * order, and the ones past the cap are counted, never cut in the middle. No imports, so the standing rules' words
 * (standingRules.ts) can use it without a cycle through the page.
 */

/** His page in a master's prompt, at most (promptBudget.ts `claude.master` was raised by this). */
export const MASTER_SHARE = 2048
/** His batch lines in a batch thread's first message, at most. */
export const BATCH_SHARE = 1024

export const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length

/** Lines in his order until the next would pass `cap` with the count line; `wrap` builds the whole text, so the cap covers all of it. */
export function fitLines(lines: readonly string[], cap: number, wrap: (kept: string[], more: number) => string): string {
  for (let n = lines.length; n >= 0; n--) {
    const text = wrap(lines.slice(0, n), lines.length - n)
    if (utf8Bytes(text) <= cap) return text
  }
  return ''
}

/** The line that stands for those left out. */
export const moreWords = (n: number): string => `(and ${n} more line${n === 1 ? '' : 's'} of his, on his playbook page)`

/** His batch lines as a batch thread's block prints them, first, at most `cap` bytes as bullets. */
export function batchShare(his: readonly string[], cap = BATCH_SHARE): string[] {
  const text = fitLines(his, cap, (kept, more) => [...kept, ...(more ? [moreWords(more)] : [])].map((l) => `- ${l}`).join('\n'))
  return text ? text.split('\n').map((l) => l.slice(2)) : []
}
