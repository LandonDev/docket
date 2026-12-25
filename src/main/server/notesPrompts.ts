import { NOTE_SECTIONS, POST_STATUS_TOOL_NAME, UPDATE_NOTES_TOOL_NAME } from '@shared/notes'
import { NOTE_DECISION_TOOL_NAME } from '@shared/away'
import type { SessionMeta } from '@shared/events'
import { sessionScopeOf } from '@shared/work/ids'

/**
 * What the harness is told about its working notes (threadNotes.ts), and
 * the lines the app sends on its own: the reminder before a compaction,
 * the reminder after a turn that committed without updating, and the
 * notes block the first turn after a compaction carries. Mechanics for
 * claude ride the system prompt (orchestration.ts, so a compaction never
 * drops them); other harnesses get the same text in their first-message
 * preamble (threads.ts).
 */

/** The notes mechanics, with the Pointers line and the update moments as one thread kind reads them. A code
 *  thread's words name branches and commits; a Work thread's (a job's mail, files and documents) do not. */
function notesMechanics(pointers: string, moments: string): string {
  return `## Working notes (every thread keeps them)
This thread has a notes file the app keeps beside its attachments (notes.md) and shows live in the Notes panel. It is the ONE document that survives a context compaction (the app re-sends it after each one) and seeds any successor thread (a digest or a plan hand-off carries it ahead of the transcript). Keep it current with the ${UPDATE_NOTES_TOOL_NAME} tool, one section per call (replace, or append a paragraph), under these fixed headings:
- ${NOTE_SECTIONS[0]} — what the thread is for, in two lines.
- ${NOTE_SECTIONS[1]} — the choices made and why, newest last.
- ${NOTE_SECTIONS[2]} — what is done, what is in flight, what is blocked. Its first line is your status: ${POST_STATUS_TOOL_NAME} sets it, so never rewrite State to say it.
- ${NOTE_SECTIONS[3]} — ${pointers}
- ${NOTE_SECTIONS[4]} — what is unresolved, and for whom.
Update when something real changes: once the goal and plan are clear (Goal, Pointers), ${moments} One call per section that changed. A task of a few steps needs no notes. Never update them in place of doing the task, and never only because the app showed them to you. Notes are a brief, not a transcript: short lines, concrete names, no narration. The person may edit the file between your calls and ${UPDATE_NOTES_TOOL_NAME} reads it first, so never rewrite the whole thing from memory — update the section that changed.`
}

export const NOTES_MECHANICS = notesMechanics(
  'files, commands, ids, branches, URLs that matter.',
  'when you make a decision, when work lands or gets blocked (State), after a commit or merge.'
)

/** A Work thread's notes mechanics: no branches, commits or merges. */
export const WORK_NOTES_MECHANICS = notesMechanics(
  'files, links and ids that matter.',
  'when you make a decision, when a step is done or gets blocked (State).'
)

/** The notes mechanics a thread is handed: a Work thread's words, else a code thread's. */
export const notesMechanicsFor = (session: Pick<SessionMeta, 'scope'>): string =>
  sessionScopeOf(session) === 'work' ? WORK_NOTES_MECHANICS : NOTES_MECHANICS

/** What every thread is told about a question, on every harness: in STEER_MECHANICS, and alone in the first message
 *  of a harness the app's tools do not reach (threads.ts appToolsNote), which reads no mechanics. */
export const QUESTION_RULE = 'A plain question gets an answer only: start and change nothing.'

/** The rule every harness gets about a person's message into its turn,
 *  beside the notes mechanics (orchestration.ts for claude's system
 *  prompt, threads.ts for the others' first message). Its last sentence
 *  is what the composer's Ask switch was for, said once to every thread:
 *  a plain question is answered and starts nothing, in a turn or between
 *  turns (the host never tries to tell a question from an order). The
 *  first two sentences were shortened to pay for it: claude.chat with a
 *  Routing table stood 13 bytes under its budget. */
export const STEER_MECHANICS = `## A message during your turn
The person may write into your running turn, inside <user-steer>. Answer it first in one short line (what you took, what you will do), then carry on. ${QUESTION_RULE}
Never wait in a foreground loop: wait for a deploy, a release or a log in a background command (Claude Code: run_in_background) and end the turn; its end wakes you.`

/** What the model reads on the result of a call the host moved to the
 *  background so a steer could be read (sessions.ts backgroundRunning; the
 *  claude driver's PostToolUse hook; Muse tells its own model): the job
 *  still runs, where its result will come from, and what not to do about it. */
export const STEER_MOVED_NOTE =
  'Docket moved this command to the background so you could read a message the person just sent. It is still running: do not start it again, and do not wait on it or poll its output. Answer the person, then carry on or end your turn; its result reaches you by itself when it ends. The CLI stops it 30 minutes after this move; if it needs longer, stop it and start it again with run_in_background and a timeout that covers it.'

/** A person's steer as the harness reads it (sessions.ts steerLive): the
 *  text in its tag, then the one-line rule, so a harness that missed
 *  STEER_MECHANICS still answers it before carrying on, and still takes a
 *  plain question as a question. `ask`: a client marked it one (no desktop
 *  control sets the mark since 2026-12-07; the wire still takes it). */
export function wrapSteer(text: string, ask = false): string {
  if (ask) return `<user-steer>\n${text}\n</user-steer>\nThe person asks this as a question, into your running turn. Before anything else, answer it; change nothing and start nothing because of it, then carry on.`
  return `<user-steer>\n${text}\n</user-steer>\nThe person wrote this into your running turn. Before anything else, answer it in one short line of your own words (what you took from it, what you will do), then carry on. If it only asks a question, answer it and change nothing for it.`
}

/** Whether a message a client marked `ask` goes as a question: a typed command (`/compact`, a skill's name) is the
 *  harness's to parse, so it is never wrapped and never reads as one. */
export const asksQuestion = (text: string, ask: boolean | undefined): boolean => !!ask && !text.trimStart().startsWith('/')

/** A message a client marked as a question (`ask` on the wire: an older
 *  desktop's Ask switch, the phone if it sets it) as the
 *  harness reads it between turns: the text in its tag, then the one-line
 *  rule. Into a running turn it is `wrapSteer(text, true)`. */
export function wrapAsk(text: string): string {
  return `<user-question>\n${text}\n</user-question>\nThe person asks this as a question. Answer it; change nothing and start nothing.`
}

export const NOTES_REMINDER_CONTEXT = `<notes-reminder reason="context">
This window is close to compaction. If the notes are behind what you know, bring the sections that changed current with ${UPDATE_NOTES_TOOL_NAME}, one call each, then carry on with the task. If they are current, carry on.
</notes-reminder>`

/** Sent after a code thread's turn that committed or merged without updating the notes; never to a Work
 *  thread (sessions.ts counts no commit for one). */
export const NOTES_REMINDER_COMMIT = `<notes-reminder reason="commit">
The turn that just ended committed or merged work but did not update the notes. Call ${UPDATE_NOTES_TOOL_NAME} now — State (keep its first line, your status, and write under it what is done and what remains; with no status yet, post one with ${POST_STATUS_TOOL_NAME} first), Pointers (branch, commit, files), Decisions if any — then stop. Do not start new work in this turn.
</notes-reminder>`

/** Whispered once to a master whose status went stale (boardDigest.ts tellStale): read at its next wake. It starts no
 *  turn; a master left settled with news past STATUS_FRESH_MS is woken with `statusFreshLine` in its place.
 *  A status that still holds is posted again, as the quiet line asks (STATUS_QUIET_LINE). */
export const STATUS_STALE_LINE = `<notes-reminder reason="status">
Your batch has moved since your last status. Say with ${POST_STATUS_TOOL_NAME} before this turn ends what you are doing now and why, or what just happened: one plain sentence. When it still holds, post it again.
</notes-reminder>`

/** Whispered to a top master whose last QUIET_REPLIES replies posted no status (statusWake.ts QuietReplies): its status
 *  is how he knows what it does, so it asks for a post with no way out. Read at the next wake, never a turn; dropped if it posts first. */
export const STATUS_QUIET_LINE = `<notes-reminder reason="status">
Your last replies posted no status, and your status is how the person knows what you are doing. Before this turn ends, say with ${POST_STATUS_TOOL_NAME} what you are doing now and why, or what you just found: one plain sentence. When it still holds, post it again.
</notes-reminder>`

/** A watching master's wake for a fresh status (statusWake.ts): its status is older than STATUS_FRESH_MS (`minutes`;
 *  null when it has posted none yet), and it has news it has not read, which goes ahead of this in the same message
 *  (`<batch-news>`). The one wake the host starts for a status; it asks for a post only if the picture changed. */
export const statusFreshLine = (minutes: number | null): string => `<notes-reminder reason="status">
${minutes === null ? 'You have posted no status yet' : `Your status is ${minutes} min old`} and your threads have moved since: the news is above. If the picture has changed for the person, say where things stand now with ${POST_STATUS_TOOL_NAME}: one plain sentence. If it has not, post nothing. This wake is for that alone.
</notes-reminder>`

/** Held for every master with an open batch when Away turns off (sessions.ts awayChanged): read at its next wake, so the first status he reads is current. */
export const STATUS_BACK_LINE = `<notes-reminder reason="back">
The person is back, and your status is the first thing they read. If it no longer says where things stand, post one that does with ${POST_STATUS_TOOL_NAME} before this turn ends: one plain sentence. If it still does, post nothing.
</notes-reminder>`

/** The notes the next window reads first: the summary the harness wrote
 *  is lossy, the notes are what the thread itself chose to keep. */
export function notesAfterCompaction(text: string): string {
  return `<thread-notes>
The context was just compacted and the summary is all this window has of the earlier turns. These are the thread's own notes, kept by it before the compaction — trust them over the summary where they differ. They are current: carry on with the task; update them only when something changes.

${text.trim()}
</thread-notes>`
}

/** The planning thread's notes, ahead of the plan in a build thread's first message. */
export function notesForPlanHandoff(text: string, planTitle: string): string {
  return `<planning-notes thread=${JSON.stringify(planTitle)}>
The planning thread that wrote the plan kept these notes — its decisions, pointers and open questions. Read them with the plan.

${text.trim()}
</planning-notes>`
}

/** How far into the window the reminder fires (a thread compacts at 0.785
 *  of a 200k window and 0.85 of 1M, shared/compaction.ts; 0.7 leaves one
 *  turn to write). A Claude thread that compacts at 400k is measured by the
 *  window 400k is 0.85 of, so it hears it at 329k (sessions.ts
 *  `checkNotesReminder`). */
export const NOTES_REMINDER_FRACTION = 0.7
/** Below this the window counts as fresh again (a manual compaction, a resume). */
export const NOTES_REMINDER_RESET_FRACTION = 0.5
/** A reminder re-arms only this long after the last one and after the
 *  thread's last update_notes: a window that refills to the compaction
 *  point within minutes is the same cause, and once kept a thread looping. */
export const NOTES_REARM_MS = 15 * 60_000

const COMMIT_RE = /\bgit\s+(?:-C\s+\S+\s+)?(?:commit|merge|rebase\s+--continue|cherry-pick)\b|\bgh\s+pr\s+merge\b|\bgit\s+push\b/

/** A shell tool call whose command commits or merges work. */
export function isCommitCall(name: string, input: unknown): boolean {
  if (!/^(?:Bash|shell|Shell|bash|exec_command|run_terminal_cmd)$/.test(name)) return false
  const command =
    input && typeof input === 'object'
      ? ((input as { command?: unknown; cmd?: unknown }).command ?? (input as { cmd?: unknown }).cmd)
      : null
  const text = Array.isArray(command) ? command.join(' ') : typeof command === 'string' ? command : ''
  return COMMIT_RE.test(text)
}

/** The harness called note_decision (claude's `mcp__app__note_decision`, the bridge's `note_decision`). */
export function isNoteDecisionCall(name: string): boolean {
  return name === NOTE_DECISION_TOOL_NAME || name.endsWith(`__${NOTE_DECISION_TOOL_NAME}`) || name.endsWith(`.${NOTE_DECISION_TOOL_NAME}`)
}

/** The harness called post_status (claude's `mcp__app__post_status`, the bridge's `post_status`). */
export function isPostStatusCall(name: string): boolean {
  return name === POST_STATUS_TOOL_NAME || name.endsWith(`__${POST_STATUS_TOOL_NAME}`) || name.endsWith(`.${POST_STATUS_TOOL_NAME}`)
}

/** The harness called update_notes (claude's `mcp__app__update_notes`, the bridge's `update_notes`). */
export function isNotesCall(name: string): boolean {
  return name === UPDATE_NOTES_TOOL_NAME || name.endsWith(`__${UPDATE_NOTES_TOOL_NAME}`) || name.endsWith(`.${UPDATE_NOTES_TOOL_NAME}`)
}
