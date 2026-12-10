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
  type LaunchRow,
  type LaunchSnapshot,
  type LaunchThread
} from '../shared/launchSnapshot'

/**
 * The launch snapshot's two ends in main (src/shared/launchSnapshot.ts): the boot shell reads it in one
 * `readFileSync` before any window, and the running server's half writes it whole, a little after each change it
 * hears of and once more as the app quits. A write goes to a file beside it and is renamed over it, so a crash
 * mid-write leaves the last whole file. This module imports nothing of the server: the shell loads it.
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

export type LaunchSnapshotWriterDeps = {
  path: string
  /** What the file should hold now; null writes nothing (no server yet). */
  collect(): LaunchSnapshot | null
  write?(path: string, body: string): void
  rename?(from: string, to: string): void
  /** The wait after a change before the write, so a burst of saves writes once. */
  delayMs?: number
  setTimer?(fn: () => void, ms: number): { unref?(): void }
  clearTimer?(timer: unknown): void
}

/** A debounced whole-file writer: `touch` after a change, `flush` before the app goes. */
export class LaunchSnapshotWriter {
  private timer: unknown = null
  private readonly delayMs: number

  constructor(private readonly deps: LaunchSnapshotWriterDeps) {
    this.delayMs = deps.delayMs ?? 250
  }

  touch(): void {
    if (this.timer) return
    const timer = (this.deps.setTimer ?? setTimeout)(() => {
      this.timer = null
      this.flush()
    }, this.delayMs)
    timer.unref?.()
    this.timer = timer
  }

  /** Writes now, synchronously; a pending touch is folded in. Never throws: a failed write leaves the last file. */
  flush(): boolean {
    if (this.timer) {
      ;(this.deps.clearTimer ?? ((t) => clearTimeout(t as NodeJS.Timeout)))(this.timer)
      this.timer = null
    }
    try {
      const snapshot = this.deps.collect()
      if (!snapshot) return false
      const body = serializeLaunchSnapshot(snapshot)
      if (body === null) return false
      const tmp = `${this.deps.path}.${process.pid}.tmp`
      ;(this.deps.write ?? ((p, b) => writeFileSync(p, b)))(tmp, body)
      try {
        ;(this.deps.rename ?? renameSync)(tmp, this.deps.path)
      } catch (err) {
        rmSync(tmp, { force: true })
        throw err
      }
      return true
    } catch (err) {
      console.error('[launch-snapshot] write failed', err)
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
  /** A slot's saved layout, as `workspace.getSnapshot` answers it. */
  layout(slot: string): unknown
  /** A thread of this host's own, as `session.list` sends it; null for another host's or a gone one. */
  meta(id: string): ({ id: string } & Record<string, unknown>) | null
  /** Its newest `limit` rows, oldest first. */
  rows(id: string, limit: number): LaunchRow[]
}

/** The snapshot from the running server's reads: each slot's layout, and the newest rows of the threads on screen. */
export function buildLaunchSnapshot(src: LaunchSources): LaunchSnapshot {
  const windows: Record<string, unknown> = {}
  for (const slot of src.slots) {
    const layout = src.layout(slot)
    if (layout) windows[slot] = layout
  }
  const threads: LaunchThread[] = []
  for (const id of screenThreadIds(windows, src.focused)) {
    const meta = src.meta(id)
    if (!meta) continue
    // One row past the cut says whether older ones remain.
    const got = src.rows(id, LAUNCH_THREAD_ROWS + 1)
    const rows = got.slice(-LAUNCH_THREAD_ROWS)
    threads.push({ meta, rows, moreBefore: got.length > rows.length })
  }
  return { v: LAUNCH_SNAPSHOT_VERSION, version: src.version, workOn: src.workOn, mirror: src.mirror, windows, threads }
}
