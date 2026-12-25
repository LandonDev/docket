import { describe, expect, it } from 'vitest'
import type { ThreadEta } from '@shared/contract-eta'
import { basisWords, PERSISTENT_ALLOWANCE } from '@shared/etaWords'
import { persistentEta } from './persistent'

const MIN = 60_000
const HOUR = 60 * MIN
const T0 = 1_800_000_000_000

const eta = (inMs: number, over: Partial<ThreadEta> = {}): ThreadEta => ({
  at: T0 + inMs,
  low: T0 + inMs / 2,
  high: T0 + inMs * 2,
  asOf: T0,
  basis: { from: 'history', samples: 40 },
  ...over
})

describe("a persistent turn's time", () => {
  it('keeps partial minutes, a plan, and waits even beyond a day', () => {
    for (const read of [
      eta(3 * HOUR, { basis: { from: 'history', samples: 4, ratio: 1.2 } }),
      eta(40 * HOUR, { basis: { from: 'estimates', samples: 4 } }),
      eta(30 * HOUR, { basis: { from: 'history', samples: 2, waits: [{ kind: 'limit', ms: 29 * HOUR }] } }),
      eta(12 * HOUR, { basis: { from: 'history', samples: 2, agents: { count: 1, until: T0 + 12 * HOUR } } })
    ]) {
      const kept = persistentEta(read, false)!
      expect(kept).toMatchObject(read)
      expect(basisWords(kept.basis, T0)).toContain(PERSISTENT_ALLOWANCE)
    }
    expect(persistentEta(eta(HOUR), true)?.at).toBe(T0 + HOUR)
  })
})
