import type { ProviderId } from '@shared/catalog'
import type { SeatFence, SeatWhy } from '@shared/contract-reviews'
import type { ModelNow } from '@shared/modelsNow'

/*
 * Whether one reviewer can read now, asked before its seat starts
 * (docs/agents/reviews.md "Skipping by itself"). It joins checks that live
 * apart: the provider offered here, this host runs the model, his rules
 * approve it, a reviewer the host can fence where the reviewed thread needs
 * one, and room now on some account. "Cannot say" (no account on file, no
 * report yet) reads as try: a seat that then stops on a limit is skipped the
 * same way by the engine.
 */

export type SeatCheck = { ok: true; fence: SeatFence } | { ok: false; why: SeatWhy; until: number | null; fence: SeatFence }

export interface CanRunDeps {
  /** The provider is offered on this host (`offeredProviders`; Antigravity needs agy installed and signed in). */
  offered(provider: ProviderId): boolean
  /** Antigravity is installed here but has no Google sign-in. */
  installedNotSignedIn?(provider: ProviderId): boolean
  /** This host runs the model (`modelInfo`). */
  runs(provider: ProviderId, model: string): boolean
  /** His rules approve the model for a subagent (`modelApproved`). */
  approved(provider: ProviderId, model: string): boolean
  /** Room on some account now (`AccountsService.roomElsewhere(provider, model, null)`): null when it cannot say. */
  room(provider: ProviderId, model: string): boolean | null
  /** When the model is back on some account (`opensRead`), when known. */
  opensAt(provider: ProviderId, model: string): number | null
  /** The model's room from the providers' own reports (`modelsNow`). */
  now(provider: ProviderId, model: string): ModelNow
  /** A seat a proof forces limited, with its reset: an isolated instance alone sets this. */
  forcedLimited?(provider: ProviderId, model: string): { until: number | null } | null
}

/** The harnesses the host can hold to read-only (Claude Code's denied tools, Codex's read-only sandbox). */
export const FENCED_PROVIDERS: ReadonlySet<ProviderId> = new Set<ProviderId>(['claude', 'codex'])
export const fenceOf = (provider: ProviderId): SeatFence => (FENCED_PROVIDERS.has(provider) ? 'fenced' : 'by-rule')

/**
 * The answer for one seat. `needsFence`: the reviewed thread holds Work
 * material (a Work or project thread), so a reviewer read-only by rule alone
 * (Muse, Antigravity) is refused.
 */
export function seatCanRun(deps: CanRunDeps, provider: ProviderId, model: string, needsFence: boolean): SeatCheck {
  const fence = fenceOf(provider)
  const no = (why: SeatWhy, until: number | null = null): SeatCheck => ({ ok: false, why, until, fence })
  if (needsFence && fence !== 'fenced') return no('not-fenced')
  if (!deps.offered(provider)) return no(deps.installedNotSignedIn?.(provider) ? 'not-signed-in' : 'not-installed')
  if (!deps.runs(provider, model)) return no('not-installed')
  if (!deps.approved(provider, model)) return no('not-approved')
  const forced = deps.forcedLimited?.(provider, model)
  if (forced) return no('limited', forced.until)
  // The gateway's picture first: it knows each account's cooldown as well as its windows.
  const room = deps.room(provider, model)
  if (room === false) return no('limited', deps.opensAt(provider, model) ?? deps.now(provider, model).until)
  if (room === null) {
    const now = deps.now(provider, model)
    if (now.limited) return no('limited', now.until)
  }
  return { ok: true, fence }
}

/**
 * A seat forced limited for a proof: `TEMP_CODE_REVIEW_FORCE_LIMITED` names
 * `provider:model` pairs, comma-separated, each with an optional `@<ms>` reset.
 * Read only by an isolated instance (one with its own TEMP_CODE_USER_DATA).
 */
export function forcedLimitedFrom(spec: string | undefined, now: () => number = Date.now): CanRunDeps['forcedLimited'] {
  if (!spec?.trim()) return undefined
  const rows = spec.split(',').flatMap((part) => {
    const m = /^\s*([a-z]+):([^@\s]+)(?:@(\d+))?\s*$/.exec(part)
    return m ? [{ provider: m[1], model: m[2], until: m[3] ? Number(m[3]) : null }] : []
  })
  return (provider, model) => {
    const row = rows.find((r) => r.provider === provider && r.model === model)
    return row ? { until: row.until ?? now() + 60 * 60_000 } : null
  }
}
