import { SerializeAddon } from '@xterm/addon-serialize'
import { Terminal, type IMarker } from '@xterm/headless/lib-headless/xterm-headless.mjs'
import { TERMINAL_SCROLLBACK } from '@shared/contract-servers'
import { OutputLine, type Turns } from '@shared/servers/turns'
import type { StreamFrame } from '@shared/servers/wire'
import { Cut } from './cut'
import { pack } from './pack'
import { folderSaid } from './shell'

/** Its lines are held small once it has been still this long, or has printed this long without a rest (pack.ts). */
const STILL_MS = 1_000
const PRINTS_MS = 10_000

/**
 * A terminal's screen as the service keeps it: every byte the server sent goes through a headless xterm, and a viewer
 * that comes is given the whole of it as codes, with what the xterm has not taken yet after it. It also answers what a
 * program asks of its terminal (its kind, where the cursor stands), once and with no window open; a window's own xterm
 * answers none of it.
 */
export class KeptScreen {
  /** Every byte taken in since the start: the count output frames carry. */
  seq = 0
  private readonly term: Terminal
  private readonly codes = new SerializeAddon()
  private readonly line: OutputLine
  private readonly cut = new Cut()
  /** bytes the xterm has parsed; always at a place the bytes may be cut */
  private parsed = 0
  /** when it last took something in or was written out, and when its lines were last held small */
  private stirred = 0
  private loose = 0
  private packing: NodeJS.Timeout | null = null
  /** stands at the newest line since that look: gone, all the lines there were have left */
  private mark: IMarker | undefined

  constructor(o: { cols: number; rows: number; /** where its count starts */ from?: number; turns: Turns; answer(data: string): void; /** the xterm took some: less waits now */ taken?(waiting: number): void; /** its shell said where it stands */ moved?(folder: string): void }) {
    this.seq = this.parsed = o.from ?? 0
    this.term = new Terminal({ cols: o.cols, rows: o.rows, scrollback: TERMINAL_SCROLLBACK, allowProposedApi: true })
    this.term.loadAddon(this.codes as never)
    this.term.onData(o.answer)
    const heard = (folder: string | null): void => void (folder && o.moved?.(folder))
    this.term.onTitleChange((title) => heard(folderSaid('title', title)))
    this.term.parser.registerOscHandler(7, (said) => (heard(folderSaid('address', said)), true))
    this.line = new OutputLine(
      o.turns,
      (bytes, done) => this.term.write(bytes, done),
      (n) => {
        this.parsed += n
        this.stir()
        o.taken?.(this.line.waiting)
      }
    )
  }

  get waiting(): number {
    return this.line.waiting
  }

  take(bytes: Uint8Array): void {
    this.seq += bytes.length
    const whole = this.cut.take(bytes)
    if (whole) this.line.push(whole)
  }

  /** In its place among the bytes, as the viewers have it. */
  resize(cols: number, rows: number): void {
    this.line.mark(() => (this.term.resize(cols, rows), this.stir()), { type: 'size', cols, rows } satisfies StreamFrame)
  }

  /** What a new viewer is sent: the screen, then what came after it. */
  frames(): StreamFrame[] {
    let seq = this.parsed
    this.stir()
    const out: StreamFrame[] = [{ type: 'screen', seq, cols: this.term.cols, rows: this.term.rows, codes: this.written() }]
    for (const item of [...this.line.rest(), ...this.cut.rest()]) {
      if (item instanceof Uint8Array) {
        out.push({ type: 'output', seq, bytes: item })
        seq += item.length
      } else if (item.mark) out.push(item.mark as StreamFrame)
    }
    return out
  }

  text(lines: number): { text: string; cols: number; rows: number; cursor: { x: number; y: number } } {
    const b = this.term.buffer.active
    const out: string[] = []
    for (let y = Math.max(0, b.baseY - lines); y < b.baseY + this.term.rows; y++) out.push(b.getLine(y)?.translateToString(true) ?? '')
    return { text: out.join('\n'), cols: this.term.cols, rows: this.term.rows, cursor: { x: b.cursorX, y: b.cursorY } }
  }

  /** Once all that waits is parsed. */
  settled(): Promise<void> {
    return new Promise((resolve) => this.line.mark(resolve))
  }

  dispose(): void {
    if (this.packing) clearTimeout(this.packing)
    this.packing = null
    this.line.close()
    this.term.dispose()
  }

  private stir(): void {
    this.stirred = Date.now()
    if (this.packing) return
    this.look(this.stirred)
    this.settleIn(STILL_MS)
  }
  private look(now: number): void {
    this.loose = now
    this.mark?.dispose()
    this.mark = this.term.registerMarker()
  }
  private settleIn(ms: number, from = 0): void {
    this.packing = setTimeout(() => this.settle(from), ms)
    this.packing.unref()
  }
  private settle(from: number): void {
    const now = Date.now()
    const still = now - this.stirred
    if (!from) {
      if (still < STILL_MS && now - this.loose < PRINTS_MS) return this.settleIn(STILL_MS - still)
      // it prints so fast that no line stays: what was packed now would be thrown away
      const passing = this.mark?.isDisposed && still < STILL_MS
      this.look(now)
      if (passing) return this.settleIn(STILL_MS)
    }
    const next = pack(this.term, from)
    if (next !== null) this.settleIn(0, next)
    // what came while it packed goes the next time round
    else if (this.stirred >= this.loose) this.settleIn(STILL_MS)
    else this.packing = null
  }

  private written(): string {
    // the serializer ends the shell's own screen in the style of now, which would colour the editor's screen after it
    return this.codes.serialize().replace('\x1b[?1049h', '\x1b[0m\x1b[?1049h') + this.leftOut()
  }

  /**
   * What the serializer leaves out or gets wrong, and a program counts on: the style the next letter takes (its own goes
   * wrong after a link), a hidden cursor and its shape, how the mouse is told, and the lines that scroll (an
   * installer's bar at the foot). None of it has a public name in xterm, whose version is pinned.
   */
  private leftOut(): string {
    const core = (this.term as unknown as { _core: XtermCore })._core
    const { scrollTop, scrollBottom, x, y } = core.buffer
    let out = pen(core)
    if (scrollTop !== 0 || scrollBottom !== this.term.rows - 1) {
      const origin = core.coreService.decPrivateModes.origin
      out += `\x1b[${scrollTop + 1};${scrollBottom + 1}r\x1b[${y + 1 - (origin ? scrollTop : 0)};${Math.min(x, this.term.cols - 1) + 1}H`
    }
    const { cursorStyle, cursorBlink } = core.coreService.decPrivateModes
    if (cursorStyle) out += `\x1b[${{ block: 2, underline: 4, bar: 6 }[cursorStyle] - (cursorBlink ? 1 : 0)} q`
    const mouse = { SGR: 1006, SGR_PIXELS: 1016 }[core.coreMouseService.activeEncoding]
    if (mouse) out += `\x1b[?${mouse}h`
    if (core.coreService.isCursorHidden) out += '\x1b[?25l'
    return out
  }
}

/** The style of the next letter, from nothing, with the link it is inside. */
function pen({ _inputHandler: { _curAttrData: a }, _oscLinkService: links }: XtermCore): string {
  const colour = (base: 30 | 40, rgb: boolean, palette: boolean, n: number): number[] =>
    rgb ? [base + 8, 2, (n >>> 16) & 255, (n >>> 8) & 255, n & 255] : !palette ? [] : n >= 16 ? [base + 8, 5, n] : [(n & 8 ? base + 60 : base) + (n & 7)]
  const flags: [number, number][] = [[1, a.isBold()], [2, a.isDim()], [3, a.isItalic()], [4, a.fg & 0x10000000], [5, a.isBlink()], [7, a.isInverse()], [8, a.isInvisible()], [9, a.isStrikethrough()], [53, a.isOverline()]]
  const codes = [0, ...flags.filter(([, on]) => on).map(([code]) => code), ...colour(30, a.isFgRGB(), a.isFgPalette(), a.getFgColor()), ...colour(40, a.isBgRGB(), a.isBgPalette(), a.getBgColor())]
  const link = a.extended.urlId ? links.getLinkData(a.extended.urlId)?.uri : undefined
  return `\x1b[${codes.join(';')}m${link ? `\x1b]8;;${link}\x1b\\` : ''}`
}

type Flag = 'isBold' | 'isDim' | 'isItalic' | 'isBlink' | 'isInverse' | 'isInvisible' | 'isStrikethrough' | 'isOverline'
interface XtermCore {
  _inputHandler: { _curAttrData: Record<Flag, () => number> & Record<'isFgRGB' | 'isBgRGB' | 'isFgPalette' | 'isBgPalette', () => boolean> & Record<'getFgColor' | 'getBgColor', () => number> & { fg: number; extended: { urlId: number } } }
  _oscLinkService: { getLinkData(id: number): { uri: string } | undefined }
  buffer: { scrollTop: number; scrollBottom: number; x: number; y: number }
  coreService: { isCursorHidden: boolean; decPrivateModes: { origin: boolean; cursorStyle?: 'block' | 'underline' | 'bar'; cursorBlink?: boolean } }
  coreMouseService: { activeEncoding: string }
}
