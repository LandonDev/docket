import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { projectMatchKey, type CloneAllArgs, type EnsureLinkedArgs } from '@shared/projectLinks'
import { repoKey } from '@shared/repoKey'
import type { CloneAllResult, EnsureLinkedResult } from '@shared/wireSchemas'
import type { ProjectMeta, ProjectMode, WorkspaceMeta } from '@shared/domain'
import { stripSlash, type HistoryMapping } from './pathMap'
import { hostPathFor } from './remote/crossHostThreads'
import { actsAsGiven } from './devices/hostRules'

/**
 * `project.ensureLinked` (docs/box.md "One project across hosts: a far
 * start lands in the linked project"): the one function that finds or
 * creates this host's copy of a linked project. A cross-host start
 * (remote/crossHostThreads.ts `place`) and the pickers (the draft host
 * picker, the master board's add sheet) call it before a thread lands here,
 * so the thread's `projectId` is never null for a project the caller has.
 *
 * Resolution order:
 *  1. a project with the link id → it;
 *  2. the workspace: by its link id, else by the caller's workspace folder
 *     mapped onto this host (`hostPathFor`; a folder with no row gets one),
 *     else by its GitHub repo;
 *  3. in that workspace, an unlinked project of the same name is adopted
 *     (the linker's own rule, shared/projectLinks.ts), else the project is
 *     created with the caller's name, branch and mode: a worktree copy
 *     adopts the branch when this host has it, and a failed worktree falls
 *     back to a local copy at the workspace path, with a note;
 *  4. no workspace → with `clone` (D3), the workspace's GitHub repo is
 *     cloned into this host's work root first (`cloneCopy`), else no cwd and
 *     a note naming the folder that is missing: a start is refused with it
 *     (`noCopyWords`), a subagent runs in the work root.
 * `workspaceMustExist` (the linker's copies) stops at step 2's link id: a
 * workspace is found by it or not at all, never made.
 * Every row it finds unlinked or creates carries the caller's ids. `dryRun`
 * answers what would happen and changes nothing.
 */

export interface EnsureLinkedDeps {
  listProjects(): ProjectMeta[]
  listWorkspaces(): WorkspaceMeta[]
  /** The registry's create (sessions.ts createWorkspace), born with the link id. */
  createWorkspace(path: string, opts: { linkId: string }): Promise<WorkspaceMeta>
  /** The registry's create (sessions.ts createProject; a worktree through addProjectWorktree), born with the link id. */
  createProject(workspaceId: string, name: string, mode: ProjectMode, opts: { branch?: string; linkId?: string }): Promise<ProjectMeta>
  /** Stamp ids on rows that exist (sessions.ts linkCatalog: it pushes the catalog). */
  linkCatalog(args: { workspaces: { id: string; linkId: string }[]; projects: { id: string; linkId: string }[] }): void
  /** This host's path map (remote/harnessSync.ts pathMap). */
  pathMap(): HistoryMapping
  /** Where this host's checkouts live (workRoot.ts). */
  workRoot(): string
  /** This host's home: with the caller's, the map's Mac side follows the Mac's user (remote/peerHomes.ts). */
  home?(): string
  /** Whether a folder is there; tests pass their own. */
  exists?(path: string): boolean
  /** Clone `owner/name` into `dest` with this host's GitHub sign-in (github.ts ghRepoClone); throws the words to show. */
  cloneRepo?(repo: string, dest: string): Promise<void>
  /** The GitHub repo a folder's origin names, or null (gitRemote.ts). */
  repoAt?(path: string): Promise<string | null>
  /** Why this host takes no clone from another computer (a given or managed one), else null. */
  cloneRefusal?(): string | null
}

/** Who asks for a copy: this computer's own window, or another computer (a far start, a far window). */
export interface EnsureLinkedFrom {
  afar: boolean
  /** Told before a clone starts, in words ("cloning owner/name into <folder>"), so a kept start can say so. */
  cloning?(words: string): void
}

/** A given or managed computer's checkouts are made on it alone (plan two, "Every kind of machine"). */
export const GIVEN_CLONE_REFUSAL = 'refused: this computer clones a checkout only when asked on it'

/** A start that would run outside its repo here: said the same to a thread of a job and to a plain one. `why`: what stopped a copy being made. */
export const noCopyWords = (who: string, repo: string, why?: string | null): string =>
  `${who} has no copy of that repo (${repo}${why ? `: ${why}` : ''}); start the thread on one that has it, or ask him to open the repo there first`

/** A far clone's refusal here: a given or managed computer's, never one of his own (devices/hostRules.ts `actsAsGiven`). */
export const givenCloneRefusal = (): string | null => (actsAsGiven() ? GIVEN_CLONE_REFUSAL : null)
/** The words when this host has no GitHub sign-in to clone with. */
export const NO_GITHUB_SIGN_IN = 'Git cannot use GitHub on this computer. Check GitHub sign-in under Ready for work, then try again.'

const isDir = (path: string): boolean => {
  try {
    return existsSync(path) && statSync(path).isDirectory()
  } catch {
    return false
  }
}

const oldest = <T extends { createdAt: number; id: string }>(rows: readonly T[]): T | null =>
  rows.reduce<T | null>((a, b) => (!a || b.createdAt < a.createdAt || (b.createdAt === a.createdAt && b.id < a.id) ? b : a), null)

export const folderName = (path: string): string => stripSlash(path).split('/').pop() || path

interface WorkspaceFound {
  /** the row, when one is here */
  row: WorkspaceMeta | null
  /** a folder with no row yet: where one would be made */
  createAt: string | null
  /** the folder the caller's workspace maps to here, whether or not it exists */
  lookedFor: string | null
}

function findWorkspace(deps: EnsureLinkedDeps, args: EnsureLinkedArgs): WorkspaceFound {
  const workspaces = deps.listWorkspaces()
  const byLink = oldest(workspaces.filter((w) => w.linkId === args.workspaceLinkId))
  if (byLink) return { row: byLink, createAt: null, lookedFor: null }
  if (args.workspaceMustExist) return { row: null, createAt: null, lookedFor: null }
  const exists = deps.exists ?? isDir
  const mapped = hostPathFor(args.callerWorkspacePath, deps.pathMap(), stripSlash(deps.workRoot()), args.callerWorkRoot, exists, { caller: args.callerHome ?? null, mine: deps.home?.() ?? null })
  if (mapped?.exists) {
    const row = oldest(workspaces.filter((w) => stripSlash(w.path) === mapped.path))
    return { row, createAt: row ? null : mapped.path, lookedFor: mapped.path }
  }
  const repo = repoKey(args.workspaceGithubRepo)
  const byRepo = repo ? oldest(workspaces.filter((w) => repoKey(w.githubRepo) === repo)) : null
  return { row: byRepo, createAt: null, lookedFor: mapped?.path ?? null }
}

const under = (path: string, root: string): boolean => path === root || path.startsWith(root === '/' ? '/' : `${root}/`)

/** Where a clone lands: the mapped folder when it is inside the work root, else `<work root>/<folder name>`; null outside the fence. */
export function cloneDest(workRoot: string, callerWorkspacePath: string, lookedFor: string | null): string | null {
  const root = stripSlash(workRoot)
  if (lookedFor && under(stripSlash(lookedFor), root) && stripSlash(lookedFor) !== root) return stripSlash(lookedFor)
  const name = folderName(callerWorkspacePath)
  if (!name || name === '.' || name === '..' || name.includes('/')) return null
  return join(root, name)
}

/** The workspace a clone made or took; else why not, and on a dry run the folder it would use. */
type Cloned = { row: WorkspaceMeta; note: string } | { row: null; note: string; would?: string }

/**
 * D3: no checkout here, so make one. A folder already at the destination is
 * taken when its origin is the repo, refused when it is another; else the
 * repo is cloned there with this host's GitHub sign-in and gets a workspace
 * born with the link id. A dry run says what it would do.
 */
async function cloneCopy(deps: EnsureLinkedDeps, args: EnsureLinkedArgs, lookedFor: string | null, from: EnsureLinkedFrom): Promise<Cloned> {
  const name = folderName(args.callerWorkspacePath)
  const refused = from.afar ? (deps.cloneRefusal?.() ?? null) : null
  if (refused) return { row: null, note: refused }
  const repo = args.workspaceGithubRepo?.trim()
  const dest = cloneDest(deps.workRoot(), args.callerWorkspacePath, lookedFor)
  const exists = deps.exists ?? isDir
  if (!repo || !deps.cloneRepo) {
    // With no repo to clone, a copy he put in the work root by hand is taken as the mapped folder is (`findWorkspace`).
    if (dest && exists(dest)) {
      if (args.dryRun) return { row: null, note: `takes the folder at ${dest}`, would: dest }
      return { row: await deps.createWorkspace(dest, { linkId: args.workspaceLinkId }), note: `took the folder at ${dest}` }
    }
    const at = lookedFor ?? dest
    return { row: null, note: `no copy of ${name} at ${at ?? 'this host'}, and no GitHub repo on record to clone it from: copy it there by hand` }
  }
  if (!dest) return { row: null, note: `no checkout of ${name} on this host, and no folder in its work root to clone into` }
  if (exists(dest)) {
    const there = deps.repoAt ? await deps.repoAt(dest) : null
    if (repoKey(there) !== repoKey(repo)) return { row: null, note: `${dest} is already there and is not a checkout of ${repo}` }
    if (args.dryRun) return { row: null, note: `takes the checkout at ${dest}`, would: dest }
    return { row: await deps.createWorkspace(dest, { linkId: args.workspaceLinkId }), note: `took the checkout at ${dest}` }
  }
  if (args.dryRun) return { row: null, note: `clones ${repo} into ${dest}`, would: dest }
  from.cloning?.(`cloning ${repo} into ${dest}`)
  try {
    await deps.cloneRepo(repo, dest)
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    if (reason.startsWith(NO_GITHUB_SIGN_IN) || /could not read (?:username|password)|terminal prompts disabled|authentication failed|invalid username or token|permission denied \(publickey\)/i.test(reason))
      return { row: null, note: `${repo}: ${NO_GITHUB_SIGN_IN}` }
    return { row: null, note: `could not clone ${repo} into ${dest}: ${reason}` }
  }
  return { row: await deps.createWorkspace(dest, { linkId: args.workspaceLinkId }), note: `cloned ${repo} into ${dest}` }
}

/** A repo's own row: live, at the repo's folder, the oldest where there are several. */
export const rootRow = (projects: readonly ProjectMeta[], ws: Pick<WorkspaceMeta, 'id' | 'path'>): ProjectMeta | null =>
  oldest(projects.filter((p) => p.workspaceId === ws.id && !p.archived && p.mode === 'local' && stripSlash(p.cwd) === stripSlash(ws.path)))

/** A repo's rows as a model reads them: its own row (`rootRow`) by the repo's name, never the row's ("Alpha"). */
export const namedRows = (projects: readonly ProjectMeta[], ws: Pick<WorkspaceMeta, 'id' | 'name' | 'path'>): ProjectMeta[] => {
  const root = rootRow(projects, ws)
  return projects.map((p) => (p === root ? { ...p, name: ws.name } : p))
}

export async function ensureLinked(deps: EnsureLinkedDeps, args: EnsureLinkedArgs, from: EnsureLinkedFrom = { afar: true }): Promise<EnsureLinkedResult> {
  const projects = deps.listProjects()
  const linked = oldest(projects.filter((p) => p.linkId === args.projectLinkId))
  if (linked) return { cwd: linked.cwd, exists: true, project: linked, note: null }

  const ws = findWorkspace(deps, args)
  let cloned: string | null = null
  if (!ws.row && !ws.createAt && args.clone && !args.workspaceMustExist) {
    const made = await cloneCopy(deps, args, ws.lookedFor, from)
    if (!made.row) return { cwd: made.would ?? null, exists: false, project: null, note: made.note }
    ws.row = made.row
    cloned = made.note
  }
  if (!ws.row && !ws.createAt) {
    const looked = ws.lookedFor ? ` (looked for ${ws.lookedFor})` : ''
    const where = args.dryRun || args.workspaceMustExist ? '' : `; the thread starts in its work root ${stripSlash(deps.workRoot())}`
    return { cwd: null, exists: false, project: null, note: `no checkout of ${folderName(args.callerWorkspacePath)} on this host${looked}${where}` }
  }

  // The linker's own rule: an unlinked project of the same name in this workspace is this copy.
  const key = projectMatchKey(args.name)
  // A caller that could not name its project gives no id to stamp (crossHostThreads.ts `starterRepo`).
  const same = ws.row && args.projectLinkId ? oldest(projects.filter((p) => p.workspaceId === ws.row!.id && !p.linkId && projectMatchKey(p.name) === key)) : null
  const stampWorkspace = ws.row && !ws.row.linkId ? [{ id: ws.row.id, linkId: args.workspaceLinkId }] : []
  if (same) {
    if (!args.dryRun) deps.linkCatalog({ workspaces: stampWorkspace, projects: [{ id: same.id, linkId: args.projectLinkId }] })
    const project = { ...same, linkId: args.projectLinkId }
    return { cwd: project.cwd, exists: true, project, note: null }
  }

  const root = args.asRepo && ws.row ? rootRow(projects, ws.row) : null
  if (root) {
    if (stampWorkspace.length && !args.dryRun) deps.linkCatalog({ workspaces: stampWorkspace, projects: [] })
    return { cwd: root.cwd, exists: true, project: root, note: cloned }
  }

  if (args.dryRun) {
    const local = !args.asRepo && args.mode === 'worktree' && ws.row && !ws.row.git
    return {
      cwd: ws.row?.path ?? ws.createAt,
      exists: false,
      project: null,
      note: local ? `a local copy at ${ws.row!.path}: it is not a git repository` : null
    }
  }

  const workspace = ws.row ?? (await deps.createWorkspace(ws.createAt!, { linkId: args.workspaceLinkId }))
  if (stampWorkspace.length) deps.linkCatalog({ workspaces: stampWorkspace, projects: [] })
  // The repo's own row, for a caller in a worktree of it: no copy of the worktree's row, so it takes none of its link id.
  if (args.asRepo && args.mode === 'worktree') {
    const project = await deps.createProject(workspace.id, workspace.name, 'local', {})
    return { cwd: project.cwd, exists: false, project, note: cloned }
  }
  if (args.mode === 'worktree') {
    try {
      const project = await deps.createProject(workspace.id, args.name, 'worktree', {
        ...(args.branch ? { branch: args.branch } : {}),
        linkId: args.projectLinkId
      })
      return { cwd: project.cwd, exists: false, project, note: cloned }
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      const project = await deps.createProject(workspace.id, args.name, 'local', { linkId: args.projectLinkId })
      const note = `a local copy at ${workspace.path}: the worktree failed (${why})`
      return { cwd: project.cwd, exists: false, project, note: cloned ? `${cloned}; ${note}` : note }
    }
  }
  const project = await deps.createProject(workspace.id, args.name, 'local', { linkId: args.projectLinkId })
  return { cwd: project.cwd, exists: false, project, note: cloned }
}

/**
 * `project.cloneAll` (D3, the call behind Clone all): each project's copy
 * found or cloned here, one at a time so two clones never race for a
 * folder; one that fails says why and the rest go on.
 */
export async function cloneAll(deps: EnsureLinkedDeps, args: CloneAllArgs, from: EnsureLinkedFrom): Promise<CloneAllResult> {
  const results: CloneAllResult['results'] = []
  for (const one of args.projects) {
    try {
      results.push({ projectLinkId: one.projectLinkId, ...(await ensureLinked(deps, { ...one, clone: true }, from)) })
    } catch (err) {
      results.push({ projectLinkId: one.projectLinkId, cwd: null, exists: false, project: null, note: err instanceof Error ? err.message : String(err) })
    }
  }
  return { results }
}
