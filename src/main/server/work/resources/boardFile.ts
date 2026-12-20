import { strFromU8, strToU8, zipSync } from 'fflate'
import { boardText, readBoard, readLogEntry, trimLog, type Board, type BoardLogEntry } from '../../../../shared/board.ts'
import { readZip } from './zipRead.ts'

// A `.tcboard` is a zip: board.json (the board), ops.jsonl (the recent changes, for each side's Undo) and preview.md
// (the board as words, for search and `resource_read`). This module is loaded by the resource worker as well as the
// host, so it imports by relative path only.

const KB = 1024
/** The most a board may hold as board.json; an edit past it is refused. */
export const BOARD_JSON = 1024 * KB
/** The most of its log a board keeps: a thread's oldest changes go first, his newest 100 last. */
export const LOG_BYTES = 1024 * KB
/** The most a .tcboard may be on disk, and unpacked, before a byte of it is read or inflated. */
export const BOARD_FILE = 4096 * KB

const bytesOf = (e: BoardLogEntry) => new TextEncoder().encode(JSON.stringify(e)).length + 1

export function packBoard(board: Board, log: BoardLogEntry[]) {
  const words = boardText(board)
  const lines = trimLog(log, LOG_BYTES, bytesOf).map((e) => JSON.stringify(e))
  const json = strToU8(JSON.stringify(board))
  const bytes = zipSync({ 'board.json': json, 'ops.jsonl': strToU8(lines.join('\n')), 'preview.md': strToU8(words) }, { level: 1 })
  return { bytes, words, full: json.length > BOARD_JSON }
}

/** The board's two parts, or why they cannot be read. Every bound is checked before the work it bounds. */
export function boardEntries(bytes: Uint8Array) {
  return readZip(bytes, { entries: 3, total: BOARD_FILE, filter: (e) => wanted(e.name) })
}

const wanted = (name: string) => name === 'board.json' || name === 'ops.jsonl'
/** The zip's directory alone, inflating nothing: cheap enough for the host's main thread. Throws why it cannot be read. */
export function checkBoard(bytes: Uint8Array) {
  let total = 0
  readZip(bytes, {
    entries: 3,
    filter: (e) => {
      if (wanted(e.name) && (total += e.originalSize) > BOARD_FILE) throw new Error('This file is too large to open.')
      return false
    }
  })
}

export type Unpacked = { board: Board; log: BoardLogEntry[] } | { damaged: string }

/** A board that does not read whole is damaged, never an empty board: an edit saved over it would lose his work. */
export function unpackBoard(bytes: Uint8Array, title: string): Unpacked {
  let e: Record<string, Uint8Array>
  try {
    e = boardEntries(bytes)
  } catch (err) {
    return { damaged: (err as Error).message }
  }
  if (!e['board.json']) return { damaged: 'This file has no board in it.' }
  let raw: unknown
  try {
    raw = JSON.parse(strFromU8(e['board.json']))
  } catch {
    return { damaged: 'This board’s file is damaged.' }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { damaged: 'This board’s file is damaged.' }
  const board = readBoard(raw, title)
  const log: BoardLogEntry[] = []
  for (const line of e['ops.jsonl'] ? strFromU8(e['ops.jsonl']).split('\n') : []) {
    try {
      const entry = readLogEntry(JSON.parse(line))
      if (entry) log.push(entry)
    } catch {
      /* Skip a broken line. */
    }
  }
  return { board, log: trimLog(log) }
}
