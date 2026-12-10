import { describe, expect, it } from 'vitest'
import type { HostEntry } from './hostFacts'
import { HostFactsSchema } from './hostFacts'
import { bindingsStatus, foldRecords, givenAccountsStatus, keepersFor, legStatus, recordsOf, syncAnswer, syncKindWords, type LegRead, type SyncStatus } from './syncStatus'

const leg = (over: Partial<LegRead> = {}): LegRead => ({ host: 'mac', kind: 'memory', on: true, connected: true, running: false, at: 10, tried: 10, error: null, ...over })
const rec = (over: Partial<SyncStatus> = {}): SyncStatus => ({ kind: 'memory', host: 'mac', state: 'in-step', at: 10, tried: 10, pending: null, detail: null, ...over })
const entry = (environmentId: string, records: SyncStatus[], over: Partial<HostEntry> = {}): HostEntry =>
  ({ environmentId, name: environmentId, link: 'up', since: 0, facts: records.length ? { sync: { at: 1, records } } : {}, ...over }) as HostEntry

describe('legStatus', () => {
  it.each([
    ['off', { on: false, connected: false, error: 'x' }],
    ['offline', { connected: false }],
    ['syncing', { running: true, error: 'x' }],
    ['not-allowed', { error: 'forbidden: memory.exchange needs admin' }],
    ['failed', { error: 'ENOSPC' }],
    ['conflict', { conflicts: 2 }],
    ['behind', { at: null, tried: null }],
    ['behind', { at: 10, tried: 12 }],
    ['behind', { pending: 1 }],
    ['in-step', {}]
  ] as const)('reads %s', (state, over) => {
    expect(legStatus(leg(over)).state).toBe(state)
  })

  it('keeps the error as its detail and the conflicts as pending', () => {
    expect(legStatus(leg({ error: 'ENOSPC' })).detail).toBe('ENOSPC')
    expect(legStatus(leg({ conflicts: 3 })).pending).toBe(3)
  })
})

describe('givenAccountsStatus', () => {
  const read = { host: 'pc', stopped: false, seq: 5 }
  it('is in step once the ack applied the newest letter', () => {
    expect(givenAccountsStatus({ ...read, ackSeq: 5, ackAt: 9 })).toMatchObject({ state: 'in-step', at: 9 })
  })
  it('is behind by the letters not applied', () => {
    expect(givenAccountsStatus({ ...read, ackSeq: 3 })).toMatchObject({ state: 'behind', pending: 2 })
    expect(givenAccountsStatus({ ...read, ackSeq: null })).toMatchObject({ state: 'behind', pending: null })
  })
  it('does not judge the seq where the ack is not known (the giver)', () => {
    expect(givenAccountsStatus(read).state).toBe('in-step')
  })
  it('says off, failed, unsent and paused', () => {
    expect(givenAccountsStatus({ ...read, stopped: true, error: 'x' }).state).toBe('off')
    expect(givenAccountsStatus({ ...read, error: 'box down' })).toMatchObject({ state: 'failed', detail: 'box down' })
    expect(givenAccountsStatus({ ...read, unsent: true }).state).toBe('behind')
    expect(givenAccountsStatus({ ...read, ackSeq: 5, paused: true })).toMatchObject({ state: 'behind', detail: 'Paused: its lease ran out' })
  })
})

describe('bindingsStatus', () => {
  it("reads each active or stopped binding's letters against its ack", () => {
    const out = bindingsStatus([
      { envId: 'a', state: 'active', seq: 4, ack: { seq: 4, at: 7 } },
      { envId: 'b', state: 'active', seq: 4, ack: { seq: 2, at: 7 } },
      { envId: 'c', state: 'stopped', seq: 4, ack: null },
      { envId: 'd', state: 'pending', seq: null, ack: null },
      { envId: 'e', state: 'active', seq: 1, ack: { seq: 1, at: 7, paused: true } }
    ])
    expect(out.map((r) => `${r.host}:${r.state}`)).toEqual(['a:in-step', 'b:behind', 'c:off', 'e:behind'])
  })
})

describe('foldRecords', () => {
  it('keeps the worst record of a computer and kind', () => {
    const out = foldRecords([rec(), rec({ state: 'behind' }), rec({ kind: 'harness', state: 'off' }), rec({ kind: 'harness', state: 'failed' })])
    expect(out.map((r) => `${r.kind}:${r.state}`)).toEqual(['memory:behind', 'harness:off'])
  })
})

describe('syncAnswer', () => {
  it('lists every computer in his order, each with the records any keeper holds for it', () => {
    const box = entry('box', [rec({ kind: 'accounts', host: 'pc', state: 'behind', pending: 1 })], { own: true })
    const giver = entry('giver', [rec({ host: 'giver', kind: 'harness' }), rec({ kind: 'accounts', host: 'pc' })])
    const pc = entry('pc', [])
    const answer = syncAnswer({ hosts: [box, giver, pc], order: ['giver', 'pc'] })
    expect(answer.computers.map((c) => c.environmentId)).toEqual(['giver', 'pc', 'box'])
    expect(answer.computers[1].records).toEqual([expect.objectContaining({ kind: 'accounts', state: 'behind', pending: 1 })])
    expect(answer.computers[2]).toMatchObject({ own: true, records: [] })
  })

  it('reads offline where the keeper or the computer is down, but an off leg stays off', () => {
    const mac = entry('mac', [rec({ kind: 'memory' }), rec({ kind: 'harness', state: 'off' })], { link: 'down' })
    const giver = entry('giver', [rec({ kind: 'accounts', host: 'pc' })])
    const pc = entry('pc', [], { link: 'down' })
    const answer = syncAnswer({ hosts: [mac, giver, pc], order: [] })
    expect(answer.computers[0].records.map((r) => `${r.kind}:${r.state}`)).toEqual(['harness:off', 'memory:offline'])
    expect(answer.computers[2].records[0].state).toBe('offline')
  })

  it('orders records by kind and drops one that does not read', () => {
    const mac = entry('mac', [])
    mac.facts = { sync: { at: 1, records: [rec({ kind: 'projects' }), { kind: 'memory', host: 'mac', state: 'new-state' }, rec({ kind: 'harness' })] } }
    expect(syncAnswer({ hosts: [mac], order: [] }).computers[0].records.map((r) => r.kind)).toEqual(['harness', 'projects'])
  })

  it("orders L1b's kinds among the rest and names each in his words, a kind it does not know after them as it came", () => {
    const mac = entry('mac', [])
    mac.facts = { sync: { at: 1, records: ['later', 'code', 'away', 'links', 'projects', 'rules', 'addons', 'skills', 'accounts'].map((kind) => rec({ kind })) } }
    const kinds = syncAnswer({ hosts: [mac], order: [] }).computers[0].records.map((r) => r.kind)
    expect(kinds).toEqual(['accounts', 'skills', 'addons', 'rules', 'projects', 'links', 'away', 'code', 'later'])
    expect(kinds.map(syncKindWords)).toEqual(['Accounts', 'Skills', 'Add-ons', 'Rules and defaults', 'Project settings', 'Linked projects', 'Away', 'Code updates', 'Later'])
  })
})

describe('the sync part in host facts', () => {
  it('rides HostFacts as a part a reader keeps', () => {
    const facts = HostFactsSchema.parse({ sync: { at: 3, records: [rec()] } })
    expect(recordsOf({ facts })).toEqual([rec()])
  })
})

describe('keepersFor', () => {
  it('names each computer that keeps a matching record', () => {
    const hosts = [entry('giver', [rec({ host: 'giver' }), rec({ kind: 'accounts', host: 'pc' })]), entry('box', [rec({ kind: 'accounts', host: 'pc' })]), entry('mac', [rec()])]
    expect(keepersFor(hosts, { host: 'pc' })).toEqual(['giver', 'box'])
    expect(keepersFor(hosts, { kind: 'memory' })).toEqual(['giver', 'mac'])
    expect(keepersFor(hosts, {})).toEqual(['giver', 'box', 'mac'])
  })
})
