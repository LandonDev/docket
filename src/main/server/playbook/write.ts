import { randomBytes } from 'node:crypto'
import type { Principal } from '@shared/capabilities'
import { addLine, type LineReach, type PlaybookLine, type PlaybookPage } from '@shared/playbook/page'
import type { RulesSync } from '../remote/rulesSync'
import { playbookPressRefusal } from './press'

/** A write of his page as the host's request switch takes it (contract.ts `playbook.set`, `playbook.addLine`). */
export type PlaybookWrite =
  | { method: 'playbook.set'; params: { workspaceId: string | null; page: PlaybookPage | null } }
  | { method: 'playbook.addLine'; params: { workspaceId: string | null; text: string; reach?: LineReach; from?: PlaybookLine['from'] } }

export interface PlaybookWriteDeps {
  registry: { getPlaybook(workspaceId: string | null): PlaybookPage | null; setPlaybook(workspaceId: string | null, page: PlaybookPage | null): void }
  rulesSync: Pick<RulesSync, 'forward' | 'forwardAddLine'>
  now?: () => number
}

/**
 * His page written, on whichever computer the press came to (index.ts calls this, and the box runs it for a line a
 * linked computer forwards): his press alone (press.ts), a whole page to the box first and followed back, a line to
 * the box as itself and appended there to the page it holds. Answers the page as this computer now holds it.
 */
export async function writePlaybook(req: PlaybookWrite, principal: Principal, at: { desktop: boolean; peer: boolean }, deps: PlaybookWriteDeps): Promise<{ page: PlaybookPage | null }> {
  const refusal = playbookPressRefusal(principal, at)
  if (refusal) throw new Error(refusal)
  const { workspaceId } = req.params
  if (req.method === 'playbook.set') {
    if (!(await deps.rulesSync.forward('playbook.set', workspaceId, req.params.page))) deps.registry.setPlaybook(workspaceId, req.params.page)
  } else {
    const { text, reach, from } = req.params
    if (!(await deps.rulesSync.forwardAddLine(workspaceId, { text, ...(reach ? { reach } : {}), ...(from ? { from } : {}) }))) {
      const added = addLine(deps.registry.getPlaybook(workspaceId), req.params, { id: `pl_${randomBytes(6).toString('hex')}`, now: (deps.now ?? Date.now)() })
      if (typeof added === 'string') throw new Error(added)
      deps.registry.setPlaybook(workspaceId, added)
    }
  }
  return { page: deps.registry.getPlaybook(workspaceId) }
}
