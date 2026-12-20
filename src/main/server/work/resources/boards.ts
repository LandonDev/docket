import { randomBytes } from 'node:crypto'
import { strFromU8, strToU8, zipSync } from 'fflate'
import { applyOps, boardText, emptyBoard, readBoard, undoOps, type Board, type BoardEdit, type BoardLogEntry, type BoardOp } from '@shared/board'
import type { BoardAnswer, BoardPush } from '@shared/contract-board'
import type { MadeRow } from '@shared/contract-resources-made'
import { refKey } from '@shared/work/files'
import { saveFile } from '../files/save'
import { versionOf, withFileLocks } from '../files/write'
import { versionWord } from '../files/save'
import { fenced, type House } from './house'
import { file, readBytes } from './file'
import { entriesOf } from './pageFile'
import { fileRef, type RecordOf, type Store } from './store'
import { textThumbs } from './thumbs'

// A `.tcboard` is a zip: board.json (the board), ops.jsonl (the last 500 changes, for each side's Undo) and
// preview.md (the board as words, for search and `resource_read`). Edits are written in place under the
// resource's lock, in the order they arrive.

const KINDS = new Set(['boxes', 'arrows', 'notes'])
export function packBoard(board: Board, log: BoardLogEntry[]) {
  const words = boardText(board)
  const bytes = zipSync(
    {
      'board.json': strToU8(JSON.stringify(board)),
      'ops.jsonl': strToU8(log.map((e) => JSON.stringify(e)).join('\n')),
      'preview.md': strToU8(words)
    },
    { level: 1 }
  )
  return { bytes, words }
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
  async open(id: string): Promise<BoardAnswer> {
    const r = this.get(id)
    this.store.mark(r, 'seen')
    const { board } = unpackBoard(await readBytes(this.store, r), r.row.title)
    return { id, board, refused: [], ids: [] }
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
      const bytes = await readBytes(this.store, r)
      const expect = versionWord(await versionOf(r.path))
      const was = unpackBoard(bytes, r.row.title)
      const at = Date.now()
      const done = run(was.board, was.log, at)
      if (done.board === was.board) return { id, board: was.board, refused: done.refused, ids: [], before: was.board.rev }
      // Whatever an undo puts back passes the same reader as a stored board.
      const board = readBoard(done.board, r.row.title)
      const { bytes: next, words } = packBoard(board, done.log)
      fenced(this.store.ctx, r.house, r.path, r.row.private)
      const saved = await saveFile({ roots: [r.house.folder] }, refKey(fileRef(this.store.ctx, r.path)), r.path, next, expect)
      if ('conflict' in saved) throw new Error('The board changed while saving. Try again.')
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
