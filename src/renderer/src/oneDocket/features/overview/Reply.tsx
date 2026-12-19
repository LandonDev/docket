import { memo, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { isCompactCommand, isQueuedCommand } from '@shared/compactCommand'
import { refusalWords } from '../../../chrome/Composer'
import { SendButton } from '../../../chrome/ComposerBar'
import { Button } from '../../../components/ui/button'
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
import type { ThreadRef } from '../../ports'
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

type FieldProps = {
  id: string
  compactable: boolean
  actions: SessionActions
  // The panel holds a live transcript: an empty field shows only then.
  live: boolean
  // Why he cannot send now. A field that holds words stays, read-only.
  blocked: string | null
  // Chips wait for this thread: the draft is the full composer's to show.
  chips: boolean
  onOpen: () => void
}

function Field({ id, compactable, actions, live, blocked, chips, onOpen }: FieldProps) {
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
    // Put a draft before what the field holds.
    function show(saved: ComposerDraft) {
      const base = held.current
      const text = el?.value ?? ''
      if (!base && plain(saved) && el) {
        const more = segmentsText(saved.segments)
        el.value = text && more ? more + '\n\n' + text : more || text
        setFilled(!!el.value.trim())
        return
      }
      const rest = base?.segments ?? (text ? [{ text: '\n\n' + text }] : [])
      held.current = {
        segments: [...saved.segments, ...rest],
        attachments: [...saved.attachments, ...(base?.attachments ?? [])]
      }
      if (el) el.value = ''
      setFilled(false)
      setRich(true)
    }
    // The store may hold words the peek or the full thread just saved, and
    // the thread's own composer may stay mounted under Overview with words
    // of its own. Take the stored draft first: the borrow writes the
    // composer's draft over the store's, and an empty one would delete it.
    const stored = takeComposerDraft(id)
    const release = borrowComposerDraft(id)
    const borrowed = takeComposerDraft(id)
    if (stored) show(stored)
    if (borrowed) show(borrowed)
    const unregister = registerDraftField(id, {
      hasChips: () => false,
      take: () => {
        const taken = draft()
        held.current = undefined
        if (el) el.value = ''
        setFilled(false)
        setRich(false)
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

  // Files or chips: the draft opens whole in the peek.
  const whole = rich || chips

  function send(invert: boolean, compactFirst = false) {
    const el = field.current
    const text = el?.value.trim()
    const session = sessionStore.get(id)
    const meta = sessionStore.metaOf(id)
    if (!el || !text || !meta || blocked || whole) return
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

  const shown = whole ? live || rich || filled : filled || (live && !blocked)
  // The textarea stays mounted through every state: it holds his words.
  return (
    <div className="ov-reply" hidden={!shown} data-filled={(filled && !blocked && !whole) || undefined}>
      {whole ? (
        <Button variant="ghost" size="xs" className="ov-reply-open font-normal text-muted-foreground hover:text-foreground" onClick={onOpen}>
          Open draft
        </Button>
      ) : blocked ? (
        <p className="ov-reply-note" data-quiet role="status">{blocked}</p>
      ) : note && (
        <p className="ov-reply-note" role="status">{note}</p>
      )}
      <textarea
        ref={field}
        rows={1}
        aria-label="Reply"
        placeholder="Reply"
        hidden={whole}
        readOnly={!!blocked}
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
      {!whole && (
        <SendButton
          intent={decideComposerAction({ busy, paused, hasText: true, invert: false, midTurnDefault })}
          compactable={compactable}
          disabled={!filled || !!blocked}
          onSubmit={send}
          onPause={() => {}}
        />
      )}
    </div>
  )
}

/**
 * One line at the foot of a live panel that grows as he types. It holds the
 * thread's one draft while the panel shows: the same words open in the peek
 * and the full thread. A thread he cannot write to has none, but a field
 * that holds words never leaves: it turns read-only and says why.
 */
export const Reply = memo(function Reply({ item, live, away, onOpen }: {
  item: Item
  live: boolean
  // The computer's state in words, while it is out of reach.
  away?: string
  onOpen: (ref: ThreadRef) => void
}) {
  const { environmentId, ref } = item.row
  const id = ref.sessionId
  const actions = useContext(SessionActionsContext)
  const harness = useSessionMetaValue(id, harnessOf) ?? 'claude'
  const archived = useSessionMetaValue(id, archivedOf)
  const asks = useComposerAsks(environmentId, harness, false)
  const chips = useSyncExternalStore(chipPort.subscribe, () => chipPort.get()?.count(id) ?? 0)
  if (!actions) return null
  const blocked = archived ? 'Archived' : away ?? (item.host?.state !== 'online' ? 'Not available' : asks.refusal)
  return (
    <Field key={id} id={id} actions={actions} live={live} blocked={blocked} chips={chips > 0}
      onOpen={() => onOpen(ref)}
      compactable={COMPACTING_HARNESSES.has(harness) && asks.mayCompact} />
  )
})
