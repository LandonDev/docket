import { describe, expect, it } from 'vitest'
import {
  PublishStartParamsSchema,
  PublishStopParamsSchema} from './contract-publish'

const caller = { environmentId: 'box', sessionId: 'thread' }
const args = { sha: 'a'.repeat(40), branch: 'master', version: '1.0.277', notes: 'Ship the fixes' }

describe('publish contract', () => {
  it.each([
    { ...args, sha: 'abc' },
    { ...args, sha: 'g'.repeat(40) },
    { ...args, version: '2.0.1' },
    { ...args, version: '1.0.N' },
    { ...args, branch: '' }
  ])('refuses malformed release args: %j', (bad) => {
    expect(PublishStartParamsSchema.safeParse({ caller, args: bad }).success).toBe(false)
  })

  it('requires a caller and args on both methods, with no stop args', () => {
    for (const schema of [PublishStartParamsSchema, PublishStopParamsSchema]) {
      expect(schema.safeParse({ args: {} }).success).toBe(false)
      expect(schema.safeParse({ caller }).success).toBe(false)
      expect(schema.safeParse({ caller: { ...caller, sessionId: '' }, args: {} }).success).toBe(
        false
      )
    }
    expect(PublishStopParamsSchema.safeParse({ caller, args: { sha: args.sha } }).success).toBe(
      false
    )
  })
})
