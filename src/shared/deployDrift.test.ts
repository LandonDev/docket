import { describe, expect, it } from 'vitest'
import { behindCount, driftKindOf, driftMark } from './deployDrift'

describe('behindCount', () => {
  it('is master minus running, never negative', () => {
    expect(behindCount(273, 270)).toBe(3)
    expect(behindCount(273, 273)).toBe(0)
    expect(behindCount(270, 273)).toBe(0)
  })
  it('is null until both numbers are known', () => {
    expect(behindCount(null, 270)).toBeNull()
    expect(behindCount(273, undefined)).toBeNull()
    expect(behindCount(Number.NaN, 270)).toBeNull()
    expect(behindCount(273.5, 270)).toBeNull()
  })
})

describe('driftTitle', () => {
  it('marks as +N and picks the kind by platform', () => {
    expect(driftMark(3)).toBe('+3')
    expect(driftKindOf('darwin')).toBe('mac')
    expect(driftKindOf('linux')).toBe('box')
    expect(driftKindOf(undefined)).toBe('box')
    expect(driftKindOf('win32')).toBe('pc')
  })
})
