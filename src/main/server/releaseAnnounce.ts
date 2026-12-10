import type { ServerFrame, ServerPush } from '@shared/contract'
import type { SelfUpdateOutcome } from '../updateTrigger'

/**
 * A release landed: say so, so the installed app fetches it that second
 * instead of on its five-minute poll (update.ts `selfUpdate`).
 *
 * The box has no link of its own to the Mac; it sends `release-available`
 * down every registered Mac's socket (PeerCalls.notify) when a batch's
 * publish step reports green or its deploy of a v1.0.N finishes. The Mac
 * hears it on its link (`Peers.onPush`) and hands the version to its
 * updater, which ignores a version it already runs or holds. On the Mac
 * the same announcer is the local updater itself: a publish the Mac's own
 * batch ran goes straight to `selfUpdate`.
 *
 * A computer that publishes for itself (a Mac's own batch, `localPublish`)
 * also tells the box over every link it holds (`release.announce`), and the
 * box tells every registered host as it does for its own publish (`told`).
 * The sender hears its own word back and its updater ignores it.
 */

export const RELEASE_AVAILABLE_PUSH = 'release-available'

export interface ReleaseAnnouncerDeps {
  environmentId: string
  /** One frame down every registered peer's socket (PeerCalls.notify); absent on a host no peer registers with. */
  notify?: (frame: ServerFrame) => void
  /** The links this host holds, each in reach (Peers.all); absent on the box, which holds none. */
  links?: () => { id: string; request(method: string, params: unknown): Promise<unknown> }[]
  /** This host's own updater (update.ts selfUpdate); absent on a headless host or a dev instance. */
  selfUpdate?: (version: string) => Promise<SelfUpdateOutcome>
  log?: (line: string) => void
}

const VERSION = /^\d+\.\d+\.\d+$/

export class ReleaseAnnouncer {
  constructor(private readonly deps: ReleaseAnnouncerDeps) {}

  /** A release this host saw land: tell the peers, and this host's own updater. `version` is "1.0.N" or "v1.0.N". */
  announce(version: string): void {
    const v = version.replace(/^v/, '')
    if (!VERSION.test(v)) return
    this.deps.notify?.({ push: RELEASE_AVAILABLE_PUSH, from: this.deps.environmentId, version: v })
    for (const link of this.deps.links?.() ?? []) {
      link.request('release.announce', { version: v }).catch((err: unknown) => this.deps.log?.(`[release] ${v} not told to ${link.id}: ${err instanceof Error ? err.message : String(err)}`))
    }
    void this.fetch(v, 'this host')
  }

  /** `release.announce`: a computer linked here published `version`. Every host registered here hears it, and this host's updater. */
  told(from: string, version: string): void {
    if (!VERSION.test(version)) return
    this.deps.notify?.({ push: RELEASE_AVAILABLE_PUSH, from, version })
    void this.fetch(version, from)
  }

  /** A push on a link this host holds: a peer's word that a release landed. */
  onPeerPush(from: string, push: ServerPush): boolean {
    if (push.push !== RELEASE_AVAILABLE_PUSH) return false
    if (typeof push.version === 'string' && VERSION.test(push.version)) void this.fetch(push.version, from)
    return true
  }

  private async fetch(version: string, from: string): Promise<void> {
    if (!this.deps.selfUpdate) return
    try {
      const outcome = await this.deps.selfUpdate(version)
      this.deps.log?.(`[release] ${version} from ${from}: ${outcome}`)
    } catch (err) {
      this.deps.log?.(`[release] ${version} from ${from}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
}
