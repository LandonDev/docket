import { describe, expect, it } from 'vitest'
import type { HostEntry, HostFacts } from '@shared/hostFacts'
import type { HostKind } from '@shared/computerKind'
import { hasNeed, listHosts, meets, needsAnyComputer, pickHost } from './placement'

const BOX = 'env_box'

function host(id: string, o: { name?: string; kind?: HostKind; platform?: string; link?: 'up' | 'down'; free?: number; waiting?: number; tight?: ('cpu' | 'memory')[]; here?: boolean; has?: Record<string, boolean> } = {}): HostEntry {
  const facts: HostFacts = {
    threads: { at: 1, running: 0, waiting: o.waiting ?? 0, cap: 8, free: o.free ?? 4 },
    load: { at: 1, cores: 10, cpu: 1, memUsed: 1, memTotal: 4, tight: o.tight ?? [] },
    ...(o.here !== undefined ? { here: { at: 1, here: o.here } } : {}),
    ...(o.has ? { has: { at: 1, display: true, computer: true, ...o.has } } : {})
  }
  return {
    environmentId: id,
    name: o.name ?? id,
    platform: o.platform ?? 'darwin',
    link: o.link ?? 'up',
    since: 0,
    screen: 'unlocked',
    power: 'awake',
    lastSeenAt: 1,
    build: null,
    ...('kind' in o ? (o.kind ? { kind: o.kind } : {}) : { kind: 'own' as const }),
    facts
  } as HostEntry
}

describe('pickHost', () => {
  it('takes the first of his order that is open', () => {
    const hosts = [host('mini'), host('mbp16'), host('mbp14', { kind: 'giver' })]
    expect(pickHost({ mac: true }, hosts, ['mbp16', 'mini'], BOX)).toEqual({ host: 'mbp16', why: 'mbp16: first in his order of Macs' })
  })

  it('passes a full or tight computer for the next open one, and says why', () => {
    const hosts = [host('mini', { free: 0 }), host('mbp16', { tight: ['memory'] }), host('mbp14', { kind: 'giver' })]
    const got = pickHost({ mac: true }, hosts, ['mini', 'mbp16', 'mbp14'], BOX)
    expect(got.host).toBe('mbp14')
    expect(got.why).toBe('mbp14: mini and mbp16 have no free slot or are busy')
  })

  it('with none open, takes the shortest line, where the start waits', () => {
    const hosts = [host('mini', { free: 0, waiting: 3 }), host('mbp16', { free: 0, waiting: 1 }), host('mbp14', { free: 0, waiting: 1 })]
    const got = pickHost({}, hosts, ['mini', 'mbp14', 'mbp16'], BOX)
    expect(got).toEqual({ host: 'mbp14', why: 'mbp14: no computer had a free slot, so the thread waits in line there behind 1' })
  })

  it('never picks the asker, a given or managed computer, one of no kind, or one offline', () => {
    const hosts = [host(BOX), host('pc', { kind: 'given' }), host('purdue', { kind: 'managed', platform: 'win32' }), host('old', { kind: undefined }), host('mini', { link: 'down' })]
    const noKind = { ...host('nokind'), kind: undefined }
    expect(pickHost({}, [...hosts, noKind], [BOX, 'pc', 'purdue', 'mini'], BOX)).toEqual({ host: null, why: 'no computer of his own is online' })
    expect(pickHost({}, [...hosts, host('admin', { kind: 'admin' })], [], BOX).host).toBe('admin')
  })

  it('`mac` takes Macs alone', () => {
    const hosts = [host('pc', { platform: 'win32' }), host('mini')]
    expect(pickHost({ mac: true }, hosts, ['pc', 'mini'], BOX).host).toBe('mini')
    expect(pickHost({ mac: true }, [host('pc', { platform: 'win32' })], [], BOX)).toEqual({ host: null, why: 'no Mac of his own is online' })
  })

  it('needs: a computer that says it lacks one is out, one that says it has it comes before one that is silent', () => {
    const hosts = [host('mini'), host('mbp16', { has: { xcode: false } }), host('mbp14', { has: { xcode: true } })]
    expect(pickHost({ needs: ['xcode'] }, hosts, ['mini', 'mbp16', 'mbp14'], BOX)).toEqual({ host: 'mbp14', why: 'mbp14: first in his order of computers; it has xcode' })
    const silent = pickHost({ needs: ['xcode'] }, [host('mini')], [], BOX)
    expect(silent).toEqual({ host: 'mini', why: 'mini: the first computer that fits; it does not say whether it has xcode' })
    expect(pickHost({ needs: ['xcode', 'signing'] }, [host('mbp16', { has: { xcode: false } })], [], BOX)).toEqual({ host: null, why: 'no computer online has xcode and signing' })
  })

  it('requires Work on and LifeOS connected before comparing order and free slots', () => {
    const hosts = [
      host('off', { has: { work: false } }),
      host('old', { has: {} }),
      host('studio', { free: 0, has: { work: true } }),
      host('pc', { platform: 'win32', has: { work: true } }),
      host('mini', { has: { work: true } })
    ]
    const order = ['off', 'old', 'studio', 'mini', 'pc']
    expect(pickHost({ needs: ['work'] }, hosts, order, BOX)).toEqual({
      host: 'mini', why: 'mini: studio has no free slot or is busy; Work is on and LifeOS is connected'
    })
    expect(pickHost({ needs: ['work', 'windows'] }, hosts, order, BOX).host).toBe('pc')
    expect(pickHost({ needs: ['work'] }, hosts.slice(0, 3), order, BOX).host).toBe('studio')
  })

  it('refuses Work when every computer is off, silent, or outside his own computers', () => {
    const old = host('old', { has: {} })
    expect(meets(old, 'work')).toBeUndefined()
    const hosts = [old, host('silent'), host('off', { has: { work: false } }), host('given', { kind: 'given', has: { work: true } })]
    expect(pickHost({ needs: ['work'] }, hosts, [], BOX)).toEqual({
      host: null, why: 'no computer online reports Work on and LifeOS connected'
    })
  })

  it('screen work goes to a Mac he is not at; the one he is at only when no other fits', () => {
    const hosts = [host('mbp14', { here: true, has: {} }), host('mini', { free: 0, waiting: 2, has: {} })]
    const got = pickHost({ needs: ['screen'], mac: true }, hosts, ['mbp14', 'mini'], BOX)
    expect(got).toEqual({ host: 'mini', why: 'mini: no Mac had a free slot, so the thread waits in line there behind 2; it has screen; he is not at it' })
    const noGrants = [host('mbp14', { here: true, has: {} }), host('mini', { has: { computer: false } })]
    expect(pickHost({ needs: ['screen'] }, noGrants, [], BOX)).toEqual({ host: 'mbp14', why: 'mbp14: the first computer that fits; it has screen; he is at it: no other fits' })
  })

  it('an id twice in the order keeps its first place', () => {
    expect(pickHost({}, [host('a'), host('b')], ['b', 'a', 'b'], BOX).host).toBe('b')
    expect(listHosts([host('a'), host('b')], ['b', 'a', 'b']).map((h) => h.order)).toEqual([2, 1])
  })

  it('ties outside his order go by name', () => {
    const hosts = [host('env_b', { name: 'Zed' }), host('env_a', { name: 'Ada' })]
    expect(pickHost({}, hosts, [], BOX).host).toBe('env_a')
  })

  it('needs are an open list read in the facts', () => {
    const h = host('pc', { has: { gpu: true } })
    expect(hasNeed(h.facts, 'gpu')).toBe(true)
    expect(hasNeed(h.facts, 'cuda')).toBeUndefined()
    expect(hasNeed(host('mini').facts, 'screen')).toBeUndefined()
    expect(pickHost({ needs: [' GPU '] }, [h], [], BOX).host).toBe('pc')
  })
})

describe('pickHost across kinds (G6)', () => {
  const box = { ...host(BOX, { kind: undefined, platform: 'linux', name: 'The box' }), own: true as const }
  const fleet = [box, host('mbp14', { kind: 'giver' }), host('mini'), host('gaming', { platform: 'win32' }), host('purdue', { kind: 'managed', platform: 'win32' })]

  it('a platform need is read in the row, never in the facts', () => {
    expect(meets(host('gaming', { platform: 'win32', has: { windows: false } }), 'windows')).toBe(true)
    expect(meets(host('mini'), 'windows')).toBe(false)
    expect(meets(host('old', { platform: 'unknown' }), 'mac')).toBe(true)
    expect(meets(box, 'linux')).toBe(true)
  })

  it('`windows` takes his own PC, never the managed one', () => {
    expect(pickHost({ needs: ['windows'], asker: true }, fleet, [], BOX)).toEqual({ host: 'gaming', why: 'gaming: the first computer that fits' })
    const noOwnPc = fleet.filter((h) => h.environmentId !== 'gaming')
    expect(pickHost({ needs: ['windows'], asker: true }, noOwnPc, [], BOX)).toEqual({ host: null, why: 'no computer of his own online runs Windows' })
  })

  it('`linux` takes the asking box only when `any` lets the asker in', () => {
    expect(pickHost({ needs: ['linux'], asker: true }, fleet, [], BOX)).toEqual({ host: BOX, why: 'The box: the first computer that fits' })
    expect(pickHost({ needs: ['linux'] }, fleet, [], BOX).host).toBeNull()
  })

  it('`any` with no need goes by his order across every kind he owns', () => {
    expect(pickHost({ asker: true }, fleet, ['purdue', 'gaming', BOX], BOX).host).toBe('gaming')
    expect(pickHost({ asker: true }, fleet, [BOX, 'gaming'], BOX).host).toBe(BOX)
  })

  it('`mac` in needs is a Mac alone; two platforms meet none', () => {
    expect(pickHost({ needs: ['mac'], asker: true }, fleet, ['gaming', 'mini'], BOX).host).toBe('mini')
    expect(pickHost({ needs: ['mac', 'windows'] }, fleet, [], BOX)).toEqual({ host: null, why: 'no Mac of his own online runs Windows' })
    expect(pickHost({ needs: ['windows', 'linux'], asker: true }, fleet, [], BOX)).toEqual({ host: null, why: 'no computer of his own online runs Windows and Linux' })
  })

  it('needs with nothing named mean any computer for Work, Windows or Linux', () => {
    expect(needsAnyComputer([' Work '])).toBe(true)
    expect(needsAnyComputer(['windows'])).toBe(true)
    expect(needsAnyComputer(['linux', 'screen'])).toBe(true)
    expect(needsAnyComputer(['xcode'])).toBe(false)
  })
})

describe('listHosts', () => {
  it('distinguishes Work ready, unavailable and unknown in the answer to list_hosts', () => {
    const hosts = [host('ready', { has: { work: true } }), host('off', { has: { work: false } }), host('old', { has: {} }), host('silent')]
    expect(listHosts(hosts, []).map((row) => row.has.work)).toEqual([true, false, null, null])
  })

  it('names each computer, its kind, its place in his order and its figures', () => {
    const self = { ...host(BOX, { kind: undefined, platform: 'linux' }), own: true as const }
    const rows = listHosts([self, host('mini', { here: false, has: { xcode: true } }), host('pc', { kind: 'managed', platform: 'win32' })], ['mini', BOX])
    expect(rows[0]).toMatchObject({ environmentId: BOX, self: true, placeable: true, order: 2, kind: null })
    expect(rows[1]).toMatchObject({ name: 'mini', kind: 'own', placeable: true, order: 1, here: false, has: { display: true, computer: true, xcode: true }, threads: { free: 4 }, load: { memory: 0.25 } })
    expect(rows[2]).toMatchObject({ kind: 'managed', placeable: false, order: null, here: null, has: {} })
  })
})
