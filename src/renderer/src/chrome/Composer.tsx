import { altOnly, modKey } from '../lib/keys'
import { isCompactCommand, isQueuedCommand } from '@shared/compactCommand'
import { claudeCompactCeiling } from '@shared/compaction'
import { composerOnScreen } from '../lib/shownSubagent'
import { registry } from '../lib/connection'
import { environmentOfCwd, hostOfCwd } from '../lib/tcserver/projects'
import { AnimatePresence, motion } from '@renderer/motion/lite'
import { useReducedMotion } from '../lib/motion'
import { DUR, EASE_OUT } from '../lib/ease'
import { recordSendOrigin } from '../lib/sendOrigin'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode
} from 'react'
import {
  attachmentsFromFiles,
  filesFromClipboard,
  mergeAttachments,
  pickAttachments,
  revokeAttachment
} from '../lib/attachments'
import { compactedAt, compactState, isCompacting, type ContextUsage } from '../lib/contextUsage'
import { canCompact } from '../lib/threadMenu'
import { compact as compactSession, queueCompactNext, queueRemove } from '../lib/tcserver/commands'
import { CompactNow, ContextMeter, type CompactOffer } from './ContextMeter'
import { useComposerAsks } from './composerAsks'
import { HeldTip } from '../components/heldTip'
import { loadProjectFiles, peekProjectFiles, subscribeProjectFilesDropped } from '../lib/fileIndex'
import { buildMentionIndex, fileMentionParts } from '../lib/fileMentions'
import {
  commandTextParts,
  matchCommands,
  rankFiles,
  triggerAt,
  triggerInsert,
  type Trigger
} from '../lib/composerTriggers'
import type { ProjectFile } from '../lib/fs'
import { composeInboxMessage, type InboxComposerCard } from '../lib/githubTasks'
import type { HandoffComposerCard } from '../lib/handoff'
import { looksLikeProject, type RecentProject } from '../lib/recents'
import type { Attachment, HarnessId, RuntimeMode } from '../lib/session'
import { harnessSupportsAttachments } from '../lib/session'
import type { AtMatch, PopoverMatches } from './CommandPopover'
import { AttachmentChip, openAttachmentImages } from './AttachmentChip'
import {
  AttachmentUploadError,
  attachLine,
  attachmentSettings,
  copiesBytes,
  needsUpload,
  overLimitMessage,
  uploadAttachments,
  type UploadProgress
} from '../lib/attachmentUpload'
import { subscribeAppshots } from '../lib/appshots'
import { BranchPicker } from './BranchPicker'
import { CwdPicker } from './CwdPicker'
import { DraftHostPicker } from './DraftHostPicker'
import { draftPlacePort } from '../lib/draftPlacePort'
import { InboxMiniCard } from './InboxMiniCard'
import { NoteMiniCard } from './NoteMiniCard'
import { HandoffMiniCard } from './HandoffMiniCard'
import { ModelPicker } from './ModelPicker'
import { consumeQuoteRequest, type QuoteRequest } from '../lib/quoteDraft'
import { loadMidTurnDefault, subscribeMidTurnDefault } from '../lib/settings'
import { AddMenu, COMPOSER_SURFACE, ComposerBar, SendButton, useDraftRow } from './ComposerBar'
import { GoogleAccountControl } from './GoogleAccountControl'
import { openBesidePicker } from '../lib/besidePort'
import { Button } from '../components/ui/button'
import { Collapsible, CollapsibleContent } from '../components/ui/collapsible'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../components/ui/tooltip'
import { FolderPlus, X } from './icons'
import { COMPACTABLE_HARNESSES, COMPACTING_HARNESSES, decideComposerAction, type ComposerIntent } from '../lib/composerAction'
import { hasPendingQuestion } from '../lib/threadStripModel'
import {
  ComposerInput,
  NO_TOKENS,
  sameTokens,
  type ComposerInputHandle,
  type ComposerToken
} from './ComposerInput'
import { keepComposerDraft, noteComposerSent, registerDraftField, saveComposerDraft, takeComposerDraft, takeComposerFiles } from '../lib/composerDrafts'
import { projectDrafts, type DraftPlace } from '../lib/projectDrafts'
import { commandMenuChunk, draftTypeChunk, lightboxChunk, talkChunk, workCanvasChunk, workComposerChunk } from '../surfaces/chunks'
import { preloadWhenIdle } from '../lib/lazyChunk'
import { chipPort } from '../lib/contextChips'
import type { ContextChip } from '@shared/work'

// The image viewer rides its own chunk (surfaces/chunks.ts); a thumbnail's hover warms it.
const Lightbox = lightboxChunk.surface('Lightbox')
// The slash and @ menu rides its own chunk, warmed in the idle slot after the first thread opens.
const CommandPopover = commandMenuChunk.surface('CommandPopover')
// What the message is about: Work's (work/canvas/chips.ts), reached through lib/contextChips.ts's port. The row is
// mounted only while the composer holds a chip.
const ComposerChips = workCanvasChunk.surface('ComposerChips')
// A Work row's controls under the box (work/composer): until the chunk lands, the row's 24px alone, so nothing moves.
const WorkComposerRow = workComposerChunk.surface('WorkComposerRow', <div data-composer-bar className="mt-1 h-6" />)
const DraftType = draftTypeChunk.surface('DraftType')
const DraftOptions = draftTypeChunk.surface('DraftOptions')
import {
  loadNotes,
  peekNotes,
  rankNoteFiles,
  notesAsProjectFiles,
  type Note,
  type NoteComposerCard
} from '../lib/notes'
import { ThreadTypeChip } from './ThreadTypeChip'
import { DraftTitleField } from './DraftTitleField'
import { useSlashCommands } from '../lib/tcserver/slashCommands'
import { readCopiedMessage } from '../lib/copyMessage'
import { segmentsSince, segmentsText, type ComposerSegment } from '../lib/composerText'
import { sessionStore, useSessionMetaValue } from '../lib/tcserver/store'
import { useMentionThreads } from '../lib/mentionThreads'
import { threadToken } from '../lib/threadMentions'
import { rankServers, serverMention, useServerNames, type ServerName } from '../lib/serverNames'
import { openServerNamed } from '../lib/threadServers'
import { tune as tuneSession } from '../lib/tcserver/commands'
import { nativeModelId } from '../lib/models'
import type { SessionMeta, ThreadType } from '../lib/tcserver/types'
import { useProjects } from '../lib/tcserver/workspaces'
import { useWorkHosts, fileDropClaimed } from '../lib/workSwitch'
import { useWorkMentions } from './useWorkMentions'
import { layoutWords } from '../lib/layoutWords'

type Props = {
  enabled?: boolean
  focused: boolean
  shell?: boolean
  harness: HarnessId
  model: string
  modelSettings?: Record<string, string>
  runtimeMode: RuntimeMode
  cwd?: string
  executionCwd: string
  /** The thread this composer feeds; `@` never offers it to itself. */
  sessionId?: string
  projectId?: string | null
  branch?: string
  recents?: RecentProject[]
  hideProjectPicker?: boolean
  /** A draft's row of new-thread picks (DraftRow); false where the place decides them all (the Files dock). */
  draftRow?: boolean
  /** A Work thread or draft (lib/workRow.ts): Work's own row under the box (work/composer) and its own words. */
  work?: boolean
  /** A job's own draft where a new thread takes every type (lib/workspacePolicy.ts `everyType`): the draft row's type,
   *  options and name sit under Work's row, as under a repo draft's. */
  everyType?: boolean
  /** A Work draft's filing control moved it: its project, or loose in a job (App's `onDraftFile`). */
  onDraftFile?: (to: DraftPlace) => void
  context?: ContextUsage
  quoteRequest?: QuoteRequest
  initialDraft?: string
  initialAttachmentStatus?: {
    uploads?: Record<string, UploadProgress & { failed?: boolean }>
    note?: string
  }
  inboxCard?: InboxComposerCard
  noteCard?: NoteComposerCard
  handoffCard?: HandoffComposerCard
  busy?: boolean
  /** The turn is paused: Enter queues and the row waits for Continue. */
  paused?: boolean
  hotkeys?: boolean
  onFocus: () => void
  /** The person's own pointer or keystroke in the composer (never a programmatic focus): a turn is coming. */
  onGesture?: () => void
  onCwdChange: (cwd: string) => void
  /** "Choose folder…" in the draft's project picker. */
  onChooseFolder?: () => void
  onBranchChange?: () => void
  onNewTerminal?: () => void
  onModelChange: (harness: HarnessId, model: string) => void
  onModelSettingsChange?: (settings: Record<string, string>) => void
  onRuntimeModeChange: (mode: RuntimeMode) => void
  onQuoteRequestConsumed?: (id: number) => void
  onInboxCardDismiss?: () => void
  onNoteCardDismiss?: () => void
  onHandoffCardDismiss?: () => void
  /** False when nothing took the message, or why in a few words ("this chat is closed in this window"): the field keeps his words and says so. */
  onSubmit: (text: string, attachments: Attachment[], intent: ComposerIntent, extra?: ComposerExtra) => boolean | string | void
  /** The one button's Pause face, shown when the box is empty mid-turn. */
  onPause?: () => void
  /** Rides on the box's top edge (the implementation board's pass banner). */
  topSlot?: ReactNode
  /** Why a message cannot go right now (the thread's host is unreachable): shown in place of the placeholder, send waits. */
  blocked?: string | null
  /** The block is said in the connection line over the box (a Work thread): the field keeps its own placeholder, send still waits. */
  blockedSaid?: boolean
  /** Who hears what he types, said in the empty field (One Docket's master page: "Tell the master what to do"); a refusal or a card's own words come first. */
  hearer?: string
  /** A preview's seed: the box starts with a file dragged over it, so a still picture can show the drop wash. */
  fileDragSeed?: boolean
  /** What kind of thread this is; absent hides the chip (subagent children). */
  threadType?: ThreadType | null
  onThreadTypeChange?: (type: ThreadType) => void
  /** An unsent draft's "Master thread" pick; absent once the thread exists. */
  master?: boolean
  onMasterChange?: (master: boolean) => void
  /** An unsent draft's name; absent once the thread exists. */
  draftTitle?: string
  onDraftTitleChange?: (title: string) => void
  children?: ReactNode
}

/** What a send carries beside its words: the other masters a master's message also goes to (their thread ids). */
export type ComposerExtra = { alsoTo?: string[] }

/** The masters picked for a thread's unsent message, kept while its composer is away (a pane switched, a tab
 *  closed and opened): he comes back to them as to his words. */
const talkDrafts = new Map<string, string[]>()

const metaIsMaster = (meta: SessionMeta): boolean => !!meta.isMaster
const AlsoSendMenu = talkChunk.surface('AlsoSendMenu')
const AlsoLine = talkChunk.surface('AlsoLine')

/** Quiet time after the last keystroke before a remembered draft is written. */
const DRAFT_SAVE_DELAY_MS = 300

const metaEnvironment = (meta: SessionMeta): string => meta.environmentId
const metaProvider = (meta: SessionMeta): string => meta.provider
const metaCeiling = (meta: SessionMeta): number | undefined => (meta.provider === 'claude' ? claudeCompactCeiling(meta) : undefined)
const metaWaiting = (meta: SessionMeta): boolean => meta.status === 'waiting'

export function Composer({
  enabled = true,
  blocked = null,
  blockedSaid = false,
  hearer,
  fileDragSeed = false,
  focused,
  hotkeys = false,
  shell = false,
  harness,
  model,
  modelSettings = {},
  runtimeMode,
  cwd = '~',
  executionCwd,
  sessionId,
  projectId = null,
  branch,
  recents = [],
  hideProjectPicker = false,
  draftRow = true,
  work = false,
  everyType = false,
  context,
  quoteRequest,
  initialDraft,
  initialAttachmentStatus,
  inboxCard,
  noteCard,
  handoffCard,
  busy = false,
  paused = false,
  onFocus,
  onGesture,
  onCwdChange,
  onDraftFile,
  onChooseFolder,
  onBranchChange,
  onNewTerminal,
  onModelChange,
  onModelSettingsChange,
  onRuntimeModeChange,
  onQuoteRequestConsumed,
  onInboxCardDismiss,
  onNoteCardDismiss,
  onHandoffCardDismiss,
  onSubmit,
  onPause,
  topSlot,
  threadType,
  onThreadTypeChange,
  master,
  onMasterChange,
  draftTitle,
  onDraftTitleChange,
  children
}: Props) {
  const inputRef = useRef<ComposerInputHandle>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  /** The box with what rides on it (the pass banner, the draft row): what a first send hands over. */
  const frameRef = useRef<HTMLDivElement>(null)
  const attachmentsRef = useRef<Attachment[]>([])
  /** Where the caret sits in the serialized text, and the spans chips own. */
  const caretRef = useRef(0)
  const chipsRef = useRef<Array<[number, number]>>([])
  const consumedQuoteId = useRef<number | null>(null)
  /** The serialized text as last reported. A ref: typing must not render
   *  the composer; the token paint below is the only thing that reads it. */
  const draftRef = useRef(initialDraft ?? '')
  const [hasValue, setHasValue] = useState(
    () => (initialDraft ?? '').trim().length > 0 || !!inboxCard || !!noteCard || !!handoffCard
  )
  /** The box holds /compact: mid-turn it waits its turn as the command, never steers in as words. */
  const [commandTyped, setCommandTyped] = useState(() => isCompactCommand(initialDraft ?? ''))
  /** A /compact waits in the thread's queue (Compact, then send): mid-turn the next message waits behind it too. */
  const compactQueued = useSyncExternalStore(
    (l: () => void) => sessionStore.onQueueChange(l),
    () => (sessionId ? sessionStore.queueOf(sessionId).some(isQueuedCommand) : false)
  )
  const [attachments, setAttachments] = useState<Attachment[]>([])
  /** Files on their way to the thread's host (lib/attachmentUpload.ts), by attachment id. */
  const [uploads, setUploads] = useState<Record<string, UploadProgress & { failed?: boolean }>>(() => initialAttachmentStatus?.uploads ?? {})
  /** Why an attachment could not go (too big, an upload failed): shown here, never as a failed turn. */
  const [attachNote, setAttachNote] = useState<string | null>(() => initialAttachmentStatus?.note ?? null)
  const [uploading, setUploading] = useState(false)
  const uploadingRef = useRef(false)
  // A Work draft whose filing pick waits on its project's mirror: typing goes on, Send waits until the move lands or
  // fails, so the first send never files under the place he just left (work/composer/WorkComposerRow.tsx).
  const [filing, setFiling] = useState(false)
  const [fileDrag, setFileDrag] = useState(fileDragSeed)
  // A master's Also send to: the other masters the next message also goes to, cleared by its send.
  const [alsoTo, setAlsoTo] = useState<string[]>(() => (sessionId ? talkDrafts.get(sessionId) : undefined) ?? [])
  useEffect(() => {
    if (!sessionId) return
    if (alsoTo.length > 0) talkDrafts.set(sessionId, alsoTo)
    else talkDrafts.delete(sessionId)
  }, [sessionId, alsoTo])
  const reduce = useReducedMotion()
  const midTurnDefault = useSyncExternalStore(subscribeMidTurnDefault, loadMidTurnDefault)
  // A chip alone is a message: Send is live with nothing typed.
  const chips = useSyncExternalStore(chipPort.subscribe, () => (sessionId ? (chipPort.get()?.count(sessionId) ?? 0) : 0))
  const sendable = hasValue || chips > 0
  // The turn waits on a question card of his, the newest or one under an answered one: his words answer it,
  // whichever key (sessions.ts answerByMessage); a send that switches harness or model never does.
  const waiting = useSessionMetaValue(sessionId, metaWaiting) === true
  const answering = useSyncExternalStore(sessionStore.subscribe, () => {
    const session = waiting && sessionId ? sessionStore.get(sessionId) : undefined
    return !!session && !session.pendingSwitch && hasPendingQuestion(session.blocks)
  })
  const intent = decideComposerAction({
    busy,
    paused,
    hasText: sendable,
    invert: false,
    command: commandTyped || compactQueued,
    answering,
    midTurnDefault
  })
  // The `/` or `@` token under the caret; Escape parks its key in
  // `dismissed` until the next edit. The active row is keyed by mode and
  // query so a keystroke resets it to the top without an effect.
  const [trigger, setTrigger] = useState<Trigger | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [selection, setSelection] = useState<{ key: string; index: number }>({
    key: '',
    index: 0
  })
  const [files, setFiles] = useState<ProjectFile[]>(() => peekProjectFiles(executionCwd) ?? [])
  // The folder `files` was read for: until it is this one, an `@` with no other match reads Loading….
  const [filesFor, setFilesFor] = useState<string | null>(() => (peekProjectFiles(executionCwd) ? executionCwd : null))
  // The folder whose last file read failed: `@` says so, keeps the names in hand, and its next open reads again.
  const [filesFailedFor, setFilesFailedFor] = useState<string | null>(null)
  const [notes, setNotes] = useState<Note[]>(() => peekNotes(hostOfCwd(executionCwd)) ?? [])

  attachmentsRef.current = attachments

  const live = trigger && dismissed !== `${trigger.mode}:${trigger.start}` ? trigger : null
  const commandOpen = live?.mode === 'command'
  const mentionOpen = live?.mode === 'file'
  // Values of the thread's meta, each a primitive: a meta push that moves anything else renders nothing here.
  const metaEnvironmentId = useSessionMetaValue(sessionId, metaEnvironment)
  const threadProvider = useSessionMetaValue(sessionId, metaProvider)
  const compactable = useSessionMetaValue(sessionId, canCompact) ?? false
  const ceiling = useSessionMetaValue(sessionId, metaCeiling)
  const isMaster = useSessionMetaValue(sessionId, metaIsMaster) === true
  useEffect(() => {
    if (isMaster) preloadWhenIdle(talkChunk)
  }, [isMaster])
  const draft = useDraftRow(sessionId, shell)
  // A draft's first send remounts the composer in the docked footer (the
  // empty screen and the thread's view are different trees). The new one
  // starts where the old box stood and with the draft row still open, then
  // glides into place and folds the row: one move, no jump.
  const [arrival] = useState(() => (draft ? null : peekComposerHandoff(sessionId)))
  const [rowFolded, setRowFolded] = useState(false)
  const arrived = useRef(false)
  useLayoutEffect(() => {
    if (!arrival) return
    if (!arrived.current) {
      arrived.current = true
      clearComposerHandoff(arrival)
      const frame = frameRef.current
      if (frame && !reduce) flipFrom(frame, arrival)
    }
    const fold = requestAnimationFrame(() => setRowFolded(true))
    return () => cancelAnimationFrame(fold)
  }, [arrival, reduce])
  const rowOpen = draft || (!!arrival && !rowFolded)
  const projects = useProjects()
  const environmentId = (sessionId ? sessionStore.environmentOf(sessionId) : undefined) ?? metaEnvironmentId ?? projects.find((p) => p.id === projectId)?.environmentId ?? environmentOfCwd(executionCwd) ?? registry.primary().environmentId
  const { commands, loaded: commandsLoaded, failed: commandsFailed } = useSlashCommands(environmentId, harness, executionCwd, commandOpen)
  const attachmentsSupported = harnessSupportsAttachments(harness)
  const isDraft = !sessionId || sessionStore.isDraft(sessionId)
  const asks = useComposerAsks(environmentId, harness, isDraft)
  // ⌥⏎ compacts, then sends, idle or mid-turn: on a thread (never a draft) whose harness compacts, for a key that may.
  const isThread = useSessionMetaValue(sessionId, () => true) ?? false
  // A pending harness switch sends the plain way (App.tsx), so the key is off then.
  const switchPending = useSyncExternalStore(sessionStore.subscribe, () => !!(sessionId && sessionStore.get(sessionId)?.pendingSwitch))
  const canCompactFirst = isThread && !switchPending && COMPACTING_HARNESSES.has(harness) && asks.mayCompact && !blocked
  // The caller's reason (the host away, said by the line over the box) wins; the key's or the host's own is said in the field.
  const refused = blocked ?? asks.refusal
  const fieldRefusal = blocked ? (blockedSaid ? null : blocked) : asks.refusal
  const commandsByName = useMemo(
    () => new Map(commands.map((c) => [c.name, c] as const)),
    [commands]
  )
  const mentionFiles = useMemo(
    () => [...files, ...notesAsProjectFiles(notes)],
    [files, notes]
  )
  const mentionIndex = useMemo(() => buildMentionIndex(mentionFiles), [mentionFiles])
  // His servers are asked for at the first `@`, and stay known for the paint of their names.
  const [askServers, setAskServers] = useState(false)
  if (mentionOpen && !askServers) setAskServers(true)
  const serverNames = useServerNames(askServers)
  const mentionLabels = useMemo(() => {
    if (!serverNames?.length) return mentionIndex.labels
    const labels = new Map(mentionIndex.labels)
    for (const { name } of serverNames) if (!labels.has(name)) labels.set(name, { name, relative: name, path: `server:${name}`, isDir: false })
    return labels
  }, [mentionIndex, serverNames])
  // Plain `/skill` and `@file` runs get their colour; connector tokens are
  // chips already, so their command parts are skipped.
  const tokensFor = useCallback(
    (text: string): ComposerToken[] => {
      const out: ComposerToken[] = []
      let offset = 0
      for (const part of commandTextParts(text, commandsByName)) {
        if (part.command) {
          if (part.command.source !== 'plugin' && part.command.source !== 'mcp') {
            out.push({ start: offset, end: offset + part.text.length, kind: 'skill' })
          }
        } else {
          let inner = offset
          for (const run of fileMentionParts(part.text, mentionLabels)) {
            if (run.file) out.push({ start: inner, end: inner + run.text.length, kind: 'mention' })
            inner += run.text.length
          }
        }
        offset += part.text.length
      }
      return out.length === 0 ? NO_TOKENS : out
    },
    [commandsByName, mentionLabels]
  )
  // The paint runs once per frame, not per keystroke, and renders only when
  // a token actually moved — plain typing leaves the composer alone.
  const [tokens, setTokens] = useState<ComposerToken[]>(NO_TOKENS)
  const repaintFrame = useRef<number | null>(null)
  const scheduleRepaint = useCallback(() => {
    if (repaintFrame.current !== null) return
    repaintFrame.current = requestAnimationFrame(() => {
      repaintFrame.current = null
      const next = tokensFor(draftRef.current)
      setTokens((prev) => (sameTokens(prev, next) ? prev : next))
    })
  }, [tokensFor])
  useEffect(() => {
    scheduleRepaint()
    return () => {
      if (repaintFrame.current !== null) cancelAnimationFrame(repaintFrame.current)
      repaintFrame.current = null
    }
  }, [scheduleRepaint])
  // Work's things, for a thread the work-canvas chunk says may mention them (useWorkMentions).
  const workMentions = useWorkMentions(mentionOpen, live?.query ?? '', environmentId, sessionId, useWorkHosts().has(environmentId))
  // `@path` has to end on whitespace, so files with spaces cannot be mentioned.
  const mentionable = useMemo(
    () => files.filter((file) => !file.isDir && !/\s/.test(file.relative)),
    [files]
  )
  // The `@` rows rank on the query alone; the metas are read only in `@` mode, and a push that moves no drawn
  // thread row renders nothing here (lib/mentionThreads.ts). Its substring rank over the lowered list is cheap
  // at 20,000 paths, so it stays on the key: a deferred rank cost `@` a render a key (perf row picker-at).
  const liveQuery = live?.query ?? ''
  const mentionQuery = mentionOpen ? liveQuery : ''
  const threads = useMentionThreads(mentionOpen, mentionQuery, sessionId, projectId)
  const fileHits = useMemo<AtMatch[]>(
    () => (mentionOpen && looksLikeProject(executionCwd) ? rankFiles(mentionable, mentionQuery).map((file) => ({ kind: 'file', file })) : []),
    [executionCwd, mentionOpen, mentionable, mentionQuery]
  )
  const commandMatches = useMemo<PopoverMatches | null>(
    () => (commandOpen ? { mode: 'command', rows: matchCommands(commands, liveQuery), loading: !commandsLoaded, failed: commandsFailed, query: liveQuery } : null),
    [commandOpen, commands, commandsFailed, commandsLoaded, liveQuery]
  )
  // On primitives and the ranked lists alone, so a render that moves none of them (a deferred key's first, a push) keeps the one list.
  const mentionMatches = useMemo<PopoverMatches | null>(() => {
    if (!mentionOpen) return null
    const threadHits: AtMatch[] = threads.map((session) => ({ kind: 'thread', session }))
    const noteHits: AtMatch[] = rankNoteFiles(notes, mentionQuery).map((file) => ({ kind: 'note', file }))
    const workHits: AtMatch[] = workMentions.rows.map((row) => ({ kind: 'work', row }))
    const serverHits: AtMatch[] = rankServers(serverNames ?? [], mentionQuery).map((server) => ({ kind: 'server', server }))
    const loading = looksLikeProject(executionCwd) && filesFor !== executionCwd
    // A Work thread is about mail, tasks and the rest more than its folder's files: those lead there.
    const rows = workMentions.lead ? [...workHits, ...fileHits, ...threadHits, ...serverHits, ...noteHits] : [...fileHits, ...threadHits, ...serverHits, ...noteHits, ...workHits]
    // A failed file read is said, never a bare "No matches"; Work's own failure, in its state's words, keeps the line.
    const workFailed = workMentions.note !== undefined && workMentions.note !== 'Loading…'
    const filesFailed = filesFailedFor === executionCwd
    const note = filesFailed && !workFailed ? "Couldn't search files" : workMentions.note
    return { mode: 'file', rows, loading, note, failed: filesFailed || workFailed }
  }, [executionCwd, fileHits, filesFailedFor, filesFor, mentionOpen, mentionQuery, notes, serverNames, threads, workMentions.rows, workMentions.lead, workMentions.note])
  const matches = commandOpen ? commandMatches : mentionMatches
  const rows = matches?.rows.length ?? 0
  // Mounted from the first `/` or `@` on, so its close keeps its fade.
  const [menuUsed, setMenuUsed] = useState(false)
  if (live && !menuUsed) setMenuUsed(true)
  // A Work answer landing moves the rows under the same words: the highlight starts again at the top, never on another row.
  const selectionKey = live ? `${live.mode}:${live.query}:${workMentions.answered ?? ''}` : ''
  const active =
    selection.key === selectionKey ? Math.min(selection.index, Math.max(0, rows - 1)) : 0
  const setActive = (index: number) => setSelection({ key: selectionKey, index })
  // The slash and @ list's id, so the field can name it and its highlighted row to a screen reader.
  const menuId = useId()

  /** Fast and 1M reach a live thread at once through session.tune; the
   *  rest (effort) rides on the next send. Drafts have nothing to tune yet. */
  const changeModelSettings = (next: Record<string, string>) => {
    onModelSettingsChange?.(next)
    if (!sessionId) return
    const patch: { fast?: boolean; ultrafast?: boolean; context1m?: boolean } = {}
    if (next.fast != null && next.fast !== modelSettings.fast) patch.fast = next.fast === 'true'
    if (next.ultrafast != null && next.ultrafast !== modelSettings.ultrafast) {
      patch.ultrafast = next.ultrafast === 'true'
    }
    if (next.context != null && next.context !== modelSettings.context) {
      patch.context1m = next.context === '1m'
    }
    if (Object.keys(patch).length > 0) void tuneSession(sessionId, patch).catch(() => undefined)
  }

  /** A model pick rebuilds the settings from the last-used ones (App owns
   *  that), so once they land, tell the live thread what Fast, 1M and the
   *  model now are; otherwise the server keeps running the old tune behind
   *  the UI. The model lands at once so the thread's account re-picks for
   *  it before any send; a pick of another provider's model waits for the
   *  send, which switches the harness. */
  const retuneAfterPick = useRef(false)
  const changeModel = (nextHarness: HarnessId, nextModel: string) => {
    onModelChange(nextHarness, nextModel)
    retuneAfterPick.current = !!sessionId
  }
  useEffect(() => {
    if (!retuneAfterPick.current || !sessionId) return
    retuneAfterPick.current = false
    void tuneSession(sessionId, {
      fast: modelSettings.fast === 'true',
      ultrafast: modelSettings.ultrafast === 'true',
      context1m: modelSettings.context === '1m',
      ...(harness === threadProvider ? { model: nativeModelId(model) } : {}),
    }).catch(() => undefined)
  }, [model, modelSettings, sessionId, harness, threadProvider])

  // A project's remembered draft (lib/projectDrafts.ts) keeps its text and
  // attachments as they are typed, so a quit or a switch loses nothing.
  const draftSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveProjectDraft = useCallback(() => {
    const key = sessionId && !sessionStore.metaOf(sessionId) ? projectDrafts.keyOfDraft(sessionId) : null
    const el = inputRef.current
    if (!key || !el) return false
    projectDrafts.put(key, { segments: el.snapshot(), attachments: attachmentsRef.current })
    return true
  }, [sessionId])
  const scheduleDraftSave = useCallback(() => {
    if (draftSaveRef.current) clearTimeout(draftSaveRef.current)
    draftSaveRef.current = setTimeout(() => {
      draftSaveRef.current = null
      if (saveProjectDraft()) return
      // A thread's unsent words outlive a reload of the window (lib/composerDrafts.ts `keepComposerDraft`).
      const el = inputRef.current
      if (sessionId && el) keepComposerDraft(sessionId, { segments: el.snapshot(), attachments: attachmentsRef.current })
    }, DRAFT_SAVE_DELAY_MS)
  }, [saveProjectDraft, sessionId])

  const syncHasValue = useCallback(
    (text: string, files: Attachment[]) => {
      setCommandTyped(isCompactCommand(text))
      setHasValue(
        text.trim().length > 0 || files.length > 0 || !!inboxCard || !!noteCard || !!handoffCard
      )
      scheduleDraftSave()
    },
    [inboxCard, noteCard, handoffCard, scheduleDraftSave]
  )

  useEffect(() => {
    syncHasValue(inputRef.current?.value() ?? '', attachmentsRef.current)
  }, [inboxCard, noteCard, handoffCard, syncHasValue])

  const addAttachments = useCallback(
    (incoming: Attachment[]) => {
      if (!harnessSupportsAttachments(harness) || incoming.length === 0) return
      setAttachments((prev) => {
        const next = mergeAttachments(prev, incoming)
        syncHasValue(inputRef.current?.value() ?? '', next)
        return next
      })
      inputRef.current?.focus()
    },
    [harness, syncHasValue]
  )

  // Appshots routed to this session land here, whether they arrived
  // before or after the composer mounted.
  useEffect(() => {
    if (!sessionId) return;
    return subscribeAppshots(sessionId, addAttachments);
  }, [addAttachments, sessionId]);

  // A file that is copied to the host (a paste, or a file from another
  // host) must fit the host's attachment.maxBytes; one over it is refused
  // here, with the reason, instead of failing at send.
  const admitAttachments = useCallback(
    (incoming: Attachment[]) => {
      if (incoming.length === 0) return
      void attachmentSettings(environmentId).then(({ maxBytes }) => {
        const over = incoming.filter((file) => copiesBytes(file, environmentId) && file.size > maxBytes)
        for (const file of over) revokeAttachment(file)
        setAttachNote(over.length ? over.map((file) => overLimitMessage(file, maxBytes)).join('. ') : null)
        addAttachments(incoming.filter((file) => !over.includes(file)))
      })
    },
    [addAttachments, environmentId]
  )
  useEffect(() => (sessionId ? takeComposerFiles(sessionId, admitAttachments) : undefined), [sessionId, admitAttachments])
  const attachFailed = useCallback((error: unknown) => {
    // An upload's failure is its chip's Failed; the line under the chips says only why, never the name again.
    // Never a failure's raw text: our own reasons and the mapped ones, else "Couldn't attach the file" (`attachLine`).
    setAttachNote(error instanceof AttachmentUploadError ? error.why : attachLine(error))
  }, [])

  const removeAttachment = useCallback(
    (id: string) => {
      setUploads((prev) => {
        if (!(id in prev)) return prev
        const next = { ...prev }
        delete next[id]
        return next
      })
      setAttachments((prev) => {
        const removed = prev.find((file) => file.id === id)
        if (removed) revokeAttachment(removed)
        const next = prev.filter((file) => file.id !== id)
        syncHasValue(inputRef.current?.value() ?? '', next)
        return next
      })
      inputRef.current?.focus()
    },
    [syncHasValue]
  )

  useEffect(() => {
    if (harnessSupportsAttachments(harness)) return
    setAttachments((prev) => {
      if (prev.length === 0) return prev
      for (const file of prev) revokeAttachment(file)
      syncHasValue(inputRef.current?.value() ?? '', [])
      return []
    })
  }, [harness, syncHasValue])

  // The index walks the tree; only an open `@` menu is worth that.
  useEffect(() => {
    if (!mentionOpen) return
    let cancelled = false
    const load = () =>
      void loadProjectFiles(executionCwd, true)
        .then((next) => {
          if (cancelled) return
          setFiles(next)
          setFilesFailedFor(null)
        })
        .catch(() => {
          if (!cancelled) setFilesFailedFor(executionCwd)
        })
        .finally(() => {
          if (!cancelled) setFilesFor(executionCwd)
        })
    load()
    // The host's key changed while @ is open: the names it shows were another key's (lib/fileIndex.ts).
    const offDropped = subscribeProjectFilesDropped(executionCwd, () => {
      if (cancelled) return
      setFiles([])
      setFilesFor(null)
      load()
    })
    return () => {
      cancelled = true
      offDropped()
    }
  }, [executionCwd, mentionOpen])

  useEffect(() => {
    if (!mentionOpen) return
    let cancelled = false
    void loadNotes(environmentId).then((next) => {
      if (!cancelled) setNotes(next)
    })
    return () => {
      cancelled = true
    }
  }, [environmentId, mentionOpen])

  /** Every input and caret move lands here; the trigger under the caret
   *  drives the popover, and a caret inside a chip never counts as typing. */
  const onInputState = useCallback(
    (text: string, caret: number, chips: Array<[number, number]>) => {
      caretRef.current = caret
      chipsRef.current = chips
      if (text !== draftRef.current) {
        draftRef.current = text
        scheduleRepaint()
      }
      syncHasValue(text, attachmentsRef.current)
      const next = triggerAt(text, caret)
      const covered = next ? chips.some(([a, b]) => next.start < b && caret > a) : false
      setTrigger((prev) => {
        const t = covered ? null : next
        if (!t || !prev) return t
        return prev.mode === t.mode && prev.start === t.start && prev.query === t.query ? prev : t
      })
    },
    [scheduleRepaint, syncHasValue]
  )

  // A thread's composer keeps what it held across pane changes; a fresh one
  // starts from the seed the shell hands it. A layout effect: the text is in
  // the first frame, and the cleanup reads the field before React detaches
  // its ref (a passive cleanup would save an empty field).
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    const draftKey = sessionId && !sessionStore.metaOf(sessionId) ? projectDrafts.keyOfDraft(sessionId) : null
    const remembered = draftKey ? projectDrafts.get(draftKey) : undefined
    const saved = remembered ?? (sessionId ? takeComposerDraft(sessionId) : undefined)
    if (saved && (saved.attachments.length > 0 || saved.segments.some((seg) => !('text' in seg) || seg.text))) {
      el.restore(saved.segments)
      if (saved.attachments.length) addAttachments(saved.attachments)
    } else if (initialDraft) {
      el.restore([{ text: initialDraft }])
    }
    const stop = sessionId && registerDraftField(sessionId, {
      hasChips: () => !!(chipsRef.current.length || attachmentsRef.current.length),
      take: () => {
        const held = { segments: el.snapshot(), attachments: attachmentsRef.current }
        attachmentsRef.current = []
        setAttachments([])
        el.clear()
        return held
      },
      restore: (refused, reason) => {
        const later = el.snapshot()
        if (segmentsText(refused.segments)) {
          el.restore(later.length ? [...refused.segments, { text: '\n\n' }, ...later] : refused.segments)
        }
        if (refused.attachments.length) {
          const files = mergeAttachments(refused.attachments, attachmentsRef.current)
          setAttachments(files)
          syncHasValue(el.value(), files)
        }
        setAttachNote(reason)
      }
    })
    return () => {
      if (stop) stop()
      // Attachments in a saved draft keep their preview URLs for the next
      // mount; anything else goes.
      if (draftSaveRef.current) clearTimeout(draftSaveRef.current)
      draftSaveRef.current = null
      if (saveProjectDraft()) return
      if (sessionId) {
        saveComposerDraft(sessionId, {
          segments: el.snapshot(),
          attachments: attachmentsRef.current
        })
        return
      }
      for (const file of attachmentsRef.current) revokeAttachment(file)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/unmount only
  }, [sessionId])

  useEffect(() => {
    const el = inputRef.current
    if (!el || !quoteRequest) return

    const result = consumeQuoteRequest(el.value(), consumedQuoteId.current, quoteRequest)
    consumedQuoteId.current = result.consumedId
    if (result.changed) {
      // Chips are plain tokens in the quote text; the segments they were
      // survive by keeping them and only appending what the quote adds.
      const prefix = el.value()
      if (result.draft.startsWith(prefix)) {
        el.replaceRange(prefix.length, prefix.length, { text: result.draft.slice(prefix.length) })
      } else {
        el.restore([{ text: result.draft }])
      }
      setTrigger(null)
    }
    onQuoteRequestConsumed?.(quoteRequest.id)
  }, [onQuoteRequestConsumed, quoteRequest])

  /** Put the picked row into the text where the trigger was typed. Every
   *  kind rides as plain text: `/name` for commands (pi names its skills
   *  `skill:<name>`, so the token is `/skill:<name>`), `@path` for files
   *  and notes, `@thread:<id>` for threads. */
  const accept = (index: number) => {
    const el = inputRef.current
    if (!el || !live || !matches) return
    const caret = caretRef.current
    if (matches.mode === 'command') {
      const c = matches.rows[index]
      if (!c) return
      // Connectors become one chip that deletes as a unit; skills stay text.
      const insert =
        c.source === 'plugin' || c.source === 'mcp'
          ? { chip: { token: `/${c.name}`, name: c.name } }
          : { text: `/${c.name} ` }
      el.replaceRange(live.start, caret, insert)
    } else {
      const m = matches.rows[index]
      if (!m) return
      // A Work thing is a chip, not text: the typed `@words` go and the chip joins the row over the field.
      if (m.kind === 'work') {
        el.replaceRange(live.start, caret, { text: '' })
        setTrigger(null)
        if (sessionId) void workCanvasChunk.load().then((w) => w.pickWorkMention(sessionId, m.row))
        return
      }
      if (m.kind === 'server') {
        el.replaceRange(live.start, caret, { text: `${serverMention(m.server.name)} ` })
        setTrigger(null)
        if (isThread && sessionId) void openServerNamed(sessionId, m.server.id, null, true)
        return
      }
      // A thread on another host than this draft's names its host (`env_…`), so the draft's host reads it there.
      const inserted =
        m.kind === 'thread'
          ? threadToken(m.session.id, sessionStore.hostIdOf(m.session.environmentId), sessionStore.hostIdOf(environmentId))
          : `@${m.file.relative}`
      el.replaceRange(live.start, caret, { text: `${inserted} ` })
    }
    setTrigger(null)
  }

  useEffect(() => {
    if (!focused) return
    if (
      document.querySelector(
        '[data-model-picker], [data-access-picker], [data-add-menu], [data-file-picker], [data-branch-picker]'
      )
    )
      return
    // A thread under a subagent's view hands the caret to the subagent's composer on screen (lib/shownSubagent.ts).
    const field = fieldOf()
    const onScreen = composerOnScreen(field)
    if (onScreen && onScreen !== field) onScreen.focus()
    else if (onScreen) inputRef.current?.focus()
  }, [focused])

  useEffect(() => {
    if (!enabled) {
      setFileDrag(false)
      return
    }
    const dropRoot = () => boxRef.current?.closest('[data-session-drop]') as HTMLElement | null

    const onDragOver = (event: DragEvent) => {
      const data = event.dataTransfer
      if (!hasFiles(data)) return
      if (fileDropClaimed(event)) return setFileDrag(false)
      event.preventDefault()
      if (!attachmentsSupported) return
      data.dropEffect = 'copy'
      setFileDrag(true)
    }
    const onDragLeave = (event: DragEvent) => {
      const root = dropRoot()
      if (!root) return
      const next = event.relatedTarget as Node | null
      if (next && root.contains(next)) return
      setFileDrag(false)
    }
    const onDrop = (event: DragEvent) => {
      const data = event.dataTransfer
      if (!hasFiles(data)) return
      setFileDrag(false)
      if (fileDropClaimed(event)) return
      event.preventDefault()
      if (!attachmentsSupported) return
      const files = [...data.files]
      if (files.length === 0) return
      void attachmentsFromFiles(files).then(admitAttachments, attachFailed)
    }

    const root = dropRoot()
    root?.addEventListener('dragover', onDragOver)
    root?.addEventListener('dragleave', onDragLeave)
    root?.addEventListener('drop', onDrop)

    return () => {
      root?.removeEventListener('dragover', onDragOver)
      root?.removeEventListener('dragleave', onDragLeave)
      root?.removeEventListener('drop', onDrop)
    }
  }, [admitAttachments, attachFailed, attachmentsSupported, enabled])

  const submit = (value: string, invert = false, compactFirst = false) => {
    if (refused || filing || uploadingRef.current || (sessionId && projectDrafts.isSending(sessionId))) return
    const text = composeInboxMessage(inboxCard, value)
    const files = attachments
    if (!text && files.length === 0 && !noteCard && !handoffCard && chips === 0) return
    // A copy to another master carries words alone: with files in the box nothing goes (and nothing uploads), and the line says what to do.
    if (isMaster && alsoTo.length > 0 && files.length > 0) {
      setAttachNote(ALSO_NO_FILES)
      return
    }
    // A file the thread's host cannot read (it is on this Mac, or only in
    // memory) is uploaded there first; the text and chips stay put until
    // every file landed, and a failure stays here on its chip.
    if (sessionId && files.some((file) => needsUpload(file, environmentId))) {
      void uploadThenSubmit(sessionId, invert, compactFirst, value, files)
      return
    }
    finishSubmit(text, files, invert, compactFirst)
  }

  // What he sent is the words and files in the box at his press. The field stays live while they go up: what he
  // types or adds after it is the next message's, never this one's, and stays in the box when this one clears.
  const uploadThenSubmit = async (threadId: string, invert: boolean, compactFirst: boolean, pressedValue: string, pressedFiles: Attachment[]) => {
    // Work's chips of the press go with it; one picked while the files go up is the next message's.
    const pressed = { segments: inputRef.current?.snapshot() ?? [], ids: new Set(pressedFiles.map((file) => file.id)), chips: chipPort.get()?.snapshot(threadId) ?? [] }
    uploadingRef.current = true
    setUploading(true)
    setAttachNote(null)
    const replace = (file: Attachment) => {
      attachmentsRef.current = attachmentsRef.current.map((a) => (a.id === file.id ? file : a))
      setAttachments(attachmentsRef.current)
    }
    try {
      const files = await uploadAttachments({
        threadEnv: environmentId,
        sessionId: threadId,
        files: pressedFiles,
        onProgress: (id, progress) => setUploads((prev) => ({ ...prev, [id]: progress })),
        onUploaded: (file) => {
          replace(file)
          setUploads((prev) => {
            const next = { ...prev }
            delete next[file.id]
            return next
          })
        }
      })
      finishSubmit(composeInboxMessage(inboxCard, pressedValue), files, invert, compactFirst, pressed)
    } catch (error) {
      if (error instanceof AttachmentUploadError) {
        const id = error.fileId
        setUploads((prev) => ({ ...prev, [id]: { ...(prev[id] ?? { sent: 0, total: 0 }), failed: true } }))
      }
      attachFailed(error)
    } finally {
      uploadingRef.current = false
      setUploading(false)
    }
  }

  const finishSubmit = (text: string, files: Attachment[], invert: boolean, compactFirst = false, pressed?: { segments: ComposerSegment[]; ids: Set<string>; chips: readonly ContextChip[] }) => {
    const intent = decideComposerAction({
      busy,
      paused,
      hasText: true,
      invert,
      command: isCompactCommand(text) || compactQueued,
      answering,
      // /compact typed and ⌥⏎ is the command once, never twice.
      compactFirst: compactFirst && canCompactFirst && !isCompactCommand(text),
      midTurnDefault
    })
    // The bubble slides in from where the prompt sat; the field clears on
    // the same frame so the text is never in two places at once.
    const field = boxRef.current?.querySelector('.composer-field')
    if (field) recordSendOrigin(field.getBoundingClientRect())
    // The composer that mounts for the thread next starts from this box.
    if (draft && frameRef.current) recordComposerHandoff(sessionId, frameRef.current.getBoundingClientRect())
    // The chips go as lines of the message; a draft's first one also rides its create (commands.ts ensureCreated).
    const also = isMaster ? alsoTo : []
    const extra = also.length > 0 ? { alsoTo: also } : undefined
    if (isDraft) saveProjectDraft()
    const taken = onSubmit((sessionId && chipPort.get()?.send(sessionId, draft || isDraft, text, pressed?.chips)) || text, files, intent === 'pause' ? 'send' : intent, extra)
    // Nothing took it: his words stay in the field, with the reason the caller gave, else "Not sent" alone.
    if (taken === false || typeof taken === 'string') {
      if (sessionId && isDraft) chipPort.get()?.settleSend?.(sessionId, false)
      setAttachNote(refusalWords(taken))
      return
    }
    if (sessionId) noteComposerSent(sessionId, text)
    // After an upload the box may hold more than what went: what he typed since the press, chips whole (what follows
    // the sent content, or all of it where he rewrote it; nothing where he only cut its end), and the files added
    // since stay, as the next message's draft.
    const later = pressed ? segmentsSince(pressed.segments, inputRef.current?.snapshot() ?? []) : []
    const kept = pressed ? attachmentsRef.current.filter((file) => !pressed.ids.has(file.id)) : []
    inputRef.current?.clear()
    if (later.length) inputRef.current?.restore(later)
    setAttachments(kept)
    setUploads({})
    setAttachNote(null)
    setTrigger(null)
    setAlsoTo([])
    syncHasValue(segmentsText(later), kept)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // The menu is open while a trigger is live, its no-match row too: Escape closes it.
    if (live && rows === 0 && e.key === 'Escape') {
      e.preventDefault()
      setDismissed(`${live.mode}:${live.start}`)
      return
    }
    if (live && rows > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setActive((active + (e.key === 'ArrowDown' ? 1 : rows - 1)) % rows)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        accept(active)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setDismissed(`${live.mode}:${live.start}`)
        return
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit(inputRef.current?.value() ?? '', modKey(e), altOnly(e))
    }
  }

  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    // A prompt copied from a transcript carries its attachments in the
    // HTML flavour; pasting it back restores images, files and mentions.
    const copied = readCopiedMessage(e.clipboardData)
    if (copied) {
      e.preventDefault()
      if (copied.text) inputRef.current?.insertText(copied.text)
      if (copied.attachments.length) addAttachments(copied.attachments)
      return
    }
    const files = filesFromClipboard(e.clipboardData)
    if (files.length === 0) return
    e.preventDefault()
    if (!attachmentsSupported) return
    void attachmentsFromFiles(files).then(admitAttachments, attachFailed)
  }

  // A pasted log or file's worth of text rides as a file, not as typed
  // text — a contenteditable holding 100 KB crawls on every keystroke.
  const attachLargePaste = useCallback(
    (file: File) => {
      void attachmentsFromFiles([file]).then(admitAttachments, attachFailed)
    },
    [admitAttachments, attachFailed]
  )

  const attachFromPicker = () => {
    if (!attachmentsSupported) return
    void pickAttachments().then((files) => {
      admitAttachments(files)
      inputRef.current?.focus()
    }, attachFailed)
  }

  const fieldOf = () => boxRef.current?.querySelector<HTMLElement>('[data-composer-input]') ?? null
  // The field as a focus target, for a popover that hands the caret back on close.
  const fieldTarget = { get current() { return fieldOf() } }
  const compacting = useSyncExternalStore(sessionStore.subscribe, () =>
    sessionId ? isCompacting(sessionStore.get(sessionId)) : false
  )
  const lastCompacted = useSyncExternalStore(sessionStore.subscribe, () => (sessionId ? compactedAt(sessionStore.get(sessionId)) : null))
  // A Queue compact press reads as queued at once, in the row and the popover alike, until the queue holds it, the
  // turn ends or the request fails (then it is offered again).
  const [compactQueuing, setCompactQueuing] = useState(false)
  if (compactQueuing && (compactQueued || compacting || !(busy || paused))) setCompactQueuing(false)
  const compactWhich = compactState({
    busy: busy || paused,
    queued: compactQueued || compactQueuing,
    canNow: compactable && asks.mayCompact && !blocked && COMPACTABLE_HARNESSES.has(harness),
    canQueue: canCompactFirst
  })
  const compactOffer: CompactOffer | null =
    sessionId && compactWhich
      ? {
          state: compactWhich,
          // Queued here and not yet held by the host: nothing to take back yet.
          ...(compactQueuing && !compactQueued ? { pending: true } : {}),
          press:
            compactWhich === 'now'
              ? () => compactSession(sessionId)
              : compactWhich === 'queue'
                ? () => {
                    // First in the queue, ahead of what waits there: it runs as soon as this turn ends.
                    setCompactQueuing(true)
                    void queueCompactNext(sessionId)
                      .catch((err) => {
                        setCompactQueuing(false)
                        console.warn('[compact]', err)
                      })
                    return true
                  }
                : () => {
                    const item = sessionStore.queueOf(sessionId).find(isQueuedCommand)
                    if (item) void queueRemove(sessionId, item.id).catch((err) => console.warn('[compact]', err))
                    return true
                  }
        }
      : null
  // One meter for both rows; a Work row says the tokens of the window, its only place to read them.
  const meter = sessionId ? (
    <ContextMeter
      sessionId={sessionId}
      usage={context}
      busy={busy}
      compacting={compacting}
      compactedAt={lastCompacted}
      harness={harness}
      ceiling={ceiling}
      tokens={work}
      compact={compactOffer}
      finalFocus={fieldTarget}
    />
  ) : null
  // Compact in one press past 30%: now at rest, mid-turn queued as the command (as a typed /compact is), and the
  // queued one taken back; the meter's popover offers the same.
  const compactNow = sessionId ? <CompactNow usage={context} compacting={compacting} offer={compactOffer} ceiling={ceiling} /> : null

  // From what is picked now, so two presses in one breath both land.
  const toggleAlso = useCallback((id: string, on: boolean) => setAlsoTo((was) => (on ? [...was.filter((p) => p !== id), id] : was.filter((p) => p !== id))), [])
  const clearAlso = useCallback(() => {
    setAlsoTo([])
    inputRef.current?.focus()
  }, [])
  /** A press on the row's own padding (not a control, not the field) puts the caret in the field. */
  const focusFromRow = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    e.preventDefault()
    inputRef.current?.focus()
  }

  /** The `+` menu's Mention and Skills rows: type the mark at the caret so the list opens there. */
  const insertTrigger = (mark: '@' | '/') => {
    const input = inputRef.current
    if (!input) return
    input.insertText(triggerInsert(draftRef.current, caretRef.current, mark))
  }

  /** The `+` menu's server: beside the thread; in a draft, which has no pane yet, its name goes into the words. */
  const pickServer = (server: ServerName) => {
    if (isThread && sessionId) return void openServerNamed(sessionId, server.id)
    const at = caretRef.current
    inputRef.current?.insertText(`${at > 0 && !/\s/.test(draftRef.current[at - 1] ?? ' ') ? ' ' : ''}${serverMention(server.name)} `)
  }

  return (
    <div
      data-composer
      // Flush with the column; the row under the box, then the draft row
      // until the first message, then 12px.
      className={`relative shrink-0 ${shell ? '' : 'pb-3'}`}
      onMouseDown={onFocus}
      onPointerDown={onGesture}
    >
      {children}
      <Lightbox />
      <TooltipProvider>
        <div ref={frameRef} className="relative overflow-visible">
          {menuUsed ? (
            <CommandPopover
              id={menuId}
              matches={matches}
              active={active}
              projectId={projectId}
              projects={projects}
              onActive={setActive}
              onAccept={accept}
            />
          ) : null}
          {topSlot}
          <div
            ref={boxRef}
            data-composer-box
            className={`relative z-10 rounded-xl ${COMPOSER_SURFACE} transition-[border-color] duration-(--dur-fast) ease-(--ease-out) has-focus:border-input motion-reduce:transition-none`}
          >
            <AnimatePresence>
              {fileDrag ? (
                <motion.div
                  initial={reduce ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={reduce ? undefined : { opacity: 0 }}
                  transition={{ duration: DUR.fast, ease: EASE_OUT }}
                  // The card's own fill under the tint, so the words cover the field's text, never sit over it.
                  data-drop-wash
                  className="pointer-events-none absolute inset-0 z-20 overflow-hidden rounded-xl bg-card text-[13px] text-muted-foreground"
                >
                  <span className="grid size-full place-items-center bg-accent/8">Drop to attach</span>
                </motion.div>
              ) : null}
            </AnimatePresence>

            {attachments.length > 0 ? (
              // 6px in, on the box row's inset, and 6px chips so 12 = 6 + 6: concentric with the box (its tile the ladder's 4px).
              <div data-composer-attachments className="flex flex-wrap gap-2 px-1.5 pt-1.5 [&>[data-slot=attachment]]:rounded-md [&_[data-slot=attachment-media]]:rounded-sm">
                {attachments.map((file) => (
                  <AttachmentChip
                    key={file.id}
                    environmentId={file.environmentId ?? environmentId}
                    attachment={file}
                    progress={uploads[file.id]}
                    onRemove={uploading ? undefined : () => removeAttachment(file.id)}
                    onOpen={
                      file.kind === 'image'
                        ? (from) => openAttachmentImages(environmentId, attachments, file, from)
                        : undefined
                    }
                  />
                ))}
              </div>
            ) : null}

            {attachNote ? (
              <div role="alert" data-attach-note className="flex items-start gap-1 px-3 pt-1.5 text-xs text-destructive">
                <span className="min-w-0 flex-1 py-1">{attachNote}</span>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label="Dismiss"
                        onClick={() => setAttachNote(null)}
                        className="text-destructive/80 hover:text-destructive"
                      />
                    }
                  >
                    <X />
                  </TooltipTrigger>
                  <TooltipContent>Dismiss</TooltipContent>
                </Tooltip>
              </div>
            ) : null}

            {sessionId && chips > 0 ? <ComposerChips sessionId={sessionId} /> : null}

            {isMaster && alsoTo.length > 0 ? <AlsoLine ids={alsoTo} onClear={clearAlso} /> : null}

            {inboxCard ? <InboxMiniCard card={inboxCard} onDismiss={onInboxCardDismiss} /> : null}

            {noteCard ? <NoteMiniCard card={noteCard} onDismiss={onNoteCardDismiss} /> : null}

            {handoffCard ? (
              <HandoffMiniCard card={handoffCard} onDismiss={onHandoffCardDismiss} />
            ) : null}

            {/* One row: `+`, the field, Send, 6px from the sides and 8px from the
                top and bottom; the controls hold the bottom line as the field
                grows upward (its 22px line centred on their 28px with 3px each side). */}
            <div data-composer-row className="flex items-end gap-1 px-1.5 py-2" onMouseDown={focusFromRow}>
              <AddMenu
                attachable={attachmentsSupported}
                onAttach={attachFromPicker}
                onInsert={insertTrigger}
                fieldOf={fieldOf}
                work={work}
                onOpenBeside={work && sessionId && metaEnvironmentId ? () => openBesidePicker(sessionId) : undefined}
                onServer={pickServer}
                also={isMaster && sessionId ? <AlsoSendMenu sessionId={sessionId} picked={alsoTo} onToggle={toggleAlso} /> : undefined}
              />
              <ComposerInput
                ref={inputRef}
                placeholder={
                  fieldRefusal
                    ? fieldRefusal
                    : inboxCard
                    ? 'Add a note, or send to start…'
                    : noteCard
                      ? 'Add a message, or send…'
                      : handoffCard
                        ? 'Add context, or send to continue…'
                        : hearer
                        ? hearer
                        : work && !layoutWords().oneSet
                          ? draft
                            ? 'What should it do?'
                            : 'Reply, or steer the work'
                          : shell || (work && draft)
                            ? 'How can I help you today?'
                            : 'Reply…'
                }
                className="composer-field relative max-h-40 min-w-0 flex-1 px-1 py-[3px] font-sans text-sm leading-[22px] text-foreground outline-none"
                tokens={tokens}
                listbox={matches ? menuId : undefined}
                activeOption={matches && rows > 0 ? `${menuId}-${active}` : undefined}
                onFocus={onFocus}
                onKeyDown={onKeyDown}
                onPaste={onPaste}
                attachLargePastes={attachmentsSupported ? attachLargePaste : undefined}
                onState={(text, caret, chips) => {
                  if (text !== draftRef.current) {
                    setDismissed((prev) => (prev ? null : prev))
                    onGesture?.()
                  }
                  onInputState(text, caret, chips)
                }}
              />
              {/* The key's or the host's own refusal rides Send's tooltip too: typed words hide the field's (D5). */}
              <HeldTip held={blocked ? null : asks.refusal}>
                <SendButton
                  intent={intent}
                  compactable={canCompactFirst}
                  command={commandTyped}
                  disabled={!!refused || filing || uploading || (intent !== 'pause' && !sendable)}
                  onSubmit={(invert) => submit(inputRef.current?.value() ?? '', invert)}
                  onPause={() => onPause?.()}
                />
              </HeldTip>
            </div>
          </div>
          {work ? (
            <>
            <WorkComposerRow
              sessionId={sessionId}
              draft={draftRow && rowOpen}
              harness={harness}
              model={model}
              modelSettings={modelSettings}
              runtimeMode={runtimeMode}
              environmentId={environmentId}
              hotkeys={hotkeys && enabled}
              threadType={threadType}
              // Where the draft row under it holds the type and its options, Access is this row's own control.
              everyType={everyType}
              onThreadTypeChange={everyType ? undefined : onThreadTypeChange}
              onModelChange={changeModel}
              onModelSettingsChange={changeModelSettings}
              onRuntimeModeChange={onRuntimeModeChange}
              // A layout with a place control of its own seats it in the draft row under this one.
              onFile={everyType && draftPlacePort.Where ? undefined : onDraftFile}
              beforeFile={saveProjectDraft}
              fieldOf={fieldOf}
              onFiling={setFiling}
              meter={
                <>
                  {draftRow && rowOpen ? null : compactNow}
                  {draftRow && rowOpen ? null : meter}
                </>
              }
            />
            {everyType ? (
              // A job's draft takes the repo draft's own row: the folder is the filing control above, and a job has no branch.
              <DraftRow
                draft={draftRow && rowOpen}
                cwd={cwd}
                recents={recents}
                enabled={enabled}
                busy={busy}
                sessionId={sessionId}
                work
                everyType
                threadType={threadType}
                master={master}
                onMasterChange={onMasterChange}
                draftTitle={draftTitle}
                onDraftTitleChange={onDraftTitleChange}
                onCwdChange={onCwdChange}
                onThreadTypeChange={onThreadTypeChange}
                onFile={onDraftFile}
                beforeFile={saveProjectDraft}
                onFiling={setFiling}
                onClose={() => inputRef.current?.focus()}
              />
            ) : null}
            </>
          ) : (
            <>
              <ComposerBar
                harness={harness}
                runtimeMode={runtimeMode}
                onRuntimeModeChange={onRuntimeModeChange}
                onClose={() => inputRef.current?.focus()}
                accessModes={asks.accessModes}
                // A draft's mode is the window's until it starts; a thread's goes to its host, held while it is away.
                accessHeld={isDraft ? null : blocked}
                model={
                  <ModelPicker
                    quiet
                    harness={harness}
                    model={model}
                    environmentId={environmentId}
                    hotkeys={hotkeys && enabled}
                    onChange={changeModel}
                    onClose={() => inputRef.current?.focus()}
                    settings={{ values: modelSettings, onChange: changeModelSettings }}
                  />
                }
                account={sessionId && harness === 'antigravity' ? <GoogleAccountControl sessionId={sessionId} /> : undefined}
                context={meter}
                compact={compactNow}
              />
              <DraftRow
                draft={draftRow && rowOpen}
                cwd={cwd}
                recents={recents}
                enabled={enabled}
                busy={busy}
                branch={branch}
                sessionId={sessionId}
                hideProjectPicker={hideProjectPicker}
                work={work}
                threadType={threadType}
                master={master}
                onMasterChange={onMasterChange}
                draftTitle={draftTitle}
                onDraftTitleChange={onDraftTitleChange}
                onCwdChange={onCwdChange}
                onChooseFolder={onChooseFolder}
                onNewTerminal={onNewTerminal}
                onBranchChange={onBranchChange}
                onThreadTypeChange={onThreadTypeChange}
                onFile={onDraftFile}
                beforeFile={saveProjectDraft}
                onFiling={setFiling}
                onClose={() => inputRef.current?.focus()}
              />
            </>
          )}
        </div>
      </TooltipProvider>
    </div>
  )
}

/**
 * A draft's first send hands its composer over to the one that mounts for
 * the thread next (the docked footer replaces the empty screen): where the
 * box stood, read once within a second.
 */
export type ComposerHandoff = { sessionId: string; top: number; left: number; at: number }

const HANDOFF_FRESH_MS = 1000
let handoff: ComposerHandoff | null = null

export function recordComposerHandoff(sessionId: string | undefined, rect: { top: number; left: number }, now = Date.now()): void {
  handoff = { sessionId: sessionId ?? '', top: rect.top, left: rect.left, at: now }
}

/** The handoff for this thread (or one recorded before the thread had an id), when fresh. */
export function peekComposerHandoff(sessionId: string | undefined, now = Date.now()): ComposerHandoff | null {
  if (!handoff || now - handoff.at > HANDOFF_FRESH_MS) return null
  return handoff.sessionId === (sessionId ?? '') || handoff.sessionId === '' ? handoff : null
}

export function clearComposerHandoff(taken?: ComposerHandoff): void {
  if (!taken || handoff === taken) handoff = null
}

/**
 * Move a box from where it stood into its place: a transform-only FLIP on
 * the drawer curve over `--dur-slow`. Nothing when it is already there.
 */
export function flipFrom(el: HTMLElement, from: { top: number; left: number }): boolean {
  const rest = el.getBoundingClientRect()
  const dx = from.left - rest.left
  const dy = from.top - rest.top
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return false
  el.style.transition = 'none'
  el.style.transform = `translate(${dx}px, ${dy}px)`
  void el.offsetHeight
  el.style.transition = 'transform var(--dur-slow) var(--ease-drawer)'
  el.style.transform = ''
  const done = (event: TransitionEvent): void => {
    if (event.target !== el || event.propertyName !== 'transform') return
    el.style.transition = ''
    el.removeEventListener('transitionend', done)
  }
  el.addEventListener('transitionend', done)
  return true
}

/** A refused send in a person's words: "Not sent", then the caller's reason when it gave one. */
/** Why a message with files did not go while other masters were picked: a copy carries words alone. */
export const ALSO_NO_FILES = 'Not sent: files go to one thread. Remove them, or send to this thread only.'

export function refusalWords(reason: false | string): string {
  return typeof reason === 'string' && reason.trim() ? `Not sent: ${reason.trim()}` : 'Not sent'
}

/** Whether a draft's type works on a branch, so a folder with no repo is worth saying: a chat, a research
 *  thread or a draft with no type is not, and draws nothing there (DESIGN's chip rule). */
export function needsBranch(type: ThreadType | null | undefined): boolean {
  return !!type && type !== 'chat' && type !== 'research'
}

function hasFiles(data: DataTransfer | null): data is DataTransfer {
  if (!data) return false
  return [...data.types].some((type) => type === 'Files' || type === 'application/x-moz-file')
}

/**
 * Under the composer's row until a thread's first message, 4px below it with
 * the same edges, its pickers' glyphs on the model's: its project, host,
 * branch, type, for a chat Master thread, and the thread's name. After it the row is gone: the branch is changed in the Changes
 * section's head, the type in the thread menu.
 */
export function DraftRow({
  draft,
  cwd,
  recents,
  enabled,
  busy,
  branch,
  sessionId,
  hideProjectPicker,
  work = false,
  everyType = false,
  threadType,
  onCwdChange,
  onChooseFolder,
  onNewTerminal,
  onBranchChange,
  onThreadTypeChange,
  master,
  onMasterChange,
  draftTitle,
  onDraftTitleChange,
  onFile,
  beforeFile,
  onFiling,
  onClose
}: {
  /** No message yet: the row shows; after the first one it folds away. */
  draft: boolean
  cwd: string
  recents: RecentProject[]
  enabled: boolean
  busy: boolean
  branch?: string
  sessionId?: string
  hideProjectPicker?: boolean
  /** A Work draft: no folder or branch picker, and only Work's thread types unless `everyType`. */
  work?: boolean
  /** A job's draft that takes every type (lib/workspacePolicy.ts): the repo draft's own type control, Master among its choices. */
  everyType?: boolean
  threadType?: ThreadType | null
  onCwdChange: (cwd: string) => void
  onChooseFolder?: () => void
  onNewTerminal?: () => void
  onBranchChange?: () => void
  onThreadTypeChange?: (type: ThreadType) => void
  master?: boolean
  onMasterChange?: (master: boolean) => void
  draftTitle?: string
  onDraftTitleChange?: (title: string) => void
  /** For a layout's own place control (lib/draftPlacePort.ts `Where`): files the draft elsewhere, what runs before the
   *  move, and who hears that it waits. */
  onFile?: (to: DraftPlace) => void
  beforeFile?: () => void
  onFiling?: (busy: boolean) => void
  onClose: () => void
}) {
  // New master from this… with a new folder: the host makes it at the first send (masterSuccessor.ts), so the row names
  // it, still, where the folder and the branch would be picked; a pick there would act on the old checkout.
  const newFolder = useSyncExternalStore(sessionStore.subscribe, () => (sessionId ? (sessionStore.get(sessionId)?.draftSuccessor?.folder ?? null) : null))
  const Seat = draftPlacePort.Seat
  const Where = draftPlacePort.Where
  const branchPicker = <BranchPicker cwd={cwd} branch={branch} enabled={enabled && !busy} needsRepo={needsBranch(threadType)} onChange={onBranchChange} onClose={onClose} />
  return (
    <Collapsible open={draft}>
      <CollapsibleContent>
        <div data-composer-draft-row className="group/draft-row @container/draft-row flex h-7 min-w-0 items-center gap-1 px-1.5 pt-1 text-xs text-muted-foreground">
          {Where && sessionId && onFile && !newFolder ? (
            <Where sessionId={sessionId} enabled={enabled && !busy} onFile={onFile} beforeFile={beforeFile} onFiling={onFiling} onClose={onClose} />
          ) : hideProjectPicker || work ? null : newFolder ? (
            <span data-successor-folder className="flex h-6 min-w-0 items-center gap-1 px-2">
              <FolderPlus className="size-3.5 shrink-0" />
              <span className="truncate">{newFolder}</span>
            </span>
          ) : (
            <CwdPicker
              cwd={(sessionId ? draftPlacePort.folderOf?.(sessionId) : undefined) ?? cwd}
              recents={recents}
              enabled={enabled}
              onCwdChange={onCwdChange}
              onChooseFolder={onChooseFolder}
              onNewTerminal={onNewTerminal}
              onClose={onClose}
              chevron
            />
          )}
          {/* A Work draft has one home, a job's or Work Chats': no computer to pick. */}
          {sessionId && enabled && !work ? <DraftHostPicker sessionId={sessionId} onClose={onClose} /> : null}
          {work || newFolder ? null : Seat && sessionId ? (
            // A layout's own control for where the thread works (lib/draftPlacePort.ts); the classic app has none.
            <Seat sessionId={sessionId} enabled={enabled && !busy} master={!!master} onClose={onClose}>{branchPicker}</Seat>
          ) : branchPicker}
          {!threadType || !onThreadTypeChange ? null : (!work || everyType) && master !== undefined && onMasterChange ? (
            <DraftType sessionId={sessionId} threadType={threadType} master={master} lead={work && !Where} work={work} onThreadTypeChange={onThreadTypeChange} onMasterChange={onMasterChange} onClose={onClose} />
          ) : (
            <>
              <ThreadTypeChip value={threadType} onChange={onThreadTypeChange} onClose={onClose} work={work && !everyType} />
              {draft && (!work || everyType) && sessionId ? <DraftOptions sessionId={sessionId} threadType={threadType} onClose={onClose} /> : null}
            </>
          )}
          {draftTitle !== undefined && onDraftTitleChange ? <DraftTitleField value={draftTitle} onChange={onDraftTitleChange} onDone={onClose} /> : null}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
