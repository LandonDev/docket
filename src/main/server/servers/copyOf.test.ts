import { describe, expect, it } from 'vitest'
import type { ServersState } from '@shared/contract-servers'
import { copyOf } from './files'

describe('the copy a file is asked for', () => {
  const state = (s: string) => ({ transfers: [{ id: 'c', from: [{ at: 'server', serverId: 's', file: '/a' }], to: { at: 'computer', env: 'mac', file: '/Users/him/got' }, state: s }] }) as unknown as Pick<ServersState, 'transfers'>
  const ask = (file: string, what?: 'drop' | 'tar', s = 'failed', env = 'mac') => !!copyOf({ file, write: true, ...(what ? { what } : {}) }, env, state(s))

  it('takes away its own part once it failed or was stopped, and nothing beside it', () => {
    expect([ask('/Users/him/got', 'drop'), ask('/Users/him/got', 'drop', 'stopped')]).toEqual([true, true])
    expect([ask('/Users/him/other', 'drop'), ask('/Users/him/got/../other', 'drop'), ask('/Users/him/got', 'drop', 'failed', 'box'), ask('/Users/him/gotten', 'drop')]).toEqual([false, false, false, false])
    expect([ask('/Users/him/got', 'tar'), ask('/Users/him/got', undefined, 'stopped'), ask('/Users/him/got', 'drop', 'done')]).toEqual([false, false, false])
    expect(ask('/Users/him/got/in', 'tar', 'running')).toBe(true)
  })
})
