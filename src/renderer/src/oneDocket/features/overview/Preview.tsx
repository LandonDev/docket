import { useEffect, useState } from 'react'
import type { EventsPage } from '@server/shared/wire'
import { Button } from '../../../components/ui/button'
import { clockTime } from '../../../lib/duration'
import { markSessionsSeen } from '../../../lib/sessionSeen'
import { sessionStore } from '../../../lib/tcserver/store'
import type { EventRow } from '../../../lib/tcserver/types'
import { ModelMark } from '../../../surfaces/threads/ModelMark'
import type { FramePorts, ResultRef } from '../../ports'
import type { ResultsSnapshot } from '../results/entry'
import type { Item } from './model'
import { Host, Timing, Title, attention, detail } from './Thread'

function owner({ row }: Item) {
  const { sessionId, host } = row.ref
  const meta = sessionStore.metaOf(sessionId)
  if (meta?.environmentId !== row.environmentId || sessionStore.hostIdOf(row.environmentId) !== host || meta.updatedAt !== row.updatedAt)
    return
  return sessionStore.linkFor(sessionId)
}

// Read a short tail only on explicit preview. Never mount, subscribe or focus a session.
async function observe(item: Item) {
  const link = owner(item)
  if (!link) return
  const { sessionId } = item.row.ref
  const page = await link.request<EventRow[] | EventsPage>('session.events', { sessionId, afterSeq: 0, tail: 8 }, { retry: false })
  if (owner(item) !== link) return
  const rows = Array.isArray(page) ? page : page.rows
  let completion: number | undefined
  for (let i = rows.length - 1; i >= 0; i--) {
    const { seq, event, ephemeral, sessionId: id } = rows[i]
    if (id !== sessionId || ephemeral || !Number.isSafeInteger(seq) || seq <= 0) continue
    if (event.type === 'user-text') break
    if (event.type === 'assistant-text' && !event.delta && event.text.trim()) return { seq, text: event.text }
    if (event.type === 'turn-complete') {
      if (completion) break
      completion = seq
    }
  }
  return completion ? { seq: completion, text: '' } : undefined
}

async function updatePin(results: NonNullable<FramePorts['results']>, ref: ResultRef, saved: boolean, revision: number) {
  try {
    const outcome = await results.set(ref, saved, revision, crypto.randomUUID())
    if (outcome === 'applied') return
    if (outcome === 'conflict') return 'Saved results changed. Check the list and retry.'
  } catch {
    // A lost connection and a rejected write both allow a fresh attempt.
  }
  return 'Couldn’t update Review later. Check the connection and retry.'
}

function ResultActions({
  item,
  ports,
  results,
  open
}: {
  item: Item
  ports: FramePorts
  results?: ResultsSnapshot
  open: (seq?: number) => void
}) {
  const { row, pins } = item
  const [latest, show] = useState<Awaited<ReturnType<typeof observe>>>()
  const [message, say] = useState('')
  const [pending, setPending] = useState(false)
  const host = results?.hosts.find((h) => h.host === row.ref.host)
  const canEdit = host?.state === 'online' && host.writable && host.revision != null
  useEffect(() => {
    let active = true
    if (item.state === 'Finished' && item.host?.state === 'online')
      void observe(item)
        .then((result) => {
          if (active) show(result)
        })
        .catch(() => {
          if (active) say('Couldn’t load this result. Open the thread to retry.')
        })
    return () => {
      active = false
    }
  }, [item.key, row.updatedAt, item.state, item.host?.state])
  async function save(ref: ResultRef, saved: boolean) {
    if (!canEdit || !ports.results || pending) return
    say('')
    setPending(true)
    const error = await updatePin(ports.results, ref, saved, host.revision!)
    if (error) say(error)
    setPending(false)
  }
  return (
    <>
      {latest?.text && <p className="line-clamp-6 whitespace-pre-wrap">{latest.text}</p>}
      {item.unread && host?.writable !== false && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            if (owner(item) && host?.writable !== false) markSessionsSeen([row.ref.sessionId], row.updatedAt)
            else say('This thread changed. Check the latest update.')
          }}
        >
          Mark read
        </Button>
      )}
      {latest && !pins.some((p) => p.ref.seq === latest.seq) && canEdit && (
        <Button variant="outline" size="sm" disabled={pending} onClick={() => save({ ...row.ref, seq: latest.seq }, true)}>
          Review later
        </Button>
      )}
      {pins.map(({ ref, available, ts }, index) => (
        <div className="flex w-full flex-wrap items-center gap-1" key={ref.seq}>
          <time className="w-full text-xs tabular-nums text-muted-foreground" dateTime={new Date(ts).toISOString()}>
            {new Date(ts).toLocaleDateString(undefined, { dateStyle: 'medium' })} {clockTime(ts)}
          </time>
          <Button variant="outline" size="sm" disabled={!available} onClick={() => open(ref.seq)}>
            {available ? 'Saved result' : 'Unavailable result'}
            {pins.length > 1 ? ' ' + (index + 1) : ''}
          </Button>
          {canEdit && (
            <Button
              size="sm"
              variant="ghost"
              disabled={pending}
              aria-label={'Remove saved result' + (pins.length > 1 ? ' ' + (index + 1) : '')}
              onClick={() => save(ref, false)}
            >
              Remove
            </Button>
          )}
        </div>
      ))}
      {message && <p role="status">{message}</p>}
    </>
  )
}

export function Preview({
  item,
  now,
  ports,
  results,
  explicit,
  open,
  unavailable
}: {
  now: number
  unavailable: boolean
  item: Item
  ports: FramePorts
  results?: ResultsSnapshot
  explicit: boolean
  open: (seq?: number) => void
}) {
  const { row } = item
  const step = detail(item)
  return (
    <aside data-thread-preview="" aria-label="Thread preview" className="ov-preview" data-explicit={explicit}>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-muted-foreground">{item.space.name}</span>
        {explicit && (
          <Button size="sm" variant="ghost" onClick={() => ports.preview(null)}>
            Close
          </Button>
        )}
      </div>
      <h2>
        <Title item={item} />
      </h2>
      <Timing item={item} now={now} />
      {!attention(item) && step !== row.title && step !== item.state && <p>{step}</p>}
      {row.currentTask && row.latestStep && row.latestStep !== step && row.latestStep !== row.title && row.latestStep !== item.state && (
        <p className="text-muted-foreground">{row.latestStep}</p>
      )}
      <dl>
        {item.project && (
          <>
            <dt>Project</dt>
            <dd>{item.project}</dd>
          </>
        )}
        {item.master && (
          <>
            <dt>Master</dt>
            <dd>{item.master}</dd>
          </>
        )}
        <dt>Host</dt>
        <dd>
          <Host item={item} />
        </dd>
        {row.model && (
          <>
            <dt>Model</dt>
            <dd>
              <ModelMark meta={row} effort />
            </dd>
          </>
        )}
        {row.total != null && row.done != null && (
          <>
            <dt>Tasks</dt>
            <dd>
              {row.done} of {row.total}
            </dd>
          </>
        )}
      </dl>
      <div className="flex flex-wrap gap-2">
        {!unavailable && (
          <Button size="sm" onClick={() => open()}>
            Open thread
          </Button>
        )}
        {explicit && (
          <ResultActions
            key={JSON.stringify([item.key, row.updatedAt, item.host?.state, item.state])}
            {...{ item, ports, results, open }}
          />
        )}
      </div>
    </aside>
  )
}
