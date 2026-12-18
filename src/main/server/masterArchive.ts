import { createHash } from 'node:crypto'
import type { ArchiveResult } from '@shared/contract'
import type { SessionMeta } from '@shared/events'
import type { Store } from './db'
import { PeerOfflineError } from './remote/peerCalls'
import { batches, canLand } from './batch'
import { archivedPredecessor, HANDED_OVER } from './masterSuccessor'

export type ArchiveOptions = { confirmBatch?: string; dormantExclude?: string[]; reportResult?: (result: ArchiveResult) => void }
const empty = () => ({ working: 0, waiting: 0, stopped: 0, pinned: 0, held: 0, offline: 0 })
type Risk = ReturnType<typeof empty>
const counts = Object.keys(empty()) as (keyof Risk)[]
export type ArchiveCheck = Risk & { stamp: string; skip: boolean; archived?: boolean; ownHeld?: boolean }
type Plan = ArchiveCheck & { id: string; own: Risk; children: Plan[]; far: boolean; queued: boolean }
export type MemberRequest = { masterId: string; action: 'check' | 'take' | 'restore'; stamp?: string; dormantExclude?: string[] }
const REPAIRED = 'archive:repaired-batches:1'
const OWNER = 'archive:owner:'
const FAR = 'archive:far:'
const AWAY = 'archive:away:'
const changed = () => new Error('The batch changed. Please archive it again.')
const stamp = (parts: unknown) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24)
const risk = (r: Risk) => counts.some(key => r[key] > 0)

function warning(plan: Plan): string {
  const parts = [
    plan.working && `${plan.working} working`,
    plan.waiting && `${plan.waiting} waiting`,
    plan.stopped && `${plan.stopped} stopped`,
    plan.pinned && `${plan.pinned} pinned`,
    plan.offline && `${plan.offline} on a computer out of reach`,
    plan.held && `${plan.held} unlanded branch${plan.held === 1 ? '' : 'es'}`
  ].filter(Boolean)
  return parts.join(', ') + '.'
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
    const stopped = ['stopped', 'error'].includes(s.status)
    const waiting = ['waiting', 'paused', 'queued'].includes(s.status) || s.treeHasPaused || s.treeCanContinue || this.host.owed(s.id)
    const working = ['running', 'starting', 'watching'].includes(s.status) || engine?.archiveLanding(s.id) || (!waiting && !stopped && s.treeHasLiveWork)
    return {
      working: working ? 1 : 0, waiting: !working && !stopped && waiting ? 1 : 0,
      stopped: !working && stopped ? 1 : 0, pinned: s.pinned ? 1 : 0, held, offline: 0
    }
  }

  private async branch(s: SessionMeta): Promise<'ahead' | 'landed' | 'missing' | 'unknown'> {
    if (!canLand(s)) return 'missing'
    return batches()?.branchState(s).catch(() => 'unknown' as const) ?? 'unknown'
  }

  private spare(s: SessionMeta, exclude: readonly string[]): boolean {
    return !!(exclude.includes(s.id) || s.pinned || (s.threadType === 'planning' && s.planPath && !(s.masterId && s.implementationId)))
  }

  /** Run before boot turns a waiting or watching row back to idle. No stop,
   * scheduler or remote call here. A live sub-master keeps its own batch. */
  async repair(): Promise<number> {
    if (this.store.getSetting(REPAIRED)) return 0
    const rows = this.store.listSessions()
    const gone = new Set(rows.filter(s => s.isMaster && s.archived && !s.parentId).map(s => s.id))
    for (const s of rows) {
      if (s.parentId) continue
      if (this.store.getSetting(HANDED_OVER + s.id)) gone.delete(s.id)
      const previous = archivedPredecessor(this.store.firstUserPreamble(s.id)?.text ?? '')
      if (previous) gone.delete(previous)
    }
    const resuming = new Set(this.store.listResumeAfterBoot().map(r => r.sessionId))
    // A settled sub-master can itself house a batch. Keep that whole
    // branch visible if any descendant still needs a person or another host.
    const settled = async (id: string, path: string[]): Promise<SessionMeta[] | null> => {
      if (path.includes(id) || resuming.has(id)) return null
      const s = this.host.get(id)
      if (!s?.masterId || s.archived || this.spare(s, []) || risk(this.state(s, s.masterId))) return null
      const branch = await this.branch(s)
      if (branch === 'ahead' || branch === 'unknown') return null
      const members: SessionMeta[] = []
      if (s.isMaster) {
        if (batches()?.archiveFarIds(id).length) return null
        for (const child of this.host.children(id)) {
          const branch = await settled(child.id, [...path, id])
          if (!branch) return null
          members.push(...branch)
        }
      }
      return [...members, s]
    }
    let count = 0
    for (const row of rows) {
      if (row.archived || row.parentId || !row.masterId || !gone.has(row.masterId)) continue
      for (const s of await settled(row.id, []) ?? []) {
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
    const branch = parent && !s.archived && !own.held ? await this.branch(s) : 'missing'
    if (branch === 'ahead') own.held = 1
    let skip = s.archived || !!(exclude && (branch === 'unknown' || this.spare(s, exclude) || risk(parent ? own : this.state(s, null))))
    const children: Plan[] = []
    if (!skip && s.isMaster) {
      for (const child of this.host.children(id)) children.push(await this.plan(child.id, id, exclude, [...path, id]))
      const engine = batches()
      for (const key of engine?.archiveFarIds(id) ?? []) {
        let check: ArchiveCheck
        try {
          check = await engine!.archiveMember(key, { masterId: id, action: 'check', dormantExclude: exclude })
        } catch (err) {
          // An explicit offline answer is different from a refusal, a lost
          // reply or a peer that cannot check ownership.
          if (!(err instanceof PeerOfflineError)) throw err
          check = { ...empty(), offline: 1, skip: !!exclude, stamp: '' }
        }
        const held = !check.ownHeld && engine!.archiveHeld(id, key)
        children.push({ ...check, own: check, held: check.held + Number(held), skip: check.skip || (!!exclude && held), id: key, far: true, queued: !!check.waiting, children: [] })
      }
    }
    // Skipping one member would leave it loose. Propagate the decision
    // through every sub-master before archiving any sibling.
    if (exclude && children.some(child => child.skip && !child.archived)) skip = true
    const total = { ...own }
    for (const child of children) if (!child.skip) {
      for (const key of counts) total[key] += child[key]
    }
    const hash = stamp([id, own, skip, children.map(c => [c.id, c.stamp, c.held, c.skip])])
    return { ...total, own, stamp: hash, id, skip, archived: s.archived, children, far: false, queued: s.status === 'queued' }
  }

  async set(id: string, archived: boolean, opts: ArchiveOptions = {}): Promise<void> {
    if (!archived) {
      const pending = await this.restore(id)
      if (pending) opts.reportResult?.({
        kind: 'restore-pending',
        message: pending === 1 ? 'One thread will return when its computer reconnects.' : `${pending} threads will return when their computers reconnect.`
      })
      return
    }
    const plan = await this.plan(id, null, opts.dormantExclude)
    if (plan.skip) {
      if (opts.dormantExclude && !plan.archived) opts.reportResult?.({ kind: 'archive-skipped', message: 'This thread stayed in the workspace.' })
      return
    }
    if (risk(plan) && opts.confirmBatch !== plan.stamp) {
      if (!opts.reportResult) throw new Error(`Confirm the batch archive first. ${warning(plan)}`)
      opts.reportResult({ kind: 'archive-check', message: warning(plan), stamp: plan.stamp, stops: plan.working + plan.waiting > 0 })
      return
    }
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
    const { working, waiting, held, stopped, pinned, offline, skip, stamp } = plan
    return { working, waiting, held, stopped, pinned, offline, skip, stamp, archived: plan.archived, ownHeld: !!plan.own.held }
  }

  private async take(plan: Plan, parent: string | null, exclude?: string[]): Promise<void> {
    const { id } = plan
    if (this.busy.has(id)) throw changed()
    this.busy.add(id)
    this.host.guard(id, true)
    const taken: Plan[] = []
    try {
      const before = this.host.get(id)
      if (parent && before && !plan.own.held && canLand(before)) {
        const branch = await this.branch(before)
        if (branch === 'ahead' || (exclude && branch === 'unknown')) throw changed()
      }
      const now = this.host.get(id)
      if (!now || now.archived || (parent && now.masterId !== parent)) throw changed()
      if (exclude && (this.spare(now, exclude) || risk(this.state(now, parent)))) throw changed()
      const checkRisk = () => {
        if (!parent) return
        const current = this.state(this.host.get(id) ?? now, parent)
        if (counts.some(key => current[key] > plan.own[key])) throw changed()
      }
      checkRisk()
      // Contact peers first. Within a host, archiving the dependency of
      // a queued sibling could release it, so take the queued rows first.
      const children = plan.children.filter(c => !c.skip).sort((a, b) =>
        Number(b.far) - Number(a.far) || Number(b.queued) - Number(a.queued))
      for (const child of children) {
        if (!child.far) {
          await this.take(child, id, exclude)
          taken.push(child)
          continue
        }
        const engine = batches()
        if (!engine || (!child.ownHeld && child.held === child.own.held && engine.archiveHeld(id, child.id))) throw changed()
        if (!child.stamp && child.offline) {
          // Only an approved direct archive can reach here. A prior
          // restore debt, if any, remains valid until the peer answers.
          this.store.setSetting(AWAY + child.id, id)
          taken.push(child)
          continue
        }
        // A lost reply may hide a successful take. Restore checks the
        // peer's independent owner claim, so it is safe to attempt undo.
        this.store.setSetting(FAR + child.id, id)
        taken.push(child)
        await engine.archiveMember(child.id, { action: 'take', masterId: id, stamp: child.stamp, dormantExclude: exclude })
      }
      if (now.isMaster) {
        if (this.host.children(id).length || batches()?.archiveFarIds(id).some(k => !plan.children.some(c => c.id === k))) throw changed()
      }
      checkRisk()
      if (exclude) {
        const fresh = this.host.get(id)
        if (!fresh || this.spare(fresh, exclude) || risk(this.state(fresh, parent))) throw changed()
      }
      if (parent) this.store.setSetting(OWNER + id, parent)
      await this.host.flip(id, true, !!exclude)
    } catch (error) {
      // Undo just this call. An earlier hand archive has no claim here.
      for (const child of taken.reverse()) {
        if (!child.far) {
          if (this.store.getSetting(OWNER + child.id) === id) await this.restore(child.id)
        } else if (!child.stamp && child.offline) this.store.setSetting(AWAY + child.id, null)
        else await this.restoreFar(FAR + child.id, id)
      }
      throw error
    } finally {
      if (parent && !this.host.get(id)?.archived) this.store.setSetting(OWNER + id, null)
      this.host.guard(id, false)
      this.busy.delete(id)
    }
  }

  // Bring back the complete local tree before waiting for any peer.
  private async restoreLocal(id: string, restored: Set<string>): Promise<void> {
    if (this.busy.has(id)) throw changed()
    this.busy.add(id)
    restored.add(id)
    await this.host.flip(id, false)
    for (const [key, owner] of this.store.settingsWithPrefix(OWNER)) if (owner === id) {
      const child = this.host.get(key.slice(OWNER.length))
      if (child?.archived && child.masterId === id) {
        if (child.isMaster) await this.restoreLocal(child.id, restored)
        else await this.host.flip(child.id, false)
      }
      this.store.setSetting(key, null)
    }
  }

  private async restore(id: string): Promise<number> {
    const restored = new Set<string>()
    try {
      await this.restoreLocal(id, restored)
      for (const [key, owner] of this.store.settingsWithPrefix(AWAY)) {
        if (restored.has(owner)) this.store.setSetting(key, null)
      }
      let pending = 0
      for (const [key, owner] of this.store.settingsWithPrefix(FAR)) {
        if (restored.has(owner) && !await this.restoreFar(key, owner)) pending++
      }
      return pending
    } finally {
      for (const owner of restored) this.busy.delete(owner)
    }
  }

  private async restoreFar(key: string, owner: string): Promise<boolean> {
    const engine = batches()
    if (!engine) return false
    try {
      await engine.archiveMember(key.slice(FAR.length), { action: 'restore', masterId: owner })
      this.store.setSetting(key, null)
      return true
    } catch {
      // The durable claim is the retry record. The peer checks ownership
      // again, including after a lost reply or an independent restore.
      return false
    }
  }

  // A restore before reconnect cancels the deferred archive. Even after
  // confirmation an offline thread may only be taken if still at rest.
  private async takeAfterReconnect(key: string, owner: string): Promise<void> {
    const engine = batches()
    const id = key.slice(AWAY.length)
    if (!engine) return
    try {
      const req = { masterId: owner, dormantExclude: [] }
      const check = await engine.archiveMember(id, { ...req, action: 'check' })
      if (!check.archived && this.host.get(owner)?.archived) {
        // A reconnect can come mid-turn. Keep the debt until a fresh
        // check says the whole branch can go quietly, or its master returns.
        if (check.skip || risk(check) || engine.archiveHeld(owner, id)) return
        this.store.setSetting(FAR + id, owner)
        await engine.archiveMember(id, { ...req, action: 'take', stamp: check.stamp })
      }
      this.store.setSetting(key, null)
    } catch {
      // Keep the debt after a lost link. A new check must precede every take.
    }
  }

  async retryMembers(environmentId?: string): Promise<void> {
    for (const [key, owner] of this.store.settingsWithPrefix(AWAY)) {
      if (environmentId && !key.startsWith(AWAY + environmentId + ':')) continue
      if (this.busy.has(owner) || this.store.getSetting(key) !== owner) continue
      if (!this.host.get(owner)?.archived) {
        this.store.setSetting(key, null)
        continue
      }
      this.busy.add(owner)
      try {
        await this.takeAfterReconnect(key, owner)
      } finally {
        this.busy.delete(owner)
      }
    }
    for (const [key, owner] of this.store.settingsWithPrefix(FAR)) {
      if (environmentId && !key.startsWith(FAR + environmentId + ':')) continue
      if (this.busy.has(owner) || this.host.get(owner)?.archived !== false || this.store.getSetting(key) !== owner) continue
      this.busy.add(owner)
      try {
        await this.restoreFar(key, owner)
      } finally {
        this.busy.delete(owner)
      }
    }
  }
}
