import { z } from 'zod'

// Threads resume by themselves (src/main/server/limitResume.ts,
// docs/agents/provider-traffic.md "Threads resume by themselves"): one
// computer's switches, Settings → Threads on each computer's own page. The
// first three are on until he turns one off; the Google one is off until he
// turns it on.

export const LimitSettingsSchema = z.object({
  /** After a usage limit resets, or the provider cuts a turn, the host continues the thread itself: three times a night at most. */
  resume: z.boolean(),
  /** When Fable runs out, a thread goes on as Opus 5.5 instead of stopping. */
  fableFallback: z.boolean(),
  /**
   * A thread the fallback moved to Opus 5.5 goes back to Fable at its next turn start once Fable has room
   * (src/shared/fableReturn.ts). On by default. Optional: a host from before it sends none, and has no such switch.
   */
  fableReturn: z.boolean().optional(),
  /**
   * When an Antigravity thread's Google account runs out, the host moves it to another Google account signed in
   * there. Off by default (docs/agents/antigravity.md "Holding and switching"). Optional: a host from before it sends none, and
   * has no such switch.
   */
  agySwitch: z.boolean().optional()
})
export type LimitSettings = z.infer<typeof LimitSettingsSchema>

export const DEFAULT_LIMIT_SETTINGS = { resume: true, fableFallback: true, fableReturn: true, agySwitch: true } satisfies Required<LimitSettings>

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

export const LimitRequestSchemas = [
  /** → LimitSettings. */
  request('limits.settings', z.object({}).optional()),
  /** → LimitSettings. */
  request('limits.settings.set', LimitSettingsSchema.partial())
] as const
