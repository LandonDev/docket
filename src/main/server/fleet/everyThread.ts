import type { HostKind } from '@shared/computerKind'

/**
 * Read every Work thread (docs/agents/workspace-links.md "Read every Work thread"): his switch on a code workspace
 * that lets its threads read every thread in the app, read only, under the material line. The box keeps the one list
 * of workspaces he turned it on for, under `EVERY_THREAD_KEY`; no other computer keeps a copy. A computer asks the
 * box at each read (`granted`, bounded to `EVERY_THREAD_ASK_MS`, one answer shared for that long), so his turning it
 * off holds at the next ask, and a box out of reach grants nothing. The box grants it only to a reader on itself or on
 * a giver or own computer by its bindings: a given or managed computer never reads through it.
 */

export const EVERY_THREAD_KEY = 'reach.everyThread'
/** How long a computer waits for the box's answer, and how long one answer serves the asks of one list or search. */
export const EVERY_THREAD_ASK_MS = 2_000
export const KEPT_ON_THE_BOX = 'refused: Read every Work thread is kept on the box; turn it on from the box'
/** How long his page's read waits for the box before it says the box did not answer. */
export const EVERY_THREAD_READ_MS = 30_000
/** The box's word to a computer that is not his own. */
export const NOT_HIS = 'refused: only his own computers ask whether a workspace reads every Work thread'

/** A workspace as the list names it: by its link id across his computers, else by its host and id. */
export interface EveryThreadSide {
  host: string
  workspaceId: string
  linkId: string | null
}

/** Who reads: a thread's host and the workspace it runs in there. */
export interface EveryThreadReader {
  host: string
  workspace?: { id: string; linkId?: string | null }
}

export interface EveryThreadDeps {
  environmentId: string
  settings: { getSetting(key: string): string | null; setSetting(key: string, value: string): void }
  isBox(): boolean
  /** The box: a computer's kind by its bindings; null for one it does not know. */
  kindOf(host: string): HostKind | null
  /** A computer: its link to the box, when it has one. */
  box(): string | null
  /** A computer: the box's answer for `reader` (thread.fleet `everyThread`) within `ms`; an answer that is not one throws. */
  ask(box: string, reader: EveryThreadReader, ms: number): Promise<boolean>
  /** The box: its own workspace's link id, from its own record; undefined for a workspace it does not hold. */
  ownLinkId?(workspaceId: string): string | null | undefined
  now?(): number
}

const his = (kind: HostKind | null): boolean => kind === 'giver' || kind === 'own'

const sideOf = (r: EveryThreadReader): EveryThreadSide | null =>
  r.workspace ? { host: r.host, workspaceId: r.workspace.id, linkId: r.workspace.linkId ?? null } : null

const same = (a: EveryThreadSide, b: EveryThreadSide): boolean =>
  (!!a.linkId && a.linkId === b.linkId) || (a.host === b.host && a.workspaceId === b.workspaceId)

function parse(raw: string | null): EveryThreadSide[] {
  try {
    const list: unknown = raw ? JSON.parse(raw) : []
    if (!Array.isArray(list)) return []
    return list.flatMap((e): EveryThreadSide[] =>
      e && typeof e.host === 'string' && typeof e.workspaceId === 'string'
        ? [{ host: e.host, workspaceId: e.workspaceId, linkId: typeof e.linkId === 'string' ? e.linkId : null }]
        : []
    )
  } catch {
    return []
  }
}

export class EveryThread {
  private readonly asked = new Map<string, { at: number; on: Promise<boolean> }>()

  constructor(private readonly deps: EveryThreadDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private list(): EveryThreadSide[] {
    if (!this.deps.isBox()) throw new Error(KEPT_ON_THE_BOX)
    return parse(this.deps.settings.getSetting(EVERY_THREAD_KEY))
  }

  /** Whether he turned it on for this workspace. The box only. */
  get(side: EveryThreadSide): boolean {
    return this.list().some((e) => same(e, side))
  }

  /** A workspace as the box names it: one of its own by the link id it records; null for one of its own it does not hold. */
  private resolve(said: EveryThreadSide): EveryThreadSide | null {
    if (said.host !== this.deps.environmentId || !this.deps.ownLinkId) return said
    const recorded = this.deps.ownLinkId(said.workspaceId)
    return recorded === undefined ? null : { ...said, linkId: recorded }
  }

  /**
   * His press, on the box (the caller checked it is his: links/index.ts `mustBeHim`). Off is never refused. A workspace
   * of the box's own is named by the link id the box records for it, never the window's word, and one it does not hold
   * is never turned on.
   */
  set(said: EveryThreadSide, on: boolean): void {
    const side = this.resolve(said)
    if (!side && on) throw new Error('refused: the box holds no such workspace')
    const rest = this.list().filter((e) => !same(e, side ?? said))
    if (on && side && side.host !== this.deps.environmentId && !his(this.deps.kindOf(side.host)))
      throw new Error('refused: a given or managed computer never reads every Work thread')
    this.deps.settings.setSetting(EVERY_THREAD_KEY, JSON.stringify(on && side ? [...rest, side] : rest))
    this.asked.clear()
  }

  /** The box's own judgment: a listed workspace, read from the box or from a giver or own computer. */
  private judge(reader: EveryThreadReader): boolean {
    const side = sideOf(reader)
    if (!side || (reader.host !== this.deps.environmentId && !his(this.deps.kindOf(reader.host)))) return false
    return this.get(side)
  }

  /** The box answering computer `from`'s ask: only one of his own computers is answered. */
  answer(from: string, reader: EveryThreadReader): boolean {
    if (!his(this.deps.kindOf(from))) throw new Error(NOT_HIS)
    return this.judge(reader)
  }

  /**
   * His page's read (`work.links.everyThread`): whether it is on for `side`, and the box his press goes to. A computer
   * asks the box (`EVERY_THREAD_READ_MS`), and an ask that fails fails the read: the page says so, never "off".
   * A computer with no box, or one the box does not answer (given or managed), has no list to read: off, and no box
   * to press on.
   */
  async read(side: EveryThreadSide): Promise<{ on: boolean; box: string | null }> {
    if (this.deps.isBox()) {
      const named = this.resolve(side)
      return { on: !!named && this.get(named), box: this.deps.environmentId }
    }
    const box = this.deps.box()
    if (!box) return { on: false, box: null }
    try {
      return { on: await this.deps.ask(box, { host: side.host, workspace: { id: side.workspaceId, linkId: side.linkId } }, EVERY_THREAD_READ_MS), box }
    } catch (err) {
      if (err instanceof Error && err.message.includes(NOT_HIS)) return { on: false, box: null }
      throw err
    }
  }

  /** Whether `reader` reads every Work thread now: the box judges; a computer asks it. No answer: no. */
  granted(reader: EveryThreadReader): Promise<boolean> {
    if (!reader.workspace) return Promise.resolve(false)
    if (this.deps.isBox()) return Promise.resolve(this.judge(reader))
    const box = this.deps.box()
    if (!box) return Promise.resolve(false)
    const key = JSON.stringify([reader.host, reader.workspace.id, reader.workspace.linkId ?? null])
    const now = this.now()
    const kept = this.asked.get(key)
    if (kept && now - kept.at <= EVERY_THREAD_ASK_MS) return kept.on
    for (const [k, v] of this.asked) if (now - v.at > EVERY_THREAD_ASK_MS) this.asked.delete(k)
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), EVERY_THREAD_ASK_MS)))
    const on = Promise.race([this.deps.ask(box, reader, EVERY_THREAD_ASK_MS).then((a) => a === true), late])
      .catch(() => false)
      .finally(() => clearTimeout(timer))
    this.asked.set(key, { at: now, on })
    return on
  }
}

let current: EveryThread | null = null
/** The server's one instance (index.ts), for the links pillar's press and the reach rule (work/scope.ts). */
export function setEveryThread(e: EveryThread | null): void {
  current = e
}
export const everyThreadOf = (): EveryThread | null => current
