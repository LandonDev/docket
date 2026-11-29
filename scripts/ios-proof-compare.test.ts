import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { deflateSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'

const script = resolve(import.meta.dirname, 'lib/proof_compare.py')
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
const chunk = (kind: string, body: Buffer) => {
  const k = Buffer.from(kind, 'latin1')
  const len = Buffer.alloc(4); len.writeUInt32BE(body.length)
  const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(Buffer.concat([k, body])))
  return Buffer.concat([len, k, body, sum])
}
const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

/** An RGBA PNG whose rows use filters 0..4 in turn, so the comparer's decoder meets each. */
function png(w: number, h: number, pixel: (x: number, y: number) => [number, number, number, number]) {
  const stride = w * 4
  const rows = Array.from({ length: h }, (_, y) => Buffer.from(Array.from({ length: stride }, (_, i) => pixel(Math.floor(i / 4), y)[i % 4]!)))
  const out: Buffer[] = []
  rows.forEach((row, y) => {
    const prev = y ? rows[y - 1]! : Buffer.alloc(stride)
    const kind = y % 5
    const line = Buffer.alloc(stride + 1)
    line[0] = kind
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? row[i - 4]! : 0, b = prev[i]!, c = i >= 4 ? prev[i - 4]! : 0
      const guess = [0, a, b, (a + b) >> 1, paeth(a, b, c)][kind]!
      line[i + 1] = (row[i]! - guess) & 255
    }
    out.push(line)
  })
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(out))), chunk('IEND', Buffer.alloc(0))])
}
const picture = (w = 12, h = 10, tweak?: (x: number, y: number, p: [number, number, number, number]) => [number, number, number, number]) =>
  png(w, h, (x, y) => { const p: [number, number, number, number] = [x * 17 & 255, y * 23 & 255, (x * y) & 255, 255]; return tweak ? tweak(x, y, p) : p })

const report = (over: Record<string, unknown> = {}) => ({
  classified: null, fps: 60, hinge: null, hSize: 'regular', idiom: 'pad', notes: { sidebar: 'visible', 'split.width': '1376' },
  orientation: 'landscapeRight', pose: '', route: { depth: 0, tab: 'home' }, safeArea: { bottom: 25, left: 0, right: 0, top: 32 },
  scale: 2, screen: { h: 1032, w: 1376 }, t: 374, vSize: 'regular', window: { h: 1032, w: 1376 }, writes: 1, ...over,
})

/** A run folder: `layout/<shot>.json` and `shots/<shot>.png`. */
function run(parts: { layout?: Record<string, unknown>; shots?: Record<string, Buffer> }) {
  const dir = mkdtempSync(join(tmpdir(), 'tc-proofcmp-'))
  dirs.push(dir)
  mkdirSync(join(dir, 'layout'), { recursive: true }); mkdirSync(join(dir, 'shots'), { recursive: true })
  for (const [name, body] of Object.entries(parts.layout ?? {})) {
    mkdirSync(dirname(join(dir, 'layout', `${name}.json`)), { recursive: true })
    writeFileSync(join(dir, 'layout', `${name}.json`), JSON.stringify(body))
  }
  for (const [name, body] of Object.entries(parts.shots ?? {})) writeFileSync(join(dir, 'shots', `${name}.png`), body)
  return dir
}
const compare = (base: string, head: string, ...args: string[]) => {
  const r = spawnSync('python3', ['-I', script, base, head, ...args], { encoding: 'utf8' })
  return { status: r.status, lines: r.stdout.trim().split('\n').filter(Boolean), err: r.stderr.trim() }
}
const same = () => ({ layout: { 'a-light': report(), 'b/dark': report() }, shots: { 'a-light': picture(), 'b': picture(6, 6) } })

describe('proof_compare', () => {
  it('passes two equal runs, ignoring macOS dropping files', () => {
    const base = run(same()), head = run(same())
    writeFileSync(join(head, 'shots', '._a-light.png'), 'junk')
    writeFileSync(join(head, 'layout', '._a-light.json'), 'junk')
    const r = compare(base, head)
    expect(r.status).toBe(0)
    expect(r.lines).toEqual(['SUMMARY equal: 2 layout reports and 2 stills paired, 0 differences'])
  })

  it('names a changed window size and a changed note', () => {
    const base = run(same())
    const head = run({ ...same(), layout: { 'a-light': report({ window: { h: 1032, w: 1000 }, notes: { sidebar: 'hidden', 'split.width': '1376' } }), 'b/dark': report() } })
    const r = compare(base, head)
    expect(r.status).toBe(1)
    expect(r.lines).toContain('DIFF a-light window: {"h":1032,"w":1376} -> {"h":1032,"w":1000}')
    expect(r.lines).toContain('DIFF a-light notes.sidebar: "visible" -> "hidden"')
    expect(r.lines.at(-1)).toMatch(/^SUMMARY different: .* 2 differences$/)
  })

  it('names a note added on the head and a note the head lost, and lets an allowed prefix through', () => {
    const base = run(same())
    const extra = { sidebar: 'visible', 'split.width': '1376', 'columns': '527,0,528', 'pad.width': '320' }
    const head = run({ ...same(), layout: { 'a-light': report({ notes: extra }), 'b/dark': report({ notes: { sidebar: 'visible' } }) } })
    const added = compare(base, head)
    expect(added.status).toBe(1)
    expect(added.lines).toContain('DIFF a-light notes.columns: absent -> "527,0,528"')
    expect(added.lines).toContain('DIFF a-light notes.pad.width: absent -> "320"')
    expect(added.lines).toContain('DIFF b/dark notes.split.width: "1376" -> absent')

    const allowed = compare(base, head, '--allow-new', 'columns,pad.')
    expect(allowed.lines.filter((l) => l.startsWith('DIFF'))).toEqual(['DIFF b/dark notes.split.width: "1376" -> absent'])
    // The allowance is for notes the head adds, not for a base note it drops or changes.
    const changed = run({ ...same(), layout: { 'a-light': report({ notes: { sidebar: 'visible', 'split.width': '1376', columns: 'x' } }), 'b/dark': report() } })
    const baseWithColumns = run({ ...same(), layout: { 'a-light': report({ notes: { sidebar: 'visible', 'split.width': '1376', columns: 'y' } }), 'b/dark': report() } })
    expect(compare(baseWithColumns, changed, '--allow-new', 'columns').lines).toContain('DIFF a-light notes.columns: "y" -> "x"')
  })

  it('holds the ignore list: clocks, counters, ids and the thread id', () => {
    const noisy = (n: number) => report({
      t: n, writes: n, fps: 30 + n, rowInits: { rows: n, inits: n, violations: 0 }, counts: { a: n }, transcriptAtBottom: n % 2,
      route: { depth: 0, tab: 'home', thread: `env_${n}:ios-chat` },
      notes: { sidebar: 'visible', 'split.width': '1376', bornOpenedAt: String(n), 'web.instance': `h${n}`, write: `${n} pinTail`, 'work.route': `list > ${n}`, turnLine: n % 2 ? 'working' : 'closed' },
    })
    const base = run({ layout: { x: noisy(1) } }), head = run({ layout: { x: noisy(2) } })
    expect(compare(base, head).status).toBe(0)
    // A thread on one side only is still a difference; --ignore adds a note of its own.
    expect(compare(run({ layout: { x: report() } }), head).lines).toContain('DIFF x route.thread: absent -> "set"')
    const mine = run({ layout: { x: report({ notes: { sidebar: 'visible', 'split.width': '1376', mine: '1' } }) } })
    const plain = run({ layout: { x: report() } })
    expect(compare(plain, mine).status).toBe(1)
    expect(compare(plain, mine, '--ignore', 'mi*').status).toBe(0)
  })

  it('compares hinge, safe area, route segment and a layout present on one side only', () => {
    const base = run({ layout: { x: report(), only: report() } })
    const head = run({ layout: { x: report({ hinge: { state: 'open', angle: 90 }, safeArea: { bottom: 0, left: 0, right: 0, top: 32 }, route: { depth: 1, tab: 'home', segment: 'diff' } }) } })
    const r = compare(base, head)
    expect(r.lines).toContain('DIFF x hinge: null -> {"angle":90,"state":"open"}')
    expect(r.lines).toContain('DIFF x safeArea: {"bottom":25,"left":0,"right":0,"top":32} -> {"bottom":0,"left":0,"right":0,"top":32}')
    expect(r.lines).toContain('DIFF x route.depth: 0 -> 1')
    expect(r.lines).toContain('DIFF x route.segment: absent -> "diff"')
    expect(r.lines).toContain('DIFF only layout: present -> missing')
  })

  it('catches a still with one pixel changed, with its box, and allows it within the tolerance', () => {
    const base = run(same())
    const head = run({ ...same(), shots: { 'a-light': picture(12, 10, (x, y, p) => (x === 7 && y === 4 ? [p[0], p[1] ^ 0x40, p[2], 255] : p)), b: picture(6, 6) } })
    const r = compare(base, head)
    expect(r.status).toBe(1)
    expect(r.lines).toContain('DIFF a-light pixels: 0 differing -> 1 differing in x7-7 y4-4 (tolerance 0)')
    expect(compare(base, head, '--tolerance', '1').status).toBe(0)
  })

  it('counts the differing pixels and their bounding box', () => {
    const base = run(same())
    const hit = (x: number, y: number) => (x === 2 && y === 3) || (x === 9 && y === 8)
    const head = run({ ...same(), shots: { 'a-light': picture(12, 10, (x, y, p) => (hit(x, y) ? [255 - p[0], p[1], p[2], 255] : p)), b: picture(6, 6) } })
    const r = compare(base, head, '--tolerance', '1')
    expect(r.lines).toContain('DIFF a-light pixels: 0 differing -> 2 differing in x2-9 y3-8 (tolerance 1)')
  })

  it('forgives a channel off by two and not by three', () => {
    const base = run(same())
    const nudge = (d: number) => run({ ...same(), shots: { 'a-light': picture(12, 10, (x, y, p) => (x === 1 && y === 1 ? [Math.min(255, p[0] + d), p[1], p[2], 255] : p)), b: picture(6, 6) } })
    expect(compare(base, nudge(2)).status).toBe(0)
    expect(compare(base, nudge(3)).status).toBe(1)
  })

  it('names a size difference, and a still missing on one side when it is asked for', () => {
    const base = run(same())
    const head = run({ ...same(), shots: { 'a-light': picture(14, 10), b: picture(6, 6) } })
    expect(compare(base, head).lines).toContain('DIFF a-light size: 12x10 -> 14x10')
    const gone = run({ ...same(), shots: { b: picture(6, 6) } })
    const list = join(base, 'stills.txt')
    writeFileSync(list, '# the shots\na-light\nshots/b.png\n')
    const r = compare(base, gone, '--stills', list)
    expect(r.status).toBe(1)
    expect(r.lines).toContain('DIFF a-light still: present -> missing')
    // Without a list a still on one side is only noted: the default is every still both sides have.
    const plain = compare(base, gone)
    expect(plain.lines[0]).toMatch(/^NOTE a-light: a still on the base only/)
    expect(plain.status).toBe(0)
  })

  it('compares only the stills the list names', () => {
    const base = run(same())
    const head = run({ ...same(), shots: { 'a-light': picture(12, 10, (x, y, p) => (x === 1 && y === 1 ? [200, 0, 0, 255] : p)), b: picture(6, 6) } })
    const list = join(base, 'stills.txt')
    writeFileSync(list, 'b\n')
    expect(compare(base, head, '--stills', list).status).toBe(0)
    expect(compare(base, head).status).toBe(1)
  })

  it('exits 2 for an empty side, nothing paired, and a bad call; never 0', () => {
    const empty = run({})
    const full = run(same())
    for (const r of [compare(empty, full), compare(full, empty), compare(empty, run({}))]) {
      expect(r.status).toBe(2)
      expect(r.lines.at(-1)).toMatch(/judges nothing/)
    }
    // Reports and stills that share no name pair nothing.
    const other = run({ layout: { z: report() }, shots: { z: picture() } })
    expect(compare(full, other).status).toBe(2) // the one-sided reports print as differences, but nothing was judged
    expect(compare(run({ shots: { p: picture() } }), run({ shots: { q: picture() } })).status).toBe(2)
    expect(compare(full, join(full, 'nope')).status).toBe(2)
    expect(compare(full, full, '--tolerance', '-1').status).toBe(2)
    expect(spawnSync('python3', ['-I', script], { encoding: 'utf8' }).status).toBe(2)
  })

  it('writes --json', () => {
    const out = join(run({}), 'out.json')
    const base = run(same()), head = run({ ...same(), layout: { 'a-light': report({ scale: 3 }), 'b/dark': report() } })
    expect(compare(base, head, '--json', out).status).toBe(1)
    const data = JSON.parse(readFileSync(out, 'utf8'))
    expect(data).toMatchObject({ verdict: 'different', layouts: 2, stills: 2, diffs: [{ shot: 'a-light', field: 'scale', base: '2', head: '3' }] })
  })
})
