import { joined } from '@shared/servers/turns'

/**
 * Where a terminal's bytes may be cut: after a whole character and outside an escape sequence. A screen written out in
 * the middle of one would leave a new viewer the sequence's end alone, shown as letters. So the kept screen takes bytes
 * only up to the last such place, and what is left waits here for the rest of it.
 */

/** A sequence longer than this is not waited for (an image, or a server that never ends one). */
const HOLD_MAX = 64 * 1024

type State = 'text' | 'esc' | 'csi' | 'string' | 'osc' | 'string-esc'

export class Cut {
  private state: State = 'text'
  private more = 0
  private c1 = false
  private held: Uint8Array[] = []
  private size = 0

  /** Everything up to the last safe place, or null when there is none in these bytes. */
  take(bytes: Uint8Array): Uint8Array | null {
    let safe = this.scan(bytes)
    if (this.size + bytes.length - safe > HOLD_MAX) safe = bytes.length
    if (!safe) {
      this.held.push(bytes)
      this.size += bytes.length
      return null
    }
    const head = this.held.length ? joined([...this.held, bytes.subarray(0, safe)]) : bytes.subarray(0, safe)
    this.held = safe < bytes.length ? [bytes.subarray(safe)] : []
    this.size = bytes.length - safe
    return head
  }

  /** What waits for the end of its sequence. */
  rest(): readonly Uint8Array[] {
    return this.held
  }

  private scan(bytes: Uint8Array): number {
    let { state, more, c1 } = this
    let safe = 0
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]
      if (state === 'text') {
        if (more > 0 && b >= 0x80 && b < 0xc0) {
          more--
          // U+0080 to U+009F: the one-character forms of the same sequences
          if (c1 && b < 0xa0) state = b === 0x9b ? 'csi' : b === 0x9d ? 'osc' : b === 0x90 || b === 0x98 || b === 0x9e || b === 0x9f ? 'string' : 'text'
          c1 = false
        } else {
          more = b >= 0xf0 ? 3 : b >= 0xe0 ? 2 : b >= 0xc0 ? 1 : 0
          c1 = b === 0xc2
          if (b === 0x1b) state = 'esc'
        }
      } else if (b === 0x18 || b === 0x1a) state = 'text'
      else if (state === 'csi') {
        if (b === 0x1b) state = 'esc'
        else if (b >= 0x40 && b <= 0x7e) state = 'text'
      } else if (state === 'osc' || state === 'string') {
        if (b === 0x1b) state = 'string-esc'
        else if (b === 0x07 && state === 'osc') state = 'text'
      } else if (b !== 0x1b) {
        // after ESC: the start of a longer one, a middle byte, or its whole
        if (b === 0x5b) state = 'csi'
        else if (b === 0x5d) state = 'osc'
        else if (b === 0x50 || b === 0x58 || b === 0x5e || b === 0x5f) state = 'string'
        else if (b >= 0x30) state = 'text'
        else if (b >= 0x20) state = 'esc'
      } else state = 'esc'
      if (state === 'text' && more === 0) safe = i + 1
    }
    Object.assign(this, { state, more, c1 })
    return safe
  }
}
