import { lstat, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { APP_DIR } from './appDir'
import { isSized, MAX_SIZED } from './checkpointSend'

/**
 * The names a send found in a checkout beside git's list of changes: the ignored files, a repository inside. Only one
 * thing is ever asked of them, whether a path is among them, and there may be tens of thousands, so each is kept as a
 * number of 32 bits, read straight from git's bytes, in a file of its own beside the manifest that a send alone writes.
 * No name of theirs becomes a string, so the host's loop spends a few ms on the most there can be. Two names may share a
 * number (one path in 80,000 at the most names): the agent's file then reads as one that was there and is left, never the
 * other way round.
 */

/** Past this many nothing is known of any, so no new file is the agent's for sure and Undo leaves them all. */
export const MAX_NAMES = 50_000

/** `at` of the send in two halves, the count, then the numbers in a table: each at its low bits or the next free place. */
export type LeftOut = Uint32Array
const HEAD = 3
const placesFor = (count: number): number => 2 ** Math.ceil(Math.log2(count * 1.3 + 1))

/** One spelling for a disk that has several for one file. */
const fold = (path: string): string => path.normalize('NFC').toLowerCase()

/** A name's number (FNV-1a), never 0, of its folded spelling. */
const SEED = 0x811c9dc5
const step = (hash: number, byte: number): number => Math.imul(hash ^ byte, 0x01000193)
const numberOf = (name: string): number => Buffer.from(fold(name)).reduce(step, SEED) >>> 0 || 1

function placeOf(table: LeftOut, number: number): number {
  const mask = table.length - HEAD - 1
  let place = number & mask
  while (table[HEAD + place] !== 0 && table[HEAD + place] !== number) place = (place + 1) & mask
  return HEAD + place
}
const has = (table: LeftOut | undefined, name: string): boolean => !!table && table[placeOf(table, numberOf(name))] !== 0

function tableOf(...lists: Uint32Array[]): LeftOut {
  const count = lists.reduce((sum, list) => sum + list.length, 0)
  const table = new Uint32Array(HEAD + placesFor(count))
  for (const list of lists) for (let i = 0; i < list.length; i++) table[placeOf(table, list[i]!)] = list[i]!
  table[2] = count
  return table
}

export interface Named {
  /** git's own bytes: `! <name>\0` for each ignored file or folder, from the repository's top. */
  ignored?: Buffer
  /** The project's folder below that top, `a/b/`, or ''. */
  prefix?: string
  /** What else is there, by the project's names. */
  more: readonly string[]
  /** A message into a live turn: what was there at its first one still is, and what the turn `touched` since is no news. */
  live?: { there: LeftOut | undefined; touched: ReadonlySet<string> }
}

/** The names of a send as numbers, and the first few whose size it notes (`sizesOf`). Nothing past MAX_NAMES, or from bytes
 *  that are not git's: that there are no names is what git says, never what is made of an answer cut short. */
export function leftOutOf({ ignored = Buffer.alloc(0), prefix = '', more, live }: Named): { there?: LeftOut; single: string[] } {
  const single = more.filter(isSized).slice(0, MAX_SIZED)
  const numbers = new Uint32Array(Math.min(MAX_NAMES, (ignored.length >> 2) + more.length))
  const top = Buffer.from(prefix)
  const touched = new Set([...(live?.touched ?? [])].map(numberOf))
  const name = (from: number, to: number): string => ignored.toString('utf8', from, to)
  let count = 0
  if (more.length > MAX_NAMES) return { single }
  for (const name of more) if (!live?.touched.has(name)) numbers[count++] = numberOf(name)
  for (let at = 0; at < ignored.length; at++) {
    if (ignored[at] !== 33 || ignored[at + 1] !== 32 || count === MAX_NAMES) return { single }
    let start = at + 2
    for (let i = 0; i < top.length && ignored[start] === top[i]; i++) start++
    const below = start - at - 2 === top.length
    let hash = SEED
    let plain = true
    for (at = start; at < ignored.length && ignored[at] !== 0; at++) {
      const byte = ignored[at]!
      if (byte > 127) plain = false
      hash = step(hash, byte > 64 && byte < 91 ? byte + 32 : byte)
    }
    if (at === ignored.length) return { single }
    // An ignored folder that holds the project itself is `/`: all of it.
    const all = top.length > 0 && start === at && ignored[at - 1] === 47
    if (!all && !below) continue
    const number = all ? numberOf('/') : plain ? hash >>> 0 || 1 : numberOf(name(start, at))
    if (live && touched.has(number) && live.touched.has(name(start, at))) continue
    numbers[count++] = number
    if (single.length < MAX_SIZED && isSized(name(start, at))) single.push(name(start, at))
  }
  if (live && !live.there) return { single }
  const found = numbers.subarray(0, count)
  return { there: live?.there ? tableOf(live.there.subarray(HEAD).filter(Boolean), found) : tableOf(found), single }
}

const fileIn = (dir: string): string => join(dir, 'there')

/** Before the manifest of the same send: one the host stopped between the two holds no names for the other. */
export async function writeLeftOut(dir: string, at: number, table: LeftOut): Promise<number> {
  table[0] = at / 2 ** 32
  table[1] = at >>> 0
  await writeFile(fileIn(dir), table)
  return table[2]!
}

/** The names the send `at` wrote, `count` of them; undefined where the file is not that one, whole. */
export async function readLeftOut(dir: string, at: number, count: number): Promise<LeftOut | undefined> {
  const bytes = await readFile(fileIn(dir)).catch(() => null)
  if (bytes?.length !== 4 * (HEAD + placesFor(count))) return undefined
  const table = new Uint32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))
  return table[0]! * 2 ** 32 + table[1]! === at && table[2] === count ? table : undefined
}

/** Whether a path is one of the names, or below one that is a folder, or where no list of ours looks: the app's own
 *  folder, and a repository or a submodule inside this one. */
export function leftOutBy(root: string, there: LeftOut | undefined): (relative: string) => Promise<boolean> {
  const inner = new Map<string, Promise<boolean>>()
  return async (relative) => {
    if (has(there, '/') || has(there, relative) || has(there, `${relative}/`)) return true
    const parts = relative.split('/')
    if (parts.includes(APP_DIR)) return true
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join('/')
      if (has(there, `${folder}/`)) return true
      const git = join(root, folder, '.git')
      if (!inner.has(git)) inner.set(git, lstat(git).then(() => true, (error: NodeJS.ErrnoException) => error.code !== 'ENOENT' && error.code !== 'ENOTDIR'))
      if (await inner.get(git)) return true
    }
    return false
  }
}
