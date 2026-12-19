import { describe, expect, it } from 'vitest'
import type { Capability, Principal } from '@shared/capabilities'
import { NEED_CLEAR_NOT_HIM, needClearRefusal } from './needClear'

const key = (caps: Capability[], more: Partial<Principal & { kind: 'remote' }> = {}): Principal => ({
  kind: 'remote', keyId: 'k1', name: 'a key', audience: 'client', caps, ...more
})
const window = { desktop: true, peer: false }

describe('who may clear a Needs you', () => {
  it('lets his window on a computer with his desktop', () => {
    expect(needClearRefusal({ kind: 'local' }, window)).toBeNull()
  })

  it('refuses a local socket a thread opened, and the headless box own socket', () => {
    expect(needClearRefusal({ kind: 'local', thread: 's1' }, window)).toBe(NEED_CLEAR_NOT_HIM)
    expect(needClearRefusal({ kind: 'local' }, { desktop: false, peer: false })).toBe(NEED_CLEAR_NOT_HIM)
  })

  it('refuses a socket a computer speaks on, whatever it holds', () => {
    expect(needClearRefusal({ kind: 'local' }, { desktop: true, peer: true })).toBe(NEED_CLEAR_NOT_HIM)
    expect(needClearRefusal(key(['read', 'operate', 'approve', 'admin']), { desktop: false, peer: true })).toBe(NEED_CLEAR_NOT_HIM)
  })

  it('lets a client key that holds approve, direct or relayed', () => {
    expect(needClearRefusal(key(['read', 'operate', 'approve']), { desktop: false, peer: false })).toBeNull()
    expect(needClearRefusal(key(['admin']), { desktop: false, peer: false })).toBeNull()
    expect(needClearRefusal(key(['read', 'operate', 'approve'], { via: 'env_box', farCaller: 'giver' }), window)).toBeNull()
  })

  it('refuses a key without approve, a key waiting for Allow and a key of the MCP facade', () => {
    expect(needClearRefusal(key(['read', 'operate']), window)).toBe(NEED_CLEAR_NOT_HIM)
    expect(needClearRefusal(key(['read', 'operate', 'approve', 'pending']), window)).toBe(NEED_CLEAR_NOT_HIM)
    expect(needClearRefusal(key(['read', 'operate', 'approve', 'admin'], { audience: 'mcp' }), window)).toBe(NEED_CLEAR_NOT_HIM)
  })
})
