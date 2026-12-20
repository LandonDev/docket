import type { SessionMeta } from '@shared/events'
import { fencedSession } from '@shared/work/ids'
import { chatKey, ownWorkspaceKey, type KeyRow } from '@shared/workspaceKey'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { ComputerSessionRow } from '@shared/contract-computer'
import { ComputerPreviews } from '../../computer/preview'
import type { BoxBrowserHost, BoxWiring } from './index'
import type { BoxComputerService } from './service'

/** Charge a slot synchronously, before any start can yield. A stopping process still owns its slot. */
export class BrowserSlots {
  private count = 0
  reserve = (): (() => void) => {
    if (this.count >= 3) throw new Error('Three box browsers are running. Close an unused workspace’s pages or wait for idle stop.')
    this.count++
    let released = false
    return () => {
      if (!released) this.count--
      released = true
    }
  }
}

export interface Workspace {
  root: string
  owners: Map<string, string>
  belongs(thread: string): boolean
  remove?(ids: string[]): void
  drive?(pane: string, owner: boolean): Promise<void>
  service?: BoxComputerService
  busy: number
  unregister?: () => void
}

export type WorkspaceHost = BoxBrowserHost & { scope: Workspace; picture: ComputerPreviews }

/** A linked job controls Away for a repo. It does not supply the repo's cookies. */
export function browserWorkspace(thread: Partial<Pick<SessionMeta, 'projectId' | 'workspaceId' | 'linkFrom' | 'scope'>> | null | undefined, host: string, store: {
  listWorkspaces(): readonly KeyRow[]
  getProject(id: string): { workspaceId?: string | null } | null | undefined
}): string | undefined {
  if (!thread) return
  const id = thread.projectId ? store.getProject(thread.projectId)?.workspaceId : thread.workspaceId
  if (!id && thread.projectId) return
  const rows = store.listWorkspaces()
  const row = id && rows.find((w) => w.id === id)
  if (id && !row) return
  const key = row ? ownWorkspaceKey(row, host, rows) : chatKey(thread.scope)
  // A plain code caller must never inherit a sign-in made under a Work hold.
  if (thread.linkFrom?.by === 'thread') {
    return 'fenced:' + JSON.stringify([key, thread.linkFrom.host, thread.linkFrom.workspaceId])
  }
  if (row && (row.kind === 'work') !== fencedSession(thread)) return
  return key
}

export function profileRoot(dir: string, key: string): string {
  return join(dir, 'browser', 'box', createHash('sha256').update(key).digest('hex'))
}

/** A workspace has its own display, service, windows, computer sessions, proxy and profile. The carrier has
 * none of these in common with a thread. Only host metadata chooses the key, including on a held press. */
export class BoxSpaces {
  private nextPreview = 0
  private readonly homes = new Map<string, WorkspaceHost>()
  private readonly listeners = new Set<(rows: ComputerSessionRow[]) => void>()

  constructor(readonly wiring: BoxWiring, private readonly make: (scope: Workspace) => BoxBrowserHost) {
    wiring.registry.onMeta((meta) => {
      if (!this.homes.size) return
      const current = this.find(meta.id)
      current?.sessions.onMeta(meta)
      for (const h of this.homes.values()) {
        if (h !== current && h.sessions.rowOf(meta.id)) h.scope.remove?.([meta.id])
      }
    })
    wiring.registry.onRemoved((ids) => {
      for (const h of this.homes.values()) h.scope.remove?.(ids)
    })
  }

  key(id: string): string | undefined {
    const { registry, workspaceOf } = this.wiring
    const pane = registry.rootSessionOf(id) || id
    const child = registry.get(id)
    const root = registry.get(pane)
    if (!child || !root || child.archived || root.archived) return
    const key = workspaceOf?.(pane)
    if (!key || (id !== pane && workspaceOf?.(id) !== key)) return
    return key
  }

  find(thread: string): WorkspaceHost | undefined {
    const key = this.key(thread)
    return key ? this.homes.get(key) : undefined
  }

  get(thread: string): WorkspaceHost {
    const key = this.key(thread)
    if (!key) throw new Error('No verified browser workspace for this thread.')
    const found = this.homes.get(key)
    if (found) return found
    const scope: Workspace = {
      root: profileRoot(this.wiring.dataDir, key),
      owners: new Map(),
      busy: 0,
      belongs: (id) => this.key(id) === key
    }
    const h = this.make(scope)
    const picture = new ComputerPreviews({ service: h.service, sessions: h.previews, nextPreview: () => ++this.nextPreview })
    const home = { ...h, scope, picture }
    this.homes.set(key, home)
    h.rows.onRows(() => this.changed())
    h.browser.onStop(() => scope.owners.clear())
    return home
  }

  private changed(): void {
    for (const listener of this.listeners) listener(this.rows.rows())
  }

  readonly rows: BoxBrowserHost['rows'] = {
    rows: () => [...this.homes.values()].flatMap((h) => h.rows.rows().filter((r) => h.scope.belongs(r.threadId))),
    onRows: (fn) => {
      this.listeners.add(fn)
      return () => this.listeners.delete(fn)
    },
    stop: (id) => this.find(id)?.rows.stop(id) ?? Promise.resolve(false)
  }

  readonly previews: Pick<ComputerPreviews, 'start' | 'ack' | 'stop' | 'dropConnection' | 'close'> = {
    start: async (viewer, query) => {
      const h = this.find(query.threadId)
      if (!h) throw new Error('No computer window to preview')
      return h.picture.start(viewer, query)
    },
    ack: (...args) => { for (const h of this.homes.values()) h.picture.ack(...args) },
    stop: async (...args) => { for (const h of this.homes.values()) await h.picture.stop(...args) },
    dropConnection: (connection) => { for (const h of this.homes.values()) h.picture.dropConnection(connection) },
    close: async () => {
      await Promise.all([...this.homes.values()].map(async (h) => {
        h.scope.unregister?.()
        h.video?.close()
        await h.picture.close()
        await h.service.close()
        await h.browser.stop()
      }))
      this.homes.clear()
    }
  }
}
