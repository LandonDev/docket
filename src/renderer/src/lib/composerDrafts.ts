import type { ComposerSegment } from '../chrome/ComposerInput'
import type { Attachment } from './session'

/** What a thread's composer held when its pane went away; the next mount
 *  of that thread's composer takes it back, chips and attachments intact. */
export type ComposerDraft = { segments: ComposerSegment[]; attachments: Attachment[] }

const drafts = new Map<string, ComposerDraft>()

export function saveComposerDraft(sessionId: string, draft: ComposerDraft): void {
  const empty =
    draft.attachments.length === 0 &&
    draft.segments.every((s) => 'text' in s && s.text.trim().length === 0)
  if (empty) drafts.delete(sessionId)
  else drafts.set(sessionId, draft)
}

export function takeComposerDraft(sessionId: string): ComposerDraft | undefined {
  const draft = drafts.get(sessionId)
  drafts.delete(sessionId)
  return draft
}

const takers = new Map<string, (files: Attachment[]) => void>()

/** Work's "Add to the thread as a file" (work/canvas/openOutside.tsx). */
export function takeComposerFiles(sessionId: string, take: (files: Attachment[]) => void): () => void {
  takers.set(sessionId, take)
  return () => {
    if (takers.get(sessionId) === take) takers.delete(sessionId)
  }
}

export function giveComposerFiles(sessionId: string, files: Attachment[]): void {
  const take = takers.get(sessionId)
  if (take) return take(files)
  const draft = drafts.get(sessionId)
  drafts.set(sessionId, { segments: draft?.segments ?? [], attachments: [...(draft?.attachments ?? []), ...files] })
}

// A refusal belongs to the sending field, even after focus moves to another split.
type Restore = (draft: ComposerDraft, reason: string) => void
const restorers = new Map<string, Restore>()

export function onRefusedDraft(id: string, restore: Restore): () => void {
  restorers.set(id, restore)
  return () => {
    if (restorers.get(id) === restore) restorers.delete(id)
  }
}

export function restoreRefusedDraft(id: string, draft: ComposerDraft, reason: string): void {
  restorers.get(id)?.(draft, reason)
}
