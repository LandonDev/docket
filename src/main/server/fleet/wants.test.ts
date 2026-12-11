import { describe, expect, it } from 'vitest'
import type { HostKind } from '@shared/computerKind'
import type { FleetPush } from '@shared/fleetWant'
import { FleetWantsBook, GATE_MS, WANTS_SETTING } from './wants'

function memStore() {
  const map = new Map<string, string>()
  return {
    map,
    getSetting: (k: string) => map.get(k) ?? null,
    setSetting: (k: string, v: string | null) => void (v === null ? map.delete(k) : map.set(k, v))
  }
}

function book(opts: { kinds?: Record<string, HostKind>; online?: Set<string>; store?: ReturnType<typeof memStore>; now?: () => number } = {}) {
  const store = opts.store ?? memStore()
  const pushed: { env: string; frame: FleetPush }[] = []
  let selfMoved = 0
  const kinds: Record<string, HostKind> = opts.kinds ?? { giver: 'giver', mini: 'own', pc: 'own', purdue: 'managed' }
  const online = opts.online ?? new Set(Object.keys(kinds))
  const b = new FleetWantsBook({
    store,
    self: 'box',
    kindOf: (id) => kinds[id] ?? null,
    online: (id) => online.has(id),
    push: (env, frame) => pushed.push({ env, frame }),
    selfMoved: () => void selfMoved++,
    now: opts.now,
    log: () => {}
  })
  return { b, store, pushed, online, selfMoved: () => selfMoved }
}

const giver = { caller: 'giver' as const, env: 'giver' }

describe('FleetWantsBook', () => {
  it('keeps wants across a restart', () => {
    const { b, store } = book()
    b.run(giver, [{ environmentId: 'mini', docket: { when: 'idle' }, apps: ['codex'] }])
    const again = book({ store }).b
    expect(again.list('giver', 'giver').wants.mini).toMatchObject({ docket: { when: 'idle' }, apps: ['codex'], asker: giver })
  })

  it('tells the computer, and the box its own want in place', () => {
    const { b, pushed, selfMoved } = book()
    b.run(giver, [{ environmentId: 'mini', apps: ['claude'] }, { environmentId: 'box', docket: { when: 'now' } }])
    expect(pushed).toEqual([{ env: 'mini', frame: { push: 'fleet.want' } }])
    expect(selfMoved()).toBe(1)
  })

  it('judges every target before writing any', () => {
    const { b, store } = book()
    expect(() => b.run({ caller: 'own', env: 'mini' }, [{ environmentId: 'pc', docket: { when: 'idle' } }, { environmentId: 'box', docket: { when: 'idle' } }])).toThrow(/giver or the phone/)
    expect(() => b.run({ caller: 'own', env: 'mini' }, [{ environmentId: 'giver', docket: { when: 'idle' } }])).toThrow(/giver or the phone/)
    expect(() => b.run(giver, [{ environmentId: 'purdue', apps: ['claude'] }])).toThrow(/agent apps/)
    expect(() => b.run(giver, [{ environmentId: 'nobody', docket: { when: 'idle' } }])).toThrow(/box knows/)
    expect(store.map.has(WANTS_SETTING)).toBe(false)
    expect(b.run({ caller: 'own', env: 'mini' }, [{ environmentId: 'pc', docket: { when: 'idle' } }]).wants.pc).toBeTruthy()
  })

  it('clears an item when met and the want when all are', () => {
    const { b, store } = book()
    const id = b.run(giver, [{ environmentId: 'mini', docket: { when: 'idle' }, apps: ['codex'] }]).wants.mini.id
    b.report('mini', { wantId: id, item: 'codex', outcome: 'met' })
    expect(b.list('giver', null).wants.mini.apps).toEqual([])
    b.report('mini', { wantId: id, item: 'docket', outcome: 'met' })
    expect(b.list('giver', null).wants.mini).toBeUndefined()
    expect(store.map.has(WANTS_SETTING)).toBe(false)
  })

  it("ignores a report of an older press and one from another computer", () => {
    const { b } = book()
    const old = b.run(giver, [{ environmentId: 'mini', docket: { when: 'idle' } }]).wants.mini.id
    b.run(giver, [{ environmentId: 'mini', docket: { when: 'now' } }])
    b.report('mini', { wantId: old, item: 'docket', outcome: 'met' })
    b.report('pc', { wantId: old, item: 'docket', outcome: 'met' })
    expect(b.list('giver', null).wants.mini.docket).toEqual({ when: 'now' })
  })

  it('holds a version that failed until he presses again', () => {
    const { b } = book()
    const w = b.run(giver, [{ environmentId: 'mini', docket: { when: 'now' } }, { environmentId: 'pc', docket: { when: 'now' } }]).wants
    b.report('mini', { wantId: w.mini.id, item: 'docket', outcome: 'failed', version: '1.0.515', why: 'the signature did not match' })
    expect(b.list('giver', null).holds).toEqual([{ item: 'docket', version: '1.0.515', failedOn: 'mini', why: 'the signature did not match', at: expect.any(Number) }])
    expect(b.list('giver', null).wants.mini).toBeUndefined()
    b.run(giver, [{ environmentId: 'mini', docket: { when: 'now' } }])
    expect(b.list('giver', null).holds).toEqual([])
  })

  it('lets Docket go in order: the others, then the box, then the computer pressed in', () => {
    let now = 1_000
    const { b, pushed, online } = book({ now: () => now })
    const w = b.run(giver, [
      { environmentId: 'giver', docket: { when: 'now' } },
      { environmentId: 'box', docket: { when: 'now' } },
      { environmentId: 'mini', docket: { when: 'now' } }
    ]).wants
    expect([w.mini.gated, w.box.gated, w.giver.gated]).toEqual([undefined, true, true])
    pushed.length = 0
    b.report('mini', { wantId: w.mini.id, item: 'docket', outcome: 'met' })
    expect(pushed.map((p) => p.env)).toEqual(['giver'])
    let v = b.list('giver', null).wants
    expect([v.box.gated, v.giver.gated]).toEqual([undefined, true])
    b.report('box', { wantId: v.box.id, item: 'docket', outcome: 'met' })
    expect(b.list('giver', null).wants.giver.gated).toBeUndefined()
    // An offline computer before it holds nobody, nor one that has not settled in GATE_MS.
    const w2 = b.run(giver, [{ environmentId: 'mini', docket: { when: 'idle' } }, { environmentId: 'pc', docket: { when: 'idle' } }, { environmentId: 'giver', docket: { when: 'idle' } }]).wants
    expect(w2.giver.gated).toBe(true)
    online.delete('mini')
    expect(b.list('giver', null).wants.giver.gated).toBe(true)
    now += GATE_MS
    expect(b.list('giver', null).wants.giver.gated).toBeUndefined()
  })

  it("shows an own computer its own and other own computers' wants, another computer its own", () => {
    const { b } = book()
    b.run(giver, [{ environmentId: 'mini', docket: { when: 'idle' } }, { environmentId: 'purdue', docket: { when: 'idle' } }, { environmentId: 'giver', docket: { when: 'idle' } }])
    expect(Object.keys(b.list('own', 'pc').wants).sort()).toEqual(['mini'])
    expect(Object.keys(b.list('managed', 'purdue').wants)).toEqual(['purdue'])
    expect(Object.keys(b.list('phone', null).wants).sort()).toEqual(['giver', 'mini', 'purdue'])
  })

  it('cancels with the right to want, a whole want or one item', () => {
    const { b } = book()
    b.run(giver, [{ environmentId: 'mini', docket: { when: 'idle' }, apps: ['codex', 'claude'] }, { environmentId: 'box', docket: { when: 'idle' } }])
    expect(() => b.cancel({ caller: 'own', env: 'mini' }, 'box')).toThrow(/forbidden/)
    b.cancel(giver, 'mini', 'codex')
    expect(b.list('giver', null).wants.mini.apps).toEqual(['claude'])
    b.cancel({ caller: 'own', env: 'pc' }, 'mini')
    expect(b.list('giver', null).wants.mini).toBeUndefined()
  })

  it('drops at Remove the computer\'s want, the wants it asked for and its holds', () => {
    const { b } = book()
    const w = b.run({ caller: 'own', env: 'mini' }, [{ environmentId: 'pc', docket: { when: 'idle' } }]).wants
    b.run(giver, [{ environmentId: 'mini', docket: { when: 'idle' } }, { environmentId: 'giver', apps: ['claude'] }])
    b.report('pc', { wantId: w.pc.id, item: 'docket', outcome: 'failed', version: '1.0.9' })
    b.run({ caller: 'own', env: 'mini' }, [{ environmentId: 'pc', apps: ['codex'] }])
    expect(b.list('giver', null).holds).toHaveLength(1)
    b.drop('mini')
    expect(Object.keys(b.list('giver', null).wants)).toEqual(['giver'])
    b.drop('pc')
    expect(b.list('giver', null).holds).toEqual([])
  })
})
