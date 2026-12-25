import { describe, expect, it } from 'vitest'
import { FakeServers, sampleServers } from './fake'
import { applyServers } from './state'

describe('a copy of the state', () => {
  it('stays equal to the service through its pushes, and knows when it missed one', async () => {
    const fake = new FakeServers({ state: sampleServers() })
    const by = { who: 'owner', via: 'window' } as const
    let copy: ReturnType<typeof applyServers> = fake.state()
    const off = fake.onPush((p) => {
      if (p.push === 'servers' && copy) copy = applyServers(copy, p)
    })
    await fake.call({ method: 'servers.run', params: { serverId: 'server_a', command: 'ls' }, by })
    await fake.call({ method: 'servers.remove', params: { id: 'server_d' }, by })
    expect(copy).toEqual(fake.state())
    off()
    const before = fake.state()
    const missed: number[] = []
    fake.onPush((p) => p.push === 'servers' && missed.push(applyServers(before, { ...p, rev: p.rev + 1 }) === null ? 1 : 0))
    await fake.call({ method: 'servers.group.save', params: { name: 'x' }, by })
    expect(missed).toEqual([1])
    expect(applyServers(before, { rev: before.rev, change: { servers: [] } })).toBe(before)
  })
})
