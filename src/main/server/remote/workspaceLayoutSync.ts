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
const MAX_CLOCK_LEAD = 24 * 60 * 60 * 1000
type Listener = (layout: WorkspaceLayout) => void

export class WorkspaceLayoutBook {
  private readonly listeners = new Set<Listener>()
  private readonly resets = new Set<() => void>()
  private allowed = true

  constructor(
    private readonly store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void },
    readonly follows: () => boolean,
    private readonly now: () => number = Date.now
  ) {}

  setAccess(access: 'pending' | 'denied' | 'allowed'): void {
    // A fresh launch can have yesterday's grant. Keep its offline changes
    // sealed from callers while waiting for the box, erase them on denial.
    if (access === 'denied' && this.store.getSetting(KEY) !== null) this.store.setSetting(KEY, null)
    const allowed = access === 'allowed'
    if (this.allowed === allowed) return
    this.allowed = allowed
    if (allowed) this.announce()
    else for (const reset of this.resets) reset()
  }

  onReset(reset: () => void): () => void {
    this.resets.add(reset)
    return () => this.resets.delete(reset)
  }

  get(): WorkspaceLayout {
    if (!this.allowed) return {}
    try {
      return parseWorkspaceLayout(JSON.parse(this.store.getSetting(KEY) ?? '{}'), false, this.now() + MAX_CLOCK_LEAD)
    } catch {
      return {}
    }
  }

  read() {
    if (!this.allowed) throw new Error(LAYOUT_REFUSED)
    return { workspaceLayout: this.get(), follow: this.follows() }
  }

  // Local sockets have no caller. A device can also have a second socket
  // beside its peer link, so check the caller by key as well as registration.
  write(caller: Caller | null, incoming: WorkspaceLayout): void {
    if (!this.allowed) throw new Error(LAYOUT_REFUSED)
    if (this.follows() || (caller !== null && caller !== 'giver' && caller !== 'own'))
      throw new Error('forbidden: this computer follows the workspace layout')
    this.take(incoming)
  }

  take(incoming: WorkspaceLayout): void {
    if (!this.allowed) return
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
    if (!this.allowed) return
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
