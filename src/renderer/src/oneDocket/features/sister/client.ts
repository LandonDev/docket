import type { SisterExchange, SisterPush, SisterView } from '@shared/contract-sister'
import type { SisterPick } from '@shared/sister'
import { useEffect, useState } from 'react'
import { registry } from '../../../lib/connection'

/**
 * A master's sister as this window sees her: one `sister.get` on the master's host, then the `sister` push, which the
 * host sends only to a socket that asked for this master (docs/agents/sister.md). Her id never reaches the window.
 */
export type SisterState = { phase: 'loading' } | { phase: 'failed'; error: string } | { phase: 'ready'; view: SisterView }

const call = <T,>(environmentId: string, method: string, params: Record<string, unknown>): Promise<T> => {
  const link = registry.link(environmentId)
  return link ? link.request<T>(method as never, params as never, { retry: false }) : Promise.reject(new Error('Its computer is out of reach.'))
}

/** One exchange into the view: replaced by id, or added at the end. */
export function withExchange(view: SisterView, exchange: SisterExchange): SisterView {
  const at = view.exchanges.findIndex((e) => e.id === exchange.id)
  const exchanges = at >= 0 ? view.exchanges.map((e, i) => (i === at ? exchange : e)) : [...view.exchanges, exchange].sort((a, b) => a.id - b.id)
  return { ...view, exists: true, exchanges }
}

export function useSister(masterId: string, environmentId: string): { state: SisterState; reload: () => void } {
  const [state, setState] = useState<SisterState>({ phase: 'loading' })
  const [round, setRound] = useState(0)
  useEffect(() => {
    let live = true
    const link = registry.link(environmentId)
    const off = link?.onPush((push) => {
      const p = push as SisterPush | { push: string }
      if (p.push !== 'sister' || !('masterId' in p) || p.masterId !== masterId) return
      setState((now) => (now.phase !== 'ready' ? now : 'view' in p ? { phase: 'ready', view: p.view } : { phase: 'ready', view: withExchange(now.view, p.exchange) }))
    })
    call<SisterView>(environmentId, 'sister.get', { masterId }).then(
      (view) => live && setState({ phase: 'ready', view }),
      (err: unknown) => live && setState({ phase: 'failed', error: err instanceof Error ? err.message : String(err) })
    )
    return () => {
      live = false
      off?.()
    }
  }, [masterId, environmentId, round])
  return { state, reload: () => setRound((n) => n + 1) }
}

export const sisterCalls = {
  open: (environmentId: string, masterId: string, text: string) => call<{ ok: true }>(environmentId, 'sister.open', { masterId, text }),
  stop: (environmentId: string, masterId: string) => call<{ ok: true }>(environmentId, 'sister.stop', { masterId }),
  model: (environmentId: string, masterId: string, pick: SisterPick) => call<{ ok: true }>(environmentId, 'sister.model', { masterId, pick }),
  seen: (environmentId: string, masterId: string, to: number) => call<{ ok: true }>(environmentId, 'sister.seen', { masterId, to })
}
