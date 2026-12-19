import { describe, expect, it } from 'vitest'
import { browserRefusal } from './refusal'
import { BROWSER_WORDS } from './words'

describe('where pages open', () => {
  it('nowhere without a window, and not in an instance with a DevTools port unless a proof says it knows', () => {
    expect(browserRefusal({ headless: true, debugPort: null }, {})).toBe(BROWSER_WORDS.noWindow)
    expect(browserRefusal({ headless: false, debugPort: '9224' }, {})).toBe(BROWSER_WORDS.debugPort)
    expect(browserRefusal({ headless: false, debugPort: '9224' }, { TEMP_CODE_BROWSER_ON_DEBUG_PORT: '1' })).toBeNull()
    expect(browserRefusal({ headless: false, debugPort: null }, {})).toBeNull()
  })
})
