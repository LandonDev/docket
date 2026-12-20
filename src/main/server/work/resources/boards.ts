import { randomBytes } from 'node:crypto'
import { constants, fstatSync, lstatSync, realpathSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { applyOps, boardText, emptyBoard, readBoard, undoOps, type Board, type BoardEdit, type BoardLogEntry, type BoardOp } from '@shared/board'
import type { BoardAnswer, BoardPush } from '@shared/contract-board'
import type { MadeRow } from '@shared/contract-resources-made'
import { refKey } from '@shared/work/files'
import { fileWritten, sameWord, saveFile, versionWord } from '../files/save'
import { versionOf, withFileLocks } from '../files/write'
import { fenced, folderOf, type House } from './house'
import { file, readBytes } from './file'
import { reserveDaily } from './limits'
import { fileRef, type RecordOf, type Store } from './store'
import { textThumbs } from './thumbs'

// A `.tcboard` is a zip: board.json (the board), ops.jsonl (the last 500 changes, for each side's Undo) and
// preview.md (the board as words, for search and `resource_read`). Edits are written in place under the
// resource's lock, in the order they arrive. Every size is bounded, so reading and writing one stays small work.

const KB = 1024
/** The most a board may hold as board.json; an edit past it is refused. */
export const BOARD_JSON = 1024 * KB
/** The most of its log a board keeps: the oldest changes go first. */
export const LOG_BYTES = 1024 * KB
/** The most a .tcboard may be on disk, and unpacked, before a byte of it is read or inflated. */
export const BOARD_FILE = 4096 * KB

const KINDS = new Set(['boxes', 'arrows', 'notes'])
export function packBoard(board: Board, log: BoardLogEntry[]) {
  const words = boardText(board)
  const lines = log.map((e) => JSON.stringify(e))
  let size = lines.reduce((n, l) => n + Buffer.byteLength(l) + 1, 0)
  while (size > LOG_BYTES && lines.length) size -= Buffer.byteLength(lines.shift()!) + 1
  const json = strToU8(JSON.stringify(board))
  const bytes = zipSync({ 'board.json': json, 'ops.jsonl': strToU8(lines.join('\n')), 'preview.md': strToU8(words) }, { level: 1 })
  return { bytes, words, full: json.length > BOARD_JSON }
}
function entriesOf(bytes: Uint8Array) {
  let size = 0
  return unzipSync(bytes, {
    filter: (e) => {
      if (e.name !== 'board.json' && e.name !== 'ops.jsonl') return false
      size += e.originalSize
      if (size > BOARD_FILE) throw new Error('This board is too large to open.')
      return true
    }
  })
}
export function unpackBoard(bytes: Uint8Array, title: string) {
  const e = entriesOf(bytes)
  let raw: unknown = null
  try {
    raw = e['board.json'] ? JSON.parse(strFromU8(e['board.json'])) : null
  } catch {
    /* A broken board opens empty under its title. */
  }
  const board = readBoard(raw, title)
  const log: BoardLogEntry[] = []
  for (const line of e['ops.jsonl'] ? strFromU8(e['ops.jsonl']).split('\n') : []) {
    try {
      const x = JSON.parse(line)
      const ok =
        Number.isInteger(x?.rev) &&
        typeof x.by === 'string' &&
        Array.isArray(x.changes) &&
        x.changes.every(
          (c: { kind: unknown; id: unknown; before: unknown; after: unknown }) =>
            KINDS.has(String(c?.kind)) &&
            typeof c.id === 'string' &&
            (c.before === null || typeof c.before === 'object') &&
            (c.after === null || typeof c.after === 'object')
        )
      if (ok) log.push({ rev: x.rev, by: x.by, at: Number(x.at) || 0, changes: x.changes, ...(Number.isInteger(x.undoes) ? { undoes: x.undoes } : {}), ...(x.undone === true ? { undone: true } : {}) })
    } catch {
      /* Skip a broken line. */
    }
  }
  return { board, log: log.slice(-500) }
}

const HIM: MadeRow['by'] = { sessionId: '', title: 'You', provider: '', model: '', reasoning: null }
const newId = () => randomBytes(6).toString('base64url')

export class Boards {
  private listeners = new Set<(p: BoardPush) => void>()
  constructor(private store: Store) {}
  onChange(fn: (p: BoardPush) => void) {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }
  make(house: House, title: string, by: MadeRow['by'] = HIM) {
    const { bytes, words } = packBoard(emptyBoard(title), [])
    return file(this.store, { house, by, source: by.sessionId ? 'tool' : 'folder', title, ext: '.tcboard', bytes, words })
  }
  /** A board of this host, never one in Trash or outside its house. */
  get(id: string) {
    const r = this.store.get(id)
    if (!r || !this.store.visible(r) || !/\.tcboard$/i.test(r.path)) throw new Error('This board has moved or is in Trash.')
    return r
  }
  /** Read under the board's lock: off Linux a save writes in place, and a read beside it would see half a file. */
  open(id: string): Promise<BoardAnswer> {
    return withFileLocks(['resource:' + id], async () => {
      const r = this.get(id)
      this.store.mark(r, 'seen')
      const { board } = unpackBoard(await readBytes(this.store, r, BOARD_FILE), r.row.title)
      return { id, board, refused: [], ids: [] }
    })
  }
  edit(id: string, by: string, ops: readonly BoardOp[]) {
    return this.change(id, by, (board, log, at) => applyOps(board, log, ops, by, at, newId))
  }
  undo(id: string, by: string) {
    return this.change(id, by, (board, log, at) => undoOps(board, log, by, at) ?? { board, log, refused: ['Nothing of yours to undo.'], ids: [] })
  }
  private change(id: string, by: string, run: (b: Board, log: BoardLogEntry[], at: number) => BoardEdit) {
    return withFileLocks(['resource:' + id], async (): Promise<BoardAnswer & { before: number }> => {
      const r = this.get(id)
      const bytes = await readBytes(this.store, r, BOARD_FILE)
      const expect = versionWord(await versionOf(r.path))
      const was = unpackBoard(bytes, r.row.title)
      const at = Date.now()
      const done = run(was.board, was.log, at)
      if (done.board === was.board) return { id, board: was.board, refused: done.refused, ids: [], before: was.board.rev }
      // Whatever an undo puts back passes the same reader as a stored board.
      const board = readBoard(done.board, r.row.title)
      const { bytes: next, words, full } = packBoard(board, done.log)
      if (full) return { id, board: was.board, refused: ['This board is full. Remove something first.'], ids: [], before: was.board.rev }
      // A thread's saves count toward its filing for the day, as its other resources do.
      if (by) reserveDaily(this.store.ctx.db, by, next.length)
      fenced(this.store.ctx, r.house, r.path, r.row.private)
      await writeBoard(this.store, r, next, expect)
      await this.saved(r, at, words)
      const last = done.log[done.log.length - 1]
      const changed = [...new Set(last?.rev === board.rev ? last.changes.map((c) => c.id) : [])]
      for (const fn of this.listeners) fn({ push: 'board-changed', id, rev: board.rev, by, changed })
      return { id, board, refused: done.refused, ids: done.ids, before: was.board.rev }
    })
  }
  private async saved(r: RecordOf, at: number, words: string) {
    const info = fenced(this.store.ctx, r.house, r.path, r.row.private)!
    const next: RecordOf = { ...r, stamp: info.mtimeMs, row: { ...r.row, changedAt: at } }
    this.store.put(next, words)
    this.store.savePreviews(next.row, textThumbs(next.row, words))
  }
}

const moved = () => new Error('The board changed while saving. Try again.')

/**
 * A board's bytes onto its file, bound to the house the way Resources binds every write (docs/agents/resources.md):
 * on Linux through the held Resources folder, which the replacing rename is relative to; elsewhere nothing is renamed
 * over the board, and the bytes go through a descriptor whose file was checked to be the board before one is written.
 */
async function writeBoard(store: Store, r: RecordOf, bytes: Uint8Array, expect: string) {
  const { ctx } = store
  const h = r.house
  if (process.platform === 'linux') {
    const dir = await open(h.folder, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
    try {
      const held = fstatSync(dir.fd)
      const bindWrite = (admitted: string) => {
        const current = lstatSync(folderOf(ctx, h))
        if (admitted !== r.path || held.ino !== current.ino || held.dev !== current.dev) throw new Error('The Resources folder changed while saving.')
        const pinned = '/proc/self/fd/' + dir.fd
        if (realpathSync(pinned) !== h.folder) throw new Error('The Resources folder moved.')
        return join(pinned, basename(r.path))
      }
      const saved = await saveFile({ roots: [h.root], bindWrite }, refKey(fileRef(ctx, r.path)), r.path, bytes, expect)
      if ('conflict' in saved) throw moved()
      bindWrite(r.path)
    } finally {
      await dir.close()
    }
    return
  }
  const fh = await open(r.path, constants.O_RDWR | constants.O_NOFOLLOW)
  try {
    const st = await fh.stat()
    const info = fenced(ctx, h, r.path, r.row.private)
    if (!info || !st.isFile() || st.nlink !== 1 || st.ino !== info.ino || st.dev !== info.dev) throw moved()
    if (!sameWord(versionWord(await versionOf(r.path)), expect)) throw moved()
    await fh.write(bytes, 0, bytes.length, 0)
    await fh.truncate(bytes.length)
    await fh.sync()
  } finally {
    await fh.close()
  }
  fileWritten(r.path)
}
