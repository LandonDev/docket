import { z } from 'zod'

/**
 * Appshots (M10): double-tap ⌘ anywhere on macOS → the frontmost window of
 * the app you're in lands in a composer as one appshot attachment —
 * screenshot + the window's accessibility text.
 */

export const AppshotDestinationSchema = z.enum(['automatic', 'last-chat', 'new-chat'])
export type AppshotDestination = z.infer<typeof AppshotDestinationSchema>

/** What a double ⌘ does: `aim` holds the screen still for marks (Capture, docs/agents/capture.md); `shot` is the
 *  appshot as it was, the front window at once. */
export const AppshotOnDoubleSchema = z.enum(['aim', 'shot'])
export type AppshotOnDouble = z.infer<typeof AppshotOnDoubleSchema>

export const AppshotSettingsSchema = z.object({
  enabled: z.boolean(),
  destination: AppshotDestinationSchema,
  sound: z.boolean(),
  /** Absent in what an older build saved or sent: it aims. */
  onDouble: AppshotOnDoubleSchema.default('aim'),
  /** A key of his own that starts an aim, as an Electron accelerator; none until he sets one. It needs no grant. */
  key: z.string().max(64).nullable().default(null)
})
export type AppshotSettings = z.infer<typeof AppshotSettingsSchema>

export { DEFAULT_APPSHOT_SETTINGS } from './appshotDefaults'
