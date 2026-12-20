import { Inflate } from 'fflate'

export type ZipEntry = { name: string; originalSize: number; size: number; compression: number }

const bad = () => new Error('This file is not a zip Docket can read.')
const STEP = 1024

/**
 * A zip read by hand, each bound checked before any work: no zip64, at most `entries` entries, and each entry
 * inflated only up to the size its directory claims. fflate's `unzipSync` trusts a zip64 count (four billion turns
 * of its loop) and inflates a stream to its end whatever size was claimed, so a 98-byte file could hold the host for
 * minutes. Takes the same filter as `unzipSync` and answers the same shape.
 */
export function readZip(bytes: Uint8Array, opts: { entries: number; total?: number; filter: (e: ZipEntry) => boolean }): Record<string, Uint8Array> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (at: number) => v.getUint16(at, true)
  const u32 = (at: number) => v.getUint32(at, true)
  let end = -1
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at--) {
    if (u32(at) === 0x06054b50) {
      end = at
      break
    }
  }
  if (end < 0) throw bad()
  // A zip64 locator sits just before the end record; a count or offset of all ones points at one.
  if (end >= 20 && u32(end - 20) === 0x07064b50) throw bad()
  const count = u16(end + 10)
  const dir = u32(end + 16)
  if (u16(end + 4) || u16(end + 6) || u16(end + 8) !== count || count === 0xffff || dir === 0xffffffff || dir > end) throw bad()
  if (count > opts.entries) throw new Error('This file holds more than it should.')
  const out: Record<string, Uint8Array> = {}
  const names = new TextDecoder()
  let total = 0
  let at = dir
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || u32(at) !== 0x02014b50) throw bad()
    const flags = u16(at + 8)
    const compression = u16(at + 10)
    const crc = u32(at + 16)
    const size = u32(at + 20)
    const originalSize = u32(at + 24)
    const n = u16(at + 28)
    const local = u32(at + 42)
    if (at + 46 + n > end) throw bad()
    const name = names.decode(bytes.subarray(at + 46, at + 46 + n))
    at += 46 + n + u16(at + 30) + u16(at + 32)
    if (flags & 1 || (compression !== 0 && compression !== 8)) throw bad()
    // Deflate never packs a stream into much more than it holds: past that, the claimed size is a lie.
    if (compression === 0 ? size !== originalSize : size > originalSize + 5 * Math.ceil(originalSize / 16384) + 64) throw bad()
    if (!opts.filter({ name, originalSize, size, compression })) continue
    total += originalSize
    if (opts.total !== undefined && total > opts.total) throw new Error('This file is too large to open.')
    if (local + 30 > dir || u32(local) !== 0x04034b50) throw bad()
    const start = local + 30 + u16(local + 26) + u16(local + 28)
    if (start + size > dir) throw bad()
    const packed = bytes.subarray(start, start + size)
    const data = compression === 0 ? packed.slice() : inflateTo(packed, originalSize)
    // A torn write leaves a directory that no longer matches its data.
    if (crc32(data) !== crc) throw bad()
    out[name] = data
  }
  return out
}

/** Inflate a step at a time and stop the moment the output passes what was claimed. */
function inflateTo(packed: Uint8Array, claimed: number) {
  const out = new Uint8Array(claimed)
  let got = 0
  let over = false
  const inflate = new Inflate((chunk) => {
    if (over || got + chunk.length > claimed) {
      over = true
      return
    }
    out.set(chunk, got)
    got += chunk.length
  })
  for (let i = 0; i < packed.length || i === 0; i += STEP) {
    inflate.push(packed.subarray(i, i + STEP), i + STEP >= packed.length)
    if (over) throw bad()
  }
  if (got !== claimed) throw bad()
  return out
}

const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(data: Uint8Array) {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
