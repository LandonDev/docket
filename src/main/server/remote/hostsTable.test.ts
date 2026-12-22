import { describe, expect, it } from 'vitest'
import type { HostPresence } from '@shared/contract-relay'
import type { HostEntry, HostFacts } from '@shared/hostFacts'
import type { HostMark } from '@shared/hostOrder'
import { HostsTable, parseOrder } from './hostsTable'

const row = (id: string, over: Partial<HostPresence> = {}): HostPresence => ({
  environmentId: id,
  name: id,
  platform: 'darwin',
  link: 'up',
  since: 1,
  screen: 'unlocked',
  power: 'awake',
  lastSeenAt: 1,
  build: null,
  ...over
})

const threads = (at: number, running: number): HostFacts => ({ threads: { at, running, waiting: 0, cap: 8, free: 8 - running } })

function table(rows: HostPresence[], order: string | null = null, marks: string | null = null) {
  const pushed: HostEntry[] = []
  const orders: string[][] = []
  const marked: Record<string, HostMark>[] = []
  let own: HostFacts = threads(1, 2)
  const t = new HostsTable({
    rows: () => rows,
    self: () => row('box', { platform: 'linux' }),
    selfFacts: () => own,
    order: () => order,
    marks: () => marks,
    push: (p) => (p.push === 'hosts' ? pushed.push(p.host) : (orders.push(p.order), marked.push(p.marks)))
  })
  return {
    t,
    pushed,
    orders,
    marked,
    setOwn: (f: HostFacts) => (own = f),
    setOrder: (o: string | null) => (order = o),
    setMarks: (m: string | null) => (marks = m)
  }
}

describe('HostsTable', () => {
  it('answers his marks with the order, and pushes both when a mark alone moved', () => {
    const { t, marked, orders, setMarks } = table([row('mac')], '["mac"]', '{"mac":{"color":2,"symbol":"ghost"},"bad":{"color":"red"}}')
    // A mark in a shape this Docket does not know is left out; the rest stand.
    expect(t.answer().marks).toEqual({ mac: { color: 2, symbol: 'ghost' } })
    setMarks('{"mac":{"color":3,"symbol":"ghost"}}')
    t.orderMoved()
    expect(marked).toEqual([{ mac: { color: 3, symbol: 'ghost' } }])
    expect(orders).toEqual([['mac']])
    t.orderMoved()
    expect(marked).toHaveLength(1)
  })

  it('answers its own row first, then each relay row with its newest facts', () => {
    const { t } = table([row('mac'), row('pc')], '["pc","box"]')
    t.take('mac', threads(5, 3))
    t.take('mac', threads(4, 1))
    const answer = t.answer()
    expect(answer.order).toEqual(['pc', 'box'])
    expect(answer.hosts.map((h) => [h.environmentId, h.own ?? false])).toEqual([['box', true], ['mac', false], ['pc', false]])
    expect(answer.hosts[0].facts).toEqual(threads(1, 2))
    expect(answer.hosts[1].facts).toEqual(threads(5, 3))
    expect(answer.hosts[2].facts).toEqual({})
  })

  it('pushes a computer when its facts moved, and only when it has a row', async () => {
    const { t, pushed } = table([row('mac')])
    t.take('mac', threads(2, 1))
    t.take('ghost', threads(2, 1))
    t.take('mac', {})
    t.take('mac', undefined)
    await Promise.resolve()
    t.take('mac', threads(3, 1))
    await Promise.resolve()
    expect(pushed.map((h) => h.environmentId)).toEqual(['mac'])
  })

  it('pushes a row whose presence moved, not one that was only seen again', async () => {
    const rows = [row('mac'), row('pc')]
    const { t, pushed } = table(rows)
    t.presenceMoved(rows)
    await Promise.resolve()
    rows.splice(0, 2, row('mac', { lastSeenAt: 9 }), row('pc', { screen: 'locked' }))
    t.presenceMoved(rows)
    await Promise.resolve()
    expect(pushed.map((h) => `${h.environmentId}:${h.screen}`)).toEqual(['mac:unlocked', 'pc:unlocked', 'pc:locked'])
  })

  it('pushes a presence and the facts it carried once, in the order index.ts hands them on', async () => {
    const rows = [row('mac')]
    const { t, pushed } = table(rows)
    t.presenceMoved(rows)
    await Promise.resolve()
    rows[0] = row('mac', { screen: 'locked' })
    t.presenceMoved(rows)
    t.take('mac', threads(2, 4))
    await Promise.resolve()
    expect(pushed.map((h) => [h.screen, h.facts.threads?.running])).toEqual([['unlocked', undefined], ['locked', 4]])
  })

  it('takes a register in place of what it kept, and says nothing when nothing moved', async () => {
    const { t, pushed } = table([row('mac')])
    t.take('mac', { ...threads(2, 1), docket: { at: 2, version: '1.0.1', sha: 'a' } })
    t.take('mac', threads(2, 1), true)
    await Promise.resolve()
    expect(t.answer().hosts[1].facts).toEqual(threads(2, 1))
    t.take('mac', threads(2, 1), true)
    await Promise.resolve()
    expect(pushed).toHaveLength(1)
  })

  it('takes a free that moved under the same stamp (worked out per link at send time)', async () => {
    const { t, pushed } = table([row('mac')])
    t.take('mac', threads(2, 1))
    t.take('mac', { threads: { at: 2, running: 1, waiting: 0, cap: 8, free: 3 } })
    await Promise.resolve()
    expect(t.answer().hosts[1].facts.threads?.free).toBe(3)
    expect(pushed).toHaveLength(1)
  })

  it('keeps only the slow parts of a computer whose link went down', () => {
    const { t } = table([row('mac')])
    t.take('mac', { ...threads(2, 1), docket: { at: 2, version: '1.0.1', sha: 'a' } })
    t.presenceMoved([row('mac', { link: 'down' })])
    expect(t.answer().hosts[1].facts).toEqual({ docket: { at: 2, version: '1.0.1', sha: 'a' } })
  })

  it('folds an apps part that moved and keeps it past a link down', async () => {
    const { t, pushed } = table([row('mac')])
    const apps = (at: number, codex: string): HostFacts => ({ apps: { at, versions: { codex, claude: '2.1.320' } } })
    t.take('mac', { ...threads(2, 1), ...apps(2, '0.176.1') }, true)
    await Promise.resolve()
    t.take('mac', apps(3, '0.177.1'))
    await Promise.resolve()
    expect(pushed).toHaveLength(2)
    expect(t.answer().hosts[1].facts).toEqual({ ...threads(2, 1), ...apps(3, '0.177.1') })
    t.presenceMoved([row('mac', { link: 'down' })])
    expect(t.answer().hosts[1].facts).toEqual(apps(3, '0.177.1'))
  })

  it('pushes its own row when its facts moved', () => {
    const { t, pushed, setOwn } = table([])
    setOwn(threads(3, 5))
    t.selfMoved()
    expect(pushed).toEqual([expect.objectContaining({ environmentId: 'box', own: true, facts: threads(3, 5) })])
  })
})

describe('HostsTable.orderMoved', () => {
  it('pushes his order whole when it moved, and nothing when a save kept it', () => {
    const { t, orders, setOrder } = table([row('mac')], '["mac"]')
    t.answer()
    t.orderMoved()
    expect(orders).toEqual([])
    setOrder('["box","mac"]')
    t.orderMoved()
    t.orderMoved()
    expect(orders).toEqual([['box', 'mac']])
    setOrder(null)
    t.orderMoved()
    expect(orders).toEqual([['box', 'mac'], []])
  })
})

describe('HostsTable.orderMoved, his Balance switch', () => {
  it('says the set again when "Balance across my computers" moved, in the same shape, and nothing when it did not', () => {
    const orders: string[][] = []
    let balance: string | null = null
    const t = new HostsTable({
      rows: () => [row('mac')],
      self: () => row('box', { platform: 'linux' }),
      selfFacts: () => threads(1, 2),
      order: () => '["box","mac"]',
      marks: () => null,
      balance: () => balance,
      push: (p) => {
        if (p.push === 'hosts-order') orders.push(p.order)
      }
    })
    t.answer()
    t.orderMoved()
    expect(orders).toEqual([])
    balance = 'off'
    t.orderMoved()
    t.orderMoved()
    expect(orders).toEqual([['box', 'mac']])
    balance = null
    t.orderMoved()
    expect(orders).toEqual([['box', 'mac'], ['box', 'mac']])
  })
})

describe('parseOrder', () => {
  it('reads a list of ids and nothing else', () => {
    expect(parseOrder('["a","b",3]')).toEqual(['a', 'b'])
    expect(parseOrder(null)).toEqual([])
    expect(parseOrder('{')).toEqual([])
    expect(parseOrder('{"a":1}')).toEqual([])
  })
})
