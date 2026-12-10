import { describe, expect, it } from 'vitest'
import { watchedLine, watchingLine } from './watchWords'

describe('watchedLine', () => {
  it('names each watcher once, in the order they came, and nothing when nobody watches', () => {
    expect(watchedLine([])).toBeNull()
    expect(watchedLine(['MacBook Pro'])).toBe('Being watched from MacBook Pro')
    expect(watchedLine(['MacBook Pro', 'iPhone'])).toBe('Being watched from MacBook Pro and iPhone')
    expect(watchedLine(['Mac mini', 'MacBook Pro', 'iPhone', 'Mac mini'])).toBe('Being watched from Mac mini, MacBook Pro and iPhone')
    expect(watchingLine(['MacBook Pro'])).toBe('MacBook Pro is watching')
    expect(watchingLine(['MacBook Pro', 'iPhone', 'iPhone'])).toBe('MacBook Pro and iPhone are watching')
    expect(watchingLine([])).toBeNull()
  })

  it('says who drives the screen in place of who watches', () => {
    expect(watchingLine(['MacBook Pro', 'iPhone'], ['MacBook Pro'])).toBe('MacBook Pro is driving')
    expect(watchingLine(['MacBook Pro'], [])).toBe('MacBook Pro is watching')
  })
})
