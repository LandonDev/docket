import { describe, expect, it } from 'vitest'
import { LOCAL_PRINCIPAL, type Capability, type Principal } from '@shared/capabilities'
import { hisPress } from './hisPress'

const key = (caps: Capability[], more: Partial<Principal & { kind: 'remote' }> = {}): Principal => ({ kind: 'remote', keyId: 'k1', name: 'a key', audience: 'client', caps, ...more })
const desk = { desktop: true, peer: false }
const ok = (p: ReturnType<typeof hisPress>) => ('via' in p ? p.via : null)

describe('hisPress', () => {
  it('passes his window on a computer with his desktop, and says so', () => {
    expect(ok(hisPress({ kind: 'local', ownWindow: true }, desk, 'Start'))).toBe('window')
  })

  it('refuses the local socket that never said the secret, a thread\'s shell, the host\'s own principal and the headless box', () => {
    for (const p of [{ kind: 'local' } as Principal, { kind: 'local', thread: 's1' } as Principal, LOCAL_PRINCIPAL]) expect(hisPress(p, desk, 'Start')).toEqual({ refused: expect.stringMatching(/^forbidden: Start is his own press/) })
    expect(ok(hisPress({ kind: 'local', ownWindow: true }, { desktop: false, peer: false }, 'Start'))).toBeNull()
    // A shell that names a thread is the thread's, whatever else its principal carries.
    expect(ok(hisPress({ kind: 'local', thread: 's1', ownWindow: true }, desk, 'Start'))).toBeNull()
  })

  it('passes an isolated copy\'s owner key, the proof scripts\' word', () => {
    expect(ok(hisPress({ kind: 'local', ownerKey: true } as Principal, { desktop: false, peer: false }, 'Start'))).toBe('owner-key')
  })

  it('refuses another computer\'s link, whatever it holds', () => {
    expect(ok(hisPress({ kind: 'local', ownWindow: true }, { desktop: true, peer: true }, 'Start'))).toBeNull()
    expect(ok(hisPress(key(['admin']), { desktop: false, peer: true }, 'Start'))).toBeNull()
  })

  it('passes a client key with approve, direct or relayed, and names it', () => {
    expect(ok(hisPress(key(['read', 'operate', 'approve']), desk, 'Start'))).toBe('key:k1')
    expect(ok(hisPress(key(['admin'], { keyId: 'k9' }), desk, 'Start'))).toBe('key:k9')
    expect(ok(hisPress(key(['read', 'approve'], { via: 'env_box', farCaller: 'giver' }), desk, 'Start'))).toBe('key:k1')
  })

  it('refuses a key without approve, one waiting for Allow and one of the MCP facade', () => {
    expect(ok(hisPress(key(['read', 'operate']), desk, 'Start'))).toBeNull()
    expect(ok(hisPress(key(['read', 'approve', 'pending']), desk, 'Start'))).toBeNull()
    expect(ok(hisPress(key(['admin'], { audience: 'mcp' }), desk, 'Start'))).toBeNull()
  })
})
