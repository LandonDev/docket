import { afterEach, describe, expect, it } from 'vitest'
import { antigravityHost, antigravityOffered, antigravityOfferedHere, setAntigravityHost } from './antigravity'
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

  it('starts false on every host and takes each fact from the thread that finds it', () => {
    expect(antigravityHost()).toEqual({ installed: false, signedIn: false })
    setAntigravityHost({ installed: true })
    expect(antigravityOfferedHere()).toBe(false)
    setAntigravityHost({ signedIn: true })
    expect(antigravityOfferedHere()).toBe(true)
  })
})

describe('the catalog while Antigravity is not offered', () => {
  it('names it in the catalog with no models, as Antigravity', () => {
    expect(CATALOG.antigravity).toMatchObject({ id: 'antigravity', label: 'Antigravity', models: [] })
  })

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
