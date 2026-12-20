import { createHash } from 'node:crypto'
import { inflateRaw, inflateRawSync } from 'node:zlib'
import { promisify } from 'node:util'
import type { FileHandle } from 'node:fs/promises'
import { strToU8, zipSync } from 'fflate'
import { PICTURE_BYTES_MAX, PictureSetDoc, SET_PICTURES_MAX, SetNote } from '../../../../shared/contract-resources-pictures.ts'

// A `.tcpics` zip read one entry at a time, never whole: the central directory is checked before any byte is
// inflated, and every inflate stops at the size the directory declares. The worker (resourceWorker.ts) parses and
// packs; the host reads one picture with zlib off its main thread. docs/agents/resources.md "Picture sets".

/** set.json's most; a set's whole file, pictures and all. */
export const SET_JSON_BYTES = 8 * 1024 * 1024
export const SET_FILE_BYTES = 100 * 1024 * 1024 + 2 * SET_JSON_BYTES + 1024 * 1024
/** What deflate gives at best is about 1,032 to 1; past this an entry is a bomb. */
const ZIP_RATIO = 1100

export const hashOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export type Source = { size: number; read(pos: number, len: number): Promise<Uint8Array> }
export const bufferSource = (b: Uint8Array): Source => ({
  size: b.length,
  read: async (pos, len) => {
    if (pos < 0 || pos + len > b.length) throw new Error(unreadable)
    return b.subarray(pos, pos + len)
  }
})
export const fileSource = (fh: FileHandle, size: number): Source => ({
  size,
  read: async (pos, len) => {
    if (pos < 0 || pos + len > size) throw new Error(unreadable)
    const out = Buffer.alloc(len)
    const { bytesRead } = await fh.read(out, 0, len, pos)
    if (bytesRead !== len) throw new Error(unreadable)
    return out
  }
})

const unreadable = 'This picture set cannot be read.'
const fail = (words = unreadable): never => {
  throw new Error(words)
}
export type ZipEntry = { name: string; method: 0 | 8; csize: number; usize: number; at: number }

/** The entries a set's central directory names, refused whole when any is out of bounds. */
export async function zipList(src: Source): Promise<Map<string, ZipEntry>> {
  const tail = Math.min(src.size, 22 + 0xffff)
  const end = Buffer.from(await src.read(src.size - tail, tail))
  let e = -1
  for (let i = end.length - 22; i >= 0; i--)
    if (end.readUInt32LE(i) === 0x06054b50) {
      e = i
      break
    }
  if (e < 0) fail()
  if (e >= 20 && end.readUInt32LE(e - 20) === 0x07064b50) fail()
  const count = end.readUInt16LE(e + 10)
  const cdSize = end.readUInt32LE(e + 12)
  const cdAt = end.readUInt32LE(e + 16)
  if (end.readUInt16LE(e + 4) || end.readUInt16LE(e + 6) || end.readUInt16LE(e + 8) !== count) fail()
  if (count === 0xffff || cdSize === 0xffffffff || cdAt === 0xffffffff) fail()
  if (count > SET_PICTURES_MAX + 3 || cdSize > 1024 * 1024 || cdAt + cdSize > src.size - tail + e) fail()
  const cd = Buffer.from(await src.read(cdAt, cdSize))
  const out = new Map<string, ZipEntry>()
  let total = 0
  for (let i = 0, n = 0; n < count; n++) {
    if (i + 46 > cd.length || cd.readUInt32LE(i) !== 0x02014b50) fail()
    const flags = cd.readUInt16LE(i + 8)
    const method = cd.readUInt16LE(i + 10)
    const csize = cd.readUInt32LE(i + 20)
    const usize = cd.readUInt32LE(i + 24)
    const nameLen = cd.readUInt16LE(i + 28)
    const at = cd.readUInt32LE(i + 42)
    if (i + 46 + nameLen > cd.length) fail()
    const name = cd.toString('utf8', i + 46, i + 46 + nameLen)
    i += 46 + nameLen + cd.readUInt16LE(i + 30) + cd.readUInt16LE(i + 32)
    if (flags & 1 || (method !== 0 && method !== 8) || (method === 0 && csize !== usize)) fail()
    if (csize === 0xffffffff || usize === 0xffffffff || at === 0xffffffff || at + csize > cdAt) fail()
    if (usize > ZIP_RATIO * Math.max(csize, 1) || out.has(name)) fail()
    total += usize
    if (total > SET_FILE_BYTES) fail()
    out.set(name, { name, method: method as 0 | 8, csize, usize, at })
  }
  return out
}

/** One entry's stored bytes, as the local header places them. */
export async function zipRaw(src: Source, e: ZipEntry) {
  const head = Buffer.from(await src.read(e.at, 30))
  if (head.readUInt32LE(0) !== 0x04034b50) fail()
  return src.read(e.at + 30 + head.readUInt16LE(26) + head.readUInt16LE(28), e.csize)
}

const inflateAsync = promisify(inflateRaw)
/** One entry's bytes, inflated on zlib's own threads and stopped at the declared size. */
export async function zipEntry(src: Source, e: ZipEntry) {
  const raw = await zipRaw(src, e)
  const out = e.method === 0 ? raw : new Uint8Array(await inflateAsync(raw, { maxOutputLength: Math.max(e.usize, 1) }))
  if (out.length !== e.usize) fail()
  return out
}
/** The same, synchronous: the worker's. */
export function inflateEntry(raw: Uint8Array, method: 0 | 8, usize: number) {
  const out = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: Math.max(usize, 1) })
  if (out.length !== usize) fail()
  return out
}

/** set.json read as format 2 (format 1 was R2's), with the hash the host vouches for. */
export function parseSet(json: Uint8Array) {
  const raw = JSON.parse(Buffer.from(json).toString('utf8'))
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
  if (!parsed.success) fail()
  return { doc: parsed.data!, sum: hashOf(json) }
}

/** The words search reads: the title, labels, captions, notes and answers; none for a private set. */
export function setWords(doc: PictureSetDoc) {
  if (doc.private) return ''
  const notes = doc.notes.flatMap((n) => [n.text, ...n.answers.map((a) => a.text)])
  return [doc.title, ...doc.pictures.flatMap((p) => [p.label, p.caption]), ...notes].filter(Boolean).join('\n')
}

/** The zip: set.json, the pictures the set still names (a removed one leaves with its last use), preview.md. */
export function packSet(doc: PictureSetDoc, entries: Record<string, Uint8Array>) {
  const out: Record<string, Uint8Array> = {}
  let total = 0
  for (const p of doc.pictures) {
    out[p.entry] = entries[p.entry] ?? fail('A picture of this set is missing.')
    if (out[p.entry].length > PICTURE_BYTES_MAX) fail('That picture is too large.')
    total += out[p.entry].length
  }
  if (total > 100 * 1024 * 1024) fail('A set can be at most 100 MB.')
  const words = setWords(doc)
  const json = strToU8(JSON.stringify(doc))
  if (json.length > SET_JSON_BYTES) fail('This set holds too many words.')
  out['set.json'] = json
  out['preview.md'] = strToU8(words)
  // Pictures are already compressed: stored entries cost no time to pack and read back as they are.
  return { bytes: zipSync(out, { level: 0 }), words, sum: hashOf(json) }
}
