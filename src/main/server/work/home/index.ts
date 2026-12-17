import type { HostKind } from '@shared/computerKind'
import type { Principal } from '@shared/capabilities'
import type { Claim, HomeList, Job } from '@shared/contract-work-home'
import { builtInSector } from '@shared/work/ids'
import type { SectorAccount } from '@shared/work/sectors'
import type { PeerLink } from '../../remote/peers'
import type { WorkDeps } from '../ctx'
import { ownerTag } from '../lifeos/bindings'
import type { Caller } from '../modules'
import { sameJob, secondCopies } from './rule'
import { HomeStore, localJobs } from './store'

export interface HomeRoute {
  box: boolean
  link?(): (Pick<PeerLink, 'connected' | 'request'> & { env: { name: string } }) | null
  /** Recheck the live key and, for a peer claim, the computer registered on this socket. */
  kind?(key: string, peer?: string): HostKind | null
  name?(id: string): string | null
}

const denied = 'refused: only your own computers can claim a job.'
const offline = (box = 'the box') => new Error(`refused: job homes live on ${box}. It is offline.`)

type HomeDeps = Pick<WorkDeps, 'db' | 'environmentId' | 'homeRoute'> & {
  registry: Pick<WorkDeps['registry'], 'listWorkspaces'>
}

export class WorkHomes {
  private readonly map?: HomeStore

  constructor(private readonly deps: HomeDeps, private readonly here: () => string) {
    if (deps.homeRoute?.box) this.map = new HomeStore(deps.db, deps.environmentId, here(), deps.registry.listWorkspaces(), deps.homeRoute.name)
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

  /** A window may read here. A desktop compares its own rows with the box without sending them. */
  async list(by: Principal): Promise<HomeList> {
    if (by.kind === 'local' ? by.thread !== undefined : by.audience !== 'client' || by.client === 'phone' || by.via || !this.map)
      throw new Error('refused: read job homes in a window.')
    const { db, registry, environmentId } = this.deps
    const homes = this.map
      ? this.map.list()
      : (await this.link().request<HomeList>('work.home.list', {})).homes
    return { homes, copies: secondCopies(homes, localJobs(db, environmentId, registry.listWorkspaces())) }
  }

  /** The box receives this over the main process's registered peer link. A window cannot choose a host. */
  receive(job: Job, by: Principal, peer?: string): Claim {
    if (!this.map) throw new Error(denied)
    let home = this.deps.environmentId
    if (by.kind === 'local') {
      if (by.thread !== undefined) throw new Error(denied)
    } else {
      if (!peer || by.audience !== 'client' || by.client === 'phone' || by.via || !this.owns(by.keyId, peer))
        throw new Error(denied)
      home = peer
    }
    return this.map.claim({ ...job, home, name: this.name(home) })
  }

  /** Reached only after LifeOS has checked the account. Never lend this computer's key to a remote caller. */
  async beforeCreate(sector: string, account: SectorAccount | undefined, by: Caller): Promise<void> {
    const ownWindow = by.kind === 'local' && !by.fromThread
    const boxWindow = this.map && by.kind === 'remote' && by.audience === 'client' && by.client !== 'phone' &&
      !by.via && by.keyId && this.owns(by.keyId)
    if (!ownWindow && !boxWindow) throw new Error(denied)
    const job: Job = { sector, ...(!builtInSector(sector) && account ? { sectorOwner: ownerTag(account) } : {}) }
    const home = this.deps.environmentId
    let answer: Claim
    if (this.map) answer = this.map.claim({ ...job, home, name: this.here() })
    else {
      const link = this.link()
      try {
        answer = await link.request<Claim>('work.home.claim', job, { timeoutMs: 10_000 })
      } catch (err) {
        if (!link.connected || (err instanceof Error && err.name === 'PeerAnswerLost')) throw offline(link.env.name)
        throw err
      }
    }
    if (!answer.ok) throw new Error(answer.error)
    if (answer.row.home !== home || !sameJob(job, answer.row)) throw new Error(denied)
  }
}
