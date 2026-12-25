import { createHash } from 'node:crypto'
import { ServersError } from '@shared/servers/words'

/**
 * tar, read and written here (docs/agents/servers.md "5. Files engine"). A folder comes from one machine as a tar
 * stream and goes to another as one, but never the same one: every entry is read, judged and written anew, so what a
 * hostile server sends reaches no disk outside the folder it goes into, whatever the tar at the other end would do.
 *
 * Written in the old GNU way (`L` and `K` for long names, base-256 for large sizes), with names as plain bytes: GNU's,
 * BSD's and busybox's tar all take it, in any locale.
 */

export interface Entry {
  /** from the folder's own root, with `/` between, never `..` */
  path: string
  /** `hard`: another name for the file `target`, which came before it */
  kind: 'file' | 'folder' | 'link' | 'hard'
  size: number
  mode: number
  /** ms */
  modifiedAt: number
  target?: string
}
/** `body` gives the file's bytes once; what is not read of it is passed over. */
export interface Item {
  entry: Entry
  body: AsyncIterable<Buffer>
}
export const EMPTY: AsyncIterable<Buffer> = {
  // eslint-disable-next-line @typescript-eslint/no-empty-function
  async *[Symbol.asyncIterator]() {}
}

const BLOCK = 512
/** A name or a link's target; more is no name but an attack on memory. */
const NAME_MOST = 64 * 1024
const wrong = (detail: string): ServersError => new ServersError('failed', { what: 'The copy', detail })
/** What a tree's names may weigh here, some 4 million files: a server can make up more without end. */
const TREE_MOST = 1024 ** 3
const DEEP_MOST = 1000
/** Counts each name of a tree; throws at one too many. */
export function weigh(most = TREE_MOST): (name: string) => void {
  let all = 0
  return (name) => {
    if ((all += name.length + 200) > most) throw wrong('it holds more files than Docket can keep count of')
  }
}

class Bytes {
  private held: Buffer = Buffer.alloc(0)
  private readonly from: AsyncIterator<Buffer>
  constructor(
    source: AsyncIterable<Buffer>,
    private readonly why: () => Promise<unknown>
  ) {
    this.from = source[Symbol.asyncIterator]()
  }
  private async more(): Promise<boolean> {
    const { value, done } = await this.from.next()
    if (done) return false
    this.held = this.held.length ? Buffer.concat([this.held, value]) : value
    return true
  }
  /** exactly `n`; null when it ended before the first of them */
  async take(n: number): Promise<Buffer | null> {
    while (this.held.length < n)
      if (!(await this.more())) {
        if (this.held.length) throw await this.why()
        return null
      }
    const out = this.held.subarray(0, n)
    this.held = this.held.subarray(n)
    return out
  }
  /** at least one byte and at most `most` */
  async some(most: number): Promise<Buffer> {
    while (!this.held.length) if (!(await this.more())) throw await this.why()
    const out = this.held.subarray(0, most)
    this.held = this.held.subarray(out.length)
    return out
  }
  /** reads to the end, so the far tar is not cut off while it pads */
  async rest(): Promise<void> {
    this.held = Buffer.alloc(0)
    while (await this.more()) this.held = Buffer.alloc(0)
  }
  async end(): Promise<void> {
    await this.from.return?.()
  }
}

/** Null for bytes that are no UTF-8: a name SFTP and a Mac could not say either. */
const nameFrom = (bytes: Buffer): string | null => {
  const text = bytes.toString('utf8')
  return Buffer.from(text, 'utf8').equals(bytes) ? text : null
}
const upTo0 = (b: Buffer): Buffer => {
  const at = b.indexOf(0)
  return at < 0 ? b : b.subarray(0, at)
}
function number(b: Buffer): number {
  if (b[0] & 0x80) {
    // base 256; a negative one (a date before 1970) reads as 0
    if (b[0] & 0x40) return 0
    let n = b[0] & 0x3f
    for (const byte of b.subarray(1)) n = n * 256 + byte
    if (!Number.isSafeInteger(n)) throw wrong('a size in it is no size')
    return n
  }
  const text = upTo0(b).toString('latin1').trim()
  if (text && !/^[0-7]+$/.test(text)) throw wrong('it is no tar')
  return text ? parseInt(text, 8) : 0
}
function pax(b: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>()
  for (let at = 0; at < b.length; ) {
    const space = b.indexOf(32, at)
    const length = Number(b.subarray(at, space).toString('latin1'))
    if (space < 0 || !Number.isInteger(length) || length <= space - at || at + length > b.length) throw wrong('it is no tar')
    const pair = b.subarray(space + 1, at + length - 1)
    const eq = pair.indexOf(61)
    if (eq > 0) out.set(pair.subarray(0, eq).toString('latin1'), pair.subarray(eq + 1))
    at += length
  }
  return out
}

const KINDS: Record<string, Entry['kind']> = { '0': 'file', '\0': 'file', '7': 'file', '1': 'hard', '2': 'link', '5': 'folder' }

/**
 * Every entry of an archive as it stands in it, judged by nobody: `guard` does that. `onLeft` is told what cannot be
 * carried. `why` is asked when it ends too soon, in the middle of a file as well, whose reader then has the error.
 */
export async function* readTar(source: AsyncIterable<Buffer>, onLeft: (name: string, why: string) => void, why: () => Promise<unknown> = async () => wrong('it was cut short')): AsyncGenerator<Item> {
  const bytes = new Bytes(source, why)
  let long: Buffer | null = null
  let longTarget: Buffer | null = null
  let extra = new Map<string, Buffer>()
  try {
    for (;;) {
      const head = await bytes.take(BLOCK)
      if (!head || head.every((x) => x === 0)) {
        // two empty blocks end it; an archive that only stops was cut off
        if (!head) throw await why()
        return await bytes.rest()
      }
      const sum = number(head.subarray(148, 156))
      let real = 8 * 32
      for (let i = 0; i < BLOCK; i++) if (i < 148 || i >= 156) real += head[i]
      if (sum !== real) throw wrong('it is no tar')
      const type = String.fromCharCode(head[156])
      let size = number(head.subarray(124, 136))
      if ('LKxg'.includes(type)) {
        if (size > NAME_MOST * 4) throw wrong('a name in it is too long')
        const body = (await bytes.take(size))!
        if (!body && size) throw await why()
        await bytes.take((BLOCK - (size % BLOCK)) % BLOCK)
        if (type === 'L') long = upTo0(Buffer.from(body))
        else if (type === 'K') longTarget = upTo0(Buffer.from(body))
        else if (type === 'x') extra = pax(Buffer.from(body ?? []))
        continue
      }
      const prefix = head.subarray(257, 262).toString('latin1') === 'ustar' && head[262] === 0 ? upTo0(head.subarray(345, 500)) : Buffer.alloc(0)
      const short = upTo0(head.subarray(0, 100))
      const rawName = extra.get('path') ?? long ?? (prefix.length ? Buffer.concat([prefix, Buffer.from('/'), short]) : short)
      const rawTarget = extra.get('linkpath') ?? longTarget ?? upTo0(head.subarray(157, 257))
      const paxSize = extra.get('size')
      if (paxSize) size = Number(paxSize.toString('latin1'))
      if (!Number.isSafeInteger(size) || size < 0 || rawName.length > NAME_MOST || rawTarget.length > NAME_MOST) throw wrong('it is no tar')
      const kind = KINDS[type]
      // only a file has a body, whatever its header says of a folder or a link
      if (kind && kind !== 'file') size = 0
      long = longTarget = null
      extra = new Map()
      let left = size
      const body = (async function* () {
        while (left > 0) {
          const piece = await bytes.some(left)
          left -= piece.length
          yield piece
        }
      })()
      const path = nameFrom(rawName)
      const target = nameFrom(rawTarget)
      const shown = rawName.toString('utf8')
      if (!kind) onLeft(shown, 'no file, folder or link')
      else if (path === null || (target === null && (kind === 'link' || kind === 'hard'))) onLeft(shown, 'its name is not UTF-8')
      else yield { entry: { path, kind, size, mode: number(head.subarray(100, 108)) & 0o7777, modifiedAt: number(head.subarray(136, 148)) * 1000, ...(kind === 'link' || kind === 'hard' ? { target: target! } : {}) }, body }
      while (left > 0) left -= (await bytes.some(left)).length
      if (size % BLOCK) await bytes.take(BLOCK - (size % BLOCK))
    }
  } finally {
    await bytes.end()
  }
}

/** A path of an archive as its parts, or an error for one that leads out of the folder. `[]` is the folder itself. */
export function insidePath(path: string): string[] {
  const parts = path.replace(/^(\.\/+)+/, '').replace(/\/+$/, '').split(/\/+/)
  if (path.startsWith('/') || path.includes('\0') || parts.includes('..')) throw wrong('the server sent a path that leads out of the folder')
  if (parts.length > DEEP_MOST) throw wrong('its folders are too deep')
  return parts.filter((p) => p !== '.' && p !== '')
}

/** A name no Windows disk may hold as it is: a stream, a device, a dot at its end. */
export const badOnWindows = (part: string): boolean => /[<>:"\\|?*\u0000-\u001f]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)

/**
 * How long a path under this folder may be. A Windows server's SFTP takes 259 letters in all and says of a longer path
 * that it is not there; it writes a disk with a slash before it, `/C:/`. Docket itself writes longer ones on a PC.
 */
export const windowsRoom = (under: string): number => (/^\/[A-Za-z]:/.test(under) ? 259 - under.length : Infinity)
/** Windows makes no folder whose path leaves less than this for a name in it. */
export const FOLDER_ROOM = 12
/** Whether something of a folder is too long for that room. What is in a folder too long goes with its folder. */
export const tooLong = (e: { kind: string; path: string }, room: number): boolean =>
  e.path.length > room || (e.kind === 'folder' ? e.path.length : e.path.lastIndexOf('/')) > room - FOLDER_ROOM

export interface Guarded {
  /** the SHA-256 of each file that went through, by its path */
  hashes: Map<string, string>
  left: { name: string; why: string }[]
}

/**
 * The entries of a stream from elsewhere, made safe to write under a folder: only paths inside it, no right to run as
 * another user, and every link at the very end, so nothing can be written through one, on a disk that takes `A` and `a`
 * for one name either. An entry below a link, or below a file, ends the copy.
 */
export async function* guard(items: AsyncIterable<Item>, out: Guarded, count = weigh()): AsyncGenerator<Item> {
  const links: Item[] = []
  const files = new Set<string>()
  const linked = new Set<string>()
  const folders = new Set<string>()
  for await (const { entry, body } of items) {
    const parts = insidePath(entry.path)
    if (!parts.length) continue
    count(entry.path)
    const path = parts.join('/')
    for (let i = 1; i < parts.length; i++) {
      const above = parts.slice(0, i).join('/')
      if (linked.has(above) || files.has(above)) throw wrong(`the server sent a file under ${above}, which is no folder`)
      folders.add(above)
    }
    const safe: Entry = { path, kind: entry.kind, size: entry.size, mode: entry.mode & 0o777, modifiedAt: entry.modifiedAt }
    if (entry.kind === 'folder') folders.add(path)
    // it would take the folder's place, and what is done to that folder at the end would be done to where it points
    else if (folders.has(path)) throw wrong(`the server sent ${path} as a folder and as something else`)
    if (entry.kind === 'link') {
      linked.add(path)
      links.push({ entry: { ...safe, target: entry.target }, body: EMPTY })
    } else if (entry.kind === 'hard') {
      const target = insidePath(entry.target!).join('/')
      if (!files.has(target)) throw wrong('the server sent a second name for a file it did not send')
      files.add(path)
      const same = out.hashes.get(target)
      if (same) out.hashes.set(path, same)
      yield { entry: { ...safe, target }, body: EMPTY }
    } else if (entry.kind === 'folder') yield { entry: safe, body: EMPTY }
    else {
      files.add(path)
      const hash = createHash('sha256')
      yield {
        entry: safe,
        body: (async function* () {
          for await (const piece of body) {
            hash.update(piece)
            yield piece
          }
          out.hashes.set(path, hash.digest('hex'))
        })()
      }
    }
  }
  yield* links
}

// ── writing ──────────────────────────────────────────────────────────────

function header(name: Buffer, type: string, size: number, mode: number, modifiedAt: number, target: Buffer): Buffer {
  const b = Buffer.alloc(BLOCK)
  const octal = (n: number, at: number, length: number): void => void b.write(Math.max(0, Math.floor(n)).toString(8).padStart(length - 1, '0'), at, 'latin1')
  name.copy(b, 0, 0, 100)
  octal(mode, 100, 8)
  octal(0, 108, 8)
  octal(0, 116, 8)
  if (size < 8 ** 11) octal(size, 124, 12)
  else {
    b[124] = 0x80
    b.writeBigUInt64BE(BigInt(size), 128)
  }
  octal(Math.min(modifiedAt / 1000, 8 ** 11 - 1), 136, 12)
  b.write(type, 156, 'latin1')
  target.copy(b, 157, 0, 100)
  b.write('ustar  \0', 257, 'latin1')
  let sum = 8 * 32
  for (const x of b) sum += x
  b.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1')
  return b
}
const pad = (n: number): Buffer => Buffer.alloc((BLOCK - (n % BLOCK)) % BLOCK)
const longer = (type: 'L' | 'K', text: Buffer): Buffer[] => [header(Buffer.from('././@LongLink'), type, text.length + 1, 0o644, 0, Buffer.alloc(0)), text, Buffer.alloc(1), pad(text.length + 1)]

function headOf(e: Entry): Buffer[] {
  // the `./` keeps a name with a leading dash from being read as an option by anything after us
  const name = Buffer.from(`./${e.path}${e.kind === 'folder' ? '/' : ''}`)
  const target = Buffer.from(e.kind === 'hard' ? `./${e.target}` : (e.target ?? ''))
  const type = { file: '0', hard: '1', link: '2', folder: '5' }[e.kind]
  return [...(target.length > 100 ? longer('K', target) : []), ...(name.length > 100 ? longer('L', name) : []), header(name, type, e.kind === 'file' ? e.size : 0, e.mode, e.modifiedAt, target)]
}

/**
 * Folders open to their owner first, and all of them again at the end, the deepest first, with their own rights and
 * times: tar closes a folder as soon as the next entry is not in it, and more may come for it later.
 */
export async function* foldersLast(items: AsyncIterable<Item>): AsyncGenerator<Item> {
  const folders: Item[] = []
  for await (const item of items) {
    if (item.entry.kind !== 'folder') yield item
    else {
      folders.push(item)
      yield { ...item, entry: { ...item.entry, mode: item.entry.mode | 0o700 } }
    }
  }
  yield* folders.sort((a, b) => b.entry.path.split('/').length - a.entry.path.split('/').length)
}

const CHUNK = 128 * 1024

/** The archive of these entries, in pieces of a fair size: a thousand small files are not a thousand packets. */
export async function* writeTar(items: AsyncIterable<Item>): AsyncGenerator<Buffer> {
  let held: Buffer[] = []
  let size = 0
  const add = (b: Buffer): void => {
    held.push(b)
    size += b.length
  }
  const flush = (): Buffer => {
    const out = held.length === 1 ? held[0] : Buffer.concat(held, size)
    held = []
    size = 0
    return out
  }
  for await (const { entry, body } of items) {
    headOf(entry).forEach(add)
    if (entry.kind !== 'file') continue
    let sent = 0
    for await (const piece of body) {
      sent += piece.length
      if (sent > entry.size) throw wrong(`${entry.path} grew while it was read`)
      add(piece)
      if (size >= CHUNK) yield flush()
    }
    if (sent !== entry.size) throw wrong(`${entry.path} was cut short`)
    add(pad(sent))
  }
  add(Buffer.alloc(BLOCK * 2))
  yield flush()
}
