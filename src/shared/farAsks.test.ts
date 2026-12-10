import { describe, expect, it } from 'vitest'
import type { MacBridgeRequest } from './contract-macbridge'
import { farAnswerRefusal, farAsksFor, type FarAsk, type FarCaller } from './farAsks'

const plain = { floor: null }
const sudo = { floor: 'sudo' }

const ask = (computer: string, target: FarAsk['target'], floor: string | null = null): FarAsk => ({
  computer,
  computerName: computer,
  target,
  floor,
  request: { id: `mb_${computer}`, environmentId: 'box', hostName: 'The box', sessionId: 's1', threadTitle: 'Fix it', kind: 'run', method: 'mac.run', command: 'ls', createdAt: 0, expiresAt: 1, status: 'pending' } as MacBridgeRequest
})

describe('farAnswerRefusal', () => {
  it('lets the giver window answer any ask, the floor too', () => {
    for (const target of ['giver', 'own', 'given', 'managed'] as const) {
      expect(farAnswerRefusal('giver', target, plain)).toBeNull()
      expect(farAnswerRefusal('giver', target, sudo)).toBeNull()
    }
  })

  it('lets the phone answer any ask, the floor only after Face ID', () => {
    expect(farAnswerRefusal('phone', 'own', plain)).toBeNull()
    expect(farAnswerRefusal('phone', 'giver', plain)).toBeNull()
    expect(farAnswerRefusal('phone', 'own', sudo)).toBe('forbidden: sudo needs Face ID on the phone')
    expect(farAnswerRefusal('phone', 'own', sudo, { faceId: true })).toBeNull()
  })

  it('lets an own window answer a plain ask of another own computer, and nothing else', () => {
    expect(farAnswerRefusal('own', 'own', plain)).toBeNull()
    expect(farAnswerRefusal('own', 'giver', plain)).toBe('forbidden: an ask on the giver is answered there or on his phone')
    expect(farAnswerRefusal('own', 'given', plain)).toMatch(/answers only another of his own computers' asks/)
    expect(farAnswerRefusal('own', 'managed', plain)).toMatch(/answers only another of his own computers' asks/)
    expect(farAnswerRefusal('own', 'own', sudo, { faceId: true })).toBe('forbidden: sudo is answered at that computer, on the giver or on his phone')
    expect(farAnswerRefusal('own', 'own', { floor: 'launchctl' })).toMatch(/^forbidden: launchctl is answered at that computer/)
  })

  it('names each caller that never answers', () => {
    const words: Record<string, string> = {
      thread: "forbidden: a thread's tool never answers an ask",
      box: "forbidden: the box's own socket never answers an ask",
      mcp: 'forbidden: an mcp key never answers an ask',
      given: 'forbidden: a given computer never answers an ask',
      managed: 'forbidden: a managed computer never answers an ask',
      admin: 'forbidden: an old full key never answers an ask'
    }
    for (const [caller, said] of Object.entries(words)) {
      expect(farAnswerRefusal(caller as FarCaller, 'own', plain)).toBe(said)
      expect(farAnswerRefusal(caller as FarCaller, 'own', sudo, { faceId: true })).toBe(said)
    }
  })
})

describe('farAsksFor', () => {
  const all = [ask('mini', 'own'), ask('giver', 'giver'), ask('mini2', 'own', 'sudo')]

  it('shows an own window only the plain asks of other own computers', () => {
    expect(farAsksFor(all, 'own', 'mini2').map((a) => a.computer)).toEqual(['mini'])
    expect(farAsksFor(all, 'own', 'mini').map((a) => a.computer)).toEqual([])
  })

  it('shows the phone every ask, the floor included, and the giver all but its own', () => {
    expect(farAsksFor(all, 'phone', null).map((a) => a.computer)).toEqual(['mini', 'giver', 'mini2'])
    expect(farAsksFor(all, 'giver', 'giver').map((a) => a.computer)).toEqual(['mini', 'mini2'])
  })

  it('shows nothing to a caller that never answers', () => {
    for (const caller of ['thread', 'box', 'mcp', 'given', 'managed', 'admin'] as const) expect(farAsksFor(all, caller, null)).toEqual([])
  })
})
