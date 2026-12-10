import { describe, expect, it, vi } from 'vitest'
import { keepUtilityCompileCache, utilityEnv } from './utilityCompileCache'

describe('utilityEnv', () => {
  it("hands main's cache folder over, one level above Node's per-version directory", () => {
    const env = utilityEnv({ PATH: '/bin' }, '/tmp/temp-code/compile-cache/v22.22.1-x64-d05f0cec-501')
    expect(env).toEqual({ PATH: '/bin', NODE_COMPILE_CACHE: '/tmp/temp-code/compile-cache' })
  })

  it('names none when main has none, and never passes on a stray one', () => {
    expect(utilityEnv({ PATH: '/bin', NODE_COMPILE_CACHE: '/elsewhere' }, undefined)).toEqual({ PATH: '/bin' })
  })
})

describe('keepUtilityCompileCache', () => {
  it('takes the variable out of the environment its children inherit, and writes the cache once boot settles', () => {
    vi.useFakeTimers()
    try {
      const env: NodeJS.ProcessEnv = { NODE_COMPILE_CACHE: '/tmp/c', PATH: '/bin' }
      const flush = vi.fn()
      keepUtilityCompileCache(env, flush, 10_000)
      expect(env).toEqual({ PATH: '/bin' })
      vi.advanceTimersByTime(9_999)
      expect(flush).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(flush).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does nothing when main handed no cache over', () => {
    vi.useFakeTimers()
    try {
      const flush = vi.fn()
      keepUtilityCompileCache({}, flush, 10)
      vi.advanceTimersByTime(100)
      expect(flush).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
