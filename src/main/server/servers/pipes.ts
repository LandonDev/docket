import type { ServerStream } from '@shared/servers/service'
import { STREAM_ACK_EVERY, STREAM_WINDOW_BYTES, type StreamEnd, type StreamFrame } from '@shared/servers/wire'
import { ServersError } from '@shared/servers/words'

/** The two ways of a `file` stream, as this host holds its end (docs/agents/servers.md "The wire"): at most a window is ever on its way, or in memory. */

export const WELL: StreamFrame = { type: 'end', end: { code: 0, error: null, words: null } }

/** Bytes to the service. */
export class Sender {
  private at: number
  private acked: number
  private gone = false
  private wake = (): void => {}

  constructor(
    private readonly stream: ServerStream,
    from = 0,
    /** a stream that hears its other way too listens itself, and tells this */
    listen = true
  ) {
    this.at = this.acked = from
    stream.onClose(() => this.over())
    if (listen) stream.onFrame((f) => this.heard(f))
  }
  heard(f: StreamFrame): void {
    if (f.type === 'ack') this.acked = Math.max(this.acked, f.upTo)
    else if (f.type === 'end') this.gone = true
    this.wake()
  }
  private over(): void {
    this.gone = true
    this.wake()
  }
  /** False once nobody takes them any more. */
  async send(bytes: Uint8Array): Promise<boolean> {
    while (!this.gone && this.at - this.acked >= STREAM_WINDOW_BYTES) await new Promise<void>((r) => (this.wake = r))
    if (this.gone) return false
    this.stream.send({ type: 'data', offset: this.at, bytes })
    this.at += bytes.length
    return true
  }
  /** All of it went; the other end closes once it has it. */
  async end(): Promise<void> {
    this.stream.send(WELL)
    while (!this.gone && this.acked < this.at) await new Promise<void>((r) => (this.wake = r))
  }
}

/** Bytes from the service: in order, without a gap, and to a plain end, or an error. */
export class Receiver {
  /** what it ended with */
  last: StreamEnd | null = null
  private readonly came: Uint8Array[] = []
  private next: number
  private taken: number
  private said: number
  private gone = false
  private wrong = false
  private wake = (): void => {}

  constructor(
    private readonly stream: ServerStream,
    from = 0,
    private readonly other?: (f: StreamFrame) => void
  ) {
    this.next = this.taken = this.said = from
    stream.onClose(() => {
      this.gone = true
      this.wake()
    })
    stream.onFrame((f) => {
      if (f.type === 'data') {
        if (f.offset !== this.next) this.wrong = true
        this.next += f.bytes.length
        this.came.push(f.bytes)
      } else if (f.type === 'end') this.last ??= f.end
      else this.other?.(f)
      this.wake()
    })
  }

  async *bytes(): AsyncGenerator<Buffer> {
    for (;;) {
      if (this.wrong) throw new ServersError('failed', { what: 'The copy', detail: 'its pieces came out of order' })
      const next = this.came.shift()
      if (next) {
        yield Buffer.from(next.buffer, next.byteOffset, next.byteLength)
        this.taken += next.length
        if (this.taken - this.said >= STREAM_ACK_EVERY || !this.came.length) this.stream.send({ type: 'ack', upTo: (this.said = this.taken) })
      } else if (this.last) {
        // the other side gave up: what is here stays for the next try
        if (this.last.error) throw new ServersError('ended')
        return
      } else if (this.gone) throw new ServersError('dropped', { on: 'the server' })
      else await new Promise<void>((r) => (this.wake = r))
    }
  }
}
