import { describe, expect, it } from 'vitest'
import { LOCAL_PRINCIPAL, type Capability, type Principal } from '../capabilities'
import { SHOWN, VIEWERS, WATCH_RULE, mayAskToWatch, mayWatchShown, shownKind, switchAdmits, viewerOf, watchSwitchOf, type Shown, type Viewer, type WatchSwitch } from './watchRule'

const SWITCHES: WatchSwitch[] = ['off', 'computers', 'phone']
/** Every switch value it may be watched at, for a cell that reads the switch. */
const at = (viewer: Viewer, shown: Shown, turnedOn = false): WatchSwitch[] => SWITCHES.filter((s) => mayWatchShown(viewer, shown, { switch: s, turnedOn }))

describe('the watch rule, cell by cell', () => {
  it('has a cell for every viewer and every thing shown', () => {
    for (const v of VIEWERS) for (const s of SHOWN) expect(WATCH_RULE[v][s]).toBeDefined()
  })

  it("the giver's window: his own computers by their switch, the giver's own screen too, Work tiles, never a given or managed one", () => {
    expect(at('giver', 'own')).toEqual(['computers', 'phone'])
    expect(at('giver', 'giver')).toEqual(['computers', 'phone'])
    expect(at('giver', 'given')).toEqual([])
    expect(at('giver', 'managed')).toEqual([])
    expect(mayWatchShown('giver', 'work')).toBe(true)
  })

  it('his phone: the giver and own computers only when their switch says "and my phone"', () => {
    expect(at('phone', 'giver')).toEqual(['phone'])
    expect(at('phone', 'own')).toEqual(['phone'])
    expect(at('phone', 'given')).toEqual([])
    expect(at('phone', 'managed')).toEqual([])
    expect(mayWatchShown('phone', 'work')).toBe(true)
  })

  it("an own computer's window: other own computers by their switch, the giver only once turned on there", () => {
    expect(at('own', 'own')).toEqual(['computers', 'phone'])
    expect(at('own', 'giver')).toEqual([])
    expect(at('own', 'giver', true)).toEqual(['computers', 'phone'])
    expect(at('own', 'given')).toEqual([])
    expect(at('own', 'managed')).toEqual([])
    expect(mayWatchShown('own', 'work')).toBe(true)
  })

  it("narrowed: a given computer's window watches no computer's window, whatever its switch; Work tiles as before", () => {
    for (const shown of ['giver', 'own', 'given', 'managed'] as const) expect(at('given', shown, true)).toEqual([])
    expect(mayWatchShown('given', 'work')).toBe(true)
  })

  it("narrowed: a managed computer's window sees only a Work tile its own sector's thread holds", () => {
    for (const shown of ['giver', 'own', 'given', 'managed'] as const) expect(at('managed', shown, true)).toEqual([])
    expect(mayWatchShown('managed', 'work', { sector: { viewer: 'purdue', tile: 'purdue' } })).toBe(true)
    expect(mayWatchShown('managed', 'work', { sector: { viewer: 'purdue', tile: 'cosmic' } })).toBe(false)
    // a tile nobody holds, a managed key with no sector, or no facts at all
    expect(mayWatchShown('managed', 'work', { sector: { viewer: 'purdue', tile: null } })).toBe(false)
    expect(mayWatchShown('managed', 'work', { sector: { viewer: null, tile: null } })).toBe(false)
    expect(mayWatchShown('managed', 'work')).toBe(false)
  })

  it("a thread's tool, the box's own socket and an mcp key never watch anything", () => {
    for (const shown of SHOWN) {
      expect(at('none', shown, true)).toEqual([])
      expect(mayWatchShown('none', shown, { sector: { viewer: 'x', tile: 'x' } })).toBe(false)
    }
  })

  it("a desktop's own socket watches its own machine, as before", () => {
    for (const shown of SHOWN) expect(mayWatchShown('self', shown)).toBe(true)
  })

  it('an unknown switch reads as off', () => {
    expect(mayWatchShown('giver', 'own')).toBe(false)
  })
})

describe('switchAdmits', () => {
  it('a window needs either on value, a phone the one with the phone', () => {
    expect(switchAdmits('giver', 'computers')).toBe(true)
    expect(switchAdmits('phone', 'computers')).toBe(false)
    expect(switchAdmits('phone', 'phone')).toBe(true)
    expect(switchAdmits('own', 'off')).toBe(false)
  })
})

describe('mayAskToWatch, the box before it asks a computer', () => {
  it('passes a cell its switch may open, refuses one no switch opens', () => {
    expect(mayAskToWatch('giver', 'own')).toBe(true)
    expect(mayAskToWatch('phone', 'giver')).toBe(true)
    expect(mayAskToWatch('own', 'giver')).toBe(false)
    expect(mayAskToWatch('own', 'giver', { turnedOn: true })).toBe(true)
    expect(mayAskToWatch('given', 'own')).toBe(false)
    expect(mayAskToWatch('managed', 'giver')).toBe(false)
    expect(mayAskToWatch('none', 'own')).toBe(false)
  })
})

describe('watchSwitchOf', () => {
  it("reads today's three values, unset by kind", () => {
    expect(watchSwitchOf('0', 'own')).toBe('off')
    expect(watchSwitchOf('1', 'own')).toBe('phone')
    expect(watchSwitchOf(null, 'own')).toBe('computers')
    expect(watchSwitchOf(null, 'giver')).toBe('computers')
    expect(watchSwitchOf(null, 'given')).toBe('off')
    expect(watchSwitchOf(null, 'managed')).toBe('off')
    // turned on by hand on a given computer, as before S1
    expect(watchSwitchOf('1', 'given')).toBe('phone')
  })
})

describe('viewerOf', () => {
  const key = (caps: Capability[], extra: Partial<Extract<Principal, { kind: 'remote' }>> = {}): Principal => ({ kind: 'remote', keyId: 'k1', name: 'Key', audience: 'client', caps, ...extra })
  const kinds = (kind: 'giver' | 'own' | 'given' | 'managed' | 'admin', sector?: string) => () => ({ kind, sector })

  it("a desktop's socket is itself; the box's socket is nobody", () => {
    expect(viewerOf(LOCAL_PRINCIPAL, { desktop: true }).viewer).toBe('self')
    expect(viewerOf(LOCAL_PRINCIPAL, { desktop: false }).viewer).toBe('none')
  })
  it('an mcp key and a key without approve are nobody', () => {
    expect(viewerOf(key(['approve', 'read'], { audience: 'mcp' }), { desktop: false, kindOfKey: kinds('giver') }).viewer).toBe('none')
    expect(viewerOf(key(['operate', 'read']), { desktop: false, kindOfKey: kinds('giver') }).viewer).toBe('none')
  })
  it("a phone's key is the phone, whatever else it holds", () => {
    expect(viewerOf(key(['admin'], { client: 'phone' }), { desktop: false, kindOfKey: kinds('giver') }).viewer).toBe('phone')
    expect(viewerOf(key(['approve'], { client: 'phone' }), { desktop: false, kindOfKey: () => null }).viewer).toBe('phone')
  })
  it("a given or managed computer that paired as a phone stays what the box binds it as", () => {
    expect(viewerOf(key(['approve', 'device'], { client: 'phone' }), { desktop: false, kindOfKey: kinds('given') }).viewer).toBe('given')
    expect(viewerOf(key(['approve', 'device'], { client: 'phone' }), { desktop: false, kindOfKey: kinds('managed', 'purdue') })).toEqual({ viewer: 'managed', sector: 'purdue' })
    // a device key the box binds to nothing (retired, pending) is never the phone
    expect(viewerOf(key(['approve', 'device'], { client: 'phone' }), { desktop: false, kindOfKey: () => null }).viewer).toBe('given')
  })
  it("a desktop key is its computer's kind on the box", () => {
    expect(viewerOf(key(['admin']), { desktop: false, kindOfKey: kinds('giver') }).viewer).toBe('giver')
    expect(viewerOf(key(['approve', 'device']), { desktop: false, kindOfKey: kinds('own') }).viewer).toBe('own')
    expect(viewerOf(key(['approve', 'device']), { desktop: false, kindOfKey: kinds('given') }).viewer).toBe('given')
    expect(viewerOf(key(['approve', 'device']), { desktop: false, kindOfKey: kinds('managed', 'purdue') })).toEqual({ viewer: 'managed', sector: 'purdue' })
  })
  it("an old full key that is not the giver's, and a key of no known computer, count as given", () => {
    expect(viewerOf(key(['admin']), { desktop: false, kindOfKey: kinds('admin') }).viewer).toBe('given')
    expect(viewerOf(key(['admin']), { desktop: false, kindOfKey: () => null }).viewer).toBe('given')
    expect(viewerOf(key(['admin']), { desktop: true }).viewer).toBe('given')
  })
})

describe('shownKind', () => {
  it('an old full key reads as his own until he marks it; no kind reads as given', () => {
    expect(shownKind('admin')).toBe('own')
    expect(shownKind('giver')).toBe('giver')
    expect(shownKind('managed')).toBe('managed')
    expect(shownKind(null)).toBe('given')
  })
})
