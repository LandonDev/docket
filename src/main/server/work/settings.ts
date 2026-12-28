import { isWorker } from '../../worker'
import { jobName } from '../jobAuthority'
import { settingsFor } from './home/settings'
import {
  FAR_JOB,
  parseWorkSettings,
  parseWorkspaceWorkSettings,
  UNANSWERED_WORKSPACE_WORK_SETTINGS,
  WORK_SETTING_KEY,
  WorkspaceWorkSettingsSchema,
  type WorkSettings,
  type WorkspaceWorkSettings
} from '@shared/work'
import type { Store } from '../db'

/**
 * The Work switch and a workspace's own Work settings (docs/agents/work.md).
 *
 * The switch is one setting per host (`settings.work`, `{ enabled }`), off
 * by default. No sync engine carries it: a client that turns it on writes
 * `work.set` to every host it is linked to. Code branches on a row
 * (`kind === 'work'`, `scope === 'work'`), never on the switch; the switch
 * only decides whether Work things can be made, shown and started.
 */
export type WorkSettingsStoreDeps = Pick<Store, 'getSetting' | 'setSetting' | 'getWorkspaceWorkSettings' | 'setWorkspaceWorkSettings'> & Partial<Pick<Store, 'listWorkspaces' | 'onSettingSet'>>

export class WorkSettingsStore {
  private readonly listeners = new Set<(settings: WorkSettings) => void>()

  /**
   * `hostLive` (devices/binding.ts `mayRoute`): a given computer whose binding
   * is no longer live is dropped from every workspace's `mayUseDesktop` as it
   * is read, so no route reaches a removed computer.
   */
  constructor(
    private readonly store: WorkSettingsStoreDeps,
    private readonly hostLive: (envId: string) => boolean = () => true,
    /** Every desktop this host knows (work/scope.ts `knownDesktops`): what a job he set no computer limit on may use. */
    private readonly desktops: () => readonly string[] = () => [],
    /** Adds a computer this host does not know to that set (a window, or a set-up link, names one first). Absent: every list is stored. */
    private readonly named?: (ids: readonly string[]) => void
  ) {
    // The switch is read on every Work request. It is kept in memory only where the store says when anyone writes
    // it (`onSettingSet`), so turning Work off is seen by the very next call; a store that cannot say is read each time.
    this.store.onSettingSet?.(WORK_SETTING_KEY, () => (this.kept = null))
  }
  private kept: WorkSettings | null = null

  get(): WorkSettings {
    if (this.kept) return this.kept
    // A worker has no Work, whatever is stored (work/scope.ts `workEnabled`).
    const read = { ...parseWorkSettings(this.store.getSetting(WORK_SETTING_KEY)), ...(isWorker() ? { enabled: false } : {}) }
    if (this.store.onSettingSet) this.kept = Object.freeze(read)
    return read
  }

  enabled(): boolean {
    return this.get().enabled
  }

  /** Sets the switch; listeners hear it only when it changed. */
  set(next: WorkSettings): WorkSettings {
    if (next.enabled && isWorker()) throw new Error("Work stays off on a worker: others may have root there, and what a job's tools read would stay on its disk. A job's code threads run there without them.")
    const before = this.get()
    this.store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: next.enabled }))
    if (before.enabled !== next.enabled) for (const fn of [...this.listeners]) fn({ enabled: next.enabled })
    return { enabled: next.enabled }
  }

  onChange(fn: (settings: WorkSettings) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** Whether this job stores a list of computers. A stored one stands as it is, an empty one too: an older build wrote
   *  one beside any other setting, and it cannot be told from his own. A value that does not read is no yes to every computer. */
  private listed(id: string): boolean {
    const raw = this.store.getWorkspaceWorkSettings(id)
    if (!raw) return false
    try {
      return Array.isArray((JSON.parse(raw) as { mayUseDesktop?: unknown }).mayUseDesktop)
    } catch {
      return true
    }
  }

  /** Whether a stand-in's settings are its home's own answer now, not the closed defaults read outside one. */
  answered(id: string): boolean {
    return !!settingsFor(id)
  }

  /** A workspace's Work settings; the defaults for one that stored none. "Computer use on <computer>" is a limit of
   *  his, off by default: a job with no list of its own may use every desktop known here. */
  workspace(id: string): WorkspaceWorkSettings {
    // A job with no row here (`FAR_JOB`) reads as a stand-in does: the home's answer inside a start, else unanswered.
    const standIn = id.startsWith(FAR_JOB) || this.store.listWorkspaces?.().find(w => w.id === id)?.home
    const settings = standIn ? settingsFor(id) ?? { ...UNANSWERED_WORKSPACE_WORK_SETTINGS, mayUseDesktop: [] }
      : { ...parseWorkspaceWorkSettings(this.store.getWorkspaceWorkSettings(id)), ...(this.listed(id) ? {} : { mayUseDesktop: [...this.desktops()] }) }
    return settings.mayUseDesktop.every(this.hostLive) ? settings : { ...settings, mayUseDesktop: settings.mayUseDesktop.filter(this.hostLive) }
  }

  /**
   * A removed computer leaves every workspace's `mayUseDesktop` for good, not only as it is read: the
   * same install set up again under its env id gets the reach its new link names and nothing older.
   */
  dropHost(envId: string): number {
    let dropped = 0
    for (const w of this.store.listWorkspaces?.() ?? []) {
      const stored = parseWorkspaceWorkSettings(this.store.getWorkspaceWorkSettings(w.id))
      if (!stored.mayUseDesktop.includes(envId)) continue
      this.store.setWorkspaceWorkSettings(w.id, JSON.stringify({ ...stored, mayUseDesktop: stored.mayUseDesktop.filter((e) => e !== envId) }))
      dropped++
    }
    return dropped
  }

  /** Merges a patch into a workspace's Work settings. Throws for a workspace this host does not have. `oneKind` and
   *  `keepThreads` are never taken here, from any module: only his press's road sets them (`setOneKind`, `setKeepThreads`, work/ctx.ts).
   *  Nor are the three server settings: the Servers page's road writes them after his press (outbox/workspaceServers.ts `write`). */
  setWorkspace(id: string, patch: Partial<WorkspaceWorkSettings>): void {
    const { oneKind: _never, keepThreads: _nor, fenceServers: _his, serversOff: _hisToo, holdOwnSends: _hisAlso, ...rest } = patch
    this.write(id, rest)
  }

  /** His flip for one kind of thread: called by the `work.workspace.set` handler alone, after his press is proved. */
  setOneKind(id: string, on: boolean): void {
    this.write(id, { oneKind: on })
  }

  /** His limit on who reads the job's threads: called as `setOneKind` is. */
  setKeepThreads(id: string, on: boolean): void {
    this.write(id, { keepThreads: on })
  }

  private write(id: string, patch: Partial<WorkspaceWorkSettings>): void {
    const home = this.store.listWorkspaces?.().find(w => w.id === id)?.home
    if (home) throw new Error(`Change this job’s settings on ${jobName(this.store, home)}.`)
    const { mayUseDesktop, ...next } = WorkspaceWorkSettingsSchema.parse({ ...this.workspace(id), ...patch })
    // "No limit" becomes a list only when he turns a computer off: another setting's write stores none, and neither does
    // a list with every computer in it (a new computer added at its set-up, a window naming the ones it knows).
    const listed = this.listed(id)
    const open = !listed && !!this.named && !!patch.mayUseDesktop && this.workspace(id).mayUseDesktop.every((host) => mayUseDesktop.includes(host))
    if (open) this.named!(mayUseDesktop)
    const kept = listed || (patch.mayUseDesktop && !open) ? { mayUseDesktop, ...next } : next
    if (!this.store.setWorkspaceWorkSettings(id, JSON.stringify(kept))) throw new Error(`no such workspace: ${id}`)
  }
}
