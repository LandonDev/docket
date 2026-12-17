import { mkdirSync, mkdtempSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Principal } from '@shared/capabilities'
import type { Home, Job } from '@shared/contract-work-home'
import { StandInRequest } from '@shared/contract-work-home'
import type { WorkspaceLink } from '@shared/contract-work-links'
import { codeSideIs, type LinkSide } from '../links/rule'
import type { WorkspaceMeta } from '@shared/domain'
import { builtInSector, type WorkspaceWorkSettings } from '@shared/work'
import type { WorkDeps } from '../ctx'
import { bindingMatches, ownerTag, saveBinding } from '../lifeos/bindings'
import { lifeosHostOf } from '../lifeos/ctx'
import { allLinks } from '../links/rows'
import type { WorkCtx } from '../modules'
import { WORK_OFF, workFoldersRoot } from '../scope'
import type { WorkHomes } from './index'
import { sameJob } from './rule'

type Answer = { claim: Home; settings?: WorkspaceWorkSettings; links?: WorkspaceLink[] }
const denied = 'Only your own computers can run this job.'
const wrong = 'This job belongs to another LifeOS account or sector.'
const unavailable = (name: string) => new Error(`Cannot reach this job on ${name}. Check that Work is on there and try again.`)

const services = new WeakMap<WorkCtx, StandIns>()
export function standIns(ctx: WorkCtx): StandIns {
  const service = services.get(ctx)
  if (!service) throw new Error('Work could not check job homes on this computer.')
  return service
}

export function mountStandIns(ctx: WorkCtx, deps: WorkDeps, homes: WorkHomes): void {
  const service = new StandIns(ctx, deps, homes)
  services.set(ctx, service)
  deps.registry.checkStandIn = row => service.checkLocal(row)
  deps.crossHostThreads?.serveStandIns((job, from) => service.ensure(job, from),
    (job, from, code) => service.linkedJob(job, from, code))
  deps.crossHostAgents?.setStandInJob(session => {
    const id = ctx.scopeOf(session.id)?.workspaceId
    const row = id && deps.registry.listWorkspaces().find(w => w.id === id)
    return row && row.home ? service.checkLocal(row) : undefined
  }, () => deps.homeRoute?.link?.()?.id)
}

/** The box checks the binding on the registered socket. Only the home reads
 * its own row. No folder, account, key or caller-supplied host travels. */
export class StandIns {
  constructor(private ctx: WorkCtx, private deps: WorkDeps, private homes: WorkHomes) {}

  private get route() { return this.deps.homeRoute! }
  private row(sector: string) {
    return this.deps.registry.listWorkspaces().find(w => w.kind === 'work' && w.sector === sector)
  }

  private ready(): void {
    if (!this.route.ownHost?.()) throw new Error(denied)
    if (!this.ctx.enabled()) throw new Error(WORK_OFF)
    if (!this.ctx.lifeos.connected()) throw new Error('Sign in to LifeOS on this computer to run this job.')
  }

  checkLocal(row: WorkspaceMeta): Job {
    this.ready()
    const sector = row.sector
    if (!sector || row.kind !== 'work') throw new Error(wrong)
    if (builtInSector(sector)) return { sector }
    const account = lifeosHostOf(this.ctx)?.directory.account()
    if (!account || !bindingMatches(this.ctx.db, row.id, sector, account)) throw new Error(wrong)
    return { sector, sectorOwner: ownerTag(account) }
  }

  /** Called only on the direct box link, including a reverse call to a desktop home. */
  readHere(from: string, raw: unknown): Omit<Answer, 'claim'> {
    if (this.route.box ? from !== this.ctx.host : this.route.link?.()?.id !== from) throw new Error(denied)
    const { job, read } = StandInRequest.parse(raw)
    const row = this.row(job.sector)
    if (!this.ctx.enabled() || !this.route.ownHost?.() || !row || row.home || read === 'claim') throw new Error(denied)
    if (!builtInSector(job.sector) && this.ctx.lifeos.sectorGrant?.(row.id, job.sector) !== job.sectorOwner) throw new Error(wrong)
    if (read === 'settings') return { settings: this.ctx.settings.workspace(row.id) }
    return { links: allLinks(this.ctx.db).filter(l => l.workHost === this.ctx.host && l.workWorkspaceId === row.id &&
      l.workSector === job.sector && (builtInSector(job.sector) || l.sectorOwner === job.sectorOwner)) }
  }

  async receive(request: StandInRequest, by: Principal, peer: string | null): Promise<Answer> {
    this.homes.checkPeer(by, peer)
    const answer = await this.atBox(request)
    this.homes.checkPeer(by, peer)
    return answer
  }

  private async atBox(request: StandInRequest): Promise<Answer> {
    const claim = await this.homes.confirmed(request.job)
    if (request.read === 'claim') return { claim }
    try {
      if (claim.home === this.ctx.host) return { claim, ...this.readHere(this.ctx.host, request) }
      if (!this.route.ownedPeer?.(claim.home)) throw new Error(denied)
      const data = await this.deps.peerCalls!.call<Omit<Answer, 'claim'>>(claim.home, 'work.standIn.read', { args: request }, 4000)
      if (!this.route.ownedPeer(claim.home) || (await this.homes.confirmed(request.job)).home !== claim.home) throw new Error(denied)
      return { ...data, claim }
    } catch { throw unavailable(claim.name) }
  }

  private async ask(request: StandInRequest): Promise<Answer> {
    if (this.route.box) return this.atBox(request)
    const link = this.route.link?.()
    if (!link?.connected) throw new Error('The box is offline. It must confirm this job first.')
    const answer = await link.request<Answer>('work.standIn.ensure', request, { timeoutMs: 14000 })
    if (!link.connected || link !== this.route.link?.() || !answer.claim.home || !sameJob(request.job, answer.claim))
      throw new Error('The box could not confirm this job.')
    return answer
  }

  async read(row: WorkspaceMeta, read: 'settings' | 'links'): Promise<Answer> {
    const job = this.checkLocal(row)
    if (!row.home) throw new Error(wrong)
    try {
      const answer = await this.ask({ job, read })
      const now = this.row(job.sector)
      if (answer.claim.home !== row.home || !now || now.id !== row.id || now.home !== row.home ||
        !sameJob(this.checkLocal(now), job) || !answer[read]) throw new Error(wrong)
      return answer
    } catch { throw unavailable(this.homes.name(row.home)) }
  }

  /** The destination checks the link itself. The starter cannot supply a
   * home id, a code link id or a row to stamp on the new code thread. */
  async linkedJob(job: Job, from: string, code: LinkSide): Promise<LinkSide | null> {
    const allowed = () => this.route.ownHost?.() && (this.route.box ? this.route.ownedPeer?.(from) : this.route.link?.()?.id === from)
    if (!allowed()) throw new Error(denied)
    const { claim, links } = await this.ask(StandInRequest.parse({ job, read: 'links' }))
    if (!allowed()) throw new Error(denied)
    const row = links?.find(l => l.workHost === claim.home && codeSideIs(l, code))
    return row ? { host: claim.home, workspaceId: row.workWorkspaceId } : null
  }

  async ensure(raw: Job, from: string): Promise<WorkspaceMeta> {
    const { job } = StandInRequest.parse({ job: raw, read: 'claim' })
    const check = () => {
      if (this.route.box ? !this.route.ownedPeer?.(from) : this.route.link?.()?.id !== from) throw new Error(denied)
      this.ready()
    }
    check()
    const existing = () => {
      const row = this.row(job.sector)
      if (row && !sameJob(job, this.checkLocal(row))) throw new Error(wrong)
      return row
    }
    const here = existing()
    // A pre-existing independent copy keeps its own authority. Never fold it by starting a thread.
    if (here && !here.home) return here
    const life = lifeosHostOf(this.ctx)
    const account = builtInSector(job.sector) ? undefined : life?.directory.account() ?? undefined
    if (!builtInSector(job.sector) && (!account || ownerTag(account) !== job.sectorOwner)) throw new Error(wrong)
    const verify = account ? await life!.directory.active(account, job.sector) : undefined
    const { claim } = await this.ask({ job, read: 'claim' })
    check()
    verify?.()
    const current = existing()
    if (current) {
      if (current.home && current.home !== claim.home) throw new Error('The home of this job changed.')
      return current
    }
    if (claim.home === this.ctx.host) throw new Error('The job is missing on its home computer.')
    // No await between the last check and the registry's synchronous Work insert.
    const root = workFoldersRoot(this.deps.store)
    mkdirSync(root, { recursive: true })
    const path = mkdtempSync(join(root, job.sector + '-'))
    let made: WorkspaceMeta
    try {
      made = await this.deps.registry.createWorkspace(path, job.sector, { kind: 'work', sector: job.sector, home: claim.home })
    } catch (err) {
      try { rmdirSync(path) } catch { /* Leave any files alone. */ }
      throw err
    }
    if (made.sector !== job.sector || made.home !== claim.home || made.kind !== 'work') throw new Error(wrong)
    if (account) saveBinding(this.ctx.db, made.id, job.sector, account)
    await life?.reconcile()
    check()
    verify?.()
    if (existing()?.id !== made.id) throw new Error(wrong)
    return made
  }
}
