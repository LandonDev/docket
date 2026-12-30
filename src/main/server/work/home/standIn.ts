import { PROJECT_RULE_WAIT_MS } from '../../projectPreamble'
import { projectRules } from '../projects/proposal'
import { inventory, listOf } from '../projects/catalog'
import { projectOfRow, type ProjectList } from '@shared/work/workspaceProjects'
import { foldCopy, localOwner, previous } from './fold'
import { activeRules } from '../rules/store'
import { outboxHostOf } from '../outbox/ctx'
import { hasJobFiles, StandInCleanup } from './cleanup'
import { foldedHere, jobName, jobNames } from '../../jobAuthority'
import { mkdirSync, mkdtempSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import { LOCAL_PRINCIPAL, type Principal } from '@shared/capabilities'
import { StandInRequest, type Fold, type Home, type Job } from '@shared/contract-work-home'
import type { WorkspaceLink } from '@shared/contract-work-links'
import { codeSideIs, type LinkSide } from '../links/rule'
import type { ProjectMeta, WorkspaceMeta } from '@shared/domain'
import { builtInSector, type WorkspaceWorkSettings } from '@shared/work'
import type { WorkDeps } from '../ctx'
import { bindingMatches, ownerTag, saveBinding } from '../lifeos/bindings'
import { lifeosHostOf } from '../lifeos/ctx'
import { allLinks } from '../links/rows'
import type { WorkCtx } from '../modules'
import { isWorker } from '../../../worker'
import { ON_WORKER } from '../links/rule'
import { homeOnly, jobHereOf, scopeFactsOf, sectorless, WORK_OFF, workFoldersRoot } from '../scope'
import type { WorkHomes } from './index'
import { sameJob } from './rule'
import { JobNotReady, lifeosWait } from './jobWait'

type Answer = { servers?: import('../outbox/workspaceServers').ServerAccess[]; /** with `servers`: the add-ons he switched off for the workspace, by id */ off?: string[]; claim: Home; settings?: WorkspaceWorkSettings; links?: WorkspaceLink[]; rules?: string[]; projects?: ProjectList }
export const denied = 'Only your own computers can run this job.'
const wrong = 'This job belongs to another LifeOS account or sector.'
const unavailable = (name: string) => new JobNotReady(`Cannot reach this job on ${name}. Check that Work is on there and try again.`, `Waiting for ${name}`)
const BOX_OFFLINE = 'The box is offline. It must confirm this job first.'
/** How long a start waits for LifeOS and the box, once per outage: a boot connects within seconds. */
export const JOB_WAIT_MS = 45_000

const services = new WeakMap<WorkCtx, StandIns>()
export function standIns(ctx: WorkCtx): StandIns {
  const service = services.get(ctx)
  if (!service) throw new Error('Work could not check job homes on this computer.')
  return service
}

export function mountStandIns(ctx: WorkCtx, deps: WorkDeps, homes: WorkHomes): void {
  const service = new StandIns(ctx, deps, homes)
  jobNames(ctx.db, id => service.name(id))
  jobNames(deps.store, id => service.name(id))
  services.set(ctx, service)
  deps.registry.checkStandIn = row => service.checkStart(row)
  deps.crossHostThreads?.serveStandIns((job, from) => service.ensure(job, from),
    (job, from, code, grant) => service.linkedJob(job, from, code, grant))
  deps.crossHostAgents?.setStandInJob(session => {
    // An older thread of the job in a repo has no Work scope, and works for the same stand-in.
    const row = jobHereOf(scopeFactsOf(deps.registry), session)
    return row && row.home ? service.checkLocal(row) : undefined
  }, () => deps.homeRoute?.link?.()?.id)
}

/** The box checks the binding on the registered socket. Only the home reads
 * its own row. No folder, account, key or caller-supplied host travels. */
export class StandIns {
  private readonly names = new Map<string, string>()
  name(id: string): string {
    const current = this.homes.name(id)
    return current === id ? this.names.get(id) ?? id : current
  }

  readonly cleanup: StandInCleanup
  constructor(private ctx: WorkCtx, private deps: WorkDeps, private homes: WorkHomes) {
    this.cleanup = new StandInCleanup(deps, job => this.locate(job),
      async () => { await lifeosHostOf(ctx)?.reconcile() },
      id => outboxHostOf(ctx)?.outbox.hasOpenIn(id) ?? true)
  }

  private async locate(job: Job): Promise<Home | null> {
    const row = this.row(job.sector)
    const location = await this.locationOnBox(job)
    // Remember only a refusal. No settings, links or rules survive the call.
    if (row?.home) this.cleanup.markChanged(row, row.home !== location?.home)
    return location
  }

  private async locationOnBox(job: Job): Promise<Home | null> {
    if (!this.route.ownHost?.()) throw new Error(denied)
    if (this.route.box) return this.homes.location(job)
    const link = this.route.link?.()
    if (!link?.connected) throw new Error(denied)
    const result = await link.request<{ location: Home | null }>('work.standIn.ensure', { job, read: 'locate' }, { timeoutMs: 5000 })
    if (!link.connected || link !== this.route.link?.() || !this.route.ownHost?.() ||
        (result?.location !== null && (!result?.location?.home || !sameJob(job, result.location)))) throw new Error(denied)
    return result.location
  }

  previous(id: string, by: Principal) {
    localOwner(this.deps, by)
    return previous(this.ctx, this.deps, id)
  }

  removeAddon(workspaceId: string, addonId: string, by: Principal): void {
    localOwner(this.deps, by)
    if (!this.deps.addons) throw new Error('Add-ons are unavailable on this computer.')
    this.deps.addons.removePreviousAddon(workspaceId, addonId)
    this.deps.addonGrants?.onAddonRemoved(addonId)
  }

  async fold(target: Fold, by: Principal): Promise<void> {
    const check = () => {
      localOwner(this.deps, by)
      const row = this.row(target.sector)
      if (!row || row.id !== target.workspaceId || row.home || target.home === this.ctx.host)
        throw new Error('Check the second copy and its home again.')
      const job = this.checkLocal(row)
      if (!sameJob(job, target)) throw new Error(wrong)
      return job
    }
    const job = check()
    // A live read confirms both the box's binding and the other computer's row.
    const { claim } = await this.ask({ job, read: 'settings' })
    if (claim.home !== target.home || !sameJob(check(), claim))
      throw new Error('The home of this job changed. Check it again.')
    foldCopy(this.ctx, this.deps, target)
  }

  async remove(id: string, by: Principal): Promise<void> {
    if (by.kind !== 'local' || by.thread !== undefined || !this.route.ownHost?.())
      throw new Error('Only your own window on this computer can remove a stand-in.')
    const row = this.deps.registry.listWorkspaces().find(w => w.id === id && w.home && w.kind === 'work')
    if (!row) throw new Error('This job is not a stand-in.')
    if (hasJobFiles(this.ctx.db, id)) throw new Error('Close or recover this project’s working files before removing it.')
    if (foldedHere(this.ctx.db, id)) throw new Error('This computer still holds the project’s original folder.')
    if (!await this.cleanup.retire(row)) throw new Error('This job still has threads or open outbox items here.')
  }

  private get route() { return this.deps.homeRoute! }
  private row(sector: string) {
    return this.deps.registry.listWorkspaces().find(w => w.kind === 'work' && w.sector === sector)
  }

  private open(): void {
    if (!this.route.ownHost?.()) throw new Error(denied)
    // A worker stands in for no job, whatever its Work switch says (docs/agents/workspace-links.md "On a worker").
    if (isWorker()) throw new Error(ON_WORKER)
    if (!this.ctx.enabled()) throw new Error(WORK_OFF)
  }

  private ready(): void {
    this.open()
    const wait = lifeosWait(this.ctx.lifeos)
    if (wait) throw wait
  }

  private downAt: number | null = null
  /** The one question before a job's home is asked: what this computer waits for (LifeOS, then the box), null when it can
   *  ask. Null too where waiting ends nothing (Work off, a given computer): the ask itself refuses. `box` false: a check
   *  that goes on with the box offline. */
  waits(box = true): JobNotReady | null {
    const wait = !this.route.ownHost?.() || !this.ctx.enabled() ? null
      : lifeosWait(this.ctx.lifeos) ?? (!box || this.route.box || this.route.link?.()?.connected ? null : new JobNotReady(BOX_OFFLINE, 'Waiting for the box'))
    // Only the whole question ends an outage: one that leaves the box out says nothing of the box.
    if (wait) this.downAt ??= Date.now()
    else if (box) this.downAt = null
    return wait
  }

  /** Waits out a boot before an ask. A sign-out, or an outage older than JOB_WAIT_MS, goes on at once to the ask's own error. */
  private async up(box = true): Promise<void> {
    for (let wait = this.waits(box); wait && !wait.signedOut && Date.now() - this.downAt! < JOB_WAIT_MS; wait = this.waits(box))
      await new Promise(resolve => setTimeout(resolve, 250))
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

  /** A built-in job can still create its local half while LifeOS is offline. */
  async checkProjectHome(row: WorkspaceMeta, job: Job): Promise<void> {
    const claim = await this.locationOnBox(job)
    const current = this.row(job.sector)
    if (!claim || claim.home !== this.ctx.host || !current || current.id !== row.id || current.home || foldedHere(this.ctx.db, row.id))
      throw new Error('Open this workspace on its home computer.')
  }

  async checkStart(row: WorkspaceMeta): Promise<void> {
    await this.up(false)
    const job = this.checkLocal(row)
    if (this.route.box || this.route.link?.()?.connected) await this.locate(job)
    const current = this.row(job.sector)
    if (!current || current.id !== row.id || current.home !== row.home || this.cleanup.changed(row))
      throw new Error('The home of this job changed. Start it on its current home.')
    if (!sameJob(this.checkLocal(current), job)) throw new Error(wrong)
    this.cleanup.touch(current)
  }

  /** Called only on the direct box link, including a reverse call to a desktop home. */
  readHere(from: string, raw: unknown): Omit<Answer, 'claim'> {
    if (this.route.box ? from !== this.ctx.host : this.route.link?.()?.id !== from) throw new Error(denied)
    const { job, read } = StandInRequest.parse(raw)
    const row = this.row(job.sector)
    if (!this.ctx.enabled() || !this.route.ownHost?.() || !row || row.home || read === 'claim' || read === 'locate') throw new Error(denied)
    if (!builtInSector(job.sector) && this.ctx.lifeos.sectorGrant?.(row.id, job.sector) !== job.sectorOwner) throw new Error(wrong)
    if (read === 'servers') return { servers: outboxHostOf(this.ctx)?.servers.access(row) ?? [], off: outboxHostOf(this.ctx)?.servers.offFor(row) ?? [] }
    if (read === 'projects') {
      const data = inventory(this.ctx.db, { ...job, workspaceId: row.id, host: this.ctx.host })
      const projects = listOf(data)
      for (const p of projects.projects) p.rules = projectRules(p.rules, data.workspaceRules)
      return { projects }
    }
    if (read === 'rules') return { rules: activeRules(this.ctx.db, row.id) }
    if (read === 'settings') return { settings: this.ctx.settings.workspace(row.id) }
    return { links: allLinks(this.ctx.db).filter(l => l.workHost === this.ctx.host && l.workWorkspaceId === row.id &&
      l.workSector === job.sector && (builtInSector(job.sector) || l.sectorOwner === job.sectorOwner)) }
  }

  async receive(request: StandInRequest, by: Principal, peer: string | null): Promise<Answer | { location: Home | null }> {
    this.homes.checkPeer(by, peer)
    if (request.read === 'locate') return { location: this.homes.location(request.job) }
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

  private async ask(request: StandInRequest, timeoutMs = 14000): Promise<Answer> {
    if (this.route.box) return this.atBox(request)
    const link = this.route.link?.()
    if (!link?.connected) throw new JobNotReady(BOX_OFFLINE, 'Waiting for the box')
    const answer = await link.request<Answer>('work.standIn.ensure', request, { timeoutMs }).catch(err => {
      if (/unknown method/i.test(String(err))) throw new Error('Update the box before running this job on another computer.')
      // The box answers in words alone: one that names a home out of reach, or a link that dropped, is a wait here too.
      if (!link.connected) throw new JobNotReady(BOX_OFFLINE, 'Waiting for the box')
      if (/cannot reach this job on /i.test(String(err))) throw new JobNotReady(err instanceof Error ? err.message : String(err), 'Waiting for the job’s home')
      throw err
    })
    if (!link.connected || link !== this.route.link?.() || !answer.claim.home || !sameJob(request.job, answer.claim))
      throw new Error('The box could not confirm this job.')
    this.names.set(answer.claim.home, answer.claim.name)
    return answer
  }

  async read(row: WorkspaceMeta, read: 'settings' | 'links' | 'rules' | 'servers' | 'projects', timeoutMs?: number): Promise<Answer> {
    const job = this.checkLocal(row)
    if (!row.home) throw new Error(wrong)
    try {
      const answer = await this.ask({ job, read }, timeoutMs)
      const now = this.row(job.sector)
      if (answer.claim.home !== row.home || !now || now.id !== row.id || now.home !== row.home ||
        !sameJob(this.checkLocal(now), job) || !answer[read]) throw new Error(wrong)
      if (read !== 'rules') this.cleanup.touch(now)
      return answer
    } catch { throw unavailable(jobName(this.ctx.db, row.home)) }
  }

  /** A local link names one candidate. Only the confirmed home can supply
   * the rules, even when the code computer has no stand-in yet. */
  async projectRulesFor(row: ProjectMeta, space: WorkspaceMeta, source: WorkspaceMeta | WorkspaceLink): Promise<string | undefined> {
    let list: ProjectList
    if ('workHost' in source) {
      this.ready()
      const { workSector: sector, sectorOwner } = source
      if (!sector || source.workHost === this.ctx.host) return
      const sameAccount = () => {
        if (builtInSector(sector)) return true
        const account = lifeosHostOf(this.ctx)?.directory.account()
        return account && sectorOwner === ownerTag(account)
      }
      if (!sameAccount()) return
      const job: Job = { sector, ...(builtInSector(sector) ? {} : { sectorOwner }) }
      const answer = await this.ask({ job, read: 'projects' }, PROJECT_RULE_WAIT_MS)
      this.ready()
      if (!sameAccount() || answer.claim.home !== source.workHost ||
          answer.projects?.host !== source.workHost || answer.projects.sector !== sector) return
      list = answer.projects
    } else {
      const { projects } = await this.read(source, 'projects', PROJECT_RULE_WAIT_MS)
      if (!projects || projects.host !== source.home || projects.sector !== source.sector) return
      list = projects
    }
    const work = space.kind === 'work'
    const group = projectOfRow(list, this.ctx.host, row, work ? 'work' : 'code')
    if (!group) return
    if (!work && !group.members.some(m => m.kind === 'code' && m.ref === row.linkId &&
        m.homeLinkId === space.linkId && list.repos.some(r => r.homeLinkId === m.homeLinkId))) return
    return projectRules(group.rules, [space.preamble ?? '', row.preamble ?? ''])
  }

  /**
   * The home's answer about a job this computer holds no row of, asked by its copy of the link as `projectRulesFor`
   * asks: the same account's sector, and an answer from the computer the link names. Throws for anything else.
   */
  async linkRead(source: WorkspaceLink, read: 'settings' | 'links' | 'servers', timeoutMs?: number): Promise<Answer> {
    this.ready()
    const { workSector: sector, sectorOwner } = source
    if (!sector || source.workHost === this.ctx.host) throw new Error(wrong)
    const sameAccount = (): boolean => {
      if (builtInSector(sector)) return true
      const account = lifeosHostOf(this.ctx)?.directory.account()
      return !!account && sectorOwner === ownerTag(account)
    }
    if (!sameAccount()) throw new Error(wrong)
    const job: Job = { sector, ...(builtInSector(sector) ? {} : { sectorOwner }) }
    try {
      const answer = await this.ask({ job, read }, timeoutMs)
      this.ready()
      if (!sameAccount() || answer.claim.home !== source.workHost || !answer[read]) throw new Error(wrong)
      return answer
    } catch { throw unavailable(jobName(this.ctx.db, source.workHost)) }
  }

  /** A private checkout needs the live home even on a computer with its own job row. */
  async repoLinks(row: WorkspaceMeta): Promise<WorkspaceLink[]> {
    // Nothing outside this computer knows a job with no sector: its links are the rows here, and LifeOS is not asked.
    if (sectorless(row)) {
      this.open()
      return allLinks(this.ctx.db).filter(l => l.workHost === this.ctx.host && l.workWorkspaceId === row.id && !l.workSector)
    }
    await this.up()
    const job = this.checkLocal(row)
    const { claim, links } = await this.ask({ job, read: 'links' })
    const now = this.row(job.sector)
    if (!now || now.id !== row.id || now.home !== row.home || !sameJob(job, this.checkLocal(now)) ||
        claim.home !== (row.home ?? this.ctx.host) || !links) throw new Error(wrong)
    return links.filter(l => l.workHost === claim.home && l.workSector === job.sector &&
      (row.home || l.workWorkspaceId === row.id) && (builtInSector(job.sector) || l.sectorOwner === job.sectorOwner))
  }

  /** The destination checks the link itself. The starter cannot supply a
   * home id, a code link id or a row to stamp on the new code thread. */
  async linkedJob(job: Job, from: string, code: LinkSide, grant?: string): Promise<LinkSide | null> {
    const allowed = () => this.route.ownHost?.() && (this.route.box ? this.route.ownedPeer?.(from) : this.route.link?.()?.id === from)
    if (!allowed()) throw new Error(denied)
    const { claim, links } = await this.ask(StandInRequest.parse({ job, read: 'links' }))
    if (!allowed()) throw new Error(denied)
    const row = links?.find(l => l.workHost === claim.home && l.workSector === job.sector &&
      (grant ? l.id === grant && l.codeHost === code.host && l.codeWorkspaceId === code.workspaceId : codeSideIs(l, code)))
    return row ? { host: claim.home, workspaceId: row.workWorkspaceId } : null
  }

  /** Resolve the job id from the home’s own links. A list of homes only
   * narrows the search. A cached link on the code computer grants nothing. */
  async projectJob(from: LinkSide, matches: (link: WorkspaceLink) => boolean): Promise<WorkspaceMeta> {
    const here = () => from.host === this.ctx.host
      ? this.deps.registry.listWorkspaces().find(w => w.kind === 'work' && w.id === from.workspaceId) : undefined
    const bare = here()
    if (bare && sectorless(bare)) {
      this.open()
      return bare
    }
    // This computer's copy of the link words the refusal alone: a home elsewhere is never asked about a job no sector names.
    const far = from.host === this.ctx.host ? undefined
      : allLinks(this.ctx.db).find(l => l.workHost === from.host && l.workWorkspaceId === from.workspaceId && matches(l))
    if (far && !far.workSector) throw new Error(homeOnly(far.workName))
    await this.up()
    this.ready()
    if (from.host === this.ctx.host) {
      const row = here()
      if (!row) throw new Error(wrong)
      return row
    }
    const { homes } = await this.homes.list(LOCAL_PRINCIPAL)
    for (const home of homes) {
      if (home.home !== from.host) continue
      const job: Job = { sector: home.sector, ...(home.sectorOwner ? { sectorOwner: home.sectorOwner } : {}) }
      const answer = await this.ask({ job, read: 'links' }).catch(() => null)
      if (answer?.claim.home !== from.host || !answer.links?.some(l => l.workHost === from.host &&
          l.workWorkspaceId === from.workspaceId && l.workSector === job.sector &&
          (builtInSector(job.sector) || l.sectorOwner === job.sectorOwner) && matches(l))) continue
      const row = await this.ensureHere(job)
      if (row.home !== from.host) throw new Error(wrong)
      return row
    }
    throw new Error('The job’s home could not confirm its link to this repo.')
  }

  async ensure(raw: Job, from: string): Promise<WorkspaceMeta> {
    if (!from) throw new Error(denied)
    return this.ensureHere(raw, from)
  }

  private async ensureHere(raw: Job, from?: string): Promise<WorkspaceMeta> {
    const { job } = StandInRequest.parse({ job: raw, read: 'claim' })
    const check = () => {
      if (from && (this.route.box ? !this.route.ownedPeer?.(from) : this.route.link?.()?.id !== from)) throw new Error(denied)
      this.ready()
    }
    await this.up()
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
    if (here?.home) {
      const location = await this.locate(job).catch(() => undefined)
      check()
      verify?.()
      if (location !== undefined && location?.home !== here.home && !await this.cleanup.retire(here))
        throw new Error('The home of this job changed. Existing threads and outbox items stay here.')
    }
    const { claim } = await this.ask({ job, read: 'claim' })
    check()
    verify?.()
    const current = existing()
    if (current) {
      if (current.home && current.home !== claim.home) throw new Error('The home of this job changed.')
      if (current.home) this.cleanup.touch(current)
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
    this.cleanup.touch(made)
    if (account) saveBinding(this.ctx.db, made.id, job.sector, account)
    await life?.reconcile()
    check()
    verify?.()
    if (existing()?.id !== made.id) throw new Error(wrong)
    return made
  }
}
