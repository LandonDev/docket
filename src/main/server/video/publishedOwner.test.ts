import { describe, expect, it } from 'vitest'
import type { Capability, Principal } from '@shared/capabilities'
import type { HostKind } from '@shared/computerKind'
import type { VideoPublishArgs } from '@shared/contract-videopublish'
import type { Viewer } from '@shared/video/watchRule'
import { PeerRefusal } from '../remote/peerCalls'
import { VideoPublishing } from './published'

/**
 * The box asks the watch rule before it asks a machine to publish, and tells the machine who watches: the viewer's
 * kind, its name for the sign, and `owner` for a machine before S1 (F-default-allow.md row 24).
 */
describe('a publish ask names its viewer', () => {
  const ask = async (viewer: Viewer | null, o: { kind?: HostKind | null; principal?: Principal; turnedOn?: boolean; env?: string } = {}): Promise<{ args: VideoPublishArgs | undefined; reason: string | null }> => {
    const calls: VideoPublishArgs[] = []
    const publishing = new VideoPublishing({
      auth: { mintStreamTicket: () => ({ ticket: 't'.repeat(16) }), consumeStreamTicket: () => null } as never,
      call: async (_mac, args) => {
        calls.push(args)
        return { ok: false, reason: 'off' }
      },
      macOf: () => ({ mac: 'mac-env', key: 'box-env:t1' }),
      kindOf: () => (o.kind === undefined ? 'own' : o.kind),
      turnedOn: () => o.turnedOn === true
    })
    const principal = o.principal ?? key(['read', 'operate', 'approve', 'admin'])
    const answer = await publishing.open({ thread: 't1', maxEdge: 1280, take: false, drive: false, principal, local: false, ...(viewer ? { viewer: { kind: viewer, sector: null, name: 'MacBook Pro', ...(o.env ? { env: o.env } : {}) } } : {}) })
    return { args: calls[0], reason: answer && !answer.ok ? answer.reason : null }
  }
  const key = (caps: Capability[]): Principal => ({ kind: 'remote', keyId: 'k', name: 'K', audience: 'client', caps })

  it('tries a lost publish ask once more with a new ticket, and never a refusal; only a host that does not know the call reads as unsupported', async () => {
    const open = async (fail: (n: number) => Error | null): Promise<{ reason: string | null; tickets: string[] }> => {
      const tickets: string[] = []
      let minted = 0
      const publishing = new VideoPublishing({
        auth: { mintStreamTicket: () => ({ ticket: `ticket-${++minted}`.padEnd(16, 'x') }), consumeStreamTicket: () => null } as never,
        call: async (_mac, args) => {
          tickets.push(args.ticket)
          const err = fail(tickets.length)
          if (err) throw err
          return { ok: false, reason: 'off' }
        },
        macOf: () => ({ mac: 'mac-env', key: 'box-env:t1' }),
        kindOf: () => 'own',
        retryDelayMs: 0
      })
      const answer = await publishing.open({ thread: 't1', maxEdge: 1280, take: false, drive: false, principal: key(['read', 'operate', 'approve', 'admin']), local: false, viewer: { kind: 'giver', sector: null, name: 'MacBook Pro' } })
      return { reason: answer && !answer.ok ? answer.reason : null, tickets }
    }
    // the answer lost once: asked again, each ask with its own single-use ticket
    const lost = await open((n) => (n === 1 ? new Error('no answer in 30 s') : null))
    expect(lost.reason).toBe('off')
    expect(lost.tickets).toHaveLength(2)
    expect(lost.tickets[0]).not.toBe(lost.tickets[1])
    // a refusal is the computer's answer: asked once
    expect(await open(() => new PeerRefusal('capture is not supported on this display'))).toMatchObject({ reason: 'refused', tickets: [expect.any(String)] })
    expect(await open(() => new PeerRefusal('unknown method video.publish'))).toMatchObject({ reason: 'unsupported', tickets: [expect.any(String)] })
  })

  it("the giver's window and an own one: owner, their kind and name", async () => {
    expect((await ask('giver')).args).toMatchObject({ owner: true, viewer: 'giver', viewerName: 'MacBook Pro' })
    expect((await ask('own')).args).toMatchObject({ owner: true, viewer: 'own' })
  })

  it('the phone: its kind, never owner, so a machine before S1 needs its switch on', async () => {
    const { args } = await ask('phone')
    expect(args?.viewer).toBe('phone')
    expect(args?.owner).toBeUndefined()
  })

  it("a given or managed computer's window is refused on the box: the machine is never asked", async () => {
    for (const v of ['given', 'managed', 'none'] as const) expect(await ask(v)).toEqual({ args: undefined, reason: 'refused' })
  })

  it("no viewer of the box's: a full key it knows no computer for counts as given", async () => {
    expect(await ask(null)).toEqual({ args: undefined, reason: 'refused' })
  })

  it('a given or managed machine is never asked, nor one the box knows no kind for', async () => {
    for (const kind of ['given', 'managed', null] as const) expect((await ask('giver', { kind })).reason).toBe('refused')
  })

  it('an old full key reads as his own machine', async () => {
    expect((await ask('giver', { kind: 'admin' })).args?.viewer).toBe('giver')
  })

  it("an own window watches the giver only once he turned it on there", async () => {
    expect((await ask('own', { kind: 'giver' })).reason).toBe('refused')
    // a giver that judges the cell itself is asked, told which computer watches
    expect((await ask('own', { kind: 'giver', turnedOn: true, env: 'mini-env' })).args).toMatchObject({ viewer: 'own', viewerEnv: 'mini-env' })
    // no computer known for the viewer's key: never asked
    expect((await ask('own', { kind: 'giver', turnedOn: true })).reason).toBe('refused')
    expect((await ask('giver', { kind: 'giver' })).args?.viewer).toBe('giver')
  })
})
