import { describe, expect, it } from 'vitest'
import { LOCAL_PRINCIPAL, type Capability, type Principal } from '@shared/capabilities'
import { hisPress } from './hisPress'

const key = (caps: Capability[], more: Partial<Principal & { kind: 'remote' }> = {}): Principal => ({ kind: 'remote', keyId: 'k1', name: 'a key', audience: 'client', caps, ...more })
const at = { peer: false, operator: false }
const ok = (p: ReturnType<typeof hisPress>) => ('via' in p ? p.via : null)

describe('hisPress', () => {
  it('passes his window: the local socket that said the window secret', () => {
    expect(ok(hisPress({ kind: 'local', socket: true, ownWindow: true }, at, 'Start'))).toBe('window')
  })

  it('refuses a bare local socket, whoever opened it, and one that names a thread whatever else it says', () => {
    expect(hisPress({ kind: 'local', socket: true }, at, 'Start')).toEqual({ refused: expect.stringMatching(/^forbidden: Start is his own press/) })
    expect(ok(hisPress({ kind: 'local', socket: true, thread: 's1' }, at, 'Start'))).toBeNull()
    expect(ok(hisPress({ kind: 'local', socket: true, thread: 's1', ownWindow: true }, at, 'Start'))).toBeNull()
    expect(ok(hisPress({ kind: 'local', socket: true, thread: 's1', ownerKey: true }, at, 'Start'))).toBeNull()
  })

  it('passes an isolated copy\'s owner key, and the operator\'s door on a host with no window', () => {
    expect(ok(hisPress({ kind: 'local', socket: true, ownerKey: true }, at, 'Start'))).toBe('owner-key')
    expect(ok(hisPress({ kind: 'local', socket: true }, { peer: false, operator: true }, 'Start'))).toBe('operator')
    // The door opens no socket that names a thread.
    expect(ok(hisPress({ kind: 'local', socket: true, thread: 's1' }, { peer: false, operator: true }, 'Start'))).toBeNull()
  })

  it('reads nothing into a field it does not know: only the typed marks count', () => {
    expect(ok(hisPress({ kind: 'local', socket: true, owner: true, ownerkey: true, own: true } as unknown as Principal, at, 'Start'))).toBeNull()
  })

  it('refuses another computer\'s link, whatever it holds', () => {
    expect(ok(hisPress({ kind: 'local', socket: true, ownWindow: true }, { peer: true, operator: false }, 'Start'))).toBeNull()
    expect(ok(hisPress(key(['admin']), { peer: true, operator: false }, 'Start'))).toBeNull()
    expect(ok(hisPress(LOCAL_PRINCIPAL, { peer: true, operator: false }, 'Start'))).toBeNull()
  })

  it('passes a client key with approve, direct or relayed, and names it', () => {
    expect(ok(hisPress(key(['read', 'operate', 'approve']), at, 'Start'))).toBe('key:k1')
    expect(ok(hisPress(key(['admin'], { keyId: 'k9' }), at, 'Start'))).toBe('key:k9')
    expect(ok(hisPress(key(['read', 'approve'], { via: 'env_box', farCaller: 'giver' }), at, 'Start'))).toBe('key:k1')
  })

  it('refuses a key without approve (all a bare socket can mint), one waiting for Allow and one of the MCP facade', () => {
    expect(ok(hisPress(key(['read', 'operate']), at, 'Start'))).toBeNull()
    expect(ok(hisPress(key(['read', 'approve', 'pending']), at, 'Start'))).toBeNull()
    expect(ok(hisPress(key(['admin'], { audience: 'mcp' }), at, 'Start'))).toBeNull()
  })
})
