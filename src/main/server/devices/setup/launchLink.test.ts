import { describe, expect, it, vi } from 'vitest'
import { holdSetupLink, launchAnswer, LINKED_WORDS, onSetupLink, setupLinkOfArgv, setupLinkOfUrl, takeSetupLink } from './launchLink'

const LINK = 'https://box.example.com/setup#v1.ABCDE-FGHIJ.' + 'a'.repeat(43)

describe('the launch link', () => {
  it('reads --setup-link in both forms and a docket://setup address from a command line', () => {
    expect(setupLinkOfArgv(['/Applications/Docket.app/Contents/MacOS/Docket', `--setup-link=${LINK}`])).toBe(LINK)
    expect(setupLinkOfArgv(['Docket.exe', '--setup-link', LINK])).toBe(LINK)
    expect(setupLinkOfArgv(['Docket.exe', `docket://setup?link=${encodeURIComponent(LINK)}`])).toBe(LINK)
    expect(setupLinkOfArgv(['Docket.exe', '--inspect', '.'])).toBeNull()
    // A bare flag at the end, or an empty value, is no link.
    expect(setupLinkOfArgv(['Docket.exe', '--setup-link'])).toBeNull()
    expect(setupLinkOfArgv(['Docket.exe', '--setup-link='])).toBeNull()
  })

  it('takes only docket://setup addresses', () => {
    expect(setupLinkOfUrl(`docket://setup?link=${encodeURIComponent(LINK)}`)).toBe(LINK)
    expect(setupLinkOfUrl(`docket:setup?link=${encodeURIComponent(LINK)}`)).toBe(LINK)
    expect(setupLinkOfUrl(`docket://open?link=${encodeURIComponent(LINK)}`)).toBeNull()
    expect(setupLinkOfUrl(`https://setup?link=${encodeURIComponent(LINK)}`)).toBeNull()
    expect(setupLinkOfUrl('docket://setup')).toBeNull()
    expect(setupLinkOfUrl('not a url')).toBeNull()
  })

  it('is held until a window takes it, once, and each hold is heard', () => {
    const heard = vi.fn()
    const off = onSetupLink(heard)
    holdSetupLink(null)
    expect(heard).not.toHaveBeenCalled()
    holdSetupLink(LINK)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(takeSetupLink()).toBe(LINK)
    expect(takeSetupLink()).toBeNull()
    off()
  })

  it('is refused on an install that is linked already, in words that never hold the link', () => {
    expect(launchAnswer(LINK, false)).toEqual({ link: LINK })
    const refused = launchAnswer(LINK, true)
    expect(refused).toEqual({ refused: LINKED_WORDS })
    expect(JSON.stringify(refused)).not.toContain('ABCDE')
  })
})
