import { describe, expect, it } from 'vitest'
import { agyCodeLine, agyLoginRefusal, antigravityRowSlot, parseAgyLoginLink } from './antigravitySignIn'
import { AGY_LOGIN_OUTPUT, AGY_REFUSED_OUTPUT } from './antigravitySignIn.fixture'

describe('parseAgyLoginLink', () => {
  it('reads the link agy printed', () => {
    const url = parseAgyLoginLink(AGY_LOGIN_OUTPUT)
    expect(url).not.toBeNull()
    const parsed = new URL(url!)
    expect(parsed.origin).toBe('https://accounts.google.com')
    expect(parsed.searchParams.get('redirect_uri')).toBe('https://antigravity.google/oauth-callback')
    expect(parsed.searchParams.get('state')).toBe('X')
  })

  it('waits for the whole line: a link cut mid-word has no state yet', () => {
    expect(parseAgyLoginLink(AGY_LOGIN_OUTPUT.slice(0, AGY_LOGIN_OUTPUT.indexOf('&state=')))).toBeNull()
  })

  it('takes the loopback path too', () => {
    expect(parseAgyLoginLink('https://accounts.google.com/o/oauth2/v2/auth?response_type=code&state=a&client_id=c')).not.toBeNull()
  })

  it('refuses any other address', () => {
    for (const text of [
      'https://accounts.google.com.evil.example/o/oauth2/auth?response_type=code&state=a',
      'https://accounts.google.com/ServiceLogin?response_type=code&state=a',
      'https://accounts.google.com/o/oauth2/auth?response_type=token&state=a',
      'https://accounts.google.com/o/oauth2/auth?response_type=code',
      'https://accounts.google.com/o/oauth2/auth?response_type=code&state=a&state=b',
      'http://accounts.google.com/o/oauth2/auth?response_type=code&state=a',
      'no link here'
    ]) {
      expect(parseAgyLoginLink(text), text).toBeNull()
    }
  })
})

describe('agyLoginRefusal', () => {
  it("says a refused code in plain words, and that a new link is needed", () => {
    expect(agyLoginRefusal(AGY_REFUSED_OUTPUT)).toBe('Google refused that code. Get a new link and try again.')
    expect(agyLoginRefusal('login cancelled: no authorization code was entered')).toBe('Sign-in was cancelled.')
    expect(agyLoginRefusal('')).toMatch(/could not sign in/)
  })
})

describe('agyCodeLine', () => {
  it('trims to one line and refuses empty, long or several lines', () => {
    expect(agyCodeLine('  4/0Abc  ')).toBe('4/0Abc')
    expect(agyCodeLine('')).toBeNull()
    expect(agyCodeLine('a\nb')).toBeNull()
    expect(agyCodeLine('x'.repeat(3000))).toBeNull()
  })
})

describe('antigravityRowSlot', () => {
  it('splits G3 row names', () => {
    expect(antigravityRowSlot('g-abc@env_box')).toEqual({ slot: 'g-abc', host: 'env_box' })
    expect(antigravityRowSlot('g-abc')).toBeNull()
  })
})
