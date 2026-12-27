import { describe, expect, it } from 'vitest'
import type { HostEntry, HostFacts } from '@shared/hostFacts'
import type { HostKind } from '@shared/computerKind'
import { defaultOrder, hasNeed, listHosts, meets, needsAnyComputer, pickHost } from './placement'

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
  it('passes a full or tight computer for the next open one, and says why', () => {
    const hosts = [host('mini', { free: 0 }), host('mbp16', { tight: ['memory'] }), host('mbp14', { kind: 'giver' })]
    const got = pickHost({ mac: true }, hosts, ['mini', 'mbp16', 'mbp14'], BOX)
    expect(got.host).toBe('mbp14')
    expect(got.why).toBe('mbp14: mini has no free slot; mbp16 is at 25% memory')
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
      host: 'mini', why: 'mini: studio has no free slot; Work is on and LifeOS is connected'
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

// Placement by load (docs/agents/several-computers.md "Placement by load"): a batch start nobody sent anywhere.
describe('pickHost, a batch start placed by load', () => {
  const GIB = 2 ** 30
  /** The box, the mini and the MacBook he is at, as their facts say them. */
  type Numbers = Partial<NonNullable<HostFacts['load']>> & { load1?: number; lagMs?: number; pressure?: string[] }
  function fleet(o: { box?: Numbers; boxFree?: number; mini?: Numbers; miniFree?: number } = {}): HostEntry[] {
    const facts = (cores: number, total: number, { load1 = 1, lagMs = 6, pressure = [], ...over }: Numbers = {}): Pick<HostFacts, 'load' | 'pressure'> => ({
      load: { at: 1, cores, cpu: 1, memUsed: 0.3 * total, memTotal: total, tight: [], ...over },
      pressure: { at: 1, what: pressure, load1, lagMs }
    })
    const box = { ...host('env_box', { name: 'tempcode-box', platform: 'linux', free: o.boxFree ?? 20 }) }
    box.facts = { ...box.facts, ...facts(32, 96 * GIB, o.box), has: { at: 1, display: false, computer: false } }
    const mini = { ...host('env_mini', { name: 'Mac mini', free: o.miniFree ?? 10, here: false, has: {} }) }
    mini.facts = { ...mini.facts, ...facts(10, 32 * GIB, o.mini) }
    const book = { ...host('env_book', { name: 'MacBook Pro', kind: 'giver', free: 10, here: true, has: {} }) }
    book.facts = { ...book.facts, ...facts(12, 36 * GIB) }
    return [book, mini, box]
  }
  /** The night of 2026-12-21 as the box said it. */
  const NIGHT = { memUsed: 93 * GIB, load1: 60, lagMs: 700, tight: ['cpu', 'memory'] as ('cpu' | 'memory')[], pressure: ['memory', 'lag', 'load'] }
  const need = { asker: true, balance: true }

  it('where he set no order: the box first, then the computer he is not at, then the one he is at', () => {
    expect(defaultOrder(fleet())).toEqual(['env_box', 'env_mini', 'env_book'])
    expect(pickHost(need, fleet(), [], 'env_book')).toEqual({ host: 'env_box', why: 'tempcode-box: first in the order of computers' })
  })

  it('the box and the mini tight: the next of his computers that is open', () => {
    const got = pickHost(need, fleet({ box: NIGHT, mini: { memUsed: 30 * GIB, tight: ['memory'], pressure: ['memory'] } }), [], 'env_box')
    expect(got).toEqual({ host: 'env_book', why: 'MacBook Pro: tempcode-box is at 97% memory, 700 ms behind and at load 60 on 32 cores; Mac mini is at 94% memory' })
  })

  it('his order wins over the default, and a tight computer first in it is still passed', () => {
    expect(pickHost(need, fleet(), ['env_mini', 'env_box', 'env_book'], 'env_box')).toEqual({ host: 'env_mini', why: 'Mac mini: first in his order of computers' })
    expect(pickHost(need, fleet({ mini: { lagMs: 400, tight: ['cpu'], pressure: ['lag'] } }), ['env_mini', 'env_box'], 'env_box')).toEqual({ host: 'env_box', why: 'tempcode-box: Mac mini is 400 ms behind' })
  })

  it('none open: no computer is picked, so the start stays with its starter', () => {
    const tight = { memUsed: 30 * GIB, tight: ['memory'] as ('cpu' | 'memory')[], pressure: ['memory'] }
    const hosts = fleet({ box: NIGHT, mini: tight }).filter((h) => h.environmentId !== 'env_book')
    const got = pickHost(need, hosts, [], 'env_box')
    expect(got.host).toBeNull()
    expect(got.why).toBe('no computer of his is open: tempcode-box is at 97% memory, 700 ms behind and at load 60 on 32 cores; Mac mini is at 94% memory')
    // The same asked without `balance` waits in the shortest line, as before.
    expect(pickHost({ asker: true }, hosts, [], 'env_box').host).not.toBeNull()
  })

  it('a need beats load: screen work goes past the open box to a Mac he is not at', () => {
    const hosts = fleet()
    expect(pickHost({ ...need, needs: ['screen'] }, hosts, [], 'env_box').host).toBe('env_mini')
    expect(pickHost({ ...need, needs: ['mac'] }, fleet(), [], 'env_box').host).toBe('env_mini')
    // The one Mac that meets the need is tight: no pick, never the box that lacks it.
    expect(pickHost({ ...need, needs: ['linux'] }, fleet({ box: NIGHT }), [], 'env_book').host).toBeNull()
  })

  /** The same fleet (32, 10 and 12 cores) with these threads running, and any running cap. */
  const running = (box: number, mini: number, book: number, cap = 48): HostEntry[] =>
    fleet().map((h) => {
      const n = h.environmentId === 'env_box' ? box : h.environmentId === 'env_mini' ? mini : book
      return { ...h, facts: { ...h.facts, threads: { at: 1, running: n, waiting: 0, cap, free: Math.max(0, cap - n) } } }
    })

  it('a computer running a thread for each of its cores is passed while another is under that line, whatever its load says', () => {
    // Nine of its ten cores taken is still less room than none of the box's 32.
    expect(pickHost(need, running(12, 9, 11), [], 'env_box').host).toBe('env_box')
    expect(pickHost(need, running(32, 0, 0), [], 'env_box')).toEqual({ host: 'env_mini', why: 'Mac mini: tempcode-box runs a thread for each of its 32 cores' })
    expect(pickHost(need, running(33, 10, 0), [], 'env_box').host).toBe('env_book')
    expect(pickHost(need, running(33, 9, 12), [], 'env_box').host).toBe('env_mini')
    // His order is kept: his first computer is passed the same way, and the box is next.
    expect(pickHost(need, running(0, 10, 0), ['env_mini', 'env_box'], 'env_box').host).toBe('env_box')
  })

  it('every open computer past a thread a core: the least full one, so no start is held for the count', () => {
    expect(pickHost(need, running(40, 10, 12), [], 'env_box')).toEqual({ host: 'env_mini', why: 'Mac mini: tempcode-box has less room (40 threads on 32 cores)' })
    // The box at a cap of 36: full there, so the next open one, past its cores too.
    expect(pickHost(need, running(36, 10, 12, 36), [], 'env_box')).toEqual({ host: 'env_mini', why: 'Mac mini: tempcode-box has no free slot' })
    // A cap under the cores is met first.
    expect(pickHost(need, running(16, 0, 0, 16), [], 'env_box')).toEqual({ host: 'env_mini', why: 'Mac mini: tempcode-box has no free slot' })
  })

  it('a tight computer with nothing running is never the pick, though every other one is past a thread a core or full', () => {
    const others = running(32, 0, 12).filter((h) => h.environmentId !== 'env_mini')
    const mini = (o: Numbers): HostEntry => fleet({ mini: o }).find((h) => h.environmentId === 'env_mini')!
    const all = new Set(['env_box', 'env_book'])
    const short: [string, Numbers][] = [
      ['load', { load1: 60, tight: ['cpu'], pressure: ['load'] }],
      ['memory', { memUsed: 31 * GIB, tight: ['memory'], pressure: ['memory'] }],
      ['its loop', { lagMs: 700, tight: ['cpu'], pressure: ['lag'] }],
      // The first report past a line, before the computer calls itself tight: its numbers are enough.
      ['load, first report', { load1: 109 }],
      ['memory, first report', { memUsed: 31 * GIB }],
      ['its loop, first report', { lagMs: 700 }]
    ]
    for (const [what, numbers] of short) {
      const hosts = [...others, mini(numbers)]
      expect(pickHost(need, hosts, ['env_mini'], 'env_box').host, what).toBe('env_box')
      // Both others were given a start within the minute: no pick, and the start stays where it was asked.
      expect(pickHost({ ...need, recent: all }, hosts, ['env_mini'], 'env_box'), what).toMatchObject({ host: null })
    }
    expect(pickHost(need, [...others, mini({ load1: 109 })], ['env_mini', 'env_book'], 'env_box').why).toBe('tempcode-box: Mac mini is at load 109 on 10 cores; MacBook Pro has less room (12 threads on 12 cores, and he is at it)')
  })

  it('past a thread a core, a computer given a start within the minute is passed; under it, it still takes them', () => {
    expect(pickHost({ ...need, recent: new Set(['env_box']) }, running(40, 10, 12), [], 'env_box').host).toBe('env_mini')
    expect(pickHost({ ...need, recent: new Set(['env_box', 'env_mini', 'env_book']) }, running(40, 10, 12), [], 'env_box').host).toBeNull()
    expect(pickHost({ ...need, recent: new Set(['env_box']) }, running(12, 0, 0), [], 'env_box').host).toBe('env_box')
  })

  it('a computer that says no threads or no cores is never past the line, and a start sent by a need reads slots and load alone', () => {
    const [book, mini, box] = running(99, 0, 0, 200)
    expect(pickHost(need, [book, mini, { ...box, facts: { ...box.facts, threads: undefined } }], [], 'env_box').host).toBe('env_box')
    // One that says no load at all is taken as half full: behind a computer that says it is free, never out.
    const mute = { ...box, facts: { ...box.facts, load: undefined } }
    expect(pickHost(need, [book, mini, mute], [], 'env_box').host).toBe('env_mini')
    expect(pickHost(need, [mute], [], 'env_box').host).toBe('env_box')
    expect(pickHost({ asker: true, needs: ['linux'] }, [book, mini, box], [], 'env_book').host).toBe('env_box')
  })

  // His words, 2026-12-27: "just load balanced towards whatever can take it at that time".
  describe('any number of Linux workers', () => {
    const TB = 10 ** 12
    const worker = (id: string, o: Numbers & { running?: number; disk?: number; diskTotal?: number; cores?: number } = {}): HostEntry => {
      const { running: n = 0, disk, diskTotal = 2 * TB, load1 = 1, lagMs = 5, pressure = [], ...load } = o
      const h = host(id, { platform: 'linux', free: 40 - n })
      h.facts = {
        ...h.facts,
        has: { at: 1, display: false, computer: false },
        threads: { at: 1, running: n, waiting: 0, cap: 40, free: 40 - n },
        load: { at: 1, cores: 32, cpu: 1, memUsed: 6 * GIB, memTotal: 180 * GIB, tight: [], ...load },
        pressure: { at: 1, what: pressure, load1, lagMs, ...(disk === undefined ? {} : { diskFree: disk, diskTotal }) }
      }
      return h
    }
    const pick = (hosts: HostEntry[], order: string[] = [], more: object = {}) => pickHost({ ...need, ...more }, hosts, order, 'env_box')

    it('the box at 96% of its disk loses to an empty worker, though it is first in his order', () => {
      const box = worker('env_box', { disk: 0.04 * 1.9 * TB, diskTotal: 1.9 * TB })
      expect(pick([box, worker('w1', { disk: 1.7 * TB })], ['env_box', 'w1'])).toEqual({ host: 'w1', why: 'w1: env_box has less room (76 GB of disk left)' })
      // With 400 GB free it is as good as empty: his order says.
      expect(pick([worker('env_box', { disk: 0.4 * TB }), worker('w1', { disk: 1.7 * TB })], ['env_box', 'w1']).host).toBe('env_box')
    })
    it('a disk with nothing left takes no start at all', () => {
      expect(pick([worker('w1', { disk: 8e9 }), worker('w2', { running: 31 })]).host).toBe('w2')
      expect(pick([worker('w1', { disk: 8e9 })])).toEqual({ host: null, why: 'no computer of his is open: w1 is down to 8 GB of disk' })
      expect(pick([worker('w1', { disk: 80e9, pressure: ['disk'] })]).host).toBeNull()
    })
    it('each is read against its own size', () => {
      // Ten threads fill a third of 32 cores and most of 12.
      expect(pick([worker('small', { running: 8, cores: 12 }), worker('big', { running: 10 })], ['small', 'big']).host).toBe('big')
      expect(pick([worker('small', { memUsed: 40 * GIB, memTotal: 96 * GIB }), worker('big', { memUsed: 40 * GIB })], ['small', 'big']).host).toBe('big')
    })
    it('his order breaks a near tie alone', () => {
      expect(pick([worker('w1', { running: 3 }), worker('w2', { running: 1 }), worker('w3')], ['w1', 'w2', 'w3']).host).toBe('w1')
      expect(pick([worker('w1', { running: 8 }), worker('w2', { running: 1 }), worker('w3')], ['w1', 'w2', 'w3']).host).toBe('w2')
    })
    it('a burst of forty over three is spread, none past its cores', () => {
      const n: Record<string, number> = { w1: 0, w2: 0, w3: 0 }
      for (let i = 0; i < 40; i++) n[pick(Object.keys(n).map((id) => worker(id, { running: n[id] })), ['w1', 'w2', 'w3']).host!]++
      expect(Math.max(...Object.values(n)) - Math.min(...Object.values(n))).toBeLessThanOrEqual(5)
    })
    it('one he holds back takes no start, the asker among them', () => {
      expect(pick([worker('env_box', { running: 20 }), worker('w1')], [], { held: new Set(['w1']) }).host).toBe('env_box')
      expect(pick([worker('env_box'), worker('w1', { running: 20 })], [], { held: new Set(['env_box']) }).host).toBe('w1')
    })
  })
})
