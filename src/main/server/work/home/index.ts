import { foldedHere } from '../../jobAuthority'
import type { HostKind } from '@shared/computerKind'
import type { DeviceBinding } from '@shared/contract-devices'
import type { Principal } from '@shared/capabilities'
import type { Claim, Home, HomeList, HomeTarget, Job } from '@shared/contract-work-home'
import { builtInSector } from '@shared/work/ids'
import type { SectorAccount } from '@shared/work/sectors'
import { ownerLinkKey } from '../../remote/linkDefaults'
import type { PeerLink } from '../../remote/peers'
import { mountStandIns, standIns } from './standIn'
import type { WorkCtx } from '../modules'
import type { WorkDeps } from '../ctx'
import { ownerTag } from '../lifeos/bindings'
import type { Caller } from '../modules'
import { sameJob, secondCopies } from './rule'
import { HomeStore, localJobs } from './store'

type BoxLink = Pick<PeerLink, 'connected' | 'request'> & { id?: string; env: { name: string } }

export interface HomeRoute {
  box: boolean
  binding?(id: string): Pick<DeviceBinding, 'state' | 'computerKind'> | null
  lostGiver?(id: string, key: string): boolean
  ownedPeer?(id: string): boolean
  holds?(id: string, sector: string): Promise<unknown>
  ownHost?(): boolean
  unbound?(key: string): boolean
  managedSector?(key: string): string | undefined
  link?(): BoxLink | null
  /** Recheck the live key and, for a peer claim, the computer registered on this socket. */
  kind?(key: string, peer?: string): HostKind | null
  name?(id: string): string | null
}

const LIST_PROBE_MS = 3000
type Probe = { home: string; until: number; answer: Promise<Home['status']> }

const denied = 'refused: only your own computers can claim a job.'
const offline = (box = 'the box') => new Error(`refused: job homes live on ${box}. It is offline.`)

type HomeDeps = Pick<WorkDeps, 'db' | 'environmentId' | 'homeRoute'> & {
  registry: Pick<WorkDeps['registry'], 'listWorkspaces'>
}

export class WorkHomes {
  private readonly map?: HomeStore
  private readonly creating = new Set<string>()
  private readonly probes = new Map<string, Probe>()

  constructor(private readonly deps: HomeDeps, private readonly here: () => string) {
    if (deps.homeRoute?.box) this.map = new HomeStore(deps.db, deps.environmentId, here(), deps.registry.listWorkspaces(), deps.homeRoute.name)
  }

  async mayUseDesktop(ctx: WorkCtx, row: import('@shared/domain').WorkspaceMeta, host: string): Promise<boolean> {
    const { settings } = await standIns(ctx).read(row, 'settings')
    return !!settings?.mayUseDesktop.includes(host)
  }

  mountStandIns(ctx: WorkCtx, deps: WorkDeps): void {
    if (deps.homeRoute) mountStandIns(ctx, deps, this)
  }

  /** Only a registered owner peer can ask the box. Neither end comes from the request. */
  checkPeer(by: Principal, peer: string | null): void {
    if (by.kind !== 'remote' || !peer) throw new Error(denied)
    this.claimant(by, peer)
    if (this.deps.homeRoute?.ownedPeer?.(peer) === false) throw new Error(denied)
  }

  location(job: Job): Home | null {
    if (!this.map) throw new Error(denied)
    return this.map.list().find(row => sameJob(job, row)) ?? null
  }

  async confirmed(job: Job): Promise<Home> {
    const map = this.map
    const row = map?.list().find(r => sameJob(job, r))
    if (!map || !row) throw new Error('The box could not confirm this job. Check its sector and LifeOS account.')
    const stamp = map.stamp(job.sector)!
    const status = await this.status(row, stamp.key)
    if (status === 'missing' || status === 'removed' || map.stamp(job.sector)?.id !== stamp.id ||
        !map.list().some(r => r.home === row.home && sameJob(job, r)))
      throw new Error(`The box could not confirm this job on ${row.name}.`)
    return row
  }

  private owns(key: string, peer?: string): boolean {
    const kind = this.deps.homeRoute?.kind?.(key, peer)
    return kind === 'giver' || kind === 'own'
  }

  name(id: string): string {
    return id === this.deps.environmentId ? this.here() : this.deps.homeRoute?.name?.(id) ?? id
  }

  private link() {
    const link = this.deps.homeRoute?.link?.()
    if (!link?.connected) throw offline(link?.env.name)
    return link
  }

  private holds(sector: string): boolean {
    // Count an unfinished create and an unbound custom row as occupied. Neither is safe to release.
    return this.creating.has(sector) || this.deps.registry.listWorkspaces().some(
      row => row.kind === 'work' && !row.home && row.sector === sector
    )
  }

  holdsForBox(from: string, sector: string): boolean | undefined {
    if (this.map || this.deps.homeRoute?.ownHost?.() === false || this.deps.homeRoute?.link?.()?.id !== from) return
    return this.holds(sector)
  }

  private async status(row: Home, key: string | null, useCache = false): Promise<Home['status']> {
    if (row.home === this.deps.environmentId) return this.holds(row.sector) ? undefined : 'missing'
    const route = this.deps.homeRoute
    const binding = route?.binding?.(row.home)
    const removed = binding
      ? binding.state === 'retired' || binding.computerKind !== 'own'
      : key && route?.lostGiver?.(row.home, key)
    if (removed || !useCache) {
      this.probes.delete(row.sector)
      return removed ? 'removed' : this.probe(row)
    }

    // Lists share a pending call. Start the three seconds when the home answers.
    const cached = this.probes.get(row.sector)
    if (cached?.home === row.home && cached.until > Date.now()) return cached.answer
    const probe = { home: row.home, until: Infinity, answer: this.probe(row) }
    this.probes.set(row.sector, probe)
    const answer = await probe.answer
    probe.until = Date.now() + LIST_PROBE_MS
    return answer
  }

  private async probe(row: Home): Promise<Home['status']> {
    try {
      const held = await this.deps.homeRoute?.holds?.(row.home, row.sector)
      if (held === true) return
      if (held === false) return 'missing'
    } catch { /* A lost answer proves nothing about the row. */ }
    return 'offline'
  }

  private readSector(by: Principal): string | undefined {
    if (by.kind === 'local') {
      if (by.thread !== undefined) throw new Error('refused: read job homes in a window.')
      return
    }
    if (by.audience !== 'client' || by.client === 'phone' || by.via || !this.map)
      throw new Error('refused: read job homes in a window.')
    if (this.owns(by.keyId)) return
    const route = this.deps.homeRoute
    const sector = route?.kind?.(by.keyId) === 'managed' && route.managedSector?.(by.keyId)
    if (!sector) throw new Error('refused: read job homes on your own computer.')
    return sector
  }

  /** A window may read here. A desktop compares its own rows with the box without sending them. */
  async list(by: Principal): Promise<HomeList> {
    const sector = this.readSector(by)
    const { db, registry, environmentId } = this.deps
    const map = this.map
    const homes = map
      ? await Promise.all(map.list().filter(row => !sector || row.sector === sector).map(async row => {
          const status = await this.status(row, map.stamp(row.sector)?.key ?? null, true)
          return status ? { ...row, status } : row
        }))
      : (await this.link().request<HomeList>('work.home.list', {})).homes
    if (this.readSector(by) !== sector) throw new Error('Your access changed. Check again.')
    const rows = registry.listWorkspaces()
    const result: HomeList = { homes, copies: secondCopies(homes, localJobs(db, environmentId, rows)) }
    // The box never receives local paths. No peer, key or thread receives
    // them either, even if it has permission to read the home map.
    if (by.kind === 'local' && by.thread === undefined && this.deps.homeRoute?.ownHost?.()) {
      const kept = rows.filter(row => row.home && foldedHere(db, row.id)).map(row => row.id)
      const unsaved = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='work_job_open'").get()
        ? db.prepare(`SELECT workspace AS workspaceId,disk FROM work_job_open
            WHERE dirty=1 AND NOT EXISTS (SELECT 1 FROM sessions WHERE sessions.id=work_job_open.thread)`).all() as { workspaceId: string; disk: string }[]
        : []
      if (kept.length || unsaved.length) result.localFiles = { retained: kept, unsaved }
    }
    return result
  }

  /** The box receives this over the main process's registered peer link. A window cannot choose a host. */
  private claimant(by: Principal, peer?: string | null): string {
    if (!this.map) throw new Error(denied)
    let home = this.deps.environmentId
    if (by.kind === 'local') {
      if (by.thread !== undefined) throw new Error(denied)
    } else {
      if (!peer || by.audience !== 'client' || by.client === 'phone' || by.via || !this.owns(by.keyId, peer))
        throw new Error(denied)
      home = peer
    }
    return home
  }

  receive(job: Job, by: Principal, peer?: string | null): Claim {
    const home = this.claimant(by, peer)
    const answer = this.map!.claim({ ...job, home, name: this.name(home) }, by.kind === 'remote' ? by.keyId : undefined)
    if (answer.ok) this.probes.delete(job.sector)
    return answer
  }

  /** Only a direct owner window may release another computer's claim. A peer awaiting registration is null. */
  private checkRelease(target: HomeTarget, by: Principal, peer?: string | null): void {
    if (by.kind === 'remote' && peer === undefined && this.map && by.audience === 'client' &&
        by.client !== 'phone' && !by.via && this.owns(by.keyId)) return
    const caller = this.claimant(by, peer)
    if (by.kind === 'remote' && target.home !== caller) throw new Error(denied)
  }

  async release(target: HomeTarget, by: Principal, peer?: string | null): Promise<{ released: true }> {
    this.checkRelease(target, by, peer)
    const map = this.map!
    const row = map.list().find(r => r.sector === target.sector)
    const stamp = map.stamp(target.sector)
    const changed = 'The job’s home changed. Check again.'
    if (!row || !stamp || row.home !== target.home || !sameJob(row, target)) throw new Error(changed)
    const status = await this.status(row, stamp.key)
    this.checkRelease(target, by, peer)
    if (status === 'offline') throw new Error(`Couldn’t check the job on ${row.name}. Try again when it’s online.`)
    if (!status) throw new Error(`The job still lives on ${row.name}.`)
    if (!map.release(row, stamp.id)) throw new Error(changed)
    this.probes.delete(row.sector)
    return { released: true }
  }

  private mayCreate(by: Caller, sector: string): boolean {
    const route = this.deps.homeRoute
    if (route?.ownHost?.() === false || by.fromThread) return false
    if (by.kind === 'local') return true
    if (by.kind !== 'remote' || by.audience !== 'client' || !by.keyId) return false
    if (by.via) return !this.map && by.client !== 'phone' && !!by.ownerLane && by.via === route?.link?.()?.id
    if (by.client === 'phone') return !!this.map && builtInSector(sector) && !!by.ownerPress && !!route?.unbound?.(by.keyId)
    if (this.owns(by.keyId)) return true
    // A paired window on a desktop has a local key. The box still checks this desktop's own binding.
    return !this.map && by.client === 'desktop' && !!by.ownerPress && ownerLinkKey(by.caps) && !!route?.unbound?.(by.keyId)
  }

  async withClaim<T>(sector: string, account: SectorAccount | undefined, by: Caller, make: () => Promise<T>): Promise<T> {
    if (!this.mayCreate(by, sector)) throw new Error(denied)
    const job: Job = { sector, ...(!builtInSector(sector) && account ? { sectorOwner: ownerTag(account) } : {}) }
    const home = this.deps.environmentId
    if (this.creating.has(sector)) throw new Error('This job is already being made.')
    const link = this.map ? null : this.link()
    this.creating.add(sector)
    let claimed = false
    try {
      await this.claim(job, home, link)
      claimed = true
      if (!this.mayCreate(by, sector)) throw new Error(denied)
      const made = await make()
      this.creating.delete(sector)
      return made
    } catch (err) {
      this.creating.delete(sector)
      if (claimed) {
        try {
          if (!this.holds(sector)) {
            const target = { ...job, home }
            if (this.map) await this.release(target, { kind: 'local' })
            else await link?.request('work.home.release', target, { timeoutMs: 5000 })
          }
        } catch { /* Preserve the create error. The list reports any claim left behind. */ }
      }
      throw err
    }
  }

  private async claim(job: Job, home: string, link: BoxLink | null): Promise<void> {
    let answer: Claim
    if (!link) answer = this.map!.claim({ ...job, home, name: this.here() })
    else {
      try {
        answer = await link.request<Claim>('work.home.claim', job, { timeoutMs: 10_000 })
      } catch (err) {
        if (!link.connected || (err instanceof Error && err.name === 'PeerAnswerLost')) throw offline(link.env.name)
        if (err instanceof Error && (/unknown method.*work\.home\.claim/i.test(err.message) ||
          (/bad request:/i.test(err.message) && /work\.home\.claim|no matching discriminator[\s\S]*"method"/i.test(err.message))))
          throw new Error(`Update ${link.env.name} before making a job.`)
        throw err
      }
    }
    if (!answer.ok) throw new Error(answer.error)
    if (answer.row.home !== home || !sameJob(job, answer.row)) throw new Error(denied)
  }
}
