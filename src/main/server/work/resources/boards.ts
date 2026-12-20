import { createHash, randomBytes } from 'node:crypto'
import { closeSync, constants, existsSync, fsyncSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { applyOps, emptyBoard, readBoard, undoOps, type Board, type BoardEdit, type BoardLogEntry, type BoardOp } from '@shared/board'
import type { BoardAnswer, BoardPush, BoardVersion } from '@shared/contract-board'
import type { MadeRow } from '@shared/contract-resources-made'
import { refKey } from '@shared/work/files'
import { fileWritten, sameWord, saveFile, versionWord } from '../files/save'
import { withFileLocks } from '../files/write'
import { fenced, folderOf, short, type House } from './house'
import { file, readBytes } from './file'
import { reserveDaily } from './limits'
import { fileRef, type RecordOf, type Store } from './store'
import { textThumbs } from './thumbs'
import { archiveJob } from './archiveJobs'
import { BOARD_FILE, checkBoard, packBoard, type Unpacked } from './boardFile'

export { BOARD_FILE, BOARD_JSON, LOG_BYTES, packBoard } from './boardFile'

// A `.tcboard` in Resources (boardFile.ts holds its format). Edits are written under the resource's lock, in the order
// they arrive. Docket keeps the board's last good bytes and the versions before each thread's save in its own data,
// where no thread can write: a torn write or a damaged file opens from the good copy, and he can put any version back.

const HIM: MadeRow['by'] = { sessionId: '', title: 'You', provider: '', model: '', reasoning: null }
const newId = () => randomBytes(6).toString('base64url')
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
/** A thread's saves within this long of its last kept version share it. */
const VERSION_GAP = 5 * 60_000
const VERSIONS = 30

/** Test seams: the open and the write of an in-place save, so a test can swap the folder or tear the write. */
export const boardSeams = {
  open: (path: string, flags: number) => open(path, flags),
  write: async (fh: Awaited<ReturnType<typeof open>>, bytes: Uint8Array) => {
    await fh.write(bytes, 0, bytes.length, 0)
    await fh.truncate(bytes.length)
  }
}

/** A file in Docket's own data, whole or not at all. */
function writeWhole(path: string, bytes: Uint8Array) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.${newId()}.tmp`
  const fd = openSync(tmp, 'wx', 0o600)
  try {
    writeSync(fd, bytes)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(tmp, path)
  try {
    const dir = openSync(dirname(path), 'r')
    fsyncSync(dir)
    closeSync(dir)
  } catch {
    /* Windows cannot sync a folder. */
  }
}

type Loaded = { board: Board; log: BoardLogEntry[]; bytes: Uint8Array; expect: string; readOnly?: string; healed?: boolean }

export class Boards {
  private listeners = new Set<(p: BoardPush) => void>()
  private goodSha = new Map<string, string>()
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
      const got = await this.load(r)
      // A damaged file that the good copy can stand in for is put back at once.
      if (got.healed)
        await this.save(r, got.bytes, got.expect, Date.now(), got.board).catch((e: Error) => {
          got.readOnly = `This board's file is damaged and could not be repaired. ${e.message}`
        })
      return { id, board: got.board, refused: [], ids: [], ...(got.readOnly ? { readOnly: got.readOnly } : {}) }
    })
  }
  edit(id: string, by: string, ops: readonly BoardOp[], byTitle = '') {
    return this.change(id, by, byTitle, (board, log, at) => applyOps(board, log, ops, by, at, newId))
  }
  undo(id: string, by: string, byTitle = '') {
    return this.change(id, by, byTitle, (board, log, at) => undoOps(board, log, by, at) ?? { board, log, refused: ['Nothing of yours to undo.'], ids: [] })
  }
  /** The kept versions, newest first. */
  versions(id: string): { versions: BoardVersion[] } {
    this.get(id)
    return { versions: this.list(id).slice().reverse() }
  }
  /** Put a kept version back. The board as it stood is kept first, so a restore can itself be taken back. */
  restore(id: string, n: number) {
    return withFileLocks(['resource:' + id], async (): Promise<BoardAnswer & { before: number }> => {
      const r = this.get(id)
      const v = this.list(id).find((x) => x.n === n)
      const path = join(this.keep(id), `v-${n}.tcboard`)
      if (!v || !existsSync(path)) throw new Error('That version is no longer kept.')
      const got = await unpack(readFileSync(path), r.row.title)
      if ('damaged' in got) throw new Error('That version cannot be read.')
      const cur = await this.load(r)
      const at = Date.now()
      if (!cur.readOnly) this.keepVersion(r, cur, '', 'You', true)
      const board = { ...got.board, rev: Math.max(cur.board.rev, got.board.rev) + 1 }
      const log = cur.readOnly ? got.log : cur.log
      const { bytes, words } = packBoard(board, log)
      await this.save(r, bytes, cur.expect, at, board, words)
      for (const fn of this.listeners) fn({ push: 'board-changed', id, rev: board.rev, by: '', changed: [] })
      return { id, board, refused: [], ids: [], before: cur.board.rev }
    })
  }

  private change(id: string, by: string, byTitle: string, run: (b: Board, log: BoardLogEntry[], at: number) => BoardEdit) {
    return withFileLocks(['resource:' + id], async (): Promise<BoardAnswer & { before: number }> => {
      const r = this.get(id)
      const cur = await this.load(r)
      const rev = cur.board.rev
      // Nothing is ever saved over a board that did not read: it would lose what the file still holds.
      if (cur.readOnly) return { id, board: cur.board, refused: [`This board cannot be changed: ${cur.readOnly}`], ids: [], readOnly: cur.readOnly, before: rev }
      const at = Date.now()
      const done = run(cur.board, cur.log, at)
      if (done.board === cur.board && done.log === cur.log && !cur.healed) return { id, board: cur.board, refused: done.refused, ids: [], before: rev }
      // Whatever an undo puts back passes the same reader as a stored board.
      const board = done.board === cur.board ? cur.board : readBoard(done.board, r.row.title)
      const { bytes, words, full } = packBoard(board, done.log)
      if (full) return { id, board: cur.board, refused: ['This board is full. Remove something first.'], ids: [], before: rev }
      // A thread's saves count toward its filing for the day, as its other resources do, and keep what they replace.
      if (by) {
        reserveDaily(this.store.ctx.db, by, bytes.length)
        if (board !== cur.board) this.keepVersion(r, cur, by, byTitle)
      }
      await this.save(r, bytes, cur.expect, at, board, words)
      if (board.rev !== rev) {
        const last = done.log[done.log.length - 1]
        const changed = [...new Set(last?.rev === board.rev ? last.changes.map((c) => c.id) : [])]
        for (const fn of this.listeners) fn({ push: 'board-changed', id, rev: board.rev, by, changed })
      }
      return { id, board, refused: done.refused, ids: done.ids, before: rev }
    })
  }

  /** The board as the file holds it; else as the good copy holds it (`healed`); else empty with edits refused. */
  private async load(r: RecordOf): Promise<Loaded> {
    let bytes = new Uint8Array()
    let got: Unpacked | undefined
    try {
      bytes = await readBytes(this.store, r, BOARD_FILE)
    } catch (e) {
      got = { damaged: (e as Error).message }
    }
    // A worker that fails or runs out of time throws: that says nothing about the file.
    got ??= await unpack(bytes, r.row.title)
    const expect = versionWord({ size: bytes.length, mtimeMs: 0, sha256: sha(bytes) })
    if (!('damaged' in got)) {
      this.keepGood(r.row.id, bytes)
      return { ...got, bytes, expect }
    }
    const goodPath = join(this.keep(r.row.id), 'good.tcboard')
    if (existsSync(goodPath)) {
      const good = readFileSync(goodPath)
      const back = await unpack(good, r.row.title)
      if (!('damaged' in back)) return { ...back, bytes: good, expect, healed: true }
    }
    return { board: emptyBoard(r.row.title), log: [], bytes, expect, readOnly: got.damaged }
  }
  private async save(r: RecordOf, bytes: Uint8Array, expect: string, at: number, board: Board, words?: string) {
    fenced(this.store.ctx, r.house, r.path, r.row.private)
    await writeBoard(this.store, r, bytes, expect)
    this.keepGood(r.row.id, bytes)
    const info = fenced(this.store.ctx, r.house, r.path, r.row.private)!
    const next: RecordOf = { ...r, stamp: info.mtimeMs, row: { ...r.row, changedAt: at } }
    const text = words ?? packBoard(board, []).words
    this.store.put(next, text)
    this.store.savePreviews(next.row, textThumbs(next.row, text))
  }

  private keep(id: string) {
    return join(this.store.ctx.dataDir, 'resource-boards', short(id))
  }
  private keepGood(id: string, bytes: Uint8Array) {
    const s = sha(bytes)
    if (this.goodSha.get(id) === s) return
    const path = join(this.keep(id), 'good.tcboard')
    if (!existsSync(path) || sha(readFileSync(path)) !== s) writeWhole(path, bytes)
    this.goodSha.set(id, s)
  }
  private list(id: string): BoardVersion[] {
    try {
      const raw = JSON.parse(readFileSync(join(this.keep(id), 'versions.json'), 'utf8'))
      return Array.isArray(raw) ? raw.filter((v) => Number.isSafeInteger(v?.n) && typeof v.by === 'string') : []
    } catch {
      return []
    }
  }
  /** Keep the board as it stood before a save; a thread's run of saves shares one version. */
  private keepVersion(r: RecordOf, cur: Loaded, by: string, byTitle: string, always = false) {
    const id = r.row.id
    const all = this.list(id)
    const last = all[all.length - 1]
    if (!always && last && last.by === by && Date.now() - last.at < VERSION_GAP) return
    const n = (last?.n ?? 0) + 1
    writeWhole(join(this.keep(id), `v-${n}.tcboard`), cur.bytes)
    const next = [...all, { n, at: Date.now(), by, byTitle: byTitle.slice(0, 200), rev: cur.board.rev }]
    for (const old of next.splice(0, Math.max(0, next.length - VERSIONS))) rmSync(join(this.keep(id), `v-${old.n}.tcboard`), { force: true })
    writeWhole(join(this.keep(id), 'versions.json'), Buffer.from(JSON.stringify(next)))
  }
}

/**
 * Read a board's bytes. The zip's directory is checked here first, without inflating a byte, so a file that claims
 * billions of entries or lies about its sizes is refused at once; the inflating and parsing run in the resource worker.
 */
async function unpack(bytes: Uint8Array, title: string): Promise<Unpacked> {
  try {
    checkBoard(bytes)
  } catch (e) {
    return { damaged: (e as Error).message }
  }
  return archiveJob({ kind: 'readBoard', bytes, title })
}

const moved = () => new Error('The board changed while saving. Try again.')

/**
 * A board's bytes onto its file, bound to the house the way Resources binds every write (docs/agents/resources.md):
 * on Linux through the held Resources folder, which the replacing rename is relative to; elsewhere nothing is renamed
 * over the board, and the bytes go through a descriptor whose file was checked to be the board, holding the bytes
 * that were read, before one is written.
 */
async function writeBoard(store: Store, r: RecordOf, bytes: Uint8Array, expect: string) {
  const { ctx } = store
  const h = r.house
  if (process.platform === 'linux') {
    const dir = await boardSeams.open(h.folder, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
    try {
      const held = fstatSync(dir.fd)
      const bindWrite = (admitted: string) => {
        const current = lstatSync(folderOf(ctx, h))
        if (admitted !== r.path || held.ino !== current.ino || held.dev !== current.dev) throw moved()
        const pinned = '/proc/self/fd/' + dir.fd
        if (realpathSync(pinned) !== h.folder) throw moved()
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
  // O_NONBLOCK: a pipe swapped in for the board cannot hold the open.
  const fh = await boardSeams.open(r.path, constants.O_RDWR | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0))
  try {
    const st = await fh.stat()
    const info = fenced(ctx, h, r.path, r.row.private)
    if (!info || !st.isFile() || st.nlink !== 1 || st.ino !== info.ino || st.dev !== info.dev || st.size > BOARD_FILE) throw moved()
    // The version is hashed through the descriptor, so it is the file about to be written that is compared.
    const held = new Uint8Array(st.size)
    if (st.size) await fh.read(held, 0, st.size, 0)
    if (!sameWord(versionWord({ size: st.size, mtimeMs: 0, sha256: sha(held) }), expect)) throw moved()
    await boardSeams.write(fh, bytes)
    await fh.sync()
  } finally {
    await fh.close()
  }
  fileWritten(r.path)
}
