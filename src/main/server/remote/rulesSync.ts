import { PERSISTENT_FEATURE, type HostFeature } from '@shared/capabilities'
import { softEfforts, withoutModes } from '@shared/softEfforts'
import type { ServerPush, SettingsHome } from '@shared/contract'
import type { WorkspaceMeta } from '@shared/domain'
import { ThreadDefaultsSchema, type ThreadDefaults } from '@shared/defaults'
import { PlanSettingsSchema, type PlanSettings } from '@shared/plans'
import { HostSettingsSchema, readMarks, type HostSettings } from '@shared/hostOrder'
import { headlessOf, settingsHomeOf, type HostBuild } from '@shared/projectLinks'
import { ReviewSettingsSchema, type ReviewSettings } from '@shared/review'
import { ReviewBookSchema, type ReviewBook } from '@shared/reviewBook'
import { OrchestrationRulesSchema, type OrchestrationRules } from '@shared/rules'
import { PlaybookPageSchema, type PlaybookPage } from '@shared/playbook/page'
import { legStatus, type SyncStatus } from '@shared/syncStatus'
import type { SuggestionRequest, SuggestionResult } from '../playbook/suggestions'
import type { Peers, WorkspaceSnapshot } from './peers'
import { SyncLedger } from './syncLedger'
import { POLICY_WRITES, followRefusal, type SyncPolicyValue } from '@shared/syncPolicy'

/**
 * Rules, thread defaults, global Plans, global Reviews and the book of
 * reviews (shared/reviewBook.ts) live on the box
 * (`settingsHomeOf`). Rules and defaults also sync linked workspaces
 * (paired by `linkId`). Project Plans and Reviews ride projectSettingsSync.
 * This runs on the host holding the admin peer link (the Mac):
 *
 *  - follows: on link-up, on the home's `workspaces` push (the box re-sends
 *    it whenever a synced setting changes) and every 5 minutes, it reads the
 *    home's value of every scope and writes it here when it differs.
 *  - seeds once: a scope this host has never synced with the home takes THIS
 *    host's value onto the home first, but only where the home holds none of
 *    its own (the person edited the rules on the Mac before there was one
 *    copy). A home that has its own copy keeps it and this host follows, so
 *    a fresh PC's defaults never write over the box's (`seed`). The home owns
 *    it from then on.
 *  - routes writes (`forward`): a write for a shared scope goes to the
 *    home and its value is written back here. A home out of reach refuses
 *    with nothing written. A workspace with no copy on
 *    the home stays this host's own. A pull whose read started before a
 *    forward never writes its older answer over the forward's (`writes`).
 *  - exchanges catalogs: on every pull, with every linked host, this host's
 *    visible catalog for the peer's (`catalog.exchange`, peerCatalogs.ts).
 *    One copy of the rules is not enough on its own: each host runs only
 *    what its own CLIs serve (the box has no Muse Code rows), so a host
 *    spawns and lists another's approved models only once it knows them.
 *  - says where a scope lives (`homeFor`): the getter answers it. An older
 *    box keeps Plans and Reviews local until it advertises support.
 */

export const RULES_SYNC_PERIOD_MS = 5 * 60_000
export const RULES_SYNC_DEBOUNCE_MS = 500
const RULE_READ_WINDOW = 4
export const PEER_KEY = 'rules-sync:peer:'
export const SEEDED_KEY = 'rules-sync:seeded:'
/** The last round with the home (syncLedger.ts): the rules' sync record. */
export const RULES_STATUS_KEY = 'rules-sync.status'

interface PeerRecord {
  platform: string | null
  /** headlessOf the peer's last hello; absent from a record older than the field */
  headless?: boolean | null
  workspaces: { id: string; linkId: string }[]
  /** the jobs it is the home of, by sector: a stand-in here is paired with one (`jobScopes`). Absent from a record older than the field. */
  jobs?: { id: string; sector: string; path: string }[]
  features?: readonly string[]
}

type Link = NonNullable<ReturnType<Peers['get']>>

export interface RulesSyncDeps {
  environmentId: string
  /** This computer is managed (devices/managedFence.ts): it follows nothing; its window reads the box. */
  fenced?: () => boolean
  platform: string
  /** This host runs headless (buildInfo.ts hostHeadless); absent, `platform` decides as for an older build. */
  headless?: boolean
  registry: {
    listWorkspaces(): WorkspaceMeta[]
    getOrchestrationRules(workspaceId: string | null): OrchestrationRules | null
    setOrchestrationRules(workspaceId: string | null, rules: OrchestrationRules | null): void
    getThreadDefaults(workspaceId: string | null): ThreadDefaults | null
    setThreadDefaults(workspaceId: string | null, defaults: ThreadDefaults | null): void
    getPlanSettings(projectId: string | null): PlanSettings | null
    setPlanSettings(projectId: string | null, settings: PlanSettings | null): void
    getReviewSettings(projectId: string | null): ReviewSettings | null
    setReviewSettings(projectId: string | null, settings: ReviewSettings | null): void
    /** Absent on an older caller: the hosts kind is not synced. */
    getHostSettings?(): HostSettings | null
    setHostSettings?(settings: HostSettings | null): void
    /** His playbook page, everywhere and per workspace (playbook/pages.ts). Absent on an older caller: not synced. */
    getPlaybook?(workspaceId: string | null): PlaybookPage | null
    setPlaybook?(workspaceId: string | null, page: PlaybookPage | null): void
    /** Absent on an older caller: the recipes kind is not synced. */
    getReviewBook?(): ReviewBook | null
    setReviewBook?(book: ReviewBook | null): void
  }
  store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }
  /** This computer's sync option for skills, add-ons, rules and project settings (remote/syncPolicy.ts): off takes
   *  nothing, follow takes the home's and sends no write. */
  policy?: () => SyncPolicyValue
  peers: Pick<Peers, 'get' | 'all'>
  /** This host's visible catalog, and where the peers' land (peerCatalogs.ts). */
  catalog?: () => unknown
  peerCatalogs?: { set(environmentId: string, catalog: unknown): boolean }
  log?: (line: string) => void
  now?: () => number
}

/** One synced setting: its RPCs, the field it rides in and this host's store. */
interface Kind {
  get: 'rules.get' | 'defaults.get' | 'plans.get' | 'review.get' | 'hosts.get' | 'playbook.get' | 'reviewRecipes.get'
  set: 'rules.set' | 'defaults.set' | 'plans.set' | 'review.set' | 'hosts.set' | 'playbook.set' | 'reviewRecipes.set'
  field: 'rules' | 'defaults' | 'settings' | 'page' | 'book'
  /** Feature-gated kinds sync the global project scope alone, unless `scoped`. */
  feature?: HostFeature
  /** A feature-gated kind that syncs every shared scope, each seeded on its own (his playbook page). */
  scoped?: true
  stored(answer: Record<string, unknown>): unknown
  parse(value: unknown): unknown
  read(workspaceId: string | null): unknown
  write(workspaceId: string | null, value: unknown): void
}

/** A shared scope: the global set, or a workspace both hosts hold. */
export interface Scope {
  key: string
  local: string | null
  peer: string | null
}

export class RulesSync {
  private readonly kinds: Kind[]
  private readonly timers = new Map<string, { timer: NodeJS.Timeout; workspaces?: WorkspaceSnapshot }>()
  private readonly running = new Map<string, Promise<void>>()
  private readonly again = new Map<string, WorkspaceSnapshot | undefined>()
  private readonly linkUpRuns = new WeakMap<WorkspaceSnapshot, Promise<void>>()
  private period: NodeJS.Timeout | null = null
  private closed = false
  /** A pull started before a write to its scope never replaces that write. */
  private readonly writes = new Map<string, number>()
  private readonly unexchanged = new Set<string>()
  /** A fresh hello can restore a feature a previous socket refused. */
  private readonly unsupported = new WeakMap<readonly string[], Set<string>>()
  private readonly ledger: SyncLedger

  constructor(private readonly deps: RulesSyncDeps) {
    this.ledger = new SyncLedger(deps.store, RULES_STATUS_KEY, deps.now)
    const r = deps.registry
    this.kinds = [
      {
        get: 'rules.get',
        set: 'rules.set',
        field: 'rules',
        stored: (v) => v.overridden ? v.rules : null,
        parse: (v) => OrchestrationRulesSchema.nullable().parse(softEfforts(v)),
        read: (ws) => r.getOrchestrationRules(ws),
        write: (ws, v) => r.setOrchestrationRules(ws, v as OrchestrationRules | null)
      },
      {
        get: 'defaults.get',
        set: 'defaults.set',
        field: 'defaults',
        stored: (v) => v.overridden ? v.defaults : null,
        parse: (v) => ThreadDefaultsSchema.nullable().parse(softEfforts(v)),
        read: (ws) => r.getThreadDefaults(ws),
        write: (ws, v) => r.setThreadDefaults(ws, v as ThreadDefaults | null)
      },
      {
        get: 'plans.get',
        set: 'plans.set',
        field: 'settings',
        feature: 'rulesSync.plans',
        stored: (v) => v.overridden ? v.settings : null,
        parse: (v) => PlanSettingsSchema.nullable().parse(softEfforts(v)),
        read: () => r.getPlanSettings(null),
        write: (_, v) => r.setPlanSettings(null, v as PlanSettings | null)
      },
      {
        get: 'review.get',
        set: 'review.set',
        field: 'settings',
        feature: 'rulesSync.review',
        stored: (v) => v.global,
        parse: (v) => ReviewSettingsSchema.nullable().parse(softEfforts(v)),
        read: () => r.getReviewSettings(null),
        write: (_, v) => r.setReviewSettings(null, v as ReviewSettings | null)
      },
      ...(r.getHostSettings && r.setHostSettings
        ? [
            {
              get: 'hosts.get',
              set: 'hosts.set',
              field: 'settings',
              feature: 'rulesSync.hosts',
              stored: (v) => (v.overridden ? v.settings : null),
              // One mark in a shape this Docket does not know is left out, never the whole set (readMarks).
              parse: (v) => HostSettingsSchema.nullable().parse(v && typeof v === 'object' && 'marks' in v && v.marks != null ? { ...v, marks: readMarks(v.marks) } : v),
              read: () => r.getHostSettings!(),
              write: (_, v) => r.setHostSettings!(v as HostSettings | null)
            } satisfies Kind
          ]
        : []),
      ...(r.getPlaybook && r.setPlaybook
        ? [
            {
              get: 'playbook.get',
              set: 'playbook.set',
              field: 'page',
              feature: 'rulesSync.playbook',
              scoped: true,
              stored: (v) => (v.overridden ? v.page : null),
              parse: (v) => PlaybookPageSchema.nullable().parse(v),
              read: (ws) => r.getPlaybook!(ws),
              write: (ws, v) => r.setPlaybook!(ws, v as PlaybookPage | null)
            } satisfies Kind
          ]
        : []),
      ...(r.getReviewBook && r.setReviewBook
        ? [
            {
              get: 'reviewRecipes.get',
              set: 'reviewRecipes.set',
              field: 'book',
              feature: 'rulesSync.recipes',
              stored: (v) => (v.overridden ? v.book : null),
              parse: (v) => ReviewBookSchema.nullable().parse(v),
              read: () => r.getReviewBook!(),
              write: (_, v) => r.setReviewBook!(v as ReviewBook | null)
            } satisfies Kind
          ]
        : [])
    ]
  }

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[rules-sync] ${l}`)))(line)
  }

  start(): void {
    if (this.period || this.closed) return
    this.period = setInterval(() => {
      for (const link of this.deps.peers.all()) this.schedule(link.id)
    }, RULES_SYNC_PERIOD_MS)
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

  /** The peer's `workspaces` push: follow it. Never consumes the push. */
  onPeerPush(from: string, push: ServerPush): boolean {
    if (push.push === 'workspaces') this.schedule(from)
    return false
  }

  /** This host's catalog moved (a probe landed): every linked host hears it. */
  catalogChanged(): void {
    for (const link of this.deps.peers.all()) this.schedule(link.id)
  }

  schedule(id: string, workspaces?: WorkspaceSnapshot): void {
    if (this.closed) return
    const scheduled = this.timers.get(id)
    if (scheduled) clearTimeout(scheduled.timer)
    workspaces ??= scheduled?.workspaces
    const timer = setTimeout(() => {
      this.timers.delete(id)
      void this.syncWith(id, workspaces)
    }, RULES_SYNC_DEBOUNCE_MS)
    timer.unref?.()
    this.timers.set(id, { timer, workspaces })
  }

  /** Each synced rule kind put back to Docket's own in these scopes (a managed computer's purge); the order of computers stays. */
  clearHere(workspaceIds: readonly (string | null)[]): void {
    for (const kind of this.kinds) if (kind.get !== 'hosts.get') for (const ws of workspaceIds) kind.write(ws, null)
  }

  syncWith(id: string, workspaces?: WorkspaceSnapshot): Promise<void> {
    if (this.deps.fenced?.()) return Promise.resolve()
    const opened = workspaces && this.linkUpRuns.get(workspaces)
    if (opened) return opened
    const run = this.run(id, workspaces)
    if (workspaces) this.linkUpRuns.set(workspaces, run)
    return run
  }

  private run(id: string, workspaces?: WorkspaceSnapshot): Promise<void> {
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
        if (this.homeOf() === id) this.ledger.failed(id, message)
        this.log(`${this.deps.peers.get(id)?.env.name ?? id}: ${message}`)
      } finally {
        this.running.delete(id)
      }
    })()
    this.running.set(id, run)
    return run
  }

  private policy(): SyncPolicyValue {
    return this.deps.policy?.() ?? 'edit'
  }

  /** A write the home would take from this computer only while it may edit. */
  private mayWrite(method: string): void {
    const value = this.policy()
    if (Object.hasOwn(POLICY_WRITES, method) && value !== 'edit') throw new Error(followRefusal('shared', value))
  }

  /** Sync now (`sync.now`): one round with the home, when it is a peer. */
  syncNow(): Promise<void> {
    const home = this.homeOf()
    return this.deps.peers.get(home) ? this.syncWith(home) : Promise.resolve()
  }

  /** The rules' sync record with the home (shared/syncStatus.ts): rules, defaults, global Plans and Reviews, his
   *  order of computers. Rides this host's facts; none on the home itself. */
  syncRecords(): SyncStatus[] {
    const home = this.homeOf()
    const link = this.deps.peers.all().find((l) => l.id === home)
    if (!link) return []
    return [legStatus({ host: this.deps.environmentId, kind: 'rules', on: this.policy() !== 'off', connected: link.connected, running: this.running.has(home), ...this.ledger.get(home) })]
  }

  private async pull(id: string, workspaces?: WorkspaceSnapshot): Promise<void> {
    const link = this.deps.peers.get(id)
    if (!link?.connected) return
    this.remember(link, await (workspaces?.() ?? link.request<WorkspaceMeta[]>('workspace.list')))
    await this.exchangeCatalogs(link)
    if (this.homeOf() !== id || this.policy() === 'off') return
    this.ledger.tried(id)

    const seededScopes = new Set(this.seeded(id))
    const jobs = this.sharedScopes(id).flatMap((scope) => {
      const kinds = this.kinds.filter((kind) => !kind.feature || ((kind.scoped || scope.local === null) && this.supports(link, kind)))
      return kinds.map((kind, i) => ({ kind, scope, last: i === kinds.length - 1 }))
    })
    const incomplete = new Set<string>()
    const unseeded = new Set<string>()
    for (let i = 0; i < jobs.length; i += RULE_READ_WINDOW) {
      const batch = jobs.slice(i, i + RULE_READ_WINDOW)
      const reads = await Promise.allSettled(batch.map(({ kind, scope }) => this.readSetting(link, kind, scope)))
      // Reads overlap, but each apply, seed and marker keeps its place in the pull.
      for (const [j, { kind, scope, last }] of batch.entries()) {
        const seeded = kind.feature ? this.seeded(id).includes(this.seedKey(kind, scope)) : seededScopes.has(scope.key)
        try {
          const read = reads[j]!
          if (read.status === 'rejected') throw read.reason
          const { before, answer } = read.value
          if (this.writes.get(this.writeKey(kind, scope)) !== before) {
            if (!kind.feature) incomplete.add(scope.key)
          } else {
            const theirs = kind.parse(kind.stored(answer))
            if (seeded || theirs !== null) this.apply(link, kind, scope, theirs)
            else {
              const mine = kind.read(scope.local)
              // Following, this computer's own stays here unseeded: it never sends it, and never takes the home's none.
              if (mine !== null && this.policy() !== 'edit') {
                if (!kind.feature) unseeded.add(scope.key)
                continue
              }
              if (mine !== null) await link.request(kind.set, { ...this.params(kind, scope), [kind.field]: this.forPeer(link, mine) })
            }
            if (kind.feature && !seeded) this.markSeeded(link, this.seedKey(kind, scope))
          }
        } catch (err) {
          if (!this.markUnsupported(link, kind, err)) throw err
        }
        if (last && !seededScopes.has(scope.key) && !incomplete.has(scope.key) && !unseeded.has(scope.key)) this.markSeeded(link, scope.key)
      }
    }
    // A round a write cut short is behind until the next one goes through.
    if (incomplete.size === 0) this.ledger.done(id)
  }

  private params(kind: Kind, scope: Scope): Record<string, string | null> {
    if (kind.get === 'hosts.get' || kind.get === 'reviewRecipes.get') return {}
    return kind.feature && !kind.scoped ? { projectId: null } : { workspaceId: scope.peer }
  }

  /** A feature kind is seeded once: a scoped one once per scope, so a workspace first shared later seeds on its own. */
  private seedKey(kind: Kind, scope: Scope): string {
    return kind.scoped ? `${kind.get}:${scope.key}` : kind.get
  }

  private writeKey(kind: Kind, scope: Scope): string {
    return `${kind.get}:${scope.local ?? ''}`
  }

  private async readSetting(link: Link, kind: Kind, scope: Scope): Promise<{ before: number | undefined; answer: Record<string, unknown> }> {
    const before = this.writes.get(this.writeKey(kind, scope))
    const answer = await link.request<Record<string, unknown>>(kind.get, this.params(kind, scope))
    return { before, answer }
  }

  /** A pull that read before a forward never replaces its answer. */
  private async follow(link: Link, kind: Kind, scope: Scope): Promise<void> {
    const { before, answer } = await this.readSetting(link, kind, scope)
    if (this.writes.get(this.writeKey(kind, scope)) !== before) return
    this.apply(link, kind, scope, kind.parse(kind.stored(answer)))
  }

  private apply(link: Link, kind: Kind, scope: Scope, theirs: unknown): void {
    // a pull under way when this computer became managed writes nothing after its purge
    if (this.deps.fenced?.() || JSON.stringify(theirs) === JSON.stringify(kind.read(scope.local))) return
    kind.write(scope.local, theirs)
    this.log(`${link.env.name}: followed ${kind.get} for ${scope.key}`)
  }

  /** This host's catalog for the peer's; a peer that predates the exchange keeps none. */
  private async exchangeCatalogs(link: Link): Promise<void> {
    const { catalog, peerCatalogs } = this.deps
    if (!catalog || !peerCatalogs) return
    try {
      const res = await link.request<{ catalog: unknown }>('catalog.exchange', { from: this.deps.environmentId, catalog: this.forPeer(link, catalog()) })
      if (peerCatalogs.set(link.id, res.catalog)) this.log(`${link.env.name}: its catalog changed`)
    } catch (err) {
      // Said once per host and boot: an older build answers every pull the same.
      if (this.unexchanged.has(link.id)) return
      this.unexchanged.add(link.id)
      this.log(`${link.env.name}: no catalog exchange (${err instanceof Error ? err.message : String(err)})`)
    }
  }

  // ── the home ────────────────────────────────────────────────────────

  private record(id: string): PeerRecord | null {
    const raw = this.deps.store.getSetting(`${PEER_KEY}${id}`)
    if (!raw) return null
    try {
      return JSON.parse(raw) as PeerRecord
    } catch {
      return null
    }
  }

  private seeded(id: string): string[] {
    try {
      return JSON.parse(this.deps.store.getSetting(`${SEEDED_KEY}${id}`) ?? '[]') as string[]
    } catch {
      return []
    }
  }

  private markSeeded(link: Link, key: string): void {
    const seeded = this.seeded(link.id)
    if (seeded.includes(key)) return
    this.deps.store.setSetting(`${SEEDED_KEY}${link.id}`, JSON.stringify([...seeded, key]))
    this.log(`${link.env.name}: seeded ${key}`)
  }

  private featuresOf(link: Link): readonly string[] {
    const features = link.features ?? this.record(link.id)?.features ?? []
    const refused = this.unsupported.get(features)
    return refused ? features.filter((feature) => !refused.has(feature)) : features
  }

  /** What goes to a host: as it is, or with the mode rungs (`persistent`) left out for one that does not know them,
   *  which would refuse the whole set or catalog over the one word (softEfforts.ts `withoutModes`). */
  private forPeer<T>(link: Link, value: T): T {
    return this.featuresOf(link).includes(PERSISTENT_FEATURE) ? value : withoutModes(value)
  }

  private supports(link: Link, kind: Kind): boolean {
    return !kind.feature || this.featuresOf(link).includes(kind.feature)
  }

  /** Only a missing RPC is a version fallback. Other errors still reach the caller. */
  private markUnsupported(link: Link, kind: Kind, err: unknown): boolean {
    const { feature } = kind
    const hello = link.features
    if (!feature || !hello || !(err instanceof Error) || !/^(?:refused:\s*)?(?:unknown|unsupported) (?:method|kind)\b/i.test(err.message)) return false
    const refused = this.unsupported.get(hello) ?? new Set<string>()
    refused.add(feature)
    this.unsupported.set(hello, refused)
    const record = this.record(link.id)
    if (record) this.saveRecord(link.id, { ...record, features: this.featuresOf(link) })
    this.log(`${link.env.name}: no ${feature} (${err.message})`)
    return true
  }

  private remember(link: Link, workspaces: WorkspaceMeta[]): void {
    const build = link.build
    const previous = this.record(link.id)
    this.saveRecord(link.id, {
      platform: build?.platform ?? previous?.platform ?? null,
      headless: headlessOf(build) ?? previous?.headless ?? null,
      workspaces: workspaces.filter((w) => w.linkId).map((w) => ({ id: w.id, linkId: w.linkId! })),
      jobs: workspaces.flatMap((w) => (w.kind === 'work' && !w.home && w.sector ? [{ id: w.id, sector: w.sector, path: w.path }] : [])),
      features: this.featuresOf(link)
    })
  }

  private saveRecord(id: string, record: PeerRecord): void {
    const raw = JSON.stringify(record)
    if (raw !== this.deps.store.getSetting(`${PEER_KEY}${id}`)) this.deps.store.setSetting(`${PEER_KEY}${id}`, raw)
  }

  /** The settings home among this host and every peer it has synced with once. */
  homeOf(): string {
    const copies = [{ environmentId: this.deps.environmentId }]
    for (const link of this.deps.peers.all()) if (this.record(link.id)) copies.push({ environmentId: link.id })
    return settingsHomeOf(copies, this.buildOf) ?? this.deps.environmentId
  }

  /** A host's hello build: this host's own, a peer's live one, else what its last pull recorded. */
  private buildOf = (id: string): HostBuild | null => {
    if (id === this.deps.environmentId) return { platform: this.deps.platform, headless: this.deps.headless }
    return this.deps.peers.get(id)?.build ?? this.record(id)
  }

  /** The global scope and every local workspace whose link the peer holds too (storeSync.ts reads the same). */
  sharedScopes(id: string): Scope[] {
    const theirs = new Map((this.record(id)?.workspaces ?? []).map((w) => [w.linkId, w.id]))
    const out: Scope[] = [{ key: 'global', local: null, peer: null }]
    for (const ws of this.deps.registry.listWorkspaces()) {
      const peer = ws.linkId ? theirs.get(ws.linkId) : undefined
      if (peer) out.push({ key: ws.linkId!, local: ws.id, peer })
    }
    return out
  }

  /** The job on its home a stand-in here stands for: its workspace id and folder there; null until that computer has said. */
  homeJob(standIn: WorkspaceMeta): { id: string; path: string } | null {
    if (standIn.kind !== 'work' || !standIn.home || !standIn.sector) return null
    return this.record(standIn.home)?.jobs?.find((job) => job.sector === standIn.sector) ?? null
  }

  /** The skills' scopes beside `sharedScopes` (storeSync.ts): each stand-in here of a job `id` is the home of, whose one copy of its skills is there. */
  jobScopes(id: string): Scope[] {
    return this.deps.registry.listWorkspaces().flatMap((ws) => {
      const job = ws.home === id ? this.homeJob(ws) : null
      return job ? [{ key: `job:${ws.sector}`, local: ws.id, peer: job.id }] : []
    })
  }

  /**
   * A settings write: `true` when it went to the home and the
   * home's value now stands here too, `false` when the caller writes it here
   * as before. Throws the refusal when the home is offline.
   */
  async forward(method: Kind['set'], workspaceId: string | null, value: unknown): Promise<boolean> {
    const kind = this.kinds.find((k) => k.set === method)
    if (!kind || (kind.feature && !kind.scoped && workspaceId !== null)) return false
    const home = this.homeOf()
    if (home === this.deps.environmentId) return false
    const link = this.deps.peers.get(home)
    if (!link) return false
    const scope = this.sharedScopes(home).find((s) => s.local === workspaceId)
    if (!scope || !this.supports(link, kind)) return false
    this.mayWrite(method)
    if (!link.connected) throw new Error(refusal(link.env.name, method))
    const key = this.writeKey(kind, scope)
    this.writes.set(key, (this.writes.get(key) ?? 0) + 1)
    try {
      await link.request(method, { ...this.params(kind, scope), [kind.field]: this.forPeer(link, value) })
    } catch (err) {
      if (!link.connected) throw new Error(refusal(link.env.name, method))
      if (this.markUnsupported(link, kind, err)) return false
      throw err
    }
    // A pull may have made its read while the write was on the wire.
    const written = (this.writes.get(key) ?? 0) + 1
    this.writes.set(key, written)
    if (kind.feature) this.markSeeded(link, this.seedKey(kind, scope))
    try {
      await this.follow(link, kind, scope)
    } catch (err) {
      // The home has it; the next pull brings it here.
      if (written === this.writes.get(key)) kind.write(workspaceId, kind.parse(value))
      this.markUnsupported(link, kind, err)
      this.log(`${link.env.name}: ${err instanceof Error ? err.message : String(err)}`)
    }
    return true
  }

  /**
   * One line of his added to his playbook where its one copy lives: the press goes to the home as itself
   * (`playbook.addLine`), which appends to the page it holds, and this host follows the result. A whole page sent from
   * here could be older than the home's and drop a line pressed on another computer meanwhile. `false` when this
   * host's copy is the one (the caller appends here); throws the refusal when the home is out of reach.
   */
  async forwardAddLine(workspaceId: string | null, line: { text: string; reach?: 'master' | 'batch'; from?: { sessionId: string; seq: number; at: number } }): Promise<boolean> {
    const kind = this.kinds.find((k) => k.get === 'playbook.get')
    if (!kind) return false
    const home = this.homeOf()
    if (home === this.deps.environmentId) return false
    const link = this.deps.peers.get(home)
    if (!link) return false
    const scope = this.sharedScopes(home).find((s) => s.local === workspaceId)
    if (!scope || !this.supports(link, kind)) return false
    this.mayWrite('playbook.addLine')
    if (!link.connected) throw new Error(refusal(link.env.name, 'playbook.set'))
    const key = this.writeKey(kind, scope)
    this.writes.set(key, (this.writes.get(key) ?? 0) + 1)
    try {
      await link.request('playbook.addLine', { workspaceId: scope.peer, ...line })
    } catch (err) {
      if (!link.connected) throw new Error(refusal(link.env.name, 'playbook.set'))
      throw err
    }
    this.writes.set(key, (this.writes.get(key) ?? 0) + 1)
    this.markSeeded(link, this.seedKey(kind, scope))
    try {
      await this.follow(link, kind, scope)
    } catch (err) {
      // The home has it; the next pull brings it here.
      this.log(`${link.env.name}: ${err instanceof Error ? err.message : String(err)}`)
    }
    return true
  }

  /** Read and decide against one ledger. Send the id alone, never a follower's possibly stale page. */
  async forwardSuggestion(req: SuggestionRequest): Promise<SuggestionResult | null> {
    if (this.deps.fenced?.()) throw new Error('Open suggestions on your own computer.')
    const home = this.homeOf()
    if (home === this.deps.environmentId) return null
    const scope = this.sharedScopes(home).find((s) => s.local === req.params.workspaceId)
    if (!scope) return null
    const read = req.method === 'playbook.suggestions.list'
    if (!read) this.mayWrite(req.method)
    const link = this.deps.peers.get(home)
    if (!link?.connected) throw new Error(refusal(link?.env.name ?? 'the box', 'playbook.set'))
    if (this.policy() === 'off' || !this.featuresOf(link).includes('playbook.suggestions')) {
      if (read) return { suggestions: [] }
      throw new Error('This computer cannot save a suggestion on the playbook home.')
    }
    const result = await link.request<SuggestionResult>(req.method, { ...req.params, workspaceId: scope.peer })
    if (req.method === 'playbook.suggestions.accept') {
      const kind = this.kinds.find((k) => k.get === 'playbook.get')!
      const key = this.writeKey(kind, scope)
      this.writes.set(key, (this.writes.get(key) ?? 0) + 1)
      // A delayed reply may predate another press. Follow the current page, never install the reply as a snapshot.
      try {
        await this.follow(link, kind, scope)
      } catch {
        this.schedule(home)
      }
    }
    return result
  }

  /** The home's link when another host keeps this kind's one copy and answers now: `hosts.get` asks it for the
   *  computers only it knows. Null when this host's copy is the one, or the home is out of reach. */
  homeLink(method: Kind['get']): Link | null {
    const kind = this.kinds.find((k) => k.get === method)
    if (!kind) return null
    const home = this.homeOf()
    if (home === this.deps.environmentId) return null
    const link = this.deps.peers.get(home)
    return link?.connected && this.supports(link, kind) ? link : null
  }

  /** Where a scope's one copy lives when another host holds it: that host's
   *  name and whether it answers now. Null when this host's copy is the one. */
  homeFor(workspaceId: string | null, method: Kind['get'] = 'rules.get'): SettingsHome | null {
    const kind = this.kinds.find((k) => k.get === method)
    if (!kind || (kind.feature && !kind.scoped && workspaceId !== null)) return null
    const home = this.homeOf()
    if (home === this.deps.environmentId) return null
    const link = this.deps.peers.get(home)
    if (!link || !this.supports(link, kind)) return null
    if (workspaceId !== null && !this.sharedScopes(home).some((s) => s.local === workspaceId)) return null
    return { name: link.env.name, online: link.connected }
  }
}

export const refusal = (host: string, method?: Kind['set']): string => {
  // He reads this one in a dialog, whole.
  if (method === 'reviewRecipes.set') return `refused: Kinds of review are kept on ${host}, which is offline.`
  const settings =
    method === 'plans.set' ? 'plan settings'
    : method === 'review.set' ? 'review settings'
    : method === 'hosts.set' ? 'the order and marks of computers'
    : method === 'playbook.set' ? 'his playbook'
    : 'orchestration rules and thread defaults'
  return `refused: ${settings} live on ${host}; it is offline`
}
