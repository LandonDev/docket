import { describe, expect, it } from 'vitest'
import { batchByRoot, batchChildIds, runSessionBatch, SESSION_BATCH_WIDTH } from './sessionBatch'

const identity = (id: string) => id

describe('batchByRoot', () => {
  it('keeps an id the registry cannot place', () => {
    const rootOf = (id: string) => {
      if (id === 'gone') throw new Error('no session gone')
      return id
    }
    expect([...batchByRoot(['gone', 'a'], rootOf).keys()]).toEqual(['gone', 'a'])
  })
})

describe('runSessionBatch', () => {
  it('hands each root the ids given under it, each once', async () => {
    const rootOf = (id: string) => (id.includes('/') ? id.split('/')[0] : id)
    const seen: [string, readonly string[]][] = []
    const result = await runSessionBatch('continueLimit', ['a/kid1', 'b', 'a/kid2', 'a/kid1', 'a'], {
      rootOf,
      run: async (_action, rootId, given) => void seen.push([rootId, given])
    })
    expect(seen).toEqual([
      ['a', ['a/kid1', 'a/kid2', 'a']],
      ['b', ['b']]
    ])
    expect(result.attempted).toEqual(['a', 'b'])
  })

  it('runs at most four calls at once and reports each id', async () => {
    let inFlight = 0
    let peak = 0
    const started: string[] = []
    const run = async (_action: string, id: string) => {
      started.push(id)
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight--
      if (id === 's3') throw new Error('harness not responding')
    }
    const ids = Array.from({ length: 10 }, (_, i) => `s${i}`)
    const result = await runSessionBatch('pause', ids, { rootOf: identity, run })
    expect(peak).toBe(SESSION_BATCH_WIDTH)
    expect(started).toEqual(ids)
    expect(result.attempted).toEqual(ids)
    expect(result.succeeded).toEqual(ids.filter((id) => id !== 's3'))
    expect(result.failed).toEqual([{ sessionId: 's3', error: 'harness not responding' }])
  })

  it('reports a non-Error rejection as text', async () => {
    const result = await runSessionBatch('resume', ['a'], {
      rootOf: identity,
      run: async () => {
        throw 'nope'
      }
    })
    expect(result.failed).toEqual([{ sessionId: 'a', error: 'nope' }])
  })
})

describe('batchChildIds', () => {
  it("names a master's unarchived root threads oldest first, never a subagent, an archived one or the master itself", () => {
    const rows = [
      { id: 'm', parentId: null, masterId: null, archived: false, createdAt: 1 },
      { id: 'b', parentId: null, masterId: 'm', archived: false, createdAt: 3 },
      { id: 'a', parentId: null, masterId: 'm', archived: false, createdAt: 2 },
      { id: 'sub', parentId: 'a', masterId: 'm', archived: false, createdAt: 4 },
      { id: 'gone', parentId: null, masterId: 'm', archived: true, createdAt: 5 },
      { id: 'other', parentId: null, masterId: 'n', archived: false, createdAt: 6 },
      { id: 'self', parentId: null, masterId: 'self', archived: false, createdAt: 7 }
    ]
    expect(batchChildIds(rows, 'm')).toEqual(['a', 'b'])
    expect(batchChildIds(rows, 'self')).toEqual([])
    expect(batchChildIds(rows, 'x')).toEqual([])
  })
})
