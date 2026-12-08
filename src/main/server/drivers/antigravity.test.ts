import { describe, expect, it } from 'vitest'
import type { DriverCtx } from './types'
import { ANTIGRAVITY_NOT_BUILT, antigravityPlaceholderDriver } from './antigravity'
import { BUILT_IN_DRIVERS } from './index'

describe('the Antigravity placeholder driver', () => {
  it('refuses every start with words a person can read, and spawns nothing', async () => {
    expect(antigravityPlaceholderDriver.id).toBe('antigravity')
    await expect(antigravityPlaceholderDriver.start({} as DriverCtx)).rejects.toThrow(ANTIGRAVITY_NOT_BUILT)
    expect(ANTIGRAVITY_NOT_BUILT).toBe('Antigravity is not built yet')
  })

  it('is the driver every antigravity thread finds', () => {
    expect(BUILT_IN_DRIVERS.antigravity).toBe(antigravityPlaceholderDriver)
  })
})
