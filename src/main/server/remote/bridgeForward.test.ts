import { describe, expect, it } from 'vitest'
import type { HostKind } from '@shared/computerKind'
import { MAC_BRIDGE_OFFER } from '@shared/contract-macbridge'
import { BRIDGE_FORWARD_FEATURE, BRIDGE_FORWARD_OFFER } from '@shared/forwarding'
import { BridgeForwardRelay, BridgeReach, carriedCallId } from './bridgeForward'
import type { RelayRow } from './hostLinks'
import type { PeerCalls } from './peerCalls'

const BOX = 'env_box'
const GIVER = 'env_giver'
const MINI = 'env_mini'
const PC = 'env_pc'
const PURDUE = 'env_purdue'
const OLD = 'env_old'

const KINDS: Record<string, HostKind> = { [GIVER]: 'giver', [MINI]: 'own', [PC]: 'given', [PURDUE]: 'managed', [OLD]: 'own' }

/** The box: his computers registered on it, each with its offers; the calls it sends down, answered by `answer`. */
function box(answer: (target: string, method: string, params: unknown) => unknown = () => ({ ok: true }), away = false) {
  const sent: { target: string; method: string; params: Record<string, unknown>; deadline: number; callId?: string }[] = []
  const offers: Record<string, string[]> = {
    [GIVER]: [MAC_BRIDGE_OFFER, BRIDGE_FORWARD_OFFER],
    [MINI]: [MAC_BRIDGE_OFFER, BRIDGE_FORWARD_OFFER],
    [PC]: [MAC_BRIDGE_OFFER, BRIDGE_FORWARD_OFFER],
    [PURDUE]: [MAC_BRIDGE_OFFER, BRIDGE_FORWARD_OFFER],
    [OLD]: [MAC_BRIDGE_OFFER]
  }
  const relay = new BridgeForwardRelay({
    environmentId: BOX,
    kindOf: (id) => KINDS[id] ?? null,
    calls: {
      online: (id: string, offer?: string) => !!offers[id] && (offer === undefined || offers[id].includes(offer)),
      call: (async (target: string, method: string, params: Record<string, unknown>, deadline: number, opts: { callId?: string; onAway?: () => void } = {}) => {
        sent.push({ target, method, params, deadline, ...(opts.callId ? { callId: opts.callId } : {}) })
        if (away) opts.onAway?.()
        return answer(target, method, params)
      }) as unknown as PeerCalls['call']
    },
    log: () => {}
  })
  return { relay, sent }
}

const thread = { id: 't1', title: 'mini thread', permission: 'safe' }
const fwd = (target: string, method = 'mac.run', extra: Record<string, unknown> = {}) => ({ target, method, params: { thread, args: { argv: ['ls'] } }, ...extra })

describe('BridgeForwardRelay (the box, lane N3)', () => {
  it('carries an own computer\'s bridge call to another, naming the asker; the target judges it', async () => {
    const b = box(() => ({ exitCode: 0 }))
    expect(await b.relay.forward(GIVER, fwd(MINI, 'mac.run', { callId: 'c1', deadlineMs: 60_000 }))).toEqual({ result: { exitCode: 0 } })
    expect(b.sent).toEqual([
      { target: MINI, method: 'mac.run', params: { thread, args: { argv: ['ls'] }, forwarded: { environmentId: GIVER, kind: 'giver' } }, deadline: 60_000, callId: carriedCallId(GIVER, 'c1') }
    ])
    // The giver as a target: the box lets it through and the giver judges its own switch.
    await expect(b.relay.forward(MINI, fwd(GIVER))).resolves.toBeTruthy()
  })

  it('says when the target allowed it because its person is away', async () => {
    const b = box(() => ({ ok: 1 }), true)
    expect(await b.relay.forward(MINI, fwd(GIVER))).toEqual({ result: { ok: 1 }, away: true })
  })

  it('refuses a given, managed or unknown asker, and a given or managed target', async () => {
    const b = box()
    await expect(b.relay.forward(PC, fwd(MINI))).rejects.toThrow(/only his own computers run commands/)
    await expect(b.relay.forward(PURDUE, fwd(MINI))).rejects.toThrow(/only his own computers run commands/)
    await expect(b.relay.forward('env_stranger', fwd(MINI))).rejects.toThrow(/does not know this computer/)
    await expect(b.relay.forward(GIVER, fwd(PURDUE))).rejects.toThrow(/a managed computer takes no commands/)
    await expect(b.relay.forward(MINI, fwd(PC))).rejects.toThrow(/a given computer takes no commands/)
    expect(b.sent).toEqual([])
  })

  it('refuses the asker itself, the box, a second hop, a call it does not carry, a call naming no thread and a staged write', async () => {
    const b = box()
    await expect(b.relay.forward(MINI, fwd(MINI))).rejects.toThrow(/runs its own commands itself/)
    await expect(b.relay.forward(MINI, fwd(BOX))).rejects.toThrow(/not through itself/)
    await expect(b.relay.forward(BOX, fwd(MINI))).rejects.toThrow(/the box reaches each computer on its own link/)
    await expect(b.relay.forward(MINI, { target: GIVER, method: 'mac.cancel', params: { thread, args: { reason: 'paused' } } })).rejects.toThrow(/callIds/)
    await expect(b.relay.forward(MINI, { target: GIVER, method: 'mac.run', params: { thread, args: {}, forwarded: { environmentId: PC, kind: 'own' } } })).rejects.toThrow(/goes no further/)
    for (const method of ['mac.computer', 'peer.pull', 'thread.start', 'macBridge.decide'])
      await expect(b.relay.forward(MINI, fwd(GIVER, method))).rejects.toThrow(/not carried through the box/)
    await expect(b.relay.forward(MINI, { target: GIVER, method: 'mac.run', params: { args: {} } })).rejects.toThrow(/names no thread/)
    await expect(b.relay.forward(MINI, { target: GIVER, method: 'mac.writeFile', params: { thread, args: { path: '/x', staged: { id: 's', chunks: 2 } } } })).rejects.toThrow(/in one piece/)
    expect(b.sent).toEqual([])
  })

  it('carries one only to a target that judges by the asker: an older app, or one away, is refused', async () => {
    const b = box()
    await expect(b.relay.forward(MINI, fwd(OLD))).rejects.toThrow(/an older app there/)
    KINDS.env_gone = 'own'
    await expect(b.relay.forward(MINI, fwd('env_gone'))).rejects.toThrow(/^host offline: env_gone/)
    expect(b.sent).toEqual([])
  })

  it('a cancel names the asker\'s own call ids, so it reaches only that asker\'s calls', async () => {
    const b = box(() => ({ cancelled: 1, jobsEnded: 0 }))
    await b.relay.forward(MINI, { target: GIVER, method: 'mac.cancel', params: { thread, args: { callIds: ['c1', 'c2'], reason: 'paused' } } })
    expect(b.sent[0].params.args).toEqual({ callIds: [carriedCallId(MINI, 'c1'), carriedCallId(MINI, 'c2')], reason: 'paused' })
    expect(carriedCallId(MINI, 'c1')).not.toBe(carriedCallId(GIVER, 'c1'))
  })

  it('a held list carries the asker\'s own hold ids under its names, so its rows never shadow another\'s', async () => {
    const b = box(() => ({ listed: 1 }))
    await b.relay.forward(MINI, { target: GIVER, method: 'mac.held', params: { thread, args: { held: [{ id: 'h1', method: 'mac.run', since: 1 }] } } })
    expect(b.sent[0].params.args).toEqual({ held: [{ id: carriedCallId(MINI, 'h1'), method: 'mac.run', since: 1 }] })
  })
})

/** A computer's side: its own registered peers, its link to the box and the box's list. */
function reach(o: { rows?: RelayRow[]; maySend?: boolean; boxUp?: boolean; answer?: (params: Record<string, unknown>) => Promise<unknown> } = {}) {
  const requests: { method: string; params: Record<string, unknown>; timeoutMs?: number }[] = []
  const peerSent: string[] = []
  const peer = {
    online: (id: string) => id === 'env_registered',
    homeOf: () => null,
    registeredIds: () => ['env_registered'],
    connectionOf: (id: string) => (id === 'env_registered' ? 1 : null),
    call: (async (id: string, method: string) => (peerSent.push(`${id} ${method}`), { direct: true })) as unknown as PeerCalls['call'],
    cancel: () => false
  } as unknown as PeerCalls
  const rows: RelayRow[] = o.rows ?? [
    { environmentId: 'env_self', link: 'up', kind: 'own', features: [BRIDGE_FORWARD_FEATURE] },
    { environmentId: BOX, link: 'up', features: [BRIDGE_FORWARD_FEATURE] },
    { environmentId: GIVER, name: 'MacBook Pro', link: 'up', kind: 'giver', features: [BRIDGE_FORWARD_FEATURE] },
    { environmentId: MINI, name: 'Mac mini', link: 'up', kind: 'own', features: [BRIDGE_FORWARD_FEATURE] },
    { environmentId: 'env_down', link: 'down', kind: 'own', features: [BRIDGE_FORWARD_FEATURE] },
    { environmentId: PC, link: 'up', kind: 'given', features: [BRIDGE_FORWARD_FEATURE] },
    { environmentId: OLD, link: 'up', kind: 'own', features: ['threads.forward'] },
    { environmentId: 'env_registered', link: 'up', kind: 'own', features: [BRIDGE_FORWARD_FEATURE] }
  ]
  const r = new BridgeReach({
    peer,
    self: 'env_self',
    maySend: () => o.maySend ?? true,
    box: () =>
      o.boxUp === false
        ? null
        : {
            id: BOX,
            request: async (method, params, opts) => {
              requests.push({ method, params: params as Record<string, unknown>, ...(opts?.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}) })
              return o.answer ? o.answer(params as Record<string, unknown>) : { result: { exitCode: 0 } }
            }
          },
    listed: (b) => (b === BOX ? rows : [])
  })
  return { r, requests, peerSent }
}

describe('BridgeReach (the asking computer, lane N3)', () => {
  it('reaches his own computers the box lists up that take bridge calls; never itself, the box, a given one, one down, an older app or one registered here', () => {
    const { r } = reach()
    expect(r.hosts()).toEqual([
      { id: GIVER, name: 'MacBook Pro' },
      { id: MINI, name: 'Mac mini' }
    ])
    expect(r.online(MINI, MAC_BRIDGE_OFFER)).toBe(true)
    expect(r.online(PC, MAC_BRIDGE_OFFER)).toBe(false)
    expect(r.online(MINI, 'computer')).toBe(false)
    expect(reach({ maySend: false }).r.hosts()).toEqual([])
    expect(reach({ boxUp: false }).r.hosts()).toEqual([])
  })

  it('lists the computers that may ask this one, up or not, for a policy row each; the box is the one carrier', () => {
    const { r } = reach()
    expect(r.askers()).toEqual([
      { id: GIVER, name: 'MacBook Pro', up: true },
      { id: MINI, name: 'Mac mini', up: true },
      { id: 'env_down', name: 'env_down', up: false },
      { id: 'env_registered', name: 'env_registered', up: true }
    ])
    expect(r.carrier()).toBe(BOX)
    expect(reach({ maySend: false }).r.askers()).toEqual([])
    expect(reach({ boxUp: false }).r.carrier()).toBeNull()
  })

  it('sends a call for a carried host to the box as bridge.forward and unwraps the answer; a registered host as before', async () => {
    const { r, requests, peerSent } = reach({ answer: async () => ({ result: { exitCode: 0 }, away: true }) })
    let away = false
    const result = await r.call(MINI, 'mac.run', { thread: { id: 't', title: '' }, args: { argv: ['ls'] } }, 60_000, { callId: 'c9', onAway: () => (away = true) })
    expect(result).toEqual({ exitCode: 0 })
    expect(away).toBe(true)
    expect(requests).toEqual([
      { method: 'bridge.forward', params: { target: MINI, method: 'mac.run', params: { thread: { id: 't', title: '' }, args: { argv: ['ls'] } }, deadlineMs: 60_000, callId: 'c9' }, timeoutMs: 65_000 }
    ])
    expect(await r.call('env_registered', 'mac.listDir', { thread: { id: 't', title: '' }, args: { path: '/' } }, 1_000)).toEqual({ direct: true })
    expect(peerSent).toEqual(['env_registered mac.listDir'])
    // No socket here to stage a long write on for a carried host.
    expect(r.connectionOf(MINI)).toBeNull()
  })

  it('a carried call cancelled here, then failed on the box, leaves no answer unheard', async () => {
    let fail: (err: Error) => void = () => {}
    const { r } = reach({ answer: () => new Promise((_, reject) => (fail = reject)) })
    const unheard: unknown[] = []
    const listen = (err: unknown): void => void unheard.push(err)
    process.on('unhandledRejection', listen)
    try {
      const call = r.call(MINI, 'mac.run', { thread: { id: 't', title: '' }, args: {} }, 60_000, { callId: 'c2' })
      await Promise.resolve()
      r.cancel('c2', 'stopped')
      await expect(call).rejects.toThrow('stopped')
      fail(new Error('denied at the Mac'))
      await new Promise((ok) => setTimeout(ok, 10))
      expect(unheard).toEqual([])
    } finally {
      process.off('unhandledRejection', listen)
    }
  })

  it('a cancel fails a carried call at once', async () => {
    const { r } = reach({ answer: () => new Promise(() => {}) })
    const call = r.call(MINI, 'mac.run', { thread: { id: 't', title: '' }, args: {} }, 60_000, { callId: 'c1' })
    await Promise.resolve()
    expect(r.cancel('c1', 'the thread paused')).toBe(true)
    await expect(call).rejects.toThrow('the thread paused')
    expect(r.cancel('c1', 'again')).toBe(false)
  })
})
