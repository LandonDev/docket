import type { ServerPush } from '@shared/contract'
import { AWAY_SPACE_HELD, type AwayState } from '@shared/away'
import type { AwaySnapshot } from '@shared/contract-away'
import type { AwayService } from '../away'
import { legStatus, type SyncStatus } from '@shared/syncStatus'
import type { Peers } from './peers'
import { memoryStore, SyncLedger } from './syncLedger'

/**
 * Away from computer, one state on every host (docs/box.md "Away from
 * computer: one state on every host"). Runs on the host holding the peer
 * links (the Mac). No host is the home: a flip must work while the box is
 * out of reach. Newest wins, both ways:
 *
 *  - a flip here goes to every open link as `away.apply`;
 *  - a peer's `away` push (the box sends one to every socket on each change,
 *    so a flip at its /ui reaches every Mac) is applied when newer and never
 *    sent back to where it came from;
 *  - on link-up each side reads the other's state and takes its newer records.
 *
 * Newest wins record by record, a workspace's own and each kind's
 * (`mergeAwayRecords`): a flip of one workspace made before this host heard
 * another's flip of a second never undoes it. Every change of the records is
 * sent on, a newer stamp for the same value included, so the hosts hold the
 * same stamps.
 *
 * The state also carries `code`, `work` and `enabled` for a peer one release
 * behind: each on only while every workspace of it is away. Such a peer
 * sends `code` and `work` alone back; its own press sets every workspace of
 * the kind, and its echo of what it was told is not taken
 * (AwayService.apply, awayRecordsOf).
 *
 * Its sync record with each link (`syncRecords`): in step once the last flip
 * here reached it, or the link-up exchange went through; behind from a flip
 * until then. It has no off: Away is never switched off for one computer.
 */
/** Each link's last exchange (syncLedger.ts): Away's sync record. */
export const AWAY_STATUS_KEY = 'away-sync.status'

export interface AwaySyncDeps {
  environmentId?: string
  away: Pick<AwayService, 'get' | 'apply' | 'onChange' | 'holdSpaces'>
  peers: Pick<Peers, 'get' | 'all'>
  /** Where the ledger is kept; in memory without one. */
  store?: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }
  now?: () => number
  log?: (line: string) => void
}

export class AwaySync {
  /** The link whose push is being applied: its own state is not sent back to it. */
  private source: string | null = null
  private off: (() => void) | null = null
  private readonly ledger: SyncLedger
  private readonly linking = new Set<string>()

  constructor(private readonly deps: AwaySyncDeps) {
    this.ledger = new SyncLedger(deps.store ?? memoryStore(), AWAY_STATUS_KEY, deps.now)
  }

  /** Away's sync record with each link (shared/syncStatus.ts); none without this host's id. */
  syncRecords(): SyncStatus[] {
    const host = this.deps.environmentId
    if (!host) return []
    return this.deps.peers
      .all()
      .map((link) => legStatus({ host, kind: 'away', on: true, connected: link.connected, running: this.linking.has(link.id), ...this.ledger.get(link.id) }))
  }

  /** Sync now (`sync.now`): the link-up exchange with every open link. */
  async syncNow(): Promise<void> {
    await Promise.all(this.deps.peers.all().map((link) => this.linkUp(link.id)))
  }

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[away-sync] ${l}`)))(line)
  }

  start(): void {
    if (this.off) return
    this.off = this.deps.away.onChange((snapshot, change) => {
      if (change.moved) this.send(snapshot.state)
    })
  }

  close(): void {
    this.off?.()
    this.off = null
  }

  /** A link came up: whichever side is older takes the newer state. */
  async linkUp(id: string): Promise<void> {
    const link = this.deps.peers.get(id)
    if (!link?.connected) return
    this.ledger.tried(id)
    this.linking.add(id)
    try {
      // Each side takes the other's newer records (AwayService.apply merges record by record), so workspaces
      // flipped on each side while apart keep both flips.
      const theirs = (await link.request<AwaySnapshot>('away.get')).state
      this.heard(id, theirs)
      this.applyFrom(id, theirs)
      await link.request('away.apply', { state: this.deps.away.get().state })
      this.ledger.done(id)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.ledger.failed(id, message)
      this.log(`${link.env.name}: ${message}`)
    } finally {
      this.linking.delete(id)
    }
  }

  /** A peer's `away` push: applied when newer. Consumes it. */
  onPeerPush(from: string, push: ServerPush): boolean {
    if (push.push !== 'away') return false
    this.heard(from, push.state)
    this.applyFrom(from, push.state)
    // Its newest state is here now.
    this.ledger.done(from)
    return true
  }

  /** The links whose host last spoke in the older build's shape: no records, the two kinds alone. */
  private readonly older = new Set<string>()

  /**
   * A linked host's own state, as it said it. One with no records runs the older build: it would pass this host's
   * state on to his other computers as "all of a kind" alone, so one workspace is not set alone while such a link
   * stands (AwayService.holdSpaces). A link that is gone holds nothing; one that is down keeps its last word.
   */
  private heard(id: string, state: AwayState): void {
    if (state.all) this.older.delete(id)
    else this.older.add(id)
    const links = new Set(this.deps.peers.all().map((link) => link.id))
    for (const known of this.older) if (!links.has(known)) this.older.delete(known)
    this.deps.away.holdSpaces(this.older.size ? AWAY_SPACE_HELD : null)
  }

  private applyFrom(id: string, state: AwayState): void {
    this.source = id
    try {
      this.deps.away.apply(state)
    } finally {
      this.source = null
    }
  }

  private send(state: AwayState): void {
    for (const link of this.deps.peers.all()) {
      if (link.id === this.source) continue
      // A link that is down is behind until its link-up exchange.
      this.ledger.tried(link.id)
      if (!link.connected) continue
      link
        .request('away.apply', { state })
        .then(() => this.ledger.done(link.id))
        .catch((err: unknown) => {
          // The link-up reconcile carries it once the peer is back.
          const message = err instanceof Error ? err.message : String(err)
          this.ledger.failed(link.id, message)
          this.log(`${link.env.name}: ${message}`)
        })
    }
  }
}
