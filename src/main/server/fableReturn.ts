import { isFallbackModel } from '@shared/limitResume'
import { RESUMED_ON_OPUS_WORDS } from '@shared/limitStrip'
import type { FableFall } from '@shared/fableReturn'
import type { SessionMeta } from '@shared/events'

/** The fall's row before the fallback moved to Opus 5.6 (2026-12-21): a computer that seeds later still finds those. */
const RESUMED_ON_OPUS_5_5_WORDS = 'Resumed on Opus 5.5 after Fable ran out'

/** The Fable a thread moved before falls were recorded is taken to have had: the newest, all Fable threads ran on. */
export const SEEDED_FABLE_MODEL = 'claude-fable-5-2'
/** How far back the one-time pass looks for a fallback's row: the falls of the day the switch came in. */
export const SEED_LOOKBACK_MS = 48 * 60 * 60_000
/** The setting that says the one-time pass has run on this computer. */
export const FABLE_FALLS_SEEDED = 'limits.fableReturn.seeded'

/** What the one-time pass reads and writes. */
export interface FallSeedStore {
  getSetting(key: string): string | null
  setSetting(key: string, value: string): void
  listSessions(opts?: { archived?: boolean }): SessionMeta[]
  fableFall(sessionId: string): FableFall | null
  putFableFall(sessionId: string, fall: FableFall | null): void
  noticeAt(sessionId: string, words: string, since: number): number | null
}

/**
 * Once per computer: the threads the fallback moved before falls were recorded become ones that may go back. A thread
 * qualifies while it is still on the fallback's Opus and its row says the fallback moved it ("Resumed on Opus 5.6 after Fable ran
 * out", the host's resume and the strip's press alike) within the lookback. A thread he started on Opus, or moved there
 * himself, has no such row. Answers the threads it recorded.
 */
export function seedFableFalls(store: FallSeedStore, now: number): string[] {
  if (store.getSetting(FABLE_FALLS_SEEDED) === '1') return []
  const seeded: string[] = []
  const since = now - SEED_LOOKBACK_MS
  for (const meta of store.listSessions({ archived: false })) {
    // A thread the fallback moved in the lookback changed then: one untouched since is read no further.
    if (meta.provider !== 'claude' || !isFallbackModel(meta.model) || meta.updatedAt < since || store.fableFall(meta.id)) continue
    const fellAt = store.noticeAt(meta.id, RESUMED_ON_OPUS_WORDS, since) ?? store.noticeAt(meta.id, RESUMED_ON_OPUS_5_5_WORDS, since)
    if (fellAt === null) continue
    store.putFableFall(meta.id, { model: SEEDED_FABLE_MODEL, fellAt, resetsAt: null, again: false, returnedAt: null })
    seeded.push(meta.id)
  }
  store.setSetting(FABLE_FALLS_SEEDED, '1')
  return seeded
}
