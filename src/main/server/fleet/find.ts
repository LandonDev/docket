import { FLEET_HITS_MAX } from '@shared/contract-crosshost'
import type { SessionStatus } from '@shared/events'
import { LIVE_STATUSES } from '@shared/session-lifecycle'

/**
 * Which threads a list and a search show first, and how many (docs/agents/several-computers.md "Threads see the
 * fleet"). Order and count alone: every row given here has passed the read rule on its own computer.
 */

const wordsOf = (text: string): string[] => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? []

/** How well a thread's title answers a query, by its words, whatever their case and marks: 0 the title itself, 1 its
 *  start, 2 every word asked begins a word of it, in any order; 3 its title does not answer. */
export type TitleRank = 0 | 1 | 2 | 3
export function titleRanker(query: string): (title: string) => TitleRank {
  const asked = wordsOf(query)
  const joined = asked.join(' ')
  return (title) => {
    if (!asked.length) return 3
    const words = wordsOf(title)
    const whole = words.join(' ')
    if (whole === joined) return 0
    if (whole.startsWith(joined)) return 1
    return asked.every((a) => words.some((w) => w.startsWith(a))) ? 2 : 3
  }
}

/** Hits with the titles that answer first (exact, its start, its words), the rest as they came. */
export function titlesFirst<T extends { title: string }>(query: string, hits: readonly T[]): T[] {
  const rank = titleRanker(query)
  return hits.map((h) => [rank(h.title), h] as const).sort(([a], [b]) => a - b).map(([, h]) => h)
}

/** One answer's hits: FLEET_HITS_MAX by title and as many by words, so a common word in titles never hides what was said. */
export function cappedHits<T extends { title: string }>(query: string, hits: readonly T[]): T[] {
  const rank = titleRanker(query)
  const ordered = titlesFirst(query, hits)
  const at = ordered.findIndex((h) => rank(h.title) === 3)
  const titles = at < 0 ? ordered : ordered.slice(0, at)
  return [...titles.slice(0, FLEET_HITS_MAX), ...ordered.slice(titles.length, titles.length + FLEET_HITS_MAX)]
}

/** One computer's hits of `query` over the threads a reader may read, newest first: those whose title answers, then those whose
 *  words do. A thread found by its title alone has no snippet, and its last change for a time. */
export function hitsOf<S extends { id: string; title: string; updatedAt: number }>(
  query: string,
  threads: readonly S[],
  found: readonly { sessionId: string; snippet: string; ts: number }[]
): { thread: S; title: string; snippet: string; ts: number }[] {
  const rank = titleRanker(query)
  const byId = new Map(threads.map((s) => [s.id, s]))
  const said = new Map(found.map((h) => [h.sessionId, h]))
  const named = threads.filter((s) => rank(s.title) < 3)
  const names = new Set(named.map((s) => s.id))
  const rest = found.flatMap((h) => (names.has(h.sessionId) ? [] : (byId.get(h.sessionId) ?? [])))
  return cappedHits(query, [...named, ...rest].map((s) => ({ thread: s, title: s.title, snippet: said.get(s.id)?.snippet ?? '', ts: said.get(s.id)?.ts ?? s.updatedAt })))
}

/** Threads at work or waiting on him or their turn first, each part newest first. */
const live = (s: { status: SessionStatus }): boolean => LIVE_STATUSES.has(s.status) || s.status === 'queued'
export const liveFirst = (a: { status: SessionStatus; updatedAt: number }, b: { status: SessionStatus; updatedAt: number }): number =>
  Number(live(b)) - Number(live(a)) || b.updatedAt - a.updatedAt

/** What a list left out, and how to find it. `atLeast`: a computer gave as many rows as it gives, so it may hold more. */
export function olderNote(count: number, atLeast = false): string[] {
  if (!count && !atLeast) return []
  return [`${!count ? 'Some' : atLeast ? `At least ${count}` : count} older thread${count === 1 ? '' : 's'} not listed: search with query, by title or words.`]
}

