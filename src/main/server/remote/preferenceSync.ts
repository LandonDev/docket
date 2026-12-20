import type { ServerPush } from '@shared/contract'
import type { SyncPolicyValue } from '@shared/syncPolicy'
import type { Peers } from './peers'

/** Host-to-host exchange shared by appearance, workspace layout and the ask list. */
export interface PreferenceSyncDeps<T> {
  book: {
    get(): T
    /** `from` names the link a record came from, for a book that logs what it refuses. */
    take(record: T, from?: string): unknown
    onChange(listener: (record: T) => void): () => void
  }
  peers: Pick<Peers, 'get' | 'all'>
  /** This computer's sync option (remote/syncPolicy.ts): off takes and sends none, follow sends none. */
  policy?: () => SyncPolicyValue
  accepts?: (id: string) => boolean
  log?: (line: string) => void
}

export class PreferenceSync<T> {
  /** The link whose push is being merged: what it said is not sent back to it. */
  private source: string | null = null
  /** Links that refused a write this time up: this computer follows them. */
  private readonly followOnly = new Set<string>()
  private off: (() => void) | null = null

  constructor(
    private readonly deps: PreferenceSyncDeps<T>,
    private readonly name: 'appearance' | 'workspaceLayout' | 'askList',
    private readonly readPush: (push: ServerPush) => T | undefined
  ) {}

  private policy(id: string): SyncPolicyValue {
    if (this.deps.accepts && !this.deps.accepts(id)) return 'off'
    return this.deps.policy?.() ?? 'edit'
  }

  /** This computer's sync options moved: a host that refused a write is asked again at the next change. */
  policyMoved(): void {
    this.followOnly.clear()
  }

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[${this.name}-sync] ${l}`)))(line)
  }

  start(): void {
    if (this.off) return
    this.off = this.deps.book.onChange((record) => this.send(record))
  }

  close(): void {
    this.off?.()
    this.off = null
  }

  /** A link came up: take its newer fields, then give it ours. */
  async linkUp(id: string): Promise<void> {
    const link = this.deps.peers.get(id)
    if (!link?.connected || this.policy(id) === 'off') return
    this.followOnly.delete(id)
    try {
      const theirs = (await link.request<Record<string, T>>(`${this.name}.get`, {}))[this.name]
      if (this.policy(id) !== 'off') this.takeFrom(id, theirs)
    } catch (err) {
      // An older host has no record: nothing to follow or to give.
      this.log(`${link.env.name}: ${message(err)}`)
      return
    }
    await this.write(id, this.deps.book.get())
  }

  onPeerPush(from: string, push: ServerPush): boolean {
    const record = this.readPush(push)
    if (!record) return false
    if (this.policy(from) !== 'off') this.takeFrom(from, record)
    return true
  }

  private takeFrom(id: string, record: T): void {
    this.source = id
    try {
      this.deps.book.take(record, this.deps.peers.get(id)?.env.name ?? id)
    } finally {
      this.source = null
    }
  }

  private send(record: T): void {
    for (const link of this.deps.peers.all()) {
      if (!link.connected || link.id === this.source || this.followOnly.has(link.id)) continue
      void this.write(link.id, record)
    }
  }

  private async write(id: string, record: T): Promise<void> {
    const link = this.deps.peers.get(id)
    if (!link?.connected || this.followOnly.has(id) || this.policy(id) !== 'edit') return
    try {
      await link.request(`${this.name}.set`, { [this.name]: record })
    } catch (err) {
      // Refused for its kind: it follows that host from now on. Anything else waits for the next link-up.
      if (/^forbidden\b/.test(message(err))) this.followOnly.add(id)
      this.log(`${link.env.name}: ${message(err)}`)
    }
  }
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err))
