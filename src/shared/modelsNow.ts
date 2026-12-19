import { ACCOUNT_PROVIDERS, type AccountProvider, type AccountsSnapshot } from './accounts'
import type { ProviderId } from './catalog'
import { modelMeter } from './usageMeter'

/*
 * What a model has left right now, over every account that could run it: the
 * one answer the reviews engine reads to skip a limited reviewer
 * (src/main/server/reviews/canRun.ts) and a thread reads before it picks a
 * model. Pure over the accounts snapshot and built on `modelMeter`, so every
 * number is a provider's own report. The host adds what only it knows (the
 * gateway's cooldown per model, `AccountsService.roomElsewhere` and
 * `opensRead`).
 */

export interface ModelNow {
  provider: ProviderId
  model: string
  /** Accounts on file for the provider. */
  accounts: number
  /** Room 0..1 on the account with the most left for this model; null when no account has reported: not known. */
  room: number | null
  /** Every account that reported is out for this model. */
  limited: boolean
  /** When limited: the soonest an account has room again, when a report says. */
  until: number | null
}

const accountProvider = (provider: ProviderId): AccountProvider | null => ((ACCOUNT_PROVIDERS as string[]).includes(provider) ? (provider as AccountProvider) : null)

/** One model's room now. With no account on file, or none that reported, it is not known: `room` null and not limited. */
export function modelNow(snapshot: AccountsSnapshot | null | undefined, provider: ProviderId, model: string, now = Date.now()): ModelNow {
  const key = accountProvider(provider)
  const accounts = key ? snapshot?.providers[key] : undefined
  const unknown: ModelNow = { provider, model, accounts: accounts?.profiles.length ?? 0, room: null, limited: false, until: null }
  if (!key || !accounts?.profiles.length) return unknown
  const meters = accounts.profiles.flatMap((p) => modelMeter(key, accounts, p.name, model, now) ?? [])
  if (meters.length === 0) return unknown
  const limited = meters.every((m) => m.limited)
  const resets = meters.flatMap((m) => (m.limited && m.resetsAt !== null ? [m.resetsAt] : []))
  return {
    ...unknown,
    room: Math.max(...meters.map((m) => m.share)),
    limited,
    until: limited && resets.length > 0 ? Math.min(...resets) : null
  }
}

/** The same for a list of models, in the order asked. */
export function modelsNow(snapshot: AccountsSnapshot | null | undefined, models: readonly { provider: ProviderId; model: string }[], now = Date.now()): ModelNow[] {
  return models.map((m) => modelNow(snapshot, m.provider, m.model, now))
}
