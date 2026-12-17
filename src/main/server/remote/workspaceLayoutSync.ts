import type { Caller } from '@shared/computerKind'
import { mergeWorkspaceLayout, parseWorkspaceLayout, type WorkspaceLayout } from '@shared/workspaceLayout'
import { PreferenceSync, type PreferenceSyncDeps } from './preferenceSync'

const KEY = 'workspaceLayout'
type Listener = (layout: WorkspaceLayout) => void

export class WorkspaceLayoutBook {
  private readonly listeners = new Set<Listener>()

  constructor(
    private readonly store: { getSetting(key: string): string | null; setSetting(key: string, value: string): void },
    readonly follows: () => boolean
  ) {}

  get(): WorkspaceLayout {
    try {
      return parseWorkspaceLayout(JSON.parse(this.store.getSetting(KEY) ?? '{}'))
    } catch {
      return {}
    }
  }

  read() {
    return { workspaceLayout: this.get(), follow: this.follows() }
  }

  // Local sockets have no caller. A device can also have a second socket
  // beside its peer link, so check the caller by key as well as registration.
  write(caller: Caller | null, incoming: WorkspaceLayout): void {
    if (this.follows() || (caller !== null && caller !== 'giver' && caller !== 'own'))
      throw new Error('forbidden: this computer follows the workspace layout')
    this.take(incoming)
  }

  take(incoming: WorkspaceLayout): void {
    const current = this.get()
    const received = parseWorkspaceLayout(incoming)
    // A follower may have been an editor before. Its old choices cannot mask
    // the box's record, even if they have later stamps.
    const next = this.follows() ? received : mergeWorkspaceLayout(current, received)
    if (next === current || JSON.stringify(next) === JSON.stringify(current)) return
    this.store.setSetting(KEY, JSON.stringify(next))
    this.announce(next)
  }

  announce(layout = this.get()): void {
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
