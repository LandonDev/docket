import { describe, expect, it } from 'vitest'
import type { Capability, Principal } from '@shared/capabilities'
import { LOCAL_PRINCIPAL } from '@shared/capabilities'
import { NEED_CLEAR_NOT_HIM, markOwnWindow, needClearRefusal, saysWindowSecret } from './needClear'

const key = (caps: Capability[], more: Partial<Principal & { kind: 'remote' }> = {}): Principal => ({
  kind: 'remote', keyId: 'k1', name: 'a key', audience: 'client', caps, ...more
})
const window = { desktop: true, peer: false }

describe('who may clear a Needs you', () => {
  it('lets the local socket that said the window secret, on a computer with his desktop', () => {
    expect(needClearRefusal({ kind: 'local', ownWindow: true }, window)).toBeNull()
  })

  it('refuses a local socket that never said it, whoever opened it, and the headless box own socket', () => {
    expect(needClearRefusal({ kind: 'local' }, window)).toBe(NEED_CLEAR_NOT_HIM)
    expect(needClearRefusal({ kind: 'local', thread: 's1' }, window)).toBe(NEED_CLEAR_NOT_HIM)
    expect(needClearRefusal(LOCAL_PRINCIPAL, window)).toBe(NEED_CLEAR_NOT_HIM)
    expect(needClearRefusal({ kind: 'local', ownWindow: true }, { desktop: false, peer: false })).toBe(NEED_CLEAR_NOT_HIM)
  })

  it('refuses a socket a computer speaks on, whatever it holds', () => {
    expect(needClearRefusal({ kind: 'local', ownWindow: true }, { desktop: true, peer: true })).toBe(NEED_CLEAR_NOT_HIM)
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

describe('the window secret', () => {
  it('matches the whole secret alone, and nothing on a host that has none', () => {
    expect(saysWindowSecret('s3cret', 's3cret')).toBe(true)
    for (const said of ['', 's3cre', 's3cret ', 'S3CRET', 's3crett']) expect(saysWindowSecret(said, 's3cret'), said).toBe(false)
    expect(saysWindowSecret('', undefined)).toBe(false)
    expect(saysWindowSecret('', '')).toBe(false)
    expect(saysWindowSecret('undefined', undefined)).toBe(false)
  })

  it('marks a socket own principal on the right word and no other principal on any word', () => {
    const socket: Principal = { kind: 'local' }
    expect(markOwnWindow(socket, LOCAL_PRINCIPAL, 'wrong', 's3cret')).toBe(false)
    expect(socket).toEqual({ kind: 'local' })
    expect(markOwnWindow(socket, LOCAL_PRINCIPAL, 's3cret', 's3cret')).toBe(true)
    expect(socket).toEqual({ kind: 'local', ownWindow: true })

    // The principal the host's own in-process calls share is never marked: a mark there would be every caller's.
    expect(markOwnWindow(LOCAL_PRINCIPAL, LOCAL_PRINCIPAL, 's3cret', 's3cret')).toBe(false)
    expect(LOCAL_PRINCIPAL).toEqual({ kind: 'local' })
    // A socket that named a thread stays the thread's, and a key is read by what the key holds.
    const shell: Principal = { kind: 'local', thread: 's1' }
    expect(markOwnWindow(shell, LOCAL_PRINCIPAL, 's3cret', 's3cret')).toBe(false)
    expect(shell).toEqual({ kind: 'local', thread: 's1' })
    const remote = key(['read'])
    expect(markOwnWindow(remote, LOCAL_PRINCIPAL, 's3cret', 's3cret')).toBe(false)
    expect(remote).not.toHaveProperty('ownWindow')
  })
})
