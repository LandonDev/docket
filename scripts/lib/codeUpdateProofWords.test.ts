import { describe, expect, it } from 'vitest'
import { decideOffer, refusedLine } from '../../src/shared/codeUpdate'
import { REFUSED_AGAIN_NOTICE } from './codeUpdateProofWords'

/** The packaged proof waits for what the app shows, never words of its own (scripts/e2e-code-update.ts). */
describe('the code update proof’s words', () => {
  it('are the notice the app shows for a commit that did not start here', () => {
    const decision = decideOffer({ chosen: true, commit: 'c'.repeat(40), release: 12, running: null, staged: null, refusal: null, failed: 'c'.repeat(40) } as never)
    expect(decision.kind).toBe('refuse')
    expect(refusedLine((decision as { line: string }).line)).toBe(REFUSED_AGAIN_NOTICE)
    expect(REFUSED_AGAIN_NOTICE).toBe('This update did not start last time.')
  })

})
