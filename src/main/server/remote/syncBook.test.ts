import { describe, expect, it } from 'vitest'
import type { ServerPush } from '@shared/contract'
import type { HostEntry, HostsAnswer } from '@shared/hostFacts'
import type { SyncStatus } from '@shared/syncStatus'
import { SyncBook, type SyncLeg } from './syncBook'

const rec = (over: Partial<SyncStatus> = {}): SyncStatus => ({ kind: 'memory', host: 'box', state: 'in-step', at: 1, tried: 1, pending: null, detail: null, ...over })
const entry = (environmentId: string, records: SyncStatus[], over: Partial<HostEntry> = {}): HostEntry =>
  ({ environmentId, name: environmentId, link: 'up', since: 0, facts: { sync: { at: 1, records } }, ...over }) as HostEntry

function leg(kind: string, records: SyncStatus[], ran: string[]): SyncLeg {
  return { kind, records: () => records, run: async (host) => void ran.push(`${kind}:${host ?? '*'}`) }
}

function book(opts: { box?: boolean; hosts?: HostEntry[]; legs?: SyncLeg[] } = {}) {
  const ran: string[] = []
  const pushed: [string, ServerPush][] = []
  const boxCalls: [string, unknown][] = []
  let moved = 0
  const hosts: HostsAnswer = { hosts: opts.hosts ?? [], order: [] }
  const b = new SyncBook({
    legs: opts.legs ?? [leg('accounts', [rec({ kind: 'accounts', host: 'pc' })], ran), leg('skills', [rec({ kind: 'skills' })], ran)],
    box: () =>
      opts.box
        ? {
            request: async <T,>(method: string, params?: unknown): Promise<T> => {
              boxCalls.push([method, params])
              if (method === 'sync.status') return { computers: [{ environmentId: 'from-box', name: 'x', link: 'up', records: [] }] } as T
              return {} as T
            }
          }
        : null,
    hosts: () => hosts,
    push: (id, frame) => void pushed.push([id, frame]),
    moved: () => void moved++,
    log: () => {}
  })
  return { b, ran, pushed, boxCalls, moved: () => moved }
}

describe('SyncBook', () => {
  it('runs only the legs here that keep a matching record, with the host they are about', async () => {
    const r = book()
    await r.b.runHere({ host: 'pc' })
    expect(r.ran).toEqual(['accounts:pc'])
    await r.b.runHere({ kind: 'skills' })
    expect(r.ran).toEqual(['accounts:pc', 'skills:*'])
    await r.b.runHere({ kind: 'memory' })
    expect(r.ran).toHaveLength(2)
    expect(r.moved()).toBe(2)
  })

  it("on a computer with a box: its own legs, then the box's sync.now; its status is the box's", async () => {
    const r = book({ box: true })
    const answer = await r.b.now({ kind: 'skills' }, null, () => true)
    expect(r.ran).toEqual(['skills:*'])
    expect(r.boxCalls).toEqual([['sync.now', { kind: 'skills' }], ['sync.status', {}]])
    expect(answer.computers[0].environmentId).toBe('from-box')
    expect(r.pushed).toEqual([])
  })

  it('on the box: asks each other computer up that keeps a match, never the asker or one it may not ask', async () => {
    const hosts = [
      entry('box', [], { own: true }),
      entry('giver', [rec({ kind: 'accounts', host: 'pc' }), rec({ kind: 'harness', host: 'giver' })]),
      entry('mini', [rec({ kind: 'harness', host: 'mini' })]),
      entry('down', [rec({ kind: 'harness', host: 'down' })], { link: 'down' }),
      entry('purdue', [rec({ kind: 'harness', host: 'purdue', state: 'off' })])
    ]
    const r = book({ hosts })
    await r.b.now({ kind: 'harness' }, 'mini', (id) => id !== 'purdue')
    expect(r.pushed).toEqual([['giver', { push: 'sync.now', kind: 'harness' }]])
    const answer = await r.b.now({}, null, () => true)
    expect(r.pushed.map(([id]) => id)).toEqual(['giver', 'giver', 'mini', 'purdue'])
    expect(answer.computers.map((c) => c.environmentId)).toEqual(['box', 'giver', 'mini', 'down', 'purdue'])
  })

  it("answers its own status when the box cannot", async () => {
    const r = book({ hosts: [entry('mac', [rec({ host: 'mac' })], { own: true })] })
    expect((await r.b.status()).computers[0].records).toEqual([rec({ host: 'mac' })])
  })

  it("takes the box's push and runs the legs it names", async () => {
    const r = book()
    expect(r.b.onPeerPush('box', { push: 'sync.now', host: 'pc' })).toBe(true)
    await new Promise((res) => setTimeout(res, 0))
    expect(r.ran).toEqual(['accounts:pc'])
    expect(r.b.onPeerPush('box', { push: 'memory.nudge', from: 'box' })).toBe(false)
  })

  it('folds its records, and a leg that throws keeps none', () => {
    const bad: SyncLeg = { kind: 'x', records: () => { throw new Error('no') }, run: async () => {} }
    const r = book({ legs: [bad, leg('memory', [rec(), rec({ state: 'failed' })], [])] })
    expect(r.b.records()).toEqual([rec({ state: 'failed' })])
  })
})
