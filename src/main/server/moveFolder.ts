import { realpathSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { runGit, type GitRunner } from './sessionMoveBranch'

/**
 * The folder whose branch and changes a move carries (docs/agents/several-computers.md "Moving a thread between any two
 * of his computers"), judged on the computer that holds the thread, by its resources ledger. A thread often starts in
 * the project's shared checkout and works in a worktree it made: the move carries that worktree, and never leaves work
 * of the thread's behind without saying so.
 */

/** A ledger row as this reads it (threadResources.ts). */
export interface HeldRow {
  kind: string
  identifier: string
  environmentId: string
  removedAt: number | null
}

export interface MoveWork {
  /** The folder the thread is recorded in. */
  cwd: string
  /** Its project's shared checkout here. */
  projectCwd: string | null
  /** Newest first, as the ledger lists them. */
  resources: readonly HeldRow[]
  self: string
  exists: (path: string) => boolean
}

const LIVES_HERE: Record<string, string> = { port: 'a dev server', simulator: 'a simulator', computer: 'a computer session' }

/**
 * The folder for the app's own move of a thread at rest, or why it stays. Exactly one live worktree of its own on this
 * computer is its work; with none, a thread whose own folder is not the shared checkout carries that. Anything else
 * stays, as does one that holds something living on a computer (a dev server, an isolated instance, a simulator, a
 * computer session, anywhere): it would be left behind with no owner beside it.
 */
export function loadFolder({ cwd, projectCwd, resources, self, exists }: MoveWork): { folder: string } | { why: string } {
  const live = resources.filter((r) => r.removedAt === null)
  const other = live.find((r) => r.kind !== 'worktree')
  if (other) return { why: `it holds ${LIVES_HERE[other.kind] ?? 'something'} that runs on its computer` }
  if (live.some((r) => r.environmentId !== self)) return { why: 'it has a worktree on another computer' }
  // Its own folder somewhere that is neither the shared checkout nor its one worktree: its work is in two places.
  if (live.length > 1 || (live.length === 1 && cwd !== projectCwd && cwd !== live[0].identifier)) return { why: 'its work is in more than one folder' }
  const folder = live.length === 1 ? live[0].identifier : cwd !== projectCwd ? cwd : null
  if (!folder) return { why: 'it works in the shared checkout' }
  return isAbsolute(folder) && exists(folder) ? { folder } : { why: 'its folder is gone' }
}

const gitDir = async (git: GitRunner, dir: string): Promise<string | null> => {
  try {
    return realpathSync((await git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).stdout.trim())
  } catch {
    return null
  }
}

/** Whether a folder is a checkout of the very repository `of` is one of. */
export async function sameRepo(folder: string, of: string, git: GitRunner = runGit): Promise<boolean> {
  const [a, b] = await Promise.all([gitDir(git, folder), gitDir(git, of)])
  return !!a && a === b
}

/** Whether a folder holds work that is nowhere else: uncommitted changes, or commits neither origin nor the shared checkout has. */
async function unsaved(git: GitRunner, folder: string, projectCwd: string | null): Promise<boolean> {
  try {
    if ((await git(folder, ['status', '--porcelain'])).stdout.trim()) return true
    const shared = projectCwd && projectCwd !== folder ? (await git(projectCwd, ['rev-parse', 'HEAD']).catch(() => null))?.stdout.trim() : ''
    const known = shared && (await git(folder, ['cat-file', '-e', `${shared}^{commit}`]).then(() => true, () => false)) ? [shared] : []
    return Number((await git(folder, ['rev-list', '--count', 'HEAD', '--not', '--remotes', ...known])).stdout.trim()) > 0
  } catch {
    return false
  }
}

/** The thread's folders here: the worktrees it made, newest first, then its own folder when that is not the shared checkout. */
function foldersOf({ cwd, projectCwd, resources, self, exists }: MoveWork): { made: string[]; folders: string[] } {
  const made = resources.filter((r) => r.removedAt === null && r.kind === 'worktree' && r.environmentId === self && isAbsolute(r.identifier) && exists(r.identifier)).map((r) => r.identifier)
  return { made, folders: [...new Set([...made, ...(cwd !== projectCwd ? [cwd] : [])])] }
}

/**
 * The folder whose work the box keeps a copy of (remote/wipRefs.ts), by the same reading: the newest that holds work
 * saved nowhere else, else the folder the thread is recorded in, else its newest worktree. The copy is of one folder,
 * so `left` names the others that hold such work.
 */
export async function keptFolder(work: MoveWork, git: GitRunner = runGit): Promise<{ folder: string; left: string[] }> {
  const { made, folders } = foldersOf(work)
  if (!made.length) return { folder: work.cwd, left: [] }
  const own: string[] = []
  const held: string[] = []
  for (const folder of folders) {
    const same = await sameRepo(folder, work.cwd, git)
    if (same) own.push(folder)
    if (await unsaved(git, folder, work.projectCwd)) held.push(folder)
  }
  const folder = held.find((f) => own.includes(f)) ?? (work.cwd !== work.projectCwd ? work.cwd : own[0]) ?? work.cwd
  return { folder, left: held.filter((f) => f !== folder) }
}

/**
 * The folder for a move he or a master asks: the thread's own worktree where it has one, else the folder it is recorded
 * in (null). Of several, the one that holds work saved nowhere else; with all of them saved, the newest. Two that hold
 * such work refuse the move, since it carries one: the words name them.
 */
export async function askedFolder(work: MoveWork, git: GitRunner = runGit): Promise<string | null> {
  const { cwd, projectCwd } = work
  const { made, folders } = foldersOf(work)
  if (!made.length) return null
  const own = new Set<string>()
  const held: string[] = []
  for (const folder of folders) {
    if (await sameRepo(folder, cwd, git)) own.add(folder)
    if (await unsaved(git, folder, projectCwd)) held.push(folder)
  }
  if (held.length > 1) throw new Error(`the thread has unsaved work in ${held.length} folders and a move carries one: ${held.join(', ')}. Push all but one to origin, then move it`)
  if (held.length && !own.has(held[0])) throw new Error(`the thread has unsaved work in ${held[0]}, another repository, which a move does not carry. Push it to origin, then move it`)
  return held[0] ?? folders.find((f) => own.has(f)) ?? null
}
