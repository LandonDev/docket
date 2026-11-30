import { z } from 'zod'
import type { CanvasItem, CanvasKind } from './work/canvas'
import { request, type CapsOf } from './work/wire'
import type { WorkingEffect } from './work/working'

/**
 * What a Work subagent is working on, watched (docs/agents/work-subagent-file.md). The session row carries the
 * record as ids and kinds (`SessionMeta.working`); a window showing a thread whose subagents keep one asks the
 * host for the rest here. Nothing here changes a file or makes a held act.
 */
export const WorkingRequestSchemas = [
  /**
   * → WatchAnswer: `on` starts this socket's watch of the thread's pane (its root's, for a subagent's id) and
   * answers the names of its subagents' things that have no item there, each cut by the caller's fence; `off`
   * stops it and answers no names. While on, the socket gets `work.touch` for that pane alone.
   */
  request('work.watch', z.object({ sessionId: z.string().min(1).max(200), on: z.boolean() })),
  /**
   * → WatchSeatAnswer: a tab, in the thread's pane, for a thing a subagent's record names that has none (a sheet
   * written by path, a document the LifeOS add-on made), so its view can show it. The caller's reach to the source is
   * checked before anything is copied or opened; a source already seated, open or closed, answers its own item, and two
   * asks at once make one. It changes no file, makes no held act and writes no recent. At the pane's tab cap it is
   * refused with a sentence.
   */
  // `fresh`: Retry on a copy of another computer's file reads it again from there, replacing the copy whole.
  request('work.watch.seat', z.object({ sessionId: z.string().min(1).max(200), ref: z.string().min(1).max(80), fresh: z.boolean().optional() }))
] as const

/** A thing's name, for a tab drawn from the record: the subagent's id, its ref, its kind and a title the caller may read. */
export interface WatchName {
  by: string
  ref: string
  kind: CanvasKind
  title: string
}
export interface WatchAnswer {
  /** the pane the socket watches: the thread's root */
  pane: string
  names: WatchName[]
}

/** `work.watch.seat`'s answer. `copy`: the item is a copy of a file on another computer, made `at` (epoch ms); its holder may be away. */
export interface WatchSeatAnswer {
  item: CanvasItem
  copy?: { host: string; at: number }
}

/** Where in a thing a touch landed: a place, never content. A document's first changed top-level block, a deck's slide id, a PDF's page (1-based). */
export interface WorkingWhere {
  block?: number
  slide?: string
  page?: number
}

/**
 * One touch of a thing by a subagent, to a socket that watches its pane: the newest per item and agent, at most
 * four a second with the last always sent. `seq` rises per pane; a reader drops one older than what it holds.
 */
export type WorkingPush = {
  push: 'work.touch'
  pane: string
  /** the subagent */
  by: string
  ref: string
  item?: string
  effect: WorkingEffect
  where?: WorkingWhere
  seq: number
  at: number
}

export const WORKING_CAPS = {
  'work.watch': 'read',
  'work.watch.seat': 'operate'
} satisfies CapsOf<typeof WorkingRequestSchemas>
