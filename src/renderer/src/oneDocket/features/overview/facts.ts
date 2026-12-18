import { useSyncExternalStore } from 'react'
import { needWords, needsOf } from '@shared/mastersRules'
import { noFinishWords, stageWords } from '@shared/etaWords'
import { STATUS_WORD, threadStateOf } from '../../../components/ui/status'
import { masterFeed } from '../../../lib/masters'
import { causeWords } from '../../../surfaces/threads/master/boardModel'
import { liveForecast, section, type Item } from './model'

export function detail({ row, state, held }: Item) {
  if (held) return held === 1 ? '1 item in Outbox' : held + ' items in Outbox'
  if (row.heldBy) return noFinishWords(row.heldBy)
  if (row.wait) return causeWords(row.wait, row.model ?? '')
  return [row.latestStep, row.currentTask].find((line) => line && line !== row.title) || state
}
export function attention({ row, state }: Item) {
  const own = threadStateOf(row.status)
  const mark = ['idle', 'done', 'working', 'watching'].includes(own) && state === 'Needs you' ? 'waiting' : own
  return ['waiting', 'failed', 'queued', 'stopped', 'paused'].includes(mark) ? mark : null
}

const ignore = () => () => {}
export function useMasterNeed(item: Item, now: number, visible: boolean) {
  const enabled = visible && item.row.isMaster
  return useSyncExternalStore(enabled ? masterFeed.subscribe : ignore, () => {
    if (!enabled) return
    const { host, sessionId } = item.row.ref
    const brief = masterFeed.getSnapshot().masters.find((m) => m.hostId === host && m.brief.id === sessionId)?.brief
    const need = brief && needsOf(brief, now)[0]
    return need && needWords(need)
  })
}

export function timingStatus(item: Item) {
  const { host, row } = item
  if (!host || host.state === 'offline' || host.state === 'stale') return 'Offline'
  if (row.stalled) return 'Stalled'
  if (row.phase === 'finishing' || row.forecast?.finishing) return 'Finishing'
  return (liveForecast(item) && stageWords(row.job?.now)) || undefined
}

export function facts(item: Item, need?: string, posted?: string) {
  const { row } = item
  const mark = need ? 'waiting' : attention(item)
  const seen = new Set([row.title, section(item), mark && STATUS_WORD[mark], timingStatus(item)])
  function once(text?: string | null) {
    const line = text?.trim()
    if (!line || seen.has(line)) return
    seen.add(line)
    return line
  }
  const reason = mark ? once(need || detail(item)) : undefined
  // Keep the elapsed time beside the command when it also supplied latestStep.
  const busy = once(row.busyWith?.line)
  const status = once(posted || row.latestStep || (!mark && row.currentTask) || undefined)
  return { mark, reason, status, busy }
}
