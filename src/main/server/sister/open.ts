import { clampReasoning, CURRENT_CLAUDE_MODELS, modelInfo, resolveModel, supportsContext1m } from '@shared/catalog'
import type { ThreadDefaults } from '@shared/defaults'
import type { SisterExchange, SisterRuns, SisterView } from '@shared/contract-sister'
import { SISTER_PAGE } from '@shared/contract-sister'
import type { EventRow, SessionMeta, UserTextBy } from '@shared/events'
import { parseSisterPick, SISTER_PICK_SAME, SISTER_TITLE, sisterPickKey, sisterProviderRefusal, type SisterPick } from '@shared/sister'
import { foldExchanges } from './answers'

/**
 * The sister's lifecycle on her master's computer (docs/agents/sister.md): made at his first question, her model his
 * pick or the master's, following her master through archive, restore and delete, and her answers folded for the
 * window. Nothing here sends to the master or to any thread but her own session.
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
  setArchived(id: string, archived: boolean): Promise<void>
  delete(id: string): Promise<void>
  events(id: string, opts: { beforeSeq?: number; tail?: number }): EventRow[]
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

/** Why a question waits: she is answering one. */
export const SISTER_BUSY = 'She is answering; ask when she is done.'

/** How many of her rows one fold reads at most: a page of exchanges, deltas and all. */
export const SISTER_FOLD_ROWS = 4000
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

export class Sisters {
  private readonly listeners = new Set<(masterId: string, exchange: SisterExchange) => void>()
  private readonly runsListeners = new Set<(masterId: string, runs: SisterRuns) => void>()
  /** Each master whose sister a window has read, with his model and options as last seen: a change of his is pushed once. */
  private readonly followed = new Map<string, string>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly offs: (() => void)[] = []

  constructor(private readonly deps: SisterDeps) {}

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
          if (registry.sisterOf(id)) continue
          for (const sister of store.sistersOf(id)) {
            if (store.rowExists(id)) void registry.setArchived(sister, true).catch(() => {})
            else void registry.delete(sister).catch(() => {})
          }
        }
      })
    )
    const heard = (sessionId: string): void => {
      const masterId = registry.sisterOf(sessionId)
      if (masterId) this.schedule(masterId, sessionId)
    }
    this.offs.push(registry.onSisterEvent((row) => heard(row.sessionId)))
    this.offs.push(registry.onSisterMeta((meta) => heard(meta.id)))
    return () => {
      for (const off of this.offs.splice(0)) off()
      for (const t of this.timers.values()) clearTimeout(t)
      this.timers.clear()
    }
  }
  /** Sisters archived because their master was: a restore of the master restores only these. */
  private readonly followedArchive = new Set<string>()

  /** Her newest exchange moved: heard by the server, which pushes it to the sockets that asked. */
  onChange(listener: (masterId: string, exchange: SisterExchange) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** What she runs on moved: his pick, or the master's model while she follows him. */
  onRuns(listener: (masterId: string, runs: SisterRuns) => void): () => void {
    this.runsListeners.add(listener)
    return () => this.runsListeners.delete(listener)
  }

  private tellRuns(masterId: string, runs: SisterRuns): void {
    for (const l of this.runsListeners) l(masterId, runs)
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

  /** Coalesced: a stream of deltas folds once per 120 ms. */
  private schedule(masterId: string, sessionId: string): void {
    if (this.timers.has(masterId)) return
    this.timers.set(
      masterId,
      setTimeout(() => {
        this.timers.delete(masterId)
        const exchanges = this.fold(sessionId)
        const newest = exchanges[exchanges.length - 1]
        if (newest) for (const l of this.listeners) l(masterId, newest)
      }, 120)
    )
  }

  private fold(sessionId: string, before?: number): SisterExchange[] {
    const { registry } = this.deps
    const rows = registry.events(sessionId, { ...(before !== undefined ? { beforeSeq: before } : {}), tail: SISTER_FOLD_ROWS })
    // An answer drawn from the `<batch-now>` lead alone read nothing by a tool: it has no reads, and the window says only how long she worked.
    return foldExchanges(rows, registry.get(sessionId)?.status ?? null, (id) => (registry.sisterOf(id) ? null : (registry.get(id)?.title ?? null)))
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

  view(masterId: string, before?: number, limit = SISTER_PAGE): SisterView {
    const got = this.masterOrRefusal(masterId)
    const pick = this.pick(masterId)
    const id = this.deps.store.sisterFor(masterId)
    const exchanges = id ? this.fold(id, before) : []
    const page = exchanges.slice(-limit)
    if ('master' in got) this.followed.set(masterId, Sisters.masterKey(got.master))
    const runsOn = 'master' in got ? this.runsOn(got.master, pick) : { provider: 'claude', model: '', reasoning: null, context1m: false, fast: false }
    return {
      masterId,
      exists: !!id,
      refusal: 'refusal' in got ? got.refusal : null,
      pick,
      runsOn,
      exchanges: page,
      more: exchanges.length > page.length || (page[0] !== undefined && page[0].id > 1 && !!id && this.deps.registry.events(id, { beforeSeq: page[0].id, tail: 1 }).length > 0),
      seenTo: Number(this.deps.store.getSetting(seenKey(masterId)) ?? 0) || 0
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
    if (status === 'starting' || status === 'running' || status === 'waiting' || status === 'queued') throw new Error(SISTER_BUSY)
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
    await this.deps.registry.tune(id, {
      ...(her && her.model !== runsOn.model ? { model: runsOn.model } : {}),
      context1m: runsOn.context1m,
      fast: runsOn.fast
    })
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
    if (id) await this.deps.registry.interrupt(id, { person: true })
  }

  /** Start over: her session goes to the archive; his next question makes a new one. */
  async startOver(masterId: string): Promise<void> {
    const id = this.deps.store.sisterFor(masterId)
    if (id) await this.deps.registry.setArchived(id, true)
  }

  /** Undo of Start over: her newest archived session comes back, unless a newer one has taken her place. No list holds an archived sister, so this is the one way back. */
  async restore(masterId: string): Promise<void> {
    if (this.deps.store.sisterFor(masterId)) throw new Error('She has newer answers now; the earlier ones stay in the archive.')
    const newest = this.deps.store.sistersOf(masterId)[0]
    if (!newest) throw new Error('There is nothing to bring back.')
    await this.deps.registry.setArchived(newest, false)
  }

  seen(masterId: string, to: number): void {
    const was = Number(this.deps.store.getSetting(seenKey(masterId)) ?? 0) || 0
    if (to > was) this.deps.store.setSetting(seenKey(masterId), String(to))
  }
}

export { SISTER_PICK_SAME }
