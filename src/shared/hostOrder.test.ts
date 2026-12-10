import { describe, expect, it } from 'vitest'
import { defaultMac, registeredAsMac } from './hostOrder'

describe('defaultMac', () => {
  const macs = ['env_mini', 'env_14', 'env_16']

  it('takes the first of his order that is online', () => {
    expect(defaultMac(['env_16', 'env_mini'], macs, 'env_14')).toBe('env_16')
    expect(defaultMac(['env_gone', 'env_mini'], macs, 'env_14')).toBe('env_mini')
  })

  it('takes the giver Mac when no Mac of the order is online', () => {
    expect(defaultMac([], macs, 'env_14')).toBe('env_14')
    expect(defaultMac(['env_gone'], macs, 'env_14')).toBe('env_14')
  })

  it('takes the Mac whose id sorts first when the giver Mac is away', () => {
    expect(defaultMac([], macs, 'env_away')).toBe('env_14')
    expect(defaultMac([], macs, null)).toBe('env_14')
    expect(defaultMac([], ['env_mini'], 'env_away')).toBe('env_mini')
  })

  it('names none when no Mac is online', () => {
    expect(defaultMac(['env_16'], [], 'env_14')).toBeNull()
  })
})

describe('registeredAsMac', () => {
  it('reads the build platform; a host that never said counts as a Mac', () => {
    expect(registeredAsMac('darwin')).toBe(true)
    expect(registeredAsMac(undefined)).toBe(true)
    expect(registeredAsMac(null)).toBe(true)
    expect(registeredAsMac('win32')).toBe(false)
    expect(registeredAsMac('linux')).toBe(false)
  })
})
