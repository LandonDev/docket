import { SerializeAddon } from '@xterm/addon-serialize'
import { Terminal } from '@xterm/headless'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OutputLine, Turns } from '@shared/servers/turns'
import type { StreamFrame } from '@shared/servers/wire'
import { Cut } from './cut'
import { KeptScreen } from './screen'

const enc = new TextEncoder()
const dec = new TextDecoder()
const write = (t: Terminal, data: string | Uint8Array): Promise<void> => new Promise((r) => t.write(data, r))

/** Everything a person sees: the lines, the cursor and the modes. */
function seen(t: Terminal): unknown {
  const b = t.buffer.active
  const core = (t as unknown as { _core: { coreService: { isCursorHidden: boolean }; coreMouseService: { activeEncoding: string }; buffer: { scrollTop: number; scrollBottom: number } } })._core
  const paint = new SerializeAddon()
  paint.activate(t as never)
  return {
    colours: paint.serialize(),
    lines: Array.from({ length: b.length }, (_, y) => b.getLine(y)!.translateToString(true)),
    cursor: [b.cursorX, b.cursorY],
    alt: b.type,
    modes: { ...t.modes, synchronizedOutputMode: false },
    hidden: core.coreService.isCursorHidden,
    mouse: core.coreMouseService.activeEncoding,
    region: [core.buffer.scrollTop, core.buffer.scrollBottom]
  }
}
/** A new window's terminal, given a screen's frames as lib/serverStream.ts gives them. */
async function window_(frames: StreamFrame[]): Promise<Terminal> {
  const s = frames[0] as Extract<StreamFrame, { type: 'screen' }>
  const t = new Terminal({ cols: s.cols, rows: s.rows, scrollback: 5000, allowProposedApi: true })
  await write(t, s.codes)
  const line = new OutputLine(new Turns(), (b, done) => t.write(b, done), () => {})
  for (const f of frames.slice(1)) {
    if (f.type === 'output') line.push(f.bytes)
    if (f.type === 'size') line.mark(() => t.resize(f.cols, f.rows))
  }
  await new Promise<void>((resolve) => line.mark(resolve))
  return t
}
const screen = (cols = 40, rows = 8): { kept: KeptScreen; said: string[] } => {
  const said: string[] = []
  return { kept: new KeptScreen({ cols, rows, turns: new Turns(), answer: (d) => said.push(d) }), said }
}

/** What an evening in a terminal prints: colours, letters of four bytes, an editor, a progress bar's fixed foot, titles, links. */
const EVENING = [
  '\x1b]0;a title é\x07\x1b[32muser@web\x1b[0m:~$ ls\r\n',
  ...Array.from({ length: 30 }, (_, i) => `\x1b[1;3${i % 8}mfile-${i} — ünï 🚀 漢字\x1b[0m\r\n`),
  '\x1b]8;;https://example.com\x1b\\a link\x1b]8;;\x1b\\\r\n',
  '\x1b[?2004h\x1b[?1h',
  '\x1b[?1049h\x1b[H\x1b[2J\x1b[?1002h\x1b[?1006h\x1b[?25l\x1b[2;6r\x1b[3;5Hin the editor',
  '\x1b[7mstatus\x1b[0m \u009b1mbold\u009b0m'
].join('')

describe('the kept screen', () => {
  it('gives a window that comes at any byte the very screen of one that was there from the start', async () => {
    const all = enc.encode(EVENING)
    const first = new Terminal({ cols: 40, rows: 8, scrollback: 5000, allowProposedApi: true })
    await write(first, all)
    // every cut near the sequences' and the letters' insides, and a spread of the rest
    for (let at = 0; at <= all.length; at += at > all.length - 160 || at < 120 ? 1 : 7) {
      const { kept } = screen()
      kept.take(all.slice(0, at))
      if (at % 2) await kept.settled()
      const frames = kept.frames()
      const last = frames.at(-1)!
      const have = last.type === 'output' ? last.seq + last.bytes.length : (frames[0] as { seq: number }).seq
      expect(have).toBe(at)
      const late = await window_([...frames, { type: 'output', seq: at, bytes: all.slice(at) }])
      expect(seen(late), `cut at ${at}`).toEqual(seen(first))
      kept.dispose()
    }
  })

  it('has a new size in its place among the bytes', async () => {
    const { kept } = screen(20, 4)
    kept.take(enc.encode('x'.repeat(30)))
    kept.resize(10, 4)
    kept.take(enc.encode('\r\nafter'))
    const t = await window_(kept.frames())
    await kept.settled()
    expect(seen(t)).toEqual(seen(await window_(kept.frames())))
    expect(t.cols).toBe(10)
  })

  it('answers what a program asks of its terminal, once', async () => {
    const { kept, said } = screen()
    kept.take(enc.encode('abc\x1b[6n\x1b[c'))
    await kept.settled()
    expect(said).toEqual(['\x1b[1;4R', '\x1b[?1;2c'])
    // the screen a window is given asks nothing
    const late = new Terminal({ cols: 40, rows: 8, allowProposedApi: true })
    late.onData((d) => said.push(d))
    await write(late, (kept.frames()[0] as { codes: string }).codes)
    expect(said).toHaveLength(2)
  })

  it('reads as words, with the lines above it that are asked for', async () => {
    const { kept } = screen(20, 3)
    kept.take(enc.encode('one\r\ntwo\r\n\x1b[31mthree\x1b[0m\r\nfour'))
    await kept.settled()
    expect(kept.text(0)).toEqual({ text: 'two\nthree\nfour', cols: 20, rows: 3, cursor: { x: 4, y: 2 } })
    expect(kept.text(50).text).toBe('one\ntwo\nthree\nfour')
  })
})

describe('the lines above a kept screen', () => {
  const small = (kept: KeptScreen): number => {
    const { lines } = (kept as unknown as { term: { _core: { buffers: { normal: { lines: { length: number; get(i: number): { _in?: unknown } } } } } } }).term._core.buffers.normal
    return Array.from({ length: lines.length }, (_, i) => lines.get(i)).filter((l) => l._in).length
  }
  /** The xterm takes its bytes on timers too. */
  const print = async (kept: KeptScreen, lines: number): Promise<void> => {
    kept.take(enc.encode('a line\r\n'.repeat(lines)))
    let taken = false
    void kept.settled().then(() => (taken = true))
    while (!taken) await vi.advanceTimersByTimeAsync(1)
  }
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }))
  afterEach(() => void vi.useRealTimers())

  it('are held small once it rests, and again after a window was given it', async () => {
    const { kept } = screen(40, 8)
    await print(kept, 3000)
    await vi.advanceTimersByTimeAsync(900)
    expect(small(kept)).toBe(0)
    await vi.advanceTimersByTimeAsync(300)
    expect(small(kept)).toBe(2993)
    kept.frames()
    expect(small(kept)).toBe(0)
    await vi.advanceTimersByTimeAsync(1_200)
    expect(small(kept)).toBe(2993)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('are held small now and then while it prints without a rest', async () => {
    const { kept } = screen(40, 8)
    for (let i = 0; i < 24; i++) {
      await print(kept, 50)
      await vi.advanceTimersByTimeAsync(500)
    }
    expect(small(kept)).toBeGreaterThan(900)
    kept.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('are left as they are while it prints so fast that none stays, and held small once it rests', async () => {
    const { kept } = screen(40, 8)
    for (let i = 0; i < 24; i++) {
      await print(kept, 400)
      await vi.advanceTimersByTimeAsync(500)
      expect(small(kept)).toBe(0)
    }
    await vi.advanceTimersByTimeAsync(1_200)
    expect(small(kept)).toBe(5_000)
  })
})

describe('where the bytes may be cut', () => {
  it('waits for the end of a letter and of a sequence, and not for ever', () => {
    const cut = new Cut()
    const rocket = enc.encode('🚀')
    expect(cut.take(rocket.subarray(0, 2))).toBeNull()
    expect(dec.decode(cut.take(rocket.subarray(2))!)).toBe('🚀')
    expect(dec.decode(cut.take(enc.encode('a\x1b[3'))!)).toBe('a')
    expect(cut.rest()).toHaveLength(1)
    expect(dec.decode(cut.take(enc.encode('1mb'))!)).toBe('\x1b[31mb')
    expect(cut.take(enc.encode('\x1b]52;c;' + 'A'.repeat(1000)))).toBeNull()
    expect(cut.take(new Uint8Array(70_000).fill(65))!.length).toBe(71_007)
  })
})
