import { afterEach, describe, expect, it } from 'vitest'
import { configureManagedKey, driveRefusal, isManagedKey } from './managedKeys'

afterEach(() => configureManagedKey(() => false))

describe('managed keys', () => {
  it('reads nothing as managed until the box says', () => {
    expect(isManagedKey('k')).toBe(false)
    expect(driveRefusal('k')).toBeNull()
  })

  it("refuses a managed computer's key a Take over, whatever caps it holds, and no other caller", () => {
    configureManagedKey((keyId) => keyId === 'purdue')
    expect(driveRefusal('purdue')).toMatch(/managed computer's window/)
    expect(driveRefusal('mini')).toBeNull()
    expect(driveRefusal(null)).toBeNull()
  })
})
