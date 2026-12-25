import { describe, expect, it, vi } from 'vitest'
import { LastWord, type AskedWindow } from './lastWord'

const window = (): AskedWindow => ({ show: vi.fn(), webContents: { send: vi.fn() } })

describe('the last word of the other windows', () => {
  it('asks each that holds words, one after the other, and never the one that confirmed', async () => {
    const [a, b, c, d] = [window(), window(), window(), window()]
    const all: Record<number, AskedWindow> = { 1: a, 2: b, 3: c, 4: d }
    const word = new LastWord()
    for (const id of [1, 2, 3]) word.hold(id)
    const quit = word.others(1, (id) => all[id] ?? null)
    expect(b.webContents.send).toHaveBeenCalledWith('app:leave-requested')
    expect([a, c, d].map((w) => vi.mocked(w.show).mock.calls.length)).toEqual([0, 0, 0])
    word.answer(2, true)
    await vi.waitFor(() => expect(c.show).toHaveBeenCalled())
    word.answer(3, true)
    expect(await quit).toBe(true)
  })
  it('ends the quit at the first that stays', async () => {
    const [b, c] = [window(), window()]
    const word = new LastWord()
    word.hold(2)
    word.hold(3)
    const quit = word.others(1, (id) => (id === 2 ? b : c))
    word.answer(2, false)
    expect(await quit).toBe(false)
    expect(c.show).not.toHaveBeenCalled()
  })
  it('waits for no window that closed, before or while it was asked', async () => {
    const word = new LastWord()
    word.hold(2)
    word.hold(3)
    const quit = word.others(1, (id) => (id === 3 ? window() : null))
    word.gone(3)
    word.gone(2)
    expect(await quit).toBe(true)
    expect(await word.others(1, () => window())).toBe(true)
  })
})
