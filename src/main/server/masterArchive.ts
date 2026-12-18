import { createHash } from 'node:crypto'
import type { SessionMeta } from '@shared/events'
import type { Store } from './db'
import { batches } from './batch'

export type ArchiveOptions = { confirmBatch?: string; dormantExclude?: string[] }
type Risk = { working: number; waiting: number; held: number }
export type ArchiveCheck = Risk & { stamp: string; skip: boolean }
type Plan = ArchiveCheck & { id: string; own: Risk; children: Plan[]; far: boolean; queued: boolean }
export type MemberRequest = { masterId: string; action: 'check' | 'take' | 'restore'; stamp?: string; dormantExclude?: string[] }
const REPAIRED = 'archive:repaired-batches:1'
const OWNER = 'archive:owner:'
const FAR = 'archive:far:'
const changed = () => new Error('The batch changed. Please archive it again.')
const stamp = (parts: unknown) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24)
const risk = (r: Risk) => r.working + r.waiting + r.held > 0
const empty = () => ({ working: 0, waiting: 0, held: 0 })

function warning(plan: Plan): string {
  const parts = [
    plan.working && `${plan.working} working`,
    plan.waiting && `${plan.waiting} waiting`,
    plan.held && `${plan.held} unlanded branch${plan.held === 1 ? '' : 'es'}`
  ].filter(Boolean)
  return `Stop and archive this batch? ${parts.join(', ')}. [archive:${plan.stamp}]`
}

export interface ArchiveHost {
  get(id: string): SessionMeta | null
  children(id: string): SessionMeta[]
  owed(id: string): boolean
  flip(id: string, archived: boolean, dormant?: boolean): Promise<void>
  guard(id: string, active: boolean): void
}

/** Keep membership intact. Only a flip from live to archived by this master
 * earns a restore. An independent restore (including send) clears that claim. */
export class MasterArchive {
  private readonly busy = new Set<string>()
  constructor(private store: Store, private host: ArchiveHost) {}

  private state(s: SessionMeta, parent: string | null): Risk {
    const engine = batches()
    const held = parent && engine?.archiveHeld(parent, s.id) ? 1 : 0
    const waiting = ['waiting', 'paused', 'queued', 'stopped', 'error'].includes(s.status) || s.treeHasPaused || s.treeCanContinue || this.host.owed(s.id)
    const working = ['running', 'starting', 'watching'].includes(s.status) || engine?.archiveLanding(s.id) || (!waiting && s.treeHasLiveWork)
    return { working: working ? 1 : 0, waiting: !working && waiting ? 1 : 0, held }
  }

  private spare(s: SessionMeta, exclude: readonly string[]): boolean {
    return !!(exclude.includes(s.id) || s.pinned || (s.threadType === 'planning' && s.planPath))
  }

  /** Run before boot turns a waiting or watching row back to idle. No stop,
   * scheduler or remote call here. A live sub-master keeps its own batch. */
  repair(): number {
    if (this.store.getSetting(REPAIRED)) return 0
    const rows = this.store.listSessions()
    const gone = new Set(rows.filter(s => s.isMaster && s.archived && !s.parentId).map(s => s.id))
    const resuming = new Set(this.store.listResumeAfterBoot().map(r => r.sessionId))
    // A settled sub-master can itself house a batch. Keep that whole
    // branch visible if any descendant still needs a person or another host.
    const settled = (id: string, path: string[]): SessionMeta[] | null => {
      if (path.includes(id) || resuming.has(id)) return null
      const s = this.host.get(id)
      if (!s?.masterId || s.archived || this.spare(s, []) || risk(this.state(s, s.masterId))) return null
      const members: SessionMeta[] = []
      if (s.isMaster) {
        if (batches()?.archiveFarIds(id).length) return null
        for (const child of this.host.children(id)) {
          const branch = settled(child.id, [...path, id])
          if (!branch) return null
          members.push(...branch)
        }
      }
      return [...members, s]
    }
    let count = 0
    for (const row of rows) {
      if (row.archived || row.parentId || !row.masterId || !gone.has(row.masterId)) continue
      for (const s of settled(row.id, []) ?? []) {
        this.store.setSetting(OWNER + s.id, s.masterId!)
        this.store.updateSession(s.id, { archived: true })
        count++
      }
    }
    this.store.setSetting(REPAIRED, String(count))
    return count
  }

  private async plan(id: string, parent: string | null, exclude?: string[], path: string[] = []): Promise<Plan> {
    if (path.includes(id) || path.length > 16) throw changed()
    const s = this.host.get(id)
    if (!s || (parent && s.masterId !== parent)) throw changed()
    const own = parent ? this.state(s, parent) : empty()
    const skip = s.archived || !!(exclude && (this.spare(s, exclude) || risk(parent ? own : this.state(s, null))))
    const children: Plan[] = []
    if (!skip && s.isMaster) {
      for (const child of this.host.children(id)) children.push(await this.plan(child.id, id, exclude, [...path, id]))
      const engine = batches()
      for (const key of engine?.archiveFarIds(id) ?? []) {
        const check = await engine!.archiveMember(key, { masterId: id, action: 'check', dormantExclude: exclude })
        const held = engine!.archiveHeld(id, key)
        children.push({ ...check, own: check, held: check.held + Number(held), skip: check.skip || (!!exclude && held), id: key, far: true, queued: !!check.waiting, children: [] })
      }
    }
    const total = { ...own }
    for (const child of children) if (!child.skip) {
      total.working += child.working
      total.waiting += child.waiting
      total.held += child.held
    }
    const hash = stamp([id, own, skip, children.map(c => [c.id, c.stamp, c.held, c.skip])])
    return { ...total, own, stamp: hash, id, skip, children, far: false, queued: s.status === 'queued' }
  }

  async set(id: string, archived: boolean, opts: ArchiveOptions = {}): Promise<void> {
    if (!archived) return this.restore(id)
    const plan = await this.plan(id, null, opts.dormantExclude)
    if (plan.skip) return
    if (risk(plan) && opts.confirmBatch !== plan.stamp) throw new Error(warning(plan))
    await this.take(plan, null, opts.dormantExclude)
  }

  /** A peer uses a different request shape so an older reader cannot
   * mistake a check or a restore for an unconditional archive. */
  async member(id: string, req: MemberRequest): Promise<ArchiveCheck> {
    const { masterId, action, dormantExclude } = req
    const key = OWNER + id
    if (action === 'restore') {
      if (this.store.getSetting(key) === masterId) await this.restore(id)
      return { ...empty(), skip: false, stamp: '' }
    }
    const plan = await this.plan(id, masterId, dormantExclude)
    if (action === 'take') {
      if (plan.skip || req.stamp !== plan.stamp) throw changed()
      await this.take(plan, masterId, dormantExclude)
    }
    const { working, waiting, held, skip, stamp } = plan
    return { working, waiting, held, skip, stamp }
  }

  private async take(plan: Plan, parent: string | null, exclude?: string[]): Promise<void> {
    const { id } = plan
    if (this.busy.has(id)) throw changed()
    this.busy.add(id)
    this.host.guard(id, true)
    try {
      const now = this.host.get(id)
      if (!now || now.archived || (parent && now.masterId !== parent)) throw changed()
      if (exclude && (this.spare(now, exclude) || risk(this.state(now, parent)))) return
      const checkRisk = () => {
        if (!parent) return
        const current = this.state(this.host.get(id) ?? now, parent)
        if (current.working > plan.own.working || current.waiting > plan.own.waiting || current.held > plan.own.held) throw changed()
      }
      checkRisk()
      // A sibling settling can release a queued start. Remove queued rows first.
      for (const child of plan.children.filter(c => !c.skip).sort((a, b) => Number(b.queued) - Number(a.queued))) {
        if (!child.far) await this.take(child, id, exclude)
        else {
          const engine = batches()
          if (!engine || (child.held === child.own.held && engine.archiveHeld(id, child.id))) throw changed()
          // Record before the call. A lost reply is safe since the member
          // host also checks its own claim on restore.
          this.store.setSetting(FAR + child.id, id)
          await engine.archiveMember(child.id, { action: 'take', masterId: id, stamp: child.stamp, dormantExclude: exclude })
        }
      }
      if (now.isMaster && !exclude) {
        if (this.host.children(id).length || batches()?.archiveFarIds(id).some(k => !plan.children.some(c => c.id === k))) throw changed()
      }
      checkRisk()
      if (parent) this.store.setSetting(OWNER + id, parent)
      await this.host.flip(id, true, !!exclude)
    } finally {
      if (parent && !this.host.get(id)?.archived) this.store.setSetting(OWNER + id, null)
      this.host.guard(id, false)
      this.busy.delete(id)
    }
  }

  private async restore(id: string): Promise<void> {
    if (this.busy.has(id)) throw changed()
    this.busy.add(id)
    try {
      for (const [key, owner] of this.store.settingsWithPrefix(FAR)) if (owner === id) {
        const engine = batches()
        if (!engine) throw changed()
        await engine.archiveMember(key.slice(FAR.length), { action: 'restore', masterId: id })
        this.store.setSetting(key, null)
      }
      for (const [key, owner] of this.store.settingsWithPrefix(OWNER)) if (owner === id) {
        const child = this.host.get(key.slice(OWNER.length))
        if (child?.archived && child.masterId === id) {
          if (child.isMaster) await this.restore(child.id)
          else await this.host.flip(child.id, false)
        }
        this.store.setSetting(key, null)
      }
      await this.host.flip(id, false)
    } finally {
      this.busy.delete(id)
    }
  }
}
