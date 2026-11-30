import { z } from 'zod'
import { CanvasKindSchema, type CanvasKind } from './canvas'

/**
 * What a Work subagent is working on (docs/agents/work-subagent-file.md): the record its host keeps from its own
 * tool calls and the rules both sides read. The host keeps each thing's private source behind its `ref`
 * (src/main/server/work/working.ts); the session row carries ids and kinds alone, never a title, a path or a range,
 * because session rows go to every key with no path fence.
 */

/** What a call did to its thing, as the tool itself said once its target was resolved and admitted. */
export const WORKING_EFFECTS = ['read', 'open', 'write', 'suggest', 'held'] as const
export type WorkingEffect = (typeof WORKING_EFFECTS)[number]

/** One thing of the record, as the row carries it. */
export interface WorkingThing {
  /** Opaque, stable within the session's record. */
  ref: string
  kind: CanvasKind
  /** The canvas item in the thread's pane, when the thing has one now. */
  item?: string
  effect: WorkingEffect
}
/** `SessionMeta.working`: newest first, at most `WORKING_MAX`. */
export interface WorkingOn {
  things: WorkingThing[]
}

export const WORKING_MAX = 8
export const WorkingThingSchema = z.object({
  ref: z.string(),
  kind: CanvasKindSchema,
  item: z.string().optional(),
  effect: z.enum(WORKING_EFFECTS)
})
export const WorkingOnSchema = z.object({ things: z.array(WorkingThingSchema).max(WORKING_MAX) })

const changes = (effect: WorkingEffect): boolean => effect === 'write' || effect === 'suggest' || effect === 'held'

/**
 * The record after one touch. A write, a suggestion, a held act or an open moves its thing to the front and drops
 * what was only read. A read is listed only while nothing has been changed or opened, and then it is the whole
 * list: so the view never flips between the source a subagent reads and the file it writes. An open never undoes
 * what the thing already says was changed. Answers `prev` itself when the touch changes nothing, so a caller
 * publishes by identity.
 */
export function touched<T extends { ref: string; effect: WorkingEffect }>(prev: readonly T[], thing: T): readonly T[] {
  const kept = prev.filter((t) => t.effect !== 'read')
  if (thing.effect === 'read') {
    if (kept.length) return prev
    return prev.length === 1 && prev[0].ref === thing.ref ? prev : [thing]
  }
  const was = kept.find((t) => t.ref === thing.ref)
  const front = was && thing.effect === 'open' && changes(was.effect) ? was : thing
  const next = [front, ...kept.filter((t) => t.ref !== thing.ref)].slice(0, WORKING_MAX)
  const same = next.length === prev.length && next.every((t, i) => t.ref === prev[i].ref && t.effect === prev[i].effect)
  return same ? prev : next
}

/** The row's record as one string, for a selector that must answer a primitive (renderer-over-time.md). */
export const workingKey = (working: WorkingOn | null | undefined): string =>
  (working?.things ?? []).map((t) => `${t.ref}\u0001${t.kind}\u0001${t.item ?? ''}\u0001${t.effect}`).join('\u0002')
/** `workingKey` read back. */
export const workingOf = (key: string): WorkingThing[] =>
  key
    ? key.split('\u0002').map((row) => {
        const [ref, kind, item, effect] = row.split('\u0001')
        return { ref, kind: kind as CanvasKind, ...(item ? { item } : {}), effect: effect as WorkingEffect }
      })
    : []

/** How long after its last touch a subagent still counts as at work on a thing. */
export const BUSY_MS = 10_000
/** One touch of a thing by an agent, as the watch store keeps it: the newest per agent. */
export interface BusyTouch {
  by: string
  at: number
}
/**
 * Who is at work on a thing now, newest first, and when to ask again (null when nobody is): an agent counts for
 * ten seconds after its last touch there, while its row says it is working. One timer a thing ends it.
 */
export function busyOn(touches: readonly BusyTouch[], now: number, working: (by: string) => boolean = () => true): { by: string[]; wait: number | null } {
  const live = touches.filter((t) => now - t.at < BUSY_MS && working(t.by)).sort((a, b) => b.at - a.at)
  const by = [...new Set(live.map((t) => t.by))]
  return { by, wait: live.length ? Math.min(...live.map((t) => t.at + BUSY_MS - now)) : null }
}

/** How long a followed file holds after its last write before the pane moves to a newer one. */
export const DWELL_MS = 5_000
/**
 * What a following pane shows, as the Computer section's `followedSession` holds its lead: the newest thing, but the
 * shown one holds for five seconds after its last write, so a subagent that writes two files in turn never swaps
 * the tab on every call. `wait` is when to ask again, null when nothing is held.
 */
export function dwell(shown: string | null, things: readonly { ref: string }[], lastWriteAt: number | null | undefined, now: number): { show: string | null; wait: number | null } {
  const newest = things[0]?.ref ?? null
  if (!shown || shown === newest || !things.some((t) => t.ref === shown)) return { show: newest, wait: null }
  const left = lastWriteAt == null ? 0 : lastWriteAt + DWELL_MS - now
  return left > 0 ? { show: shown, wait: left } : { show: newest, wait: null }
}
