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

// A mounted field knows about changes since its last draft save. A refusal
// belongs to that field even after focus moves to another split.
type DraftField = {
  hasChips: () => boolean
  restore: (draft: ComposerDraft, reason: string) => void
}
const fields = new Map<string, DraftField>()

export function registerDraftField(id: string, field: DraftField): () => void {
  fields.set(id, field)
  return () => {
    if (fields.get(id) === field) fields.delete(id)
  }
}

export function draftField(id: string): DraftField | undefined {
  return fields.get(id)
}
