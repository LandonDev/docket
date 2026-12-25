/**
 * The renderer's lazy chunks (lib/lazyChunk.tsx): every surface that is not
 * on the first-paint path lives behind one of these. The mount points call
 * `surface()`, the triggers spread `intent`, and `scripts/check-bundle-size.ts`
 * holds the index chunk to its budget so a stray static import cannot pull
 * one of these back in. The import targets are barrels where a chunk is
 * more than one module (editorChunk.ts, diffChunk.ts, threadViews.ts).
 */
import { defineChunk } from "../lib/lazyChunk";

export const dormantChunk = defineChunk("archive-dormant", () => import("../chrome/ArchiveDormantDialog"));

/** Settings and every pane in it (SettingsView). */
export const settingsChunk = defineChunk("settings", () => import("./SettingsView"));
/** The Aliax Accounts and Stats pages, with recharts. */
export const aliaxChunk = defineChunk("aliax", () => import("./AliaxPagesView"));
/** The edit card's diff body (DiffBody). */
export const diffChunk = defineChunk("diff", () => import("./diffChunk"));
/** The CodeMirror file editor, its find/replace keys and the git helpers. */
export const editorChunk = defineChunk("editor", () => import("./editorChunk"));
/** xterm and the terminal view. */
export const terminalChunk = defineChunk("terminal", () => import("./TerminalView"));
/** The non-chat thread surfaces: the board, the plan, the research view, the fleet. */
export const threadViewsChunk = defineChunk("threadViews", () => import("./threads/threadViews"));
/** An agent's HTML page in the transcript and the overlay. */
export const htmlRenderChunk = defineChunk("htmlRender", () => import("./HtmlRenderFrame"));
/** A mail chat's cards in the transcript (`mail_offer`), and the mail and person chips in its answers. */
export const mailOfferChunk = defineChunk("work-mail-offer", () => import("../work/mail/chat/OfferCard"));
export const lifeosChipChunk = defineChunk("work-lifeos-chip", () => import("../work/mail/chat/LifeosChip"));
/** A guest link a thread named by its chip, in an answer. */
export const guestChipChunk = defineChunk("work-guest-chip", () => import("../work/guests/GuestChip"));
/** A Work thread's head over its first message: what it left him (transcript/WorkHead.tsx). */
export const workHeadChunk = defineChunk("work-head", () => import("./transcript/WorkHead"));
/** Images, media and their review (MediaViewer). */
export const mediaChunk = defineChunk("media", () => import("./MediaViewer"));
/** The full-window image viewer. */
export const lightboxChunk = defineChunk("lightbox", () => import("../chrome/Lightbox"));
/** The release notes tab and the running build's notes. */
export const releaseNotesChunk = defineChunk("releaseNotes", () => import("./ReleaseNotesSurface"));
/** The thread's right panel with its section bodies (RightPanel). */
export const rightPanelChunk = defineChunk("rightPanel", () => import("./RightPanel"));
/** The full-body search view with its filter menu (SearchView). */
export const searchChunk = defineChunk("search", () => import("./SearchView"));
/** The inbox view and the classic layout's detail pane (InboxView, InboxDetailPane). */
export const inboxChunk = defineChunk("inbox", () => import("./InboxView"));
/** Computers: the place, its Overview and its Screens (ComputersPlace). */
export const computersChunk = defineChunk("computers", () => import("./ComputersPlace"));
/** A thread's expected finish in the strip above its composer, with the words that say a time (ThreadFinish). */
export const threadFinishChunk = defineChunk("threadFinish", () => import("./threads/ThreadFinish"));
/** A thread's acts on servers that wait for his press (servers/ThreadWaits): asked for only while one does. */
export const serverWaitsChunk = defineChunk("serverWaits", () => import("./servers/ThreadWaits"));
/** Masters: every live master on every linked host (MastersView). */
export const mastersChunk = defineChunk("masters", () => import("./MastersView"));
/** Servers: his own machines over SSH, their terminals and files (ServersPlace). */
export const serversChunk = defineChunk("servers", () => import("./servers/ServersPlace"));
/** A server's terminal in a window of its own, drawn by the main window (ServerWindows, lib/serverWindows.ts). */
export const serverWindowsChunk = defineChunk("serverWindows", () => import("./servers/ServerWindows"));
/** Prototypes: every prototype thread of a project and its looks (PrototypesView). */
export const prototypesChunk = defineChunk("prototypes", () => import("./PrototypesView"));
/** The full window of one computer, over the whole app (FullWindow, lib/fullWindow.ts). */
export const fullWindowChunk = defineChunk("fullWindow", () => import("./threads/computer/FullWindow"));
/** The pop-out of one computer, a floating child window the main window draws (PopOut, lib/popOut.ts). */
export const popOutChunk = defineChunk("popOut", () => import("./threads/computer/PopOut"));
/** The all-notes view (NotesView, focusNote). */
export const notesChunk = defineChunk("notes", () => import("./NotesView"));
/** Every select on the Base UI select: the dialogs' and settings' ChoiceSelect, and the composer's
 *  permission, thread type and model setting pickers (components/select-body.ts, components/lazy-select.tsx). */
export const selectChunk = defineChunk("select", () => import("../components/select-body"));

/** A setup link pasted on a computer: the paste, the confirm, the steps and Ready (surfaces/setup/UseSetupLink.tsx). */
export const setupChunk = defineChunk("setup", () => import("./setup/UseSetupLink"));
/** The paused, failed and stale-watch banners above the threads (chrome/ThreadBanners.tsx): a rare state, a beat after the first paint. */
export const threadBannersChunk = defineChunk("threadBanners", () => import("../chrome/ThreadBanners"));
/** The limits strip under the rail's usage rows (chrome/LimitStrip.tsx): mounted only while a thread is stopped on a usage limit. */
export const limitStripChunk = defineChunk("limitStrip", () => import("../chrome/LimitStrip"));
/** The setup link's window-long parts: the giver's Allow notice and the computer's first screen (setup/SetupHost.tsx). */
export const setupHostChunk = defineChunk("setupHost", () => import("./setup/SetupHost"));

/** The accounts a failure card's Pick another account lists (chrome/AccountsList.tsx). */
export const accountsChunk = defineChunk("accounts", () => import("../chrome/AccountsList"));

/** A thread's per-run options (chrome/ThreadTune.tsx, with the page rows it draws): the thread menu's Options…
 *  dialog, and a research draft's own (chrome/DraftType.tsx), warmed as the pointer reaches its glyph. */
export const threadTuneChunk = defineChunk("threadTune", () => import("../chrome/ThreadTune"));

/** A code draft's type switch and its options, in the composer's draft row (chrome/DraftType.tsx): a draft is
 *  seldom the first paint, so it waits for the idle warm-up like the rest. */
export const draftTypeChunk = defineChunk("draftType", () => import("../chrome/DraftType"));

/** A workspace's threads beside the rail, opened from its row's mark (chrome/WorkspaceThreadsPopover.tsx). */
export const workspaceThreadsChunk = defineChunk("workspaceThreads", () => import("../chrome/WorkspaceThreadsPopover"));

/** Every menu, context menu and popover's body (chrome/menuBody.tsx); chrome/menuRows.tsx swaps them in. */
export const menuChunk = defineChunk("menus", () => import("../chrome/menuBody"));

/** A project's or tab group's Customize dialog, opened from its menu (CustomizeGroupDialog). */
export const customizeChunk = defineChunk("customize", () => import("../chrome/CustomizeGroupDialog"));

/** The dialogs an action opens: new project or workspace, project settings and
 *  teardown, a remote folder, thread defaults, the preamble, What's new and
 *  the fleet switches' confirm (chrome/dialogs.ts). */
export const dialogsChunk = defineChunk("dialogs", () => import("../chrome/dialogs"));

/** The composer's slash and @ menu (chrome/CommandPopover.tsx), mounted once a composer first has matches and warmed in the idle slot. */
export const commandMenuChunk = defineChunk("commandMenu", () => import("../chrome/CommandPopover"));

/** The file and symbol pickers, mounted while open (chrome/pickers.ts). */
export const pickersChunk = defineChunk("pickers", () => import("../chrome/pickers"));

/** A box thread's waiting Mac bridge card above its composer (chrome/MacBridgeThreadCards.tsx). */
export const macBridgeChunk = defineChunk("macBridge", () => import("../chrome/MacBridgeThreadCards"));

/** The return from Away (chrome/AwayReturn.tsx): its listener, toast and list, mounted at boot and loaded after the first paint. */
export const awayReturnChunk = defineChunk("awayReturn", () => import("../chrome/AwayReturn"));

/** The rail's virtualizer (@tanstack/react-virtual); the rail lists its cards plainly until it lands. */
export const virtualChunk = defineChunk("virtual", () => import("../chrome/railVirtualRows"));

/** The transcript's message list rows under their chevron (TranscriptOutlineList.tsx). */
export const messageListChunk = defineChunk("messageList", () => import("./TranscriptOutlineList"));
/** A review's notice in the transcript: its line, or the held review's card (ReviewCard). */
export const reviewChunk = defineChunk("review", () => import("./ReviewCard"));
export const linkProposalChunk = defineChunk("linkProposal", () => import("../work/links/ProposalCard"));
/** A harness's question in the transcript (QuestionCard): its card, asked for by the row that holds one and warmed with the first thread. */
export const questionChunk = defineChunk("question", () => import("./QuestionCard"));

/** The right panel's Computer section: the window live or as it was, and the thread's steps (threads/computer/). */
export const computerChunk = defineChunk("computer", () => import("./threads/computer"));

/** A failed turn's card (FailureCard): its actions, the accounts popover and the failure words, drawn only on a turn that failed. */
export const failureCardChunk = defineChunk("failureCard", () => import("./FailureCard"));

/** The messages waiting their turn above the composer (chrome/MessageQueue.tsx), drawn only while a thread has some. */
export const messageQueueChunk = defineChunk("messageQueue", () => import("../chrome/MessageQueue"));

/** The canvas pane beside a Work thread and the composer's chip row (work/canvas). Asked for only by a Work thread or a
 *  composer that holds a chip: nothing of Work is in the first paint (docs/agents/work.md "The first paint"). */
export const workCanvasChunk = defineChunk("work-canvas", () => import("../work/canvas"));
/** A Work subagent's view in its thread's chat place (work/watch), asked for when one shows. */
export const workWatchChunk = defineChunk("work-watch", () => import("../work/watch"));

/** Work's own chrome (work/shell): the Work heading's menus, the Work column's rows and views, Settings → Work and a
 *  Work workspace's page, the LifeOS session. Asked for only once a host has Work on, or on Settings → Work. */
export const workShellChunk = defineChunk("work-shell", () => import("../work/shell"));

/** The Clash dialog's host alone (work/clashes/ClashHost.tsx), for the root to keep once Work goes off on every host
 *  with a clash open (chrome/OnceOnSlot.tsx). Warmed while Work is on; never asked for before. */
export const workClashChunk = defineChunk("work-clash-host", () => import("../work/clashes/ClashHost"));

/** Work's Outbox page, a Work thread's Results section and the return from Away (work/outbox). Asked for only by the
 *  rail's Outbox row, a Work thread's panel, or Away turning off while a host has Work on. */
export const workOutboxChunk = defineChunk("work-outbox", () => import("../work/outbox"));
/** The digest (work/digest): its two toasts, the list's sheet and the Settings section. Asked for only while a host has
 *  Work on, by the rail host's mount and by Settings → Work. */
export const workDigestChunk = defineChunk("work-digest", () => import("../work/digest"));

/** The frame of a page above the Work workspaces (work/places): Today, the weekly review. Asked for by the rail's place
 *  rows and the Go menu, and warmed at idle while a host has Work on; each place's body is a chunk of its own. */
export const workPlacesChunk = defineChunk("work-places", () => import("../work/places"));

/** Work search: the one field over everything in Work (work/search), asked for by its key, its menu row or the rail's
 *  mark; first paint holds only the door (lib/workSearchPort.ts). */
export const workSearchChunk = defineChunk("work-search", () => import("../work/search"));

/** Open beside chat…: the picker over what an existing Work thread's pane can show (work/beside), asked for by the File
 *  menu's row and its key, the canvas pane's ⋯ and the composer's +; first paint holds only the door (lib/besidePort.ts). */
export const besideChunk = defineChunk("open-beside", () => import("../work/beside"));

/** The row under a Work thread's or Work draft's composer (work/composer): the filing control and the one settings
 *  glyph. Asked for only by a composer whose row is Work's (lib/workRow.ts); a code composer never loads it. */
export const workComposerChunk = defineChunk("work-composer", () => import("../work/composer"));

/** The checkpoint strip on the composer's top edge (chrome/SessionReview.tsx): it draws nothing until its host has
 *  answered which files a thread's turns changed, so it lands with that answer and is no part of the first paint. */
export const sessionReviewChunk = defineChunk("sessionReview", () => import("../chrome/SessionReview"));

/** Talking to a thread, past the plain send (surfaces/talk.ts): what an unread steer waits for under its bubble, and a
 *  master's Also send to. The first paint draws the steer's one word and the `+` menu's row; these land with the need. */
export const talkChunk = defineChunk("talk", () => import("./talk"));

/** Every chunk, for the tests and the idle warm-up. */
export const allChunks = {
  settingsChunk,
  aliaxChunk,
  diffChunk,
  editorChunk,
  terminalChunk,
  threadViewsChunk,
  htmlRenderChunk,
  mailOfferChunk,
  lifeosChipChunk,
  guestChipChunk,
  mediaChunk,
  lightboxChunk,
  releaseNotesChunk,
  rightPanelChunk,
  searchChunk,
  inboxChunk,
  notesChunk,
  selectChunk,
  accountsChunk,
  workspaceThreadsChunk,
  menuChunk,
  customizeChunk,
  dialogsChunk,
  pickersChunk,
  commandMenuChunk,
  macBridgeChunk,
  awayReturnChunk,
  virtualChunk,
  messageListChunk,
  reviewChunk,
  linkProposalChunk,
  questionChunk,
  computerChunk,
  workCanvasChunk,
  failureCardChunk,
  workShellChunk,
  workClashChunk,
  workOutboxChunk,
  workPlacesChunk,
  workSearchChunk,
  besideChunk,
  workComposerChunk,
  workDigestChunk,
  computersChunk,
  serverWaitsChunk,
  mastersChunk,
  serversChunk,
  serverWindowsChunk,
  prototypesChunk,
  fullWindowChunk,
  popOutChunk,
  messageQueueChunk,
  talkChunk,
  draftTypeChunk,
  sessionReviewChunk,
};
