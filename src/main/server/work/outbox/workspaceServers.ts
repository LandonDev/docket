import type { AddonRow } from '@shared/contract-addons'
import type { ToolProposal, WorkspaceServer } from '@shared/contract-work-outbox'
import type { WorkspaceMeta } from '@shared/domain'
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
  tools: { name: string; digest: string; rule: 'runs' | 'held' | 'off' }[]
}

const denied = 'Manage servers on the home of this workspace from one of your own computers.'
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

  visible(job: WorkspaceMeta, row: AddonRow): boolean {
    if (!job.home) return this.granted(job, row)
    return (
      !!this.deps.homeRoute?.ownHost?.() &&
      this.eligible(row) &&
      !!this.advertised.get(job.id)?.some((s) => s.id === row.id && s.spec === this.binding(row))
    )
  }

  async refresh(job: WorkspaceMeta): Promise<ServerAccess[]> {
    const rows = await standIns(this.ctx)
      .read(job, 'servers')
      .then(
        (r) => r.servers ?? [],
        () => []
      )
    const previous = this.advertised.get(job.id)
    this.advertised.set(job.id, rows)
    if (JSON.stringify(previous ?? []) !== JSON.stringify(rows)) this.deps.addons?.scopeChanged()
    return rows
  }

  async check(job: WorkspaceMeta, row: AddonRow, tool: string) {
    const refused = new Error('This workspace no longer has access to that server or tool.')
    if (!job.home) {
      if (!this.granted(job, row)) throw refused
      return
    }
    const servers = await this.refresh(job)
    const server = servers.find((s) => s.id === row.id && s.spec === this.binding(row))
    const local = this.deps.addons?.tools(row.id)?.tools.find((t) => t.name === tool)
    const rule = server?.tools.find((t) => t.name === tool && local && t.digest === toolDigest(local))?.rule
    if (!rule || !this.visible(job, row)) throw refused
    return rule
  }

  private eligible(row: AddonRow): boolean {
    return row.workspaceId === null && !this.deps.addons?.workMarks(row.id)?.role && this.safe(row)
  }

  granted(job: WorkspaceMeta, row: AddonRow): boolean {
    if (!this.deps.homeRoute?.ownHost?.() || !job.sector || job.kind !== 'work' || job.home || !this.eligible(row)) return false
    const grant = this.deps.db
      .prepare('SELECT spec_digest FROM work_addon_grants WHERE sector=? AND workspace_id=? AND addon_id=?')
      .get(job.sector, job.id, row.id) as { spec_digest: string } | undefined
    if (!grant) return false
    if (grant.spec_digest === this.binding(row)) return true
    this.secretChanged(row.id)
    return false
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
          ...card, enabled: row.enabled, granted: this.granted(job, row),
          state: row.enabled ? states[row.id]?.state ?? 'starting' : 'off' as const,
          waiting: waiting.get(row.id) ?? 0,
          sharedWith: row.workspaceId ? [] : others.filter(w => card.forWork || this.granted(w, row)).map(w => w.name),
          tools: card.tools.map(t => ({ ...t, effective: t.rule ?? (t.changed ? effectiveRule(this.store, addons, row, t.tool) : null) ?? t.suggested }))
        }
      })
  }

  change(id: string, addonId: string, grant: boolean, by: Caller): void {
    const job = this.job(id, by)
    const { addons, db, registry } = this.deps
    const row = addons?.get(addonId)
    if (grant) {
      if (!row || !this.eligible(row) || addons?.workMarks(row.id)?.forWork || addons?.byName(job.id, row.name)) throw new Error(unavailable)
      db.prepare('INSERT OR REPLACE INTO work_addon_grants(sector,addon_id,granted_at,workspace_id,spec_digest) VALUES(?,?,?,?,?)').run(
        job.sector,
        addonId,
        Date.now(),
        id,
        this.binding(row)
      )
    } else {
      db.prepare('DELETE FROM work_addon_grants WHERE sector=? AND workspace_id=? AND addon_id=?').run(job.sector, id, addonId)
    }
    addons?.scopeChanged()
    for (const key of registry.liveIds?.() ?? []) {
      const session = registry.get(key)
      if (session && (session.workspaceId === id || session.linkFrom?.workspaceId === id) && session.provider !== 'claude')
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
          tools: card.tools.map((t, i) => ({
            name: t.tool,
            digest: toolDigest(tools[i]),
            rule: t.rule ?? (t.changed ? effectiveRule(this.store, addons, row, t.tool) : null) ?? t.suggested
          }))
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
