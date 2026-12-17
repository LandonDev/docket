import type { Principal } from '@shared/capabilities'
import type { Caller } from '@shared/computerKind'
import { mergeWorkspaceLayout, parseWorkspaceLayout, type WorkspaceLayout } from '@shared/workspaceLayout'
import { PreferenceSync, type PreferenceSyncDeps } from './preferenceSync'

// Check the live binding on every delivery. A socket may outlive its role.
export function mayReadLayout(principal: Principal, giver: boolean, provedOwn: boolean): boolean {
  if (principal.kind === 'local') return principal.thread === undefined
  if (principal.audience !== 'client' || principal.client === 'phone' || principal.via || principal.sessionId) return false
  if (principal.caps.includes('device')) return provedOwn && principal.caps.includes('own')
  return giver && principal.caps.includes('admin')
}

export const LAYOUT_REFUSED = 'forbidden: workspace layout is private to the owner’s computers'
const KEY = 'workspaceLayout'
const OWN = 'workspaceLayout.own'
const OWN_LIFETIME = 30 * 86_400_000
type Confirmation = { box: string; generation: number; at: number }
type Access = 'pending' | 'denied' | 'allowed'
const MAX_CLOCK_LEAD = 24 * 60 * 60 * 1000
type Listener = (layout: WorkspaceLayout) => void

export class WorkspaceLayoutBook {
  private readonly listeners = new Set<Listener>()
  private readonly resets = new Set<() => void>()
  private access: Access = 'allowed'

  constructor(
    private readonly store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void },
    readonly follows: () => boolean,
    private readonly now: () => number = Date.now
  ) {}

  setAccess(access: Access, own?: Confirmation): void {
    if (access === 'denied') {
      for (const key of [OWN, KEY]) if (this.store.getSetting(key) !== null) this.store.setSetting(key, null)
    } else if (access === 'allowed' && own) {
      const saved = JSON.stringify(own)
      if (this.store.getSetting(OWN) !== saved) this.store.setSetting(OWN, saved)
    }
    if (this.access === access) return
    this.access = access
    if (access === 'allowed') this.announce()
    else for (const reset of this.resets) reset()
  }

  // A local window can see the last saved copy during a short outage.
  // Reading it cannot renew ownership, enable writes or start peer sync.
  readCached(box: string, generation: number) {
    if (this.access !== 'pending') throw new Error(LAYOUT_REFUSED)
    let own: (Confirmation & { seenAt?: number }) | null
    try {
      own = JSON.parse(this.store.getSetting(OWN) ?? 'null')
    } catch {
      throw new Error(LAYOUT_REFUSED)
    }
    if (!own || own.box !== box || own.generation !== generation || !Number.isSafeInteger(own.at))
      throw new Error(LAYOUT_REFUSED)
    const previous = own.seenAt ?? own.at
    const now = this.now()
    if (!Number.isSafeInteger(previous) || previous < own.at || now < previous) throw new Error(LAYOUT_REFUSED)
    // Persist even an expired attempt, so resetting the clock and restarting
    // cannot bring back a cache whose 30 days have already elapsed.
    if (now > previous) this.store.setSetting(OWN, JSON.stringify({ ...own, seenAt: now }))
    if (now - own.at > OWN_LIFETIME) throw new Error(LAYOUT_REFUSED)
    return { workspaceLayout: this.saved(), follow: true }
  }

  onReset(reset: () => void): () => void {
    this.resets.add(reset)
    return () => this.resets.delete(reset)
  }

  get(): WorkspaceLayout {
    return this.access === 'allowed' ? this.saved() : {}
  }

  private saved(): WorkspaceLayout {
    try {
      return parseWorkspaceLayout(JSON.parse(this.store.getSetting(KEY) ?? '{}'), false, this.now() + MAX_CLOCK_LEAD)
    } catch {
      return {}
    }
  }

  read() {
    if (this.access !== 'allowed') throw new Error(LAYOUT_REFUSED)
    return { workspaceLayout: this.get(), follow: this.follows() }
  }

  // Local sockets have no caller. A device can also have a second socket
  // beside its peer link, so check the caller by key as well as registration.
  write(caller: Caller | null, incoming: WorkspaceLayout): void {
    if (this.access !== 'allowed') throw new Error(LAYOUT_REFUSED)
    if (this.follows() || (caller !== null && caller !== 'giver' && caller !== 'own'))
      throw new Error('forbidden: this computer follows the workspace layout')
    this.take(incoming)
  }

  take(incoming: WorkspaceLayout): void {
    if (this.access !== 'allowed') return
    const current = this.get()
    const received = parseWorkspaceLayout(incoming, false, this.now() + MAX_CLOCK_LEAD)
    // A follower may have been an editor before. Its old choices cannot mask
    // the box's record, even if they have later stamps.
    const next = this.follows() ? received : mergeWorkspaceLayout(current, received)
    if (next === current || JSON.stringify(next) === JSON.stringify(current)) return
    this.store.setSetting(KEY, JSON.stringify(next))
    this.announce(next)
  }

  announce(layout = this.get()): void {
    if (this.access !== 'allowed') return
    for (const listener of this.listeners) listener(layout)
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}

export class WorkspaceLayoutSync extends PreferenceSync<WorkspaceLayout> {
  constructor(deps: PreferenceSyncDeps<WorkspaceLayout>) {
    super(deps, KEY, push => push.push === KEY ? push.workspaceLayout : undefined)
  }
}
