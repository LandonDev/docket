import { composeForward } from '@shared/forward'
import { draftField, saveComposerDraft, takeComposerDraft, type ComposerDraft } from '../../../lib/composerDrafts'

/**
 * "Tell the master" (docs/agents/sister.md): her answer goes into the master's own field as a forwarded quote, after
 * whatever he had typed there, for him to read, add his words to and send with one press. It never sends. A field on
 * screen takes it at once; with none, the master's kept draft holds it for the next one that mounts.
 */
export function tellMaster(masterId: string, answer: string): void {
  const quote = composeForward({ words: '', quote: answer.trim(), from: { title: 'Sister', wrote: 'thread' } })
  const merge = (draft: ComposerDraft | undefined): ComposerDraft => {
    const had = draft?.segments.some((s) => ('text' in s ? s.text.trim() : true)) ?? false
    return { segments: had ? [...draft!.segments, { text: '\n\n' }, { text: quote }] : [{ text: quote }], attachments: draft?.attachments ?? [] }
  }
  const field = draftField(masterId)
  if (field?.take) {
    field.restore(merge(field.take()), '')
    return
  }
  saveComposerDraft(masterId, merge(takeComposerDraft(masterId)))
}
