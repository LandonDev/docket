import type { ComposerSegment } from '../chrome/ComposerInput'
import type { Attachment } from './session'

/** What a thread's composer held when its pane went away; the next mount
 *  of that thread's composer takes it back, chips and attachments intact. */
export type ComposerDraft = { segments: ComposerSegment[]; attachments: Attachment[] }

const drafts = new Map<string, ComposerDraft>()

function isEmpty(draft: ComposerDraft): boolean {
  return draft.attachments.length === 0 && draft.segments.every((s) => 'text' in s && s.text.trim().length === 0)
}

export function saveComposerDraft(sessionId: string, draft: ComposerDraft): void {
  if (isEmpty(draft)) drafts.delete(sessionId)
  else drafts.set(sessionId, draft)
}

/**
 * A thread whose composer holds words a tool wrote (the sister's "Tell the master" draft, any draft not typed by
 * him): the mark lasts until that thread's next send, and that send never carries a go (oneDocket/features/justGo.tsx).
 * Whatever writes a draft into his composer calls `noteWrittenDraft` as it writes.
 */
const written = new Set<string>()

export function noteWrittenDraft(sessionId: string): void {
  written.add(sessionId)
}

/** Whether the composer of `sessionId` holds a draft a tool wrote; a send ends the mark (`takeWrittenDraft`). */
export function takeWrittenDraft(sessionId: string): boolean {
  return written.delete(sessionId)
}

export function takeComposerDraft(sessionId: string): ComposerDraft | undefined {
  const draft = drafts.get(sessionId)
  drafts.delete(sessionId)
  return draft
}

// A covered composer can remain mounted while another one edits the
// same thread. On close, resume the previous owner only if still mounted.
function register<T>(owners: Map<string, T[]>, id: string, owner: T) {
  const stack = owners.get(id) ?? []
  stack.push(owner)
  owners.set(id, stack)
  return () => {
    const index = stack.indexOf(owner)
    if (index < 0) return
    stack.splice(index, 1)
    if (!stack.length) owners.delete(id)
  }
}

const takers = new Map<string, ((files: Attachment[]) => void)[]>()

/** Work's "Add to the thread as a file" (work/canvas/openOutside.tsx). */
export function takeComposerFiles(sessionId: string, take: (files: Attachment[]) => void): () => void {
  return register(takers, sessionId, take)
}

export function giveComposerFiles(sessionId: string, files: Attachment[]): void {
  const take = takers.get(sessionId)?.at(-1)
  if (take) return take(files)
  const draft = drafts.get(sessionId)
  drafts.set(sessionId, { segments: draft?.segments ?? [], attachments: [...(draft?.attachments ?? []), ...files] })
}

// A mounted field knows about changes since its last draft save. A refusal
// belongs to that field even after focus moves to another split.
type DraftField = {
  hasChips: () => boolean
  take?: () => ComposerDraft
  restore: (draft: ComposerDraft, reason: string) => void
}
const fields = new Map<string, DraftField[]>()

export function registerDraftField(id: string, field: DraftField): () => void {
  return register(fields, id, field)
}

export function draftField(id: string): DraftField | undefined {
  return fields.get(id)?.at(-1)
}

// Run before the new field mounts and release after its layout cleanup
// saves the edited draft. A send leaves no draft to restore. A draft the
// store already holds stays, before the owner's: an empty owner must not
// delete it.
export function borrowComposerDraft(id: string) {
  const owner = draftField(id)
  if (!owner?.take) return
  const mine = owner.take()
  const stored = drafts.get(id)
  if (!stored) saveComposerDraft(id, mine)
  else if (!isEmpty(mine))
    drafts.set(id, {
      segments: [...stored.segments, { text: '\n\n' }, ...mine.segments],
      attachments: [...stored.attachments, ...mine.attachments]
    })
  return () => {
    if (draftField(id) !== owner) return
    const edited = takeComposerDraft(id)
    if (edited) owner.restore(edited, '')
  }
}

// A message a thread's composer sent, told to whoever waits for it: the sister's Tell the master
// (oneDocket/features/sister/tell.ts) brings him back to her page after he sends the words it drafted. A listener
// only hears; it cannot hold, change or send anything.
const sentListeners = new Map<string, Set<(text: string) => void>>()

export function onComposerSent(sessionId: string, listen: (text: string) => void): () => void {
  const set = sentListeners.get(sessionId) ?? new Set()
  set.add(listen)
  sentListeners.set(sessionId, set)
  return () => {
    set.delete(listen)
    if (!set.size) sentListeners.delete(sessionId)
  }
}

export function noteComposerSent(sessionId: string, text: string): void {
  for (const listen of [...(sentListeners.get(sessionId) ?? [])]) listen(text)
}
