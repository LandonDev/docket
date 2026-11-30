import { describe, expect, it } from 'vitest'
import { PREFIX_BOUND_MS, prefixVerdict, rotatedFrom } from './grantRotation'

describe('rotatedFrom', () => {
  it('is null while the vault still holds the token from before the refresh, the read the old proof took as the new one', () => {
    expect(rotatedFrom('at-old', 'at-old')).toBeNull()
  })
  it('is null with no token', () => {
    expect(rotatedFrom('at-old', undefined)).toBeNull()
  })
  it('is the new token once the vault holds it', () => {
    expect(rotatedFrom('at-old', 'at-new')).toBe('at-new')
  })
})

describe('prefixVerdict', () => {
  it('fails when the hosts never answered the new prefix', () => {
    expect(prefixVerdict(null)).toEqual({ ok: false, detail: 'never' })
  })
  it('passes up to the bound and fails past it', () => {
    expect(prefixVerdict(PREFIX_BOUND_MS).ok).toBe(true)
    expect(prefixVerdict(PREFIX_BOUND_MS + 1)).toEqual({ ok: false, detail: `${PREFIX_BOUND_MS + 1} ms, bound ${PREFIX_BOUND_MS} ms` })
  })
})
