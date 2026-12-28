import type { TaskBinding } from './task'
import type { WorkspaceLink } from '@shared/contract-work-links'

/**
 * The one rule every check across a link asks (docs/agents/workspace-links.md).
 * Pure: it reads the rows the host doing the act holds, its own and its
 * copies, and loads nothing.
 */

/** A workspace as a link names it: the host it lives on, its id there and its cross-host link id. */
export interface LinkSide {
  host: string
  workspaceId: string
  linkId?: string | null
}

/** Whether a row's code side is this workspace: the same row on the same host, or the same workspace linked across hosts. */
export const codeSideIs = (row: WorkspaceLink, code: LinkSide): boolean =>
  (row.codeHost === code.host && row.codeWorkspaceId === code.workspaceId) || (!!row.codeLinkId && row.codeLinkId === code.linkId)

const workSideIs = (row: WorkspaceLink, work: LinkSide): boolean => row.workHost === work.host && row.workWorkspaceId === work.workspaceId

/** Whether a row joins the two workspaces, whichever order they come in. */
export function linked(rows: readonly WorkspaceLink[], a: LinkSide, b: LinkSide): boolean {
  return rows.some((row) => (workSideIs(row, a) && codeSideIs(row, b)) || (workSideIs(row, b) && codeSideIs(row, a)))
}

/** The links of one code workspace. */
export const linksOfCode = (rows: readonly WorkspaceLink[], code: LinkSide): WorkspaceLink[] => rows.filter((row) => codeSideIs(row, code))

/** The links of one Work workspace. */
export const linksOfWork = (rows: readonly WorkspaceLink[], work: LinkSide): WorkspaceLink[] => rows.filter((row) => workSideIs(row, work))

/** A linked code workspace's sectors: its jobs' sectors, once each, sorted. Empty: it has no link with a sector. */
export function linkedSectors(rows: readonly WorkspaceLink[], code: LinkSide): string[] {
  return [...new Set(linksOfCode(rows, code).flatMap((row) => (row.workSector ? [row.workSector] : [])))].sort()
}

/**
 * The sectors a workspace's LifeOS key holds (lifeos/ctx.ts `wanted`): a code workspace with a link takes its
 * jobs' sectors and none of its own; any other its own sector, or none.
 */
export function keySectorsOf(workspace: { id: string; linkId?: string | null; sector?: string | null; work: boolean }, rows: readonly WorkspaceLink[], host: string): string[] {
  const side = { host, workspaceId: workspace.id, linkId: workspace.linkId ?? null }
  if (!workspace.work && linksOfCode(rows, side).length) return linkedSectors(rows, side)
  return workspace.sector ? [workspace.sector] : []
}

/** Two rows that name one pair: a code workspace linked across hosts is one. */
export const samePair = (a: WorkspaceLink, b: WorkspaceLink): boolean =>
  a.workHost === b.workHost && a.workWorkspaceId === b.workWorkspaceId && codeSideIs(a, { host: b.codeHost, workspaceId: b.codeWorkspaceId, linkId: b.codeLinkId })

// ── the words a model or a screen reads ──

export const ONLY_HE_LINKS = 'refused: only he links workspaces.'
export const notLinkedWords = (code: string, job: string): string => `refused: ${code} is not linked to ${job}. Only he links them: ask him to link ${code} to ${job} in Project settings.`
/** A start of a thread of one job that names another job: a repo two jobs share joins neither to the other. */
export const otherJobWords = (named: string, job: string): string =>
  `refused: ${named} is another job. A thread of ${job} starts threads in ${job} and in the repos linked to it.`
/** A thread whose repo he unlinked from its job, or whose job is gone from this computer. */
export const LOST_JOB = 'refused: this thread’s repo is no longer linked to its job, so it starts nothing. Only he links them, in Project settings.'
export const linksLiveElsewhere = (job: string, host: string, offline: boolean): string =>
  offline ? `refused: links of ${job} live on ${host}; it is offline` : `refused: links of ${job} live on ${host}; link them there`
export const SECTOR_FROM_LINKS = 'refused: its job comes from its links'
/** The other host keeps the link and could not be asked: say so, never that he must link them. */
export const unaskedWords = (code: string, job: string, host: string): string =>
  `refused: ${host} keeps the links of ${job} and could not be asked whether ${code} is linked to it; nothing was started. Retry in a moment.`
export const WORK_OFF = 'Work is off on this host'
/**
 * The reads a thread on a worker keeps. Its log lies on that computer, where other people may hold root, so only a tool
 * that answers names of files is here: none whose answer holds mail, messages, LifeOS (its documents too) or what waits
 * for him. Asked on the worker (ctx.ts `linkReads`) and again by the job's home (index.ts `linkCall`).
 */
export const WORKER_JOB_READS: ReadonlySet<string> = new Set(['files_places', 'files_list', 'files_search'])
/** Why a job's code thread has none of its job's tools on a worker, whatever the Work switch there says: other people
 *  may hold root on one, so no sector key and nothing of LifeOS goes to it. */
export const ON_WORKER = 'a worker holds nothing of a job'
/** A start whose thread has its repo's tools and not its job's yet: `who` could not answer for the job, and why
 *  (home/lateJob.ts). With Work off there, or on a worker, none is on its way, so none is promised. */
export const noJobWords = (who: string, why: string): string => why === WORK_OFF || why === ON_WORKER
  ? `this thread has the repo's tools and none of the job's${why === WORK_OFF ? `: Work is off on ${who}` : ` but a list of its files: ${who} is a worker`}. Its job stays on its home computer.`
  : `this thread has the repo's tools but not the job's yet: ${who} could not answer for the job just now (${why}). They come at a later turn, once it can.`
/** The same for his own plain thread in a repo of a job another computer keeps (home/plainHere.ts), which mends itself. */
export const jobLaterWords = (job: string | null, who: string, why: string): string => why === WORK_OFF || why === ON_WORKER
  ? `this repo is ${job ? `linked to ${job}` : 'linked to a job'}, but this thread has none of the job's tools${why === WORK_OFF ? `: Work is off on ${who}` : ` but a list of its files: ${who} is a worker`}.`
  : `this repo is ${job ? `linked to ${job}` : 'linked to a job'}, but the job's tools do not work in this thread yet: ${who} could not ask the computer that keeps the job (${why}). They come at a later turn, once it can.`
/** "Cosmic", "Cosmic and Unify", "Cosmic, Unify and Purdue". */
export const listed = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
/** A fault as those words carry it: one short line. */
export const whyOf = (err: unknown): string => (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim().slice(0, 160) || 'no answer'
/** A start named a project the code workspace does not hold on the host it runs on: the refusal names the ones it does, so the next call is right. */
export const notItsProjectWords = (projectId: string, code: string, projects: readonly { id: string; name: string }[]): string =>
  `refused: project "${projectId}" is not a project of ${code} on this host. ${projects.length ? `Its projects here: ${projects.map((p) => `${p.name} (${p.id})`).join(', ')}` : 'It has no project here; leave projectId out'}.`

// ── what a marked thread lands (mergeReview.ts) ──

const HARNESS_FILES: ReadonlySet<string> = new Set(['claude.md', 'claude.local.md', 'agents.md', 'agents.override.md', '.mcp.json', '.cursorrules'])
/** `.agents`: Codex's and Muse's project skills and memory. `.temp-code`: this app's own project context. `.githooks`, `.husky`: hooks his own git runs, the app's merge among them. */
const HARNESS_FOLDERS: ReadonlySet<string> = new Set(['.claude', '.codex', '.cursor', '.agents', '.temp-code', '.githooks', '.husky'])

/** A path part as a file system that folds case and compatibility forms would match it (APFS). */
const folded = (part: string): string => part.normalize('NFKC').toUpperCase().toLowerCase()

/**
 * The files of a branch that his own threads in a checkout load by themselves, as instructions or as settings, or
 * that his own git runs: a CLAUDE.md or AGENTS.md at any depth, `.mcp.json`, and anything under, or named as, a
 * `.claude`, `.codex`, `.cursor`, `.agents`, `.temp-code`, `.githooks` or `.husky` folder (settings, hooks, MCP
 * servers, skills, rules, the project's journal). A folder name is matched at every part of the path, the last too:
 * a symlink or a submodule that stands where the folder would is caught by its name. The paths are git's own
 * (mergeBranch.ts `changedPaths`). A marked code thread lands none of them: a job's thread reaches no thread that
 * loads his servers through a file it had a code thread write (docs/agents/workspace-links.md).
 */
export function harnessConfigFiles(files: readonly string[]): string[] {
  return files.filter((file) => {
    const parts = file.split(/[\\/]/).map(folded)
    return HARNESS_FILES.has(parts.at(-1) ?? '') || parts.some((part) => HARNESS_FOLDERS.has(part))
  })
}

/** merge_branch's answer to a marked thread whose branch changes such files: what to take out, and that the rest lands. */
export const landsNoHarnessFiles = (branch: string, target: string, files: readonly string[]): string =>
  `refused: ${branch} changes ${files.slice(0, 6).join(', ')}${files.length > 6 ? ` and ${files.length - 6} more` : ''}, which his own threads in this checkout load as instructions or settings. A thread a job's thread started lands none of those. Take them out of the branch (git checkout ${target} -- <file>, or git rm a new one; commit), call merge_branch again, and say in your reply what change he should make to them himself.`

/**
 * Landing runs the branch's own typecheck script and the checkout's git hooks as the app: no approval is asked and
 * no harness sandbox holds them. At full access the thread's own shell is as free; below it, the landing would be
 * a way round its approvals (a Codex thread below full access has no network), so it is his.
 */
export const MARKED_LANDS_AT_FULL_ACCESS =
  "refused: landing runs this branch's own typecheck and git hooks as the app, with no approval asked, and this thread is not at full access. Say in your reply that the branch is ready; he lands it, or gives this thread full access."

/** The branch a marked root thread's own worktree is made on (sessions.ts create, orchestration.ts `worktreeFor`). */
export const linkBranch = (sessionId: string, grant?: string): string => `tc/link-${sessionId}${grant ? '-' + grant : ''}`

export const ticketBranch = (t: { id: string; grant: string; keyed?: boolean }): string =>
  linkBranch(t.id, t.keyed ? t.grant : undefined)

/**
 * A marked thread lands the branch its own worktree was made on, and nothing else: never another branch of his, never
 * the project branch itself, never whatever branch a shared checkout happens to be on.
 */
export const markedLandsOwnBranch = (assigned: string, own: string | null, asked?: string): string =>
  own !== assigned
    ? `refused: this thread's folder is on ${own ?? 'no branch'}, not its own branch ${assigned}; a thread a job's thread started lands that branch alone. Say what is ready and he lands it.`
    : `refused: a thread a job's thread started lands its own branch alone (${assigned}), not ${asked}. Leave \`branch\` out.`

/** A marked thread's landing pushes its own commits, never his: a project branch ahead of origin waits for him. */
export const markedUnpushedWords = (target: string, ahead: number): string =>
  `refused: ${target} holds ${ahead} commit${ahead === 1 ? '' : 's'} that origin does not have, and they are not this thread's to push. Say in your reply that the branch is ready; it lands once he has pushed ${target}.`

export const taskChip = (id: string) => ({
  kind: 'task' as const, label: 'Task', ref: { at: 'lifeos' as const, table: 'tasks' as const, id }
})

// Text only. No chip excerpts, file references, host folders or implicit context expansion.
export function briefAllowed(text: string, title = ''): boolean {
  if (!text.trim() || text.length > 200_000 || title.length > 300) return false
  const selected = text + '\n' + title
  const file = /(?:^|[\s("'=`])@?(?:file:\/\/|~\/|[A-Z]:[\\/]|\\\\|\/[^\s/]|\.temp-code\/)/im
  const credential = /-----BEGIN [^\n]*PRIVATE KEY-----|\b(?:bearer\s+\S+|(?:password|api[_-]?key|access[_-]?token|secret)\s*[:=]\s*\S+|sk-[\w-]{16,}|gh[pousr]_[\w]{16,})/i
  return !selected.includes('\0') && !file.test(selected) && !credential.test(selected)
}

export function taskReport(entry: TaskBinding): string {
  return 'Work task ' + entry.task.taskId + ' (operation ' + entry.task.operationId + ').\n'
}
