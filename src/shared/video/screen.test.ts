import { describe, expect, it } from 'vitest'
import { VIDEO_REFUSALS } from '../contract-video'
import { SCREEN_EDGE, SCREEN_PHONE_EDGE, screenEdge, screenEnvOf, screenKey, screenRefusedWords } from './screen'

describe('a screen key', () => {
  it('names one computer and nothing else', () => {
    expect(screenKey('env_a')).toBe('screen:env_a')
    expect(screenEnvOf('screen:env_a')).toBe('env_a')
    expect(screenEnvOf('screen:')).toBeNull()
    expect(screenEnvOf('vm:windows')).toBeNull()
    expect(screenEnvOf(null)).toBeNull()
  })

  it('crosses a link at 2,560 at most by default, keeping the phone cap at 1,920', () => {
    expect(SCREEN_EDGE).toBe(2_560)
    expect(SCREEN_PHONE_EDGE).toBe(1_920)
    expect(screenEdge(4000)).toBe(SCREEN_EDGE)
    expect(screenEdge(2560)).toBe(2560)
    expect(screenEdge(1920)).toBe(1920)
  })
})

describe('screenRefusedWords', () => {
  it('says why a screen shows no picture, naming the computer and what to do there', () => {
    expect(screenRefusedWords('unsupported', 'Mac mini')).toEqual({ title: "Mac mini can't show its screen", line: 'Update Docket there' })
    expect(screenRefusedWords('permission', 'Mac mini')).toEqual({ title: 'Screen Recording is off on Mac mini', line: 'Turn it on for Docket in System Settings there' })
    const kept = { title: "Mac mini doesn't let this computer watch its screen", line: 'Change it on Mac mini, in Settings, Computer use' }
    expect(screenRefusedWords('off', 'Mac mini')).toEqual(kept)
    expect(screenRefusedWords('refused', 'Mac mini')).toEqual(kept)
  })

  it('has a title for every refusal, so no screen is ever left without words', () => {
    for (const reason of VIDEO_REFUSALS) expect(screenRefusedWords(reason, 'Gaming PC').title).toContain('Gaming PC')
  })
})
