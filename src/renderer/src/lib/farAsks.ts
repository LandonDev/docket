import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import type { FarAsk } from '@server/shared/farAsks'
import { LOCAL_ENVIRONMENT_ID, WEB_ENVIRONMENT_ID, registry } from './connection/registry'
import { isWebMode } from './nativeWeb'
import { afterOpen } from './tcserver/openPhase'

/**
 * Asks answered from afar in a window (lane D1a, shared/farAsks.ts): every link to a host that keeps asks of his
 * other computers (the box) is asked `macBridge.far.list` when it opens and hears `macBridge.far` after. The box sends
 * only what this window may answer; an answer goes back on that link (`macBridge.far.decide`). This window's own
 * computer's asks are its local cards (lib/macBridge.ts), never here.
 */

type State = {
  /** By the link that said them. */
  byLink: Record<string, FarAsk[]>
}

const store = createStore<State>(() => ({ byLink: {} }))
export const farAsksStore = store

const setLink = (envId: string, asks: FarAsk[]): void => store.setState((s) => ({ byLink: { ...s.byLink, [envId]: asks } }))

let started = false
/** Listen on every remote link (desktop only); idempotent. */
export function startFarAsks(): void {
  if (started || isWebMode()) return
  started = true
  registry.onLink((link, event) => {
    if (link.environmentId === LOCAL_ENVIRONMENT_ID || link.environmentId === WEB_ENVIRONMENT_ID) return
    if (event !== 'added') return setLink(link.environmentId, [])
    // A host too old to keep asks, or a key that may answer none: nothing to show. A card, never the first paint:
    // the open's second phase asks.
    const ask = (): void =>
      afterOpen(link, () =>
        link.request<FarAsk[]>('macBridge.far.list', {}).then((asks) => setLink(link.environmentId, asks), () => setLink(link.environmentId, []))
      )
    link.onOpen(ask)
    link.onPush((push) => {
      if (push.push === 'macBridge.far') setLink(link.environmentId, push.asks)
    })
    if (link.connected) ask()
  })
}

/** Every far ask, one per id, oldest first, with the link to answer it on. */
export function farAsksOf(byLink: Record<string, FarAsk[]>): (FarAsk & { via: string })[] {
  const seen = new Set<string>()
  const out: (FarAsk & { via: string })[] = []
  for (const [via, asks] of Object.entries(byLink))
    for (const a of asks) {
      const key = `${a.computer}:${a.request.id}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ ...a, via })
    }
  return out.sort((a, b) => a.request.createdAt - b.request.createdAt)
}

export function useFarAsks(): (FarAsk & { via: string })[] {
  const byLink = useStore(store, (s) => s.byLink)
  return farAsksOf(byLink)
}

/** His answer, through the host that showed it. */
export function decideFarAsk(ask: FarAsk & { via: string }, allow: boolean): Promise<unknown> {
  const link = registry.link(ask.via)
  if (!link) return Promise.reject(new Error('not connected'))
  return link.request('macBridge.far.decide', { computer: ask.computer, id: ask.request.id, allow })
}
