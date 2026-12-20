import type { SisterExchange, SisterPush, SisterView } from '@shared/contract-sister'
import type { SisterPick } from '@shared/sister'
import { useEffect, useState } from 'react'
import { registry } from '../../../lib/connection'

/**
 * A master's sister as this window sees her: one `sister.get` on the master's host, then the `sister` push, which the
 * host sends only to a socket that asked for this master (docs/agents/sister.md). Her id never reaches the window.
 */
export type SisterState = { phase: 'loading' } | { phase: 'failed'; error: string } | { phase: 'ready'; view: SisterView }

/**
 * The only calls her face makes: her own, each naming the master. Anything else is refused here before it reaches a
 * link, so no press on her page can send to the master or to any thread (Tell the master writes a draft, tell.ts).
 */
export const SISTER_WINDOW_METHODS = ['sister.get', 'sister.open', 'sister.model', 'sister.stop', 'sister.startOver', 'sister.restore', 'sister.seen'] as const

export const call = <T,>(environmentId: string, method: (typeof SISTER_WINDOW_METHODS)[number], params: Record<string, unknown>): Promise<T> => {
  if (!(SISTER_WINDOW_METHODS as readonly string[]).includes(method)) return Promise.reject(new Error(`The sister's face makes no ${String(method)} call.`))
  const link = registry.link(environmentId)
  return link ? link.request<T>(method as never, params as never, { retry: false }) : Promise.reject(new Error(OUT_OF_REACH))
}

/** One exchange into the view: replaced by id, or added at the end. */
export function withExchange(view: SisterView, exchange: SisterExchange): SisterView {
  const at = view.exchanges.findIndex((e) => e.id === exchange.id)
  const exchanges = at >= 0 ? view.exchanges.map((e, i) => (i === at ? exchange : e)) : [...view.exchanges, exchange].sort((a, b) => a.id - b.id)
  return { ...view, exists: true, exchanges }
}

/** An older page in front of the view: exchanges it already holds are kept as they are; `more` is the page's. */
export function withEarlier(view: SisterView, page: SisterView): SisterView {
  const known = new Set(view.exchanges.map((e) => e.id))
  return { ...view, exchanges: [...page.exchanges.filter((e) => !known.has(e.id)), ...view.exchanges], more: page.more }
}

/**
 * A failure in his words. A computer on an older Docket does not know the call at all (its schema refuses it): say
 * so and what to do, never the raw error. Any other is the host's own sentence.
 */
export function sisterFailureWords(error: string, host: string | null): string {
  if (olderDocket(error)) return `Update Docket on ${host ?? "the master's computer"} to ask its sister.`
  if (error === OUT_OF_REACH) return `${host ?? "The master's computer"} is out of reach.`
  return error
}

/**
 * The one shape that means an older Docket: its request schema refused the method itself. The host answers
 * `bad request: <the schema's issues>` (src/main/server/index.ts), and the issue sits on the path `["method"]`. A bad
 * parameter of a call the host does know has another path, and any other error is the host's own sentence.
 */
export const olderDocket = (error: string): boolean => /^bad request:/.test(error) && /"path":\s*\[\s*"method"\s*\]/.test(error)

const OUT_OF_REACH = 'Its computer is out of reach.'

/** The host's refusal of a question sent while she answers (src/main/server/sister/open.ts `SISTER_BUSY`): the question waits, it is no failure. */
export const sisterBusy = (error: string): boolean => error.startsWith('She is answering')

export function useSister(masterId: string, environmentId: string): { state: SisterState; reload: () => void; earlier: () => Promise<void> } {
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
  const earlier = async (): Promise<void> => {
    if (state.phase !== 'ready') return
    const oldest = state.view.exchanges[0]?.id
    if (oldest === undefined) return
    const page = await call<SisterView>(environmentId, 'sister.get', { masterId, before: oldest })
    setState((now) => (now.phase === 'ready' ? { phase: 'ready', view: withEarlier(now.view, page) } : now))
  }
  return { state, reload: () => setRound((n) => n + 1), earlier }
}

export const sisterCalls = {
  open: (environmentId: string, masterId: string, text: string) => call<{ ok: true }>(environmentId, 'sister.open', { masterId, text }),
  stop: (environmentId: string, masterId: string) => call<{ ok: true }>(environmentId, 'sister.stop', { masterId }),
  startOver: (environmentId: string, masterId: string) => call<{ ok: true }>(environmentId, 'sister.startOver', { masterId }),
  restore: (environmentId: string, masterId: string) => call<{ ok: true }>(environmentId, 'sister.restore', { masterId }),
  model: (environmentId: string, masterId: string, pick: SisterPick) => call<{ ok: true }>(environmentId, 'sister.model', { masterId, pick }),
  seen: (environmentId: string, masterId: string, to: number) => call<{ ok: true }>(environmentId, 'sister.seen', { masterId, to })
}
