import { z } from 'zod'
import { CrossHostCallerSchema } from './contract-crosshost'

/**
 * A thread's add-on sign-in on the host with the person's browser
 * (docs/agents/add-ons.md "Threads set it up"): a box thread asks its Mac
 * over `peer.call`; the Mac signs in, and accountSync hands the grant to the
 * box as it does for a sign-in pressed in Settings.
 */

/** A Mac that signs in to add-ons for a linked host's threads. */
export const ADDON_SIGN_IN_OFFER = 'addon-sign-in'
export const ADDON_SIGN_IN_PEER_METHODS = ['addons.signIn', 'addons.signInCancel'] as const
export type AddonSignInPeerMethod = (typeof ADDON_SIGN_IN_PEER_METHODS)[number]
export const isAddonSignInPeerMethod = (method: string): method is AddonSignInPeerMethod =>
  (ADDON_SIGN_IN_PEER_METHODS as readonly string[]).includes(method)

export const AddonSignInCallerSchema = CrossHostCallerSchema.pick({ environmentId: true, sessionId: true })
export const AddonSignInArgsSchema = z
  .object({
    id: z.string().min(1).max(100),
    /** The add-on's name, for the Mac's words while its copy of the row has not come yet. */
    name: z.string().min(1).max(100),
    /** How long the call waits for the outcome before it answers `waiting`. */
    waitMs: z.number().int().min(0).max(10 * 60_000),
    /** Only wait on a sign-in already running; never start one (`none` when there is none). */
    joinOnly: z.boolean()
  })
  .strict()
export const AddonSignInParamsSchema = z.object({ caller: AddonSignInCallerSchema, args: AddonSignInArgsSchema })
export const AddonSignInCancelParamsSchema = z.object({
  caller: AddonSignInCallerSchema,
  args: z.object({ id: z.string().min(1).max(100) }).strict()
})
export type AddonSignInCaller = z.infer<typeof AddonSignInCallerSchema>
export type AddonSignInArgs = z.infer<typeof AddonSignInArgsSchema>
export type AddonSignInCallParams = z.infer<typeof AddonSignInParamsSchema> | z.infer<typeof AddonSignInCancelParamsSchema>

/** What a wait on a sign-in came to; `error` is a line of addonGrantWords.ts, never a value. */
export type AddonSignInWait =
  | { outcome: 'signed-in' }
  | { outcome: 'failed'; error: string }
  | { outcome: 'cancelled' }
  | { outcome: 'waiting'; joined: boolean }
  | { outcome: 'none' }
export type AddonSignInCancel = 'cancelled' | 'none' | 'not-yours'
