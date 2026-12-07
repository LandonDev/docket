import type { ServerPush } from '@shared/contract'
import type { DeployStatus, HostLogPush } from '@shared/contract-host'
import type { LinkRequest } from './peerCalls'

/**
 * The box's deploy trigger as the Mac's batch engine sees it (batch.ts
 * `deploy` dep when the master thread lives on the Mac): `host.deploy` and
 * `host.log { job: 'deploy' }` over the Mac's link to the box, the box's
 * `host-log` pushes fed to each subscriber by its connection (the batch's
 * deploy step and deploy_watch both listen), the same shape as
 * hostJobs.ts's DeployTrigger. The deploy restarts the box's process, so
 * the link drops mid-run: `linkUp` re-asks the log and feeds only what the
 * subscriber has not seen (the new process re-reads the whole file), and
 * the step closes on the status the fresh snapshot carries. A deploy's id
 * rides its request (an older box drops it, and its statuses name none),
 * and a snapshot asked for before a deploy that came after it is dropped:
 * it speaks of the run before.
 */

export interface PeerDeployDeps {
  /** The connected links: id and name; the box is the only one, else the call refuses. */
  links: () => { id: string; name: string }[]
  link: (id: string) => LinkRequest | null
  log?: (line: string) => void
}

type Snapshot = { text: string; status: DeployStatus }

export class PeerDeploy {
  private envId: string | null = null
  private readonly subs = new Map<number, (push: HostLogPush) => void>()
  private delivered = ''
  private last: DeployStatus | null = null
  /** counts the deploys asked for here: a log snapshot asked for under an older count is the run before's */
  private asked = 0

  constructor(private readonly deps: PeerDeployDeps) {}

  /** The one box this Mac links to; a refusal names the choices. */
  resolveBox(): string {
    const links = this.deps.links()
    if (links.length === 1) return links[0].id
    if (!links.length) throw new Error('no host is linked')
    throw new Error(`several hosts are linked (${links.map((l) => l.name).join(', ')}); a box deploy from the Mac needs exactly one`)
  }

  async deploy(ref: string, id?: string): Promise<DeployStatus> {
    const envId = this.resolveBox()
    const request = this.deps.link(envId)
    if (!request) throw new Error('the box is not connected')
    this.envId = envId
    this.delivered = ''
    this.asked++
    const status = (await request('host.deploy', { ref, ...(id ? { id } : {}) })) as DeployStatus
    this.last = status
    return status
  }

  /** The box a status or a log is read from: the one a deploy went to, else the one box linked now (a deploy someone else started). */
  private box(): string | null {
    if (this.envId) return this.envId
    try {
      return this.resolveBox()
    } catch {
      return null
    }
  }

  async status(): Promise<DeployStatus> {
    const box = this.box()
    const request = box ? this.deps.link(box) : null
    if (!request) {
      if (this.last) return this.last
      throw new Error('the box is not connected')
    }
    const status = (await request('host.deployStatus', {})) as DeployStatus
    this.last = status
    return status
  }

  /** This subscriber hears the box's deploy log from here on; the snapshot's unseen text comes first. */
  subscribe(connection: number, send: (push: HostLogPush) => void): () => void {
    this.subs.set(connection, send)
    void this.follow()
    return () => {
      if (this.subs.get(connection) === send) this.subs.delete(connection)
    }
  }

  /** A link came (back) up: if it is the box's and someone listens, ask for the log again. */
  linkUp(envId: string): void {
    if (envId === this.box() && this.subs.size) void this.follow()
  }

  /** A push on a link this Mac holds: the box's deploy log, for the subscriber. */
  onPeerPush(from: string, push: ServerPush): boolean {
    if (push.push !== 'host-log' || push.job !== 'deploy') return false
    if (from !== this.box() || !this.subs.size) return true
    if (push.reset) this.delivered = ''
    if (push.append) this.delivered += push.append
    this.last = push.status as DeployStatus
    for (const send of [...this.subs.values()]) send(push)
    return true
  }

  private async follow(): Promise<void> {
    const box = this.box()
    const request = box ? this.deps.link(box) : null
    if (!request || !this.subs.size) return
    const asked = this.asked
    try {
      const snapshot = (await request('host.log', { job: 'deploy' })) as Snapshot
      // A deploy was asked for while this read was out: the answer is the run before, and that deploy's follow reads anew.
      if (!this.subs.size || asked !== this.asked) return
      const text = snapshot.text
      // The new process on the box re-read the whole log: feed only what is new.
      const fresh = text.startsWith(this.delivered) ? text.slice(this.delivered.length) : text
      if (!text.startsWith(this.delivered)) this.delivered = ''
      this.delivered += fresh
      this.last = snapshot.status
      const push: HostLogPush = { push: 'host-log', job: 'deploy', ...(fresh ? { append: fresh } : {}), status: snapshot.status }
      for (const send of [...this.subs.values()]) send(push)
    } catch (err) {
      this.deps.log?.(`[deploy] the box's log: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
}
