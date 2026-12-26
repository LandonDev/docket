import type { BoardDigest } from '@shared/contract-batch'
import { signInNeed } from '../../../lib/threads/signInNeed'
import type { EtaSummary } from '@shared/contract-eta'
import { masterLive, threadOut, type HeldMaster } from '@shared/mastersRules'
import {
  registry,
  LOCAL_ENVIRONMENT_ID,
  WEB_ENVIRONMENT_ID
} from '../../../lib/connection/registry'
import type { EnvLink } from '../../../lib/connection/link'
import { masterFeed } from '../../../lib/masters'
import { sameMetas } from '../../../lib/sameMetas'
import { metaEqual, sessionStore } from '../../../lib/tcserver/store'
import type { SessionMeta } from '../../../lib/tcserver/types'
import { workspaceStore } from '../../../lib/tcserver/workspaces'
import { subscribeMinute } from '../../../lib/turnClock'
import { hostIdOfLink, localHostId } from '../../../work/shell/actions'
import {
  projectActivity,
  threadKey,
  type ActivityHost,
  type ActivityRow,
  type ActivitySnapshot,
  type ThreadRef
} from './activity'
import { raised } from '../raised'
import { Forecasts } from './forecasts'
import { LINEAGE_FIELDS } from './heldSends'

export { selectActivity } from './activity'
export type {
  ActivityFilter,
  ActivityHost,
  ActivityRow,
  ActivitySnapshot,
  ThreadRef
} from './activity'

type Connection = {
  link: EnvLink
  forecasts: Forecasts
  since: number
  oldFinishes: Map<string, number>
  detach: () => void
}

/** Keep provisional local and browser keys identical to the catalog until hello identifies the host. */
function address(link: EnvLink, local: string | null): { host: string; provisional: boolean } {
  const env = link.environmentId
  const hello = link.transport?.hello ?? registry.statusOf(env).lastHello
  const id =
    env === WEB_ENVIRONMENT_ID
      ? hello?.environmentId
      : hostIdOfLink(env, hello?.environmentId || local)
  if (!id || id === LOCAL_ENVIRONMENT_ID || id === WEB_ENVIRONMENT_ID)
    return { host: JSON.stringify(['pending', env]), provisional: true }
  return { host: id, provisional: false }
}

function running(m: SessionMeta, brief: HeldMaster | undefined): boolean {
  if (m.status === 'paused' && !m.isMaster) return false
  return !!(
    m.status === 'running' ||
    m.status === 'starting' ||
    m.status === 'watching' ||
    m.status === 'queued' ||
    m.treeHasLiveWork ||
    m.failure?.limit ||
    (brief && masterLive(brief))
  )
}

/** Two lists of rows that read alike. A settled thread's row is the same object from one list to the next. */
function sameRows(a: readonly ActivityRow[], b: readonly ActivityRow[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!metaEqual(a[i], b[i])) return false
  return true
}

export interface ActivityStore {
  getSnapshot(): ActivitySnapshot
  subscribe(listener: () => void): () => void
  setInterest(refs: readonly ThreadRef[]): void
  dispose(): void
}

/** The frame owns one instance and sends the union of the visible rows. Importing this module starts no watch. */
export function createActivityStore(): ActivityStore {
  let snapshot: ActivitySnapshot = { version: 1, revision: 0, hosts: [], rows: [] }
  const listeners = new Set<() => void>()
  const settled = new WeakMap<SessionMeta, ActivityRow>()
  const connections = new Map<string, Connection>()
  let liveIds = new Set<string>()
  let interest = new Map<string, ThreadRef>()
  let local: string | null = null
  let disposed = false
  let offMinute: (() => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Only threads' pushes asked for the refresh on its way: it tells the readers nothing when no row reads differently. */
  let quiet = false
  let toldAt = 0
  let toldMetas: readonly SessionMeta[] = []

  // A burst of metadata, a changed viewport and a board push can all describe the same task change.
  function schedule(): void {
    quiet = false
    if (!disposed && !timer) timer = setTimeout(() => refresh(), 32)
  }

  function schedulePush(): void {
    if (disposed || timer) return
    quiet = true
    timer = setTimeout(() => refresh(), 32)
  }

  function refresh(tick = false): void {
    if (disposed) return
    clearTimeout(timer)
    timer = undefined
    const now = Date.now()
    // The words of a row that count from now ("in 5m") are read as it is drawn, so a minute of quiet pushes still tells.
    const mayKeep = quiet && !tick && now - toldAt < 60_000
    quiet = false
    const addresses = new Map([...connections].map(([env, c]) => [env, address(c.link, local)]))
    const byHost = new Map([...addresses].map(([env, { host }]) => [host, connections.get(env)!]))
    const briefs = new Map<string, HeldMaster>()
    for (const { hostId, brief } of masterFeed.getSnapshot().masters) {
      const connection = byHost.get(hostId)
      // A window's master feed survives a disconnect. Wait for a fresh finish on this connection.
      const stale = brief.eta && connection?.oldFinishes.get(brief.id) === brief.eta.asOf
      briefs.set(
        threadKey({ host: hostId, sessionId: brief.id }),
        stale ? { ...brief, eta: undefined } : brief
      )
    }

    const metas = sessionStore.metas()
    const nextLive = new Set<string>()
    for (const m of metas) if (!m.archived) nextLive.add(m.id)
    liveIds = nextLive
    // A visible batch or parent depends on hidden children too. Observe the folds, never ask for their rows.
    const children = new Map<string, string[]>()
    if (interest.size) {
      const parents = new Set([...interest.values()].map((ref) => ref.sessionId))
      for (const m of metas) {
        const owner = m.parentId ?? m.masterId
        if (!owner || !parents.has(owner) || m.archived || !threadOut(m.status)) continue
        const group = children.get(owner) ?? []
        group.push(
          JSON.stringify([
            m.id,
            m.busySince,
            m.status,
            m.tasks?.current,
            m.tasks?.done,
            m.tasks?.total
          ])
        )
        children.set(owner, group)
      }
    }
    const wanted = new Map<string, SessionMeta[]>()
    for (const [key, ref] of interest) {
      const m = sessionStore.metaOf(ref.sessionId)
      if (
        !m ||
        m.archived ||
        addresses.get(m.environmentId)?.host !== ref.host ||
        (!running(m, briefs.get(key)) && !children.has(m.id))
      )
        continue
      const list = wanted.get(m.environmentId) ?? []
      list.push(m)
      wanted.set(m.environmentId, list)
    }
    const hosts: ActivityHost[] = []
    const summaries = new Map<string, EtaSummary>()
    const digests = new Map<string, BoardDigest>()
    let live = false
    for (const [environmentId, c] of connections) {
      const { host, provisional } = addresses.get(environmentId)!
      const { link, forecasts } = c
      const supported =
        !!link.transport?.hello?.features?.includes('eta.summaries') && forecasts.supported
      const active = link.connected && !provisional ? (wanted.get(environmentId) ?? []) : []
      forecasts.sync(active, children, supported, tick)
      if (active.length && supported) live = true
      const state = !link.connected
        ? 'offline'
        : provisional
          ? 'stale'
          : !supported
            ? 'unsupported'
            : forecasts.failed
              ? 'stale'
              : 'online'
      const name =
        link.transport?.hello?.name || registry.environment(environmentId)?.name || environmentId
      hosts.push({
        host,
        environmentId,
        name,
        state,
        asOf: state === 'offline' ? c.since : forecasts.asOf
      })
      for (const [sessionId, demand] of forecasts.visible) {
        const key = threadKey({ host, sessionId })
        if (demand.summary) summaries.set(key, demand.summary)
        else if (demand.master && supported) {
          // A cached brief must not fill the gap between reconnect and a new batch answer.
          summaries.set(key, { sessionId, run: demand.run, phase: 'batch', time: null })
        }
        if (demand.digest) digests.set(key, demand.digest)
      }
    }
    if (live && !offMinute) offMinute = subscribeMinute(() => refresh(true))
    if (!live && offMinute) {
      offMinute()
      offMinute = undefined
    }

    const rows = projectActivity(
      {
        hosts,
        briefs,
        summaries,
        digests,
        signIns: signInNeed.ids(),
        gone: raised.gone(),
        metas,
        projects: workspaceStore.getSnapshot().projects
      },
      now,
      settled
    )
    const lineage = sessionStore.metasNamed()
    if (mayKeep && sameMetas(toldMetas, lineage, LINEAGE_FIELDS) && metaEqual(snapshot.hosts, hosts) && sameRows(snapshot.rows, rows)) {
      toldMetas = lineage
      return
    }
    toldAt = now
    toldMetas = lineage
    snapshot = { version: 1, revision: snapshot.revision + 1, hosts, rows }
    for (const listener of listeners) listener()
  }

  function attach(link: EnvLink): void {
    const id = link.environmentId
    const connection: Connection = {
      link,
      forecasts: new Forecasts(link, schedule),
      since: Date.now(),
      oldFinishes: new Map(),
      detach: () => {}
    }
    connections.set(id, connection)
    const resolveLocal = (): void => {
      if (id !== LOCAL_ENVIRONMENT_ID || !link.connected || !address(link, local).provisional)
        return
      void localHostId().then((host) => {
        if (!host || connections.get(id) !== connection) return
        local = host
        schedule()
      })
    }
    const reset = (): void => {
      connection.oldFinishes.clear()
      for (const { hostId, brief } of masterFeed.getSnapshot().masters) {
        if (hostId === address(link, local).host && brief.eta)
          connection.oldFinishes.set(brief.id, brief.eta.asOf)
      }
      connection.forecasts.clear()
      connection.forecasts = new Forecasts(link, schedule)
      connection.since = Date.now()
      resolveLocal()
      schedule()
    }
    const off = [
      link.onOpen(reset),
      link.onClose(reset),
      link.onPush((push) => connection.forecasts.push(push))
    ]
    connection.detach = () => {
      for (const stop of off) stop()
      connection.forecasts.clear()
      connections.delete(id)
    }
    resolveLocal()
  }

  const detach = [
    registry.onLink((link, event) => {
      connections.get(link.environmentId)?.detach()
      if (event === 'added') attach(link)
      schedule()
    }),
    registry.subscribe(schedule),
    sessionStore.onMetaChange((changes) => {
      if (changes && changes.ids.size > 0) {
        let affectsLive = false
        for (const id of changes.ids) {
          if (liveIds.has(id)) {
            affectsLive = true
            break
          }
          const meta = sessionStore.metaOf(id)
          if (meta && !meta.archived) {
            affectsLive = true
            break
          }
        }
        if (!affectsLive) return
      }
      schedulePush()
    }),
    workspaceStore.subscribe(schedule),
    masterFeed.subscribe(schedule),
    signInNeed.subscribe(schedule),
    // A press on Clear: his row goes at once, ahead of the burst's wait.
    raised.subscribe(() => {
      quiet = false
      refresh()
    })
  ]
  refresh()
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    setInterest(refs: readonly ThreadRef[]) {
      if (disposed) return
      const next = new Map(refs.map((ref) => [threadKey(ref), ref]))
      if (next.size === interest.size && [...next.keys()].every((key) => interest.has(key))) return
      interest = next
      schedule()
    },
    dispose() {
      disposed = true
      clearTimeout(timer)
      offMinute?.()
      for (const stop of detach) stop()
      for (const connection of connections.values()) connection.detach()
      listeners.clear()
      interest.clear()
    }
  }
}

export default { version: 1, id: 'activity', connect: createActivityStore } as const
