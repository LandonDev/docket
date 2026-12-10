import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, appendFileSync, realpathSync, copyFileSync, unlinkSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join, sep } from 'node:path'
import type { Target } from '@shared/computerKind'
import { COPY_LIMIT, PIECE_BYTES, RECEIVED_DIR, freeName, receivedName, type CopyPieceResult, type HeldCopy } from '@shared/copyThere'

/**
 * Copies another of his computers sends here (lane N6, shared/copyThere.ts): pieces in order into `<dataDir>/copies/
 * incoming`, then into `~/Docket/Received` under a free name, or, on the giver from afar, into `copies/held` until his
 * press. A copy that stops sending is dropped after `STALE_MS`; one under way at a restart is gone and is sent again.
 */

/** A copy with no piece for this long is dropped. */
export const STALE_MS = 10 * 60_000
/** Copies under way at once, from every sender. */
export const OPEN_MAX = 8

interface Incoming {
  name: string
  size: number
  written: number
  hold: boolean
  from: string | null
  last: number
}

export interface CopyDeps {
  /** This computer's home: copies land in `<home>/Docket/Received`. */
  home: string
  /** The app's data folder: pieces and held copies wait under `copies/`. */
  dataDir: string
  now?: () => number
}

export class ReceivedCopies {
  private readonly incoming = new Map<string, Incoming>()
  private readonly listeners = new Set<(held: HeldCopy[]) => void>()
  private readonly now: () => number
  private readonly incomingDir: string
  private readonly heldDir: string

  constructor(private readonly deps: CopyDeps) {
    this.now = deps.now ?? Date.now
    this.incomingDir = join(deps.dataDir, 'copies', 'incoming')
    this.heldDir = join(deps.dataDir, 'copies', 'held')
    // A copy under way when the app stopped is gone: its sender starts it again.
    rmSync(this.incomingDir, { recursive: true, force: true })
  }

  /** Where copies land here. */
  receivedDir(): string {
    return join(this.deps.home, ...RECEIVED_DIR)
  }

  /**
   * One piece of copy `copy`, in order from offset 0. `hold`: it waits for his press here (the giver, from afar).
   * Refused in words: out of order, past its size or the limit, a piece too large, or too many copies at once.
   */
  piece(p: { copy: string; name: string; size: number; offset: number; data: string }, from: { hold: boolean; from: string | null }): CopyPieceResult {
    this.dropStale()
    const bytes = Buffer.from(p.data, 'base64')
    if (bytes.length > PIECE_BYTES) throw new Error('A piece of a copy is too large.')
    if (p.size > COPY_LIMIT) throw new Error(`A copy carries files up to ${COPY_LIMIT / 1024 / 1024} MB.`)
    let entry = this.incoming.get(p.copy)
    const part = join(this.incomingDir, p.copy)
    if (!entry) {
      if (p.offset !== 0) throw new Error('That copy stopped here; send it again.')
      if (this.incoming.size >= OPEN_MAX) throw new Error('Too many copies are arriving at once; try again in a moment.')
      mkdirSync(this.incomingDir, { recursive: true })
      writeFileSync(part, '')
      entry = { name: receivedName(p.name), size: p.size, written: 0, hold: from.hold, from: from.from, last: this.now() }
      this.incoming.set(p.copy, entry)
    } else if (entry.size !== p.size || entry.name !== receivedName(p.name)) {
      throw new Error('That copy changed while it was sent; send it again.')
    }
    if (p.offset !== entry.written) {
      this.drop(p.copy)
      throw new Error('A piece of that copy came out of order; send it again.')
    }
    if (entry.written + bytes.length > entry.size) {
      this.drop(p.copy)
      throw new Error('That copy is larger than it said.')
    }
    appendFileSync(part, bytes)
    entry.written += bytes.length
    entry.last = this.now()
    if (entry.written < entry.size) return { done: false }
    this.incoming.delete(p.copy)
    if (entry.hold) {
      const dir = join(this.heldDir, p.copy)
      mkdirSync(dir, { recursive: true })
      renameSync(part, join(dir, 'data'))
      const held: HeldCopy = { id: p.copy, name: entry.name, size: entry.size, from: entry.from, at: this.now() }
      writeFileSync(join(dir, 'copy.json'), JSON.stringify(held))
      this.changed()
      return { done: true, held: true }
    }
    return { done: true, path: this.land(part, entry.name) }
  }

  /** Copies waiting for his press, oldest first. */
  held(): HeldCopy[] {
    if (!existsSync(this.heldDir)) return []
    const out: HeldCopy[] = []
    for (const id of readdirSync(this.heldDir)) {
      try {
        out.push(JSON.parse(readFileSync(join(this.heldDir, id, 'copy.json'), 'utf8')) as HeldCopy)
      } catch {
        rmSync(join(this.heldDir, id), { recursive: true, force: true }) // half written: never shown
      }
    }
    return out.sort((a, b) => a.at - b.at)
  }

  /** His press: Keep lands it in Received and says where; Discard removes it. */
  decide(copy: string, keep: boolean): { path: string | null } {
    const held = this.held().find((h) => h.id === copy)
    if (!held) throw new Error('That copy is no longer waiting.')
    const dir = join(this.heldDir, copy)
    const path = keep ? this.land(join(dir, 'data'), held.name) : null
    rmSync(dir, { recursive: true, force: true })
    this.changed()
    return { path }
  }

  onChange(fn: (held: HeldCopy[]) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** A path `ui.open` may show: a file inside Received, as its real path; null for anything else. */
  openable(path: string): string | null {
    try {
      const root = realpathSync(this.receivedDir())
      const real = realpathSync(path)
      return real.startsWith(root + sep) && statSync(real).isFile() ? real : null
    } catch {
      return null
    }
  }

  private land(from: string, name: string): string {
    const dir = this.receivedDir()
    mkdirSync(dir, { recursive: true })
    const to = join(dir, freeName(name, (n) => existsSync(join(dir, n))))
    try {
      renameSync(from, to)
    } catch {
      // another volume: copy, then let go of the piece file
      copyFileSync(from, to)
      unlinkSync(from)
    }
    return to
  }

  private drop(copy: string): void {
    this.incoming.delete(copy)
    rmSync(join(this.incomingDir, copy), { force: true })
  }

  private dropStale(): void {
    const now = this.now()
    for (const [id, entry] of this.incoming) if (now - entry.last > STALE_MS) this.drop(id)
  }

  private changed(): void {
    const held = this.held()
    for (const fn of this.listeners) fn(held)
  }
}

/**
 * Whether a copy waits here for his press: onto the giver, from another of his computers on a lane the box relays. The
 * giver's own window, and a key that reaches this computer directly (his window onto the box), land it at once.
 */
export const copyHeldHere = (p: { remote: boolean; relayed: boolean; here: Target }): boolean => p.remote && p.relayed && p.here === 'giver'

/** A piece of a file on this computer for a copy its own window sends: base64, with the whole file's size. */
export async function readPiece(path: string, offset: number, length: number): Promise<{ data: string; size: number }> {
  const handle = await open(path, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) throw new Error('Only a file can be copied.')
    if (stat.size > COPY_LIMIT) throw new Error(`A copy carries files up to ${COPY_LIMIT / 1024 / 1024} MB.`)
    const buffer = Buffer.alloc(Math.max(0, Math.min(length, PIECE_BYTES, stat.size - offset)))
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset)
    return { data: buffer.subarray(0, bytesRead).toString('base64'), size: stat.size }
  } finally {
    await handle.close()
  }
}
