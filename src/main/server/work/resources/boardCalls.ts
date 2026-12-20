import type { Principal } from '@shared/capabilities'
import type { BoardRequestSchemas } from '@shared/contract-board'
import type { z } from 'zod'
import { needClearRefusal } from '../../needClear'
import type { ResourceHost } from './host'

type BoardRequest = z.infer<(typeof BoardRequestSchemas)[number]>

/**
 * His window's board calls (resources.board.*). Only his window may make them, as resources.made.change: never a
 * thread's socket, a computer's link or another agent's key. A thread edits through `board_edit` alone.
 */
export async function boardCall(req: BoardRequest, who: { principal: Principal; desktop: boolean; peer: boolean }, home: Pick<ResourceHost, 'boards' | 'makeBoard'>) {
  if (needClearRefusal(who.principal, who)) throw new Error('Only your window can open or change Resources.')
  const p = req.params as unknown as Record<string, never>
  const answer =
    req.method === 'resources.board.make' ? await home.makeBoard(p.scope, p.title)
    : req.method === 'resources.board.open' ? await home.boards.open(p.id)
    : req.method === 'resources.board.edit' ? await home.boards.edit(p.id, '', p.ops, 'You')
    : req.method === 'resources.board.undo' ? await home.boards.undo(p.id, '', 'You')
    : req.method === 'resources.board.versions' ? home.boards.versions(p.id)
    : await home.boards.restore(p.id, p.n)
  const { before: _before, ...result } = answer as typeof answer & { before?: number }
  return result
}
