import type { ClientRequest } from '@shared/contract'
import type { RepoCheckpoints } from './checkpointRepos'

type Outcome = { handled: true; result: unknown } | { handled: false }
const result = (value: unknown): Outcome => ({ handled: true, result: value ?? null })

export const UNDO_OFF = 'Undo is off in this version, because it could delete a file of yours. Nothing was changed.'

/** The three `checkpoint.*` WS methods; the host finds the thread's cwd. */
export async function handleCheckpoint(req: ClientRequest, turns: Pick<RepoCheckpoints, 'status' | 'keep'>): Promise<Outcome> {
  switch (req.method) {
    case 'checkpoint.status':
      return result(await turns.status(req.params.sessionId, req.params.repos))
    case 'checkpoint.undo':
      // Off here, on the host, so a window or a phone of any version is refused: Undo can still delete a file of the
      // person's (docs/agents/shape-that-scales.md, checkpoints). It comes back with the copy it makes first.
      throw new Error(UNDO_OFF)
    case 'checkpoint.keep':
      return result(await turns.keep(req.params.sessionId, req.params.relative, req.params.repos))
    default:
      return { handled: false }
  }
}
