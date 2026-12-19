import { describe, expect, it } from 'vitest'
import { PublishLock } from './publishLock'

describe('one publish at a time on a host', () => {
  it('a second publish of the same version joins the first and gets its result', async () => {
    const lock = new PublishLock()
    const first = lock.enter('1.0.537', 'm')
    const second = lock.enter('1.0.537', 'n')
    expect(first.joined).toBeUndefined()
    expect(second.joined).toBeDefined()
    expect(second.joined && second.by).toBe('m')
    if (first.joined) throw new Error('first joined')
    first.settle({ status: 'passed', detail: 'v1.0.537 published in 6m02s', text: 'v1.0.537 published in 6m02s' })
    first.leave()
    expect(await second.joined).toEqual({ status: 'passed', detail: 'v1.0.537 published in 6m02s', text: 'v1.0.537 published in 6m02s' })
    expect(lock.versions).toEqual([])
  })

  it('a publish of another version waits its turn, in the order asked', async () => {
    const lock = new PublishLock()
    const a = lock.enter('1.0.537', 'm')
    const b = lock.enter('1.0.538', 'n')
    if (a.joined || b.joined) throw new Error('joined')
    expect(b.behind).toEqual({ version: '1.0.537', by: 'm' })
    let started = false
    void b.turn.then(() => (started = true))
    await Promise.resolve()
    expect(started).toBe(false)
    a.leave()
    await b.turn
    expect(started).toBe(true)
    expect(lock.versions).toEqual(['1.0.538'])
  })

  it('a publish that leaves with no result tells those that joined it that it did not run', async () => {
    const lock = new PublishLock()
    const a = lock.enter('1.0.537', 'm')
    const joined = lock.enter('1.0.537', 'n')
    if (a.joined || !joined.joined) throw new Error('shape')
    a.leave()
    expect((await joined.joined).status).toBe('failed')
  })
})
