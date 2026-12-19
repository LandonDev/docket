import { describe, expect, it } from 'vitest'
import { windowSecret, windowSecretFor } from './windowSecret'

const page = {}
const asker = (type: string, frame: unknown = page): Parameters<typeof windowSecretFor>[0] => ({
  sender: { mainFrame: page, getType: () => type },
  senderFrame: frame
})

describe('the window secret', () => {
  it('is long and random enough to be no guess', () => {
    expect(windowSecret).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('goes to a window own page and to nothing inside it', () => {
    expect(windowSecretFor(asker('window'))).toBe(windowSecret)
    // A frame inside the page (an html render, a look), a webview, a view or a hidden page gets none.
    expect(windowSecretFor(asker('window', {}))).toBeNull()
    expect(windowSecretFor(asker('window', null))).toBeNull()
    for (const type of ['webview', 'browserView', 'backgroundPage', 'offscreen', 'remote']) expect(windowSecretFor(asker(type)), type).toBeNull()
  })
})
