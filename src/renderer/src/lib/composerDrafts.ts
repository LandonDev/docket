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
  keepComposerDraft(sessionId, draft)
}

/**
 * A thread's unsent words across a reload of its window (docs/agents/renderer-over-time.md "A window that stops
 * answering"): a copy in sessionStorage, which lasts as long as the window and outlives a reload of its page and the
 * end of its page's process. The composer writes it in the quiet after a keystroke, never on one, and when its pane
 * goes; a send or an emptied box removes it. Pasted bytes are not kept, as in a project's draft: only words, chips
 * and files that have a path.
 */
const KEPT_PREFIX = 'composer.kept.v1:'
/** The most threads whose words are kept; the oldest goes first. */
export const KEPT_MAX = 40
/** Words past this are not kept: sessionStorage is small and is written whole. */
const KEPT_BYTES_MAX = 400_000

/** What storage may hold of an attachment: never bytes or a preview URL. */
export function storable(file: Attachment): Attachment {
  const { data: _data, blob: _blob, previewUrl: _url, ...rest } = file
  return rest
}

const keptStore = (): Storage | null => {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage
  } catch {
    return null
  }
}

export function keepComposerDraft(sessionId: string, draft: ComposerDraft): void {
  const store = keptStore()
  if (!store) return
  const key = KEPT_PREFIX + sessionId
  try {
    const kept = { segments: draft.segments, attachments: draft.attachments.filter((file) => file.path).map(storable) }
    if (isEmpty(kept)) return store.removeItem(key)
    const body = JSON.stringify({ at: Date.now(), ...kept })
    if (body.length > KEPT_BYTES_MAX) return store.removeItem(key)
    const fresh = store.getItem(key) === null
    store.setItem(key, body)
    if (fresh) pruneKept(store)
  } catch {
    // a full or closed store keeps nothing: the words are still in the box
  }
}

export function dropKeptDraft(sessionId: string): void {
  try {
    keptStore()?.removeItem(KEPT_PREFIX + sessionId)
  } catch {
    // nothing kept, nothing to drop
  }
}

function readKept(store: Storage, key: string): (ComposerDraft & { at: number }) | undefined {
  try {
    const raw = JSON.parse(store.getItem(key) ?? 'null') as { at?: unknown; segments?: unknown; attachments?: unknown } | null
    if (!raw || !Array.isArray(raw.segments) || !Array.isArray(raw.attachments)) return undefined
    return { at: typeof raw.at === 'number' ? raw.at : 0, segments: raw.segments as ComposerSegment[], attachments: raw.attachments as Attachment[] }
  } catch {
    return undefined
  }
}

function pruneKept(store: Storage): void {
  const keys: string[] = []
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i)
    if (key?.startsWith(KEPT_PREFIX)) keys.push(key)
  }
  if (keys.length <= KEPT_MAX) return
  const byAge = keys.map((key) => ({ key, at: readKept(store, key)?.at ?? 0 })).sort((a, b) => a.at - b.at)
  for (const { key } of byAge.slice(0, keys.length - KEPT_MAX)) store.removeItem(key)
}

/** The words kept for a thread in this window, if any. */
export function keptComposerDraft(sessionId: string): ComposerDraft | undefined {
  const store = keptStore()
  const kept = store ? readKept(store, KEPT_PREFIX + sessionId) : undefined
  return kept && !isEmpty(kept) ? { segments: kept.segments, attachments: kept.attachments } : undefined
}

export function takeComposerDraft(sessionId: string): ComposerDraft | undefined {
  // What this page held when the pane went, else what the window kept before its page was loaded again. An open box
  // already holds the kept words: giving them out beside it would write them twice.
  const draft = drafts.get(sessionId) ?? (draftField(sessionId) ? undefined : keptComposerDraft(sessionId))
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
  // Sent words are no draft: the window keeps them no longer.
  dropKeptDraft(sessionId)
  for (const listen of [...(sentListeners.get(sessionId) ?? [])]) listen(text)
}
