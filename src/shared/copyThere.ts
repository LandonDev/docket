/**
 * Open on… and Copy to… another of his computers (plan two's N6, docs/agents/several-computers.md "Open there, copy
 * there"). Both are rows of plan one's manage table (shared/manage.ts): a window sends them on its relayed lane to that
 * computer, the box asks `mayAct` and the computer asks it again. Open names a thread, or a file that an earlier copy
 * put in that computer's `~/Docket/Received`; that computer's Docket opens it in its own window and viewer, never
 * through the system's opener. A copy is a file of the window's own computer, read there in pieces (`copy.read`, local)
 * and sent on as `copy.piece` up to `COPY_LIMIT`; onto the giver it waits for his press there (`copy.decide`).
 */

/** The largest file a copy carries. */
export const COPY_LIMIT = 64 * 1024 * 1024
/** One piece's bytes before base64: well under a relayed frame. */
export const PIECE_BYTES = 512 * 1024
/** Where a copy lands under that computer's home. */
export const RECEIVED_DIR = ['Docket', 'Received'] as const

/** A copy's id: the window's, one per copy. */
export const COPY_ID = /^[A-Za-z0-9_-]{8,64}$/

/** A file's name as it lands: the last part of what the sender said, no separators, control characters or leading dots. */
export function receivedName(name: string): string {
  const last = name.split(/[\\/]/).pop() ?? ''
  // eslint-disable-next-line no-control-regex
  const clean = last.replace(/[\u0000-\u001f\u007f:*?"<>|]/g, '').replace(/^[.\s]+/, '').trim().slice(0, 200)
  return clean || 'file'
}

/** The next free name in a folder: "report.pdf", then "report 2.pdf", "report 3.pdf". */
export function freeName(name: string, taken: (candidate: string) => boolean): string {
  if (!taken(name)) return name
  const dot = name.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  for (let n = 2; ; n++) {
    const candidate = `${stem} ${n}${ext}`
    if (!taken(candidate)) return candidate
  }
}

/** A copy waiting on the giver for his press. `from`: the sending computer's env id, when the box vouched for one. */
export interface HeldCopy {
  id: string
  name: string
  size: number
  from: string | null
  at: number
}

/** `copy.piece`'s answer: more to come, landed at `path`, or held on the giver for his press. */
export type CopyPieceResult = { done: false } | { done: true; path: string } | { done: true; held: true }

/** "2.4 MB": a size in his words. */
export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`
  const units = ['KB', 'MB', 'GB']
  let n = bytes / 1024
  let unit = 0
  while (n >= 1024 && unit < units.length - 1) {
    n /= 1024
    unit++
  }
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units[unit]}`
}
