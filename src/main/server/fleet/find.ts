import { FLEET_HITS_MAX, FLEET_LIST_MAX } from '@shared/contract-crosshost'
import type { ProviderId } from '@shared/catalog'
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

/** One answer's hits: the FLEET_HITS_MAX titles that answer best, then as many more whose words were found (they have a
 *  snippet), whatever their titles, in the order of `said`: a common word in titles never hides what was said. */
export function cappedHits<T extends { title: string; snippet: string }>(query: string, hits: readonly T[], said: readonly T[] = hits): T[] {
  const rank = titleRanker(query)
  const titles = titlesFirst(query, hits.filter((h) => rank(h.title) < 3)).slice(0, FLEET_HITS_MAX)
  const taken = new Set(titles)
  return [...titles, ...said.filter((h) => h.snippet && !taken.has(h)).slice(0, FLEET_HITS_MAX)]
}

/** The rows a computer asks its index for: enough for both sets of places, when every thread is found in its messages and
 *  again in its notes. */
export const INDEX_ROWS = FLEET_HITS_MAX * 4

/** One computer's hits of `query` over the threads a reader may read, given newest first, one a thread, with the first
 *  row the index found in it. A thread found by its title alone has no snippet, and its last change for a time. */
export function hitsOf<S extends { id: string; title: string; updatedAt: number }>(
  query: string,
  threads: readonly S[],
  found: readonly { sessionId: string; snippet: string; ts: number }[]
): { thread: S; title: string; snippet: string; ts: number }[] {
  const rank = titleRanker(query)
  const byId = new Map(threads.map((s) => [s.id, s]))
  const said = new Map<string, { thread: S; title: string; snippet: string; ts: number }>()
  for (const { sessionId, snippet, ts } of found) {
    const thread = byId.get(sessionId)
    if (thread && !said.has(sessionId)) said.set(sessionId, { thread, title: thread.title, snippet, ts })
  }
  const named = threads.filter((s) => rank(s.title) < 3).map((s) => said.get(s.id) ?? { thread: s, title: s.title, snippet: '', ts: s.updatedAt })
  return cappedHits(query, named, [...said.values()])
}

/** Threads at work or waiting on him or their turn first, each part newest first. */
const live = (s: { status: SessionStatus }): boolean => LIVE_STATUSES.has(s.status) || s.status === 'queued'
export const liveFirst = (a: { status: SessionStatus; updatedAt: number }, b: { status: SessionStatus; updatedAt: number }): number =>
  Number(live(b)) - Number(live(a)) || b.updatedAt - a.updatedAt

/** The bytes of a list a harness hands its model whole: Codex cuts the middle out of a tool's answer past about 12,000,
 *  Claude Code hands over none of one past 25,000 tokens (both seen on his threads, 2026-12-22). */
const listBytes = (provider: ProviderId): number => (provider === 'codex' ? 11_000 : 40_000)
const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value)) + 1

/** The first of `rows` that fit in one answer to a thread on `provider` (FLEET_LIST_MAX at most), then the notes: how many
 *  are left out, and `notes`. `beside`: what else the answer says. */
export function fittedList(provider: ProviderId, rows: readonly Record<string, unknown>[], notes: readonly string[], atLeast = false, beside: unknown = null): Record<string, unknown>[] {
  const said = notes.map((note) => ({ note }))
  let room = listBytes(provider) - bytesOf(said) - bytesOf(beside) - 200
  const fits = rows.slice(0, FLEET_LIST_MAX).findIndex((row) => (room -= bytesOf(row)) < 0)
  const listed = rows.slice(0, fits < 0 ? FLEET_LIST_MAX : fits)
  return [...listed, ...olderNote(rows.length - listed.length, atLeast).map((note) => ({ note })), ...said]
}

/** What a list left out, and how to find it. `atLeast`: a computer gave as many rows as it gives, so it may hold more. */
export function olderNote(count: number, atLeast = false): string[] {
  if (!count && !atLeast) return []
  return [`${!count ? 'Some' : atLeast ? `At least ${count}` : count} older thread${count === 1 ? '' : 's'} not listed: search with query, by title or words.`]
}
