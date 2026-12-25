import { z } from 'zod'

/**
 * Themes, the composer's models, the master page's Work log and whether a run
 * plan stands open, the same on every computer (docs/agents/appearance.md "On every computer"; plan one's
 * decision 13). Six fields, each with the time it was chosen: the Code and
 * Work themes, the default model per provider, the favourite models,
 * whether the Work log shows and whether the run plan stands open. Newest wins field
 * by field, so a theme chosen on one Mac while another chose a favourite
 * keeps both. Each host keeps one record (remote/appearanceSync.ts) and its
 * windows keep theirs in localStorage, which boot paints from.
 */

export const THEME_PREFERENCES = ['dark', 'light', 'system'] as const
export type ThemePreferenceValue = (typeof THEME_PREFERENCES)[number]

const stamped = <T extends z.ZodType>(value: T) => z.object({ value, at: z.number() })

export const AppearanceSchema = z.object({
  code: stamped(z.enum(THEME_PREFERENCES)).optional(),
  work: stamped(z.enum(THEME_PREFERENCES)).optional(),
  /** Provider id → model id; a provider a build does not know is dropped on its read. */
  defaultModels: stamped(z.record(z.string(), z.string())).optional(),
  favorites: stamped(z.array(z.string())).optional(),
  /** One Docket's master page shows the Work log (docs/agents/one-docket.md "The master page"); absent is shown. */
  workLog: stamped(z.boolean()).optional(),
  /** A master's run plan stands open (true) or as its one line (docs/agents/run-plan.md "The card"); absent until he first chooses. */
  runPlan: stamped(z.boolean()).optional()
})
export type Appearance = z.infer<typeof AppearanceSchema>
export type AppearanceField = keyof Appearance
export const APPEARANCE_FIELDS: readonly AppearanceField[] = ['code', 'work', 'defaultModels', 'favorites', 'workLog', 'runPlan']

/**
 * The stamp of a value a window held before its choices were stamped: older
 * than any choice made since, so the first record to reach a host stands and
 * a later choice anywhere wins over it.
 */
export const UNSTAMPED_AT = 1

/** Each field of `incoming` newer than `current`'s, taken; a tie keeps `current`. `changed` names what moved. */
export function mergeAppearance(current: Appearance, incoming: Appearance): { appearance: Appearance; changed: AppearanceField[] } {
  const appearance: Appearance = { ...current }
  const changed: AppearanceField[] = []
  for (const field of APPEARANCE_FIELDS) {
    const theirs = incoming[field]
    if (!theirs || theirs.at <= (current[field]?.at ?? 0)) continue
    ;(appearance as Record<AppearanceField, unknown>)[field] = theirs
    changed.push(field)
  }
  return { appearance, changed }
}

/** A stored or sent record, read leniently: a field that does not parse is left out, never the whole record. */
export function parseAppearance(value: unknown): Appearance {
  if (!value || typeof value !== 'object') return {}
  const out: Appearance = {}
  const shape = AppearanceSchema.shape
  for (const field of APPEARANCE_FIELDS) {
    const parsed = shape[field].safeParse((value as Record<string, unknown>)[field])
    if (parsed.success && parsed.data) (out as Record<AppearanceField, unknown>)[field] = parsed.data
  }
  return out
}
