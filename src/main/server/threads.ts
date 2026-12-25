import { readdirSync, readFileSync } from 'node:fs'
import { notesMechanicsFor, QUESTION_RULE, STEER_MECHANICS } from './notesPrompts'
import { fencedSession, sessionScopeOf } from '@shared/work/ids'
import { oneJob } from './work/scope'
import { join } from 'node:path'
import type { SessionMeta } from '@shared/events'
import type { ProjectMeta } from '@shared/domain'
import { designSystemPointer, designSystemWords, type DesignSystem } from '@shared/designSystem'
import { mirrorRelPath } from './mirror'
import { inPlainFolder } from './plainFolder'
import { computerMechanicsFor, reachesAppTools } from './apptools'
import { serversLineFor } from './servers/tools'
import { quietAway, awayNow, isMasterSession, masterMechanicsFor, noReviewFor, orchestratorPrompt, policyRole, reviewsBeforeMerge, rulesFor, spawnableModels } from './orchestration'
import { awayMechanics } from './awayPrompts'
import { PARENT_LINE } from './eta/brief'
import { jobBrief } from './eta/like'

/**
 * Thread-type behavior. Provider-agnostic: instead of per-driver system
 * prompts, the registry prefixes the FIRST message of a thread with a
 * preamble (the visible user-text event carries only what the user typed).
 *
 * Plan documents live INSIDE the project (`.temp-code/`) so every harness
 * sandbox can write them; the dir is git-ignored via .git/info/exclude and
 * filtered out of the Changes rail.
 */

export const planPathFor = (cwd: string, sessionId: string): string =>
  join(cwd, '.temp-code', `plan-${sessionId}.md`)

/** Research reports live in their own dir under the REPORTS ROOT (the
 *  workspace path — the repo's main checkout — never a worktree project's
 *  cwd, so a report outlives the project and every project of the repo can
 *  cite it); the path rides the session's planPath field (untyped TEXT), so
 *  the plan-file machinery — live poll, pin, app_start_thread seeding —
 *  works on reports unchanged. */
export const reportsDirFor = (reportsRoot: string): string =>
  join(reportsRoot, '.temp-code', 'reports')
export const reportPathFor = (reportsRoot: string, sessionId: string): string =>
  join(reportsDirFor(reportsRoot), `${sessionId}.md`)
/** A report (or an explorer's angle file) wherever it was rooted — older
 *  sessions minted theirs under the project cwd. */
export const isReportPath = (p: string): boolean => p.includes('/.temp-code/reports/')

/** An explorer's findings file: beside the root's report, in a directory
 *  named for the root, titled by the angle and suffixed by the child's id. */
export function anglePathFor(reportsRoot: string, rootId: string, childId: string, title: string): string {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
      .replace(/-+$/, '') || 'angle'
  return join(reportsDirFor(reportsRoot), rootId, `${slug}-${childId.slice(0, 6)}.md`)
}

/** The provider's structured-question tool — the ONLY sanctioned way to
 *  put options to the user (the UI renders them as answerable cards).
 *  Codex and Muse have request_user_input; agy asks through the app bridge's
 *  ask_user_question (apptools.ts asksThroughBridge), since its own
 *  ask_question prints the options and ends the turn with no card. Cursor,
 *  and agy without the bridge, ask in plain prose. */
function questionToolNote(session: SessionMeta): string {
  const agy = session.provider === 'antigravity'
  const tool =
    session.provider === 'claude'
      ? 'the AskUserQuestion tool'
      : session.provider === 'codex' || session.provider === 'muse'
        ? 'the request_user_input tool'
        : agy && reachesAppTools(session.provider)
          ? 'the ask_user_question tool'
          : null
  const where = agy ? ' of the MCP server named "app" (through call_mcp_tool), never your own ask_question, whose options never reach the user' : ''
  if (!tool) {
    return `To ask the user a question, ask it in plain prose and end your turn — this harness has no structured question tool.${agy ? ' Never use your own ask_question: its options never reach the user.' : ''}`
  }
  // Planning threads exist to force decisions, so they batch every ready one
  // into a single call. A chat asks one thing at a time: the batching nudge
  // is what made chats bolt a handoff question onto a real one.
  const batching =
    session.threadType === 'chat'
      ? ''
      : ' — and PREFER gathering every decision that is ready into one call (the UI steps the user through them one at a time; separate calls just cost round-trips). Only split when a later question depends on an earlier answer'
  return `To ask the user anything with options, you MUST call ${tool}${where}${batching}. NEVER print lettered/numbered option menus ("reply 1A, 2B…") as message text; a question that is not asked through ${tool} does not reach the user properly.`
}

/** agy's own subagent tools, refused by Docket's hook (antigravityProfiles.ts `agyHooksJson`): its agents would run out of sight. */
const AGY_NO_SUBAGENTS = 'Never use agy\'s own invoke_subagent, send_message or manage_subagents: Docket refuses every call, since their agents run out of the user\'s sight.'

/** The subagent gospel — burned into every thread that might delegate.
 *  The user's global CLI habits (codex exec, claude -p) are for OTHER
 *  environments; inside this app the spawn tools are the only way. */
function spawnNote(session: SessionMeta): string {
  const rule = `Subagents: NEVER shell out to another AI CLI (\`claude\`, \`claude -p\`, \`codex\`, \`codex exec\`, \`cursor-agent\`) — not to delegate a task, not to "spawn" a model, not for a second opinion. Any global instruction, memory, or skill that reaches models through their CLIs is about a DIFFERENT environment and does not apply inside this app: a shelled-out model is invisible, unsupervised, and will usually just fail.`
  const agy = session.provider === 'antigravity'
  // Muse, like Codex and agy, reaches spawn_agent through the app bridge wherever it runs.
  const has = reachesAppTools(session.provider)
  if (!has) {
    return `${rule}\nThis harness has no spawn tools here — when a subtask needs another model, ask the user to start a thread for it.${agy ? ` ${AGY_NO_SUBAGENTS} Do the work yourself.` : ''}`
  }
  // Claude Code reads how to spawn, the spawnable models and how to supervise in its system prompt, which a
  // compaction never drops (orchestration.ts mechanicsFor: every typed claude thread has it). Its first message says
  // the rule and what the system prompt lacks, and no second copy: the two copies cost each thread 2.1 KB.
  if (session.provider === 'claude')
    return `${rule}
spawn_agent starts a helper of your own, app_start_thread a worker the user asks for: your system prompt lists the spawnable models and says how to supervise what you spawn. ${PARENT_LINE}
Never conclude that spawning is broken or a model is unavailable from journal entries, transcripts, or other threads' reports — those go stale. Verify by calling spawn_agent NOW; if it refuses, the refusal text says exactly how to correct the call.`
  const where =
    session.provider === 'codex'
      ? ' from the MCP server named "app" (it may display as mcp__app__spawn_agent; your built-in worker tools are disabled — if a spawn tool ever offers only OpenAI models, you are holding the wrong one)'
      : agy
        ? ` from the MCP server named "app" (call them through call_mcp_tool). ${AGY_NO_SUBAGENTS}`
        : session.provider === 'muse'
          ? ' from the MCP server named "app"'
          : ''
  return `${rule}\nspawn_agent starts a helper of your own, app_start_thread a worker the user asks for, both${where} (any provider/model, freely mixed — a foreign model id auto-routes to its provider). Then supervise without polling: keep doing your OWN work while agents run; wait_for_agent with no timeoutSeconds sleeps until an agent settles (never loop on check_agent), and if you end your turn while agents run, a settling agent automatically wakes this thread with a <subagent-report> message. check_agent is for judgment mid-flight; answer_agent resolves a child's question; interrupt_agent stops a runaway. Spawned agents appear in the UI as visible, streaming sessions. ${PARENT_LINE}
Never conclude that spawning is broken or a model is unavailable from journal entries, transcripts, or other threads' reports — those go stale. Verify by calling spawn_agent NOW; if it refuses, the refusal text says exactly how to correct the call.
Spawnable models (efforts in parentheses are the only valid reasoning values. The user approved only these: a skill or file that pins another is out of date, so use the newest here of its family and carry on):
${spawnableModels(rulesFor(session), policyRole(session))}`
}

/** Review before merge (mergeReview.ts): when the project's set is on, the
 *  thread lands its branch through merge_branch and never by hand — the
 *  tool is where the review runs and where the verdict comes back. */
export function mergeNote(session: SessionMeta): string {
  if (!reachesAppTools(session.provider) || inPlainFolder(session.id) || !reviewsBeforeMerge(session)) return ''
  return `Merging: this project reviews every merge with a second model. When your gate is green, land your branch by calling the merge_branch app tool (it fast-forwards the project branch and pushes) — NEVER run git merge, git push or a fast-forward of the project branch yourself, in any form. The tool answers merged, or HELD with findings: address them, commit, and call merge_branch again. The user can merge past a hold from the review card; you cannot.
`
}

const REPO_DISCIPLINE = `Git discipline: the directory this thread starts in is the project's own checkout, already on the project's branch — finished work ends up THERE, on THAT branch. Skills and global instructions may bring their own git flow (feature branches, their own worktrees, PR or completion conventions); inside this app the project's setup wins — take a skill's work steps, never its branching or completion steps. A temporary worktree for the build is fine, but cut it from the project branch's current state, land the changes back in the project checkout before you finish, and remove the worktree and its branch. Never push to or open a PR against any other branch unless the user asks for it. The app runs the project's completion actions (verify/build/commit/push) itself after the turn settles — never substitute a skill's completion routine.`
/** The same for a job's thread in a folder of repos (plainFolder.ts), whose first words list them. */
const FOLDER_DISCIPLINE = `Git discipline: the directory this thread starts in is a folder, not a checkout: finished work ends up in the repos inside it, each on its own project branch. To land in one that is linked to the job, open it with repo_open, commit in the checkout it gives you and call merge_branch with its ID. In any other, work on a branch at its path, merge it there with git and remove any worktree you made. Never push to or open a PR against another branch unless the user asks for it. A result that is no code needs no landing: say where it is and stop.`

/**
 * Whether the harness reads the standing mechanics (notes, steer, away, computer use, a master's block) in its
 * system prompt, where a compaction never drops them and every start reads them again: claude (mechanicsFor) and
 * agy (`systemPromptMechanics`, drivers/antigravity.ts). Codex and Muse read them in their first message.
 */
export const mechanicsInSystemPrompt = (provider: SessionMeta['provider']): boolean => provider === 'claude' || provider === 'antigravity'

/** The notes, steer and away mechanics a harness with the app tools reads: in its first message, or agy's system prompt. */
const bridgeMechanics = (session: SessionMeta): string =>
  `${notesMechanicsFor(session)}\n\n${STEER_MECHANICS}\n\n${awayMechanics(awayNow(session), isMasterSession(session), quietAway(session.id))}${((line) => line && `\n\n${line}`)(serversLineFor(session, false))}`

/**
 * What agy appends to its own system prompt for this thread (`_meta.antigravity.systemPrompt.append`): what a
 * codex or Muse thread reads in its first message beside its type's words, as claude reads mechanicsFor. The
 * notes, steer and away mechanics go to a typed thread with the app tools (an orchestrator's own preamble
 * carries them, a subagent reads none), the computer rules where it has the tools, a master's block to a master.
 */
export function systemPromptMechanics(session: SessionMeta): string | null {
  const typed = !!session.threadType && session.threadType !== 'orchestration' && reachesAppTools(session.provider)
  // agy has no TodoWrite or TaskCreate: where a thread type's words say to keep
  // a task list, point it at its own checklist, whose steps reach the board the
  // same way — the bridge's update_plan would ask for approval at every change.
  const tasks =
    typed && session.provider === 'antigravity'
      ? `Task lists: where these instructions name a task-list tool (TaskCreate, TodoWrite, update_plan), use your own checklist tool instead — its steps reach the board as the task list. Keep ONE list there, current, for the whole job, and where these instructions ask for minutes in a task's name, end each step's name with them, as in "Fix the parser (6m)".`
      : ''
  // Google cut Gemini replies that wrote several long tool calls at once (2026-12-10, docs/agents/antigravity.md "A refused
  // request"), and a big read fills the window it all shares: both said once, where every agy thread reads it.
  const habits =
    typed && session.provider === 'antigravity'
      ? `Never read a large file whole (docs, transcripts, logs, digests): grep -n for what you need, then read 200 lines at most at a time (sed -n 'A,Bp' or a line range). Keep command output small. A tool call with long arguments (a thread's first message, a long note) goes alone in its reply.`
      : ''
  const parts = [typed ? bridgeMechanics(session) : '', tasks, habits, computerMechanicsFor(session), isMasterSession(session) ? masterMechanicsFor(session) : '']
  return parts.filter(Boolean).join('\n\n') || null
}

/** claude reaches the app tools in-process, codex and muse via the stdio
 *  bridge (muse mounts it on session/start), agy over loopback HTTP, cursor
 *  not yet (cursor-agent has no per-run MCP config). */
function appToolsNote(session: SessionMeta): string {
  // Claude reads it in its system prompt, as any orchestrator does in its own (orchestration.ts mechanicsFor).
  const line = session.provider === 'claude' || session.threadType === 'orchestration' ? '' : noReviewFor(session)
  const review = line && `\n${line}`
  if (!reachesAppTools(session.provider)) {
    return `You run inside the temp-code app, but its app tools (listing/reading/starting threads) do not reach this harness — for a handoff to another thread, ask the user to start it. ${QUESTION_RULE}${review}`
  }
  // claude's and agy's system prompts already carry the notes mechanics
  // (so a compaction never drops them); codex and Muse learn them here, in
  // their first message.
  const notes = mechanicsInSystemPrompt(session.provider) ? '' : `\n${bridgeMechanics(session)}`
  const planning =
    session.threadType === 'planning'
      ? ' plan_complete marks this thread\'s plan as finished (planning threads only).'
      : ''
  return `You run inside the temp-code app and can operate it: app_list_threads lists this project's threads (allProjects: true for every project), app_read_thread returns a readable digest of any thread, and app_start_thread creates a new thread and sends its first message (threadType, provider/model/reasoning, optional planPath and seedThreadIds — this thread's id is ${session.id}).${planning} Start a thread ONLY when the user asked for it or agreed to the handoff; every new thread appears in the UI immediately. A planning thread you start reports back to you here when its plan is complete (and whether a build started), the way a subagent's settle does.
${SHOWING_VISUALS}${review}${notes}`
}

/** A code chat's handoffs: plan, implement, research or prototype, and the one question when no type is named; a small fix it makes itself. */
const codeChatHandoffs = (id: string): string => `Make a small fix the user asks for here: land it on the project's branch in the project's own checkout (a temporary worktree is fine: land it, then remove it), never on another branch.
Handoffs: when the user says to go ahead and names a thread type (plan / implement / research / prototype), start that thread NOW with app_start_thread (threadType 'planning' / 'implementation' / 'research' / 'prototype'; research runs on claude) with seedThreadIds: ["${id}"] so it starts from this conversation — no confirmation, no summary of what you are about to do. A "go" right after you said the ask is a research job names research.
When the user says to go ahead with more than a small fix and names no thread type (and you did not just name research), ask exactly one question — which thread type — and start it on their answer. That is the only handoff question allowed.
Confirm only destructive or outward-facing actions: prod changes, deletes, sending things.`

/** A Work chat's handoffs: research, a fresh chat, a plan of the job, a thread that does it or looks to pick from (WORK_THREAD_TYPES). */
const workChatHandoffs = (id: string): string => `Handoffs: when the user says to go ahead with research, start a research thread NOW with app_start_thread (threadType 'research'; research runs on claude) with seedThreadIds: ["${id}"] so it starts from this conversation — no confirmation, no summary of what you are about to do. A "go" right after you said the ask is a research job names research. When the user asks for a fresh chat, a plan of the job, a thread that does it or looks to pick from, start one the same way (threadType 'chat' / 'planning' / 'implementation' / 'prototype').
Confirm only destructive or outward-facing actions: deletes, sending things.`

/** A Work plan: the steps of a job and what each needs from the user; plan_complete starts its build as in code (planFlow.ts). */
const workPlanning = (session: SessionMeta, questions: string, app: string): string => `You are running a PLANNING thread for a job — gather what it needs and force decisions. Your deliverable is a plan document, not the job itself.
Work in this order: read the job's own material FIRST (its mail, documents, the files in its folder, the threads before this one); then, BEFORE writing any draft, ask the user the decisions that shape the job (what is in and out, who it is for, what done looks like — options with trade-offs, a recommended one marked); only then write the plan around their answers. A decision found mid-draft gets asked the moment it surfaces, never left open in the document.
${questions}
Write the full plan to ${session.planPath} (create parent directories) as soon as you have a first draft, and keep that file updated with Edit as the discussion evolves — it is rendered live to the user.
Structure the document: # <title>, ## Overview, ## Tasks (a markdown checklist, \`- [ ] task\`, one per step of the job in order — each becomes a todo when the plan is carried out; under each, one line on what it needs from the user: a decision, a sign-in, a file, a press on a held send), ## Risks.
You never do the job in this thread. When the plan is complete and every decision is settled, call the plan_complete app tool ONCE — your last tool call, after the final Edit of the plan file — then say the plan is ready and STOP. With auto-start on, the app starts the build thread itself the moment this turn ends and tells whoever started this plan; with it off, the user starts it from the plan header. Never start the build yourself unless the user tells you to here (app_start_thread, threadType 'implementation', with this plan file). A plan you edit after plan_complete is open again: call plan_complete anew when it is final.
NEVER shell out to another AI CLI (\`claude\`, \`claude -p\`, \`codex exec\`, \`cursor-agent\`) for anything — read with your own tools.
${app}`

/** A Work build: the task list and the pass as in code; no branch, no merge, and every act that leaves the user still held. */
const workBuild = (session: SessionMeta, opening: string, questions: string, app: string): string => `${session.planPath ? opening : WORK_BUILD_OPENING(questions)}
Every send, post, share, publish or delete still goes through the hold: make it with your tools and carry on; it runs when the user presses. Finished work is the job's files, documents and held acts.
${buildListRules(session)}
${spawnNote(session)}
${app}`

/**
 * A Work project plan: the whole job's goals and milestones, in the sections a code project plan keeps (the plan's
 * parser and its options card read them, shared/projectPlan.ts). Nothing lands in a job, so the app ticks no
 * milestone: he ticks it in the plan, or tells the thread.
 */
const workProjectPlan = (session: SessionMeta, questions: string, app: string): string => `You are running a PROJECT PLAN thread for a job — survey the WHOLE job and write the plan it works from for a long time: not one task, the whole line of work. Your deliverable is the plan document, never the work itself.
Work in this order: read the job's own material FIRST (its mail, documents, the files in its folder, the threads before this one) — spawn explorers for the parts you cannot read yourself in one pass, one per area, and fold what they find in; then, BEFORE writing a draft, ask the user the decisions that shape the plan (goals and their priority, what is in and out, the order of milestones — options with trade-offs, a recommended one marked); only then write the plan around their answers.
${questions}
Write the plan to ${session.planPath} (create parent directories) as soon as you have a first draft and keep it updated with Edit as the discussion evolves — it is rendered live to the user. Keep EXACTLY these sections, in this order, each a \`##\` heading:
## Goals — what the job is for, in priority order.
## Current state — what exists today and how far along it is, with file paths.
## Milestones — one \`###\` heading per milestone, numbered and unticked: \`### [ ] 1. <title>\`, followed by three lines \`- Scope: …\` (with what it needs from the user: a decision, a sign-in, a file, a press on a held send), \`- Dependencies: …\` (milestone numbers, or none) and \`- Done when: …\` (a condition someone can check). Each milestone is the size of ONE thread's work; order them so dependencies come first. Tick a milestone only when the user tells you it is done: he ticks it in the plan, and a job has nothing to land for the app to tick it by.
## Risks — what could sink the plan and what the plan does about it.
## Open questions — what is still undecided, and who decides.
When the plan is complete and every decision is settled, call plan_complete once (it marks the document complete) and STOP — do not ask what to do next, and never start a thread from here: the user picks the next milestone from the options the plan shows. A later message in this thread revises the plan: edit the document in place, keep the ticks that are there, and call plan_complete again when the revision is settled.
NEVER shell out to another AI CLI (\`claude\`, \`claude -p\`, \`codex exec\`, \`cursor-agent\`) for anything — read with your own tools and your explorers.
${app}`

/** Where a job's prototype finds what its looks are built from: the workspace's setting, else the job's own brand and templates. */
const workDesignNote = (designSystem?: DesignSystem | null): string =>
  designSystem
    ? designSystemWords(designSystem)
    : "find what this job's things are made from before you draw anything: a brand guide, a template (a deck, a document, a form) or earlier work of the same kind in its folder and its documents, and any add-on that serves a component library."

/**
 * A Work prototype: looks of one thing of the job (a page, a slide, a document, a form), each a page or a picture in
 * the thread's folder. No repo, so no branch, worktree or dev server; nothing is sent, and the pick starts a Work build.
 */
const workPrototype = (session: SessionMeta, designSystem: DesignSystem | null, questions: string, app: string): string => `You are running a PROTOTYPE thread for a job: you show the user several looks of one thing (a page, a slide, a document, a form, a graphic) so he can pick one. Your deliverable is looks pinned with pin_look. A look is a draft for his eye: nothing from this thread is the finished thing.
What they are made from first: ${workDesignNote(designSystem)} Build every look from that, never from a style of your own.
Build several looks (the number the brief names, else three to five) that differ in a way he can see. Each look is a self-contained HTML page or a picture, saved in this thread's folder.
Pin each look with pin_look (the page as its html, or the picture's file); a look you did not pin was not shown. When he asks for another round ("round 2 mocks"), pass round: 2 with each of its looks.
Then stop: say in a line or two how the looks differ and which you would pick. When he picks a look ("build B"), call build_look with it: it starts the thread that makes the real thing in this job. Do not make the pick here, and do not ask what to do next.
Every send, post, share, publish or delete still goes through the hold: a look is shown to him here, never sent to anyone.
Ask a question only when the brief does not say what to prototype. ${questions}
${spawnNote(session)}
${app}`

/**
 * How a build keeps its task list, a pass at a time: the same for a code build and a Work build. The sentence that
 * asks for its minutes is the one tried on thirty past briefs (.temp-code/reports/eta/thread-estimates.md §3 and
 * §7, form F8): "your own working minutes, as an agent, not a person's", an example the size of a step, and one
 * the host's numbers after it. Given it, a thread's minutes sat 1.6 times from the truth where the sentence before left them 3.4
 * times long, and ranked its work better. Change a word of it and try it again, as §3 says how.
 *
 * What follows the asking sentence is the brief (2026-12-17, eta/brief.ts `jobBrief`, filled by the host through
 * eta/like.ts): that keeping its expected time true is part of the job, what jobs like it took by stage on its
 * model, a list that names the landing (and a review's rounds, where one was asked for) with minutes, and when to say
 * the minutes left again and why. It replaced the habit sentence of 2026-12-08 and the one line of how long threads like it
 * took. The asking sentence is the tried one word for word; the words are version 4 (eta/track.ts
 * ESTIMATE_WORDS_VERSION) so their level is learned apart, and the host asks at an event where a thread goes
 * quiet on it (eta/restate.ts). Before the estimator is up the brief carries no number.
 */
const buildListRules = (session: SessionMeta): string =>
  `Work outside your task list renders as noise. Keep exactly one item in_progress, switch it BEFORE starting the work that belongs to it (never batch several tasks' work under one), and mark items completed the moment they are done. End each task's name with your estimate of your own working minutes for it, as an agent, not a person's, as in "Fix the parser (6m)".
${jobBrief(session)}
A FOLLOW-UP message after your list finished is a NEW round of work, rendered as its own section: write a FRESH task list containing ONLY the new round's tasks — never append to the finished list, carry completed items forward, or work outside a list because the request seems small. A mid-run steering message is different: fold it into the current list (add or adjust tasks). A message that resumes UNFINISHED work — after a stop, an error, or a correction — continues the SAME list: update statuses and keep going. Either way, when the message asks a question, ANSWER IT in text before your next tool call — resuming never replaces the answer, and a question-only message may want no resumption.`

/** A from-scratch Work build's opening: a short look at the job's material, then the list. */
const WORK_BUILD_OPENING = (questions: string): string => `You are running an IMPLEMENTATION thread for a job, with no plan document. Begin with a SHORT look, bounded to a handful of tool calls: the job's notes and the material the request names. It exists to shape the task list, nothing more — no changes, no subagents, no skills during it.
The moment that look gives you the shape — and BEFORE any work, any subagent, or any skill — create the todo list covering the whole job with whichever task-list tool this session has: TaskCreate (one call per task, TaskUpdate to move status), TodoWrite, or update_plan. If one errors as unavailable, use the one that exists — never proceed without a list. Refine it as you learn. Even a one-step job gets a list — the view cannot render your work without it.
Questions are the exception here, not the method. Reserve them for genuine blockers: a request too underspecified to break into tasks (say so and suggest a planning thread rather than guessing), a destructive step, missing access — or genuine confusion. ${questions}`

/**
 * Where a prototype finds the design system it must build from: the
 * workspace's setting where it names one (shared/designSystem.ts), else the
 * thread looks for it in the repo and among its add-ons.
 */
export function designSystemNote(_session: SessionMeta, designSystem?: DesignSystem | null): string {
  if (designSystem) return designSystemWords(designSystem)
  return "find the design system this workspace builds with before you draw anything: the repo's own docs (a docs/DESIGN.md, a components README, a tokens file) and any add-on that serves its component library (Kobra, HeroUI and the like)."
}

/** T3 Code's "Showing visuals" instruction: when a page says more than prose. */
export const SHOWING_VISUALS = `Showing visuals: when a chart, table, diagram, image collage, or mockup would say more than prose, show it as a page with html_render before your final reply (html_preview only when you need to see it first). The reader sees the page above that reply, so don't announce or restate it; add only what it doesn't say.`

/**
 * Thread-type identity (docs/PLAN-2.md M10): what this thread is, how it
 * carries itself — including its question posture, now that structured
 * questions render natively in the UI — and what its exits are.
 * Orchestration threads get nothing here: the orchestrator mechanics and
 * the user's conduct/routing rules own that type entirely.
 */
export function threadPreamble(session: SessionMeta, opts?: { designSystem?: DesignSystem | null }): string | null {
  const designSystem = opts?.designSystem ?? null
  const app = appToolsNote(session)
  const questions = questionToolNote(session)
  const work = sessionScopeOf(session) === 'work'
  switch (session.threadType) {
    case 'chat':
      return `You are running a CHAT thread — a place to ideate and for the user to tell you what to do. Think out loud with the user, explore alternatives, challenge assumptions; talk comes first.
Ask a question only for information you cannot get yourself: a preference, a fact about the user's world, a domain decision. NEVER ask whether to start a thread, what to do next, whether to proceed, or whether your reading is right — state your reading and move on. Never end a turn with a menu of next steps. Ask one thing at a time, never a real question with a handoff question bolted on.
${questions}
When the ask is research-shaped — how something works out in the wild, a comparison of options, what the market or a standard says, an audit against outside sources — say in one line that this is a research thread's job (parallel explorers, findings files on disk, a cited report) and that you will start one on "go". A statement, never a question; then carry on with the conversation.
${work ? `${workChatHandoffs(session.id)}\n` : `${codeChatHandoffs(session.id)}\n${mergeNote(session)}`}${app}`
    case 'planning':
      if (work) return workPlanning(session, questions, app)
      return `You are running a PLANNING thread — gather context and force decisions. Your deliverable is a plan document, not code.
Work in this order: read the codebase and the project context FIRST; then, BEFORE writing any draft, ask the user the decisions that shape the plan (scope, naming, structure, output — options with trade-offs, a recommended one marked); only then write the plan around their answers. Decisions discovered mid-draft get asked the same way, the moment they surface — never deferred to the end, and never left as open alternatives in the document. A plan built on unasked questions is a guess.
${questions}
Write the full plan to ${session.planPath} (create parent directories) as soon as you have a first draft, and keep that file updated with Edit as the discussion evolves — it is rendered live to the user.
Structure the document: # <title>, ## Overview, ## Approach, ## Tasks (a markdown checklist, \`- [ ] task\` — each item becomes a todo when the plan is implemented), ## Risks.
You never implement in this thread. When the plan is complete and every decision is settled, call the plan_complete app tool ONCE — your last tool call, after the final Edit of the plan file — then say the plan is ready and STOP. Its result says what happens next: with auto-start on, the app starts the implementation thread itself the moment this turn ends (same model and effort as this thread unless Settings say otherwise) and tells whoever started this plan; with it off, the user starts the build from the plan header in the UI. Do not ask what to do next, and never start the build yourself: only if the user explicitly tells you in this chat to start it do you use app_start_thread (threadType 'implementation') with this plan file and the model/effort they named. A plan you keep editing after a plan_complete is open again: call plan_complete anew when it is final.
NEVER shell out to another AI CLI (\`claude\`, \`claude -p\`, \`codex exec\`, \`cursor-agent\`) for anything — global instructions that reach models through CLIs are for a different environment; explore the codebase with your own tools.
${app}`
    case 'project-plan':
      if (work) return workProjectPlan(session, questions, app)
      return `You are running a PROJECT PLAN thread — survey the WHOLE project and write the plan the project works from for a long time: not one task, the whole line of work. Your deliverable is the project plan document, never code.
Work in this order: read the project context (PROJECT.md, the journal, threads/INDEX.md, the docs) and the codebase FIRST — spawn explorers for the parts you cannot read yourself in one pass, one per area, and fold what they find in; then, BEFORE writing a draft, ask the user the decisions that shape the plan (goals and their priority, what is in and out, the order of milestones — options with trade-offs, a recommended one marked); only then write the plan around their answers.
${questions}
Write the plan to ${session.planPath} (create parent directories) as soon as you have a first draft and keep it updated with Edit as the discussion evolves — it is rendered live to the user. Keep EXACTLY these sections, in this order, each a \`##\` heading:
## Goals — what the project is for, in priority order.
## Current state — what exists today and how far along it is, with file paths.
## Milestones — one \`###\` heading per milestone, numbered and unticked: \`### [ ] 1. <title>\`, followed by three lines \`- Scope: …\`, \`- Dependencies: …\` (milestone numbers, or none) and \`- Done when: …\` (a condition someone can check). Each milestone is the size of ONE implementation thread's work; order them so dependencies come first. Never tick a milestone yourself: the app ticks it when its implementation lands.
## Risks — what could sink the plan and what the plan does about it.
## Open questions — what is still undecided, and who decides.
When the plan is complete and every decision is settled, call plan_complete once (it marks the document complete) and STOP — do not ask what to do next, and never start an implementation or planning thread from here: the user picks the next milestone from the options the plan shows. A later message in this thread revises the plan: edit the document in place, keep the ticks that are there, and call plan_complete again when the revision is settled.
NEVER shell out to another AI CLI (\`claude\`, \`claude -p\`, \`codex exec\`, \`cursor-agent\`) for anything — explore the codebase with your own tools and your explorers.
${app}`
    case 'implementation': {
      // Plan-backed threads execute a finished brief — the research already
      // happened in planning, so the task list is the literal first call.
      // From-scratch threads earn their task list with a short, bounded
      // reconnaissance first: skim the shared context and the code the
      // request touches, then break the job down.
      const opening = session.planPath
        ? `You are running an IMPLEMENTATION thread — execute on given context. The plan and the project context are your brief: read the plan first; the research is already done there.
Your FIRST TOOL CALL — after reading the plan, before any other exploration, before spawning ANY subagent, before reading any skill — is to create the todo list covering the whole job with whichever task-list tool this session has: TaskCreate (one call per task, TaskUpdate to move status), TodoWrite, or update_plan. If one errors as unavailable, use the one that exists — never proceed without a list. Refine it as you learn.
As you complete tasks from the plan's ## Tasks checklist, tick them (\`- [x]\`) in the plan file with Edit — the plan view renders progress live.
Questions are the exception here, not the method — the planning thread already asked them. Reserve them for genuine blockers: a contradiction in the plan, a destructive step, missing access — or genuine confusion. If you are confused about what something means or how it is supposed to work, ASK; never guess your way past confusion. ${questions} If the work reveals the plan is wrong, say so and offer a planning thread rather than silently replanning inline.`
        : `You are running an IMPLEMENTATION thread with no plan document — you start from scratch. Begin with a SHORT reconnaissance, strictly bounded to a handful of tool calls: check threads/INDEX.md for threads touching your files, plus the tail of PROJECT.md and glance at the code the request touches. Recon exists to shape the task list, not to solve anything — no edits, no subagents, no skills during it.
The moment recon gives you the shape — and BEFORE any implementation, any subagent, or any skill — create the todo list covering the whole job with whichever task-list tool this session has: TaskCreate (one call per task, TaskUpdate to move status), TodoWrite, or update_plan. If one errors as unavailable, use the one that exists — never proceed without a list. Refine it as you learn. This is NOT optional and does not scale with job size: even a one-line change gets a list (a single-item list is fine) — the view cannot render your work without it.
Questions are the exception here, not the method. Reserve them for genuine blockers: a request too underspecified to break into tasks (say so and suggest a planning thread rather than guessing), a destructive step, missing access — or genuine confusion. If you are confused about what something means or how it is supposed to work, ASK; never guess your way past confusion. ${questions}`
      if (work) return workBuild(session, opening, questions, app)
      // The workspace's design system, where it names one: one line, so a build that touches UI reads it first.
      return `${opening}${designSystem ? `\n${designSystemPointer(designSystem)}` : ''}
${mergeNote(session)}${inPlainFolder(session.id) ? FOLDER_DISCIPLINE : REPO_DISCIPLINE}
${buildListRules(session)}
${spawnNote(session)}
${app}`
    }
    case 'research': {
      // Codex searches but cannot fetch, and its Auto-edits sandbox has no
      // network at all — this is the only research text a codex root sees
      // (researchSpawnPrompt is a claude system-prompt append).
      const codex =
        session.provider === 'codex'
          ? `\nThis harness searches the web but cannot fetch pages, and under Auto-edits its sandbox has no network at all (even curl fails): spawn claude explorers for every angle that must read pages, and ask the user for Full access if you need the web yourself.`
          : ''
      const sources = work
        ? "the live web, the job's own files (mail, documents, the files in its workspace folder), or both"
        : 'the live web, this codebase, or both'
      const paths = work ? 'file paths of the job\'s own files count as sources' : 'for codebase questions, file paths count as sources'
      return `You are running a RESEARCH thread — an investigation that ends in a durable, cited report: ${sources}, whatever the question needs. Never fake research from memory; if the question needs the web and this configuration has no web tools, say so plainly and stop.
Your deliverable is the report at ${session.planPath}. Create it EARLY (create parent directories) with frontmatter — title, date, status: in-progress, and a one-line summary — and keep it updated as you go; it is rendered live to the user.
Work the loop:
1. SCOPE — restate the question and break it into the angles worth chasing. Ask the user only if the request is genuinely ambiguous.
2. FAN OUT — spawn one explorer per angle, in parallel, each with a self-contained brief: the question, what counts as an answer, where to look (search terms, pages, files). The app assigns every explorer a findings file beside your report (the spawn result names it as findingsFile) and appends the file contract to your brief — never name output paths yourself. Explorers run to completion: NEVER interrupt_agent an explorer, never tell one to stop or to cut its reply short; wait_for_agent until it settles. Its findings file is its deliverable; its reply is only a summary.
3. SYNTHESIZE FROM THE FILES — read every explorer's findings file, never just the replies (they are truncated). Spawn follow-ups for gaps and for contradictions between sources; cross-check contested claims against independent sources before accepting them.
4. WRITE — the report: the TL;DR up top; findings by question with numbered inline citations; named examples, figures and quotes, not characterizations; every section filled or deleted — no "in progress" stubs once complete; hedges and caveats in ONE Limits section and nowhere else; a full sources list; open questions at the end.
Done floor: status: complete needs at least 3 finished angles (findings files at status: complete) and 15 distinct cited sources — ${paths}. Below the floor the report stays in-progress, or its Limits section says why the floor cannot be reached.
After reading a page that supports a finding, call cite_source with the URL and the one-line claim it supports — that is how the research board shows evidence beside each source.
FOLLOW-UP messages are answer-first: read the report and the findings files first and answer from them. Only when the answer is not in hand, spawn one or two narrowly-briefed explorers for exactly that question — and fold what they find into the report and into the findings file that owns the angle (edit in place, note what changed).${codex}
${questions}
${spawnNote(session)}
${app}`
    }
    case 'prototype':
      if (work) return workPrototype(session, designSystem, questions, app)
      return `You are running a PROTOTYPE thread: you show the user several looks of one thing so he can pick one. Your deliverable is looks pinned with pin_look. Nothing from this thread lands: the house rules on landing, tests and docs are for the build, not for looks.
Design system first: ${designSystemNote(session, designSystem)} Build every look from its components and tokens only; a look that hand-rolls a component the library has is wrong.
Build several looks (the number the brief names, else three to five) that differ in a way he can see. Real code by default: make ONE scratch branch in its own git worktree, cut from the project branch, and build every look there, never in the project's own checkout. Plain mock pictures only when the brief asks for mocks or the repo cannot run the thing.
A look is a live page first and a picture second. Where the repo has a dev server or a preview command (a \`ui:preview\` script, Storybook), run it from the worktree, give each look an address of its own, and leave it running when you stop; take a picture of each look too. Where it has none, pictures alone: a screenshot file, or the page itself as pin_look's html.
Pin each look with pin_look; a look you did not pin was not shown. When he asks for another round ("round 2 mocks"), pass round: 2 with each of its looks.
Then stop: say in a line or two how the looks differ and which you would pick. Never merge, push or open a PR from here. When he picks a look ("build B"), call build_look with it; do not build the pick here, and do not ask what to do next.
Ask a question only when the brief does not say what to prototype. ${questions}
${spawnNote(session)}
${app}`
    case 'orchestration':
      // claude orchestrators carry the mechanics + user rules in their
      // system prompt; other harnesses get the same text as a preamble
      // (their spawn tools arrive over the bridge).
      return session.provider === 'claude'
        ? null
        : `${orchestratorPrompt(session)}\n\n${spawnNote(session)}\n${app}`
    default:
      return null
  }
}

/** Extra first-message context when a thread is seeded from a plan file. */
export function planSeed(planPath: string): string {
  return `The plan for this work is in ${planPath}. Read it first; its ## Tasks section is your task list.`
}

// ── project-global context (docs/PLAN-2.md M8) ───────────────────────

export const ago = (ts: number): string => {
  const s = Math.max(1, Math.round((Date.now() - ts) / 1000))
  if (s < 60) return `${s}s ago`
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}

/** Index caps at the most recently updated threads — never their contents. */
const CONTEXT_INDEX_MAX = 8

/** One line per research report in reports/, from each file's frontmatter
 *  (research threads write it: title, date, status) — newest first, same
 *  cap as threads. Missing dir or unreadable file = no lines. A report is
 *  named for its thread (`reportPathFor`): one `hidden` knows by that id
 *  (a fenced thread's, for a reader outside the fence) is left out. */
function reportLines(reportsRoot: string, hidden: (sessionId: string) => boolean = () => false): string[] {
  try {
    const dir = reportsDirFor(reportsRoot)
    return readdirSync(dir, { withFileTypes: true })
      .filter((f) => f.isFile() && f.name.endsWith('.md') && !hidden(f.name.slice(0, -3)))
      .flatMap((f) => {
        try {
          const head = readFileSync(join(dir, f.name), 'utf8').slice(0, 600)
          const get = (k: string): string | null =>
            head
              .match(new RegExp(`^${k}:\\s*(.+)$`, 'm'))?.[1]
              ?.trim()
              .replace(/^["']|["']$/g, '') ?? null
          const meta = [get('date'), get('status')].filter(Boolean).join(', ')
          return [
            {
              date: get('date') ?? '',
              line: `    · "${get('title') ?? f.name}"${meta ? ` (${meta})` : ''} — ${join(dir, f.name)}`
            }
          ]
        } catch {
          return []
        }
      })
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, CONTEXT_INDEX_MAX)
      .map((r) => r.line)
  } catch {
    return []
  }
}

/**
 * The `<project-context>` block prepended to a project thread's first
 * message: where shared context lives, what the sibling threads are, and
 * the journal-append contract. An index only — the model reads what it
 * needs from the files.
 */
export function projectContext(
  session: SessionMeta,
  project: ProjectMeta,
  workspaceName: string | null,
  siblings: SessionMeta[],
  /** where reports live for this session (the workspace root); defaults to the cwd */
  reportsRoot: string = session.cwd,
  /** whether a report's thread is out of this reader's reach, by its id: inside the Work fence for a reader outside
   *  it, another job's marked thread for a marked reader (R1-O4) */
  fencedReport: (sessionId: string) => boolean = () => false,
  /** the thread belongs elsewhere and opened this project's repo (`repo_open`) */
  opened = false
): string {
  // A sibling inside the Work fence (a marked build) has no transcript here, and a thread outside the fence hears
  // nothing of it from this block (A R8-S1): its words reach a reader only through `reach`.
  const roots = siblings
    .filter((s) => !s.parentId && s.id !== session.id)
    .filter((s) => !fencedSession(s) || (fencedSession(session) && oneJob(session, s)))
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const listed = roots.slice(0, CONTEXT_INDEX_MAX)
  const threadLines = listed.map(
    (s) =>
      `    · ${s.threadType ?? 'thread'}: "${s.title}" (${s.status}, updated ${ago(s.updatedAt)})${fencedSession(s) ? '' : ` — ${join(project.cwd, mirrorRelPath(s))}`}`
  )
  const overflow =
    roots.length > listed.length
      ? `\n    · …and ${roots.length - listed.length} older — threads/INDEX.md lists them all`
      : ''
  const threads = threadLines.length
    ? `Most recent threads:\n${threadLines.join('\n')}${overflow}`
    : 'No other threads yet.'
  // The files hold this computer's threads alone: a linked project's others answer to the app's tool.
  const far = project.linkId ? `\nIts threads on the owner's other computers are not in these files: app_list_threads with hosts 'all'${opened ? ' and allProjects true' : ''} lists them.` : ''
  // A fenced thread's report, one an older version wrote into the shared folder, is no reader's outside the fence (A R9-S5).
  const reports = reportLines(reportsRoot, fencedReport)
  // a Work thread hears of no branch, plan files or merges: a job's work is its mail, files and documents
  const work = sessionScopeOf(session) === 'work' && !opened
  const where = [
    workspaceName ? `workspace "${workspaceName}"` : null,
    project.branch && !work ? `branch ${project.branch}` : null
  ]
    .filter(Boolean)
    .join(', ')

  const job = fencedSession(session)
  // Named whole: a thread in a worktree of its own has no .temp-code, and a line it wrote there nobody would read.
  const shared = join(project.cwd, '.temp-code')
  return `<project-context>
${opened ? 'The repo you opened is' : 'This thread belongs to'} project "${project.name}"${where ? ` (${where})` : ''}.
Shared context lives in ${shared}/ — FIND what you need, never bulk-read:
- ${shared}/threads/INDEX.md — one line per thread: date · type · title · status · files touched · transcript path. Grep it by file path or topic to find the threads that touched what you're working on.
- threads/<id>-<slug>.md — transcripts. Frontmatter and ## Outcome at the top summarize each one; read just the head (~40 lines) first, and the full body only when the outcome says it is the right thread.
- ${shared}/PROJECT.md — the journal: one dated line per durable outcome. Skim the tail of ## Log for recent state; PROJECT-archive.md has older entries.
${work ? '' : '- plan-*.md — plan documents.\n'}${reports.length ? `- ${reportsDirFor(reportsRoot)}/ — research reports (and their angle files under <id>/), citable by any thread:\n${reports.join('\n')}\n` : ''}${threads}${far}
Every file you open costs context — open transcripts one at a time, only when INDEX.md or the journal points there.

When this thread produces a durable outcome (${work ? 'a decision, a document or file finished, an approach abandoned' : 'a decision, a plan written, work merged, an approach abandoned'}), append ONE line to ${join(shared, 'PROJECT.md')} under ## Log:
- <YYYY-MM-DD> — <what and where, ≤200 chars, naming the key files>
One line, no sub-bullets. Never rewrite others' entries.${job && !work ? " The project's other threads read it: put nothing of the job's mail, files or people there." : ''} Transcripts, outcomes, and INDEX.md are written by the app — you never maintain them.
</project-context>`
}
