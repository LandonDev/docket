import { DEFAULT_BATCH_RULES, emptyBatch, type BatchRules } from '@shared/contract-batch'
import type { StoredBatch } from './batch'

/** The row nobody has run: every step pending, nothing landed (a proof's seed starts from this). */
export const freshRow = (masterId: string, rules: BatchRules = DEFAULT_BATCH_RULES): StoredBatch => ({
  ...emptyBatch(masterId, [], rules),
  armed: true,
  ranChildren: [],
  branches: {},
  subjects: {},
  holds: {},
  version: null,
  deployRef: null,
  deployWatch: null,
  leftOut: 0,
  stallToldAt: null,
  needs: [],
  stated: false,
  below: {}
})
