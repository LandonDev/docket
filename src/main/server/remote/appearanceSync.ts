import type { ServerPush } from '@shared/contract'
import { mergeAppearance, parseAppearance, type Appearance, type AppearanceField } from '@shared/appearanceSync'
import { actingKind, type HostKind } from '@shared/computerKind'
import type { Peers } from './peers'
import type { SyncPolicyValue } from '@shared/syncPolicy'

/**
 * Themes and the composer's models, one record on every computer
 * (shared/appearanceSync.ts; docs/agents/appearance.md "On every computer").
 * No host is the home, so a choice never waits for the box:
 *
 *  - `AppearanceBook` is this host's record, in the store. A window's
 *    `appearance.set` and a peer's are one merge, field by field, newest wins;
 *    a field that moved reaches every client socket as an `appearance` push.
 *  - `AppearanceSync` runs where peer links are opened (a Mac, a PC): a change
 *    here goes to every open link; a link's push is merged and never sent
 *    back; at link-up each side takes the other's newer fields, so a choice
 *    made while the box was away reaches it when it is back.
 *  - A given or managed computer follows and writes none: the box refuses its
 *    link's write (`writesAppearance`), and the leg then only reads that link
 *    until it comes up again.
 */

export const APPEARANCE_KEY = 'appearance'

type Listener = (appearance: Appearance, changed: AppearanceField[]) => void

export class AppearanceBook {
  private readonly listeners = new Set<Listener>()

  constructor(private readonly store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }) {}

  get(): Appearance {
    try {
      return parseAppearance(JSON.parse(this.store.getSetting(APPEARANCE_KEY) ?? '{}'))
    } catch {
      return {}
    }
  }

  /** Merges `incoming` and answers what moved; listeners hear only a real move. */
  take(incoming: Appearance): AppearanceField[] {
    const { appearance, changed } = mergeAppearance(this.get(), parseAppearance(incoming))
    if (!changed.length) return changed
    this.store.setSetting(APPEARANCE_KEY, JSON.stringify(appearance))
    for (const listener of this.listeners) listener(appearance, changed)
    return changed
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}

/** Whether a computer of this kind writes the shared record: the giver and his own; a given or managed one follows. */
export const writesAppearance = (kind: HostKind): boolean => {
  const acting = actingKind(kind)
  return acting === 'giver' || acting === 'own'
}

export const APPEARANCE_REFUSAL = 'forbidden: a given or managed computer follows themes and models and writes none'

export interface AppearanceSyncDeps {
  book: Pick<AppearanceBook, 'get' | 'take' | 'onChange'>
  peers: Pick<Peers, 'get' | 'all'>
  /** This computer's sync option for themes and models (remote/syncPolicy.ts): off takes and sends none, follow sends none. */
  policy?: () => SyncPolicyValue
  log?: (line: string) => void
}

export class AppearanceSync {
  /** The link whose push is being merged: what it said is not sent back to it. */
  private source: string | null = null
  /** Links that refused a write this time up: this computer follows them. */
  private readonly followOnly = new Set<string>()
  private off: (() => void) | null = null

  constructor(private readonly deps: AppearanceSyncDeps) {}

  private policy(): SyncPolicyValue {
    return this.deps.policy?.() ?? 'edit'
  }

  /** This computer's sync options moved: a host that refused a write is asked again at the next change. */
  policyMoved(): void {
    this.followOnly.clear()
  }

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[appearance-sync] ${l}`)))(line)
  }

  start(): void {
    if (this.off) return
    this.off = this.deps.book.onChange((appearance) => this.send(appearance))
  }

  close(): void {
    this.off?.()
    this.off = null
  }

  /** A link came up: take its newer fields, then give it ours. */
  async linkUp(id: string): Promise<void> {
    const link = this.deps.peers.get(id)
    if (!link?.connected || this.policy() === 'off') return
    this.followOnly.delete(id)
    try {
      const theirs = (await link.request<{ appearance: Appearance }>('appearance.get', {})).appearance
      this.takeFrom(id, theirs)
    } catch (err) {
      // A host from before C2 has no record: nothing to follow or to give.
      this.log(`${link.env.name}: ${message(err)}`)
      return
    }
    await this.write(id, this.deps.book.get())
  }

  /** A peer's `appearance` push: merged. Consumes it. */
  onPeerPush(from: string, push: ServerPush): boolean {
    if (push.push !== 'appearance') return false
    if (this.policy() !== 'off') this.takeFrom(from, push.appearance)
    return true
  }

  private takeFrom(id: string, appearance: Appearance): void {
    this.source = id
    try {
      this.deps.book.take(appearance)
    } finally {
      this.source = null
    }
  }

  private send(appearance: Appearance): void {
    for (const link of this.deps.peers.all()) {
      if (!link.connected || link.id === this.source || this.followOnly.has(link.id)) continue
      void this.write(link.id, appearance)
    }
  }

  private async write(id: string, appearance: Appearance): Promise<void> {
    const link = this.deps.peers.get(id)
    if (!link?.connected || this.followOnly.has(id) || this.policy() !== 'edit') return
    try {
      await link.request('appearance.set', { appearance })
    } catch (err) {
      // Refused for its kind: it follows that host from now on. Anything else waits for the next link-up.
      if (/^forbidden\b/.test(message(err))) this.followOnly.add(id)
      this.log(`${link.env.name}: ${message(err)}`)
    }
  }
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err))
