import type { TerminalDriver } from '@shared/contract-servers'
import type { ServerStream } from '@shared/servers/service'
import { TERMINAL_BEHIND_BYTES, type StreamFrame } from '@shared/servers/wire'
import type { KeptScreen } from './screen'

/**
 * One window on a terminal. It says how much it has drawn (`ack`), and one that falls behind is left alone until it has
 * drawn what it was sent, then given the screen as it is now: it misses the lines that flew past and holds up nobody. A
 * window that shows something else says nothing at all, so it costs one such backlog and no more, until it asks
 * `redraw`.
 */
export class Viewer {
  /** the end the door puts on the wire */
  readonly end: ServerStream
  private onFrame: ((f: StreamFrame) => void) | null = null
  private readonly held: StreamFrame[] = []
  private readonly closing: (() => void)[] = []
  private open = true
  private sent = 0
  private drawn = 0
  private behind = false

  constructor(
    private readonly screen: KeptScreen,
    o: { frame(f: StreamFrame): void; gone(): void }
  ) {
    this.end = {
      kind: 'terminal',
      send: (f) => {
        if (!this.open) return true
        if (f.type === 'ping') this.say({ type: 'pong', nonce: f.nonce })
        else if (f.type === 'redraw') this.show()
        else if (f.type === 'ack') this.ack(f.upTo)
        else o.frame(f)
        return true
      },
      onFrame: (fn) => {
        this.onFrame = fn
        for (const f of this.held.splice(0)) fn(f)
      },
      onDrain: () => {},
      onClose: (fn) => void this.closing.push(fn),
      close: () => {
        if (!this.open) return
        this.open = false
        o.gone()
      }
    }
  }

  say(f: StreamFrame): void {
    if (!this.open) return
    if (this.onFrame) this.onFrame(f)
    else this.held.push(f)
  }

  /** The whole screen, and what is on its way into it. */
  show(): void {
    this.behind = false
    this.sent = this.screen.seq
    for (const f of this.screen.frames()) {
      if (f.type === 'screen') this.drawn = f.seq
      this.say(f)
    }
  }

  /** New output, already counted in the screen's `seq`. */
  output(bytes: Uint8Array): void {
    if (this.behind) return
    if (this.sent - this.drawn + bytes.length > TERMINAL_BEHIND_BYTES) {
      this.behind = true
      // one that has drawn everything says nothing more: it is shown the screen now
      if (this.drawn >= this.sent) this.show()
      return
    }
    const seq = this.sent
    this.sent += bytes.length
    this.say({ type: 'output', seq, bytes })
  }

  private ack(upTo: number): void {
    // a count past what was sent is no count of ours
    this.drawn = Math.max(this.drawn, Math.min(upTo, this.sent))
    if (this.behind && this.drawn >= this.sent) this.show()
  }

  /** A size, for one that still follows; one that is behind gets it with its next screen. */
  size(cols: number, rows: number): void {
    if (!this.behind) this.say({ type: 'size', cols, rows })
  }

  driver(driver: TerminalDriver | null, stream: string): void {
    this.say({ type: 'driver', mine: driver?.who === 'owner' && driver.stream === stream, driver })
  }

  finish(end: Extract<StreamFrame, { type: 'end' }>['end']): void {
    this.say({ type: 'end', end })
    this.open = false
    for (const fn of this.closing) fn()
  }
}
