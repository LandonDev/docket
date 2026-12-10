/**
 * What a link coming up starts, and when. The legs that act as this computer on the far host (accounts, harness,
 * memory, catalog, code, Away, the relay) start only once the host took this computer's registration: a host that
 * refused it (remote/peerIdentity.ts) would refuse each of them too, and a computer turned away must not go on
 * syncing as the one that holds its id.
 *
 * A registration that was not taken is asked again while the link stays open, so a computer let back in on the
 * host (`tc-local identity.clear`), or one whose registration only timed out, syncs again without a restart.
 */

/** The waits before each new try; the last one repeats. */
export const REGISTER_RETRY_MS: readonly number[] = [30_000, 120_000, 600_000]

export interface LinkStartDeps<W> {
  /** Register on the link to `id`: true once the host took it. */
  register: (id: string) => Promise<boolean>
  /** The legs that need the registration. */
  start: (id: string, workspaces: W) => void
  /** The link is up and the host did not take the registration: what needs none, once per link. */
  unregistered?: (id: string) => void
  /** The link to `id` is still up. */
  linked: (id: string) => boolean
  log: (line: string) => void
  delays?: readonly number[]
}

export class LinkStart<W> {
  /** One entry per open link: bumped by every open and close, so a late answer for an older link starts nothing. */
  private readonly links = new Map<string, { turn: number; timer: ReturnType<typeof setTimeout> | null }>()
  private turns = 0

  constructor(private readonly deps: LinkStartDeps<W>) {}

  /** The link to `id` opened: register, then start. */
  opened(id: string, workspaces: W): Promise<void> {
    this.closed(id)
    const link = { turn: ++this.turns, timer: null }
    this.links.set(id, link)
    return this.attempt(id, workspaces, link.turn, 0)
  }

  /** The link to `id` closed: nothing more is tried on it. */
  closed(id: string): void {
    const link = this.links.get(id)
    if (link?.timer) clearTimeout(link.timer)
    this.links.delete(id)
  }

  private async attempt(id: string, workspaces: W, turn: number, tries: number): Promise<void> {
    const registered = await this.deps.register(id).catch(() => false)
    const link = this.links.get(id)
    if (!link || link.turn !== turn) return
    if (registered) {
      if (tries > 0) this.deps.log(`${id}: registered on try ${tries + 1}; syncing`)
      return this.deps.start(id, workspaces)
    }
    const delays = this.deps.delays ?? REGISTER_RETRY_MS
    const wait = delays[Math.min(tries, delays.length - 1)]
    this.deps.log(`${id}: not registered there, so nothing syncs with it; asking again in ${Math.round(wait / 1000)} s`)
    if (tries === 0) this.deps.unregistered?.(id)
    link.timer = setTimeout(() => {
      link.timer = null
      if (this.links.get(id)?.turn !== turn) return
      if (!this.deps.linked(id)) return this.closed(id)
      void this.attempt(id, workspaces, turn, tries + 1)
    }, wait)
    link.timer.unref?.()
  }
}
