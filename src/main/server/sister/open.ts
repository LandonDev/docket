import { clampReasoning, CURRENT_CLAUDE_MODELS, modelInfo, resolveModel, supportsContext1m } from '@shared/catalog'
import type { ThreadDefaults } from '@shared/defaults'
import type { SisterExchange, SisterMeter, SisterRuns, SisterView } from '@shared/contract-sister'
import { SISTER_PAGE } from '@shared/contract-sister'
import { COMPACT_COMMAND, isCompactCommand } from '@shared/compactCommand'
import type { AgentEvent, EventRow, SessionMeta, UserTextBy } from '@shared/events'
import { parseSisterPick, SISTER_PICK_SAME, SISTER_TITLE, sisterPickKey, sisterProviderRefusal, type SisterPick } from '@shared/sister'
import { foldExchanges, SisterFolder } from './answers'

/**
 * The sister's lifecycle on her master's computer (docs/agents/sister.md): made at his first question, her model his
 * pick or the master's, following her master through archive, restore and delete, and her answers folded for the
 * window. Nothing here sends to the master or to any thread but her own session. Her context meter is her own
 * session's reading and her Compact her own session's compaction ("Her context"): neither is a send.
 */
export interface SisterRegistry {
  get(id: string): SessionMeta | null
  getProject(projectId: string): { workspaceId?: string | null } | null
  /** His New threads set for a workspace on this host (workspace, else global, else built-in). */
  resolveThreadDefaults(workspaceId: string | null): ThreadDefaults
  sisterOf(id: string): string | null
  create(raw: Record<string, unknown>, internal: { sisterOf: string; eager: false; handoff: false; cwd?: string }): Promise<SessionMeta>
  send(id: string, text: string, opts: { by?: UserTextBy; provider?: SessionMeta['provider']; model?: string; reasoning?: SessionMeta['reasoning'] }): Promise<unknown>
  tune(id: string, patch: { model?: string; context1m?: boolean; fast?: boolean }): Promise<void>
  interrupt(id: string, opts?: { person?: boolean }): Promise<void>
  /** Compact her session in place, as a thread's Compact does (`SessionRegistry.compact`). */
  compact(id: string): Promise<void>
  /** Her harness's context breakdown, as `session.context` reads a thread's. */
  contextUsage(id: string): Promise<unknown>
  /** A row into her own log: the host's word that a compaction it owed her did not start. */
  append(id: string, event: AgentEvent): void
  setArchived(id: string, archived: boolean): Promise<void>
  delete(id: string): Promise<void>
  events(id: string, opts: { beforeSeq?: number; tail?: number }): EventRow[]
  /** Optional interactive worker-pool read for sister exchanges; falls back to `events`. */
  sisterEventsAsync?(id: string, opts: { beforeSeq?: number; maxExchanges?: number }): Promise<{ rows: EventRow[]; hasMore: boolean }>
  /** Preconnect TLS and optionally pre-boot an idle sister harness. */
  preconnectIdle?(sessionId: string, opts?: { boot?: boolean }): boolean
  /** Preconnect TLS before a sister session exists. */
  preconnectSister?(runsOn: { provider: string; model: string }, master: Pick<SessionMeta, 'projectId' | 'workspaceId'>): void
  onMeta(listener: (meta: SessionMeta) => void): () => void
  onRemoved(listener: (ids: string[]) => void): () => void
  onSisterMeta(listener: (meta: SessionMeta) => void): () => void
  onSisterEvent(listener: (row: EventRow) => void): () => void
}

export interface SisterStore {
  sisterFor(masterId: string): string | null
  sistersOf(masterId: string): string[]
  /** Whether a row with this id is still in the table at all (a moved row is; a deleted one is not). */
  rowExists(id: string): boolean
  getSetting(key: string): string | null
  setSetting(key: string, value: string | null): void
}

export interface SisterDeps {
  registry: SisterRegistry
  store: SisterStore
  /** Why no sister may answer for this master here (a withheld sector), or null. */
  withheld?: (master: SessionMeta) => string | null
  now?: () => number
}

/** Compact streaming text delta emitted on delta-capable sockets (~100 B instead of resending the whole exchange). */
export interface SisterDelta {
  id: number
  delta: string
  firstWordAt: number
  /** Expected length of `exchange.answer` before applying `delta` (omitted when `replace` is true). */
  offset?: number
  replace?: true
  /** Full exchange snapshot for legacy sockets that do not consume `sister.delta`. */
  exchange: SisterExchange
}

/** Why a question waits: she is answering one. */
export const SISTER_BUSY = 'She is answering; ask when she is done.'
/** Why a compact is refused before she exists. */
export const SISTER_NOTHING_TO_COMPACT = 'She has nothing to compact yet.'
/** Why a `/compact` with words after it is refused: her compact is the registry's own, which carries none. */
export const SISTER_COMPACT_PLAIN = 'Her Compact takes no instructions.'
/** Why a compact is refused after his Stop: a stopped thread offers none either (lib/threadMenu.ts `canCompact`). */
export const SISTER_STOPPED = 'She was stopped; ask her something first.'

/** Her session's statuses while she is at work, and those at rest where a compact starts now. */
const LIVE = new Set<string>(['starting', 'running', 'waiting', 'queued'])
const COMPACT_AT_REST = new Set<string>(['idle', 'done', 'error'])

/** Why a compaction did not start, in his words: the registry's and the harness's reasons, said plainly. */
export function compactRefusalWords(err: unknown): string {
  const words = err instanceof Error ? err.message : String(err)
  if (words === 'this provider cannot compact') return 'Her model cannot compact.'
  if (words === 'the thread was archived') return 'She was started over.'
  return words
}

/** How many of her rows one legacy sync fold reads at most: a page of exchanges, deltas and all. */
export const SISTER_FOLD_ROWS = 4000
/** Streaming text delta coalesce window (leading-edge): 0 ms on first chunk, smooth ~31 fps after. */
export const SISTER_DELTA_COALESCE_MS = 32
const seenKey = (masterId: string): string => `sister.seen:${masterId}`

/** What she runs on: the model, its effort, the 1M window and fast mode. */
export type SisterRunsOn = { provider: 'claude'; model: string; reasoning: SessionMeta['reasoning'] | null; context1m: boolean; fast: boolean }

/** Whether a Claude model serves fast mode, as the catalog says (drivers/claudeTiers.ts). */
const servesFast = (model: string): boolean => modelInfo('claude', model)?.speedTiers?.includes('fast') ?? false

/**
 * Her model and effort when her master runs where she cannot (a Codex master): the Claude model his New threads set
 * names there, at his effort, if it is one he runs now (`CURRENT_CLAUDE_MODELS`); else the newest of those at its own
 * effort, never the catalog's older default.
 */
export function sisterFallback(d: ThreadDefaults): { model: string; reasoning: SessionMeta['reasoning'] } {
  const his = d.provider === 'claude' && d.model ? resolveModel('claude', d.model) : null
  const named = his?.provider === 'claude' && (CURRENT_CLAUDE_MODELS as readonly string[]).includes(his.model) && modelInfo('claude', his.model) ? his.model : null
  const model = named ?? CURRENT_CLAUDE_MODELS[0]
  const wanted = named ? d.reasoning : (modelInfo('claude', model)?.defaultReasoning ?? 'high')
  return { model, reasoning: clampReasoning('claude', model, wanted) as SessionMeta['reasoning'] }
}

/** Why her pick cannot run here, or null: every option it names must be one her model serves. */
export function sisterPickRefusal(pick: SisterPick): string | null {
  if (pick.same) return null
  const refused = sisterProviderRefusal(resolveModel('claude', pick.model).provider)
  if (refused) return refused
  const info = modelInfo('claude', pick.model)
  if (!info) return 'That model is not on this computer.'
  if (pick.reasoning && info.reasoning.length && !info.reasoning.includes(pick.reasoning as SessionMeta['reasoning'])) return `${info.label} has no ${pick.reasoning} effort.`
  if (pick.context1m && !supportsContext1m('claude', pick.model, info)) return `${info.label} has no 1M window.`
  if (pick.fast && !servesFast(pick.model)) return `${info.label} has no fast mode.`
  return null
}

/**
 * The host's claim on a compact it asked of her session, from the press (or the settle that owed it) to its turn's
 * end. `live`: that turn began. `running`: the registry has the call (her harness may still be booting). `stop`: he
 * pressed Stop before the turn began, and it is stopped the moment it does. `row`: a compaction row of its turn
 * came (a start or an outcome), so her log already holds a row that says how it went; `error`: what failed in its
 * turn when none came.
 */
interface CompactClaim {
  live: boolean
  running?: boolean
  stop?: boolean
  row?: boolean
  error?: string
}

interface CachedSister {
  folder: SisterFolder
  /** Whether older exchanges before what this folder holds exist in SQLite. */
  hasMore: boolean
  /** How many exchanges this cache was seeded to hold (at least SISTER_PAGE). */
  capacity: number
}

interface PendingDelta {
  id: number
  delta: string
  firstWordAt: number
  replace?: true
  timer: ReturnType<typeof setTimeout> | null
  lastSentAt: number
}

export class Sisters {
  private readonly listeners = new Set<(masterId: string, exchange: SisterExchange) => void>()
  private readonly deltaListeners = new Set<(masterId: string, delta: SisterDelta) => void>()
  private readonly runsListeners = new Set<(masterId: string, runs: SisterRuns) => void>()
  private readonly meterListeners = new Set<(masterId: string, meter: SisterMeter) => void>()
  /** Her sessions with a compact waiting for her answer's end: it runs once, then. */
  private readonly wantsCompact = new Set<string>()
  /** Her sessions whose compact the host has asked for and whose turn has not settled (`CompactClaim`). */
  private readonly asked = new Map<string, CompactClaim>()
  /** Each master's meter as last told, so only a change is pushed. */
  private readonly metersTold = new Map<string, string>()
  /** Each master whose sister a window has read, with his model and options as last seen: a change of his is pushed once. */
  private readonly followed = new Map<string, string>()
  /** Incremental folded exchange cache per live sister sessionId: avoids SQLite reads on `view` and streaming pushes. */
  private readonly cache = new Map<string, CachedSister>()
  /** In-flight cold loads per sister sessionId, with live rows queued until the seed finishes. */
  private readonly loading = new Map<string, { promise: Promise<CachedSister>; queued: EventRow[]; masterId: string | null; hadLive: boolean }>()
  /** Coalesced streaming text deltas per masterId (leading edge 0ms, then 32ms). */
  private readonly deltas = new Map<string, PendingDelta>()
  private readonly offs: (() => void)[] = []

  constructor(private readonly deps: SisterDeps) {}

  private readonly titleOf = (id: string): string | null =>
    this.deps.registry.sisterOf(id) ? null : (this.deps.registry.get(id)?.title ?? null)

  /** Follow her masters and hear her rows. Returns the detach. */
  attach(): () => void {
    const { registry, store } = this.deps
    // Her master archived or restored: she follows (a restore brings back the newest).
    this.offs.push(
      registry.onMeta((meta) => {
        if (!meta.isMaster) return
        this.followMaster(meta)
        const live = store.sisterFor(meta.id)
        if (meta.archived && live) void registry.setArchived(live, true).catch(() => {})
        if (!meta.archived && !live) {
          const newest = store.sistersOf(meta.id)[0]
          if (newest && this.followedArchive.delete(newest)) void registry.setArchived(newest, false).catch(() => {})
        }
        if (meta.archived && live) this.followedArchive.add(live)
      })
    )
    // Her master gone: deleted, she is deleted; moved to another computer, she is archived here with her answers.
    this.offs.push(
      registry.onRemoved((ids) => {
        for (const id of ids) {
          this.evictSession(id)
          if (registry.sisterOf(id)) continue
          for (const sister of store.sistersOf(id)) {
            this.evictSession(sister)
            if (store.rowExists(id)) void registry.setArchived(sister, true).catch(() => {})
            else void registry.delete(sister).catch(() => {})
          }
        }
      })
    )
    this.offs.push(registry.onSisterEvent((row) => this.onEvent(row)))
    this.offs.push(registry.onSisterMeta((meta) => this.onMeta(meta)))
    return () => {
      for (const off of this.offs.splice(0)) off()
      for (const d of this.deltas.values()) if (d.timer) clearTimeout(d.timer)
      this.deltas.clear()
      this.cache.clear()
      this.loading.clear()
      this.wantsCompact.clear()
      this.asked.clear()
      this.metersTold.clear()
    }
  }
  /** Sisters archived because their master was: a restore of the master restores only these. */
  private readonly followedArchive = new Set<string>()

  private evictSession(sessionId: string): void {
    const masterId = this.deps.registry.sisterOf(sessionId)
    this.cache.delete(sessionId)
    this.loading.delete(sessionId)
    this.wantsCompact.delete(sessionId)
    // A compact in flight for her goes with her, quietly: its refusal is no failure to say.
    const claim = this.asked.get(sessionId)
    if (claim) claim.stop = true
    this.asked.delete(sessionId)
    if (masterId) {
      this.clearDelta(masterId)
      this.metersTold.delete(masterId)
    }
  }

  /** Her newest exchange moved (milestone, or fallback for delta-unaware sockets): heard by the server. */
  onChange(listener: (masterId: string, exchange: SisterExchange) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Her streaming answer text moved by a delta: delta-capable sockets receive `sister.delta`, others `sister`. */
  onDelta(listener: (masterId: string, delta: SisterDelta) => void): () => void {
    this.deltaListeners.add(listener)
    return () => this.deltaListeners.delete(listener)
  }

  /** What she runs on moved: his pick, or the master's model while she follows him. */
  onRuns(listener: (masterId: string, runs: SisterRuns) => void): () => void {
    this.runsListeners.add(listener)
    return () => this.runsListeners.delete(listener)
  }

  /** Her context level, her Compact or her compacting moved. */
  onMeter(listener: (masterId: string, meter: SisterMeter) => void): () => void {
    this.meterListeners.add(listener)
    return () => this.meterListeners.delete(listener)
  }

  /**
   * Her meter (docs/agents/sister.md "Her context"): the level her session's harness last reported
   * (`SessionMeta.context`, never a guess), whether it compacts, when it last did, and the Compact on offer by her
   * session's state, one at a time.
   */
  meter(masterId: string): SisterMeter {
    const id = this.deps.store.sisterFor(masterId)
    const her = id ? this.deps.registry.get(id) : null
    if (!id || !her) return { usage: null, compact: null, compacting: false, compactedAt: null }
    const folder = this.cache.get(id)?.folder
    const compacting = this.asked.has(id) || (folder?.compacting ?? false)
    const compact = compacting ? null : this.wantsCompact.has(id) ? 'queued' : LIVE.has(her.status) ? 'queue' : COMPACT_AT_REST.has(her.status) ? 'now' : null
    return {
      usage: her.context ? { used: her.context.tokens, window: her.context.window } : null,
      compact,
      compacting,
      compactedAt: folder?.compactedAt ?? null
    }
  }

  /** Her meter for a view, kept as the mark a later change is weighed against. */
  private told(masterId: string): SisterMeter {
    const meter = this.meter(masterId)
    this.metersTold.set(masterId, JSON.stringify(meter))
    return meter
  }

  /** Tell her meter where it moved since it was last told. */
  private tellMeter(masterId: string): void {
    const meter = this.meter(masterId)
    const key = JSON.stringify(meter)
    if (this.metersTold.get(masterId) === key) return
    this.metersTold.set(masterId, key)
    for (const l of this.meterListeners) l(masterId, meter)
  }

  private tellRuns(masterId: string, runs: SisterRuns): void {
    for (const l of this.runsListeners) l(masterId, runs)
  }

  private tellExchange(masterId: string, exchange: SisterExchange): void {
    for (const l of this.listeners) l(masterId, exchange)
  }

  private tellDelta(masterId: string, delta: SisterDelta): void {
    if (this.deltaListeners.size > 0) {
      for (const l of this.deltaListeners) l(masterId, delta)
    } else {
      // Backwards compatibility for callers/tests wired only to `onChange`.
      this.tellExchange(masterId, delta.exchange)
    }
  }

  private clearDelta(masterId: string): void {
    const d = this.deltas.get(masterId)
    if (!d) return
    if (d.timer) clearTimeout(d.timer)
    this.deltas.delete(masterId)
  }

  private flushDelta(masterId: string, sessionId: string): void {
    const d = this.deltas.get(masterId)
    if (!d) return
    if (d.timer) clearTimeout(d.timer)
    this.deltas.delete(masterId)
    if (!d.delta) return
    const cached = this.cache.get(sessionId)
    const exchange = cached?.folder.newest()
    if (!exchange || exchange.id !== d.id) return
    const offset = d.replace ? undefined : Math.max(0, exchange.answer.length - d.delta.length)
    this.tellDelta(masterId, { id: d.id, delta: d.delta, firstWordAt: d.firstWordAt, ...(offset !== undefined ? { offset } : {}), ...(d.replace ? { replace: true } : {}), exchange })
  }

  /** Leading+trailing delta throttle: emits immediately after a quiet pause (`>= SISTER_DELTA_COALESCE_MS`),
   *  otherwise coalesces into one delta at the end of the current window. */
  private emitOrBatchDelta(masterId: string, sessionId: string, part: { id: number; delta: string; firstWordAt: number; replace?: true }): void {
    const now = this.deps.now ? this.deps.now() : Date.now()
    const existing = this.deltas.get(masterId)
    if (existing && existing.id === part.id) {
      const elapsed = now - existing.lastSentAt
      if (elapsed >= SISTER_DELTA_COALESCE_MS && !existing.timer && !existing.delta) {
        const exchange = this.cache.get(sessionId)?.folder.newest()
        if (exchange && exchange.id === part.id) {
          existing.lastSentAt = now
          const offset = part.replace ? undefined : Math.max(0, exchange.answer.length - part.delta.length)
          this.tellDelta(masterId, { id: part.id, delta: part.delta, firstWordAt: part.firstWordAt, ...(offset !== undefined ? { offset } : {}), ...(part.replace ? { replace: true } : {}), exchange })
        }
        return
      }
      if (part.replace) {
        existing.delta = part.delta
        existing.replace = true
      } else {
        existing.delta += part.delta
      }
      if (!existing.timer) {
        const wait = Math.max(1, SISTER_DELTA_COALESCE_MS - elapsed)
        existing.timer = setTimeout(() => {
          existing.timer = null
          const out = existing.delta
          const rep = existing.replace
          existing.delta = ''
          delete existing.replace
          existing.lastSentAt = this.deps.now ? this.deps.now() : Date.now()
          if (!out) return
          const exchange = this.cache.get(sessionId)?.folder.newest()
          if (exchange && exchange.id === existing.id) {
            const offset = rep ? undefined : Math.max(0, exchange.answer.length - out.length)
            this.tellDelta(masterId, { id: existing.id, delta: out, firstWordAt: existing.firstWordAt, ...(offset !== undefined ? { offset } : {}), ...(rep ? { replace: true } : {}), exchange })
          }
        }, wait)
      }
      return
    }
    if (existing) this.flushDelta(masterId, sessionId)
    // Leading edge: emit at once and record timestamp so rapid follow-ups batch cleanly for SISTER_DELTA_COALESCE_MS.
    const exchange = this.cache.get(sessionId)?.folder.newest()
    if (exchange && exchange.id === part.id) {
      const offset = part.replace ? undefined : Math.max(0, exchange.answer.length - part.delta.length)
      this.tellDelta(masterId, { id: part.id, delta: part.delta, firstWordAt: part.firstWordAt, ...(offset !== undefined ? { offset } : {}), ...(part.replace ? { replace: true } : {}), exchange })
    }
    this.deltas.set(masterId, { id: part.id, delta: '', firstWordAt: part.firstWordAt, timer: null, lastSentAt: now })
  }

  private onEvent(row: EventRow): void {
    const masterId = this.deps.registry.sisterOf(row.sessionId)
    if (!masterId) return
    const inflight = this.loading.get(row.sessionId)
    const cached = this.cache.get(row.sessionId)
    // What the turn of a compact the host asked for said of itself: its outcome, or what failed in it.
    const claimed = this.asked.get(row.sessionId)
    if (claimed) {
      if (row.event.type === 'compaction') claimed.row = true
      else if (row.event.type === 'error' && !row.event.stopped) claimed.error = row.event.message
    }
    if (inflight) {
      // Queue into any in-flight reload (including a larger-page reload while `cached` still serves) so no row is lost.
      inflight.queued.push(row)
      inflight.masterId = masterId
      // When uncached, no live push fires below: mark so `ensureLoaded` notifies watching sockets once seeded.
      if (!cached) inflight.hadLive = true
    }
    if (cached) {
      const res = cached.folder.feed(row)
      if (res.kind === 'none') return
      if (res.kind === 'delta') {
        this.emitOrBatchDelta(masterId, row.sessionId, res)
        return
      }
      // Milestone (user-text, tool-call, tool-result, first word, turn-complete, status, error): push immediately (0ms).
      this.clearDelta(masterId)
      const newest = cached.folder.newest()
      if (newest) this.tellExchange(masterId, newest)
      if (row.event.type === 'compaction') {
        // Its outcome ends the host's claim on the compact it asked for, at once when her turn has settled already,
        // else when it does (`settleCompact`), so no Compact is offered in between.
        const claim = this.asked.get(row.sessionId)
        if (claim && row.event.phase !== 'start') {
          if (LIVE.has(this.deps.registry.get(row.sessionId)?.status ?? 'idle')) claim.live = true
          else this.asked.delete(row.sessionId)
        }
        this.tellMeter(masterId)
      }
      return
    }
    if (inflight) return
    // Brand-new sister starting at seq 1: seed RAM cache immediately with ZERO SQLite reads.
    if (row.seq === 1) {
      const folder = new SisterFolder(this.titleOf)
      const entry: CachedSister = { folder, hasMore: false, capacity: SISTER_PAGE }
      this.cache.set(row.sessionId, entry)
      const res = folder.feed(row)
      if (res.kind === 'milestone') {
        const newest = folder.newest()
        if (newest) this.tellExchange(masterId, newest)
      }
      return
    }
    // Existing sister after a server restart that got an event before any `sister.get`: load async, then emit inside `ensureLoaded`.
    void this.ensureLoaded(row.sessionId, SISTER_PAGE, masterId, row)
  }

  private onMeta(meta: SessionMeta): void {
    const masterId = this.deps.registry.sisterOf(meta.id)
    if (!masterId) return
    if (meta.archived) {
      this.evictSession(meta.id)
      return
    }
    const cached = this.cache.get(meta.id)
    if (cached?.folder.setLive(meta.status)) {
      this.clearDelta(masterId)
      const newest = cached.folder.newest()
      if (newest) this.tellExchange(masterId, newest)
    }
    this.settleCompact(masterId, meta)
    this.tellMeter(masterId)
  }

  /**
   * Her row moved: the turn of a compact the host asked for began or settled, and a compact that waited for her
   * answer's end goes now, once (the wait is taken before it runs). His Stop drops it with the answer (`stop`: a
   * stopped Claude turn settles idle, so the drop is at his press); a start that fails is said in her own log, since
   * no call waits for it.
   */
  private settleCompact(masterId: string, meta: SessionMeta): void {
    const live = LIVE.has(meta.status)
    const claim = this.asked.get(meta.id)
    if (claim && live) {
      claim.live = true
      // He pressed Stop while her harness was still starting for it: stopped now that there is a turn to stop.
      if (claim.stop) {
        claim.stop = false
        // A tick later: the registry is still in its own pass over the row that began the turn. Not as a second
        // press of his (the registry reads one soon after the first as its echo): the turn is interrupted outright.
        // Only that turn: once the claim is gone it has settled, and what runs then is not this Stop's.
        setTimeout(() => {
          if (this.asked.get(meta.id) === claim) void this.deps.registry.interrupt(meta.id).catch(() => {})
        }, 0)
      }
    } else if (claim?.live) {
      this.asked.delete(meta.id)
      // Its turn failed with no compaction row at all: her log says why, as for one that could not start. With a
      // row (a start the fold closes as failed with this error, or an outcome) her log has said it already.
      if (!claim.row && claim.error) this.sayCompactFailed(meta.id, claim.error)
    }
    if (live || !this.wantsCompact.delete(meta.id) || !COMPACT_AT_REST.has(meta.status)) return
    // Claimed in this pass, so a question that arrives first waits; run after the registry has settled her turn.
    const owed: CompactClaim = { live: false }
    this.asked.set(meta.id, owed)
    setTimeout(() => {
      // His Stop, Start over or her master's going took the claim back in between: nothing runs, nothing is said.
      if (this.asked.get(meta.id) !== owed) return
      void this.runCompact(masterId, meta.id).catch((err: unknown) => {
        // He pressed Stop while her harness started for it: stopped, as he asked, and no failure of hers to say.
        if (!owed.stop) this.sayCompactFailed(meta.id, compactRefusalWords(err), true)
      })
    }, 0)
  }

  /** A compact no call waits on did not happen: her own log says why, a tick later (never inside the registry's own
   *  pass over her row), and her page shows the row. */
  private sayCompactFailed(id: string, error: string, now = false): void {
    const say = (): void => {
      try {
        const her = this.deps.registry.get(id)
        if (her && !her.archived) this.deps.registry.append(id, { type: 'compaction', phase: 'failed', trigger: 'manual', error })
      } catch {
        // Her session went with its master: nothing left to tell.
      }
    }
    if (now) say()
    else setTimeout(say, 0)
  }

  /** Compact her session now. The claim stands until its turn settles or its outcome lands; a refusal lets it go. */
  private async runCompact(masterId: string, id: string): Promise<void> {
    // The claim the settle made for it is this one: what his Stop marks on it is read where it was made.
    const claim: CompactClaim = this.asked.get(id) ?? { live: false }
    claim.running = true
    this.asked.set(id, claim)
    this.tellMeter(masterId)
    try {
      const her = this.deps.registry.get(id)
      if (!her || her.archived) throw new Error('the thread was archived')
      await this.deps.registry.compact(id)
    } catch (err) {
      if (this.asked.get(id) === claim) this.asked.delete(id)
      this.tellMeter(masterId)
      // He stopped it, or started her over, while her harness started for it: that is what he asked, no failure.
      if (claim.stop) return
      throw err
    }
    // The registry took it as one already running or answered with no turn: nothing of this claim is left to settle.
    if (this.asked.get(id) === claim && !claim.live && !LIVE.has(this.deps.registry.get(id)?.status ?? 'idle')) {
      this.asked.delete(id)
      this.tellMeter(masterId)
    }
  }

  /**
   * His Compact of her (`sister.compact`): now while she is at rest, once her answer ends while she answers, and
   * `cancel` takes a waiting one back. One at a time: a press while one runs or waits is that one. It compacts her
   * own session and nothing else: no send, no read, no file.
   */
  async compact(masterId: string, cancel = false): Promise<void> {
    const got = this.masterOrRefusal(masterId)
    if ('refusal' in got) throw new Error(got.refusal)
    const id = this.deps.store.sisterFor(masterId)
    const her = id ? this.deps.registry.get(id) : null
    if (!id || !her) throw new Error(SISTER_NOTHING_TO_COMPACT)
    if (cancel) {
      if (this.wantsCompact.delete(id)) this.tellMeter(masterId)
      return
    }
    if (this.asked.has(id) || this.wantsCompact.has(id) || this.cache.get(id)?.folder.compacting) return
    if (LIVE.has(her.status)) {
      this.wantsCompact.add(id)
      this.tellMeter(masterId)
      return
    }
    if (!COMPACT_AT_REST.has(her.status)) throw new Error(SISTER_STOPPED)
    await this.runCompact(masterId, id).catch((err: unknown) => {
      throw new Error(compactRefusalWords(err))
    })
  }

  /** Her harness's context breakdown for the meter's popover (`sister.context`): null before she exists. */
  async context(masterId: string): Promise<unknown> {
    const id = this.deps.store.sisterFor(masterId)
    return id ? this.deps.registry.contextUsage(id) : null
  }

  /** A master's model and its options, as one key: his row moving any other way is not hers. */
  private static masterKey(meta: SessionMeta): string {
    return JSON.stringify([meta.provider, meta.model, meta.reasoning ?? null, !!meta.context1m, !!meta.fast])
  }

  /** A master's row moved: while she follows him, a change of his model or its options is hers too. Only masters
   *  whose sister a window has read are weighed, and the pick is read only when his model or its options moved. */
  private followMaster(meta: SessionMeta): void {
    const was = this.followed.get(meta.id)
    if (was === undefined) return
    const key = Sisters.masterKey(meta)
    if (was === key) return
    this.followed.set(meta.id, key)
    const pick = this.pick(meta.id)
    if (pick.same) this.tellRuns(meta.id, { pick, runsOn: this.runsOn(meta, pick) })
  }

  private async ensureLoaded(sessionId: string, minExchanges: number, masterId: string | null = null, initialRow?: EventRow): Promise<CachedSister> {
    const hit = this.cache.get(sessionId)
    if (hit && (!hit.hasMore || hit.folder.count >= minExchanges)) return hit
    const existing = this.loading.get(sessionId)
    if (existing) {
      if (initialRow) {
        existing.queued.push(initialRow)
        if (!hit) existing.hadLive = true
        if (masterId) existing.masterId = masterId
      }
      return existing.promise
    }
    const capacity = Math.max(SISTER_PAGE, minExchanges)
    const state: { promise: Promise<CachedSister>; queued: EventRow[]; masterId: string | null; hadLive: boolean } = {
      promise: Promise.resolve() as unknown as Promise<CachedSister>,
      queued: initialRow ? [initialRow] : [],
      masterId,
      hadLive: Boolean(initialRow)
    }
    const load = (async (): Promise<CachedSister> => {
      const { registry } = this.deps
      let rows: EventRow[]
      let hasMore: boolean
      if (registry.sisterEventsAsync) {
        const res = await registry.sisterEventsAsync(sessionId, { maxExchanges: capacity })
        rows = res.rows
        hasMore = res.hasMore
      } else {
        rows = registry.events(sessionId, { tail: SISTER_FOLD_ROWS })
        const folded = foldExchanges(rows, registry.get(sessionId)?.status ?? null, this.titleOf)
        const first = folded[0]
        hasMore = first !== undefined && first.id > 1 && registry.events(sessionId, { beforeSeq: first.id, tail: 1 }).length > 0
      }
      const folder = new SisterFolder(this.titleOf)
      for (const r of rows) folder.feed(r)
      for (const r of state.queued) folder.feed(r)
      folder.setLive(registry.get(sessionId)?.status ?? null)
      const entry: CachedSister = { folder, hasMore, capacity }
      // Only install into cache (and emit deferred live rows) if the session wasn't evicted/archived while loading.
      const stillCurrent = this.loading.get(sessionId) === state
      const meta = registry.get(sessionId)
      if (stillCurrent && meta && !meta.archived) {
        this.cache.set(sessionId, entry)
        if (state.hadLive && state.masterId) {
          const newest = folder.newest()
          if (newest) this.tellExchange(state.masterId, newest)
        }
      }
      return entry
    })()
    state.promise = load
    this.loading.set(sessionId, state)
    try {
      return await load
    } finally {
      if (this.loading.get(sessionId) === state) this.loading.delete(sessionId)
    }
  }

  private foldSync(sessionId: string, before?: number): SisterExchange[] {
    const { registry } = this.deps
    const rows = registry.events(sessionId, { ...(before !== undefined ? { beforeSeq: before } : {}), tail: SISTER_FOLD_ROWS })
    // An answer drawn from the `<batch-now>` lead alone read nothing by a tool: it has no reads, and the window says only how long she worked.
    return foldExchanges(rows, registry.get(sessionId)?.status ?? null, this.titleOf)
  }

  /** The master as a master, or why it has no sister here. */
  private masterOrRefusal(masterId: string): { master: SessionMeta } | { refusal: string } {
    const master = this.deps.registry.sisterOf(masterId) ? null : this.deps.registry.get(masterId)
    if (!master) return { refusal: 'This master is not on this computer.' }
    if (!master.isMaster || master.parentId) return { refusal: 'Only a master thread has a sister.' }
    const withheld = this.deps.withheld?.(master)
    if (withheld) return { refusal: withheld }
    return { master }
  }

  pick(masterId: string): SisterPick {
    return parseSisterPick(this.deps.store.getSetting(sisterPickKey(masterId)))
  }

  /** The master's workspace: its project's, else its own, as `SessionRegistry.create` reads it. */
  private workspaceOf(master: SessionMeta): string | null {
    return (master.projectId ? this.deps.registry.getProject(master.projectId)?.workspaceId : null) ?? master.workspaceId ?? null
  }

  /** What she runs on: his pick, else the master's model and options, else (a master on a harness she cannot use)
   *  his New threads Claude model if he runs it now, else the newest current Claude model (`sisterFallback`). The 1M window
   *  and fast mode run only where her model serves them. */
  runsOn(master: SessionMeta, pick: SisterPick = this.pick(master.id)): SisterRunsOn {
    const fallback = () => sisterFallback(this.deps.registry.resolveThreadDefaults(this.workspaceOf(master)))
    const served = (model: string, reasoning: SessionMeta['reasoning'] | null, context1m: boolean | undefined, fast: boolean | undefined): SisterRunsOn => ({
      provider: 'claude',
      model,
      reasoning,
      context1m: !!context1m && supportsContext1m('claude', model),
      fast: !!fast && servesFast(model)
    })
    if (!pick.same) return served(pick.model, (pick.reasoning as SessionMeta['reasoning']) ?? master.reasoning ?? fallback().reasoning, pick.context1m, pick.fast)
    if (!sisterProviderRefusal(master.provider)) return served(master.model, master.reasoning ?? null, master.context1m, master.fast)
    const { model, reasoning } = fallback()
    return served(model, reasoning, false, false)
  }

  /** Synchronous view (kept for tests and sync callers); reads from RAM cache when warm. */
  view(masterId: string, before?: number, limit = SISTER_PAGE): SisterView {
    const got = this.masterOrRefusal(masterId)
    const pick = this.pick(masterId)
    const id = this.deps.store.sisterFor(masterId)
    if ('master' in got) this.followed.set(masterId, Sisters.masterKey(got.master))
    const runsOn = 'master' in got ? this.runsOn(got.master, pick) : { provider: 'claude', model: '', reasoning: null, context1m: false, fast: false }
    let page: SisterExchange[]
    let more: boolean
    if (!id) {
      page = []
      more = false
    } else if (before === undefined) {
      const hit = this.cache.get(id)
      if (hit && (!hit.hasMore || hit.folder.count >= limit)) {
        const all = hit.folder.exchanges()
        page = all.slice(-limit)
        more = hit.hasMore || all.length > page.length
      } else {
        const exchanges = this.foldSync(id)
        page = exchanges.slice(-limit)
        more = exchanges.length > page.length || (page[0] !== undefined && page[0].id > 1 && this.deps.registry.events(id, { beforeSeq: page[0].id, tail: 1 }).length > 0)
      }
    } else {
      const exchanges = this.foldSync(id, before)
      page = exchanges.slice(-limit)
      more = exchanges.length > page.length || (page[0] !== undefined && page[0].id > 1 && this.deps.registry.events(id, { beforeSeq: page[0].id, tail: 1 }).length > 0)
    }
    return {
      masterId,
      exists: !!id,
      refusal: 'refusal' in got ? got.refusal : null,
      pick,
      runsOn,
      exchanges: page,
      more,
      seenTo: Number(this.deps.store.getSetting(seenKey(masterId)) ?? 0) || 0,
      meter: this.told(masterId)
    }
  }

  /** Async view for `sister.get`: answers from RAM in <0.1ms when warm, else reads via interactive worker pool.
   *  With `opts.warm`, preconnects TLS and pre-boots her existing idle harness so the next question skips CLI boot. */
  async viewAsync(masterId: string, before?: number, limit = SISTER_PAGE, opts?: { warm?: boolean }): Promise<SisterView> {
    const got = this.masterOrRefusal(masterId)
    const pick = this.pick(masterId)
    const id = this.deps.store.sisterFor(masterId)
    if ('master' in got) this.followed.set(masterId, Sisters.masterKey(got.master))
    const runsOn = 'master' in got ? this.runsOn(got.master, pick) : { provider: 'claude', model: '', reasoning: null, context1m: false, fast: false }

    if (opts?.warm && 'master' in got) {
      if (id) {
        const her = this.deps.registry.get(id)
        if (her && (her.status === 'idle' || her.status === 'done')) {
          const needsTune = her.model !== runsOn.model || !!her.context1m !== runsOn.context1m || !!her.fast !== runsOn.fast
          if (needsTune) {
            void this.deps.registry
              .tune(id, {
                ...(her.model !== runsOn.model ? { model: runsOn.model } : {}),
                context1m: runsOn.context1m,
                fast: runsOn.fast
              })
              .then(() => {
                const cur = this.deps.registry.get(id)
                if (cur && (cur.status === 'idle' || cur.status === 'done')) this.deps.registry.preconnectIdle?.(id, { boot: true })
              })
              .catch(() => {})
          } else {
            try {
              this.deps.registry.preconnectIdle?.(id, { boot: true })
            } catch {
              // Best-effort warm; never fails `sister.get`.
            }
          }
        }
      } else {
        this.deps.registry.preconnectSister?.(runsOn, got.master)
      }
    }

    let page: SisterExchange[]
    let more: boolean
    if (!id) {
      page = []
      more = false
    } else if (before === undefined) {
      const entry = await this.ensureLoaded(id, limit, masterId)
      const all = entry.folder.exchanges()
      page = all.slice(-limit)
      more = entry.hasMore || all.length > page.length
    } else if (this.deps.registry.sisterEventsAsync) {
      const res = await this.deps.registry.sisterEventsAsync(id, { beforeSeq: before, maxExchanges: limit })
      const exchanges = foldExchanges(res.rows, this.deps.registry.get(id)?.status ?? null, this.titleOf)
      page = exchanges.slice(-limit)
      more = res.hasMore || exchanges.length > page.length
    } else {
      const exchanges = this.foldSync(id, before)
      page = exchanges.slice(-limit)
      more = exchanges.length > page.length || (page[0] !== undefined && page[0].id > 1 && this.deps.registry.events(id, { beforeSeq: page[0].id, tail: 1 }).length > 0)
    }

    return {
      masterId,
      exists: !!id,
      refusal: 'refusal' in got ? got.refusal : null,
      pick,
      runsOn,
      exchanges: page,
      more,
      seenTo: Number(this.deps.store.getSetting(seenKey(masterId)) ?? 0) || 0,
      meter: this.told(masterId)
    }
  }

  /** His question. Makes her at the first; sends nothing anywhere but her own session. */
  async open(masterId: string, text: string, by: UserTextBy): Promise<void> {
    const got = this.masterOrRefusal(masterId)
    if ('refusal' in got) throw new Error(got.refusal)
    const { master } = got
    const runsOn = this.runsOn(master)
    let id = this.deps.store.sisterFor(masterId)
    // One question at a time: a second one sent into her live turn would steer it. The window holds it as "Next".
    const status = id ? this.deps.registry.get(id)?.status : null
    // A /compact typed as a question is the command, as in a thread's field: never a question she answers. Words
    // after it would be dropped unread, so they are refused and nothing compacts.
    if (isCompactCommand(text)) {
      if (text.trim() !== COMPACT_COMMAND) throw new Error(SISTER_COMPACT_PLAIN)
      return this.compact(masterId)
    }
    // A compact the host has asked for holds her too, from the press: she takes one thing at a time.
    if (status === 'starting' || status === 'running' || status === 'waiting' || status === 'queued' || (id && this.asked.has(id))) throw new Error(SISTER_BUSY)
    if (!id) {
      const made = await this.deps.registry.create(
        {
          title: SISTER_TITLE,
          threadType: 'chat',
          agentType: 'explorer',
          provider: runsOn.provider,
          model: runsOn.model,
          ...(runsOn.reasoning ? { reasoning: runsOn.reasoning } : {}),
          context1m: runsOn.context1m,
          projectId: master.projectId ?? null,
          ...(master.projectId ? {} : { workspaceId: master.workspaceId ?? null })
        },
        { sisterOf: masterId, eager: false, handoff: false, cwd: master.cwd }
      )
      id = made.id
    }
    // The window and the speed change only by a tune (a new row starts slow); the model rides it too, so the 1M
    // window is weighed against the model she moves to. Her effort rides the send. Nothing moved, nothing reboots.
    const her = this.deps.registry.get(id)
    const needsTune = !her || her.model !== runsOn.model || !!her.context1m !== runsOn.context1m || !!her.fast !== runsOn.fast
    if (needsTune) {
      await this.deps.registry.tune(id, {
        ...(her && her.model !== runsOn.model ? { model: runsOn.model } : {}),
        context1m: runsOn.context1m,
        fast: runsOn.fast
      })
    }
    await this.deps.registry.send(id, text, { by, provider: runsOn.provider, model: runsOn.model, ...(runsOn.reasoning ? { reasoning: runsOn.reasoning } : {}) })
  }

  setPick(masterId: string, pick: SisterPick): void {
    const refused = sisterPickRefusal(pick)
    if (refused) throw new Error(refused)
    this.deps.store.setSetting(sisterPickKey(masterId), pick.same ? null : JSON.stringify(pick))
    const got = this.masterOrRefusal(masterId)
    if (!('master' in got)) return
    this.followed.set(masterId, Sisters.masterKey(got.master))
    this.tellRuns(masterId, { pick, runsOn: this.runsOn(got.master, pick) })
  }

  async stop(masterId: string): Promise<void> {
    const id = this.deps.store.sisterFor(masterId)
    if (!id) return
    // His Stop drops a compact that waited for this answer, and one the host has claimed but not yet started: a
    // stopped Claude turn settles as idle, so the settle alone could not tell his Stop from her answer's end.
    const waited = this.wantsCompact.delete(id)
    const claim = this.asked.get(id)
    // One the registry already has (her harness is starting for it) cannot be taken back: it is stopped as its turn
    // begins (`settleCompact`), and the claim stands until then so no other compact or question slips in.
    if (claim && !claim.live && claim.running) claim.stop = true
    const dropped = !!claim && !claim.live && !claim.running && this.asked.delete(id)
    if (waited || dropped) this.tellMeter(masterId)
    await this.deps.registry.interrupt(id, { person: true })
  }

  /** Start over: her session goes to the archive; his next question makes a new one. */
  async startOver(masterId: string): Promise<void> {
    const id = this.deps.store.sisterFor(masterId)
    if (id) {
      this.evictSession(id)
      await this.deps.registry.setArchived(id, true)
    }
  }

  /** Undo of Start over: her newest archived session comes back, unless a newer one has taken her place. No list holds an archived sister, so this is the one way back. */
  async restore(masterId: string): Promise<void> {
    if (this.deps.store.sisterFor(masterId)) throw new Error('She has newer answers now; the earlier ones stay in the archive.')
    const newest = this.deps.store.sistersOf(masterId)[0]
    if (!newest) throw new Error('There is nothing to bring back.')
    this.evictSession(newest)
    await this.deps.registry.setArchived(newest, false)
  }

  seen(masterId: string, to: number): void {
    const was = Number(this.deps.store.getSetting(seenKey(masterId)) ?? 0) || 0
    if (to > was) this.deps.store.setSetting(seenKey(masterId), String(to))
  }
}

export { SISTER_PICK_SAME }
