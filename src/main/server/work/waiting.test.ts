import { afterEach, describe, expect, it, vi } from 'vitest'
import { inToolCall, longLine, usesOf, waitingOn, waitingWhile } from './waiting'

const rowOf = () => {
  let line: string | null = null
  const seen: (string | null)[] = []
  return {
    seen,
    now: () => line,
    row: {
      hold: (l: string | null) => {
        line = l
        seen.push(l)
      },
      held: () => line
    }
  }
}

afterEach(() => vi.useRealTimers())

describe('a Work call says what it waits for on its row', () => {
  it('shows a wait while it lasts and clears the row when the call ends', async () => {
    const r = rowOf()
    await inToolCall({ key: 't1', row: r.row, long: () => 'long' }, async () => {
      await waitingWhile('Waking the Windows VM', async () => {
        expect(r.now()).toBe('Waking the Windows VM')
      })
      expect(r.now()).toBe(null)
    })
    expect(r.seen).toEqual(['Waking the Windows VM', null])
  })

  it('says the newest of two waits, then the older one again', async () => {
    const r = rowOf()
    await inToolCall({ key: 't1', row: r.row, long: () => 'long' }, async () => {
      const a = waitingOn('Waking the Windows VM')
      const b = waitingOn('Opening Plan.docx in Word')
      expect(r.now()).toBe('Opening Plan.docx in Word')
      b()
      expect(r.now()).toBe('Waking the Windows VM')
      a()
      a()
    })
    expect(r.now()).toBe(null)
  })

  it('says the long line past its time, and a wait over it', async () => {
    vi.useFakeTimers()
    const r = rowOf()
    let release!: () => void
    const call = inToolCall({ key: 't1', row: r.row, long: () => 'Waiting on Office since 3:04 PM', longMs: 1000 }, () => new Promise<void>((res) => (release = res)))
    await vi.advanceTimersByTimeAsync(999)
    expect(r.now()).toBe(null)
    await vi.advanceTimersByTimeAsync(1)
    expect(r.now()).toBe('Waiting on Office since 3:04 PM')
    release()
    await call
    expect(r.now()).toBe(null)
  })

  it('leaves a line another call of the thread put there', async () => {
    const r = rowOf()
    await inToolCall({ key: 't1', row: r.row, long: () => 'long' }, async () => {
      waitingOn('Waking the Windows VM')
      r.row.hold('Waiting for the Mac to be free')
    })
    expect(r.now()).toBe('Waiting for the Mac to be free')
  })

  it("puts back a computer step's line that a Work wait covered, while that step still waits (Opus R1-O16)", async () => {
    const r = rowOf()
    // a computer step of the thread waits for the Mac
    r.row.hold('Waiting for the Mac to be free')
    await inToolCall({ key: 't1', row: r.row, long: () => 'long' }, async () => {
      await waitingWhile('Waking the Windows VM', async () => {
        expect(r.now()).toBe('Waking the Windows VM')
      })
      expect(r.now()).toBe('Waiting for the Mac to be free')
    })
    expect(r.now()).toBe('Waiting for the Mac to be free')
    // a step that ended under the Work line wrote null over it: nothing stale comes back
    await inToolCall({ key: 't1', row: r.row, long: () => 'long' }, async () => {
      const done = waitingOn('Waking the Windows VM')
      r.row.hold(null)
      done()
    })
    expect(r.now()).toBe(null)
  })

  it('keeps a wait two calls share until the last of them ends (Sol S4)', async () => {
    const r = rowOf()
    let endFirst!: () => void
    let endSecond!: () => void
    const first = inToolCall({ key: 't1', row: r.row, long: () => 'long' }, () => waitingWhile('Waking the Windows VM', () => new Promise<void>((res) => (endFirst = res))))
    const second = inToolCall({ key: 't1', row: r.row, long: () => 'long' }, () => waitingWhile('Waking the Windows VM', () => new Promise<void>((res) => (endSecond = res))))
    await Promise.resolve()
    endFirst()
    await first
    expect(r.now()).toBe('Waking the Windows VM')
    endSecond()
    await second
    expect(r.now()).toBe(null)
  })

  it('says nothing outside a call', () => {
    const done = waitingOn('Waking the Windows VM')
    done()
    expect(typeof done).toBe('function')
  })

  it('names what a tool uses in plain words, never the tool', () => {
    expect(usesOf('windows_act')).toBe('the Windows VM')
    expect(usesOf('box_browser_observe')).toBe('the box browser')
    expect(usesOf('office_doc_read')).toBe('Office')
    expect(usesOf('files_copy')).toBe('Files')
    expect(usesOf('agenda_list')).toBe('Work')
    expect(longLine('files_copy', '3:04 PM')).toBe('Waiting on Files since 3:04 PM')
  })
})
