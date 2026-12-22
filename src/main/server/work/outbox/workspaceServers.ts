import { shelfChanged } from '../shelf'
import type { AddonRow } from '@shared/contract-addons'
import type { ToolProposal, WorkspaceServer } from '@shared/contract-work-outbox'
import type { WorkspaceMeta } from '@shared/domain'
import { fencesServers, parseWorkspaceWorkSettings, WorkspaceWorkSettingsSchema, type WorkspaceWorkSettings } from '@shared/work'
import { OWN_SERVER, ownServerRows, serverSettingsChanged, type OwnServerRow } from '../../openServers'
import { canonical, specDigest } from '../../addonStore'
import { sha256Hex } from '@shared/sha256'
import { vaultGrantSource } from '../../addons/grants'
import { lifeosHostOf } from '../lifeos/ctx'
import type { Caller, WorkCtx } from '../modules'
import { standIns } from '../home/standIn'
import type { WorkDeps } from '../ctx'
import { allLinks } from '../links/rows'
import { effectiveRule, rulesCard, toolDigest } from './rules'
import { HELD_TABLE, type HeldStore } from './store'

type Job = WorkspaceMeta & { sector: string }
export type ServerAccess = {
  id: string
  spec: string
  /** The same server with no sign-in in the digest: what another of his computers, which holds its own copy or its own sign-in, compares. */
  copy?: string
  /** `unset`: the rule is only what the tool's hints suggest, none of his. An older home does not say. */
  tools: { name: string; digest: string; rule: 'runs' | 'held' | 'off'; unset?: true }[]
}

const denied = 'Manage servers on the home of this workspace from one of your own computers.'
/** This computer's setting that keeps, per job that lives elsewhere, the add-ons its home last said he switched off: `{ <job id>: [<add-on id>] }`. */
export const TOLD_OFF_SETTING = 'work.servers.toldOff'
const unavailable = 'This server cannot be granted to a workspace.'

/** An alias of the personal endpoint is still LifeOS. Only the host provisions sector keys. */
export function personalServer(row: AddonRow, address: string): boolean {
  if (/^life[-_]?os(?:$|[-_])/i.test(row.name)) return true
  if (row.spec.transport !== 'http') return false
  try {
    return new URL(row.spec.url).hostname.replace(/\.$/, '') === new URL(address).hostname.replace(/\.$/, '')
  } catch {
    return true
  }
}

export class WorkspaceServers {
  // Discovery only. Dispatch always reads the home again.
  private advertised = new Map<string, ServerAccess[]>()
  /**
   * Beside it: the add-ons each job's home last said he switched off for that workspace. Kept in this computer's
   * settings too (`TOLD_OFF_SETTING`: ids alone), so a restart while the home is silent turns nothing back on.
   */
  private toldOffKept: Map<string, Set<string>> | null = null
  private get toldOff(): Map<string, Set<string>> {
    if (this.toldOffKept) return this.toldOffKept
    const kept = new Map<string, Set<string>>()
    try {
      const raw = JSON.parse(this.deps.store.getSetting(TOLD_OFF_SETTING) ?? '{}') as Record<string, unknown>
      for (const [job, ids] of Object.entries(raw)) if (Array.isArray(ids)) kept.set(job, new Set(ids.filter((id): id is string => typeof id === 'string')))
    } catch {
      // nothing kept that reads: the home's next answer writes it anew
    }
    return (this.toldOffKept = kept)
  }
  private keepToldOff(): void {
    const kept = Object.fromEntries([...this.toldOff].filter(([, ids]) => ids.size).map(([job, ids]) => [job, [...ids].sort()]))
    try {
      this.deps.store.setSetting(TOLD_OFF_SETTING, Object.keys(kept).length ? JSON.stringify(kept) : null)
    } catch {
      // kept in memory still
    }
  }

  constructor(
    private ctx: WorkCtx,
    private deps: WorkDeps,
    private store: HeldStore,
    private address: () => string
  ) {}

  private job(id: string, by: Caller): Job {
    const route = this.deps.homeRoute
    const job = this.deps.registry.listWorkspaces().find((w) => w.id === id)
    if (!route?.ownHost?.() || by.fromThread || !job || job.kind !== 'work' || !job.sector || job.home) throw new Error(denied)
    if (by.kind === 'remote') {
      const kind = by.keyId && route.kind?.(by.keyId)
      if (
        by.client === 'phone' ||
        !(
          kind === 'giver' ||
          kind === 'own' ||
          (by.ownerLane && by.via === route.link?.()?.id && by.via) ||
          (!route.box && by.ownerPress && by.keyId && route.unbound?.(by.keyId))
        )
      )
        throw new Error(denied)
    }
    this.store.requireHome(id)
    return { ...job, sector: job.sector }
  }

  // Share one decryption across the synchronous visibility pass, never across an await.
  private readonly blobs = new Map<string, ReturnType<typeof vaultGrantSource.readSync>>()

  private blob(id: string) {
    if (!this.blobs.size) queueMicrotask(() => this.blobs.clear())
    if (!this.blobs.has(id)) this.blobs.set(id, vaultGrantSource.readSync(id))
    return this.blobs.get(id)
  }

  private binding(row: AddonRow): string {
    const stored = this.blob(row.id)
    const { accessToken, refreshToken, clientSecret } = stored?.oauth ?? {}
    return sha256Hex(canonical([row.id, specDigest(row.spec), stored?.fields ?? {},
      accessToken ?? null, refreshToken ?? null, clientSecret ?? null]))
  }

  /**
   * The add-on with its values and no token: a sign-in never reads alike on two computers. One holds the refresh token
   * and the other an access copy (accountSync.ts `stripRefresh`), or he signed in on each.
   */
  private copyBinding(row: AddonRow): string {
    return sha256Hex(canonical(['copy', row.id, specDigest(row.spec), this.blob(row.id)?.fields ?? {}]))
  }

  /** Whether what a job's home listed is this computer's add-on, with the same values. */
  private same(server: ServerAccess, row: AddonRow): boolean {
    return server.id === row.id && (server.spec === this.binding(row) || (server.copy !== undefined && server.copy === this.copyBinding(row)))
  }

  secretChanged(id: string): void {
    this.blobs.delete(id)
    const { db, addons } = this.deps
    if (!db.prepare('SELECT 1 FROM work_addon_grants WHERE addon_id=?').get(id)) return
    const row = addons?.get(id)
    const removed = db.prepare('DELETE FROM work_addon_grants WHERE addon_id=? AND spec_digest<>?')
      .run(id, row ? this.binding(row) : '')
    if (removed.changes) addons?.scopeChanged()
  }

  safe(row: AddonRow): boolean {
    const addons = this.deps.addons
    if (addons?.workMarks(row.id)?.role === 'lifeos') return true
    if (personalServer(row, this.address())) return false
    const values = (id: string) => {
      const blob = this.blob(id)
      return [...Object.values(blob?.fields ?? {}), blob?.oauth?.accessToken, blob?.oauth?.refreshToken, blob?.oauth?.clientSecret]
        .filter((s): s is string => !!s).map(s => s.trim().replace(/^Bearer\s+/i, '')).filter(Boolean)
    }
    const secrets = values(row.id)
    if (!secrets.length) return true
    // A proxy can use a different hostname, transport or header name.
    const token = lifeosHostOf(this.ctx)?.session.localProof()?.token
    if (secrets.some(s => s === token || /\blo[bpe]?_[A-Za-z0-9_-]{8,}/.test(s))) return false
    return !addons?.list().some(other => other.id !== row.id &&
      (addons.workMarks(other.id)?.role === 'lifeos' || personalServer(other, this.address())) &&
      values(other.id).some(value => secrets.includes(value)))
  }

  /** LifeOS's address and every LifeOS key this computer holds, for the one check that keeps his own LifeOS server out of a job's threads (openServers.ts). The keys go nowhere else. */
  lifeos(): { address: string; keys: string[] } {
    const addons = this.deps.addons
    const keys = new Set<string>()
    const token = lifeosHostOf(this.ctx)?.session.localProof()?.token
    if (token) keys.add(token)
    for (const row of addons?.list() ?? []) {
      if (addons?.workMarks(row.id)?.role !== 'lifeos' && !personalServer(row, this.address())) continue
      const blob = this.blob(row.id)
      for (const value of [...Object.values(blob?.fields ?? {}), blob?.oauth?.accessToken, blob?.oauth?.refreshToken])
        if (value) keys.add(value.trim().replace(/^Bearer\s+/i, ''))
    }
    keys.delete('')
    return { address: this.address(), keys: [...keys] }
  }

  /** The job's settings as its own row holds them: a home reads no other. */
  private settings(job: WorkspaceMeta): WorkspaceWorkSettings {
    return parseWorkspaceWorkSettings(this.deps.store.getWorkspaceWorkSettings(job.id))
  }

  /** Whether only what he granted this workspace loads there: his switch, on from the start for a job with its own rules (Purdue). */
  private fenced(job: WorkspaceMeta): boolean {
    return fencesServers(this.settings(job), job.sector)
  }

  visible(job: WorkspaceMeta, row: AddonRow): boolean {
    if (!job.home) return this.granted(job, row)
    return (
      !!this.deps.homeRoute?.ownHost?.() &&
      this.eligible(row) &&
      !!this.advertised.get(job.id)?.some((s) => this.same(s, row))
    )
  }

  async refresh(job: WorkspaceMeta): Promise<ServerAccess[]> {
    // A job with no row here is asked by this computer's copy of its link (scope.ts `FarJob`).
    const rows = await ('far' in job ? standIns(this.ctx).linkRead((job as WorkspaceMeta & { far: import('@shared/contract-work-links').WorkspaceLink }).far, 'servers') : standIns(this.ctx).read(job, 'servers'))
      .then(
        (r) => ({ servers: r.servers ?? [], off: r.off ?? [] as string[] | null }),
        // No answer: nothing is known to be granted, and what he switched off stays off (a silent home turns nothing back on).
        () => ({ servers: [] as ServerAccess[], off: null })
      )
    const told = (): string[] => [...(this.toldOff.get(job.id) ?? [])].sort()
    const previous = [this.advertised.get(job.id) ?? [], told()]
    this.advertised.set(job.id, rows.servers)
    if (rows.off) this.toldOff.set(job.id, new Set(rows.off))
    if (JSON.stringify(previous[1]) !== JSON.stringify(told())) this.keepToldOff()
    if (JSON.stringify(previous) !== JSON.stringify([rows.servers, told()])) this.deps.addons?.scopeChanged()
    return rows.servers
  }

  /** The rule a far home gives one tool, and whether it is only suggested there; undefined on the home itself, whose own rules stand. Throws where the workspace has no such server or tool. */
  async check(job: WorkspaceMeta, row: AddonRow, tool: string): Promise<{ rule: 'runs' | 'held' | 'off'; unset: boolean } | undefined> {
    const refused = new Error('This workspace no longer has access to that server or tool.')
    if (!job.home) {
      if (!this.granted(job, row)) throw refused
      return
    }
    const servers = await this.refresh(job)
    const server = servers.find((s) => this.same(s, row))
    const local = this.deps.addons?.tools(row.id)?.tools.find((t) => t.name === tool)
    const told = server?.tools.find((t) => t.name === tool && local && t.digest === toolDigest(local))
    if (!told?.rule || !this.visible(job, row)) throw refused
    return { rule: told.rule, unset: told.unset === true }
  }

  private eligible(row: AddonRow): boolean {
    return row.workspaceId === null && !this.deps.addons?.workMarks(row.id)?.role && this.safe(row)
  }

  granted(job: WorkspaceMeta, row: AddonRow): boolean {
    if (!this.deps.homeRoute?.ownHost?.() || !job.sector || job.kind !== 'work' || job.home || !this.eligible(row)) return false
    // Every workspace has an add-on of his unless he switched it off there. With the workspace's fence on, only one he granted it.
    if (!this.fenced(job)) return !this.settings(job).serversOff?.includes(row.id)
    const grant = this.deps.db
      .prepare('SELECT spec_digest FROM work_addon_grants WHERE sector=? AND workspace_id=? AND addon_id=?')
      .get(job.sector, job.id, row.id) as { spec_digest: string } | undefined
    if (!grant) return false
    if (grant.spec_digest === this.binding(row)) return true
    this.secretChanged(row.id)
    return false
  }

  /**
   * Whether a row is off for a workspace though it is marked for every job: he switched it off there, and that stands
   * whether the workspace is fenced or not. A job that lives elsewhere is judged by what its home last said he switched off (`offFor`); a home
   * that said nothing of it (an older build, no answer yet) leaves this computer's own mark to decide, as before.
   */
  off(job: WorkspaceMeta, row: AddonRow): boolean {
    if (job.kind !== 'work') return false
    if (job.home) return !!this.toldOff.get(job.id)?.has(row.id)
    return this.offFor(job).includes(row.id)
  }

  /** Whether some workspace homed on this computer has a global row by his switch or his grant: its threads can call it, so its tools want his review. */
  reached(row: AddonRow): boolean {
    return this.deps.registry.listWorkspaces().some((w) => w.kind === 'work' && !w.home && this.granted(w, row))
  }

  /** The add-ons he switched off for a workspace of this computer, by id: what a stand-in is told beside the list. */
  offFor(job: WorkspaceMeta): string[] {
    if (job.home || job.kind !== 'work') return []
    return (this.settings(job).serversOff ?? []).filter((id) => !id.startsWith(OWN_SERVER))
  }

  list(id: string, by: Caller): WorkspaceServer[] {
    const job = this.job(id, by)
    const addons = this.deps.addons
    if (!addons) return []
    const states = addons.status()
    const others = this.deps.registry.listWorkspaces().filter(w => w.id !== id && w.kind === 'work' && !w.home)
    const counts = this.deps.db.prepare(`SELECT json_extract(payload,'$.addonId') AS addon, count(*) AS waiting
      FROM ${HELD_TABLE} WHERE kind='addon.call' AND state='held' AND workspace_id=? GROUP BY addon`).all(id)
    const waiting = new Map(counts.map(r => [String(r.addon), Number(r.waiting)]))
    return addons
      .list()
      .filter((row) => this.eligible(row) || (row.workspaceId === id && !addons.workMarks(row.id)?.role && this.safe(row)))
      .map(row => {
        const card = rulesCard(this.store, addons, row, this.address())
        return {
          ...card, enabled: row.enabled, granted: card.forWork && !row.workspaceId ? !this.off(job, row) : this.granted(job, row),
          state: row.enabled ? states[row.id]?.state ?? 'starting' : 'off' as const,
          waiting: waiting.get(row.id) ?? 0,
          sharedWith: row.workspaceId ? [] : others.filter(w => (card.forWork ? !this.off(w, row) : this.granted(w, row))).map(w => w.name),
          tools: card.tools.map(t => ({ ...t, effective: t.rule ?? (t.changed ? effectiveRule(this.store, addons, row, t.tool) : null) ?? t.suggested }))
        }
      })
  }

  /** One switch, two records: the grant that stands while the workspace is fenced, and the off mark that stands while it is not (and always, for one he marked for every job). */
  change(id: string, addonId: string, grant: boolean, by: Caller): void {
    const job = this.job(id, by)
    const { addons, db } = this.deps
    const row = addons?.get(addonId)
    const off = new Set(this.settings(job).serversOff ?? [])
    // A row marked for every job needs no grant: its switch here is the off mark alone.
    const forAll = !!row && !!addons?.workMarks(row.id)?.forWork
    if (grant) {
      if (!row || !this.eligible(row) || addons?.byName(job.id, row.name)) throw new Error(unavailable)
      if (!forAll) db.prepare('INSERT OR REPLACE INTO work_addon_grants(sector,addon_id,granted_at,workspace_id,spec_digest) VALUES(?,?,?,?,?)').run(
        job.sector,
        addonId,
        Date.now(),
        id,
        this.binding(row)
      )
      off.delete(addonId)
    } else {
      db.prepare('DELETE FROM work_addon_grants WHERE sector=? AND workspace_id=? AND addon_id=?').run(job.sector, id, addonId)
      off.add(addonId)
    }
    this.write(job, { serversOff: [...off].sort() })
    this.reboot(id, false)
  }

  /** His own servers as this workspace's page lists them, and whether the workspace is fenced. Names alone. */
  own(id: string, by: Caller): { own: OwnServerRow[]; fenced: boolean; hold: boolean } {
    const job = this.job(id, by)
    return { own: ownServerRows(job), fenced: this.fenced(job), hold: this.settings(job).holdOwnSends === true }
  }

  /** His press on the page: one of his own servers on or off for this workspace, the workspace's fence, or its hold on sends through his own servers. */
  set(id: string, patch: { own?: { name: string; on: boolean }; fence?: boolean; hold?: boolean }, by: Caller): void {
    const job = this.job(id, by)
    const next: Pick<WorkspaceWorkSettings, 'fenceServers' | 'serversOff' | 'holdOwnSends'> = {}
    if (patch.hold !== undefined) next.holdOwnSends = patch.hold
    if (patch.own) {
      const off = new Set(this.settings(job).serversOff ?? [])
      if (patch.own.on) off.delete(OWN_SERVER + patch.own.name)
      else off.add(OWN_SERVER + patch.own.name)
      next.serversOff = [...off].sort()
    }
    if (patch.fence !== undefined) next.fenceServers = patch.fence
    this.write(job, next)
    // A CLI mounts his servers when it starts: every thread of the workspace starts again at its next turn.
    this.reboot(id, true)
  }

  private write(job: WorkspaceMeta, patch: Pick<WorkspaceWorkSettings, 'fenceServers' | 'serversOff' | 'holdOwnSends'>): void {
    const next = WorkspaceWorkSettingsSchema.parse({ ...this.settings(job), ...patch })
    if (!this.deps.store.setWorkspaceWorkSettings(job.id, JSON.stringify(next))) throw new Error(denied)
    serverSettingsChanged(job.id)
    if (patch.fenceServers !== undefined) shelfChanged()
  }

  /** The workspace's live threads read their servers again: an add-on's tools reach a Claude thread live, a mounted server reaches none until its CLI starts again. */
  private reboot(id: string, mounts: boolean): void {
    const { addons, registry } = this.deps
    addons?.scopeChanged()
    for (const key of registry.liveIds?.() ?? []) {
      const session = registry.get(key)
      const workspace = session && ((session.projectId ? registry.getProject(session.projectId)?.workspaceId : null) ?? session.workspaceId)
      if (session && (workspace === id || session.linkFrom?.workspaceId === id) && (mounts || session.provider !== 'claude'))
        registry.rebootAtNextTurn(key)
    }
  }

  /** A stand-in gets no arguments, secrets, schemas or server addresses. */
  access(job: WorkspaceMeta): ServerAccess[] {
    const addons = this.deps.addons
    if (!addons) return []
    return addons
      .list()
      .filter((row) => row.enabled && this.granted(job, row))
      .map((row) => {
        const card = rulesCard(this.store, addons, row, this.address())
        const tools = addons.tools(row.id)?.tools ?? []
        return {
          id: row.id,
          spec: this.binding(row),
          copy: this.copyBinding(row),
          tools: card.tools.map((t, i) => {
            const his = t.rule ?? (t.changed ? effectiveRule(this.store, addons, row, t.tool) : null)
            return { name: t.tool, digest: toolDigest(tools[i]), rule: his ?? t.suggested, ...(his ? {} : { unset: true as const }) }
          })
        }
      })
  }

  async propose(id: string, addonId: string, by: Caller, signal?: AbortSignal): Promise<ToolProposal[]> {
    const card = this.list(id, by).find((c) => c.addonId === addonId)
    if (!card) throw new Error(unavailable)
    const { db, environmentId } = this.deps
    const ids = new Set([
      id,
      ...allLinks(db)
        .filter((l) => l.workHost === environmentId && l.workWorkspaceId === id && l.codeHost === environmentId)
        .map((l) => l.codeWorkspaceId)
    ])
    const counts = new Map<string, number>()
    const exposed = new Map(this.deps.addons?.tools(addonId)?.tools.map((tool) => [tool.exposed, tool.name]))
    const since = Date.now() - 60 * 86400000
    const tables = db.prepare("SELECT 1 FROM pragma_database_list WHERE name='cold'").get() ? ['events', 'cold.events'] : ['events']
    // Read one page at a time. Never return the input or retain a cursor over an await.
    const threads = db
      .prepare(
        `SELECT s.id, coalesce(p.workspace_id,s.workspace_id) AS workspace,
      json_extract(s.link_from,'$.workspaceId') AS job FROM sessions s LEFT JOIN projects p ON p.id=s.project_id
      WHERE s.updated_at>=?`
      )
      .all(since)
    let pages = 0
    for (const thread of threads) {
      if (thread.job ? thread.job !== id : !ids.has(String(thread.workspace))) continue
      const seen = new Set<string>()
      for (const table of tables) {
        const page = db.prepare(`SELECT seq, CASE WHEN ts>=? AND payload LIKE '%"tool-call"%' AND json_valid(payload)
          THEN CASE WHEN json_extract(payload,'$.type')='tool-call' AND NOT coalesce(json_extract(payload,'$.partial'),0)
          THEN json_array(json_extract(payload,'$.callId'),json_extract(payload,'$.name'),json_extract(payload,'$.input.tool')) END END AS call
          FROM ${table} WHERE session_id=? AND seq>? ORDER BY seq LIMIT 256`)
        let seq = -1
        for (;;) {
          signal?.throwIfAborted()
          const rows = page.all(since, thread.id, seq)
          for (const event of rows) {
            seq = Number(event.seq)
            if (!event.call) continue
            const [key, name, arg] = JSON.parse(String(event.call))
            if (typeof name !== 'string' || seen.has(key)) continue
            const tool = /(?:^|__)addon_call$/.test(name) ? arg : name.replace(/^mcp__(?:app__)?/, '')
            const prefix = card.name + '__'
            if (typeof tool !== 'string' || !tool.startsWith(prefix)) continue
            seen.add(key)
            const raw = exposed.get(tool) ?? tool.slice(prefix.length)
            counts.set(raw, (counts.get(raw) ?? 0) + 1)
          }
          if (++pages % 8 === 0 || rows.length === 256) await new Promise<void>((resolve) => setImmediate(resolve))
          if (rows.length < 256) break
        }
      }
    }
    this.job(id, by)
    return card.tools
      .map((t) => ({ tool: t.tool, calls: counts.get(t.tool) ?? 0, proposed: proposal(t.tool, t.suggested) }))
      .sort((a, b) => b.calls - a.calls)
  }
}

/** History ranks the tools. Frequency alone never makes a live write safe. */
export function proposal(name: string, hint: 'runs' | 'held'): 'runs' | 'held' {
  if (/(^|_)(live|prod|production|deploy|restart|send|publish|command)(_|$)|^file_write$/.test(name)) return 'held'
  if (/^(dev|development)_(write|set|update|create)(_|$)/.test(name)) return 'runs'
  return hint
}
