import { describe, expect, it } from 'vitest'
import { defaultMac, registeredAsMac, HostSettingsSchema, readMarks, inOrder, ownComputer } from './hostOrder'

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

describe('ownComputer', () => {
  it('holds the giver, an own computer and an old full key; never a given or managed computer', () => {
    expect(ownComputer('giver')).toBe(true)
    expect(ownComputer('own')).toBe(true)
    expect(ownComputer('admin')).toBe(true)
    expect(ownComputer('given')).toBe(false)
    expect(ownComputer('managed')).toBe(false)
    expect(ownComputer(null)).toBe(false)
  })
})

describe('inOrder', () => {
  const computers = [
    { id: 'env_pc', name: 'Gaming PC' },
    { id: 'env_box', name: 'box' },
    { id: 'env_14', name: 'MacBook Pro 14' },
    { id: 'env_new', name: null }
  ]

  it('puts the placed computers first as placed, the rest after by name', () => {
    expect(inOrder(['env_14', 'env_gone', 'env_pc'], computers).map((c) => c.id)).toEqual(['env_14', 'env_pc', 'env_box', 'env_new'])
    expect(inOrder([], computers).map((c) => c.id)).toEqual(['env_box', 'env_new', 'env_pc', 'env_14'])
  })
})

describe('HostSettingsSchema', () => {
  it('reads an empty set as no order and no release Mac', () => {
    // No marks: a set without them keeps those stored (sessions.ts setHostSettings).
    expect(HostSettingsSchema.parse({})).toEqual({ order: [], releaseMac: null })
  })

  it('takes a mark of a palette colour or a hex and a symbol, and refuses a colour by name', () => {
    expect(HostSettingsSchema.parse({ marks: { a: { color: 3, symbol: 'ghost' }, b: { color: '#12ab9f' } } }).marks).toEqual({
      a: { color: 3, symbol: 'ghost' },
      b: { color: '#12ab9f' }
    })
    expect(HostSettingsSchema.safeParse({ marks: { a: { color: 'red' } } }).success).toBe(false)
  })
})

describe('readMarks', () => {
  it('keeps each well-formed mark of a stored record and leaves out the rest', () => {
    expect(readMarks({ a: { color: -1 }, b: { symbol: 'cat' }, c: 'x', d: { color: 'red' } })).toEqual({ b: { symbol: 'cat' } })
    expect(readMarks(null)).toEqual({})
    expect(readMarks([1])).toEqual({})
  })
})
