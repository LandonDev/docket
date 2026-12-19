import { createHash } from 'node:crypto'
import type { SessionMeta } from '@shared/events'
import { masterPlaybookBlock, pageBase, readPage, type PlaybookPage } from '@shared/playbook/page'
import type { EffectiveRules } from '@shared/standingRules'

/**
 * His playbook page on the host (docs/agents/master-playbook.md; shapes and words in src/shared/playbook/).
 *
 * Stored in `settings` as `playbook` (everywhere) and `playbook:<workspaceId>` (a workspace), written through the
 * registry's synced setter so a linked computer follows the box (remote/rulesSync.ts, kind `playbook`). Read three
 * ways: as the base of every top master's standing rules (`base`, masterRules.ts), as the `## His playbook` block a
 * top master reads after its own (`block`, orchestration.ts masterMechanicsFor), and as what a running master is
 * told once when the page moved since it last read it (`catchUp`, SessionRegistry.takeNotices).
 *
 * What a master last read is kept as a digest, `playbookHeard:<masterId>`: written when its prompt is built with the
 * block (a harness's start, a Codex or Muse master's first message) and when a notice carrying it was handed over.
 */

export const PAGE_KEY = 'playbook'
export const HEARD_PREFIX = 'playbookHeard:'

export interface PagesDeps {
  getSetting(key: string): string | null
  /** The registry's synced setter: a change wakes the computers that follow this one. */
  setSynced(key: string, value: string | null): void
  setSetting(key: string, value: string | null): void
  /** The workspace a thread is in: its project's, else its own row's. */
  workspaceOf(session: SessionMeta): string | null
  isWork(session: SessionMeta): boolean
}

const digest = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 32)

export class PlaybookPages {
  constructor(private readonly deps: PagesDeps) {}

  keyOf(workspaceId: string | null): string {
    return workspaceId ? `${PAGE_KEY}:${workspaceId}` : PAGE_KEY
  }

  get(workspaceId: string | null): PlaybookPage | null {
    const raw = this.deps.getSetting(this.keyOf(workspaceId))
    if (!raw) return null
    try {
      return readPage(JSON.parse(raw))
    } catch {
      return null
    }
  }

  /** null, or a page that holds nothing, clears the scope. */
  set(workspaceId: string | null, page: PlaybookPage | null): void {
    const clean = page ? readPage(page) : null
    this.deps.setSynced(this.keyOf(workspaceId), clean ? JSON.stringify(clean) : null)
  }

  private pagesOf(master: SessionMeta): [PlaybookPage | null, PlaybookPage | null] {
    const ws = this.deps.workspaceOf(master)
    return [this.get(null), ws && !ws.startsWith('gone:') ? this.get(ws) : null]
  }

  /** The two levels a top master's chain is laid on. */
  base(master: SessionMeta): EffectiveRules {
    return pageBase(...this.pagesOf(master))
  }

  /** The block a top master reads after its own; '' for an empty page. Building it marks it read. */
  block(master: SessionMeta): string {
    const text = this.text(master)
    this.markHeard(master.id, text)
    return text
  }

  private text(master: SessionMeta): string {
    return masterPlaybookBlock(...this.pagesOf(master), { work: this.deps.isWork(master) })
  }

  /**
   * Ahead of a top master's next message: his page as it now reads, once, when it moved since the master last read
   * it (or it never read one and the page holds something). `heard` is called once the send was handed over.
   */
  catchUp(master: SessionMeta): { text: string; heard: () => void } | null {
    const now = this.text(master)
    const was = this.deps.getSetting(`${HEARD_PREFIX}${master.id}`)
    if (was === digest(now) || (was === null && !now)) return null
    const text = now
      ? `<his-playbook>\n${was === null ? 'His playbook, as it stands:' : 'He changed his playbook. It now reads:'}\n\n${now}\n</his-playbook>`
      : '<his-playbook>\nHe cleared his playbook: nothing of it stands now.\n</his-playbook>'
    return { text, heard: () => this.markHeard(master.id, now) }
  }

  /** Its window was squeezed and its first message is gone (Codex, Muse): it reads the page whole again next time. */
  forget(masterId: string): void {
    if (this.deps.getSetting(`${HEARD_PREFIX}${masterId}`) !== null) this.deps.setSetting(`${HEARD_PREFIX}${masterId}`, null)
  }

  private markHeard(masterId: string, text: string): void {
    const kept = this.deps.getSetting(`${HEARD_PREFIX}${masterId}`)
    // A master that never read a page and reads none now keeps no row.
    if (!text && kept === null) return
    const value = digest(text)
    if (kept !== value) this.deps.setSetting(`${HEARD_PREFIX}${masterId}`, value)
  }
}
