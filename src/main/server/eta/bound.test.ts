import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { pass, ForecastStopped, setForecastClock } from './bound'
import { Etas, type EtasDeps } from './host'
import { outlook } from './outlook'

/**
 * Whatever goes wrong in a forecast costs its batch its time, never the host its loop (docs/agents/etas.md
 * "Bounds"): a loop past its count, a forecast past its time, a dependency that throws, and looks that ask for
 * looks with no turn of the loop between them.
 */

const T0 = Date.UTC(2026, 11, 7, 21, 5)
const MIN = 60_000

afterEach(() => setForecastClock(null))

const meta = (id: string, over: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, parentId: null, title: id, status: 'running', threadType: 'implementation', model: 'claude-opus-5-5', provider: 'claude', archived: false, createdAt: T0, ...over }) as unknown as SessionMeta

function host(metas: SessionMeta[], over: Partial<EtasDeps> = {}): { etas: Etas; lines: string[] } {
  const byId = new Map(metas.map((m) => [m.id, m]))
  const lines: string[] = []
  const etas = new Etas({
    db: new DatabaseSync(':memory:'),
    meta: (id) => byId.get(id) ?? null,
    children: (masterId) => metas.filter((m) => m.masterId === masterId),
    readRows: async () => [],
    openMasters: () => metas.filter((m) => m.isMaster).map((m) => m.id),
    batchOpen: (id) => metas.some((m) => m.isMaster && m.id === id),
    stall: (line) => void lines.push(line),
    now: () => T0,
    ...over
  })
  return { etas, lines }
}

describe('pass', () => {
  it('stops a loop past what its input allows', () => {
    expect(() => pass('a loop', 3, 3)).not.toThrow()
    expect(() => pass('a loop', 4, 3)).toThrow(ForecastStopped)
  })
})

describe('a forecast that stops', () => {
  it('gives its batch no time and writes one line naming the batch and the loop, when it runs past its time', () => {
    const metas = [meta('m', { isMaster: true, status: 'watching' }), ...Array.from({ length: 5 }, (_, i) => meta(`t${i}`, { masterId: 'm' }))]
    // Each thread read costs the forecast 400 ms of its clock: the fourth starts past its second.
    let clock = 0
    setForecastClock(() => clock)
    const { etas, lines } = host(metas, { done: () => ((clock += 400), false) })
    const batch = etas.batch('m')
    expect(batch.finish).toBeUndefined()
    expect(batch.coming).toEqual([])
    expect(lines).toEqual([expect.stringMatching(/^eta-stopped batch=m loop="look: the batch's threads" past its time after \d+ms: no time for it$/)])
    // Once a minute for each batch: a batch looked at at every event writes no more.
    etas.batch('m')
    expect(lines).toHaveLength(1)
    etas.dispose()
  })

  it('does the same when what it reads throws', () => {
    const { etas, lines } = host([meta('m', { isMaster: true, status: 'watching' }), meta('t', { masterId: 'm' })], {
      steps: () => {
        throw new Error('the batch row would not read')
      }
    })
    expect(etas.batch('m').finish).toBeUndefined()
    expect(lines).toEqual([expect.stringMatching(/^eta-stopped batch=m threw="the batch row would not read"/)])
    etas.dispose()
  })

  it('stops the outlook\'s own loops on their count', () => {
    // A thread waiting on itself would be placed by no pass: the loop gives it no start and ends.
    const out = outlook({ now: T0, children: [{ id: 'a', title: 'a', createdAt: T0, done: false, queued: { after: 'a', whole: { median: MIN, sd: 0.5, n: 3 } } }], planned: [], steps: [], slots: { free: 1, others: [] } })
    expect(out.held).toEqual(['a'])
  })
})

describe('looks that ask for looks', () => {
  it('turn the loop when whoever hears a forecast asks for another, and say so once', async () => {
    let now = T0
    const m = meta('m', { isMaster: true, status: 'watching' })
    const { etas, lines } = host([m], { now: () => (now += 1) })
    etas.planThreads(m, { threads: [{ title: 'Phone half', minutes: 30 }] })
    // A listener that asks for a look whenever it is told one: with the clock moving, every forecast is new, so
    // each look asks for the next, a ring of microtasks no timer could get between.
    etas.onBatch(() => etas.waitsChanged())
    etas.waitsChanged()
    const turned = await new Promise<boolean>((done) => setTimeout(() => done(true), 50))
    expect(turned).toBe(true)
    expect(lines.filter((l) => l.startsWith('eta-chain'))).toEqual([expect.stringMatching(/^eta-chain \d+ looks in \d+ms with no turn of the loop, the last for batch=m: the next waits a turn$/)])
    etas.dispose()
  })

  it('never asks two masters naming each other to look at each other again', async () => {
    let now = T0
    const metas = [meta('a', { isMaster: true, status: 'watching', masterId: 'b' }), meta('b', { isMaster: true, status: 'watching', masterId: 'a' })]
    const { etas } = host(metas, { now: () => (now += 1), subOpen: () => true })
    for (const m of metas) etas.planThreads(m, { threads: [{ title: `Plan ${m.id}`, minutes: 30 }] })
    let looks = 0
    etas.onBatch(() => void looks++)
    etas.waitsChanged()
    await new Promise((done) => setTimeout(done, 300))
    // Each told once or a few times as the clock moves, never once a microtask.
    expect(looks).toBeLessThan(20)
    etas.dispose()
  })
})
