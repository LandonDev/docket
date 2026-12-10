import type { ServerPush } from '@shared/contract'
import type { DesignSystem } from '@shared/designSystem'
import type { ProjectMeta, WorkspaceMeta } from '@shared/domain'
import { headlessOf, ProjectSettingsBundleSchema, settingsHomeOf, type HostBuild, type ProjectSettingsBundle } from '@shared/projectLinks'
import { legStatus, type SyncStatus } from '@shared/syncStatus'
import type { Peers, WorkspaceSnapshot } from './peers'
import { SyncLedger } from './syncLedger'
import { POLICY_WRITES, followRefusal, type SyncPolicyValue } from '@shared/syncPolicy'

/**
 * Project settings live on the box (docs/box.md "One project across hosts:
 * settings live on the box"). A linked project's settings home is the copy
 * `settingsHomeOf` names: the copy on the headless host (the box), never a
 * desktop's while the box holds one. This module
 * runs on the host that holds the admin peer link (the Mac) and does two
 * things, both for a linked project whose home is a peer:
 *
 *  - follows: on link-up, on the peer's `projects` push and every 5 minutes
 *    (debounced per peer), it reads the peer's catalog and, for each local
 *    copy whose home's stamp is newer than its own, pulls the home's bundle
 *    and writes it here under the local id with the home's stamp. A home that
 *    never stamped a setting takes this copy's bundle once instead (its
 *    own name and archive kept); otherwise it never writes toward the home.
 *  - routes writes (`forward`, the one rule the RPC handlers ask): a write
 *    to such a project goes to the home's copy over the link, then the
 *    home's bundle is written here, so the next pull has nothing to do. A
 *    home out of reach refuses the write and nothing is written here.
 *
 * A linked workspace's name follows the same home (`workspace.rename`):
 * the home's name wins on link-up, on its `workspaces` push and in the
 * periodic pull, and a rename here goes to the home first (`renameWorkspace`).
 * Its design system and its preamble follow it the same way
 * (`workspace.setDesignSystem`, `workspace.setPreamble`); a Work workspace's
 * stay on its own host. The box never sends a managed computer a workspace
 * preamble (`withoutPreambles`), so one there keeps its own.
 *
 * Which peer holds a copy is remembered per peer in the settings table
 * (`PEER_KEY`), so a Mac that boots with the box down still knows the box is
 * the home and refuses instead of writing what the next pull would undo.
 */

export const PROJECT_SETTINGS_PERIOD_MS = 5 * 60_000
export const PROJECT_SETTINGS_DEBOUNCE_MS = 500
export const PEER_KEY = 'project-settings-sync:peer:'
/** The last round with each home (syncLedger.ts): the project settings' sync record. */
export const PROJECT_SETTINGS_STATUS_KEY = 'project-settings-sync.status'

/** What this host remembers of a peer: its platform, whether it is headless and its linked projects. */
interface PeerRecord {
  platform: string | null
  /** headlessOf the peer's last hello; absent from a record older than the field */
  headless?: boolean | null
  projects: { id: string; workspaceId: string; linkId: string; name: string }[]
  /** its linked workspaces; absent from a record older than the field */
  workspaces?: { id: string; linkId: string; name: string }[]
}

type Link = NonNullable<ReturnType<Peers['get']>>

export interface ProjectSettingsSyncDeps {
  environmentId: string
  /** This computer is managed (devices/managedFence.ts): it follows nothing; its window reads the box. */
  fenced?: () => boolean
  /** This host's `process.platform`. */
  platform: string
  /** This host runs headless (buildInfo.ts hostHeadless); absent, `platform` decides as for an older build. */
  headless?: boolean
  registry: {
    listProjects(): ProjectMeta[]
    getProject(projectId: string): ProjectMeta | null
    getProjectSettings(projectId: string): ProjectSettingsBundle
    setProjectSettings(projectId: string, bundle: ProjectSettingsBundle, at?: number): void
    listWorkspaces(): WorkspaceMeta[]
    renameWorkspace(workspaceId: string, name: string): void
    setWorkspaceDesignSystem(workspaceId: string, designSystem: DesignSystem | null): void
    setWorkspacePreamble(workspaceId: string, preamble: string | null, enabled: boolean): void
  }
  store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }
  peers: Pick<Peers, 'get' | 'all'>
  /** This computer's sync option for skills, add-ons, rules and project settings (remote/syncPolicy.ts): off takes
   *  nothing, follow takes the home's and sends no write. */
  policy?: () => SyncPolicyValue
  log?: (line: string) => void
  now?: () => number
}

/** Where a settings write goes: here, or the home's copy on a peer. */
export type SettingsRoute =
  | { kind: 'local' }
  | { kind: 'home'; link: Link; localId: string; peerProjectId: string; peerWorkspaceId: string }

export class ProjectSettingsSync {
  private readonly timers = new Map<string, { timer: NodeJS.Timeout; workspaces?: WorkspaceSnapshot }>()
  private readonly running = new Map<string, Promise<void>>()
  private readonly again = new Map<string, WorkspaceSnapshot | undefined>()
  private period: NodeJS.Timeout | null = null
  private closed = false
  /** The peers the last pull found to be the home of a linked project or workspace here. */
  private readonly following = new Set<string>()
  private readonly ledger: SyncLedger

  constructor(private readonly deps: ProjectSettingsSyncDeps) {
    this.ledger = new SyncLedger(deps.store, PROJECT_SETTINGS_STATUS_KEY, () => this.now())
  }

  private policy(): SyncPolicyValue {
    return this.deps.policy?.() ?? 'edit'
  }

  /** A write the home would take from this computer only while it may edit. */
  private mayWrite(method: string): void {
    const value = this.policy()
    if (Object.hasOwn(POLICY_WRITES, method) && value !== 'edit') throw new Error(followRefusal('shared', value))
  }

  /** Sync now (`sync.now`): one pull from every peer. */
  async syncNow(): Promise<void> {
    await Promise.all(this.deps.peers.all().map((link) => this.syncWith(link.id)))
  }

  /** The sync record with each home this host follows (shared/syncStatus.ts): rides this host's facts. */
  syncRecords(): SyncStatus[] {
    return this.deps.peers
      .all()
      .filter((link) => this.following.has(link.id))
      .map((link) =>
        legStatus({ host: this.deps.environmentId, kind: 'projects', on: this.policy() !== 'off', connected: link.connected, running: this.running.has(link.id), ...this.ledger.get(link.id) })
      )
  }

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[project-settings] ${l}`)))(line)
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  start(): void {
    if (this.period || this.closed) return
    this.period = setInterval(() => {
      for (const link of this.deps.peers.all()) this.schedule(link.id)
    }, PROJECT_SETTINGS_PERIOD_MS)
    this.period.unref?.()
  }

  close(): void {
    this.closed = true
    if (this.period) clearInterval(this.period)
    this.period = null
    for (const { timer } of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }

  linkUp(id: string, workspaces?: WorkspaceSnapshot): void {
    this.schedule(id, workspaces)
  }

  /** A peer's `projects` or `workspaces` push: remember its catalog and follow it. Never consumes the push. */
  onPeerPush(from: string, push: ServerPush): boolean {
    if (push.push === 'projects') this.remember(from, push.projects)
    else if (push.push === 'workspaces') this.rememberWorkspaces(from, push.workspaces)
    else return false
    this.schedule(from)
    return false
  }

  /** Debounced: a burst of pushes is one pull. */
  schedule(id: string, workspaces?: WorkspaceSnapshot): void {
    if (this.closed) return
    const scheduled = this.timers.get(id)
    if (scheduled) clearTimeout(scheduled.timer)
    workspaces ??= scheduled?.workspaces
    const timer = setTimeout(() => {
      this.timers.delete(id)
      void this.syncWith(id, workspaces)
    }, PROJECT_SETTINGS_DEBOUNCE_MS)
    timer.unref?.()
    this.timers.set(id, { timer, workspaces })
  }

  /** One pull from one peer; a call while one runs runs once more after it. */
  syncWith(id: string, workspaces?: WorkspaceSnapshot): Promise<void> {
    if (this.deps.fenced?.()) return Promise.resolve()
    const live = this.running.get(id)
    if (live) {
      this.again.set(id, workspaces)
      return live
    }
    const run = (async () => {
      try {
        do {
          this.again.delete(id)
          await this.pull(id, workspaces)
          workspaces = this.again.get(id)
        } while (this.again.has(id) && !this.closed)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        if (this.following.has(id)) this.ledger.failed(id, message)
        this.log(`${this.deps.peers.get(id)?.env.name ?? id}: ${message}`)
      } finally {
        this.running.delete(id)
      }
    })()
    this.running.set(id, run)
    return run
  }

  private async pull(id: string, workspaces?: WorkspaceSnapshot): Promise<void> {
    const link = this.deps.peers.get(id)
    if (!link?.connected) return
    if (this.following.has(id)) this.ledger.tried(id)
    const theirs = await link.request<ProjectMeta[]>('project.list')
    this.remember(id, theirs)
    const linked = [...this.deps.registry.listProjects(), ...this.deps.registry.listWorkspaces()].filter((x) => x.linkId)
    if (linked.some((x) => this.homeOf(x.linkId!) === id)) {
      if (!this.following.has(id)) this.ledger.tried(id)
      this.following.add(id)
    } else this.following.delete(id)
    if (this.policy() === 'off') return
    const byLink = new Map(theirs.filter((p) => p.linkId).map((p) => [p.linkId!, p]))
    for (const local of this.deps.registry.listProjects()) {
      const peer = local.linkId ? byLink.get(local.linkId) : undefined
      if (!peer || this.homeOf(local.linkId!) !== id) continue
      const theirStamp = peer.settingsUpdatedAt ?? null
      // A home that never changed a setting has nothing to follow: it takes
      // this copy's settings once (the ones it had before the link), so a
      // forwarded write later never swaps them for the home's blanks.
      if (theirStamp === null) {
        if (this.policy() === 'edit') await this.seed(link, local.id, peer)
        continue
      }
      if (local.settingsUpdatedAt != null && theirStamp <= local.settingsUpdatedAt) continue
      await this.apply(link, local.id, peer.id)
    }
    await this.followWorkspaces(id, link, workspaces)
    if (this.following.has(id)) this.ledger.done(id)
  }

  /** Each linked workspace whose home is this peer takes the home's name, and a code workspace its design system. */
  private async followWorkspaces(id: string, link: Link, workspaces?: WorkspaceSnapshot): Promise<void> {
    const linked = this.deps.registry.listWorkspaces().filter((w) => w.linkId)
    if (linked.length === 0) return
    const theirs = await (workspaces?.() ?? link.request<WorkspaceMeta[]>('workspace.list'))
    if (this.deps.fenced?.()) return // became managed while it read: nothing of the box's lands here
    this.rememberWorkspaces(id, theirs)
    const byLink = new Map(theirs.filter((w) => w.linkId).map((w) => [w.linkId!, w]))
    for (const local of linked) {
      const peer = byLink.get(local.linkId!)
      if (!peer || this.homeOf(local.linkId!) !== id) continue
      if (peer.name !== local.name) {
        this.deps.registry.renameWorkspace(local.id, peer.name)
        this.log(`${link.env.name}: followed the name ${peer.name}`)
      }
      if (local.kind === 'work') continue
      if (!sameDesign(local.designSystem, peer.designSystem)) {
        this.deps.registry.setWorkspaceDesignSystem(local.id, peer.designSystem ?? null)
        this.log(`${link.env.name}: followed the design system of ${peer.name}`)
      }
      // A preamble the home withheld (undefined: this host is managed, or the home is older) is never cleared here.
      if (peer.preamble !== undefined && ((local.preamble ?? null) !== (peer.preamble ?? null) || (local.preambleEnabled ?? true) !== (peer.preambleEnabled ?? true))) {
        this.deps.registry.setWorkspacePreamble(local.id, peer.preamble ?? null, peer.preambleEnabled ?? true)
        this.log(`${link.env.name}: followed the preamble of ${peer.name}`)
      }
    }
  }

  /** The home's bundle, written here under the local id with the home's stamp. */
  private async apply(link: Link, localId: string, peerProjectId: string): Promise<void> {
    const bundle = ProjectSettingsBundleSchema.parse(await link.request('project.settings.get', { projectId: peerProjectId }))
    if (this.deps.fenced?.()) return // a pull under way when this computer became managed writes nothing
    this.deps.registry.setProjectSettings(localId, bundle, bundle.updatedAt ?? this.now())
    this.log(`${link.env.name}: followed ${bundle.name}`)
  }

  /** This copy's settings, written on a home that never stamped one; its name and archive stay the home's. */
  private async seed(link: Link, localId: string, peer: ProjectMeta): Promise<void> {
    const mine = this.deps.registry.getProjectSettings(localId)
    const { preamble, accountPins, review, plans, build, turnPass, startOn } = mine
    if (preamble === null && !Object.values(accountPins).some(Boolean) && !review && !plans && !build && !turnPass && !startOn) return
    await link.request('project.settings.set', {
      projectId: peer.id,
      bundle: { ...mine, name: peer.name, archived: peer.archived }
    })
    await this.apply(link, localId, peer.id)
    this.log(`${link.env.name}: seeded ${peer.name}`)
  }

  // ── the settings home ───────────────────────────────────────────────

  private record(id: string): PeerRecord | null {
    const raw = this.deps.store.getSetting(`${PEER_KEY}${id}`)
    if (!raw) return null
    try {
      return JSON.parse(raw) as PeerRecord
    } catch {
      return null
    }
  }

  private remember(id: string, projects: ProjectMeta[]): void {
    this.write(id, {
      projects: projects
        .filter((p) => p.linkId)
        .map((p) => ({ id: p.id, workspaceId: p.workspaceId, linkId: p.linkId!, name: p.name }))
    })
  }

  private rememberWorkspaces(id: string, workspaces: WorkspaceMeta[]): void {
    this.write(id, {
      workspaces: workspaces.filter((w) => w.linkId).map((w) => ({ id: w.id, linkId: w.linkId!, name: w.name }))
    })
  }

  private write(id: string, patch: Partial<Pick<PeerRecord, 'projects' | 'workspaces'>>): void {
    const link = this.deps.peers.get(id)
    const prior = this.record(id)
    const record: PeerRecord = {
      platform: link?.build?.platform ?? prior?.platform ?? null,
      headless: headlessOf(link?.build) ?? prior?.headless ?? null,
      projects: patch.projects ?? prior?.projects ?? [],
      workspaces: patch.workspaces ?? prior?.workspaces
    }
    const raw = JSON.stringify(record)
    if (raw !== this.deps.store.getSetting(`${PEER_KEY}${id}`)) this.deps.store.setSetting(`${PEER_KEY}${id}`, raw)
  }

  private buildOf = (id: string): HostBuild | null => {
    if (id === this.deps.environmentId) return { platform: this.deps.platform, headless: this.deps.headless }
    return this.deps.peers.get(id)?.build ?? this.record(id)
  }

  /** The environment id of a link's settings home among this host and the peers holding a copy. */
  homeOf(linkId: string): string {
    const copies = [{ environmentId: this.deps.environmentId }]
    for (const link of this.deps.peers.all()) {
      const r = this.record(link.id)
      if (r?.projects.some((p) => p.linkId === linkId) || r?.workspaces?.some((w) => w.linkId === linkId)) copies.push({ environmentId: link.id })
    }
    return settingsHomeOf(copies, this.buildOf) ?? this.deps.environmentId
  }

  /**
   * Where a write to the project's settings goes. An unlinked project, or
   * one whose home is this host, is written here as it always was. A home
   * out of reach is a refusal, with nothing written.
   */
  route(projectId: string): SettingsRoute {
    const local = this.deps.registry.getProject(projectId)
    if (!local?.linkId) return { kind: 'local' }
    const home = this.homeOf(local.linkId)
    if (home === this.deps.environmentId) return { kind: 'local' }
    const link = this.deps.peers.get(home)
    const copy = this.record(home)?.projects.find((p) => p.linkId === local.linkId)
    if (!link || !copy) return { kind: 'local' }
    if (!link.connected) throw new Error(refusal(local.name, link.env.name))
    return { kind: 'home', link, localId: local.id, peerProjectId: copy.id, peerWorkspaceId: copy.workspaceId }
  }

  /**
   * A settings write: `true` when it went to the home (the same method on
   * the home's copy) and the home's bundle now stands here too; `false`
   * when the caller writes it here as before. Throws the refusal.
   */
  async forward(projectId: string | null | undefined, method: string, params: Record<string, unknown>): Promise<boolean> {
    if (!projectId) return false
    const r = this.route(projectId)
    if (r.kind === 'local') return false
    this.mayWrite(method)
    const name = this.deps.registry.getProject(projectId)?.name ?? projectId
    try {
      await r.link.request(method, {
        ...params,
        projectId: r.peerProjectId,
        ...('workspaceId' in params ? { workspaceId: r.peerWorkspaceId } : {})
      })
    } catch (err) {
      if (!r.link.connected) throw new Error(refusal(name, r.link.env.name))
      throw err
    }
    try {
      await this.apply(r.link, r.localId, r.peerProjectId)
    } catch (err) {
      // The home has it; the next pull brings it here.
      this.log(`${r.link.env.name}: ${err instanceof Error ? err.message : String(err)}`)
    }
    return true
  }

  /**
   * A workspace's rename: a linked workspace whose home is a peer is renamed
   * there first, then here, so the next pull has nothing to do; a home out of
   * reach refuses and nothing is written. Otherwise it is renamed here.
   */
  async renameWorkspace(workspaceId: string, name: string): Promise<void> {
    const local = this.deps.registry.listWorkspaces().find((w) => w.id === workspaceId)
    const home = local?.linkId ? this.homeOf(local.linkId) : this.deps.environmentId
    const link = home === this.deps.environmentId ? undefined : this.deps.peers.get(home)
    const copy = link && this.record(home)?.workspaces?.find((w) => w.linkId === local!.linkId)
    if (!link || !copy) return this.deps.registry.renameWorkspace(workspaceId, name)
    if (!link.connected) throw new Error(refusal(local!.name, link.env.name))
    try {
      await link.request('workspace.rename', { workspaceId: copy.id, name })
    } catch (err) {
      if (!link.connected) throw new Error(refusal(local!.name, link.env.name))
      throw err
    }
    this.deps.registry.renameWorkspace(workspaceId, name)
  }

  /** Each peer in reach whose workspaces were never heard is asked for them; one that will not say refuses the save. */
  private async hearWorkspaces(name: string): Promise<void> {
    for (const link of this.deps.peers.all()) {
      if (!link.connected || this.record(link.id)?.workspaces !== undefined) continue
      try {
        this.rememberWorkspaces(link.id, await link.request<WorkspaceMeta[]>('workspace.list'))
      } catch {
        throw new Error(link.connected ? unheard(name, link.env.name) : refusal(name, link.env.name))
      }
    }
  }

  /**
   * A workspace's design system, as `renameWorkspace` writes a name: a linked
   * code workspace whose home is a peer is written there first, then here; a
   * home out of reach refuses and nothing is written. An unlinked workspace,
   * or a Work one, is written here alone. The home is never guessed: a peer
   * in reach whose workspaces this host has not heard yet is asked first, so
   * a save made before its first catalog arrives is not one the next pull
   * would put back.
   */
  setWorkspaceDesignSystem(workspaceId: string, designSystem: DesignSystem | null): Promise<void> {
    return this.writeWorkspace(workspaceId, 'workspace.setDesignSystem', { designSystem }, () =>
      this.deps.registry.setWorkspaceDesignSystem(workspaceId, designSystem))
  }

  /** A workspace's preamble, written as its design system is: on the home first for a linked code workspace. */
  setWorkspacePreamble(workspaceId: string, preamble: string | null, enabled: boolean): Promise<void> {
    return this.writeWorkspace(workspaceId, 'workspace.setPreamble', { preamble, enabled }, () =>
      this.deps.registry.setWorkspacePreamble(workspaceId, preamble, enabled))
  }

  private async writeWorkspace(workspaceId: string, method: string, params: Record<string, unknown>, writeHere: () => void): Promise<void> {
    const local = this.deps.registry.listWorkspaces().find((w) => w.id === workspaceId)
    if (local?.linkId && local.kind !== 'work') await this.hearWorkspaces(local.name)
    const home = local?.linkId && local.kind !== 'work' ? this.homeOf(local.linkId) : this.deps.environmentId
    const link = home === this.deps.environmentId ? undefined : this.deps.peers.get(home)
    const copy = link && this.record(home)?.workspaces?.find((w) => w.linkId === local!.linkId)
    if (!link || !copy) return writeHere()
    this.mayWrite(method)
    if (!link.connected) throw new Error(refusal(local!.name, link.env.name))
    try {
      await link.request(method, { workspaceId: copy.id, ...params })
    } catch (err) {
      if (!link.connected) throw new Error(refusal(local!.name, link.env.name))
      throw err
    }
    writeHere()
  }
}

/** The workspaces as a managed computer is sent them: no preamble, so its threads never take his house rules. */
export const withoutPreambles = (workspaces: WorkspaceMeta[]): WorkspaceMeta[] =>
  workspaces.map(({ preamble: _p, preambleEnabled: _e, ...rest }) => rest)

/** Why a save waits on a peer whose copies could not be read. */
export const unheard = (name: string, peer: string): string => `${peer} has not said which workspaces it holds, so ${name}'s settings cannot be saved yet. Try again.`

/** Whether two design systems are the same setting, by their JSON; none and null are one. */
const sameDesign = (a: DesignSystem | null | undefined, b: DesignSystem | null | undefined): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

export const refusal = (project: string, host: string): string => `refused: settings of ${project} live on ${host}; it is offline`
