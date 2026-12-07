import { describe, expect, it } from 'vitest'
import { isCompactCommand } from './compactCommand'

describe('isCompactCommand', () => {
  it('is the command alone or with instructions', () => {
    expect(isCompactCommand('/compact')).toBe(true)
    expect(isCompactCommand('  /compact\n')).toBe(true)
    expect(isCompactCommand('/compact keep the gate log')).toBe(true)
  })
  it('is never words that mention it, nor another command', () => {
    expect(isCompactCommand('please /compact')).toBe(false)
    expect(isCompactCommand('/compacting')).toBe(false)
    expect(isCompactCommand('/context')).toBe(false)
  })
})
