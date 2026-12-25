import { describe, expect, it, vi } from 'vitest'
import { BITE_BYTES, OutputLine, Turns } from './turns'

/** An xterm that parses when told to. */
function slow(turns: Turns) {
  const got: number[] = []
  const waiting: (() => void)[] = []
  const line = new OutputLine(turns, (b, done) => (got.push(...b), waiting.push(done)), () => {})
  return { line, got, step: () => waiting.shift()?.(), biting: () => waiting.length }
}
const bytes = (n: number, of = 1): Uint8Array => new Uint8Array(n).fill(of)

describe('terminals taking turns', () => {
  it('lets a few bite at once, each a bite, in rotation', () => {
    const turns = new Turns(2)
    const all = [1, 2, 3].map(() => slow(turns))
    for (const t of all) t.line.push(bytes(BITE_BYTES * 2))
    expect(all.map((t) => t.biting())).toEqual([1, 1, 0])
    all[0].step()
    expect(all.map((t) => t.biting())).toEqual([0, 1, 1])
    expect(all[0].line.waiting).toBe(BITE_BYTES)
  })

  it('gives one bite a frame to the others while he types, and as before once he stops', () => {
    vi.useFakeTimers({ toFake: ['performance'] })
    const frames: (() => void)[] = []
    const turns = new Turns(2, (then) => void frames.push(then))
    turns.typed()
    const all = [1, 2, 3].map(() => slow(turns))
    const biting = (): number[] => all.map((t) => t.biting())
    for (const t of all) t.line.push(bytes(BITE_BYTES * 2))
    expect(biting()).toEqual([1, 0, 0])
    all[0].step()
    expect(biting()).toEqual([0, 0, 0])
    frames.shift()!()
    expect(biting()).toEqual([0, 1, 0])
    vi.advanceTimersByTime(1_001)
    all[1].step()
    expect(biting()).toEqual([1, 0, 1])
    vi.useRealTimers()
  })

  it('never makes the one he types in wait for a turn', () => {
    const turns = new Turns(1)
    const flood = slow(turns)
    const mine = slow(turns)
    mine.line.first = true
    flood.line.push(bytes(BITE_BYTES * 9))
    mine.line.push(bytes(1, 7))
    expect(mine.got).toEqual([7])
  })

  it('keeps the order of small pieces and marks, and joins the pieces', () => {
    const t = slow(new Turns())
    const said: unknown[] = []
    t.line.push(bytes(1, 1))
    t.line.push(bytes(1, 2))
    t.line.push(bytes(1, 3))
    t.line.mark(() => said.push([...t.got]), 'size')
    t.line.push(bytes(1, 4))
    expect(t.line.rest()).toEqual([bytes(1, 1), bytes(1, 2), bytes(1, 3), { mark: 'size' }, bytes(1, 4)])
    t.step()
    expect(t.got).toEqual([1, 2, 3])
    t.step()
    expect(said).toEqual([[1, 2, 3]])
    t.step()
    expect(t.got).toEqual([1, 2, 3, 4])
    t.step()
    expect(t.line.waiting).toBe(0)
  })

  it('hands over whole letters, however they arrive, and lets a mark by half of one', () => {
    const letters = new TextEncoder().encode('a—“🚀')
    for (let at = 1; at < letters.length; at++) {
      const pieces: number[][] = []
      const line = new OutputLine(new Turns(), (b, done) => (pieces.push([...b]), done()), () => {})
      const marks: number[] = []
      line.push(letters.slice(0, at))
      line.mark(() => marks.push(at))
      line.push(letters.slice(at))
      expect(pieces.flat()).toEqual([...letters])
      expect(marks).toEqual([at])
      for (const p of pieces) expect(new TextDecoder().decode(new Uint8Array(p))).not.toContain('\ufffd')
    }
  })

  it('gives its turn back when its xterm is gone, whose bite never ends', () => {
    const turns = new Turns(1)
    const gone = slow(turns)
    const next = slow(turns)
    gone.line.push(bytes(5))
    next.line.push(bytes(5))
    expect(next.biting()).toBe(0)
    gone.line.close()
    expect(next.biting()).toBe(1)
    // and the late word of it changes nothing
    gone.step()
    expect(next.biting()).toBe(1)
  })
})
