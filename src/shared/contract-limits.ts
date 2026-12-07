import { z } from 'zod'

// Threads resume by themselves (src/main/server/limitResume.ts,
// docs/agents/provider-traffic.md "Threads resume by themselves"): one
// computer's two switches, both on until he turns one off. Settings →
// Threads reads and sets them on each computer's own page.

export const LimitSettingsSchema = z.object({
  /** After a usage limit resets, or the provider cuts a turn, the host continues the thread itself: three times a night at most. */
  resume: z.boolean(),
  /** When Fable runs out, a thread goes on as Opus 5.5 instead of stopping. */
  fableFallback: z.boolean()
})
export type LimitSettings = z.infer<typeof LimitSettingsSchema>

export const DEFAULT_LIMIT_SETTINGS: LimitSettings = { resume: true, fableFallback: true }

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

export const LimitRequestSchemas = [
  /** → LimitSettings. */
  request('limits.settings', z.object({}).optional()),
  /** → LimitSettings. */
  request('limits.settings.set', LimitSettingsSchema.partial())
] as const
