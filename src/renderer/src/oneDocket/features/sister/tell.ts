import type { SisterExchange } from '@shared/contract-sister'
import { sealed } from '@shared/forward'
import { clockTime } from '../../../lib/duration'
import { draftField, onComposerSent, saveComposerDraft, takeComposerDraft, type ComposerDraft } from '../../../lib/composerDrafts'
import { answerParts, leadParagraph } from './answer'

/**
 * Tell the master (docs/agents/sister.md "Tell the master"): one press drafts an instruction from her answer in the
 * master's own field, for him to read, edit and send with one press. It writes a draft and nothing else: no call, no
 * send, no way to the master but his own Send (`tell.test.ts` holds that wall). What he had typed there stays first.
 *
 * The draft is short and says where it came from: the question and its time, the lead of her answer as a quote, and
 * the order she would give, in his voice, when she wrote one (her ```tell fence), else an empty line for his own.
 */
/**
 * "just go" at the head of his own message may start a run plan (plans/r7-run-plan.md); words of hers must never
 * carry one. A line of her quote or her order that opens with it gets the words in quotes, so no line of a draft, and
 * no draft he sends as it is, opens with a bare "just go".
 */
export const breakGo = (text: string): string => text.replace(/^([\s>*_"'“‘(\[-]*)(just\s+go)\b/gim, '$1“$2”')

export function tellDraft(e: Pick<SisterExchange, 'question' | 'askedAt' | 'answer'>): string {
  // Her words came from threads' words: the host's tags in them are broken, so nothing quoted can end his steer or
  // pass for the host's framing (`sealed`, shared/forward.ts, as a forwarded quote is).
  const { tell } = answerParts(e.answer)
  const quote = breakGo(sealed(leadParagraph(e.answer)))
    .split('\n')
    .map((l) => `> ${l}`.trimEnd())
    .join('\n')
  const question = sealed(e.question.replace(/\s+/g, ' ').trim())
  const head = `From the sister, asked “${question.length > 120 ? `${question.slice(0, 119)}…` : question}” at ${clockTime(e.askedAt)}:`
  return `${head}\n${quote}\n\n${tell ? breakGo(sealed(tell)) : ''}`.trimEnd()
}

const RETURN_FOR_MS = 60 * 60_000
const waiting = new Map<string, () => void>()

/**
 * Put the draft in the master's field (a field on screen takes it at once; with none, the master's kept draft holds it
 * for the next one that mounts). `back` runs once, when he sends a message that still carries the draft's head line:
 * the page brings him back to her answer. A send without it, another Tell or an hour ends the wait (`ended`).
 */
export function tellMaster(masterId: string, e: Pick<SisterExchange, 'question' | 'askedAt' | 'answer'>, back?: () => void, ended?: () => void): void {
  const draft = tellDraft(e)
  const merge = (held: ComposerDraft | undefined): ComposerDraft => {
    // A second press of the same Tell leaves the field as it is: the draft is there once.
    if (held?.segments.some((s) => 'text' in s && s.text.includes(draft))) return held
    const had = held?.segments.some((s) => ('text' in s ? s.text.trim() : true)) ?? false
    return { segments: had ? [...held!.segments, { text: '\n\n' }, { text: draft }] : [{ text: draft }], attachments: held?.attachments ?? [] }
  }
  const field = draftField(masterId)
  if (field?.take) field.restore(merge(field.take()), '')
  else saveComposerDraft(masterId, merge(takeComposerDraft(masterId)))

  waiting.get(masterId)?.()
  if (!back) return
  const head = draft.split('\n')[0]!
  // His send ends the wait: with the draft's head line it brings him back; without it he changed or dropped the draft,
  // and the wait ends with no return. An hour, another Tell or `endTell` end it too; `ended` hears every end but a return.
  const off = onComposerSent(masterId, (text) => {
    if (!text.includes(head)) return stop(true)
    stop(false)
    back()
  })
  const timer = setTimeout(() => stop(true), RETURN_FOR_MS)
  const stop = (quiet = true) => {
    clearTimeout(timer)
    off()
    if (waiting.get(masterId) === stop) waiting.delete(masterId)
    if (quiet) ended?.()
  }
  waiting.set(masterId, stop)
}

/** Whether a Tell of this master still waits for his send (the face's quiet line shows only while it does). */
export const tellWaiting = (masterId: string): boolean => waiting.has(masterId)

/** End a master's wait without a return: the window that drew it is gone. */
export function endTell(masterId: string): void {
  waiting.get(masterId)?.()
}
