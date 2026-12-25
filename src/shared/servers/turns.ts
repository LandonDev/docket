/**
 * Terminals that print without end share one loop with the one he types in: the service's, and the window's. Each
 * hands its output to its xterm through an `OutputLine`, a bite at a time, and `Turns` lets a few of them bite at once,
 * in rotation. So no flood holds the loop for longer than a few bites, and a key or its echo waits for no more than
 * that (docs/agents/servers.md "4. Terminal stream").
 */

/** What an xterm takes in one go: well under a millisecond of parsing. */
export const BITE_BYTES = 16 * 1024

export function joined(parts: readonly Uint8Array[], size = parts.reduce((n, p) => n + p.length, 0)): Uint8Array {
  if (parts.length === 1) return parts[0]
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

interface Source {
  bite(done: () => void): void
}

/** He is typing until this long after a key. */
const TYPES_MS = 1_000

export class Turns {
  private readonly line: Source[] = []
  private busy = 0
  private typedAt = -Infinity

  /** `drawn` runs its call once what was parsed is painted. */
  constructor(
    private readonly atOnce = 4,
    private readonly drawn: ((then: () => void) => void) | null = null
  ) {}

  /** He pressed a key: for a while the others get one bite a frame, for all they print at once is one long frame his next key waits behind. */
  typed(): void {
    this.typedAt = performance.now()
  }
  private typing(): boolean {
    return this.drawn !== null && performance.now() - this.typedAt < TYPES_MS
  }

  add(source: Source): void {
    this.line.push(source)
    this.next()
  }

  private next(): void {
    while (this.busy < (this.typing() ? 1 : this.atOnce) && this.line.length) {
      this.busy++
      const over = (): void => {
        this.busy--
        this.next()
      }
      this.line.shift()!.bite(() => (this.typing() ? this.drawn!(over) : over()))
    }
  }
}

/**
 * How many of these bytes end with a whole letter. xterm 6.0 loses one that is cut after a byte of 0x80 (every curly
 * quote, dash and bullet: E2 80 …), so a letter is never handed to it in two pieces.
 */
export function wholeLetters(bytes: Uint8Array): number {
  for (let back = 1; back <= 3 && back <= bytes.length; back++) {
    const b = bytes[bytes.length - back]
    if (b < 0x80) break
    if (b >= 0xc0) return (b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : 2) > back ? bytes.length - back : bytes.length
  }
  return bytes.length
}

type Item = { bytes: Uint8Array } | { mark: unknown; run: () => void }

/** One terminal's output on its way into its xterm, in order, with marks between the bytes (a new size). */
export class OutputLine {
  /** Bites without waiting for a turn: the terminal he types in. */
  first = false
  /** bytes the xterm has not parsed yet */
  waiting = 0
  private items: Item[] = []
  private biting: Uint8Array | null = null
  private queued = false
  private closed = false
  private release: (() => void) | null = null

  constructor(
    private readonly turns: Turns,
    /** xterm's own `write`: `done` runs once these bytes are parsed */
    private readonly write: (bytes: Uint8Array, done: () => void) => void,
    private readonly taken: (bytes: number) => void
  ) {}

  push(bytes: Uint8Array): void {
    if (this.closed || !bytes.length) return
    this.items.push({ bytes })
    this.waiting += bytes.length
    this.ask()
  }

  /** `run` once every byte before it is parsed. `mark` is what `rest` says of it until then. */
  mark(run: () => void, mark: unknown = null): void {
    if (this.closed) return
    this.items.push({ mark, run })
    this.ask()
  }

  /** What the xterm has not taken: its state now is exactly what came before this. */
  rest(): (Uint8Array | { mark: unknown })[] {
    return [...(this.biting ? [this.biting] : []), ...this.items.map((i) => ('bytes' in i ? i.bytes : { mark: i.mark }))]
  }

  /** Forgets what waits. A bite the xterm already has is still parsed. */
  clear(): void {
    this.items = []
    this.waiting = this.biting?.length ?? 0
  }

  /** An xterm that is gone never says it took its bite, so its turn is given back here. */
  close(): void {
    this.closed = true
    this.items = []
    this.waiting = 0
    this.release?.()
  }

  private ask(): void {
    if (this.queued || this.closed || !this.items.length) return
    // a mark at the head needs no turn: nothing of it is parsed
    while (this.items.length && !('bytes' in this.items[0])) (this.items.shift() as { run(): void }).run()
    if (!this.items.length || this.closed) return
    this.queued = true
    if (this.first) this.bite(() => {})
    else this.turns.add(this)
  }

  bite(done: () => void): void {
    const bytes = this.gather()
    if (!bytes) {
      this.queued = false
      return done()
    }
    this.biting = bytes
    const over = (): void => {
      if (this.release !== over) return
      this.release = null
      this.biting = null
      this.queued = false
      if (!this.closed) {
        this.waiting -= bytes.length
        this.taken(bytes.length)
      }
      done()
      this.ask()
    }
    this.release = over
    this.write(bytes, over)
  }

  /** Up to a bite from the head, joined when it is many small pieces, never across a mark, and ending with a whole letter. */
  private gather(): Uint8Array | null {
    const parts: Uint8Array[] = []
    let size = 0
    while (size < BITE_BYTES && this.items.length) {
      const head = this.items[0]
      if (!('bytes' in head)) break
      const room = BITE_BYTES - size
      if (head.bytes.length > room) {
        parts.push(head.bytes.subarray(0, room))
        this.items[0] = { bytes: head.bytes.subarray(room) }
        size += room
      } else {
        parts.push(head.bytes)
        this.items.shift()
        size += head.bytes.length
      }
    }
    if (!parts.length) return null
    const out = joined(parts, size)
    const whole = wholeLetters(out)
    if (whole === size) return out
    const rest = { bytes: out.subarray(whole) }
    if (whole) {
      this.items.unshift(rest)
      return out.subarray(0, whole)
    }
    // the start of a letter alone: it waits for the rest of it, and lets a mark by
    const marks = this.items.findIndex((i) => 'bytes' in i)
    this.items.splice(marks < 0 ? this.items.length : marks, 0, rest)
    while (this.items.length && !('bytes' in this.items[0])) (this.items.shift() as { run(): void }).run()
    return this.items.length > 1 ? this.gather() : null
  }
}
