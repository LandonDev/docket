/**
 * The bytes of a server stream (docs/agents/servers.md "The wire"), wire-safe: no node import. One WebSocket message,
 * or one length-prefixed piece on the service's own socket, holds one frame: a type byte, then its payload, integers
 * big-endian. The host between the two passes frames as they are, so the service and the viewer speak one format.
 *
 *   terminal  screen, size, driver, output, end, pong  →  viewer        input, resize, redraw, ack, ping  →  service
 *   file      data, end  from the end that holds the file; ack  back     (a computer's side of a transfer)
 *   tcp       data, end, ack  both ways                                  (a web app's connection)
 *
 * `seq` and `offset` count the stream's own bytes from its start, so a screen and the output after it join exactly:
 * a viewer drops output below the screen's `seq`.
 */
export const STREAM_KINDS = ['terminal', 'file', 'tcp'] as const
export type StreamKind = (typeof STREAM_KINDS)[number]

/** The upgrade path of a stream's own socket, on the local server and on the fixed-port listener. */
export const SERVER_STREAM_PATH = '/server-stream/'
/** The subprotocol both ends must offer. */
export const SERVER_STREAM_PROTOCOL = 'docket-servers-1'
/** A ticket lives this long, for one use (remote/auth.ts). */
export const STREAM_TICKET_MS = 30_000
/** A viewer that holds this much output unacknowledged is sent a new screen instead of the backlog. */
export const TERMINAL_BEHIND_BYTES = 512 * 1024
/** A file or a tcp stream has at most this much unacknowledged. */
export const STREAM_WINDOW_BYTES = 4 * 1024 * 1024
/** A receiver acknowledges at least this often. */
export const STREAM_ACK_EVERY = 64 * 1024
/** No frame is larger. */
export const STREAM_FRAME_MAX = 8 * 1024 * 1024

export const FRAME = { screen: 1, output: 2, size: 3, driver: 4, end: 5, pong: 6, data: 7, ack: 8, input: 17, resize: 18, redraw: 19, ping: 20 } as const

export interface StreamEnd {
  /** a shell's or a command's exit code; null for a stream that just ended */
  code: number | null
  /** words.ts `ServersErrorCode` when it failed */
  error: string | null
  words: string | null
  /**
   * A `file` stream alone. From the end that sends, at its end: the SHA-256 the whole file must have, which the other
   * checks before it puts the file in place, and in `found` the rights and the time it gets. From the host, `look`: what
   * it found, with its hash when that was asked.
   */
  hash?: string | null
  found?: FileSeen | null
}
/** A file or a folder of a computer, as its host sees it. */
export interface FileSeen {
  kind: 'file' | 'folder' | 'other'
  size: number
  modifiedAt: number
  mode: number
}
export type StreamFrame =
  /** the whole screen with what is above it, as terminal codes to write to an empty terminal of this size */
  | { type: 'screen'; seq: number; cols: number; rows: number; codes: string }
  | { type: 'output'; seq: number; bytes: Uint8Array }
  | { type: 'size'; cols: number; rows: number }
  /** whether this viewer holds the keyboard, and who does */
  | { type: 'driver'; mine: boolean; driver: { who: 'owner'; stream: string } | { who: 'agent'; sessionId: string } | null }
  | { type: 'end'; end: StreamEnd }
  | { type: 'pong'; nonce: number }
  | { type: 'data'; offset: number; bytes: Uint8Array }
  /** every byte before `upTo` was taken */
  | { type: 'ack'; upTo: number }
  | { type: 'input'; bytes: Uint8Array }
  | { type: 'resize'; cols: number; rows: number }
  | { type: 'redraw' }
  | { type: 'ping'; nonce: number }

const NAMES = Object.fromEntries(Object.entries(FRAME).map(([k, v]) => [v, k])) as Record<number, StreamFrame['type']>
const text = new TextEncoder()
const words = new TextDecoder()

function frame(type: number, size: number, body?: Uint8Array): { out: Uint8Array; view: DataView } {
  const out = new Uint8Array(1 + size + (body?.length ?? 0))
  out[0] = type
  if (body) out.set(body, 1 + size)
  return { out, view: new DataView(out.buffer) }
}
const setCount = (view: DataView, at: number, n: number): void => {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('a stream counts in safe integers')
  view.setBigUint64(at, BigInt(n))
}

export function encodeFrame(f: StreamFrame): Uint8Array {
  const type = FRAME[f.type]
  switch (f.type) {
    case 'screen': {
      const { out, view } = frame(type, 12, text.encode(f.codes))
      setCount(view, 1, f.seq)
      view.setUint16(9, f.cols)
      view.setUint16(11, f.rows)
      return out
    }
    case 'output':
    case 'data': {
      const { out, view } = frame(type, 8, f.bytes)
      setCount(view, 1, f.type === 'output' ? f.seq : f.offset)
      return out
    }
    case 'size':
    case 'resize': {
      const { out, view } = frame(type, 4)
      view.setUint16(1, f.cols)
      view.setUint16(3, f.rows)
      return out
    }
    case 'driver':
      return frame(type, 0, text.encode(JSON.stringify({ mine: f.mine, driver: f.driver }))).out
    case 'end':
      return frame(type, 0, text.encode(JSON.stringify(f.end))).out
    case 'ack': {
      const { out, view } = frame(type, 8)
      setCount(view, 1, f.upTo)
      return out
    }
    case 'pong':
    case 'ping': {
      const { out, view } = frame(type, 4)
      view.setUint32(1, f.nonce)
      return out
    }
    case 'input':
      return frame(type, 0, f.bytes).out
    case 'redraw':
      return frame(type, 0).out
  }
}

const SMALLEST: Record<StreamFrame['type'], number> = { screen: 12, output: 8, size: 4, driver: 2, end: 2, pong: 4, data: 8, ack: 8, input: 0, resize: 4, redraw: 0, ping: 4 }

/** Null for a frame this build does not know or cannot read: the reader skips it, so a newer end may add one. `bytes` views the message. */
export function decodeFrame(message: Uint8Array): StreamFrame | null {
  const type = NAMES[message[0]]
  if (!type || message.length > STREAM_FRAME_MAX || message.length - 1 < SMALLEST[type]) return null
  const view = new DataView(message.buffer, message.byteOffset, message.byteLength)
  const n = (at: number): number => Number(view.getBigUint64(at))
  switch (type) {
    case 'screen':
      return { type, seq: n(1), cols: view.getUint16(9), rows: view.getUint16(11), codes: words.decode(message.subarray(13)) }
    case 'output':
      return { type, seq: n(1), bytes: message.subarray(9) }
    case 'data':
      return { type, offset: n(1), bytes: message.subarray(9) }
    case 'size':
    case 'resize':
      return { type, cols: view.getUint16(1), rows: view.getUint16(3) }
    case 'ack':
      return { type, upTo: n(1) }
    case 'pong':
    case 'ping':
      return { type, nonce: view.getUint32(1) }
    case 'input':
      return { type, bytes: message.subarray(1) }
    case 'redraw':
      return { type }
    case 'driver':
    case 'end': {
      let said: unknown
      try {
        said = JSON.parse(words.decode(message.subarray(1)))
      } catch {
        return null
      }
      if (!said || typeof said !== 'object') return null
      return type === 'end' ? { type, end: said as StreamEnd } : ({ type, ...said } as StreamFrame)
    }
  }
}

/** What a viewer may send on each kind; anything else is dropped at the host's door and again in the service. */
export const VIEWER_SENDS: Record<StreamKind, ReadonlySet<StreamFrame['type']>> = {
  terminal: new Set(['input', 'resize', 'redraw', 'ack', 'ping']),
  file: new Set(['data', 'end', 'ack']),
  tcp: new Set(['data', 'end', 'ack'])
}

/** The new part of an output frame for a viewer that has everything below `have`; null when none is new. */
export function newOutput(have: number, f: { seq: number; bytes: Uint8Array }): { bytes: Uint8Array; have: number } | 'gap' | null {
  const end = f.seq + f.bytes.length
  if (end <= have) return null
  if (f.seq > have) return 'gap'
  return { bytes: f.bytes.subarray(have - f.seq), have: end }
}

// ── the service's own socket: pieces with a length ───────────────────────

/** One frame as the service's stream socket carries it: a 32-bit length, then the frame. */
export function lengthPrefixed(message: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + message.length)
  new DataView(out.buffer).setUint32(0, message.length)
  out.set(message, 4)
  return out
}

/** Cuts a byte stream back into frames; throws on a length over STREAM_FRAME_MAX, which ends the socket. */
export class PieceReader {
  private held: Uint8Array[] = []
  private size = 0

  push(chunk: Uint8Array): Uint8Array[] {
    this.held.push(chunk)
    this.size += chunk.length
    const out: Uint8Array[] = []
    for (;;) {
      if (this.size < 4) return out
      const head = this.peek(4)
      const length = new DataView(head.buffer, head.byteOffset).getUint32(0)
      if (length > STREAM_FRAME_MAX) throw new Error('a stream piece is too long')
      if (this.size < 4 + length) return out
      this.take(4)
      out.push(this.take(length))
    }
  }

  private peek(n: number): Uint8Array {
    if (this.held[0].length >= n) return this.held[0].subarray(0, n)
    this.held = [this.join()]
    return this.held[0].subarray(0, n)
  }

  private take(n: number): Uint8Array {
    this.size -= n
    const first = this.held[0]
    if (first && first.length > n) {
      this.held[0] = first.subarray(n)
      return first.subarray(0, n)
    }
    if (first && first.length === n) {
      this.held.shift()
      return first
    }
    if (n === 0) return new Uint8Array(0)
    const out = new Uint8Array(n)
    let at = 0
    while (at < n) {
      const piece = this.held[0]
      const part = piece.subarray(0, n - at)
      out.set(part, at)
      at += part.length
      if (part.length === piece.length) this.held.shift()
      else this.held[0] = piece.subarray(part.length)
    }
    return out
  }

  private join(): Uint8Array {
    const out = new Uint8Array(this.held.reduce((n, c) => n + c.length, 0))
    let at = 0
    for (const c of this.held) {
      out.set(c, at)
      at += c.length
    }
    return out
  }
}
