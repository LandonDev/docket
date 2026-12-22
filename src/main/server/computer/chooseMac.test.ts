import { describe, expect, it } from 'vitest'
import type { ApprovalRequest } from '../drivers/types'
import { chooseMac, CHOOSE_MAC_TOOL } from './chooseMac'

function made(o: { allow?: boolean; may?: boolean; none?: string } = {}) {
  const asked: ApprovalRequest[] = []
  const kept: [string, string][] = []
  const choose = chooseMac({
    place: () => {
      if (o.none) throw new Error(o.none)
      return { host: 'env_mini', why: 'Mac mini: first in his order of Macs; it has screen; he is not at it' }
    },
    name: (id) => (id === 'env_mini' ? 'Mac mini' : id),
    may: async () => o.may ?? true,
    approve: async (_id, req) => {
      asked.push(req)
      return o.allow ?? true
    },
    keep: (id, mac) => void kept.push([id, mac])
  })
  return { choose, asked, kept }
}

describe('chooseMac', () => {
  it('asks one card naming the Mac and why, then keeps it for the thread', async () => {
    const m = made()
    expect(await m.choose('t1', { callId: 'c1' })).toBeNull()
    expect(m.asked).toEqual([
      { toolName: CHOOSE_MAC_TOOL, title: "Use Mac mini for this thread's computer use?", input: { mac: 'Mac mini', why: 'Mac mini: first in his order of Macs; it has screen; he is not at it' }, callId: 'c1' }
    ])
    expect(m.kept).toEqual([['t1', 'env_mini']])
  })

  it('a denied card keeps nothing and says why', async () => {
    const m = made({ allow: false })
    expect(await m.choose('t1', {})).toMatch(/^computer use needs a Mac, and Mac mini was not allowed/)
    expect(m.kept).toEqual([])
  })

  it('no Mac that fits is a refusal in placement\'s words, with no card', async () => {
    const m = made({ none: 'no Mac online has screen' })
    expect(await m.choose('t1', {})).toBe('computer use needs a Mac, and none can take it: no Mac online has screen')
    expect(m.asked).toEqual([])
  })

  it('a Mac he turned off for the job of a thread is never chosen for it, and no card asks', async () => {
    const m = made({ may: false })
    expect(await m.choose('t1', {})).toMatch(/this job may not use Mac mini/)
    expect(m.asked).toEqual([])
    expect(m.kept).toEqual([])
  })
})
