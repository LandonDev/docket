import { createHash, randomUUID } from 'node:crypto'
import { extname } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import {
  NOTE_ANSWERS_MAX,
  PICTURE_BYTES_MAX,
  PictureSetDoc,
  SET_NOTES_MAX,
  SetNote,
  SET_PICTURES_MAX,
  type PictureOp,
  type PictureSetView
} from '@shared/contract-resources-pictures'
import { bytesUrl } from '../../media'
import { withFileLocks } from '../files/write'
import { file, readBytes } from './file'
import { CALL_BYTES } from './limits'
import { entriesOf, pictureType } from './pageFile'
import type { RecordOf, Store } from './store'

// A picture set (`.tcpics`): set.json, its pictures by hash, and preview.md, the words search reads
// (empty for a private set). docs/agents/resources.md "Picture sets".

type Entries = Record<string, Uint8Array>
export type Who = {
  /** `you` for his window, else the thread's id */
  by: string
  /** the bytes an `add` op names; refuses in words what this caller may not add */
  add(op: Extract<PictureOp, { op: 'add' }>): Promise<Uint8Array>
}

const hashOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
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

/** set.json and its pictures. */
export function readSet(bytes: Uint8Array) {
  const entries = entriesOf(bytes)
  const json = entries['set.json']
  if (!json) throw new Error('This picture set cannot be read.')
  const doc = setDocOf(JSON.parse(strFromU8(json)))
  for (const p of doc.pictures) if (!entries[p.entry]) throw new Error('A picture of this set is missing.')
  return { doc, entries }
}

/** A set's own JSON as today's doc, R2's format read as the new one. */
export function setDocOf(raw: any) {
  if (raw?.format === 1) {
    // R2's sets: a picture's caption is its label and its note its caption; a prototype's notes are not notes on a spot.
    raw.format = 2
    if (typeof raw.title === 'string') raw.title = raw.title.slice(0, 200)
    if (Array.isArray(raw.pictures))
      raw.pictures = raw.pictures.map(({ caption, note, ...p }: Record<string, unknown>) => ({
        ...p,
        label: typeof caption === 'string' ? caption.slice(0, 200) || undefined : undefined,
        caption: typeof note === 'string' ? note.slice(0, 4000) || undefined : undefined
      }))
    raw.notes = Array.isArray(raw.notes) ? raw.notes.filter((n: unknown) => SetNote.safeParse(n).success) : []
    if (raw.private === false) delete raw.private
  }
  const parsed = PictureSetDoc.safeParse(raw)
  if (!parsed.success) throw new Error('This picture set cannot be read.')
  return parsed.data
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

/** The words search reads: the title, labels, captions, notes and answers; none for a private set. */
export function setWords(doc: PictureSetDoc) {
  if (doc.private) return ''
  const notes = doc.notes.flatMap((n) => [n.text, ...n.answers.map((a) => a.text)])
  return [doc.title, ...doc.pictures.flatMap((p) => [p.label, p.caption]), ...notes].filter(Boolean).join('\n')
}

/** The zip: set.json, the pictures the set still names (a removed one leaves with its last use), preview.md. */
export function packSet(doc: PictureSetDoc, entries: Entries) {
  const out: Entries = {}
  let total = 0
  for (const p of doc.pictures) {
    out[p.entry] = entries[p.entry] ?? fail('A picture of this set is missing.')
    total += out[p.entry].length
  }
  if (total > CALL_BYTES) fail('A set can be at most 100 MB.')
  const words = setWords(doc)
  out['set.json'] = strToU8(JSON.stringify(doc))
  out['preview.md'] = strToU8(words)
  return { bytes: zipSync(out, { level: 1 }), words }
}

/** A new set's bytes, before it is filed. */
export async function newSet(title: string, ops: readonly PictureOp[], who: Who, privateSet = false) {
  const empty: PictureSetDoc = { format: 2, title: title.slice(0, 200), layout: 'one', pictures: [], notes: [], rev: 0, private: privateSet || undefined }
  const { doc, added } = await applyOps(empty, ops, who)
  if (!doc.pictures.length) fail('Add a picture first.')
  return { doc, ...packSet(doc, added), first: added[doc.pictures[0].entry] }
}

export const isSet = (r: RecordOf) => r.row.kind === 'looks' && extname(r.path).toLowerCase() === '.tcpics'
const count = (r: RecordOf, n: number) => {
  const noun = r.row.count?.noun.startsWith('look') ? 'look' : 'picture'
  return { n, noun: n === 1 ? noun : noun + 's' }
}

type Listener = (id: string, rev: number) => void
const listeners = new Set<Listener>()
/** Every set this host changes, whoever changed it: a window that shows it reads it again. */
export function onSetChange(f: Listener) {
  listeners.add(f)
  return () => void listeners.delete(f)
}

type Change = (doc: PictureSetDoc) => Promise<{ doc: PictureSetDoc; added: Entries } | null>
/** Read, change and write one set. `allow` (a thread's reach) refuses a set kept where the thread may not edit. */
export function editSet(store: Store, id: string, ops: readonly PictureOp[], who: Who, allow?: (r: RecordOf) => boolean) {
  return changeSet(store, id, (doc) => applyOps(doc, ops, who), allow)
}
/**
 * One edit at a time per set, read to write. The write is R2's `file()`: the folder held open, the stamp and version
 * checked, the old bytes journaled for undo, and a replace refused off Linux. The set keeps its maker and source.
 */
export function changeSet(store: Store, id: string, change: Change, allow?: (r: RecordOf) => boolean) {
  return withFileLocks(['pictures:' + id], async () => {
    const r = store.get(id)
    if (!r || !store.visible(r) || !isSet(r) || (allow && !allow(r))) throw new Error('This picture set has moved or is in Trash.')
    const { doc, entries } = readSet(await readBytes(store, r))
    const next = await change(doc)
    if (!next) return { r, doc }
    next.doc.private = r.row.private || undefined
    const all = { ...entries, ...next.added }
    const { bytes, words } = packSet(next.doc, all)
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
    for (const f of listeners) f(id, next.doc.rev)
    return { r: out, doc: next.doc }
  })
}

/**
 * One picture's bytes for the asset scheme, read again at every fetch: the set must still be visible in its house
 * (the Work path fence, the real path, no link), the picture still in it, and its bytes still its hash.
 */
export function pictureReader(store: Store, id: string, entry: string) {
  return async () => {
    const r = store.get(id)
    if (!r || !store.visible(r) || !isSet(r)) return null
    const bytes = await readBytes(store, r)
    const one = unzipSync(bytes, { filter: (e) => e.name === entry && e.originalSize <= PICTURE_BYTES_MAX })[entry]
    return one && entry === entryOf(one) ? one : null
  }
}

/** The set as his window reads it, each picture behind a token of this host's asset scheme. */
export function viewOf(store: Store, r: RecordOf, doc: PictureSetDoc, names: (id: string) => string | undefined): PictureSetView {
  const who: Record<string, string> = {}
  for (const by of [...doc.pictures.map((p) => p.by), ...doc.notes.flatMap((n) => [n.by, ...n.answers.map((a) => a.by)])]) {
    const name = by === 'you' ? undefined : names(by)
    if (name) who[by] = name
  }
  return {
    id: r.row.id,
    title: r.row.title,
    rev: doc.rev,
    layout: doc.layout,
    private: !!r.row.private,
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
