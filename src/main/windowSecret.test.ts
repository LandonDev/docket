import { describe, expect, it } from 'vitest'
import { APP_ORIGIN } from './server/originAllowed'
import { windowSecret, windowSecretFor } from './windowSecret'

const DEV = 'http://localhost:5173/'
const asker = (type: string, ...at: [origin?: unknown, inner?: boolean]): Parameters<typeof windowSecretFor>[0] => {
  const [origin, inner] = at.length ? at : [APP_ORIGIN]
  const page = { origin }
  return { sender: { mainFrame: page, getType: () => type }, senderFrame: inner ? { origin } : page }
}

describe('the window secret', () => {
  it('is long and random enough to be no guess', () => {
    expect(windowSecret).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('goes to a window own page and to nothing inside it', () => {
    expect(windowSecretFor(asker('window'))).toBe(windowSecret)
    // A frame inside the page (an html render, a look), a webview, a view or a hidden page gets none.
    expect(windowSecretFor(asker('window', APP_ORIGIN, true))).toBeNull()
    expect(windowSecretFor({ sender: { mainFrame: {}, getType: () => 'window' }, senderFrame: null })).toBeNull()
    for (const type of ['webview', 'browserView', 'backgroundPage', 'offscreen', 'remote']) expect(windowSecretFor(asker(type)), type).toBeNull()
  })

  it('goes only to the app own page: the built renderer, or the dev renderer a dev build names', () => {
    expect(windowSecretFor(asker('window', 'http://localhost:5173'), DEV)).toBe(windowSecret)
    expect(windowSecretFor(asker('window', APP_ORIGIN), DEV)).toBe(windowSecret)
    // A packaged app names no dev renderer, so a window sent to that address gets none.
    expect(windowSecretFor(asker('window', 'http://localhost:5173'))).toBeNull()
    // A window sent to another site, a file, a sandboxed page, or a frame with no origin to read.
    for (const origin of ['https://example.com', 'http://localhost:5174', 'tempcode-app://other', 'file://', 'null', '', undefined, null])
      expect(windowSecretFor(asker('window', origin), DEV), String(origin)).toBeNull()
  })
})
