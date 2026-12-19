import { memo, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { isCompactCommand, isQueuedCommand } from '@shared/compactCommand'
import { refusalWords } from '../../../chrome/Composer'
import { SendButton } from '../../../chrome/ComposerBar'
import { useComposerAsks } from '../../../chrome/composerAsks'
import { COMPACTING_HARNESSES, decideComposerAction } from '../../../lib/composerAction'
import { borrowComposerDraft, type ComposerDraft, registerDraftField, saveComposerDraft, takeComposerDraft } from '../../../lib/composerDrafts'
import { segmentsText } from '../../../lib/composerText'
import { chipPort } from '../../../lib/contextChips'
import { altOnly, modKey } from '../../../lib/keys'
import { loadMidTurnDefault, subscribeMidTurnDefault } from '../../../lib/settings'
import { asHarness, isOpenStatus, sessionStore, useSessionMetaValue } from '../../../lib/tcserver/store'
import type { SessionMeta } from '../../../lib/tcserver/types'
import { hasPendingQuestion } from '../../../lib/threadStripModel'
import { type SessionActions, SessionActionsContext } from '../../../surfaces/threadChat'
import type { Item } from './model'

// The field shows words alone. A draft with files or chips stays whole
// for the thread's own composer, in the peek or the full thread.
const plain = (draft: ComposerDraft) =>
  !draft.attachments.length && draft.segments.every(segment => !('chip' in segment))

// The field he types in. A grid that re-forms may move its cell in the
// document, which drops focus without a blur he caused.
let typing: HTMLTextAreaElement | null = null

/** Give the caret back to the reply field a re-formed grid moved. */
export function useReplyFocus() {
  useLayoutEffect(() => {
    if (!typing) return
    if (!typing.isConnected) typing = null
    else if (document.activeElement === document.body) typing.focus({ preventScroll: true })
  })
}

const statusOf = (meta: SessionMeta) => meta.status
const harnessOf = (meta: SessionMeta) => asHarness(meta.provider)
const archivedOf = (meta: SessionMeta) => !!meta.archived

function Field({ id, compactable, actions }: { id: string; compactable: boolean; actions: SessionActions }) {
  const field = useRef<HTMLTextAreaElement>(null)
  // A draft the field cannot show, kept as it came.
  const held = useRef<ComposerDraft>(undefined)
  const [rich, setRich] = useState(false)
  const [filled, setFilled] = useState(false)
  const [note, setNote] = useState<string>()
  const status = useSessionMetaValue(id, statusOf)
  const midTurnDefault = useSyncExternalStore(subscribeMidTurnDefault, loadMidTurnDefault)
  const busy = !!status && isOpenStatus(status)
  const paused = status === 'paused'

  useLayoutEffect(() => {
    const el = field.current
    const draft = (): ComposerDraft =>
      held.current ?? { segments: el?.value ? [{ text: el.value }] : [], attachments: [] }
    function show(saved: ComposerDraft) {
      const text = el?.value ?? ''
      if (plain(saved) && el) {
        const more = segmentsText(saved.segments)
        el.value = text && more ? more + '\n\n' + text : more || text
        setFilled(!!el.value.trim())
        return
      }
      held.current = text ? { ...saved, segments: [...saved.segments, { text: '\n\n' + text }] } : saved
      if (el) el.value = ''
      setRich(true)
    }
    // The thread's own composer may stay mounted under Overview with the
    // draft in it: borrow it, and give it back below once ours is saved.
    const release = borrowComposerDraft(id)
    const saved = takeComposerDraft(id)
    if (saved) show(saved)
    const unregister = registerDraftField(id, {
      hasChips: () => false,
      take: () => {
        const taken = draft()
        held.current = undefined
        if (el) el.value = ''
        setFilled(false)
        return taken
      },
      restore: (refused, reason) => {
        show(refused)
        setNote(reason ? refusalWords(reason) : undefined)
      }
    })
    // A layout cleanup still reads the field, and runs before the peek's
    // composer or the full thread's takes this draft in the same commit.
    return () => {
      unregister()
      const mine = draft()
      // An empty field must not clear what the store was given meanwhile.
      if (mine.attachments.length || segmentsText(mine.segments).trim()) saveComposerDraft(id, mine)
      release?.()
      if (typing === el) typing = null
    }
  }, [id])

  function send(invert: boolean, compactFirst = false) {
    const el = field.current
    const text = el?.value.trim()
    const session = sessionStore.get(id)
    const meta = sessionStore.metaOf(id)
    if (!el || !text || !meta) return
    const intent = decideComposerAction({
      busy: isOpenStatus(meta.status),
      paused: meta.status === 'paused',
      hasText: true,
      invert,
      command: isCompactCommand(text) || sessionStore.queueOf(id).some(isQueuedCommand),
      answering: meta.status === 'waiting' && !!session && !session.pendingSwitch && hasPendingQuestion(session.blocks),
      compactFirst: compactFirst && compactable && !session?.pendingSwitch && !isCompactCommand(text),
      midTurnDefault
    })
    const taken = actions.onSubmit(id, text, [], { intent })
    // Nothing took it: his words stay, with the reason.
    if (taken === false || typeof taken === 'string') return setNote(refusalWords(taken))
    el.value = ''
    setFilled(false)
    setNote(undefined)
  }

  if (rich) return null
  return (
    <div className="ov-reply" data-filled={filled || undefined}>
      {note && <p className="ov-reply-note" role="status">{note}</p>}
      <textarea
        ref={field}
        rows={1}
        aria-label="Reply"
        placeholder="Reply"
        onInput={event => {
          setFilled(!!event.currentTarget.value.trim())
          setNote(undefined)
        }}
        onFocus={event => { typing = event.currentTarget }}
        onBlur={event => {
          // A blur of a field still in the window is his own.
          if (event.currentTarget.isConnected && document.hasFocus()) typing = null
        }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            typing = null
            event.currentTarget.closest('.ov-tile')?.querySelector<HTMLElement>('.ov-hit')?.focus()
          } else if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            send(modKey(event), altOnly(event))
          }
        }}
      />
      <SendButton
        intent={decideComposerAction({ busy, paused, hasText: true, invert: false, midTurnDefault })}
        compactable={compactable}
        disabled={!filled}
        onSubmit={send}
        onPause={() => {}}
      />
    </div>
  )
}

/**
 * One line at the foot of a live panel that grows as he types. It holds the
 * thread's one draft while the panel shows: the same words open in the peek
 * and the full thread. A thread he cannot write to has none.
 */
export const Reply = memo(function Reply({ item }: { item: Item }) {
  const { environmentId, ref } = item.row
  const id = ref.sessionId
  const actions = useContext(SessionActionsContext)
  const harness = useSessionMetaValue(id, harnessOf) ?? 'claude'
  const archived = useSessionMetaValue(id, archivedOf)
  const asks = useComposerAsks(environmentId, harness, false)
  const chips = useSyncExternalStore(chipPort.subscribe, () => chipPort.get()?.count(id) ?? 0)
  if (!actions || archived || item.host?.state !== 'online' || asks.refusal || chips) return null
  return <Field key={id} id={id} actions={actions} compactable={COMPACTING_HARNESSES.has(harness) && asks.mayCompact} />
})
