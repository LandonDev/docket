import { describe, expect, it } from 'vitest'
import type { Capability, Principal } from '@shared/capabilities'
import type { VideoPublishArgs } from '@shared/contract-videopublish'
import { VideoPublishing } from './published'

/** The box tells the machine whose windows a viewer asks for whether that viewer is on his own desktop's key (F-default-allow.md row 24). */
describe('a publish ask names an owner viewer', () => {
  const ask = async (principal: Principal): Promise<VideoPublishArgs> => {
    const calls: VideoPublishArgs[] = []
    const publishing = new VideoPublishing({
      auth: { mintStreamTicket: () => ({ ticket: 't'.repeat(16) }), consumeStreamTicket: () => null } as never,
      call: async (_mac, args) => {
        calls.push(args)
        return { ok: false, reason: 'off' }
      },
      macOf: () => ({ mac: 'mac-env', key: 'box-env:t1' })
    })
    await publishing.open({ thread: 't1', maxEdge: 1280, take: false, drive: false, principal, local: false })
    return calls[0]!
  }
  const key = (caps: Capability[], audience: 'client' | 'mcp' = 'client'): Principal => ({ kind: 'remote', keyId: 'k', name: 'K', audience, caps })

  it('for his desktop\'s key, and for no phone, lesser key or given computer\'s', async () => {
    expect((await ask(key(['read', 'operate', 'approve', 'admin']))).owner).toBe(true)
    for (const caps of [['read', 'operate', 'approve'], ['read', 'operate', 'approve', 'admin', 'device']] as Capability[][]) expect((await ask(key(caps))).owner).toBeUndefined()
  })
})
