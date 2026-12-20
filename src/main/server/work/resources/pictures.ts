import { randomUUID } from 'node:crypto'
import { accessSync, constants } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { extname } from 'node:path'
import {
  NOTE_ANSWERS_MAX,
  PICTURE_BYTES_MAX,
  PictureSetDoc,
  SET_NOTES_MAX,
  SET_PICTURES_MAX,
  type PictureOp,
  type PictureSetView
} from '@shared/contract-resources-pictures'
import { bytesUrl } from '../../media'
import { openChecked } from '../../taskLog'
import { withFileLocks } from '../files/write'
import { archiveJob } from './archiveJobs'
import { file, readBytes } from './file'
import { fenced } from './house'
import { CALL_BYTES } from './limits'
import { pictureType } from './pageFile'
import { bufferSource, fileSource, hashOf, SET_FILE_BYTES, SET_JSON_BYTES, zipEntry, zipList, zipRaw, type Source } from './setFile'
import type { RecordOf, Store } from './store'
export { setWords } from './setFile'

// A picture set (`.tcpics`): set.json, its pictures by hash, and preview.md, the words search reads
// (empty for a private set). docs/agents/resources.md "Picture sets".

type Entries = Record<string, Uint8Array>
export type Who = {
  /** `you` for his window, else the thread's id */
  by: string
  /** the bytes an `add` op names; refuses in words what this caller may not add */
  add(op: Extract<PictureOp, { op: 'add' }>): Promise<Uint8Array>
}

export const entryOf = (bytes: Uint8Array) => 'pictures/' + hashOf(bytes) + '.' + pictureType(bytes)

/** Width and height from a PNG, GIF, WebP or JPEG header; undefined where it does not say. */
export function pictureSize(bytes: Uint8Array): { w: number; h: number } | undefined {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const type = pictureType(b)
  if (type === 'png' && b.length >= 24) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }
  if (type === 'gif' && b.length >= 10) return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) }
  if (type === 'webp' && b.length >= 30) {
    const chunk = b.toString('ascii', 12, 16)
    if (chunk === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff }
    if (chunk === 'VP8L') {
      const bits = b.readUInt32LE(21)
      return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 }
    }
    if (chunk === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) }
  }
  if (type === 'jpeg')
    for (let i = 2; i + 9 < b.length; ) {
      if (b[i] !== 0xff) return undefined
      const marker = b[i + 1]
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) }
      i += 2 + b.readUInt16BE(i + 2)
    }
  return undefined
}

const gonePicture = 'That picture is no longer in this set.'
const goneNote = 'That note is no longer in this set.'
function newId(taken: Set<string>) {
  for (;;) {
    const id = randomUUID().slice(0, 8)
    if (!taken.has(id)) return id
  }
}

/** The ops as one change: all of them or none, the set's rev raised once. */
export async function applyOps(doc: PictureSetDoc, ops: readonly PictureOp[], who: Who, now = Date.now()) {
  const next = structuredClone(doc)
  const added: Entries = {}
  const rev = doc.rev + 1
  const taken = new Set([...next.pictures.map((p) => p.id), ...next.notes.map((n) => n.id)])
  const picture = (id: string) => next.pictures.find((p) => p.id === id) ?? fail(gonePicture)
  const note = (id: string) => next.notes.find((n) => n.id === id) ?? fail(goneNote)
  for (const op of ops) {
    switch (op.op) {
      case 'add': {
        if (next.pictures.length >= SET_PICTURES_MAX) fail(`A set holds ${SET_PICTURES_MAX} pictures at most.`)
        const bytes = await who.add(op)
        if (bytes.length > PICTURE_BYTES_MAX) fail('That picture is too large.')
        const entry = entryOf(bytes)
        added[entry] = bytes
        const id = newId(taken)
        taken.add(id)
        const at = Math.min(op.at ?? next.pictures.length, next.pictures.length)
        next.pictures.splice(at, 0, { id, entry, ...pictureSize(bytes), label: op.label || undefined, caption: op.caption || undefined, by: who.by, at: now })
        break
      }
      case 'remove':
        if (!op.picture === !op.note) fail('Name a picture or a note.')
        if (op.picture) {
          picture(op.picture)
          next.pictures = next.pictures.filter((p) => p.id !== op.picture)
          next.notes = next.notes.filter((n) => n.picture !== op.picture)
        } else {
          note(op.note!)
          next.notes = next.notes.filter((n) => n.id !== op.note)
        }
        break
      case 'order': {
        const named = [...new Set(op.pictures)].map(picture)
        next.pictures = [...named, ...next.pictures.filter((p) => !named.includes(p))]
        break
      }
      case 'caption': {
        const p = picture(op.picture)
        if (op.label !== undefined) p.label = op.label || undefined
        if (op.caption !== undefined) p.caption = op.caption || undefined
        break
      }
      case 'layout':
        next.layout = op.layout
        break
      case 'note': {
        picture(op.picture)
        if (next.notes.length >= SET_NOTES_MAX) fail(`A set holds ${SET_NOTES_MAX} notes at most.`)
        const id = newId(taken)
        taken.add(id)
        next.notes.push({ id, picture: op.picture, x: op.x, y: op.y, text: op.text, by: who.by, at: now, rev, answers: [] })
        break
      }
      case 'answer': {
        const n = note(op.note)
        if (n.answers.length >= NOTE_ANSWERS_MAX) fail('This note has as many answers as it can hold.')
        n.answers.push({ text: op.text, by: who.by, at: now })
        n.rev = rev
        break
      }
      case 'done': {
        const n = note(op.note)
        n.done = op.done || undefined
        n.rev = rev
      }
    }
  }
  next.rev = rev
  return { doc: PictureSetDoc.parse(next), added }
}
function fail(words: string): never {
  throw new Error(words)
}

const unreadable = 'This picture set cannot be read.'
/** Packed in the resource worker, under its time and heap limits. */
async function pack(doc: PictureSetDoc, all: Entries) {
  const entries: Entries = {}
  let total = 0
  for (const p of doc.pictures) {
    entries[p.entry] = all[p.entry] ?? fail('A picture of this set is missing.')
    total += entries[p.entry].length
  }
  if (total > CALL_BYTES) fail('A set can be at most 100 MB.')
  return archiveJob({ kind: 'packSet', doc, entries }).catch(() => fail('This picture set could not be saved.'))
}

/** A new set's bytes, before it is filed. */
export async function newSet(title: string, ops: readonly PictureOp[], who: Who, privateSet = false) {
  const empty: PictureSetDoc = { format: 2, title: title.slice(0, 200), layout: 'one', pictures: [], notes: [], rev: 0, private: privateSet || undefined }
  const { doc, added } = await applyOps(empty, ops, who)
  if (!doc.pictures.length) fail('Add a picture first.')
  return { doc, ...(await pack(doc, added)), first: added[doc.pictures[0].entry] }
}

export const isSet = (r: RecordOf) => r.row.kind === 'looks' && extname(r.path).toLowerCase() === '.tcpics'
const count = (r: RecordOf, n: number) => {
  const noun = r.row.count?.noun.startsWith('look') ? 'look' : 'picture'
  return { n, noun: n === 1 ? noun : noun + 's' }
}

/**
 * Only this host vouches for who wrote what: it keeps the hash of the set.json it last wrote. A set it did not write
 * (made outside Docket, or rewritten in place) names its maker for every picture, note and answer, else `someone`.
 */
export function vouch(store: Store, id: string, sum: string) {
  store.db.prepare('INSERT INTO resource_set_sums(id,sum) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET sum=excluded.sum').run(id, sum)
}
function vouched(store: Store, r: RecordOf, doc: PictureSetDoc, sum: string): PictureSetDoc {
  if (store.db.prepare('SELECT sum FROM resource_set_sums WHERE id=?').get(r.row.id)?.sum === sum) return doc
  const maker = r.row.by.sessionId
  const by = maker && maker !== 'you' ? maker : 'someone'
  return {
    ...doc,
    pictures: doc.pictures.map((p) => ({ ...p, by })),
    notes: doc.notes.map((n) => ({ ...n, by, answers: n.answers.map((a) => ({ ...a, by })) }))
  }
}

/** The set's file, opened once by its fenced real path: one link, a set's size at most. */
async function withSetFile<T>(store: Store, r: RecordOf, f: (src: Source) => Promise<T>) {
  if (r.trash) fail('This file is in Trash.')
  fenced(store.ctx, r.house, r.path, r.row.private)
  const opened = await openChecked(r.path, (p) => p === r.path)
  if (!opened) fail('This picture set has moved or is in Trash.')
  try {
    if (opened!.st.nlink !== 1 || opened!.st.size > SET_FILE_BYTES) fail(unreadable)
    return await f(fileSource(opened!.fh, opened!.st.size))
  } finally {
    await opened!.fh.close()
  }
}

/** set.json from the directory, parsed in the worker; every picture it names must be in the zip. */
async function loadSet(store: Store, r: RecordOf, src: Source) {
  const list = await zipList(src)
  const json = list.get('set.json')
  if (!json || json.usize > SET_JSON_BYTES) fail(unreadable)
  const raw = await zipRaw(src, json!)
  const { doc, sum } = await archiveJob({ kind: 'readSet', raw, method: json!.method, size: json!.usize }).catch(() => fail(unreadable))
  for (const p of doc.pictures) {
    const e = list.get(p.entry)
    if (!e || e.usize > PICTURE_BYTES_MAX) fail('A picture of this set is missing.')
  }
  return { doc: vouched(store, r, doc, sum), list }
}
/** A set as its host may show it, read entry by entry: never the whole file at once. */
export const readSetFile = (store: Store, r: RecordOf) => withSetFile(store, r, async (src) => (await loadSet(store, r, src)).doc)

type Listener = (id: string, rev: number) => void
const listeners = new Set<Listener>()
/** Every set this host changes, whoever changed it: a window that shows it reads it again. */
export function onSetChange(f: Listener) {
  listeners.add(f)
  return () => void listeners.delete(f)
}

/** Off Linux a set is read and made, not edited: no folder handle addresses its replace there. A test turns it on. */
export const sets = { editable: process.platform === 'linux' }

type Change = (doc: PictureSetDoc) => Promise<{ doc: PictureSetDoc; added: Entries } | null>
/** Read, change and write one set. `allow` (a thread's reach) refuses a set kept where the thread may not edit. */
export function editSet(store: Store, id: string, ops: readonly PictureOp[], who: Who, allow?: (r: RecordOf) => boolean) {
  return changeSet(store, id, (doc) => applyOps(doc, ops, who), allow)
}
/**
 * One edit at a time per set, read to write. The write is R2's `file()`: the folder held open, the stamp and version
 * checked, the last good bytes staged in the Files journal, through the held folder. A set that does not parse is never
 * saved over. The set keeps its maker and source. Off Linux nothing addresses that write yet, so it is refused before
 * the set is opened.
 */
export function changeSet(store: Store, id: string, change: Change, allow?: (r: RecordOf) => boolean) {
  if (!sets.editable) return Promise.reject(new Error('On this computer a picture set can be read and made, not edited yet.'))
  return withFileLocks(['pictures:' + id], async () => {
    const r = store.get(id)
    if (!r || !store.visible(r) || !isSet(r) || (allow && !allow(r))) throw new Error('This picture set has moved or is in Trash.')
    const src = bufferSource(await readBytes(store, r, SET_FILE_BYTES))
    const { doc, list } = await loadSet(store, r, src)
    const next = await change(doc)
    if (!next) return { r, doc }
    next.doc.private = r.row.private || undefined
    const all: Entries = { ...next.added }
    for (const p of next.doc.pictures) all[p.entry] ??= await zipEntry(src, list.get(p.entry)!)
    const { bytes, words, sum } = await pack(next.doc, all)
    const out = await file(store, {
      id,
      house: r.house,
      by: r.row.by,
      source: r.source,
      title: r.row.title,
      ext: '.tcpics',
      sourceBytes: 0,
      bytes,
      words,
      private: r.row.private,
      picture: next.doc.pictures.length ? all[next.doc.pictures[0].entry] : undefined,
      count: count(r, next.doc.pictures.length)
    })
    vouch(store, id, sum)
    for (const f of listeners) f(id, next.doc.rev)
    return { r: out, doc: next.doc }
  })
}

// Unpacked pictures by the file's identity: a changed set is a new key. One read per picture in flight.
const CACHE_BYTES = 64 * 1024 * 1024
const cache = new Map<string, Uint8Array>()
let cached = 0
const reading = new Map<string, Promise<Uint8Array | null>>()
function remember(key: string, bytes: Uint8Array) {
  if (cache.has(key) || bytes.length > CACHE_BYTES / 4) return
  cache.set(key, bytes)
  cached += bytes.length
  for (const [k, v] of cache) {
    if (cached <= CACHE_BYTES) break
    cache.delete(k)
    cached -= v.length
  }
}

/**
 * One picture's bytes for the asset scheme. At every fetch the set must still be visible in its house (the Work path
 * fence, the real path, no link); a miss reads that one entry through the held file, and its bytes must be its hash.
 */
export function pictureReader(store: Store, id: string, entry: string) {
  return async () => {
    const r = store.get(id)
    if (!r || !store.visible(r) || !isSet(r)) return null
    const st = await lstat(r.path).catch(() => null)
    if (!st) return null
    const key = [id, entry, st.dev, st.ino, st.size, st.mtimeMs].join(':')
    const hit = cache.get(key)
    if (hit) return hit
    let p = reading.get(key)
    if (!p) {
      p = withSetFile(store, r, async (src) => {
        if (src.size !== st.size) return null
        const e = (await zipList(src)).get(entry)
        if (!e || e.usize > PICTURE_BYTES_MAX) return null
        const bytes = await zipEntry(src, e)
        return entryOf(bytes) === entry ? bytes : null
      })
        .catch(() => null)
        .finally(() => reading.delete(key))
      reading.set(key, p)
    }
    const bytes = await p
    if (bytes) remember(key, bytes)
    return bytes
  }
}

/** Whether his edits can be written: on Linux, the set in reach of its house and its file writable. */
function editableOf(store: Store, r: RecordOf) {
  if (!sets.editable) return false
  try {
    if (!fenced(store.ctx, r.house, r.path, r.row.private)) return false
    accessSync(r.path, constants.W_OK)
    return true
  } catch {
    return false
  }
}

/** The set as his window reads it, each picture behind a token of this host's asset scheme. */
export function viewOf(store: Store, r: RecordOf, doc: PictureSetDoc, names: (id: string) => string | undefined): PictureSetView {
  const who: Record<string, string> = {}
  for (const by of [...doc.pictures.map((p) => p.by), ...doc.notes.flatMap((n) => [n.by, ...n.answers.map((a) => a.by)])]) {
    const name = by === 'you' || by === 'someone' ? undefined : names(by)
    if (name) who[by] = name
  }
  return {
    id: r.row.id,
    title: r.row.title,
    rev: doc.rev,
    layout: doc.layout,
    private: !!r.row.private,
    editable: editableOf(store, r),
    pictures: doc.pictures.map(({ entry, ...p }) => ({
      ...p,
      src: bytesUrl('tcpics:' + r.row.id + ':' + entry, p.id + entry.slice(entry.lastIndexOf('.')), 'image/' + entry.slice(entry.lastIndexOf('.') + 1), pictureReader(store, r.row.id, entry))
    })),
    notes: doc.notes,
    names: who
  }
}

/** A set as a thread reads it: ids, words and spots, no pictures. */
export function outlineOf(doc: PictureSetDoc) {
  return {
    rev: doc.rev,
    layout: doc.layout,
    pictures: doc.pictures.map(({ id, label, caption, w, h }) => ({ id, label, caption, w, h })),
    notes: doc.notes.map(({ id, picture, x, y, text, by, done, answers }) => ({ id, picture, x, y, text, by, done, answers }))
  }
}

/** A thread's newly pinned looks join its looks set at the end; what he changed in the set stays. */
export function addLooks(store: Store, id: string, by: string, looks: readonly { id: string; label?: string; caption?: string; at: number; data: Uint8Array }[]) {
  return changeSet(store, id, async (doc) => {
    const newest = Math.max(0, ...doc.pictures.map((p) => p.at))
    const fresh = looks.filter((l) => l.at > newest && !doc.pictures.some((p) => p.id === l.id))
    if (!fresh.length) return null
    const next = structuredClone(doc)
    const added: Entries = {}
    for (const l of fresh.slice(0, SET_PICTURES_MAX - next.pictures.length)) {
      const entry = entryOf(l.data)
      added[entry] = l.data
      const label = l.label?.trim().slice(0, 200) || undefined
      const caption = l.caption?.trim().slice(0, 4000) || undefined
      next.pictures.push({ id: l.id.slice(0, 64), entry, ...pictureSize(l.data), label, caption, by, at: l.at })
    }
    next.rev++
    return { doc: PictureSetDoc.parse(next), added }
  })
}
