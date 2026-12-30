import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { WorkspaceMeta } from '@shared/domain'
import { workspaceKindOf } from '@shared/work'
import { opensRepo, type LandFacts } from '@shared/openedRepos'
import { execFileBudgeted as execFileP } from './spawnBudget'
import { codeSideIs, harnessConfigFiles, linksOfCode, listed } from './work/links/rule'
import { linksOf, sideOf, type ScopeFacts } from './work/scope'

/**
 * A job's thread in a folder that is no git checkout, one that holds several repos say (docs/agents/workspace-links.md
 * "A folder of repos"). It works in the folder itself, so three things a checkout gives are given here instead: his
 * instruction and settings files are kept from its writes, what needs a branch says where the branches are, and a
 * batch waits for no landing from it.
 */

/** The setting that says a job's thread runs in such a folder, by its id: nothing there to cut a worktree from (sessions.ts `legacySharedMarked`). */
export const IN_PLAIN_FOLDER = 'thread-plain-folder:'

/** A repo directly inside the folder. `open`: the workspace id repo_open takes, where it is linked to the folder's job. */
export interface InnerRepo {
  name: string
  path: string
  open: string | null
}
export interface RepoFolder {
  name: string
  path: string
  repos: InnerRepo[]
}

/** Whether git itself says this folder is in no checkout. Any other failure (git missing, a folder it will not read) is
 *  no answer, so a real checkout is never taken for a plain folder. */
export const plainFolder = (cwd: string): Promise<boolean> =>
  execFileP('git', ['-C', cwd, 'rev-parse', '--git-dir'], { env: { ...process.env, LC_ALL: 'C' } }).then(
    () => false,
    (err: { stderr?: unknown }) => /not a git repository/i.test(String(err?.stderr ?? ''))
  )

/** A linked worktree of some repo: a private checkout, whose files reach nobody until they land. */
function privateTree(dir: string): boolean {
  try {
    return /[\\/]worktrees[\\/]/.test(readFileSync(join(dir, '.git'), 'utf8'))
  } catch {
    return false
  }
}

const entriesOf = (dir: string): string[] => {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** The checkouts directly inside a folder, by name. */
export const reposIn = (folder: string): string[] =>
  entriesOf(folder).filter((name) => existsSync(join(folder, name, '.git')) && !privateTree(join(folder, name))).sort()

/** A path with its links followed as far as it exists: a new file through a linked folder is where that folder is. */
function realOf(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    const up = dirname(path)
    return up === path ? path : join(realOf(up), basename(path))
  }
}

// `.temp-code` is left out: with no checkout of its own, the thread's reports, plans and notes go there.
const APP_FOLDER = /^\.temp-code$/i
const isConfig = (rel: string): boolean => harnessConfigFiles([rel.split(/[\\/]/).filter((part) => !APP_FOLDER.test(part)).join('/')]).length > 0

/** The file as named from the folder, when his other threads there would load it; null for any other, and for one in a private worktree. */
export function sharedConfig(folder: string, file: string): string | null {
  const asked = resolve(folder, file)
  for (const [root, at] of [[resolve(folder), asked], [realOf(folder), realOf(asked)]]) {
    const rel = relative(root, at)
    if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) || !isConfig(rel)) continue
    let dir = dirname(at)
    while (dir !== root && !privateTree(dir)) dir = dirname(dir)
    if (dir === root) return rel
  }
  return null
}

const SKIPPED = /^(?:worktrees|node_modules|\.git)$|\.lock$/i
const LOOK_MOST = 2_000

/** What his threads load from the folder and from each repo in it, as it stands: the file from the folder, its size and time. */
export function configState(folder: string): Map<string, string> {
  const state = new Map<string, string>()
  const add = (path: string, depth: number): void => {
    if (state.size >= LOOK_MOST) return
    const at = statSync(path, { throwIfNoEntry: false })
    if (at?.isFile()) state.set(relative(folder, path), `${at.size}:${at.mtimeMs}:${at.ino}`)
    else if (at?.isDirectory() && depth < 4) for (const name of entriesOf(path)) if (!SKIPPED.test(name)) add(join(path, name), depth + 1)
  }
  for (const root of [folder, ...reposIn(folder).map((name) => join(folder, name))])
    for (const name of entriesOf(root)) if (isConfig(name)) add(join(root, name), 0)
  return state
}

/** The files that came, went or changed between two looks. */
export const configChanged = (before: ReadonlyMap<string, string>, now: ReadonlyMap<string, string>): string[] =>
  [...new Set([...before.keys(), ...now.keys()])].filter((file) => before.get(file) !== now.get(file)).sort()

const some = (files: readonly string[]): string => listed(files.length > 4 ? [...files.slice(0, 3), `${files.length - 3} more`] : files)

/** The line on the thread when a shell, or a program that asks nobody, changed one all the same. It may have been him: it says when, not who. */
export const configChangedWords = (folder: string, files: readonly string[]): string =>
  `${some(files)} changed in ${folder} while this thread worked. Every thread there reads ${files.length === 1 ? 'it' : 'them'}.`

// ── the drivers' question ──

let folderOf: ((sessionId: string) => string | null) | null = null
/** Set by the registry: the plain folder a job's thread, or a helper of one, works in; null for any other thread. */
export const setPlainFolders = (source: typeof folderOf): void => void (folderOf = source)
export const inPlainFolder = (sessionId: string): boolean => !!folderOf?.(sessionId)

/** Why an edit tool may not write these files, or null. */
export function configEditRefusal(sessionId: string, files: readonly string[]): string | null {
  const folder = folderOf?.(sessionId)
  const held = folder ? files.flatMap((file) => sharedConfig(folder, file) ?? []) : []
  if (!held.length) return null
  return `refused: his other threads in ${folder} read ${some(held)} as instructions or settings, and no branch stands between this thread and that folder. Nothing was written. Say in your reply what to put there: he makes the change in ${some(held.map((file) => join(folder!, file)))}. In a repo you opened with repo_open, change your own checkout's copy and land it.`
}

/** Whether a build owes its batch no landing: it works in such a folder and has opened no repo to change. */
export const landsNoBranchHere = (session: LandFacts & { id: string }): boolean => inPlainFolder(session.id) && !opensRepo(session)

// ── what needs a branch ──

/** The folder and its repos when `path` is in no checkout; null when it is a repo, or git could not say. */
export const repoFolder = async (path: string, facts: ScopeFacts): Promise<RepoFolder | null> => ((await plainFolder(path)) ? repoFolderNow(path, facts) : null)

/** The same for a folder known to be in no checkout. */
export function repoFolderNow(path: string, facts: ScopeFacts): RepoFolder {
  const at = realOf(path)
  const codes = facts.workspaces().filter((w) => workspaceKindOf(w) !== 'work')
  const workspaceAt = (dir: string): WorkspaceMeta | undefined => codes.find((w) => realOf(w.path) === dir)
  const own = workspaceAt(at)
  const rows = linksOf(facts)
  const jobs = own ? linksOfCode(rows, sideOf(facts, own)) : []
  return {
    name: own?.name ?? basename(at),
    path,
    repos: reposIn(at).map((name) => {
      const inner = workspaceAt(realOf(join(at, name)))
      const side = inner && sideOf(facts, inner)
      const open = !!side && rows.some((row) => codeSideIs(row, side) && jobs.some((job) => job.workHost === row.workHost && job.workWorkspaceId === row.workWorkspaceId))
      return { name, path: join(path, name), open: open ? inner!.id : null }
    })
  }
}

/** The repos of a folder, each with how a thread gets to it. */
const innerRepoLines = (folder: RepoFolder, then = 'merge_branch with that ID'): string =>
  folder.repos
    .map((repo) => (repo.open ? `- ${repo.name}: call repo_open with workspaceId "${repo.open}", then ${then}` : `- ${repo.name}: at ${repo.path}, not linked to the job; work on a branch there and merge it there with git`))
    .join('\n')

/** The answer of a tool that needs a branch, called in such a folder. */
export const noBranchWords = (folder: RepoFolder, act: 'land' | 'review' | 'open'): string =>
  `refused: ${folder.name} is a folder, not a repo, so there is no branch to ${act}. ${folder.repos.length ? `The repos inside it:\n${innerRepoLines(folder, act === 'review' ? 'review_request again' : undefined)}` : 'It holds no repo: what you write there is in place once written.'}`

/** What a thread that starts there is told, in the place of the words about landing its own branch. */
export const folderHead = (folder: RepoFolder): string =>
  [
    `${folder.name} is a folder, not a repo: you work in it directly, beside his other threads, and have no branch of your own to land.`,
    ...(folder.repos.length ? [`The repos inside it:\n${innerRepoLines(folder)}`] : []),
    `Files his threads load by themselves (CLAUDE.md, AGENTS.md, .mcp.json, .claude, .codex) are his to change in this folder and in its repos: say in your reply what to put there.`
  ].join('\n')
