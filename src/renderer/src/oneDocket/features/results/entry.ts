import {
  ReviewPinAnswerSchema,
  ReviewPinsSchema,
  SetReviewPinSchema,
  type ResultRef,
  type ReviewPinsPush,
  type ReviewPinsSnapshot,
  type SetReviewPin
} from '@shared/contract-reviewPins'
import type { ServerPush } from '../../../lib/tcserver/types'
import type { EnvLink } from '../../../lib/connection/link'
import {
  LOCAL_ENVIRONMENT_ID,
  registry,
  WEB_ENVIRONMENT_ID
} from '../../../lib/connection/registry'

type HostState = 'offline' | 'unsupported' | 'denied' | 'loading' | 'stale' | 'online'
type Outcome =
  'applied' | 'conflict' | 'unavailable' | 'unsaved' | 'denied' | 'unsupported' | 'offline'
type Change = SetReviewPin & { state: Exclude<Outcome, 'applied'> | 'pending' }
export type ResultsHost = {
  host: string
  environmentId: string
  state: HostState
  writable: boolean
  revision: number | null
}
export type ResultsSnapshot = {
  version: 1
  hosts: readonly ResultsHost[]
  pins: readonly ReviewPinsSnapshot['pins'][number][]
  changes: readonly Change[]
}
export type { ResultRef }

const key = (ref: ResultRef) => JSON.stringify([ref.host, ref.sessionId, ref.seq])

function connectHost(link: EnvLink, publish: () => void) {
  const env = link.environmentId
  let host = ''
  let state: HostState = 'offline'
  let writable = false
  let confirmed: ReviewPinsSnapshot | null = null
  const changes = new Map<string, Change>()
  let generation = 0
  let reading = false
  let dirty = false
  let disposed = false
  let watching = false

  function clear() {
    confirmed = null
    changes.clear()
  }

  function interrupt() {
    generation++
    watching = false
    reading = dirty = writable = false
    for (const [id, change] of changes) {
      if (change.state === 'pending') changes.set(id, { ...change, state: 'unsaved' })
    }
  }

  function block(reason: 'denied' | 'offline' | 'unsupported') {
    interrupt()
    state = reason
    if (reason === 'denied') clear()
    publish()
  }

  async function refresh() {
    if (
      disposed ||
      !link.connected ||
      state === 'unsupported' ||
      state === 'denied' ||
      state === 'offline'
    )
      return
    if (reading) {
      dirty = true
      return
    }
    const current = generation
    reading = true
    watching = true
    try {
      const value = await link.request('reviewPins.list', {}, { retry: false })
      if (current !== generation || dirty) return
      const list = ReviewPinsSchema.parse(value)
      if (list.pins.some((p) => p.ref.host !== host)) throw Error('Wrong result host')
      confirmed = list
      state = 'online'
      const saved = new Set(list.pins.map((p) => key(p.ref)))
      for (const [id, change] of changes) {
        if (change.state !== 'pending' && saved.has(id) === change.saved) changes.delete(id)
      }
    } catch (error) {
      if (current !== generation) return
      if (/forbidden|unauthorized/i.test(String(error))) return block('denied')
      state = 'stale'
    } finally {
      if (current === generation) {
        reading = false
        publish()
        if (dirty) {
          dirty = false
          void refresh()
        }
      }
    }
  }

  function open() {
    const hello = link.transport?.hello
    if (!link.connected || !hello) return block('offline')
    interrupt()
    if (host !== hello.environmentId) clear()
    host = hello.environmentId
    if (!host || (env !== LOCAL_ENVIRONMENT_ID && env !== WEB_ENVIRONMENT_ID && env !== host))
      return block('denied')
    if (!hello.features?.includes('reviewPins')) return block('unsupported')
    writable = hello.caps.includes('operate') || hello.caps.includes('admin')
    state = 'loading'
    publish()
    void refresh()
  }

  async function set(change: SetReviewPin): Promise<Outcome> {
    if (disposed || change.ref.host !== host) return 'unavailable'
    const id = key(change.ref)
    const current = generation
    if (state === 'denied' || (state === 'online' && !writable)) return 'denied'
    if (changes.get(id)?.state === 'pending') return 'unsaved'
    if (state !== 'online') {
      const reason = state === 'unsupported' || state === 'offline' ? state : 'unsaved'
      changes.set(id, { ...change, state: reason })
      publish()
      if (state === 'stale') void refresh()
      return reason
    }
    changes.set(id, { ...change, state: 'pending' })
    publish()
    let result: Outcome
    try {
      const value = await link.request('reviewPins.set', change, { retry: false })
      result = ReviewPinAnswerSchema.parse(value).state
    } catch (error) {
      result = /forbidden|unauthorized/i.test(String(error)) ? 'denied' : 'unsaved'
    }
    if (current !== generation || !changes.has(id)) return 'unsaved'
    if (result === 'applied') changes.delete(id)
    else changes.set(id, { ...change, state: result })
    // Even an acknowledged replay may have been superseded on another device.
    // A lost response is never permission to submit the write again.
    publish()
    await refresh()
    return result
  }

  const off = [
    link.onOpen(open),
    link.onClose(() => block('offline')),
    link.onPush((push: ServerPush | ReviewPinsPush) => {
      if (push.push === 'review-pins-changed' || push.push === 'resync') void refresh()
      if (push.push === 'session-removed' || push.push === 'session-moved') {
        const ids = new Set(push.sessionIds)
        if (reading) dirty = true
        if (confirmed)
          confirmed = {
            ...confirmed,
            pins: confirmed.pins.filter((p) => !ids.has(p.ref.sessionId))
          }
        for (const [id, change] of changes) if (ids.has(change.ref.sessionId)) changes.delete(id)
        publish()
      }
    })
  ]
  open()
  return {
    snapshot(): ResultsHost {
      return {
        host,
        environmentId: env,
        state,
        writable: writable && state === 'online',
        revision: confirmed?.revision ?? null
      }
    },
    pins: () => confirmed?.pins ?? [],
    changes: () => [...changes.values()],
    set,
    refresh,
    checkAccess() {
      if (state !== 'denied' && registry.statusOf(env).transport === 'unauthorized') block('denied')
    },
    dispose() {
      disposed = true
      generation++
      for (const stop of off) stop()
      if (watching && link.connected)
        void link.request('reviewPins.list', { watch: false }, { retry: false }).catch(() => {})
      clear()
    }
  }
}

/** Loaded only by the enabled frame. A socket replacement starts a fresh
 * generation, so a slow response from a previous connection cannot win. */
export function createResultsStore() {
  let snapshot: ResultsSnapshot = { version: 1, hosts: [], pins: [], changes: [] }
  const listeners = new Set<() => void>()
  const links = new Map<string, ReturnType<typeof connectHost>>()
  function publish() {
    const live = [...links.values()]
    snapshot = {
      version: 1,
      hosts: live.map((c) => c.snapshot()).filter((h) => h.host),
      pins: live.flatMap((c) => c.pins()),
      changes: live.flatMap((c) => c.changes())
    }
    for (const listener of listeners) listener()
  }
  const off = registry.onLink((link, event) => {
    links.get(link.environmentId)?.dispose()
    links.delete(link.environmentId)
    if (event === 'added') links.set(link.environmentId, connectHost(link, publish))
    publish()
  })
  const offStatus = registry.subscribe(() => {
    for (const c of links.values()) c.checkAccess()
  })
  const connection = (host: string) => [...links.values()].find((c) => c.snapshot().host === host)
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    async set(
      ref: ResultRef,
      saved: boolean,
      expectedRevision: number,
      operationId: string
    ): Promise<Outcome> {
      const request = SetReviewPinSchema.safeParse({ ref, saved, expectedRevision, operationId })
      if (!request.success) return 'unavailable'
      return connection(ref.host)?.set(request.data) ?? 'offline'
    },
    refresh: (host: string) => connection(host)?.refresh(),
    dispose() {
      off()
      offStatus()
      for (const c of links.values()) c.dispose()
      links.clear()
      listeners.clear()
      publish()
    }
  }
}

export default { version: 1, id: 'results', connect: createResultsStore } as const
