import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Principal } from '@shared/capabilities'
import type { ClientRequest } from '@shared/contract'
import { FACT_DAYS } from '@shared/playbook/facts'
import { addLine, type PlaybookPage } from '@shared/playbook/page'
import type { SuggestionDecisionResult, SuggestionsResult } from '@shared/playbook/suggestions'
import type { RulesSync } from '../remote/rulesSync'
import { evidenceFor } from './evidence'
import { playbookPressRefusal, PLAYBOOK_NOT_HIM } from './press'
import { DAY, suggest, textKey } from './suggest'

export type SuggestionRequest = Extract<ClientRequest, { method: `playbook.suggestions.${string}` }>
export type SuggestionResult = SuggestionsResult | SuggestionDecisionResult

interface PageStore {
  getPlaybook(workspaceId: string | null): PlaybookPage | null
  setPlaybook(workspaceId: string, page: PlaybookPage): void
}

/**
 * Open suggestions are derived on read. Keep no second copy of a message, and no writable list of candidates.
 * One decision per text on the page's home. Older clients can replace a page without replacing these marks.
 */
export class PlaybookSuggestions {
  constructor(
    private readonly db: DatabaseSync,
    private readonly pages: PageStore,
    private readonly keyOf: (id: string) => string | undefined,
    private readonly clock: () => number = Date.now
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS playbook_suggestions (
      workspace_id TEXT NOT NULL, text_key TEXT NOT NULL, state TEXT NOT NULL, decided_at INTEGER NOT NULL,
      PRIMARY KEY (workspace_id,text_key)
    )`)
  }

  async handle(
    req: SuggestionRequest,
    principal: Principal,
    at: { desktop: boolean; peer: boolean },
    sync: Pick<RulesSync, 'forwardSuggestion'>
  ): Promise<SuggestionResult> {
    // Only an own computer's registered link can relay its host's judgement. Never take a peer flag in params.
    if (
      at.peer &&
      (principal.kind !== 'remote' ||
        principal.audience !== 'client' ||
        principal.caps.includes('pending') ||
        (!principal.caps.includes('admin') && !principal.caps.includes('own')))
    )
      throw new Error(PLAYBOOK_NOT_HIM)
    const refusal = playbookPressRefusal(principal, at)
    if (refusal) throw new Error(refusal)
    const remote = await sync.forwardSuggestion(req)
    if (remote) return remote
    const { workspaceId } = req.params
    const key = this.keyOf(workspaceId)
    if (!key) throw new Error('This workspace is no longer here.')
    const now = this.clock()
    const batches = await evidenceFor(this.db, workspaceId, key, now, at.desktop)
    if (key !== this.keyOf(workspaceId)) throw new Error('The workspace changed. Open its suggestions again.')

    // Read every mutable field after the last await. Two concurrent presses append to the current page in turn.
    const marks = this.db
      .prepare('SELECT text_key, decided_at FROM playbook_suggestions WHERE workspace_id=? AND decided_at>=?')
      .all(workspaceId, now - FACT_DAYS * DAY) as { text_key: string; decided_at: number }[]
    const decisions = new Map(marks.map((m) => [m.text_key, m.decided_at]))
    const everywhere = this.pages.getPlaybook(null)
    let page = this.pages.getPlaybook(workspaceId)
    const current = () => suggest(batches, [everywhere, page], decisions, now, workspaceId)
    const suggestions = current()
    if (req.method === 'playbook.suggestions.list') return { suggestions }

    const proposal = suggestions.find((s) => s.id === req.params.id)
    if (!proposal) throw new Error('This suggestion changed. Open the list again.')
    const decidedAt = this.clock()
    const state = req.method === 'playbook.suggestions.accept' ? 'added' : 'dismissed'
    if (req.method === 'playbook.suggestions.accept') {
      const added = addLine(
        page,
        { text: proposal.text, reach: req.params.reach ?? proposal.reach },
        { id: `pl_${randomBytes(6).toString('hex')}`, now: decidedAt }
      )
      if (typeof added === 'string') throw new Error(added)
      page = added
    }
    const hash = textKey(proposal.text)
    // server/index.ts gives us the same openDb handle that backs the registry's Store.
    // setPlaybook writes synchronously on it, so a failed page write rolls back both rows.
    this.db.exec('SAVEPOINT playbook_decision')
    try {
      this.db.prepare('DELETE FROM playbook_suggestions WHERE workspace_id=? AND decided_at<?').run(workspaceId, now - FACT_DAYS * DAY)
      this.db
        .prepare(
          `INSERT INTO playbook_suggestions VALUES (?,?,?,?)
        ON CONFLICT(workspace_id,text_key) DO UPDATE SET state=excluded.state, decided_at=excluded.decided_at
        WHERE excluded.decided_at>=playbook_suggestions.decided_at`
        )
        .run(workspaceId, hash, state, decidedAt)
      if (state === 'added' && page) this.pages.setPlaybook(workspaceId, page)
      this.db.exec('RELEASE playbook_decision')
    } catch (error) {
      this.db.exec('ROLLBACK TO playbook_decision; RELEASE playbook_decision')
      throw error
    }
    decisions.set(hash, decidedAt)
    return { page, suggestions: current() }
  }
}
