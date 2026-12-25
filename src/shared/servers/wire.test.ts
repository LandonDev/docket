import { describe, expect, it } from 'vitest'
import { decodeFrame, encodeFrame, FRAME, lengthPrefixed, newOutput, PieceReader, STREAM_FRAME_MAX, type StreamFrame } from './wire'

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s)
const FRAMES: StreamFrame[] = [
  { type: 'screen', seq: 2 ** 40 + 7, cols: 120, rows: 40, codes: '\u001b[31mé 漢字\u001b[0m' },
  { type: 'output', seq: 12, bytes: bytes('ls\r\n') },
  { type: 'size', cols: 80, rows: 24 },
  { type: 'driver', mine: true, driver: { who: 'owner', stream: 'st1' } },
  { type: 'driver', mine: false, driver: null },
  { type: 'end', end: { code: 0, error: null, words: null } },
  { type: 'pong', nonce: 4294967295 },
  { type: 'data', offset: 0, bytes: new Uint8Array([0, 255, 10]) },
  { type: 'ack', upTo: 65536 },
  { type: 'input', bytes: bytes('\u0003') },
  { type: 'resize', cols: 200, rows: 50 },
  { type: 'redraw' },
  { type: 'ping', nonce: 1 }
]

describe('a server stream', () => {
  it('reads back every frame it writes, from the middle of a larger buffer too', () => {
    for (const f of FRAMES) {
      const out = encodeFrame(f)
      expect(decodeFrame(out)).toEqual(f)
      const padded = new Uint8Array(out.length + 5)
      padded.set(out, 5)
      expect(decodeFrame(padded.subarray(5))).toEqual(f)
    }
    expect(new Set(FRAMES.map((f) => f.type)).size).toBe(Object.keys(FRAME).length)
  })

  it('skips what it does not know or cannot read', () => {
    expect(decodeFrame(new Uint8Array([99, 1, 2]))).toBeNull()
    expect(decodeFrame(new Uint8Array([]))).toBeNull()
    expect(decodeFrame(new Uint8Array([FRAME.output, 1, 2]))).toBeNull()
    expect(decodeFrame(new Uint8Array([FRAME.end, 123, 125 + 1]))).toBeNull()
  })

  it('joins a screen and the output after it with no byte twice and none missing', () => {
    expect(newOutput(10, { seq: 0, bytes: bytes('0123456789') })).toBeNull()
    expect(newOutput(5, { seq: 3, bytes: bytes('3456') })).toEqual({ bytes: bytes('56'), have: 7 })
    expect(newOutput(5, { seq: 5, bytes: bytes('5') })).toEqual({ bytes: bytes('5'), have: 6 })
    expect(newOutput(5, { seq: 6, bytes: bytes('6') })).toBe('gap')
  })

  it('cuts frames out of a byte stream however it is split', () => {
    const all = FRAMES.map((f) => lengthPrefixed(encodeFrame(f)))
    const whole = new Uint8Array(all.reduce((n, p) => n + p.length, 0))
    let at = 0
    for (const p of all) {
      whole.set(p, at)
      at += p.length
    }
    for (const step of [1, 3, 7, 64, whole.length]) {
      const reader = new PieceReader()
      const got: (StreamFrame | null)[] = []
      for (let i = 0; i < whole.length; i += step) for (const piece of reader.push(whole.slice(i, i + step))) got.push(decodeFrame(piece))
      expect(got).toEqual(FRAMES)
    }
  })

  it('refuses a piece longer than any frame', () => {
    const head = new Uint8Array(4)
    new DataView(head.buffer).setUint32(0, STREAM_FRAME_MAX + 1)
    expect(() => new PieceReader().push(head)).toThrow(/too long/)
  })
})
