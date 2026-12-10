import { z } from 'zod'
import { AppearanceSchema, type Appearance } from './appearanceSync'

// Themes and the composer's models on every computer (appearanceSync.ts, remote/appearanceSync.ts): a window's
// choice and the peer leg are the same write, a record merged field by field, newest wins.

export const AppearanceRequestSchemas = [
  /** → { appearance }: this host's record. */
  z.object({ id: z.string(), method: z.literal('appearance.get'), params: z.object({}).optional() }),
  /** → { appearance }: the record after the merge. A given or managed computer's link is refused: it follows and writes none. */
  z.object({ id: z.string(), method: z.literal('appearance.set'), params: z.object({ appearance: AppearanceSchema }) })
] as const

/** To every client socket when a field moved, a peer link's too: windows repaint, a follower takes the newer fields. */
export type AppearancePush = { push: 'appearance'; appearance: Appearance }
