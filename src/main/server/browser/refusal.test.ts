import { describe, expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { browserRefusal } from './refusal'
import { browserTools } from './tools'
import { BROWSER_WORDS } from './words'

const one = { headless: false, debugPort: null, bound: true }

describe('where pages open', () => {
  it('nowhere without a window, and not in an instance with a DevTools port unless a proof says it knows', () => {
    expect(browserRefusal({ ...one, headless: true }, {})).toBe(BROWSER_WORDS.noWindow)
    expect(browserRefusal({ ...one, debugPort: '9224' }, {})).toBe(BROWSER_WORDS.debugPort)
    expect(browserRefusal({ ...one, debugPort: '9224' }, { TEMP_CODE_BROWSER_ON_DEBUG_PORT: '1' })).toBeNull()
    expect(browserRefusal(one, {})).toBeNull()
  })

  it('not where the DevTools port or pipe came from the command line, whatever the environment says', () => {
    for (const name of ['remote-debugging-port', 'remote-debugging-pipe']) expect(browserRefusal({ ...one, hasSwitch: (s) => s === name }, {})).toBe(BROWSER_WORDS.debugPort)
    expect(browserRefusal({ ...one, hasSwitch: () => false }, {})).toBeNull()
  })

  it('not in the old layout: until a One Docket window binds the pane there is no page, and a thread gets no browser tool', () => {
    const classic = { headless: false, debugPort: null, bound: false }
    expect(browserRefusal(classic, {})).toBe(BROWSER_WORDS.noPane)
    const session = { id: 't1', parentId: null, provider: 'claude', model: 'claude-fable-5-2' } as SessionMeta
    const host = (bound: boolean) => ({ refusal: () => browserRefusal({ ...classic, bound }, {}), engine: () => Promise.reject(new Error('none')) })
    expect(browserTools(session, () => null, host(false))).toEqual([])
    expect(browserTools(session, () => null, host(true)).map((t) => t.name)).toContain('browser_open')
  })
})
