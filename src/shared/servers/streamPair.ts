import type { ServerStream } from './service'
import type { StreamFrame, StreamKind } from './wire'

/** Both ends of a stream in one process: what one sends the other hears, and either's close closes both. */
export class StreamPair {
  readonly near: ServerStream
  readonly far: ServerStream
  constructor(kind: StreamKind) {
    const ends = [0, 1].map(() => ({ frame: [] as ((f: StreamFrame) => void)[], close: [] as (() => void)[], held: [] as StreamFrame[] }))
    let open = true
    const end = (me: number): ServerStream => ({
      kind,
      send: (f) => {
        if (!open) return true
        const to = ends[1 - me]
        // a frame sent before anyone listens is kept for the first listener, as a socket's buffer would
        if (to.frame.length) for (const fn of to.frame) fn(f)
        else to.held.push(f)
        return true
      },
      onFrame: (fn) => {
        ends[me].frame.push(fn)
        for (const f of ends[me].held.splice(0)) fn(f)
      },
      onDrain: () => {},
      onClose: (fn) => void ends[me].close.push(fn),
      close: () => {
        if (!open) return
        open = false
        for (const e of ends) for (const fn of e.close) fn()
      }
    })
    this.near = end(0)
    this.far = end(1)
  }
}
