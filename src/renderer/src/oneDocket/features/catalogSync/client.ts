import {
  CatalogChangeSchema,
  CatalogOperationSchema,
  CatalogReplySchema,
  WorkspaceCatalogSchema,
  validGraph,
  type CatalogChange,
  type CatalogOperation,
  type CatalogReply,
  type WorkspaceCatalog
} from '@shared/contract-oneDocket'
import { keyOf } from '@shared/oneDocket/identity'
import type { Link } from '../../../lib/connection/link'
import type { CatalogSnapshot, Providers, Store } from '../../ports'
import type { CatalogSnapshot as Native } from '../catalog/types'

type Failure = Extract<CatalogReply, { ok: false }>['reason'] | 'offline' | 'busy'
type ApplyResult = Extract<CatalogReply, { ok: true }> | { ok: false; reason: Failure }
export type SyncStatus = {
  state: 'loading' | 'ready' | 'offline' | 'unsupported' | 'denied'
  asOf: number | null
  pending: CatalogOperation | null
  error: Failure | null
}
export interface CatalogSync extends Store<WorkspaceCatalog | null> {
  getStatus(): SyncStatus
  refresh(): Promise<void>
  apply(change: CatalogChange, baseRevision: number, operationId: string): Promise<ApplyResult>
}

export function catalogSyncOf(store: Providers['catalogSync']): CatalogSync | null {
  return store && 'getStatus' in store && typeof store.getStatus === 'function'
    ? (store as CatalogSync)
    : null
}

/** Only an explicit setup action calls this. Pick fields individually to keep
 * paths, account state, local copies and grant rows off the wire. */
export function importCatalog(snapshot: CatalogSnapshot): CatalogChange {
  if (snapshot.revision !== null) throw new Error('This catalog has already been set up.')
  const { workspaces, repos, projects, hosts } = snapshot as Native
  const rows = new Map([...workspaces, ...repos].map((w) => [keyOf(w.key), w]))
  const verified = new Set(hosts.filter((h) => !h.provisional && !h.denied).map((h) => h.host))
  for (const w of rows.values()) {
    if (!w.copies.some((c) => verified.has(c.host)))
      throw new Error('Reconnect to the workspace owner before setup.')
  }
  return CatalogChangeSchema.parse({
    type: 'import',
    workspaces: [...rows.values()].map(({ key, label, repoKeys }) => ({
      source: key,
      label,
      repoKeys
    })),
    projects: projects
      .filter((p) => p.kind !== 'lifeos' && !p.lifeosProjectId)
      .map(({ key, label, workspaceKey, repoKeys }) => ({
        source: key,
        label,
        parent: workspaceKey,
        repoKeys
      }))
  })
}

type Lane = Pick<Link, 'request' | 'onPush' | 'connected'>
export type Connection =
  | { identity: string; session: object; link: Lane }
  | { identity?: string; state: 'offline' | 'unsupported' | 'denied' }
const initial = (): SyncStatus => ({ state: 'loading', asOf: null, pending: null, error: null })
function failure(error: unknown): Failure {
  const message = error instanceof Error ? error.message : ''
  if (/forbidden|unauthorized|denied/i.test(message)) return 'denied'
  if (/unsupported|unknown method|unknown request/i.test(message)) return 'unsupported'
  return 'offline'
}

/** Tie every read and acknowledgement to the live socket, including a reconnect
 * with the same host and key. A pending edit is never sent by a reconnect. */
export function syncClient() {
  let disposed = false
  let status = initial()
  let snapshot: WorkspaceCatalog | null = null
  let connection: Connection | undefined
  let stop: (() => void) | undefined
  let reading: Promise<void> | undefined
  let writing = false
  let wanted = 0
  let reread = false
  const listeners = new Set<() => void>()
  function publish(changes: Partial<SyncStatus>) {
    status = { ...status, ...changes }
    for (const listener of listeners) listener()
  }
  function reset(state: 'unsupported' | 'denied') {
    select({ state })
  }
  function refresh(): Promise<void> {
    const owner = connection
    if (disposed || !owner || !('link' in owner)) return Promise.resolve()
    if (reading) {
      reread = true
      return reading
    }
    const current = () => !disposed && connection === owner
    reading = (async () => {
      try {
        do {
          reread = false
          const result = await owner.link.request(
            'workspaceCatalog.get',
            { watch: true },
            { retry: false }
          )
          if (!current()) return
          const parsed = WorkspaceCatalogSchema.safeParse(result)
          if (!parsed.success || !validGraph(parsed.data)) return reset('unsupported')
          const layout = parsed.data
          if (layout.revision < wanted || layout.revision < (snapshot?.revision ?? 0)) {
            if (reread) continue
            publish({ state: 'offline', error: 'offline' })
            return
          }
          if (snapshot?.revision !== layout.revision) snapshot = layout
          publish({ state: 'ready', asOf: Date.now(), error: status.pending ? status.error : null })
        } while (reread && current())
      } catch (error) {
        if (!current()) return
        const why = failure(error)
        if (why === 'denied' || why === 'unsupported') reset(why)
        else publish({ state: 'offline', error: why })
      } finally {
        if (current()) reading = undefined
      }
    })()
    return reading
  }
  function select(next: Connection) {
    if (disposed) return
    const previous = connection
    if (previous && previous.identity === next.identity) {
      if ('session' in previous && 'session' in next && previous.session === next.session) return
      if ('state' in previous && 'state' in next && previous.state === next.state) return
    }
    stop?.()
    stop = undefined
    connection = next
    reading = undefined
    writing = false
    if (
      !next.identity ||
      previous?.identity !== next.identity ||
      ('state' in next && next.state !== 'offline')
    ) {
      snapshot = null
      wanted = 0
      status = initial()
    }
    if ('state' in next) {
      publish({ state: next.state, error: next.state })
      return
    }
    const off = next.link.onPush((push) => {
      if (connection !== next || disposed) return
      if (
        push.push === 'workspaceCatalog.changed' &&
        Number.isSafeInteger(push.revision) &&
        push.revision > Math.max(wanted, snapshot?.revision ?? 0)
      ) {
        wanted = push.revision
        void refresh()
      } else if (push.push === 'resync') void refresh()
    })
    stop = () => {
      off()
      // A Link can already point at a replacement socket. Only the socket
      // that installed the watch may cancel it.
      if ('transport' in next.link && next.link.transport !== next.session) return
      if (next.link.connected)
        void next.link
          .request('workspaceCatalog.get', { watch: false }, { retry: false })
          .catch(() => {})
    }
    publish({ state: 'loading' })
    void refresh()
  }
  async function apply(
    change: CatalogChange,
    baseRevision: number,
    operationId: string
  ): Promise<ApplyResult> {
    if (disposed) return { ok: false, reason: 'offline' }
    if (writing) return { ok: false, reason: 'busy' }
    const parsed = CatalogOperationSchema.safeParse({ change, baseRevision, operationId })
    if (!parsed.success) return { ok: false, reason: 'invalid' }
    const owner = connection
    if (status.state === 'denied' || status.state === 'unsupported')
      return { ok: false, reason: status.state }
    if (!owner || !('link' in owner) || !owner.link.connected || status.state !== 'ready') {
      publish({ pending: parsed.data, error: 'offline' })
      return { ok: false, reason: 'offline' }
    }
    writing = true
    publish({ pending: parsed.data, error: null })
    const current = () => connection === owner && !disposed
    try {
      const result = await owner.link.request('workspaceCatalog.apply', parsed.data, {
        retry: false
      })
      if (!current()) return { ok: false, reason: 'offline' }
      const reply = CatalogReplySchema.safeParse(result)
      const expected =
        change.type === 'workspace.create'
          ? 'workspace'
          : change.type === 'project.create'
            ? 'catalogProject'
            : undefined
      if (
        !reply.success ||
        (reply.data.ok &&
          (reply.data.revision !== baseRevision + 1 || reply.data.key?.[0] !== expected))
      ) {
        reset('unsupported')
        return { ok: false, reason: 'unsupported' }
      }
      const answer = reply.data
      if (answer.ok) {
        wanted = Math.max(wanted, answer.revision)
        publish({ pending: null, error: null })
        if (answer.revision > (snapshot?.revision ?? 0)) await refresh()
      } else {
        if (answer.reason === 'denied' || answer.reason === 'unsupported') reset(answer.reason)
        else publish({ error: answer.reason })
        if (answer.reason === 'conflict') await refresh()
      }
      return answer
    } catch (error) {
      const reason = failure(error)
      if (current()) {
        if (reason === 'denied' || reason === 'unsupported') reset(reason)
        else {
          publish({ error: reason })
          await refresh()
        }
      }
      return { ok: false, reason }
    } finally {
      if (current()) writing = false
    }
  }
  return {
    select,
    apply,
    refresh,
    getSnapshot: () => snapshot,
    getStatus: () => status,
    subscribe(listener: () => void) {
      if (!disposed) listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      stop?.()
      listeners.clear()
      snapshot = null
      status = { ...initial(), state: 'offline' }
    }
  }
}
