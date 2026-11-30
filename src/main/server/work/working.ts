import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { WorkingWhere } from '@shared/contract-work-working'
import type { SessionMeta } from '@shared/events'
import { CanvasKindSchema, CanvasSourceSchema, type CanvasItem, type CanvasKind, type CanvasSource } from '@shared/work/canvas'
import { WORKING_EFFECTS, WORKING_MAX, touched, workingKey, type WorkingEffect, type WorkingOn, type WorkingThing } from '@shared/work/working'
import type { CtxPart, WorkPartDeps } from './ctx'
import type { WorkCtx } from './modules'

/**
 * `ctx.working`: what each Work subagent is working on (docs/agents/work-subagent-file.md), kept from its own tool
 * calls. A tool reports through `ToolCtx.touch` once its target is resolved and admitted and its effect is true
 * (`tools.call` in ctx.ts supplies it); the keeper folds the report with the shared rule (`touched`), keeps each
 * thing's private source behind an opaque ref in `sessions.working_json`, and puts the safe part on the subagent's
 * session row (`SessionMeta.working`: refs, kinds, the pane's item and the effect, never a title or a path).
 *
 * Only a Work subagent records, and only when its whole ancestry is on this host: a child whose parent row is
 * missing or elsewhere keeps today's path. A thing's `item` is never stored: it is looked up in the root's pane by
 * kind and source each time the row is projected, so a draft the mail watcher seats a moment after the call, a
 * closed tab and a reopened one all read true.
 */

/** What a tool says it did, after its target is resolved and admitted. `item`: the pane's item when the tool has it; a thread's own item (`{ at: 'thread' }`) is known by it alone. */
export interface TouchReport {
  kind: CanvasKind
  source: CanvasSource
  item?: string
  effect: WorkingEffect
}

/** The report for an item a tool reached: its kind, its source and the item itself. */
export const itemTouch = (item: Pick<CanvasItem, 'id' | 'kind' | 'source'>, effect: WorkingEffect): TouchReport => ({ kind: item.kind, source: item.source, item: item.id, effect })

/** A thing as the host keeps it: the row's part, and the private source behind the ref. */
export interface KeptThing {
  ref: string
  kind: CanvasKind
  effect: WorkingEffect
  source: CanvasSource
  /** a thread's own item: its id, which is its identity */
  item?: string
}

/** One touch as the watch wire hears it (milestone 2's `work.touch`): the subagent, its pane, the thing, where and when. */
export interface WorkingTouch {
  sessionId: string
  pane: string
  ref: string
  kind: CanvasKind
  item?: string
  effect: WorkingEffect
  where?: WorkingWhere
  at: number
}

const KeptSchema = z.object({
  ref: z.string().min(1).max(80),
  kind: CanvasKindSchema,
  effect: z.enum(WORKING_EFFECTS),
  source: CanvasSourceSchema,
  item: z.string().min(1).max(200).optional()
})

/** A source as the canvas store compares it (store.ts `open`): its parsed JSON, in the schema's key order. */
const sourceKey = (source: CanvasSource): string => JSON.stringify(CanvasSourceSchema.parse(source))

/** The opaque ref of a thing: the same thing gives the same ref across restarts, and the ref says nothing of it. */
export function refOf(kind: CanvasKind, source: CanvasSource, item?: string): string {
  const id = source.at === 'thread' ? `item:${item ?? ''}` : sourceKey(source)
  return createHash('sha256').update(`${kind}\0${id}`).digest('base64url').slice(0, 16)
}

/** A stored record read back: what does not parse is dropped, never thrown. */
export function parseWorking(json: string | null | undefined): KeptThing[] {
  if (!json) return []
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []
  const out: KeptThing[] = []
  for (const entry of raw) {
    const parsed = KeptSchema.safeParse(entry)
    if (!parsed.success || (parsed.data.source.at === 'thread' && !parsed.data.item)) continue
    if (out.some((t) => t.ref === parsed.data.ref)) continue
    out.push(parsed.data)
    if (out.length === WORKING_MAX) break
  }
  return out
}

/** What the keeper asks of the host. */
export interface WorkingDeps {
  session(id: string): SessionMeta | null
  /** the stored record, as `Store.sessionWorking` */
  stored(id: string): string | null
  store(id: string, json: string | null): void
  /** bumped when the sessions table was written in a way no row change describes (a move, an import): every record is read again */
  version(): number
  /** the thread whose pane a thread's items show in */
  paneOf(id: string): string
  /** the pane's open items, in tab order */
  paneItems(pane: string): CanvasItem[]
  /** says these subagents' own rows again, and no root's */
  publish(ids: string[]): void
  /** Work's switch on this host: off, nothing records */
  enabled(): boolean
  now?(): number
}

export class WorkingKeeper {
  private kept = new Map<string, readonly KeptThing[]>()
  private projected = new Map<string, { key: string; working: WorkingOn | null }>()
  /** the recording subagents of each pane the keeper has projected, so a change of the pane's list re-projects them */
  private byPane = new Map<string, Set<string>>()
  private listeners = new Set<(touch: WorkingTouch) => void>()
  private seen: number

  constructor(private readonly deps: WorkingDeps) {
    this.seen = deps.version()
  }

  /** A move or an import rewrote rows: what was read is read again. */
  private fresh(): void {
    const v = this.deps.version()
    if (v === this.seen) return
    this.seen = v
    this.kept.clear()
    this.projected.clear()
  }

  /** Whether the thread records: a Work subagent whose every parent row is on this host. */
  records(sessionId: string): boolean {
    const session = this.deps.session(sessionId)
    if (!session || session.scope !== 'work' || !session.parentId) return false
    let id: string | null = session.parentId
    for (let hops = 0; id && hops < 32; hops++) {
      const parent = this.deps.session(id)
      if (!parent) return false
      id = parent.parentId
    }
    return !id
  }

  /** The thread's things, newest first, with their private sources (the watch answer and the seat door read them). */
  things(sessionId: string): readonly KeptThing[] {
    this.fresh()
    let list = this.kept.get(sessionId)
    if (!list) {
      list = parseWorking(this.deps.stored(sessionId))
      this.kept.set(sessionId, list)
    }
    return list
  }

  /** One thing by its ref; null when the thread keeps none by it. */
  thing(sessionId: string, ref: string): KeptThing | null {
    return this.things(sessionId).find((t) => t.ref === ref) ?? null
  }

  /** The thing's item in its pane now, among `items` (the pane's open list). */
  private itemOf(thing: Pick<KeptThing, 'kind' | 'source' | 'item'>, items: readonly CanvasItem[]): string | undefined {
    if (thing.source.at === 'thread') return items.some((i) => i.id === thing.item && i.kind === thing.kind) ? thing.item : undefined
    const key = sourceKey(thing.source)
    return items.find((i) => i.kind === thing.kind && i.source.at === thing.source.at && sourceKey(i.source) === key)?.id
  }

  /** The row's part: refs, kinds, the pane's items and effects; null when the thread keeps nothing or does not record. */
  working(sessionId: string): WorkingOn | null {
    this.fresh()
    const cached = this.projected.get(sessionId)
    if (cached) return cached.working
    const list = this.things(sessionId)
    let working: WorkingOn | null = null
    if (list.length && this.records(sessionId)) {
      const pane = this.deps.paneOf(sessionId)
      let members = this.byPane.get(pane)
      if (!members) this.byPane.set(pane, (members = new Set()))
      members.add(sessionId)
      const items = this.deps.paneItems(pane)
      working = {
        things: list.map((t): WorkingThing => {
          const item = this.itemOf(t, items)
          return { ref: t.ref, kind: t.kind, ...(item ? { item } : {}), effect: t.effect }
        })
      }
    }
    this.projected.set(sessionId, { key: workingKey(working), working })
    return working
  }

  /** Projects the thread again and publishes its row when what the row says changed. */
  private republish(ids: Iterable<string>): void {
    const changed: string[] = []
    for (const id of ids) {
      const before = this.projected.get(id)?.key
      this.projected.delete(id)
      if (workingKey(this.working(id)) !== (before ?? '')) changed.push(id)
    }
    if (changed.length) this.deps.publish(changed)
  }

  /**
   * A tool's report. Nothing records while Work is off, for a thread that does not record, or for a report that does
   * not parse. A touch that changes the record writes it and publishes the row; every touch is told to the listeners
   * (the watch wire), an equal one too, since it is still the agent at work there.
   */
  touch(sessionId: string, report: TouchReport, where?: WorkingWhere): void {
    if (!this.deps.enabled() || !this.records(sessionId)) return
    const source = CanvasSourceSchema.safeParse(report.source)
    if (!source.success) return
    if (source.data.at === 'thread' && !report.item) return
    const thing: KeptThing = {
      ref: refOf(report.kind, source.data, report.item),
      kind: report.kind,
      effect: report.effect,
      source: source.data,
      ...(source.data.at === 'thread' ? { item: report.item } : {})
    }
    const prev = this.things(sessionId)
    const next = touched(prev, thing)
    if (next !== prev) {
      this.kept.set(sessionId, next)
      this.deps.store(sessionId, JSON.stringify(next))
      this.republish([sessionId])
    }
    if (!this.listeners.size) return
    const pane = this.deps.paneOf(sessionId)
    const item = report.item ?? this.itemOf(thing, this.deps.paneItems(pane))
    const touch: WorkingTouch = { sessionId, pane, ref: thing.ref, kind: thing.kind, ...(item ? { item } : {}), effect: thing.effect, ...(where ? { where } : {}), at: this.deps.now?.() ?? Date.now() }
    for (const listener of this.listeners) listener(touch)
  }

  /** A pane's list changed (an item opened, closed, replaced): its subagents' rows are projected again. */
  paneChanged(pane: string): void {
    const members = this.byPane.get(pane)
    if (members?.size) this.republish([...members])
  }

  /** Threads gone: their records go from memory (the rows took their columns). */
  forget(ids: Iterable<string>): void {
    for (const id of ids) {
      this.kept.delete(id)
      this.projected.delete(id)
      for (const members of this.byPane.values()) members.delete(id)
    }
  }

  /** Every touch as it lands, for the watch wire. */
  onTouch(listener: (touch: WorkingTouch) => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
}

/** What a part makes: the keeper, and the registry's hook for a subagent's row. */
export const workingPart: CtxPart<'working'> = (ctx, deps) => {
  const keeper = makeKeeper(ctx, deps)
  deps.registry.workingOf = (meta) => keeper.working(meta.id)
  deps.registry.onRemoved?.((ids) => keeper.forget(ids))
  // The canvas is made beside this part, so it is reached once Work is on; with Work off no row is re-projected.
  deps.whileOn(() => ctx.canvas.onListChanged?.((pane) => keeper.paneChanged(pane)))
  return { working: keeper }
}

function makeKeeper(ctx: WorkCtx, deps: Pick<WorkPartDeps, 'registry' | 'store'>): WorkingKeeper {
  return new WorkingKeeper({
    session: (id) => deps.registry.get(id),
    stored: (id) => deps.store.sessionWorking(id),
    store: (id, json) => deps.store.setSessionWorking(id, json),
    version: () => deps.store.sessionsVersion,
    paneOf: (id) => ctx.canvas.paneOf(id),
    paneItems: (pane) => ctx.canvas.forSession(pane),
    publish: (ids) => deps.registry.refreshOwnMeta(ids),
    enabled: () => ctx.enabled()
  })
}
