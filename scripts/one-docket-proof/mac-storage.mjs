// Chromium's default-session Local Storage. Never open a live LevelDB with
// a database client: it would take the lock and could replay the journal.
// Read every stored key (including deletions) and fail closed on unknown data.
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export const appOrigin = 'tempcode-app://renderer' // src/main/appScheme.ts
export const levelFile = /^(?:CURRENT|MANIFEST-\d+|\d+\.(?:ldb|sst|log))$/

function expect(ok) {
  if (!ok) throw Error('Cannot verify Local Storage')
}

// Count by the original origin. Shorten only the displayed host labels,
// including a malformed key's diagnostic when the host spans byte 40.
function display(text, limit = text.length) {
  const start = text.indexOf('://')
  const prefix = text.slice(0, limit).replace(/[^ -~]/g, '.')
  if (start < 0 || start + 3 >= limit) return prefix
  const host = text.slice(start + 3).match(/^[^\s\0/?#]*/)[0]
  let result = prefix
  for (const match of Array.from(host.matchAll(/[^.:]{33,}/g)).reverse()) {
    const at = start + 3 + match.index
    if (at >= limit) continue
    const label = match[0]
    result =
      result.slice(0, at) +
      prefix.slice(at, at + 12) +
      '…' +
      label.length +
      result.slice(at + label.length)
  }
  return result.slice(0, limit)
}

function checkKey(key, origins) {
  const text = key.toString('latin1')
  if (text === 'VERSION') return
  const split = text.startsWith('_') ? key.indexOf(0) : -1
  const origin = split > 1 ? text.slice(1, split) : text.match(/^META(?:ACCESS)?:(.+)$/)?.[1]
  // Chromium serializes an origin separately from the binary key name.
  // Do not use URL.origin: it collapses custom schemes and file: to "null".
  const host = origin?.match(/^[a-z][a-z0-9+.-]*:\/\/([!-~]+)$/i)?.[1]
  if (origin !== 'file://' && origin !== 'null' && (!host || /[/\\@?#]/.test(host))) {
    const prefix = display(text, 40)
    throw Error('Unknown Local Storage key prefix ' + JSON.stringify(prefix))
  }
  // Deduplicate repeated versions across log and table files without
  // retaining the names. Metadata registers the origin but is not a data key.
  if (!origins.has(origin)) origins.set(origin, new Set())
  if (split > 1) origins.get(origin).add(createHash('sha256').update(key).digest('hex'))
}

function reader(data) {
  let offset = 0
  const take = (n) => {
    expect(n >= 0 && offset + n <= data.length)
    offset += n
    return data.subarray(offset - n, offset)
  }
  const uint = (n) => take(n).readUIntLE(0, n)
  function size() {
    let value = 0
    for (let shift = 0; shift <= 28; shift += 7) {
      const byte = uint(1)
      value += (byte & 127) * 2 ** shift
      if (byte < 128) return value
    }
    throw Error('Invalid Local Storage length')
  }
  return { take, uint, size, left: () => data.length - offset }
}

// LevelDB masks the CRC32C of a record (type first) or block (type last).
const crcTable = Array.from({ length: 256 }, (_, v) => {
  for (let i = 0; i < 8; i++) v = (v >>> 1) ^ (v & 1 ? 0x82f63b78 : 0)
  return v
})
function verifyCRC(bytes, want) {
  let crc = -1
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8)
  crc = ~crc
  expect((((crc >>> 15) | (crc << 17)) + 0xa282ead8) >>> 0 === want)
}

function batch(data, origins) {
  const r = reader(data)
  r.take(8) // sequence
  const count = r.uint(4)
  for (let i = 0; i < count; i++) {
    const type = r.uint(1)
    expect(type === 0 || type === 1)
    checkKey(r.take(r.size()), origins)
    if (type === 1) r.take(r.size())
  }
  expect(!r.left())
}

function journal(data, origins) {
  const fragments = []
  for (let pos = 0; pos < data.length; pos += 32768) {
    const r = reader(data.subarray(pos, pos + 32768))
    while (r.left() >= 7) {
      const crc = r.uint(4),
        length = r.uint(2)
      const record = r.take(length + 1)
      verifyCRC(record, crc)
      const type = record[0] // full, first, middle or last
      expect(fragments.length ? type === 3 || type === 4 : type === 1 || type === 2)
      fragments.push(record.subarray(1))
      if (type === 1 || type === 4) {
        batch(Buffer.concat(fragments), origins)
        fragments.length = 0
      }
    }
    expect(r.take(r.left()).every((b) => b === 0))
  }
  expect(!fragments.length)
}

// Raw Snappy block. Copy back-references byte by byte because they can overlap.
function uncompress(data) {
  const r = reader(data)
  const length = r.size()
  expect(length <= 64 * 1024 * 1024)
  const out = Buffer.alloc(length)
  let pos = 0
  while (r.left()) {
    const tag = r.uint(1),
      kind = tag & 3,
      code = tag >>> 2
    if (!kind) {
      const n = 1 + (code < 60 ? code : r.uint(code - 59))
      expect(pos + n <= length)
      r.take(n).copy(out, pos)
      pos += n
    } else {
      const n = kind === 1 ? 4 + (code & 7) : 1 + code
      const back = kind === 1 ? ((tag & 224) << 3) + r.uint(1) : r.uint(kind === 2 ? 2 : 4)
      expect(back > 0 && back <= pos && pos + n <= length)
      for (let i = 0; i < n; i++, pos++) out[pos] = out[pos - back]
    }
  }
  expect(pos === length)
  return out
}

function table(data, origins) {
  expect(data.length >= 48 && data.subarray(-8).toString('hex') === '57fb808b247547db')
  const footer = reader(data.subarray(-48, -8))
  function block(handle, visit) {
    const at = handle.size(),
      len = handle.size()
    expect(at + len + 5 <= data.length - 48)
    const encoded = data.subarray(at, at + len + 1)
    verifyCRC(encoded, data.readUInt32LE(at + len + 1))
    const kind = encoded[len]
    expect(kind === 0 || kind === 1)
    const body = encoded.subarray(0, len)
    const raw = kind === 1 ? uncompress(body) : body
    const restarts = raw.readUInt32LE(raw.length - 4)
    const end = raw.length - 4 * (restarts + 1)
    expect(restarts > 0 && end >= 0)
    const r = reader(raw.subarray(0, end))
    let last = Buffer.alloc(0)
    while (r.left()) {
      const prefix = r.size(),
        extra = r.size(),
        length = r.size()
      expect(prefix <= last.length)
      last = Buffer.concat([last.subarray(0, prefix), r.take(extra)])
      visit(last, r.take(length))
    }
  }
  footer.size()
  footer.size() // skip metaindex handle
  block(footer, (_, handle) =>
    block(reader(handle), (key) => {
      expect(key.length >= 8)
      checkKey(key.subarray(0, -8), origins) // internal sequence and record type
    })
  )
}

export function scanStorage(level, report = true) {
  const files = new Map()
  const origins = new Map()
  const logCounts = () => {
    for (const [origin, keys] of origins)
      console.error('Local Storage ' + display(origin) + ' keys=' + keys.size)
  }
  for (const name of readdirSync(level).sort()) {
    if (!levelFile.test(name)) continue
    const path = join(level, name)
    if (!lstatSync(path).isFile()) continue
    const data = readFileSync(path)
    try {
      if (name.endsWith('.log')) journal(data, origins)
      if (/\.(ldb|sst)$/.test(name)) table(data, origins)
    } catch (error) {
      // A checksum can fail before we have even one trustworthy key.
      if (report) logCounts()
      throw Error(name + ': ' + error.message)
    }
    files.set(name, createHash('sha256').update(data).digest('hex'))
  }
  if (report) logCounts()
  return files
}
