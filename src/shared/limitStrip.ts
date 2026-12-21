import { needEnds } from './needEnds'
import type { Failure, SessionMeta } from './events'
import { limitOutWords, limitStopsOf, limitSubject, stopWhyOf, type StoppedMeta as LimitStopMeta } from './limitResume'
import { sameReset } from './usageMeter'

/**
 * A usage limit that stopped threads, as one line with its fix
 * (docs/agents/provider-traffic.md "The limits strip"): what is out, until
 * when, how many threads stopped on it, and the two presses. The rail's
 * strip (chrome/LimitStrip.tsx) reads every thread; a master's board reads
 * its batch's. Both get their words here, so the fact reads the same in
 * both places. Pure: the phone can port it word for word.
 */

/** A reset read from the provider longer ago than this is "about": two missed polls of Claude's ten-minute usage cache. */
export const RESET_FRESH_MS = 25 * 60_000

export type LimitPress = 'resume' | 'fallback'

/** The thread's notice row when his press moved it and its continue went out: one line, no period, as every notice reads. */
export const RESUMED_ON_OPUS_WORDS = 'Resumed on Opus 5.6 after Fable ran out'

/** The button's words. A press that reaches fewer threads than the line counts says how many ("Resume 2",
 *  "Resume 2 as Opus"): it never says "all" for a part. One thread needs no "all". */
export function limitPressLabel(press: LimitPress, count: number, total = count): string {
  const part = count < total
  if (press === 'fallback') return part ? `Resume ${count} as Opus` : 'Resume as Opus'
  return part ? `Resume ${count}` : count === 1 ? 'Resume' : 'Resume all'
}

export interface LimitLine {
  /** Provider and what is out: stable while the limit lasts. */
  key: string
  provider: SessionMeta['provider']
  /** What is out: "Fable", "5-hour", "weekly", "credits". */
  name: string
  /** "Fable is out until 3:10 PM"; "Fable is back" once every stopped thread has room. At most 60 characters with a clock that prints a weekday.
   *  "until" and "about" are tied to the time by no-break spaces, so a narrow line wraps before "until". */
  title: string
  /** "3 threads stopped", or "3 threads resume then" when the host resumes them all by itself at that one time: said
   *  only of a reset the host will still be waiting at, days off or not. */
  detail: string
  /** The reset the title names: the soonest still ahead among the threads that wait for room; null when none is known or room is back. */
  resetsAt: number | null
  /** The title says "about": the host's read of the reset is old or undated. */
  about: boolean
  /** The accounts the threads stopped on. */
  accounts: string[]
  /** Every thread stopped on it. */
  ids: string[]
  /** The threads each press acts on; an empty list is a press not offered. */
  presses: Record<LimitPress, string[]>
  /** Some thread waits for him: the host resumes it no more, or never did. False when every one resumes by itself. */
  needsHim: boolean
}

type StoppedMeta = LimitStopMeta & Partial<Pick<SessionMeta, 'status' | 'canContinue' | 'parentId' | 'treeHasPaused'>>

/** A thread the strip counts: stopped on a usage limit, and not moving again. A thread a press has just
 *  continued keeps its failure until its first new row; `canContinue` is already false, and it has left. */
const isLimitStop = (s: StoppedMeta): boolean => !s.archived && s.canContinue !== false && !!s.failure?.limit && stopWhyOf(s.failure) === 'limit'

const threadsWord = (n: number): string => `${n} ${n === 1 ? 'thread' : 'threads'}`

/** "Fable is back", "5-hour usage is back", "Credits are back". */
const backWords = (name: string): string => `${limitSubject(name)} ${name === 'credits' ? 'are' : 'is'} back`

/**
 * One line per limit that has stopped threads, most threads first; empty
 * when nothing is stopped, and then nothing shows. `clock` prints a time in
 * the reader's zone. Resume all acts on the threads whose model has room
 * now and that the host is not already resuming by itself; Resume as Opus
 * on the Fable threads with no room while Opus 5.6 has
 * some, as the host's own fallback does: never on a thread Fable can take.
 */
export function limitLinesOf(sessions: readonly StoppedMeta[], clock: (at: number) => string, now = Date.now()): LimitLine[] {
  const stopped = sessions.filter(isLimitStop)
  const byId = new Map(stopped.map((s) => [s.id, s]))
  return limitStopsOf(stopped).map((group) => {
    const stops = group.sessionIds.map((id) => byId.get(id)!.failure!)
    // A thread of a tree he paused is his Resume's, never a press's.
    const ids = (keep: (failure: Failure) => boolean): string[] => group.sessionIds.filter((id, i) => byId.get(id)?.treeHasPaused !== true && keep(stops[i]))
    const waiting = stops.filter((f) => f.limit?.room !== true)
    const back = waiting.length === 0
    // The soonest reset still ahead among the threads that wait: one with room keeps its last time, which says nothing now.
    const ahead = waiting.flatMap((f) => (f.limit?.resetsAt != null && f.limit.resetsAt > now ? [f.limit.resetsAt] : []))
    const resetsAt = ahead.length > 0 ? Math.min(...ahead) : null
    // The oldest read behind the time shown decides "about".
    const reads = waiting.filter((f) => f.limit?.resetsAt === resetsAt).map((f) => f.limit?.asOf ?? null)
    const about = resetsAt !== null && reads.some((at) => at === null || now - at > RESET_FRESH_MS)
    // "then" only when every waiting thread has that one reset: a later one would make it a promise not kept. And
    // only while the host will still be waiting then: its stamp says when it gives the stop up (`resume.until`; an
    // older host's stamp has none, and is taken at its word).
    const together = resetsAt !== null && waiting.every((f) => sameReset(f.limit?.resetsAt ?? null, resetsAt) && (f.resume?.until === undefined || resetsAt <= f.resume.until))
    const manual = stops.some((f) => f.resume?.state !== 'owed')
    const n = threadsWord(stops.length)
    const resume = stops.length === 1 ? 'resumes' : 'resume'
    return {
      key: `${group.provider}:${group.name}`,
      provider: group.provider,
      name: group.name,
      title: back ? backWords(group.name) : `${limitOutWords(group.name)}${resetsAt !== null ? ` until\u00a0${about ? 'about\u00a0' : ''}${clock(resetsAt)}` : ''}`,
      detail: manual ? `${n} stopped` : back ? `${n} resuming` : together ? `${n} ${resume} then` : `${n} ${resume} when it is back`,
      resetsAt,
      about,
      accounts: group.accounts,
      ids: group.sessionIds,
      // A thread with room that the host still owes a resume is on its way already: no press for it, so a block
      // never says "resuming" over a button that asks him to.
      presses: {
        resume: ids((f) => f.limit?.room === true && f.resume?.state !== 'owed'),
        fallback: ids((f) => f.limit?.fallback === true && f.limit.room !== true)
      },
      needsHim: stops.some((f, i) => f.resume?.state !== 'owed' && !needEnds.limit(byId.get(group.sessionIds[i])?.status ?? 'error', f.limit, now))
    }
  })
}

/**
 * The roots whose tree's every failed thread is a limit stop: the strip
 * says them with their fix, so the Failed banner leaves them out and
 * nothing is said twice. A tree with any other failure stays the banner's.
 */
export function limitOnlyRoots(sessions: readonly StoppedMeta[], rootIdOf?: (id: string) => string): Set<string> {
  const byId = new Map(sessions.map((s) => [s.id, s]))
  // A caller whose list is not every thread (the banner holds only what it may name) gives its store's own walk.
  const rootOf = (s: StoppedMeta): string => {
    if (rootIdOf) return rootIdOf(s.id)
    let at = s
    // A parent the list does not hold ends the walk; so does a loop.
    for (let hops = 0; at.parentId && hops < 64; hops++) {
      const parent = byId.get(at.parentId)
      if (!parent) break
      at = parent
    }
    return at.id
  }
  const limit = new Set<string>()
  const other = new Set<string>()
  for (const s of sessions) {
    if (s.archived || !s.canContinue) continue
    ;(isLimitStop(s) ? limit : other).add(rootOf(s))
  }
  return new Set([...limit].filter((id) => !other.has(id)))
}
