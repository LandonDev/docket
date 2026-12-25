import { describe, expect, it } from 'vitest'
import { PEER_WAKE_AGAIN_MS, PEER_WAKE_END_MS, PEER_WAKE_QUIET_MS, PEER_WAKE_STEP_MS, peerWakeLine, wakePeer, type WakingPeer } from './peerWake'

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/** Awake time by hand, and one peer link over it: `pongAt` is when the old socket answers the ping, never when it is gone. */
function world(o: { pongAt?: number; ticketMs?: number; blockedUntil?: number; dialMs?: number } = {}) {
  let t = 0
  let asleep = 0
  let timers: { at: number; fn: () => void }[] = []
  const at = (ms: number, fn: () => void): void => void timers.push({ at: t + ms, fn })
  const clock = { now: () => t + asleep, wait: (ms: number) => new Promise<void>((resolve) => at(ms, resolve)) }
  const advance = async (ms: number): Promise<void> => {
    const end = t + ms
    await flush()
    for (;;) {
      const due = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0]
      if (!due) break
      timers = timers.filter((x) => x !== due)
      t = Math.max(t, due.at)
      due.fn()
      await flush()
    }
    t = end
    await flush()
  }
  const w = { socket: { n: 1 } as object | null, heard: 0, pings: 0, tickets: [] as number[], drops: [] as number[], dials: 0, wake: 0, down: false, refuse: false }
  const redial = (): void => at(o.dialMs ?? 500, () => (w.socket = { n: 2 }))
  const peer = (): WakingPeer => {
    const mine = ++w.wake
    return {
      current: () => mine === w.wake,
      socket: () => w.socket,
      heard: () => w.heard,
      ping: () => {
        w.pings++
        if (o.pongAt !== undefined) at(o.pongAt, () => w.heard++)
      },
      reach: async () => {
        w.tickets.push(t)
        if (w.refuse) throw new Error('unauthorized')
        await clock.wait(Math.max(o.ticketMs ?? 300, (o.blockedUntil ?? 0) - t))
        if (w.down) throw new Error('no network')
      },
      refused: (err) => String(err).includes('unauthorized'),
      drop: () => {
        w.drops.push(t)
        w.socket = null
        redial()
      },
      dial: () => {
        w.dials++
        redial()
      }
    }
  }
  const run = async (ms: number, step = 0) => {
    let end: unknown = null
    void wakePeer(peer(), step, clock).then((e) => (end = e))
    await advance(ms)
    return end
  }
  return { w, clock, advance, run, peer, sleep: (ms: number) => (asleep += ms), stall: async (ms: number) => { t += ms; await advance(0) } }
}

describe('wakePeer', () => {
  it('a link that answers its ping is left alone: no ticket, no close', async () => {
    const h = world({ pongAt: 60 })
    expect(await h.run(5_000)).toMatchObject({ as: 'alive' })
    expect([h.w.pings, h.w.tickets, h.w.drops]).toEqual([1, [], []])
  })

  it('a socket that is gone ends once the host answers elsewhere: 1.6 s where the pings alone took 45 to 60 s', async () => {
    const h = world()
    expect(await h.run(10_000)).toEqual({ as: 'redialled', ms: 2_100 })
    expect(h.w.tickets).toEqual([PEER_WAKE_QUIET_MS])
    expect(h.w.drops).toEqual([PEER_WAKE_QUIET_MS + 300 + 300])
  })

  it('a host blocked for 2 s, 300 ms away, keeps its socket whichever answer lands first', async () => {
    for (const pongAt of [2_250, 2_300, 2_500]) {
      const h = world({ pongAt, ticketMs: 300, blockedUntil: 2_300 })
      expect(await h.run(10_000)).toMatchObject({ as: 'alive' })
      expect(h.w.drops).toEqual([])
      expect(h.w.tickets).toHaveLength(1)
    }
  })

  it('this process held up for 5 s is no silence', async () => {
    const h = world()
    const end = wakePeer(h.peer(), 0, h.clock)
    await flush()
    await h.stall(5_000)
    expect(h.w.tickets).toEqual([])
    h.w.heard++
    await h.advance(1_000)
    expect(await end).toMatchObject({ as: 'alive' })
    expect(h.w.drops).toEqual([])
  })

  it('with no network yet nothing is ended; the host is asked again until it answers', async () => {
    const h = world()
    h.w.down = true
    void h.run(0)
    await h.advance(4_000)
    expect(h.w.drops).toEqual([])
    h.w.down = false
    await h.advance(PEER_WAKE_AGAIN_MS + 1_000)
    expect(h.w.drops).toHaveLength(1)
    const never = world()
    never.w.down = true
    expect(await never.run(PEER_WAKE_END_MS + 5_000)).toMatchObject({ as: 'none' })
    expect(never.w.drops).toEqual([])
  })

  it('five links ask for their tickets one by one', async () => {
    const h = world()
    const firsts: number[] = []
    for (let step = 0; step < 5; step++) {
      const one = world()
      await one.run(2_000, step)
      firsts.push(one.w.tickets[0])
    }
    expect(firsts).toEqual([0, 1, 2, 3, 4].map((n) => PEER_WAKE_QUIET_MS + n * PEER_WAKE_STEP_MS))
    expect(h.w.pings).toBe(0)
  })

  it('a second sleep hands over to the new wake: one socket is ended, once', async () => {
    const h = world({ ticketMs: 3_000 })
    let first: unknown = null
    void wakePeer(h.peer(), 0, h.clock).then((e) => (first = e))
    await h.advance(2_000)
    h.sleep(3_600_000)
    const second = await h.run(12_000)
    expect(first).toMatchObject({ as: 'none' })
    expect(second).toMatchObject({ as: 'redialled' })
    expect(h.w.drops).toHaveLength(1)
  })

  it('a refused key ends nothing and is not asked again; a link closed during it stops', async () => {
    const h = world()
    h.w.refuse = true
    expect(await h.run(20_000)).toMatchObject({ as: 'refused' })
    expect([h.w.tickets.length, h.w.drops.length]).toEqual([1, 0])
    const closed = world()
    void wakePeer(closed.peer(), 0, closed.clock)
    await closed.advance(1_100)
    closed.w.wake++
    await closed.advance(20_000)
    expect(closed.w.drops).toEqual([])
  })

  it('a link that was down dials now, and one the host closes at the wake is timed to its return', async () => {
    const h = world()
    h.w.socket = null
    expect(await h.run(5_000)).toMatchObject({ as: 'reset', ms: 500 })
    expect([h.w.dials, h.w.pings]).toEqual([1, 0])
    const cut = world()
    const end = wakePeer(cut.peer(), 0, cut.clock)
    await cut.advance(300)
    cut.w.socket = null
    await cut.advance(400)
    cut.w.socket = { n: 2 }
    await cut.advance(500)
    expect(await end).toMatchObject({ as: 'reset' })
    expect(cut.w.drops).toEqual([])
  })

  it('writes ends and times, no names', () => {
    expect(peerWakeLine([{ as: 'alive', ms: 60.4 }, { as: 'redialled', ms: 2_100 }])).toBe('peer-wake link=alive:60,redialled:2100')
  })
})
