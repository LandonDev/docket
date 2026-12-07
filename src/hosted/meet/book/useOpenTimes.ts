import { useCallback, useEffect, useRef, useState } from 'react'
import type { Refused, Result } from '../api'
import type { Slots } from '../wire'
import type { More } from './OpenTimes'
import { RANGE_MS } from './times'

/**
 * His open starts, loaded 31 days a call (the most the service gives) from now on, a stretch more each time the list
 * nears its end or Later is pressed. A refusal the page must act on (the session lapsed, the page stopped) is handed
 * up; any other failure is said in the list's foot with Try again.
 */
export function useOpenTimes(read: (from: number, to: number) => Promise<Result<Slots>>, now: number, onLost?: (r: Refused) => void) {
  const [slots, setSlots] = useState<number[] | null>(null)
  const [more, setMore] = useState<More>({ loading: true, through: now, done: false })
  const busy = useRef(false)
  const through = useRef(now)
  const fresh = useRef<number[]>([])

  const loadMore = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    // `retried`: the failure a retry answers, so the page can keep its card while it works
    setMore((m) => ({ ...m, loading: true, failed: null, retried: m.failed ?? null }))
    const from = through.current
    const r = await read(from, from + RANGE_MS)
    busy.current = false
    if (!r.ok) {
      if (onLost && (r.code === 'session' || r.code === 'confirm' || r.code === 'paused' || r.code === 'ended' || r.code === 'gone')) return onLost(r)
      return setMore((m) => ({ ...m, loading: false, failed: r.message, retried: null }))
    }
    const got = r.value.slots.filter((s) => s >= from && s < from + RANGE_MS)
    fresh.current = got
    through.current = from + RANGE_MS
    setSlots((s) => [...new Set([...(s ?? []), ...got])].sort((a, b) => a - b))
    setMore({ loading: false, through: through.current, done: got.length === 0 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read])

  useEffect(() => {
    void loadMore()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** A time just taken leaves the list at once, so it is never offered again. */
  const forget = useCallback((start: number) => setSlots((s) => (s ? s.filter((x) => x !== start) : s)), [])

  return { slots, more, loadMore, forget }
}
