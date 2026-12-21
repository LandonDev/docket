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

  it('a publish held before it ran tells those that joined it to take the lock again, not that it failed', async () => {
    const lock = new PublishLock()
    const a = lock.enter('1.0.537', 'm')
    const joined = lock.enter('1.0.537', 'n')
    if (a.joined || !joined.joined) throw new Error('shape')
    a.leave()
    expect((await joined.joined).status).toBe('retry')
    // The one that retakes it is first now.
    const again = lock.enter('1.0.537', 'n')
    if (again.joined) throw new Error('joined')
    expect(again.behind).toBeNull()
  })

  it('keeps its order when one in the middle leaves early: the third still waits for the first', async () => {
    const lock = new PublishLock()
    const first = lock.enter('1.0.537', 'm')
    const middle = lock.enter('1.0.538', 'n')
    const third = lock.enter('1.0.539', 'o')
    if (first.joined || middle.joined || third.joined) throw new Error('joined')
    let started = false
    void third.turn.then(() => (started = true))
    middle.leave()
    await new Promise((r) => setTimeout(r, 5))
    expect(started).toBe(false)
    first.leave()
    await third.turn
    expect(started).toBe(true)
  })

  it('names the newest later version in line', () => {
    const lock = new PublishLock()
    lock.enter('1.0.537', 'm')
    expect(lock.newerThan('1.0.537')).toBeNull()
    lock.enter('1.0.539', 'n')
    lock.enter('1.0.538', 'o')
    expect(lock.newerThan('1.0.537')).toBe('1.0.539')
    expect(lock.newerThan('1.0.539')).toBeNull()
  })

  it('a publish whose Mac half is live frees the line for the next version, and is still joined by its own', async () => {
    const lock = new PublishLock()
    const first = lock.enter('1.0.544', 'm')
    const next = lock.enter('1.0.545', 'n')
    if (first.joined || next.joined) throw new Error('joined')
    expect(next.behind).toEqual({ version: '1.0.544', by: 'm' })
    let started = false
    void next.turn.then(() => (started = true))
    await new Promise((r) => setTimeout(r, 5))
    expect(started).toBe(false)
    // v544 is live for the Mac; its step still waits for the Windows files, up to an hour.
    first.free()
    await next.turn
    expect(started).toBe(true)
    // Another master publishing v544 still joins it, and takes its whole result when it ends.
    const joiner = lock.enter('1.0.544', 'o')
    expect(joiner.joined).toBeDefined()
    first.settle({ status: 'passed', detail: 'v1.0.544 published in 6m02s; Windows files added from this host in 4m10s', text: '' })
    expect(await joiner.joined).toMatchObject({ status: 'passed', detail: expect.stringContaining('Windows files added') })
    // A version that enters now is behind v545 alone: the freed one holds nobody back.
    const third = lock.enter('1.0.546', 'p')
    if (third.joined) throw new Error('joined')
    expect(third.behind).toEqual({ version: '1.0.545', by: 'n' })
    first.leave()
    expect(lock.versions).toEqual(['1.0.545', '1.0.546'])
  })
})
