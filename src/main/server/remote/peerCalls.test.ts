import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ServerFrame } from '@shared/contract'
import { MacBridgeRequestSchemas, PEER_CHUNK_CHARS, PEER_OFFERS_MAX, type MacBridgePush, type MacCallParams } from '@shared/contract-macbridge'
import { RelayRequestSchemas } from '@shared/contract-relay'
import {
  PEER_CHUNK_WINDOW,
  PeerCalls,
  PeerOfflineError,
  answerLost,
  handlePeerRequest,
  PeerAnswerLost,
  replyOverLink,
  servePeerCall,
  type LinkRequest,
  type PeerCallHandler,
  type PeerSocket
} from './peerCalls'
import { PEER_IDENTITY_PUSH } from './peerCalls'
import { PeerIdentities } from './peerIdentity'

/** Let queued promise callbacks run. */
const settle = (): Promise<void> => new Promise((ok) => setTimeout(ok, 0))

type Call = Extract<MacBridgePush, { push: 'peer.call' }>
const params = { thread: { id: 's1', title: 'T' }, args: { path: '/x' } }

/**
 * An in-process link: the box's PeerCalls on one end, a "Mac" on the other
 * that serves every peer.call push through `handler` and answers through
 * handlePeerRequest, exactly the frames PeerLink.request would carry.
 */
function link(handler: PeerCallHandler, opts: { connection?: number; serve?: boolean } = {}) {
  const calls = new PeerCalls('env_box', () => {})
  const frames: ServerFrame[] = []
  const requests: { method: string; params: unknown }[] = []
  const socket: PeerSocket & { remote: boolean } = {
    connection: opts.connection ?? 1,
    keyId: 'k1',
    remote: true,
    send: (frame) => {
      frames.push(frame)
      if (opts.serve === false || !('push' in frame) || frame.push !== 'peer.call') return
      void servePeerCall(frame as Call, 'env_mac', handler, request)
    }
  }
  const request = async (method: string, p?: unknown): Promise<unknown> => {
    requests.push({ method, params: p })
    return handlePeerRequest(calls, socket, { method, params: p } as Parameters<
      typeof handlePeerRequest
    >[2])
  }
  handlePeerRequest(calls, socket, {
    method: 'peer.register',
    params: { from: 'env_mac', offers: ['mac-bridge'] }
  })
  return { calls, frames, requests, socket, request }
}

afterEach(() => vi.useRealTimers())

describe('PeerCalls', () => {
  it('registers a socket under the Mac id and answers the box id', () => {
    const calls = new PeerCalls('env_box', () => {})
    const socket = { connection: 3, keyId: null, remote: true, send: () => {} }
    expect(
      handlePeerRequest(calls, socket, {
        method: 'peer.register',
        params: { from: 'env_mac', offers: ['mac-bridge'] }
      })
    ).toEqual({ environmentId: 'env_box' })
    expect(calls.online('env_mac', 'mac-bridge')).toBe(true)
    expect(calls.online('env_mac', 'other')).toBe(false)
    expect(calls.registeredIds('mac-bridge')).toEqual(['env_mac'])
  })

  it('a call the fence refuses (a managed computer, devices/managedFence.ts) is never sent', async () => {
    const { calls, frames } = link(async () => 'ran')
    calls.setCallFence((envId, method) => (envId === 'env_mac' && method === 'mac.run' ? 'refused: managed' : null))
    await expect(calls.call('env_mac', 'mac.run', { thread: { id: 't', title: 't' }, args: {} } as never, 1_000)).rejects.toThrow('refused: managed')
    expect(frames.filter((f) => 'push' in f && f.push === 'peer.call')).toEqual([])
    await expect(calls.call('env_mac', 'mac.readFile', { thread: { id: 't', title: 't' }, args: {} } as never, 1_000)).resolves.toBe('ran')
  })

  it('a registered socket names its environment and its key, and takes one frame by environment id', () => {
    const calls = new PeerCalls('env_box', () => {})
    const frames: unknown[] = []
    const socket = { connection: 4, keyId: 'k1', keyName: 'Landon Mac', remote: true, send: (f: unknown) => void frames.push(f) }
    handlePeerRequest(calls, socket, { method: 'peer.register', params: { from: 'env_mac', offers: ['threads'] } })
    expect(calls.environmentOf(4)).toBe('env_mac')
    expect(calls.environmentOf(5)).toBeNull()
    expect(calls.nameOf('env_mac')).toBe('Landon Mac')
    expect(calls.nameOf('env_other')).toBeNull()
    expect(calls.push('env_mac', { push: 'release-available', from: 'env_box', version: '1' })).toBe(true)
    expect(frames).toHaveLength(1)
    expect(calls.push('env_other', { push: 'release-available', from: 'env_box', version: '1' })).toBe(false)
    calls.drop(4)
    expect(calls.environmentOf(4)).toBeNull()
  })

  it('notify sends one frame down every registered socket and nothing to a dropped one', () => {
    const calls = new PeerCalls('env_box', () => {})
    const got: Record<string, ServerFrame[]> = { a: [], b: [] }
    handlePeerRequest(calls, { connection: 1, keyId: null, remote: true, send: (f) => got.a.push(f) }, { method: 'peer.register', params: { from: 'env_a', offers: [] } })
    handlePeerRequest(calls, { connection: 2, keyId: null, remote: true, send: (f) => got.b.push(f) }, { method: 'peer.register', params: { from: 'env_b', offers: [] } })
    calls.drop(2)
    calls.notify({ push: 'memory.nudge', from: 'env_box' })
    expect(got.a).toEqual([{ push: 'memory.nudge', from: 'env_box' }])
    expect(got.b).toEqual([])
  })

  it('keeps what a peer said of itself, hears every frame as life, and tells a drop', () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000)
    const calls = new PeerCalls('env_box', () => {})
    const dropped: string[] = []
    calls.onDrop((id, offers) => dropped.push(`${id}:${[...offers].join(',')}`))
    const socket = { connection: 7, keyId: 'k', remote: true, send: () => {} }
    expect(calls.info('env_mac')).toBeNull()
    const presence = { screen: 'unlocked', power: 'awake', at: 900 } as const
    const build = { release: 300, version: '1.0.300', sha: 'abc', platform: 'darwin' }
    handlePeerRequest(calls, socket, { method: 'peer.register', params: { from: 'env_mac', offers: ['relay'], name: 'Studio', build, presence, hardware: 'stamp_a' } })
    expect(calls.info('env_mac')).toEqual({ name: 'Studio', hardware: 'stamp_a', build, presence, at: 1_000, lastSeenAt: 1_000 })
    vi.setSystemTime(2_000)
    calls.touch(7)
    expect(calls.info('env_mac')?.lastSeenAt).toBe(2_000)
    calls.touch(8)
    expect(calls.info('env_mac')?.lastSeenAt).toBe(2_000)
    vi.setSystemTime(3_000)
    calls.touch(7, { screen: 'locked', power: 'awake', at: 2_900 })
    expect(calls.info('env_mac')).toMatchObject({ lastSeenAt: 3_000, presence: { screen: 'locked' } })
    // a rename on that computer rides its presence
    calls.touch(7, { screen: 'locked', power: 'awake', at: 2_950, name: 'Mac Studio' })
    expect(calls.info('env_mac')?.name).toBe('Mac Studio')
    // a reply, chunk or progress frame on the socket is life too
    vi.setSystemTime(4_000)
    handlePeerRequest(calls, socket, { method: 'peer.progress', params: { callId: 'none', seq: 0, chunk: '' } })
    expect(calls.info('env_mac')?.lastSeenAt).toBe(4_000)
    // an older host says nothing of itself
    handlePeerRequest(calls, { ...socket, connection: 9 }, { method: 'peer.register', params: { from: 'env_old', offers: [] } })
    expect(calls.info('env_old')).toEqual({ name: null, hardware: null, build: null, presence: null, at: 4_000, lastSeenAt: 4_000 })
    calls.drop(7)
    expect(dropped).toEqual(['env_mac:relay'])
    expect(calls.info('env_mac')).toBeNull()
    calls.drop(7)
    expect(dropped).toEqual(['env_mac:relay'])
  })

  it("refuses peer.* from the box's own loopback socket", () => {
    const calls = new PeerCalls('env_box', () => {})
    expect(() =>
      handlePeerRequest(
        calls,
        { connection: 1, keyId: null, remote: false, send: () => {} },
        { method: 'peer.register', params: { from: 'x', offers: [] } }
      )
    ).toThrow(/another host/)
    expect(calls.online('x')).toBe(false)
  })

  it('a call goes out as a push and the reply resolves it', async () => {
    const { calls, frames } = link(async (method, p) => ({
      method,
      path: (p.args as { path: string }).path
    }))
    await expect(calls.call('env_mac', 'mac.readFile', params, 5_000)).resolves.toEqual({
      method: 'mac.readFile',
      path: '/x'
    })
    const push = frames[0] as Call
    expect(push.push).toBe('peer.call')
    expect(push.deadlineMs).toBe(5_000)
    expect((push.params as MacCallParams).thread.id).toBe('s1')
    expect(calls.pendingCount()).toBe(0)
  })

  it('an error on the Mac rejects the call with its message', async () => {
    const { calls } = link(async () => {
      throw new Error('denied at the Mac')
    })
    await expect(calls.call('env_mac', 'mac.run', params, 5_000)).rejects.toThrow(
      'denied at the Mac'
    )
  })

  it('a reply over 2 MiB streams as chunks and is put back together', async () => {
    const big = 'é'.repeat(PEER_CHUNK_CHARS + 1234) + '😀'.repeat(10)
    const { calls, requests } = link(async () => ({ content: big }))
    const result = await calls.call<{ content: string }>('env_mac', 'mac.readFile', params, 10_000)
    expect(result.content).toBe(big)
    const chunks = requests.filter((r) => r.method === 'peer.chunk')
    expect(chunks.length).toBe(2)
    expect(requests.at(-1)).toEqual({
      method: 'peer.reply',
      params: expect.objectContaining({ ok: true, chunks: 2 })
    })
  })

  it('chunks split anywhere (inside a surrogate pair) still rebuild the value', async () => {
    const { calls, frames, request } = link(async () => null, { serve: false })
    const pending = calls.call('env_mac', 'mac.readFile', params, 5_000)
    const callId = (frames[0] as Call).callId
    const value = { s: 'a😀b'.repeat(50), n: [1, 2, 3] }
    await replyOverLink(request, callId, { ok: true, result: value }, 7)
    await expect(pending).resolves.toEqual(value)
  })

  it('sends chunks two at a time, the reply only once every chunk is acknowledged, and the box rebuilds the value', async () => {
    const { calls, frames, request } = link(async () => null, { serve: false })
    const pending = calls.call('env_mac', 'mac.readFile', params, 5_000)
    const callId = (frames[0] as Call).callId
    const value = { s: 'x'.repeat(40) }
    const chunkCount = Math.ceil(JSON.stringify(value).length / 10)
    expect(chunkCount).toBeGreaterThan(3)
    const order: string[] = []
    const acks: (() => void)[] = []
    const held: LinkRequest = (method, p) => {
      if (method !== 'peer.chunk') {
        order.push(method)
        return request(method, p)
      }
      const index = (p as { index: number }).index
      order.push(`send ${index}`)
      return new Promise((resolve) => {
        acks[index] = () => {
          order.push(`ack ${index}`)
          resolve(request(method, p))
        }
      })
    }
    const sending = replyOverLink(held, callId, { ok: true, result: value }, 10)
    await settle()
    // chunk 2 is out before chunk 1's ack; chunk 3 waits for it
    expect(order).toEqual(['send 0', 'send 1'])
    acks[0]()
    await settle()
    expect(order).toEqual(['send 0', 'send 1', 'ack 0', 'send 2'])
    // the acks may come in any order; the reply waits for every one
    for (let i = 1; i < chunkCount; i++) {
      acks[i]()
      await settle()
    }
    await sending
    expect(order.at(-1)).toBe('peer.reply')
    expect(order.filter((o) => o.startsWith('send'))).toHaveLength(chunkCount)
    expect(order.indexOf('peer.reply')).toBeGreaterThan(order.indexOf(`ack ${chunkCount - 1}`))
    await expect(pending).resolves.toEqual(value)
  })

  it('a chunk that fails stops the reply, with no rejection left unhandled', async () => {
    const sent: string[] = []
    const failing: LinkRequest = async (method, p) => {
      sent.push(method === 'peer.chunk' ? `chunk ${(p as { index: number }).index}` : method)
      if (method === 'peer.chunk') throw new Error('link down')
      return { ok: true }
    }
    await expect(replyOverLink(failing, 'c1', { ok: true, result: 'y'.repeat(50) }, 10)).rejects.toThrow('link down')
    expect(sent).not.toContain('peer.reply')
    expect(sent.length).toBeLessThanOrEqual(PEER_CHUNK_WINDOW + 1)
  })

  it('the away mark rides the reply, ok, error and chunked alike, and the call still returns the bare result', async () => {
    const big = 'x'.repeat(PEER_CHUNK_CHARS + 10)
    const { calls, requests } = link(async (method, _p, ctx) => {
      ctx.markAway?.()
      if (method === 'mac.run') throw new Error('ENOENT')
      return method === 'mac.fetchFile' ? { content: big } : { ok: 1 }
    })
    const heard: string[] = []
    await expect(calls.call('env_mac', 'mac.readFile', params, 5_000, { onAway: () => heard.push('read') })).resolves.toEqual({ ok: 1 })
    await expect(calls.call('env_mac', 'mac.run', params, 5_000, { onAway: () => heard.push('run') })).rejects.toThrow('ENOENT')
    const fetched = await calls.call<{ content: string }>('env_mac', 'mac.fetchFile', params, 10_000, { onAway: () => heard.push('fetch') })
    expect(fetched.content).toBe(big)
    expect(heard).toEqual(['read', 'run', 'fetch'])
    expect(requests.filter((r) => r.method === 'peer.reply').every((r) => (r.params as { away?: boolean }).away === true)).toBe(true)
  })

  it('a reply without the mark carries none', async () => {
    const { calls, requests } = link(async () => ({ ok: 1 }))
    const onAway = vi.fn()
    await calls.call('env_mac', 'mac.readFile', params, 5_000, { onAway })
    expect(onAway).not.toHaveBeenCalled()
    expect(requests.find((r) => r.method === 'peer.reply')?.params).not.toHaveProperty('away')
  })

  it('a reply with a chunk missing fails the call instead of parsing half', async () => {
    const { calls, frames, request } = link(async () => null, { serve: false })
    const pending = calls.call('env_mac', 'mac.readFile', params, 5_000)
    const callId = (frames[0] as Call).callId
    await request('peer.chunk', { callId, index: 0, data: '{"a":' })
    await request('peer.reply', { callId, ok: true, chunks: 2 })
    await expect(pending).rejects.toThrow(/incomplete/)
  })

  it('the deadline is per call: a slow answer fails at its own deadline, a later reply is refused', async () => {
    vi.useFakeTimers()
    const { calls, frames, request } = link(async () => null, { serve: false })
    const short = calls.call('env_mac', 'mac.readFile', params, 1_000)
    const long = calls.call('env_mac', 'mac.run', params, 600_000)
    const shortCaught = short.catch((e: Error) => e)
    vi.advanceTimersByTime(1_001)
    // The call was sent and no answer came: its own kind, never a plain refusal — a dispatched Work file change
    // keeps its record under the op id it sent (Sol R16-S1).
    const timedOut = (await shortCaught) as Error
    expect(timedOut).toBeInstanceOf(PeerAnswerLost)
    expect(timedOut.message).toMatch(/did not answer mac.readFile within 1 s/)
    expect(calls.pendingCount()).toBe(1)
    const [first, second] = frames as Call[]
    await expect(
      request('peer.reply', { callId: first.callId, ok: true, result: 1 })
    ).rejects.toThrow(/unknown or expired/)
    await request('peer.reply', { callId: second.callId, ok: true, result: 'ran' })
    await expect(long).resolves.toBe('ran')
  })

  it('only the socket the call went out on may answer it', async () => {
    const { calls, frames } = link(async () => null, { serve: false })
    const pending = calls.call('env_mac', 'mac.readFile', params, 5_000)
    const callId = (frames[0] as Call).callId
    const other = { connection: 99, keyId: 'k2', remote: true, send: () => {} }
    expect(() =>
      handlePeerRequest(calls, other, {
        method: 'peer.reply',
        params: { callId, ok: true, result: 'spoof' }
      })
    ).toThrow(/unknown or expired/)
    expect(() =>
      handlePeerRequest(calls, other, {
        method: 'peer.chunk',
        params: { callId, index: 0, data: 'x' }
      })
    ).toThrow(/unknown or expired/)
    calls.reply(1, { callId, ok: true, result: 'real' })
    await expect(pending).resolves.toBe('real')
  })

  it('no registered socket answers offline; a closed socket fails its calls and unregisters', async () => {
    const calls = new PeerCalls('env_box', () => {})
    await expect(calls.call('env_nobody', 'mac.listDir', params, 5_000)).rejects.toBeInstanceOf(
      PeerOfflineError
    )
    const { calls: c2 } = link(async () => null, { serve: false, connection: 7 })
    const pending = c2.call('env_mac', 'mac.listDir', params, 60_000)
    c2.drop(7)
    // The call was out when the socket closed: still the host gone offline for its old readers, and an answer
    // lost for a Work file change (Sol R17-S1). The host with no socket at dispatch is offline, never lost.
    const dropped = await pending.catch((e: unknown) => e)
    expect(dropped).toBeInstanceOf(PeerOfflineError)
    expect((dropped as Error).message).toMatch(/Mac offline/)
    expect(answerLost(dropped)).toBe(true)
    expect(answerLost(await calls.call('env_nobody', 'mac.listDir', params, 5_000).catch((e: unknown) => e))).toBe(false)
    expect(c2.online('env_mac')).toBe(false)
  })

  it('onRegister hears a peer arriving or returning on a new socket, with its offers, not a re-register on the same one', () => {
    const calls = new PeerCalls('env_box', () => {})
    const heard: string[] = []
    const off = calls.onRegister((id, offers) => heard.push(`${id}:${[...offers].join(',')}`))
    const s1 = { connection: 1, keyId: 'k1', remote: true, send: () => {} }
    handlePeerRequest(calls, s1, { method: 'peer.register', params: { from: 'env_mac', offers: ['mac-bridge'] } })
    handlePeerRequest(calls, s1, { method: 'peer.register', params: { from: 'env_mac', offers: ['mac-bridge'] } })
    calls.drop(1)
    handlePeerRequest(calls, { ...s1, connection: 2 }, { method: 'peer.register', params: { from: 'env_mac', offers: ['mac-bridge', 'x'] } })
    off()
    handlePeerRequest(calls, { ...s1, connection: 3 }, { method: 'peer.register', params: { from: 'env_mac', offers: [] } })
    expect(heard).toEqual(['env_mac:mac-bridge', 'env_mac:mac-bridge,x'])
  })

  it('onOffers hears a changed set of offers on the same socket or a new one, never an equal one; offersOf reads the live set', () => {
    const calls = new PeerCalls('env_box', () => {})
    const heard: string[] = []
    calls.onOffers((id, offers) => heard.push(`${id}:${[...offers].sort().join(',')}`))
    const s1 = { connection: 1, keyId: 'k1', remote: true, send: () => {} }
    const register = (socket: typeof s1, offers: string[]): void => {
      handlePeerRequest(calls, socket, { method: 'peer.register', params: { from: 'env_mac', offers } })
    }
    expect(calls.offersOf('env_mac')).toBeNull()
    register(s1, ['mac-bridge'])
    register(s1, ['mac-bridge'])
    register(s1, ['mac-bridge', 'computer'])
    register({ ...s1, connection: 2 }, ['computer', 'mac-bridge'])
    register({ ...s1, connection: 3 }, ['mac-bridge'])
    expect(heard).toEqual(['env_mac:mac-bridge', 'env_mac:computer,mac-bridge', 'env_mac:mac-bridge'])
    expect([...(calls.offersOf('env_mac') ?? [])]).toEqual(['mac-bridge'])
    calls.drop(3)
    expect(calls.offersOf('env_mac')).toBeNull()
  })

  it('a newer registration takes the id over; the old socket closing leaves it registered', () => {
    const { calls } = link(async () => null, { connection: 1 })
    const newer = { connection: 2, keyId: 'k1', remote: true, send: () => {} }
    handlePeerRequest(calls, newer, {
      method: 'peer.register',
      params: { from: 'env_mac', offers: ['mac-bridge'] }
    })
    calls.drop(1)
    expect(calls.online('env_mac')).toBe(true)
    calls.drop(2)
    expect(calls.online('env_mac')).toBe(false)
  })

  it('an expired reply on the Mac side is logged, never thrown', async () => {
    const lines: string[] = []
    const request = async (): Promise<unknown> => {
      throw new Error('unknown or expired call')
    }
    await servePeerCall(
      { push: 'peer.call', callId: 'c1', method: 'mac.listDir', params, deadlineMs: 1 },
      'env_box',
      async () => 'x',
      request,
      (l) => lines.push(l)
    )
    expect(lines[0]).toMatch(/not taken: unknown or expired/)
  })
})

describe('peer.progress (mac_run streaming)', () => {
  it('frames reach onProgress in seq order, all before the reply settles the call', async () => {
    const got: string[] = []
    const { calls } = link(async (_m, _p, ctx) => {
      for (const line of ['a\n', 'b\n', 'c\n']) ctx.progress?.(line)
      return { done: true }
    })
    const result = await calls.call('env_mac', 'mac.run', params, 5_000, {
      onProgress: (f) => got.push(`${f.seq}:${f.chunk}`)
    })
    expect(result).toEqual({ done: true })
    expect(got).toEqual(['0:a\n', '1:b\n', '2:c\n'])
  })

  it('out-of-order frames wait for the gap; a repeat or an older seq is dropped', async () => {
    const { calls, frames } = link(async () => null, { serve: false })
    const got: number[] = []
    const pending = calls.call('env_mac', 'mac.run', params, 5_000, {
      onProgress: (f) => got.push(f.seq)
    })
    const callId = (frames[0] as Call).callId
    for (const seq of [1, 2, 0, 1, 3]) calls.progress(1, { callId, seq, chunk: `${seq}` })
    expect(got).toEqual([0, 1, 2, 3])
    calls.reply(1, { callId, ok: true, result: 'r' })
    await pending
  })

  it('a frame for an unknown or settled call is ignored, never an error', async () => {
    const { calls, frames, socket } = link(async () => null, { serve: false })
    const got: string[] = []
    expect(
      handlePeerRequest(calls, socket, {
        method: 'peer.progress',
        params: { callId: 'c-nope', seq: 0, chunk: 'x' }
      })
    ).toEqual({ ok: true })
    const pending = calls.call('env_mac', 'mac.run', params, 5_000, {
      onProgress: (f) => got.push(f.chunk)
    })
    const callId = (frames[0] as Call).callId
    calls.reply(1, { callId, ok: true, result: 'r' })
    await pending
    expect(calls.progress(1, { callId, seq: 0, chunk: 'late' })).toEqual({ ok: true })
    expect(got).toEqual([])
  })

  it('only the socket the call went out on may send its progress; the box loopback never', async () => {
    const { calls, frames } = link(async () => null, { serve: false })
    const got: string[] = []
    const pending = calls.call('env_mac', 'mac.run', params, 5_000, {
      onProgress: (f) => got.push(f.chunk)
    })
    const callId = (frames[0] as Call).callId
    const other = { connection: 99, keyId: 'k2', remote: true, send: () => {} }
    expect(() =>
      handlePeerRequest(calls, other, {
        method: 'peer.progress',
        params: { callId, seq: 0, chunk: 'spoof' }
      })
    ).toThrow(/forbidden/)
    const loopback = { connection: 1, keyId: null, remote: false, send: () => {} }
    expect(() =>
      handlePeerRequest(calls, loopback, {
        method: 'peer.progress',
        params: { callId, seq: 0, chunk: 'spoof' }
      })
    ).toThrow(/forbidden/)
    calls.progress(1, { callId, seq: 0, chunk: 'real', skipped: 7 })
    expect(got).toEqual(['real'])
    calls.reply(1, { callId, ok: true, result: 'r' })
    await pending
  })

  it('a call that asked for no progress drops its frames quietly', async () => {
    const { calls } = link(async (_m, _p, ctx) => {
      ctx.progress?.('ignored\n')
      return 'r'
    })
    await expect(calls.call('env_mac', 'mac.readFile', params, 5_000)).resolves.toBe('r')
  })

  it('servePeerCall numbers the frames and sends skipped only when there is some', async () => {
    const requests: { method: string; params: unknown }[] = []
    const request = async (method: string, p?: unknown): Promise<unknown> => {
      requests.push({ method, params: p })
      return { ok: true }
    }
    await servePeerCall(
      { push: 'peer.call', callId: 'c1', method: 'mac.run', params, deadlineMs: 5_000 },
      'env_mac',
      async (_m, _p, ctx) => {
        ctx.progress?.('one\n')
        ctx.progress?.('two\n', 512)
        return 'r'
      },
      request
    )
    expect(requests.map((r) => r.method)).toEqual(['peer.progress', 'peer.progress', 'peer.reply'])
    expect(requests[0].params).toEqual({ callId: 'c1', seq: 0, chunk: 'one\n' })
    expect(requests[1].params).toEqual({ callId: 'c1', seq: 1, chunk: 'two\n', skipped: 512 })
  })
})

describe('host facts on the wire (hostFacts.ts)', () => {
  const schemaOf = <T extends { shape: { method: { value: string } } }>(list: readonly T[], method: string): T => list.find((s) => s.shape.method.value === method)!
  const facts = { threads: { at: 1, running: 3, waiting: 2, cap: 8, free: 5 }, kind: { at: 1, kind: 'own' } }

  it('accepts all 17 offers from a 1.0.529 Mac with computer use on', () => {
    const register = schemaOf(MacBridgeRequestSchemas, 'peer.register')
    const offers = [
      'mac-bridge', 'mac-bridge.forward', 'computer', 'computer-hold', 'computer-keeps', 'computer-code',
      'threads', 'threads.startOnce', 'threads.reach', 'threads.startAgain', 'devices', 'publish',
      'addon-sign-in', 'relay', 'video', 'ports', 'threads.move', 'threads.projectSector'
    ]
    const mac = { from: 'env_mac', offers, bundle: '1.0.529' }
    // The giver sends the same list without a device proof.
    for (const params of [mac, { ...mac, facts, proof: 'signed-challenge' }]) {
      expect(register.parse({ id: '1', method: 'peer.register', params }).params).toEqual(params)
    }
  })

  it('bounds peer.register at PEER_OFFERS_MAX offers of at most 64 characters each', () => {
    const register = schemaOf(MacBridgeRequestSchemas, 'peer.register')
    const accepts = (offers: string[]) =>
      register.safeParse({ id: '1', method: 'peer.register', params: { from: 'env_mac', offers } }).success
    const full = Array.from({ length: PEER_OFFERS_MAX }, (_, i) => String(i).padStart(64, 'x'))
    expect(accepts(full)).toBe(true)
    expect(accepts([...full, 'extra'])).toBe(false)
    expect(accepts(['x'.repeat(65)])).toBe(false)
  })

  it('peer.register and peer.presence carry the facts, a part a later lane adds kept', () => {
    const register = schemaOf(MacBridgeRequestSchemas, 'peer.register').parse({ id: '1', method: 'peer.register', params: { from: 'env_mac', offers: [], facts, hasReleaseCheckout: false } })
    expect(register.params).toMatchObject({ facts, hasReleaseCheckout: false })
    const presence = schemaOf(RelayRequestSchemas, 'peer.presence').parse({
      id: '2',
      method: 'peer.presence',
      params: { from: 'env_mac', presence: { screen: 'unlocked', power: 'awake', at: 1 }, facts: { kind: facts.kind } }
    })
    expect(presence.params).toMatchObject({ facts: { kind: facts.kind } })
  })
})

describe('peer.register and a second machine (peers.identity.enforce)', () => {
  const A = 'a'.repeat(64)
  const B = 'b'.repeat(64)
  const MAC = 'env_mac'

  function box(enforce: boolean) {
    const settings = new Map<string, string>()
    const lines: string[] = []
    const ids = new PeerIdentities({
      getSetting: (key) => settings.get(key) ?? null,
      setSetting: (key, value) => void settings.set(key, value),
      settingsWithPrefix: (prefix) => new Map([...settings].filter(([key]) => key.startsWith(prefix))),
      log: (line) => lines.push(line)
    })
    if (enforce) ids.setEnforcing(true)
    const calls = new PeerCalls('env_box', (line) => lines.push(line))
    calls.setIdentities(ids)
    const socket = (connection: number, alive: boolean | null = null) => {
      const frames: ServerFrame[] = []
      const state = { closed: 0, pinged: 0 }
      const s: PeerSocket = {
        connection,
        keyId: 'k1',
        keyName: 'Landon Mac',
        send: (frame) => void frames.push(frame),
        ...(alive === null ? {} : { alive: async () => (state.pinged++, alive) }),
        close: () => void state.closed++
      }
      return { s, frames, state }
    }
    return { calls, ids, lines, socket, settings }
  }
  const says = (hardware: string | undefined, more: Record<string, unknown> = {}) => ({ from: MAC, offers: ['mac-bridge'], ...(hardware ? { hardware } : {}), model: 'Mac17,11', bundle: '1.0.506', ...more })

  it('off, it lands off: a second machine, a build with no stamp and a second socket all register, at once, and nothing is pinged or closed', () => {
    const { calls, ids, socket } = box(false)
    expect(ids.enforcing()).toBe(false)
    const one = socket(1, true)
    const two = socket(2, true)
    const three = socket(3, true)
    const four = socket(4, true)
    expect(calls.register(one.s, says(A))).toEqual({ environmentId: 'env_box' })
    // another machine: registered, told of the first, as on master
    expect(calls.register(two.s, says(B, { model: 'Mac16,5' }))).toMatchObject({ environmentId: 'env_box', identity: { model: 'Mac17,11' } })
    expect(calls.connectionOf(MAC)).toBe(2)
    // a build that sends no stamp
    expect(calls.register(three.s, says(undefined))).toEqual({ environmentId: 'env_box' })
    expect(calls.connectionOf(MAC)).toBe(3)
    // the same machine on a second socket while the first still answers
    calls.register(one.s, says(A))
    expect(calls.register(four.s, says(A))).toMatchObject({ environmentId: 'env_box' })
    expect(calls.connectionOf(MAC)).toBe(4)
    for (const s of [one, two, three, four]) expect(s.state).toEqual({ closed: 0, pinged: 0 })
  })

  it('on: another machine under a held id is refused with identity-held and the holder\'s name and model; the holder keeps the id and hears of it', () => {
    const { calls, lines, socket } = box(true)
    const one = socket(1, true)
    const two = socket(2, true)
    calls.register(one.s, says(A, { name: 'Fourteen' }))
    expect(() => calls.register(two.s, says(B, { name: 'Sixteen', model: 'Mac16,5' }))).toThrow(
      'identity-held: env_mac is the identity of another computer, "Fourteen" (Mac17,11). This computer needs an identity of its own.'
    )
    expect(calls.connectionOf(MAC)).toBe(1)
    expect(calls.environmentOf(2)).toBeNull()
    expect(one.frames).toEqual([{ push: PEER_IDENTITY_PUSH, from: 'env_box', shared: { name: 'Sixteen', model: 'Mac16,5', at: expect.any(Number) } }])
    expect(one.state.closed).toBe(0)
    expect(lines.some((line) => line.includes('env_mac refused') && line.includes('identity-held'))).toBe(true)
    // the words never say "Mac"
    expect(lines.join('\n')).not.toMatch(/\bMac\b(?!1)/)
  })

  it('on: a registration with no stamp is refused once the id holds one, and is taken while it holds none', () => {
    const { calls, socket } = box(true)
    const old = socket(1)
    expect(calls.register(old.s, says(undefined))).toEqual({ environmentId: 'env_box' })
    const one = socket(2)
    calls.register(one.s, says(A, { name: 'Fourteen' }))
    expect(() => calls.register(socket(3).s, says(undefined))).toThrow(/^identity-held: env_mac is the identity of "Fourteen" \(Mac17,11\), and this computer sent no hardware stamp/)
    expect(calls.connectionOf(MAC)).toBe(2)
  })

  it('on: a stamp marked unverified is taken as the holder\'s when it is the holder\'s, and refused when it is another\'s', () => {
    const { calls, ids, socket } = box(true)
    calls.register(socket(1).s, says(A))
    calls.drop(1)
    expect(calls.register(socket(2).s, says(A, { hardwareUnverified: true }))).toEqual({ environmentId: 'env_box' })
    expect(calls.connectionOf(MAC)).toBe(2)
    expect(() => calls.register(socket(3).s, says(B, { hardwareUnverified: true }))).toThrow(/^identity-held/)
    // an unverified stamp is never kept as a machine
    expect(ids.of(MAC)).toMatchObject({ holder: { stamp: A }, others: [] })
  })

  it('on: a computer that wakes registers on a new socket; its old one, which answers no ping, is closed', async () => {
    const { calls, socket } = box(true)
    const dead = socket(1, false)
    const woke = socket(2, true)
    calls.register(dead.s, says(A))
    const answer = calls.register(woke.s, says(A))
    expect(answer).toBeInstanceOf(Promise)
    // judged only once the ping is answered or not: the old socket holds the id until then
    expect(calls.connectionOf(MAC)).toBe(1)
    await expect(answer).resolves.toEqual({ environmentId: 'env_box' })
    expect(dead.state).toEqual({ closed: 1, pinged: 1 })
    expect(calls.connectionOf(MAC)).toBe(2)
  })

  it('on: an old socket that still answers makes the new one a twin, logged and refused; the first keeps the id', async () => {
    const { calls, lines, socket } = box(true)
    const first = socket(1, true)
    const twin = socket(2, true)
    calls.register(first.s, says(A))
    await expect(calls.register(twin.s, says(A))).rejects.toThrow(/^identity-twin: this computer is already linked as env_mac/)
    expect(calls.connectionOf(MAC)).toBe(1)
    expect(first.state.closed).toBe(0)
    expect(lines).toContain('env_mac refused on a second link (key k1): its first link still answers')
    // the first one gone, the twin is let in
    calls.drop(1)
    expect(calls.register(twin.s, says(A))).toEqual({ environmentId: 'env_box' })
  })

  it('on: the same socket registering again (its offers moved) is never judged, and a socket with no ping to ask counts as dead', async () => {
    const { calls, socket } = box(true)
    const one = socket(1, true)
    calls.register(one.s, says(A))
    expect(calls.register(one.s, says(A, { offers: ['mac-bridge', 'computer'] }))).toEqual({ environmentId: 'env_box' })
    expect(one.state).toEqual({ closed: 0, pinged: 0 })
    const two = socket(2)
    const mute = socket(3)
    calls.drop(1)
    calls.register(mute.s, says(A))
    await expect(calls.register(two.s, says(A))).resolves.toEqual({ environmentId: 'env_box' })
    expect(mute.state.closed).toBe(1)
  })

  it('on: a second registration sent while the first is judged waits for it, and a socket that closed under the ping registers nothing', async () => {
    const { calls, socket } = box(true)
    let answerPing: (alive: boolean) => void = () => {}
    const old = socket(1)
    old.s.alive = () => new Promise<boolean>((done) => (answerPing = done))
    calls.register(old.s, says(A))
    const fresh = socket(2)
    const first = calls.register(fresh.s, says(A))
    const second = calls.register(fresh.s, says(A, { offers: [] }))
    answerPing(false)
    await expect(first).resolves.toEqual({ environmentId: 'env_box' })
    await expect(second).resolves.toEqual({ environmentId: 'env_box' })
    expect(calls.offersOf(MAC)?.size).toBe(0)

    const gone = socket(3)
    fresh.s.alive = () => new Promise<boolean>((done) => (answerPing = done))
    const late = calls.register(gone.s, says(A))
    calls.drop(3)
    answerPing(false)
    await expect(late).rejects.toThrow('the link closed before it registered')
    expect(calls.connectionOf(MAC)).toBe(2)
  })

  it('on: the socket of another machine that registered before the switch is closed when the holder registers', () => {
    const { calls, ids, socket } = box(false)
    const holder = socket(1, true)
    const copy = socket(2, true)
    calls.register(holder.s, says(A))
    calls.register(copy.s, says(B))
    ids.setEnforcing(true)
    expect(calls.register(holder.s, says(A))).toMatchObject({ environmentId: 'env_box' })
    expect(copy.state.closed).toBe(1)
    expect(calls.connectionOf(MAC)).toBe(1)
  })

  it('identity.clear is the way out: a build with no stamp is refused, and let back in once the stamp is cleared', () => {
    const { calls, ids, lines, socket } = box(true)
    calls.register(socket(1).s, says(A, { name: 'Fourteen' }))
    calls.drop(1)
    const fallback = socket(2)
    expect(() => calls.register(fallback.s, says(undefined))).toThrow(/^identity-held/)
    expect(ids.clear(MAC)).toMatchObject({ environmentId: MAC, holder: { stamp: A } })
    expect(ids.of(MAC)).toBeNull()
    expect(lines).toContain('the stamp held for env_mac is cleared (was "Fourteen" (Mac17,11))')
    expect(calls.register(fallback.s, says(undefined))).toEqual({ environmentId: 'env_box' })
    // nothing held: clearing again says so
    expect(ids.clear(MAC)).toBeNull()
    // and the next machine with a stamp holds the id
    calls.register(socket(3).s, says(B, { name: 'Sixteen', model: 'Mac16,5' }))
    expect(ids.of(MAC)?.holder).toMatchObject({ stamp: B })
  })
})
