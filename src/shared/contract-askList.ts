import { z } from 'zod'
import { ASK_SAID_MAX, ASK_STATES, ASK_WHY_MAX, ASK_WORDS_MAX, ASKS_PER_CALL_MAX, AskEventSchema, type AskEvent } from './askList'

/**
 * The ask list on the wire (docs/agents/asks-list.md).
 *
 *   askList.get    a window of his, or one of his computers: every event this host holds; `watch` follows changes
 *   askList.set    one of his computers alone: events to merge (remote/askListSync.ts)
 *   askList.press  his own window alone: Still wrong, reword, merge, delete
 *   app.noteAsks   a thread's `note_asks` tool, from the bridge: record asks, move them, or list them
 *
 * A change reaches a watcher as the `askList` push, holding only the events that are new.
 */

const id = z.string().min(1).max(256)
const words = z.string().trim().min(1).max(ASK_WORDS_MAX)
const said = z.string().trim().min(1).max(ASK_SAID_MAX)

/** One thing he asked for, as a thread records it. */
export const AskNoteSchema = z.object({
  words,
  /** his exact words */
  said: said.optional(),
  /** the ask this repeats; absent, the same words in the same workspace join their line */
  id: id.optional(),
  /** a picture that proves or shows it: a png, jpg, webp or gif among the thread's own files */
  picture: z.string().min(1).max(1024).optional()
})
export type AskNote = z.infer<typeof AskNoteSchema>

/** Where an ask stands now, as a thread says it: heard, building, review or dropped (a proposal he confirms). Any
 *  state parses, so a thread that says landed or shipped is told why not in words (askList.ts `noteAsks`). */
export const AskMoveSchema = z.object({
  id,
  state: z.enum(ASK_STATES),
  /** dropped: why, in one line */
  why: z.string().trim().min(1).max(ASK_WHY_MAX).optional(),
  /** the review's score, 0 to 10 */
  score: z.number().min(0).max(10).optional(),
  /** the thread that has it now, by its id; absent, the caller where it is a batch's thread */
  thread: id.optional(),
  picture: z.string().min(1).max(1024).optional()
})
export type AskMove = z.infer<typeof AskMoveSchema>

export const NoteAsksSchema = z.object({
  asks: z.array(AskNoteSchema).max(ASKS_PER_CALL_MAX).optional(),
  moves: z.array(AskMoveSchema).max(ASKS_PER_CALL_MAX).optional()
})
export type NoteAsks = z.infer<typeof NoteAsksSchema>

/** What only he does, from a window of his. */
export const AskPressSchema = z.discriminatedUnion('press', [
  z.object({ press: z.literal('wrong'), id, said: said.optional() }),
  /** what is still wrong, typed after the press */
  z.object({ press: z.literal('note'), id, said }),
  z.object({ press: z.literal('words'), id, words }),
  z.object({ press: z.literal('join'), id, into: id }),
  z.object({ press: z.literal('remove'), id }),
  /** his yes or no to a thread's proposal to drop it */
  z.object({ press: z.literal('drop'), id }),
  z.object({ press: z.literal('keep'), id })
])
export type AskPress = z.infer<typeof AskPressSchema>

export const AskListAnswerSchema = z.object({ askList: z.array(AskEventSchema) })
export type AskListAnswer = { askList: AskEvent[] }
export type AskListPush = { push: 'askList'; askList: AskEvent[] }

export const ASK_LIST_FEATURE = 'askList'

/** note_asks (apptools.ts; the bridge's copy in scripts/app-mcp-bridge.mjs, kept equal by app-bridge.test.ts). */
export const NOTE_ASKS_TOOL_NAME = 'note_asks'
export const NOTE_ASKS_DESCRIPTION =
  "Keep the person's list of what they asked for (their Asks page). `asks` records what their message asks for, one short line each; `moves` says where an ask of this workspace stands. With neither, it lists this workspace's asks and their ids. The app marks an ask landed when its thread's branch lands, and shipped when the batch releases."
export const NOTE_ASKS_PARAMS = {
  asks: "Each: `words` (one short line, theirs), `said` (their exact words), `id` (the ask it repeats), `picture` (a file of yours that shows it).",
  moves: "Each: `id`, `state` (heard, building, review, or dropped: a proposal they confirm), `why` (dropped), `score` (a review, 0 to 10), `thread` (who has it now), `picture` (the proof)."
} as const

/**
 * A call's arguments as the tool lists them: two lists of loose objects, so the schema every thread carries stays
 * small (src/shared/promptBudget.ts). `readNoteAsks` is where they are checked, with words a thread can act on.
 */
export const LooseNoteAsksSchema = z.object({
  asks: z.array(z.record(z.string(), z.unknown())).optional(),
  moves: z.array(z.record(z.string(), z.unknown())).optional()
})

export function readNoteAsks(args: unknown): NoteAsks | string {
  const read = NoteAsksSchema.safeParse(args)
  if (read.success) return read.data
  const [issue] = read.error.issues
  const at = issue.path.map((part) => (typeof part === 'number' ? `[${part}]` : `.${String(part)}`)).join('').replace(/^\./, '')
  return `refused: ${at || 'the arguments'}: ${issue.message}. Nothing was recorded.`
}

export const AskListRequestSchemas = [
  z.object({ id: z.string(), method: z.literal('askList.get'), params: z.object({ watch: z.boolean().optional() }).optional() }),
  z.object({ id: z.string(), method: z.literal('askList.set'), params: z.object({ askList: z.array(z.unknown()) }) }),
  z.object({ id: z.string(), method: z.literal('askList.press'), params: AskPressSchema }),
  z.object({ id: z.string(), method: z.literal('app.noteAsks'), params: LooseNoteAsksSchema.extend({ sessionId: z.string() }) })
] as const
