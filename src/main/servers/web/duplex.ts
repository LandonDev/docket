import { Duplex } from 'node:stream'
import type { ServerStream } from '@shared/servers/service'
import { STREAM_ACK_EVERY, STREAM_WINDOW_BYTES } from '@shared/servers/wire'

/**
 * A `tcp` stream as the connection it carries (docs/agents/servers.md "The wire"), the same at the service's end and at
 * the host's: bytes in order, each way ending by itself, and at most a window of them on its way. The reader's own pace
 * is what acknowledges, so a slow page slows its own server and nothing else.
 */
export function duplexOver(stream: ServerStream): Duplex {
  let [sent, acked, came, said] = [0, 0, 0, 0]
  /** a write that waits for the other end to catch up */
  let held: (() => void) | null = null
  let ended = false
  const ack = (): void => {
    if (came > said) stream.send({ type: 'ack', upTo: (said = came) })
  }
  const out = new Duplex({
    allowHalfOpen: true,
    write: (chunk: Buffer, _encoding, done) => {
      for (let at = 0; at < chunk.length; at += PIECE) stream.send({ type: 'data', offset: sent + at, bytes: chunk.subarray(at, at + PIECE) })
      sent += chunk.length
      if (sent - acked < STREAM_WINDOW_BYTES) done()
      else held = done
    },
    final: (done) => {
      stream.send({ type: 'end', end: { code: 0, error: null, words: null } })
      done()
    },
    read: ack,
    destroy: (err, done) => {
      held = null
      stream.close()
      done(err)
    }
  })
  stream.onFrame((f) => {
    if (out.destroyed) return
    if (f.type === 'ack') {
      acked = Math.max(acked, f.upTo)
      if (!held || sent - acked >= STREAM_WINDOW_BYTES) return
      const go = held
      held = null
      go()
    } else if (f.type === 'data') {
      if (ended || f.offset !== came) return void out.destroy(new Error('its bytes came out of order'))
      came += f.bytes.length
      const room = out.push(Buffer.from(f.bytes.buffer, f.bytes.byteOffset, f.bytes.byteLength))
      if (room && came - said >= STREAM_ACK_EVERY) ack()
    } else if (f.type === 'end') {
      if (f.end.error) return void out.destroy(new Error(f.end.words ?? f.end.error))
      ended = true
      out.push(null)
    }
  })
  stream.onClose(() => {
    // the other end's last words came before it closed: they are read first
    if (ended) held = null
    else if (!out.destroyed) out.destroy()
  })
  return out
}
const PIECE = 1024 * 1024

/**
 * Lets go of one at once. An SSH channel's own `destroy` waits for what the far end will not take, and says it closed
 * only once all it was sent is read: a page he left would hold the server's connection open.
 */
export function drop(d: Duplex): void {
  d.unpipe()
  ;(d as { close?(): void }).close?.()
  d.destroy()
  d.resume()
}
/** Two connections made one: each way ends by itself, and a fault or a close of one ends the other. */
export function splice(a: Duplex, b: Duplex): void {
  for (const [from, to] of [[a, b], [b, a]] as const) {
    from.on('error', () => drop(to))
    from.once('close', () => {
      // what it had said to the end still goes out
      if (!from.readableEnded || !from.writableFinished) drop(to)
    })
    from.pipe(to)
  }
}
