import { SISTER_QUESTION_MAX } from '@shared/sister'
import { filesFromClipboard } from '../../../lib/attachments'
import { loadToast } from '../../../components/ui/toaster'
import { readCopiedMessage } from '../../../lib/copyMessage'
import { appendSelectionQuote } from '../../../lib/quoteDraft'

/**
 * What reaches her field from outside its own keys (docs/agents/sister.md "Select, copy and the menu"): words he
 * selected in an answer ("Add to chat", the main transcript's own control) and a paste. She takes words alone and
 * `SISTER_QUESTION_MAX` of them (`sister.open`), so a file or a picture is refused in words and a paste her field cut
 * says it was cut: nothing of his is dropped unseen.
 */
const takers = new Map<string, (text: string) => void>()

/** Her field, mounted for a master: it takes a quote until the returned call. */
export function fieldTaker(masterId: string, take: (text: string) => void): () => void {
  takers.set(masterId, take)
  return () => void (takers.get(masterId) === take && takers.delete(masterId))
}

/** Hand selected words to a master's sister field; false when no field is there to take them. */
export function addToField(masterId: string, text: string): boolean {
  const take = takers.get(masterId)
  take?.(text)
  return !!take
}

export const WORDS_ONLY = 'The sister takes words only'
export const PASTE_CUT = `Pasted text cut at ${SISTER_QUESTION_MAX.toLocaleString('en-US')} characters`
export const QUOTE_CUT = `Quote cut at ${SISTER_QUESTION_MAX.toLocaleString('en-US')} characters`

const say = (words: string) => void loadToast().then((toast) => toast(words))

/**
 * What he had typed with the selected words after it as a quote (the main composer's own shape), within her limit:
 * a quote that runs past it is cut there, and that is said.
 */
export function quoted(draft: string, text: string): string {
  const whole = appendSelectionQuote(draft, text)
  if (whole.length > SISTER_QUESTION_MAX) say(QUOTE_CUT)
  return whole.slice(0, SISTER_QUESTION_MAX)
}

type Pasted = { clipboardData: DataTransfer; currentTarget: Pick<HTMLTextAreaElement, 'value' | 'selectionStart' | 'selectionEnd'>; preventDefault: () => void }

/**
 * A paste into her field. Words go in as the field takes them. A file or a picture cannot go to her: with no words
 * beside it the paste is refused, with words they are pasted and the file stays behind, and either way the field
 * says so. Words copied from a document often carry a picture of themselves (Excel, Word and Keynote put the plain
 * words, their HTML and an image of them on the clipboard): that picture is the words again, nothing is left
 * behind, and nothing is said. Words past her limit are cut by the field (`maxLength`), and that is said too.
 */
export function fieldPaste(e: Pasted): void {
  const words = e.clipboardData.getData('text/plain')
  const files = filesFromClipboard(e.clipboardData)
  const twin = !!words && !!e.clipboardData.getData('text/html') && files.every((f) => f.type.startsWith('image/'))
  const left = (files.length > 0 && !twin) || (readCopiedMessage(e.clipboardData)?.attachments.length ?? 0) > 0
  if (left) {
    if (!words) e.preventDefault()
    say(WORDS_ONLY)
  }
  const el = e.currentTarget
  const room = SISTER_QUESTION_MAX - (el.value.length - (el.selectionEnd - el.selectionStart))
  if (words.length > room) say(PASTE_CUT)
}
