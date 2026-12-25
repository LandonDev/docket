import { describe, expect, it, vi } from 'vitest'
import { reveal, soakWindow } from './soakWindow'

describe('the soak window flag', () => {
  it('is honoured only on an isolated instance', () => {
    expect(soakWindow({})).toBe(false)
    expect(soakWindow({ TEMP_CODE_SOAK_WINDOW: '1' })).toBe(false)
    expect(soakWindow({ TEMP_CODE_USER_DATA: '/tmp/tc-soak/ud' })).toBe(false)
    expect(soakWindow({ TEMP_CODE_USER_DATA: '/tmp/tc-soak/ud', TEMP_CODE_SOAK_WINDOW: '0' })).toBe(false)
    expect(soakWindow({ TEMP_CODE_USER_DATA: '/tmp/tc-soak/ud', TEMP_CODE_SOAK_WINDOW: '1' })).toBe(true)
  })
})

describe('bringing a window up', () => {
  const win = (visible: boolean) => ({ isVisible: () => visible, show: vi.fn(), showInactive: vi.fn() })

  it('puts the app\'s own window in front, shown already or not', () => {
    for (const visible of [true, false]) {
      const w = win(visible)
      reveal(w, false)
      expect([w.show.mock.calls.length, w.showInactive.mock.calls.length]).toEqual([1, 0])
    }
  })

  it('never puts a soak\'s window in front: a quit leaves a shown one where it is', () => {
    const shown = win(true)
    reveal(shown, true)
    expect([shown.show.mock.calls.length, shown.showInactive.mock.calls.length]).toEqual([0, 0])
    const hidden = win(false)
    reveal(hidden, true)
    expect([hidden.show.mock.calls.length, hidden.showInactive.mock.calls.length]).toEqual([0, 1])
  })
})
