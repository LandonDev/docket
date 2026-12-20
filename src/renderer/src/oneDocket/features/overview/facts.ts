import { useSyncExternalStore } from 'react'
import { needWords, needsOf } from '@shared/mastersRules'
import { noFinishWords, stageWords } from '@shared/etaWords'
import type { ReviewSummary } from '@shared/contract-reviews'
import { reviewLine } from '@shared/reviewWords'
import { clockTime } from '../../../lib/duration'
import { STATUS_WORD, threadStateOf } from '../../../components/ui/status'
import { masterFeed } from '../../../lib/masters'
import { causeWords } from '../../../surfaces/threads/master/boardModel'
import { needMark } from '../needMark'
import { liveForecast, section, type Item } from './model'

/**
 * What a row needs or waits on, else its newest step: the words beside a mark. Never why its batch has no
 * finish, which is its progress line's to say (activity/progress.tsx `finishOf`).
 */
export function needDetail({ row, state }: Item) {
  if (row.askNeed) return row.askNeed
  if (row.heldNeed) return row.heldNeed
  if (row.wait) return causeWords(row.wait, row.model ?? '')
  return [row.latestStep, row.currentTask].find((line) => line && line !== row.title) || state
}
/** A row's one line where it has no progress line of its own (the list beside a peek): a batch with no finish says why. */
export function detail(item: Item) {
  const { row } = item
  return !row.askNeed && !row.heldNeed && row.heldBy ? noFinishWords(row.heldBy) : needDetail(item)
}
export function attention({ row, state }: Item) {
  const own = threadStateOf(row.status)
  const mark = ['idle', 'done', 'working', 'watching'].includes(own) && state === 'Needs you' ? 'waiting' : own
  return ['waiting', 'failed', 'queued', 'stopped', 'paused'].includes(mark) ? mark : null
}

/** A waiting row whose every need he cleared by hand: nothing on it, below it or in its master's brief asks him. */
export function quietNeed({ row, state }: Item) {
  return !!row.needCleared && !row.needsYou && state !== 'Needs you'
}

const ignore = () => () => {}
export function useMasterNeed(item: Item, now: number, visible: boolean) {
  const enabled = visible && item.row.isMaster
  return useSyncExternalStore(enabled ? masterFeed.subscribe : ignore, () => {
    if (!enabled) return
    const { host, sessionId } = item.row.ref
    const brief = masterFeed.getSnapshot().masters.find((m) => m.hostId === host && m.brief.id === sessionId)?.brief
    const cleared = item.row.clearedOfMaster
    const need = brief && needsOf(brief, now, cleared && { ask: cleared.ask, thread: (t) => cleared.threads.includes(t.id), failure: cleared.failure })[0]
    return need && needWords(need)
  })
}

/** Where a row's job stands, in one phrase: out of reach, stalled, finishing, else where its review stands
 *  ("In review, round 2: Opus 8, Astra reading 12 min", `review`: useLiveReview), else its stage's word. */
export function timingStatus(item: Item, review?: ReviewSummary | null, now?: number) {
  const { host, row } = item
  if (!host || host.state === 'offline' || host.state === 'stale') return 'Offline'
  if (row.stalled) return 'Stalled'
  if (row.phase === 'finishing' || row.forecast?.finishing) return 'Finishing'
  // A reading seat's minutes move with the page's minute clock (`now`).
  if (review) return reviewLine(review, { clock: (at) => clockTime(at), now: now || undefined })
  return (liveForecast(item) && stageWords(row.job?.now)) || undefined
}

export function facts(item: Item, need?: string, posted?: string) {
  const { row } = item
  const mark = need ? 'waiting' : attention(item)
  const shown = mark && needMark(mark, !need && quietNeed(item))
  const seen = new Set([row.title, section(item), shown && (shown.word ?? STATUS_WORD[shown.state]), timingStatus(item)])
  function once(text?: string | null) {
    const line = text?.trim()
    if (!line || seen.has(line)) return
    seen.add(line)
    return line
  }
  const reason = mark ? once(need || needDetail(item)) : undefined
  // Keep the elapsed time beside the command when it also supplied latestStep.
  const busy = once(row.busyWith?.line)
  const status = once(posted || row.latestStep || (!mark && row.currentTask) || undefined)
  return { mark, shown, reason, status, busy }
}
