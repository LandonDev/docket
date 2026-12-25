import { afterEach, describe, expect, it } from 'vitest'
import { antigravityOffered, setAntigravityHost } from './antigravity'
import { CATALOG, modelInfo, offeredProviders, runnableHere, visibleCatalog, type ModelInfo } from './catalog'

const GEMINI: ModelInfo = { id: 'gemini-test', name: 'Gemini Test', reasoning: [] } as unknown as ModelInfo

afterEach(() => {
  setAntigravityHost({ installed: false, signedIn: false })
  CATALOG.antigravity.models = []
})

describe('antigravityOffered', () => {
  it('is true only once agy is installed and an account is signed in', () => {
    expect(antigravityOffered({ installed: false, signedIn: false })).toBe(false)
    expect(antigravityOffered({ installed: true, signedIn: false })).toBe(false)
    expect(antigravityOffered({ installed: false, signedIn: true })).toBe(false)
    expect(antigravityOffered({ installed: true, signedIn: true })).toBe(true)
  })

})

describe('the catalog while Antigravity is not offered', () => {
  it('leaves it out of the offered providers until both facts hold', () => {
    expect(offeredProviders()).not.toContain('antigravity')
    expect(offeredProviders()).toEqual(Object.keys(CATALOG).filter((p) => p !== 'antigravity'))
    setAntigravityHost({ installed: true })
    expect(offeredProviders()).not.toContain('antigravity')
    setAntigravityHost({ signedIn: true })
    expect(offeredProviders()).toContain('antigravity')
  })

  it('hides a row it has from every model reader until offered', () => {
    CATALOG.antigravity.models = [GEMINI]
    expect(runnableHere('antigravity', GEMINI)).toBe(false)
    expect(visibleCatalog().antigravity.models).toEqual([])
    expect(modelInfo('antigravity', 'gemini-test')).toBeUndefined()
    setAntigravityHost({ installed: true, signedIn: true })
    expect(visibleCatalog().antigravity.models).toEqual([GEMINI])
    expect(modelInfo('antigravity', 'gemini-test')).toBe(GEMINI)
  })
})
