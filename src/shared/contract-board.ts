import { z } from 'zod'
import { BoardOps, type Board } from './board'
import { MadeScopeSchema } from './contract-resources-made'

// Boards (`.tcboard`) in Resources: his window's calls. A thread edits through `board_edit` (app.resource).
// Only his window may call these (needClear), like resources.made.*.

const id = z.string().min(1).max(256)

/** What an open, an edit and an undo answer: the board as it now stands, and what was refused in words. */
export interface BoardAnswer {
  id: string
  board: Board
  refused: string[]
  /** Ids the edit made, in op order. */
  ids: string[]
  /** Set when the file did not read as a board: it opens as it was last read, and every edit is refused with these words. */
  readOnly?: string
}

/** The board as it stood before one thread's save, kept in Docket's own data so he can put it back. */
export interface BoardVersion {
  n: number
  /** When the thread's save that followed it landed. */
  at: number
  /** The thread whose save replaced it, and its title then. */
  by: string
  byTitle: string
  rev: number
}

/** Sent to every window that opened a board when anyone changes it. `by` is the thread's id, or '' for him. */
export type BoardPush = { push: 'board-changed'; id: string; rev: number; by: string; changed: string[] }

export const BoardRequestSchemas = [
  z.object({ id: z.string(), method: z.literal('resources.board.open'), params: z.object({ id }) }),
  z.object({ id: z.string(), method: z.literal('resources.board.edit'), params: z.object({ id, ops: BoardOps }) }),
  z.object({ id: z.string(), method: z.literal('resources.board.undo'), params: z.object({ id }) }),
  // → { versions: BoardVersion[] }, newest first.
  z.object({ id: z.string(), method: z.literal('resources.board.versions'), params: z.object({ id }) }),
  // → BoardAnswer: the kept version becomes the board (itself kept first, so a restore can be undone the same way).
  z.object({ id: z.string(), method: z.literal('resources.board.restore'), params: z.object({ id, n: z.number().int().min(0).max(1e9) }) }),
  // → { id }: a new empty board in the scope's Resources folder.
  z.object({ id: z.string(), method: z.literal('resources.board.make'), params: z.object({ scope: MadeScopeSchema, title: z.string().trim().min(1).max(200) }) })
] as const
