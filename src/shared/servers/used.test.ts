import { describe, expect, it } from 'vitest'
import { MADE_MAX, parseUsed, SERVERS_USED_MAX, usedAfter, useOf, type ServerUse } from './used'

const use = (id: string, ...made: string[]): ServerUse => ({ id, made })

describe('the servers a thread has used', () => {
  it('keeps each once, with what this session started there, and says nothing new by the same array', () => {
    const one = usedAfter([], [use('a', 'run_1')])
    expect(one).toEqual([use('a', 'run_1')])
    expect(usedAfter(one, [use('a')])).toBe(one)
    expect(usedAfter(one, [use('a', 'run_1')])).toBe(one)
    expect(usedAfter(one, [use('b'), use('a'), use('b')])).toEqual([use('a', 'run_1'), use('b')])
  })
  it('holds the newest of each', () => {
    let used: readonly ServerUse[] = []
    for (let i = 0; i < MADE_MAX + 3; i++) used = usedAfter(used, [use('a', `r${i}`)])
    expect([used[0].made.length, used[0].made[0]]).toEqual([MADE_MAX, 'r3'])
    for (let i = 0; i < SERVERS_USED_MAX; i++) used = usedAfter(used, [use(`s${i}`)])
    expect([used.length, used.some((u) => u.id === 'a')]).toEqual([SERVERS_USED_MAX, false])
  })
  it('reads a stored record back, and one that does not read as none', () => {
    expect(parseUsed('[{"id":"a","made":["x"]}]')).toEqual([use('a', 'x')])
    for (const bad of [null, '', '{', '{"id":1}', '[{"id":"a"}]']) expect(parseUsed(bad)).toEqual([])
  })
  it('names the servers an act touches, and what it started', () => {
    expect(useOf('servers.run', { serverId: 'a', command: 'ls' }, { id: 'run_1' })).toEqual([use('a', 'run_1')])
    expect(useOf('servers.run', { serverId: 'a', command: 'ls' }, null)).toEqual([use('a')])
    expect(useOf('servers.run.each', { serverIds: ['a', 'b'], command: 'ls' }, { runs: [{ id: 'run_1', serverId: 'a' }, { id: 'run_2', serverId: 'b' }] })).toEqual([use('a', 'run_1'), use('b', 'run_2')])
    expect(useOf('servers.run.each', { serverIds: ['a'], command: 'ls' }, null)).toEqual([use('a')])
    expect(useOf('servers.files.read', { serverId: 'a', file: '/x' }, { id: 'no' })).toEqual([use('a')])
    expect(useOf('servers.transfers.start', { from: [{ at: 'server', serverId: 'a', file: '/x' }, { at: 'computer', env: 'e', file: '/y' }], to: { at: 'server', serverId: 'b', file: '~' } }, { id: 't' })).toEqual([use('a'), use('b')])
    expect(useOf('servers.state', {}, {})).toEqual([])
    expect(useOf('servers.test', { id: 'a' }, {})).toEqual([])
  })
})
