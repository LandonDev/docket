import { describe, expect, it } from 'vitest'
import { shortHash, traceLine } from './gatewayCore'

describe('the gateway trace lines', () => {
  const rec = { id: 12, method: 'POST', url: '/~t=T1;a=work/v1/messages', thread: 'T1', account: 'work', model: 'claude-opus-5-5' }

  it('a start line names the request number, the scope and the model, with the account hashed', () => {
    const line = traceLine('[gateway:42]', 'start', rec)
    expect(line).toBe(`[gateway:42] #12 POST /~t=T1;a=work/v1/messages start thread=T1 account=${shortHash('work')} model=claude-opus-5-5`)
    expect(line).not.toContain('account=work')
  })

})
