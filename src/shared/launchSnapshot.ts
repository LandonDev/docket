import type { LaunchMirrorSnapshot } from './launchMirror'

/**
 * What a window paints from before main has loaded the server (docs/agents/launch-mirror.md "The launch
 * snapshot"): one file in userData, written by the running server's half of main and read by the boot shell
 * in one `readFileSync`. Each window slot's saved layout and the last rows of the threads on screen, so the first
 * frame shows the thread he left, not a splash; and, from the write at quit alone, the launch mirror (the boot reads
 * the database's after a crash). Written only from what the database holds;
 * a missing, torn, foreign-version or oversized file is no snapshot, and the boot reads the database as before.
 */
export const LAUNCH_SNAPSHOT_FILE = 'launch-snapshot.json'
export const LAUNCH_SNAPSHOT_VERSION = 1
/** The ceiling of the threads on screen: their rows are shed oldest first to fit, then whole threads. The mirror
 *  (`MIRROR_MAX_SESSIONS` a host) and the layouts (`WORKSPACE_SNAPSHOT_MAX_BYTES` a window) have their own, and stay whole:
 *  without its layout a window paints nothing until the server is up. */
export const LAUNCH_SNAPSHOT_MAX_BYTES = 2_000_000
/** Rows kept per thread: enough to fill a tall window; the rest folds in behind them once the server answers. */
export const LAUNCH_THREAD_ROWS = 60
/** Threads kept: the panes of each window's tab on screen, at most this many in all. */
export const LAUNCH_THREADS = 2

/** One event log row as the local socket sends it (EventRow). */
export type LaunchRow = { sessionId: string; seq: number; ts: number; event: unknown }

/** A thread on screen at the last write: its meta as `session.list` sends it, and its newest rows. */
export type LaunchThread = {
  meta: { id: string } & Record<string, unknown>
  rows: LaunchRow[]
  /** Rows older than the first kept one remain on the host. */
  moreBefore: boolean
}

export type LaunchSnapshot = {
  v: typeof LAUNCH_SNAPSHOT_VERSION
  /** The app version that wrote it: another version's file is not read. */
  version: string
  /** Work is on for this host: its code loads with the server, not after the window. */
  workOn: boolean
  /** The thread list, from the write at quit; null in every other. */
  mirror: LaunchMirrorSnapshot | null
  /** Each window slot's saved layout, as `workspace.getSnapshot { window }` answers it. */
  windows: Record<string, unknown>
  threads: LaunchThread[]
}

/** A snapshot on its way into the file: each layout is its saved text, put in as it is. Only a text that has passed the
 *  layout's check may stand here (`Store.workspaceLayout`): a broken one would break the whole file. */
export type LaunchDraft = Omit<LaunchSnapshot, 'windows'> & { windows: Record<string, string> }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function isRow(v: unknown): v is LaunchRow {
  return isRecord(v) && typeof v.sessionId === 'string' && Number.isInteger(v.seq) && typeof v.ts === 'number' && isRecord(v.event)
}

function parseThread(v: unknown): LaunchThread | null {
  if (!isRecord(v) || !isRecord(v.meta) || typeof v.meta.id !== 'string' || !Array.isArray(v.rows)) return null
  const id = v.meta.id
  const rows = v.rows.filter(isRow).filter((row) => row.sessionId === id)
  // A gap in the seqs is a torn list, never a tail: the thread paints from its host instead.
  for (let i = 1; i < rows.length; i++) if (rows[i].seq !== rows[i - 1].seq + 1) return null
  return { meta: v.meta as LaunchThread['meta'], rows, moreBefore: v.moreBefore === true }
}

/** The file's body as this version reads it, or null: never throws. */
export function parseLaunchSnapshot(raw: unknown, version: string): LaunchSnapshot | null {
  if (!isRecord(raw) || raw.v !== LAUNCH_SNAPSHOT_VERSION || raw.version !== version) return null
  const mirror = isRecord(raw.mirror) && Array.isArray(raw.mirror.environments) && Array.isArray(raw.mirror.hosts) ? (raw.mirror as LaunchMirrorSnapshot) : null
  const windows = isRecord(raw.windows) ? raw.windows : {}
  const threads = Array.isArray(raw.threads) ? raw.threads.map(parseThread).filter((t): t is LaunchThread => t !== null) : []
  return { v: LAUNCH_SNAPSHOT_VERSION, version, workOn: raw.workOn === true, mirror, windows, threads }
}

type LayoutLike = { type?: unknown; id?: unknown; children?: unknown }

function leaves(node: unknown, out: string[]): void {
  if (!isRecord(node)) return
  const n = node as LayoutLike
  if (n.type === 'leaf' && typeof n.id === 'string') out.push(n.id)
  else if (Array.isArray(n.children)) for (const child of n.children) leaves(child, out)
}

/** The threads on screen in these saved layouts: each window's active tab's panes, the focused slot first. */
export function screenThreadIds(windows: Record<string, unknown>, first: string | null, limit = LAUNCH_THREADS): string[] {
  const slots = Object.keys(windows).sort((a, b) => (a === first ? -1 : b === first ? 1 : 0))
  const ids: string[] = []
  for (const slot of slots) {
    const layout = windows[slot]
    if (!isRecord(layout) || !Array.isArray(layout.tabs)) continue
    const tabs = layout.tabs.filter(isRecord)
    const active = tabs.find((tab) => tab.id === layout.activeTabId) ?? tabs[0]
    const found: string[] = []
    if (active) leaves(active.layout, found)
    for (const id of found) if (!ids.includes(id)) ids.push(id)
  }
  return ids.slice(0, limit)
}

/** The body to write: all but the mirror and the layouts within `maxBytes`, shedding each thread's oldest rows, then whole threads,
 *  and never the layouts or the mirror; null when even the bare record does not fit. `onCut` hears the size it had
 *  and how many rows and threads were left out, when any were. */
export function serializeLaunchSnapshot(snapshot: LaunchDraft, maxBytes = LAUNCH_SNAPSHOT_MAX_BYTES, onCut?: (what: string) => void): string | null {
  let had: number | null = null
  const fits = (s: LaunchDraft): string | null => {
    const { windows, ...rest } = s
    const bytes = Buffer.byteLength(JSON.stringify({ ...rest, mirror: null }), 'utf8')
    had ??= bytes
    if (bytes > maxBytes) return null
    if (s !== snapshot) {
      const rows = (of: LaunchDraft): number => of.threads.reduce((n, t) => n + t.rows.length, 0)
      onCut?.(`bytes=${had} rows=${rows(snapshot) - rows(s)} threads=${snapshot.threads.length - s.threads.length}`)
    }
    const layouts = Object.entries(windows).map(([slot, text]) => `${JSON.stringify(slot)}:${text}`)
    return `${JSON.stringify(rest).slice(0, -1)},"windows":{${layouts.join(',')}}}`
  }
  const whole = fits(snapshot)
  if (whole) return whole
  const threads = snapshot.threads.map((t) => ({ ...t, rows: [...t.rows] }))
  // Halve the rows each round: a few dozen stringifies at most, whatever one row weighs.
  while (threads.some((t) => t.rows.length > 0)) {
    for (const t of threads) {
      const drop = Math.ceil(t.rows.length / 2)
      t.rows.splice(0, drop)
      if (drop > 0) t.moreBefore = true
    }
    const kept = threads.filter((t) => t.rows.length > 0)
    const out = fits({ ...snapshot, threads: kept })
    if (out) return out
  }
  return fits({ ...snapshot, threads: [] })
}
