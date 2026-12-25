import { SerializeAddon } from '@xterm/addon-serialize'
import { Terminal } from '@xterm/headless/lib-headless/xterm-headless.mjs'
import { describe, expect, it } from 'vitest'
import { pack, PACK_AT_ONCE } from './pack'

const make = (cols = 60, scrollback = 900): Terminal => new Terminal({ cols, rows: 10, scrollback, allowProposedApi: true })
const write = (t: Terminal, data: string): Promise<void> => new Promise((r) => t.write(data, r))
const packAll = (t: Terminal): void => {
  for (let at: number | null = 0; at !== null; ) at = pack(t, at)
}
interface Raw {
  _in?: unknown
  _data: Uint32Array
  _combined: object
  _extendedAttrs: object
  isWrapped: boolean
}
const raw = (t: Terminal): Raw[] => {
  const { lines } = (t as unknown as { _core: { buffers: { normal: { lines: { length: number; get(i: number): Raw } } } } })._core.buffers.normal
  return Array.from({ length: lines.length }, (_, i) => lines.get(i))
}
/** Every cell of every line, with all xterm holds of it. */
const cells = (t: Terminal): unknown[] => raw(t).map((l) => [[...l._data], { ...l._combined }, JSON.stringify(l._extendedAttrs), l.isWrapped])
const written = (t: Terminal): string => {
  const paint = new SerializeAddon()
  paint.activate(t as never)
  return paint.serialize()
}

/** Lines of every kind, the same ones each run: plain, wide, joined letters, a colour a cell, styled ends, links, wraps. */
function evening(lines: number, seed: number): string {
  let n = seed
  const next = (most: number): number => (n = (n * 1103515245 + 12345) & 0x7fffffff) % most
  const kinds = [
    () => `file-${next(1e6)}.log ${'word '.repeat(next(9))}`,
    () => `漢字 🚀 ünï e\u0301 ${next(99)}`,
    () => Array.from({ length: next(50) }, () => `\x1b[38;5;${next(256)}m${String.fromCharCode(33 + next(90))}`).join('') + '\x1b[0m',
    () => `\x1b[48;2;${next(256)};20;30m\x1b[1;3mto the end\x1b[K\x1b[0m`,
    () => `\x1b]8;;https://example.com/${next(9)}\x1b\\a link\x1b]8;;\x1b\\ \x1b[4:3;58;5;${next(200)}mcurly\x1b[0m`,
    () => 'one long line that wraps '.repeat(next(12)),
    () => ''
  ]
  return Array.from({ length: lines }, () => `${kinds[next(kinds.length)]!()}\r\n`).join('')
}

describe('lines held small', () => {
  it('are the very same lines to whoever reads, widens or prints over them', async () => {
    const [one, two] = [make(), make()]
    for (let round = 0; round < 8; round++) {
      const more = evening(250, round + 1)
      await Promise.all([write(one, more), write(two, more)])
      packAll(two)
      // the colours of one line are looked at while the rest stay packed
      if (round % 3 === 1) expect(raw(two)[5]!._data).toEqual(raw(one)[5]!._data)
      if (round % 4 === 2) for (const t of [one, two]) t.resize([90, 31, 60][round % 3]!, 12)
    }
    expect(raw(two).filter((l) => l._in).length).toBeGreaterThan(500)
    expect(written(two)).toBe(written(one))
    packAll(two)
    expect(cells(two)).toEqual(cells(one))
    // and again with all of it read once
    packAll(two)
    await Promise.all([write(one, evening(1200, 99)), write(two, evening(1200, 99))])
    expect(cells(two)).toEqual(cells(one))
  })

  it('are packed a few at a time, the screen itself never', async () => {
    const t = make()
    await write(t, evening(1500, 7))
    expect(pack(t)).toBe(PACK_AT_ONCE)
    expect(raw(t).filter((l) => l._in)).toHaveLength(PACK_AT_ONCE)
    packAll(t)
    expect(raw(t).filter((l) => l._in)).toHaveLength(900)
    expect(raw(t).slice(-10).some((l) => l._in)).toBe(false)
    expect(pack(t)).toBeNull()
  })
})
