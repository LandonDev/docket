import { CATALOG, resolveModel } from '@shared/catalog'
import type { SisterExchange, SisterView } from '@shared/contract-sister'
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
  sisterOf(id: string): string | null
  create(raw: Record<string, unknown>, internal: { sisterOf: string; eager: false; handoff: false; cwd?: string }): Promise<SessionMeta>
  send(id: string, text: string, opts: { by?: UserTextBy; provider?: SessionMeta['provider']; model?: string; reasoning?: SessionMeta['reasoning'] }): Promise<unknown>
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
  /** The model a sister falls to when her master runs where she cannot: his usual Claude model. */
  claudeDefault?: () => { model: string; reasoning: SessionMeta['reasoning'] }
  now?: () => number
}

/** Why a question waits: she is answering one. */
export const SISTER_BUSY = 'She is answering; ask when she is done.'

/** How many of her rows one fold reads at most: a page of exchanges, deltas and all. */
export const SISTER_FOLD_ROWS = 4000
const seenKey = (masterId: string): string => `sister.seen:${masterId}`

export class Sisters {
  private readonly listeners = new Set<(masterId: string, exchange: SisterExchange) => void>()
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
    // An answer drawn from the `<batch-now>` lead alone read nothing by a tool: it has no From line (review SHOULD 7).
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

  /** What she runs on: his pick, else the master's model, else (a master on a harness she cannot use) his usual Claude model. */
  runsOn(master: SessionMeta, pick: SisterPick = this.pick(master.id)): { provider: 'claude'; model: string; reasoning: SessionMeta['reasoning'] | null } {
    const fallback = this.deps.claudeDefault?.() ?? { model: CATALOG.claude.defaultModel, reasoning: 'high' as SessionMeta['reasoning'] }
    if (!pick.same) return { provider: 'claude', model: pick.model, reasoning: (pick.reasoning as SessionMeta['reasoning']) ?? master.reasoning ?? fallback.reasoning }
    if (!sisterProviderRefusal(master.provider)) return { provider: 'claude', model: master.model, reasoning: master.reasoning ?? null }
    return { provider: 'claude', ...fallback }
  }

  view(masterId: string, before?: number, limit = SISTER_PAGE): SisterView {
    const got = this.masterOrRefusal(masterId)
    const pick = this.pick(masterId)
    const id = this.deps.store.sisterFor(masterId)
    const exchanges = id ? this.fold(id, before) : []
    const page = exchanges.slice(-limit)
    const runsOn = 'master' in got ? this.runsOn(got.master, pick) : { provider: 'claude', model: '', reasoning: null }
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
          context1m: false,
          projectId: master.projectId ?? null,
          ...(master.projectId ? {} : { workspaceId: master.workspaceId ?? null })
        },
        { sisterOf: masterId, eager: false, handoff: false, cwd: master.cwd }
      )
      id = made.id
    }
    await this.deps.registry.send(id, text, { by, provider: runsOn.provider, model: runsOn.model, ...(runsOn.reasoning ? { reasoning: runsOn.reasoning } : {}) })
  }

  setPick(masterId: string, pick: SisterPick): void {
    if (!pick.same) {
      const refused = sisterProviderRefusal(resolveModel('claude', pick.model).provider)
      if (refused) throw new Error(refused)
    }
    this.deps.store.setSetting(sisterPickKey(masterId), pick.same ? null : JSON.stringify(pick))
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
