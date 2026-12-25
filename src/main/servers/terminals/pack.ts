import type { Terminal } from '@xterm/headless/lib-headless/xterm-headless.mjs'

/**
 * The lines above a kept screen, held small. xterm holds 12 bytes a cell whatever stands in it, so 5,000 lines of 120
 * columns are 7 MB; as text and runs of colour they are a tenth of that. A packed line is still xterm's own kind of
 * line: whoever touches its cells finds them all there again, exactly as they were, so a screen written out, a new
 * width and a search need to know nothing of it.
 *
 * None of this has a public name in xterm, whose version is pinned.
 */

/** xterm's buffer line. A cell is three numbers: what stands there, its foreground, its background. */
interface Line {
  _data: Uint32Array
  _combined: Record<number, string>
  _extendedAttrs: Record<number, unknown>
  length: number
  isWrapped: boolean
  copyFrom(line: Line): void
}
interface PackedLine extends Line {
  _cells: Uint32Array | null
  /** where its cells stand while `_cells` is null */
  _in: Block | null
  _word: number
  _byte: number
}
interface Lines {
  length: number
  get(i: number): Line | undefined
  set(i: number, line: Line): void
}
/** Many lines' cells: a typed array of its own costs a line more than its text does. */
interface Block {
  words: Uint32Array
  bytes: Uint8Array
}

const CELL = 3
/** What stands in a cell of plain text: one byte of it, one column wide. */
const PLAIN = 1 << 22
/** Lines packed in one go: well under a millisecond. */
export const PACK_AT_ONCE = 500
const PER_BLOCK = 250

const kinds = new WeakMap<object, object>()
/** The kind of line that unpacks itself, made once from xterm's own. */
function kindOf(line: Line): object {
  const own = Object.getPrototypeOf(line) as Line
  let kind = kinds.get(own)
  if (kind) return kind
  kind = Object.create(own, {
    _data: {
      get(this: PackedLine): Uint32Array {
        return this._cells ?? unpack(this)
      },
      set(this: PackedLine, cells: Uint32Array) {
        this._cells = cells
        this._in = null
      }
    },
    copyFrom: {
      // the oldest line is used again for the newest: what stood in it is not looked at first
      value(this: PackedLine, from: Line) {
        if (!this._cells) this._data = new Uint32Array(this.length * CELL)
        own.copyFrom.call(this, from)
      }
    }
  }) as object
  kinds.set(own, kind)
  return kind
}

/** The same line, of the kind that unpacks itself. */
function unpacking(line: Line): PackedLine {
  const kept = Object.create(kindOf(line)) as PackedLine
  kept._cells = line._data
  kept._in = null
  kept._word = kept._byte = 0
  kept._combined = line._combined
  kept._extendedAttrs = line._extendedAttrs
  kept.length = line.length
  kept.isWrapped = line.isWrapped
  return kept
}

function unpack(line: PackedLine): Uint32Array {
  const { words, bytes } = line._in!
  const cells = new Uint32Array(line.length * CELL)
  let w = line._word
  let b = line._byte
  for (let at = 0; at < line.length; ) {
    const head = words[w++]!
    const fg = words[w++]!
    const bg = words[w++]!
    const end = at + (head >>> 2)
    const how = head & 3
    // a run of one and the same cell, of plain text, or of cells written out
    const same = how === SAME ? words[w++]! : 0
    for (; at < end; at++) {
      cells[at * CELL] = how === SAME ? same : how === TEXT ? PLAIN | bytes[b++]! : words[w++]!
      cells[at * CELL + 1] = fg
      cells[at * CELL + 2] = bg
    }
  }
  line._cells = cells
  line._in = null
  return cells
}

const SAME = 0
const TEXT = 1
const WHOLE = 2

/** Where runs are put together before their size is known. */
class Scratch {
  words = new Uint32Array(64 * 1024)
  bytes = new Uint8Array(64 * 1024)
  word = 0
  byte = 0

  room(cells: number): void {
    // a line whose every cell has a colour of its own takes four words a cell and one
    if (this.word + cells * 4 + 4 > this.words.length) this.words = widened(this.words, this.word + cells * 4 + 4)
    if (this.byte + cells > this.bytes.length) this.bytes = widened(this.bytes, this.byte + cells)
  }

  add(cells: Uint32Array, length: number): void {
    this.room(length)
    const { words, bytes } = this
    for (let from = 0; from < length; ) {
      const fg = cells[from * CELL + 1]!
      const bg = cells[from * CELL + 2]!
      let to = from + 1
      while (to < length && cells[to * CELL + 1] === fg && cells[to * CELL + 2] === bg) to++
      // the blank end of a line is most of it
      let text = to
      const last = cells[(to - 1) * CELL]!
      while (text > from && cells[(text - 1) * CELL] === last) text--
      if (to - text < 4) text = to
      if (text > from) {
        let plain = true
        for (let i = from; plain && i < text; i++) plain = cells[i * CELL]! >>> 8 === PLAIN >>> 8
        words[this.word++] = ((text - from) << 2) | (plain ? TEXT : WHOLE)
        words[this.word++] = fg
        words[this.word++] = bg
        for (let i = from; i < text; i++) {
          if (plain) bytes[this.byte++] = cells[i * CELL]!
          else words[this.word++] = cells[i * CELL]!
        }
      }
      if (to > text) {
        words[this.word++] = ((to - text) << 2) | SAME
        words[this.word++] = fg
        words[this.word++] = bg
        words[this.word++] = last
      }
      from = to
    }
  }
}
function widened<T extends Uint32Array | Uint8Array>(was: T, size: number): T {
  const wider = new (was.constructor as new (n: number) => T)(size * 2)
  wider.set(was)
  return wider
}
const scratch = new Scratch()

const linesOf = (term: Terminal): { lines: Lines; above: number } => {
  const { lines, ybase } = (term as unknown as { _core: { buffers: { normal: { lines: Lines; ybase: number } } } })._core.buffers.normal
  return { lines, above: Math.min(ybase, lines.length) }
}

/** Packs what of the lines above the screen is not packed, from line `from` on. The line to go on from, or null once all are. */
export function pack(term: Terminal, from = 0): number | null {
  const { lines, above } = linesOf(term)
  const taken: PackedLine[] = []
  let left = PACK_AT_ONCE
  const put = (): void => {
    if (!taken.length) return
    const block: Block = { words: scratch.words.slice(0, scratch.word), bytes: scratch.bytes.slice(0, scratch.byte) }
    for (const line of taken.splice(0)) {
      line._in = block
      line._cells = null
    }
    scratch.word = scratch.byte = 0
  }
  scratch.word = scratch.byte = 0
  let i = from
  for (; i < above && left; i++) {
    const line = lines.get(i) as (Line & Partial<PackedLine>) | undefined
    if (!line || line._in) continue
    left--
    const kept = '_in' in line ? (line as PackedLine) : unpacking(line)
    if (kept !== line) lines.set(i, kept)
    kept._word = scratch.word
    kept._byte = scratch.byte
    scratch.add(kept._data, kept.length)
    taken.push(kept)
    if (taken.length === PER_BLOCK) put()
  }
  put()
  return i < above ? i : null
}
