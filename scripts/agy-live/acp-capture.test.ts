import { describe, expect, it } from 'vitest'
import { allowOnce } from './acp-capture'

describe('the capture answers a permission ask', () => {
  it('with allow once, else the first allow, else nothing', () => {
    expect(allowOnce([{ optionId: 'a', kind: 'allow_always' }, { optionId: 'o', kind: 'allow_once' }])).toBe('o')
    expect(allowOnce([{ optionId: 'r', kind: 'reject_once' }, { optionId: 'a', kind: 'allow_always' }])).toBe('a')
    expect(allowOnce([{ optionId: 'r', kind: 'reject_once' }])).toBeNull()
  })
})
