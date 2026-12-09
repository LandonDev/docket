import { describe, expect, it } from 'vitest'
import { SessionRegistry } from './sessions'

/** `contextUsage` reads the thread's status and its handle alone: a stand-in for both is enough. */
const ask = (status: string, contextUsage?: () => Promise<unknown>) =>
  SessionRegistry.prototype.contextUsage.call(
    { store: { getSession: () => ({ status }) }, handles: new Map(contextUsage ? [['s', { contextUsage }]] : []) } as never,
    's'
  )

// Round 3 (R3-S6): a harness whose read rejected answered null, which the breakdown drew as "No breakdown for this thread yet".
describe("a thread's context read", () => {
  it('says a harness read that failed apart from one it could not ask', async () => {
    expect(await ask('idle', async () => Promise.reject(new Error('control request timed out')))).toEqual({ failed: true })
    // Not asked: a turn running, or no handle that can count.
    expect(await ask('running', async () => ({ totalTokens: 1 }))).toBeNull()
    expect(await ask('idle')).toBeNull()
    expect(await ask('idle', async () => ({ totalTokens: 1, maxTokens: 10, percentage: 10 }))).toEqual({ totalTokens: 1, maxTokens: 10, percentage: 10 })
  })
})
