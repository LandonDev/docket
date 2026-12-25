/**
 * How much of a child's words its parent gets: in the settle report that wakes it, in wait_for_agent's answer and in
 * check_agent's. The last message comes first: it opens with the conclusion, so a long one keeps its start and its end,
 * and the cut says how much is gone and who has it. Earlier messages fill what room is left. `id` is the child's, as
 * the reader names it; a far host leaves it out, for its reader knows the thread by another id.
 */
export const REPORT_WORDS_MAX = 1_200
export const WAIT_WORDS_MAX = 8_000
export const CHECK_WORDS_MAX = 2_000

/** Whether a cut at `at` would split a character: a pair, or one joined to what it stands on. */
const splits = (text: string, at: number): boolean =>
  at > 0 && at < text.length && (/^[\udc00-\udfff]/.test(text[at]) || /^[\p{M}\u200d\ufe0f\u{1f3fb}-\u{1f3ff}]/u.test(text.slice(at, at + 2)) || text[at - 1] === '\u200d')
const before = (text: string, at: number): number => {
  while (splits(text, at)) at--
  return at
}
const after = (text: string, at: number): number => {
  while (splits(text, at)) at++
  return at
}

const cutMark = (n: number, id?: string): string => `\n[… ${n.toLocaleString('en-US')} characters cut here; app_read_thread${id ? ` ${id}` : ''} has the whole reply …]\n`

/** The messages of a child's turn, in order, in `max` characters and the line that marks a cut. */
export function cutWords(said: string[], max: number, id?: string): string {
  const all = said.join('\n')
  if (all.length <= max) return all
  const last = said.at(-1) ?? ''
  if (last.length > max) {
    const share = Math.ceil(max * 0.7)
    const head = before(last, share)
    const tail = after(last, last.length - max + share)
    return `${last.slice(0, head).trimEnd()}${cutMark(tail - head, id)}${last.slice(tail).trimStart()}`
  }
  const from = after(all, all.length - max)
  return `${cutMark(from, id).trimStart()}${all.slice(from)}`
}
