import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LaunchMirrorSnapshot } from '../shared/launchMirror'
import {
  LAUNCH_SNAPSHOT_FILE,
  LAUNCH_SNAPSHOT_VERSION,
  LAUNCH_THREAD_ROWS,
  parseLaunchSnapshot,
  screenThreadIds,
  serializeLaunchSnapshot,
  type LaunchDraft,
  type LaunchRow,
  type LaunchSnapshot,
  type LaunchThread
} from '../shared/launchSnapshot'

/**
 * The launch snapshot's two ends in main (src/shared/launchSnapshot.ts): the boot shell reads it in one
 * `readFileSync` before any window, and the running server's half writes it: a little after a layout is saved,
 * within `ROWS_WAIT_MS` of anything else it hears of (the rows on screen: after a crash the database has the thread list),
 * not at all when the file would hold what it holds, and once more, with the list, as the app quits. A write goes to a file beside it and is renamed over it, so a crash mid-write leaves the
 * last whole file. This module imports nothing of the server: the shell loads it.
 */
export const launchSnapshotPath = (userData: string): string => join(userData, LAUNCH_SNAPSHOT_FILE)

/** The file as this version reads it, or null: missing, torn, another version's, or the wrong shape. Never throws. */
export function readLaunchSnapshot(userData: string, version: string, read: (path: string) => string = (p) => readFileSync(p, 'utf8')): LaunchSnapshot | null {
  try {
    return parseLaunchSnapshot(JSON.parse(read(launchSnapshotPath(userData))), version)
  } catch {
    return null
  }
}

/** The first window can paint before the server is up: it has a layout to paint, and a thread list from the file or
 *  the database. With no list its paint waits for the server, so the server must not wait for the paint (index.ts). */
export const paintsBeforeServer = (launch: LaunchSnapshot | null, list: LaunchMirrorSnapshot | null): boolean =>
  !!launch && !!list && Object.keys(launch.windows).length > 0

export type LaunchSnapshotWriterDeps = {
  path: string
  /** What the file should hold now, with the thread list only when `whole`; null writes nothing (no server yet). */
  collect(whole: boolean): LaunchDraft | null
  write?(path: string, body: string): void
  rename?(from: string, to: string): void
  /** Hears `cut …` when the file had no room for something, and `failed <code>` when a write failed. */
  note?(line: string): void
  now?(): number
  /** The wait after a layout's save before the write, so a burst of saves writes once. */
  delayMs?: number
  setTimer?(fn: () => void, ms: number): { unref?(): void }
  clearTimer?(timer: unknown): void
}

/** The longest the rows on screen wait for a write: the thread list changes about once a second while threads work, and
 *  only a launch after a crash reads a routine file. Its first load then brings what is newer. */
export const ROWS_WAIT_MS = 10_000

/** A cut or a failure is said at most this often. */
const NOTE_EVERY_MS = 60 * 60_000

/** A debounced writer: `touch` after a change, `finish` as the app goes. */
export class LaunchSnapshotWriter {
  private timer: unknown = null
  private due = 0
  /** What the file holds, once this run has written it. */
  private body: string | null = null
  private finished = false
  private readonly notedAt = new Map<'cut' | 'failed', number>()
  private readonly delayMs: number

  constructor(private readonly deps: LaunchSnapshotWriterDeps) {
    this.delayMs = deps.delayMs ?? 250
  }

  /** Write within `waitMs`. A later touch never moves a write back; a shorter wait brings it forward. */
  touch(waitMs = this.delayMs): void {
    if (this.finished) return
    const due = this.now() + waitMs
    if (this.timer) {
      if (this.due <= due) return
      this.stopTimer()
    }
    this.due = due
    const timer = (this.deps.setTimer ?? setTimeout)(() => {
      this.timer = null
      this.write(false)
    }, waitMs)
    timer.unref?.()
    this.timer = timer
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  private stopTimer(): void {
    if (this.timer) (this.deps.clearTimer ?? ((t) => clearTimeout(t as NodeJS.Timeout)))(this.timer)
    this.timer = null
  }

  /** The last write, now and synchronously, with the thread list: a clean quit leaves the database no `-wal`, so the
   *  next boot reads the list here alone (bootMirror.ts). A later touch would strip it again and writes nothing. */
  finish(): boolean {
    if (this.finished) return false
    this.finished = true
    this.stopTimer()
    return this.write(true)
  }

  private note(kind: 'cut' | 'failed', what: string): void {
    const now = this.now()
    const last = this.notedAt.get(kind)
    if (last !== undefined && now - last < NOTE_EVERY_MS) return
    this.notedAt.set(kind, now)
    this.deps.note?.(`${kind} ${what}`)
  }

  /** Never throws: a failed write leaves the last file. */
  private write(whole: boolean): boolean {
    try {
      const snapshot = this.deps.collect(whole)
      if (!snapshot) return false
      const body = serializeLaunchSnapshot(snapshot, undefined, (what) => this.note('cut', what))
      if (body === null) return false
      if (!whole && body === this.body) return true
      const tmp = `${this.deps.path}.${process.pid}.tmp`
      ;(this.deps.write ?? ((p, b) => writeFileSync(p, b)))(tmp, body)
      try {
        ;(this.deps.rename ?? renameSync)(tmp, this.deps.path)
      } catch (err) {
        rmSync(tmp, { force: true })
        throw err
      }
      this.body = body
      return true
    } catch (err) {
      console.error('[launch-snapshot] write failed', err)
      // The code alone: a file error's words hold its path.
      this.note('failed', (err as NodeJS.ErrnoException)?.code ?? (err instanceof Error ? err.name : 'unknown'))
      return false
    }
  }
}

export type LaunchSources = {
  version: string
  workOn: boolean
  mirror: LaunchMirrorSnapshot | null
  /** The slots the next launch opens, and the one in front (windows.ts `launchSlots`). */
  slots: string[]
  focused: string | null
  /** A slot's saved layout, checked: its text and what it says; null for none. Throws on a broken one. */
  layout(slot: string): { text: string; value: unknown } | null
  /** A thread of this host's own, as `session.list` sends it; null for another host's or a gone one. */
  meta(id: string): ({ id: string } & Record<string, unknown>) | null
  /** Its newest `limit` rows, oldest first. */
  rows(id: string, limit: number): LaunchRow[]
}

/** The snapshot from the running server's reads: each slot's layout, and the newest rows of the threads on screen. */
export function buildLaunchSnapshot(src: LaunchSources): LaunchDraft {
  const windows: Record<string, string> = {}
  const said: Record<string, unknown> = {}
  for (const slot of src.slots) {
    try {
      const layout = src.layout(slot)
      if (!layout) continue
      windows[slot] = layout.text
      said[slot] = layout.value
    } catch {
      // A broken layout costs its own window alone: that one asks the server.
    }
  }
  const threads: LaunchThread[] = []
  for (const id of screenThreadIds(said, src.focused)) {
    const meta = src.meta(id)
    if (!meta) continue
    // One row past the cut says whether older ones remain.
    const got = src.rows(id, LAUNCH_THREAD_ROWS + 1)
    const rows = got.slice(-LAUNCH_THREAD_ROWS)
    threads.push({ meta, rows, moreBefore: got.length > rows.length })
  }
  return { v: LAUNCH_SNAPSHOT_VERSION, version: src.version, workOn: src.workOn, mirror: src.mirror, windows, threads }
}
