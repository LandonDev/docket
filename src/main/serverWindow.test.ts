import { expect, it } from 'vitest'
import { askedSize, drawnBy, pageOf, SERVER_FRAME, SERVER_WINDOW_MIN, serverWindowAsked } from './serverWindow'

const ask = (more: object = {}) => serverWindowAsked({ url: 'about:blank', frameName: `${SERVER_FRAME}t1`, features: 'width=1200,height=700', ...more }, '#fff')

it("lets the Servers page open a window for a terminal, with none of the main window's preload or slot", () => {
  const answer = ask()
  expect(answer).toMatchObject({ action: 'allow', overrideBrowserWindowOptions: { width: 1200, height: 700, backgroundColor: '#fff' } })
  expect(answer?.action === 'allow' && answer.overrideBrowserWindowOptions?.webPreferences).toEqual({ preload: undefined, additionalArguments: [], backgroundThrottling: false })
})

it('has nothing to say of any other window.open', () => {
  expect(ask({ url: 'https://example.test/' })).toBeNull()
  expect(ask({ frameName: 'tc-popout' })).toBeNull()
  expect(ask({ frameName: '' })).toBeNull()
})

it('opens at the size asked for, never smaller than it may be', () => {
  expect(askedSize('width=10,height=10')).toEqual(SERVER_WINDOW_MIN)
  expect(askedSize('')).toEqual({ width: 900, height: 560 })
  expect(askedSize('width=,height=x')).toEqual({ width: 900, height: 560 })
})

it("takes the menu's rows to the page that draws it", () => {
  const [child, page] = [{}, {}]
  drawnBy(child, page)
  expect(pageOf(child)).toBe(page)
  expect(pageOf(page)).toBe(page)
  expect(pageOf(null)).toBeNull()
})
