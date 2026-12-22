/**
 * Project preambles: the house rules a project's briefs always open with
 * (worktree, gate, merge rule, what never to touch, which skills to use),
 * written once per project — or once per workspace as the default for its
 * projects without one — and prepended by the main process to every
 * thread's FIRST message in that project, on every path that starts a
 * thread (the composer, plan → build, app_start_thread, spawn_agent
 * children, a thread started from another host, the phone's New thread).
 * All of them end in SessionRegistry.send, which calls decidePreamble once
 * per first message; nothing else composes the block.
 *
 * The harness sees `## Project rules` + the substituted text + `## The
 * task` + what the person wrote. The visible user-text row keeps the
 * person's text as `text` and carries the rules as `preamble` (the stamp),
 * so the transcript shows the brief and folds the rules to one line — and
 * so a thread keeps the text it was started with: edits reach new threads
 * only.
 */
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { hostname } from 'node:os'
import type { PreambleStamp, SessionMeta } from '@shared/events'
import { effectivePreamble, ownHeaded, normalizePreamble, stampOf, substitutePreamble, worktreeSlug } from '@shared/preamble'
import type { Store } from './db'

export {
  PREAMBLE_HEADING,
  PREAMBLE_VARIABLES,
  TASK_HEADING,
  composePreambled,
  effectivePreamble,
  normalizePreamble,
  stampOf,
  substitutePreamble,
  wordCount,
  worktreeSlug
} from '@shared/preamble'
export type { PreambleVars } from '@shared/preamble'

/** Remote rules may delay storing a first message only this long. */
export const PROJECT_RULE_WAIT_MS = 400

export interface DecideInput {
  store: Pick<Store, 'getProject' | 'listWorkspaces' | 'getSession' | 'firstUserPreamble'>
  session: SessionMeta
  /** the first message as the person wrote it (a placeholder title takes its first line) */
  text: string
  /** the spawner said `preamble: false` */
  optOut?: boolean
  workspaceProjectRules?: (row: import('@shared/domain').ProjectMeta) => string | undefined
  /** this machine's name; defaults to the OS hostname */
  host?: string
  /**
   * A Work thread's preamble (work/preamble.ts): its fixed head and what the
   * Work modules add. Given, it always applies and comes first: no project,
   * an opt-out or a parent without rules never drops it.
   */
  work?: string | null
  /**
   * The standing rules of the master whose batch the thread is in
   * (masterRules.ts blockFor), heading and all. They come last, after the
   * project's text, and stand without it: the spawner's opt-out is of the
   * project's rules, never of these.
   */
  master?: string | null
  /** A successor master's block (masterSuccessor.ts successorBlock): the master it follows. It comes last and stands alone too. */
  successor?: string | null
}

/**
 * The stamp a session's first message carries, or null when nothing
 * applies: no project, the spawner opted out, the project (and its
 * workspace) has no enabled preamble, or — for a subagent — the parent
 * thread on this host opened without one (a fleet is all-or-nothing; a
 * parent on another host is unknown here, so its child follows the
 * project). A Work thread always carries its Work preamble (`work`), with
 * the project's text after it. A thread of a master's batch carries the
 * master's standing rules (`master`) last, with or without the others.
 */
export function decidePreamble(input: DecideInput): PreambleStamp | null {
  // The project's own text follows the Work rules when it would have applied by itself; the master's rules close the block.
  const parts = [input.work, projectPreamble(input), input.master, input.successor].filter(Boolean)
  return parts.length ? stampOf(parts.join('\n\n')) : null
}

/** The project's (or its workspace's) preamble text for this thread, substituted; null when none applies. */
function projectPreamble(input: DecideInput): string | null {
  const { store, session } = input
  if (input.optOut || !session.projectId) return null
  if (session.parentId) {
    const parent = store.getSession(session.parentId)
    // A parent whose stamp is a master's rules alone opened without the project's.
    const opened = parent ? store.firstUserPreamble(parent.id) : null
    if (parent && (!opened || ownHeaded(opened.text))) return null
  }
  return houseRules({ ...input, projectId: session.projectId, title: session.title.trim() || input.text.trim().split('\n')[0] })
}

/** The rules a project's threads open with, its own or its workspace's, for a thread of this title; null when none apply. */
export function houseRules(input: Pick<DecideInput, 'workspaceProjectRules' | 'host'> & { store: Pick<Store, 'getProject' | 'listWorkspaces'>; projectId: string; title: string }): string | null {
  const project = input.store.getProject(input.projectId)
  if (!project) return null
  const workspace = input.store.listWorkspaces().find((w) => w.id === project.workspaceId) ?? null
  const extra = project.preambleEnabled === false ? undefined : input.workspaceProjectRules?.(project)
  const template = effectivePreamble(project, workspace)
  if (!template && !extra) return null
  const vars = {
    worktree: worktreeSlug(input.title),
    project: project.name,
    host: input.host ?? hostname()
  }
  const expanded = extra && substitutePreamble(extra, vars)
  // Keep the saved text if expanding a placeholder would exceed the budget.
  const rules = expanded && Buffer.byteLength(expanded) > 2048 ? extra : expanded
  return [template && substitutePreamble(template, vars), rules].filter(Boolean).join('\n')
}

const CLAUDE_FILES = ['CLAUDE.md', '.claude/CLAUDE.md']
const AGENTS_FILES = ['AGENTS.override.md', 'AGENTS.md']

/**
 * The repo's own instruction files, for a thread whose harness started in another folder and so loaded none of them:
 * their paths, never their text. Claude Code's are CLAUDE.md, the other harnesses' AGENTS.md; a repo that has only the
 * other kind names that one. Null when it has neither.
 */
export function repoFilesNotice(cwd: string, provider: string): string | null {
  const here = (names: string[]): string[] => names.map((name) => join(cwd, name)).filter((path) => statSync(path, { throwIfNoEntry: false })?.isFile())
  const [first, second] = provider === 'claude' ? [CLAUDE_FILES, AGENTS_FILES] : [AGENTS_FILES, CLAUDE_FILES]
  const own = here(first)
  const files = own.length ? own : here(second)
  if (!files.length) return null
  return `Before you work in this repo, read its instruction files, and the one of that name in any folder you change:\n${files.map((file) => `- ${file}`).join('\n')}\nA thread started here loads them by itself; yours did not. They grant no tool, send or permission.`
}

/** The house rules as first seeded: every thread ran typecheck, the tests
 *  and the build itself, twice with the rebase. Kept so the migration below
 *  recognises a saved default nobody edited: it stays as it was seeded,
 *  the bundle's old name included. */
export const HOUSE_PREAMBLE_V1 = `- Work in your own git worktree: \`git worktree add .claude/worktrees/{{worktree}} -b {{worktree}} master\`, symlink the main checkout's node_modules into it, bun is at /srv/agents/home/.bun/bin. Run vitest with NODE_ENV=test; gateway.test.ts fails on Linux and is not yours. \`bun run typecheck\`, the tests and \`bun run build\` must be green before you merge.
- When green: \`git fetch origin\`, rebase onto origin/master (many sibling threads merge in parallel; resolve conflicts, re-run the gate), fast-forward master, push origin master. Commit messages are plain prose, no AI attribution trailers.
- Never touch /Applications/TempCode.app, never run box-update or the Mac release, never edit the user's Mac checkout, never send into the user's threads.
- Update docs and CLAUDE.md so they say what is now true. Every new behaviour gets a unit test.
- For every renderer change: invoke /impeccable (run its context script once, read craft-floor before editing; Operate surface, precision and restraint), /emil-design-eng and /better-ui, and follow them. docs/DESIGN.md wins conflicts.`

/** The house rules every temp-code brief opens with, minus the worktree
 *  name. Seeded once as the temp-code workspace's default, so every project
 *  under it (and any added later) carries them. The gate line is the batch
 *  flow's (CLAUDE.md "Master threads"): a thread runs typecheck and its own
 *  tests, merge_branch gates the branch on the host's queue, the batch's
 *  gate runs once on the merged tree. */
export const HOUSE_PREAMBLE = `- Work in your own git worktree: \`git worktree add .claude/worktrees/{{worktree}} -b {{worktree}} master\`, symlink the main checkout's node_modules into it, bun is at /srv/agents/home/.bun/bin. Run vitest with NODE_ENV=test; gateway.test.ts fails on Linux and is not yours. Run typecheck and the tests you wrote or touched; do not run the full test suite or the build. Land with the merge_branch tool: it typechecks your branch in a queue, holds the merge on a failure, and the batch's gate runs once on the merged tree.
- When green: \`git fetch origin\`, rebase onto origin/master (many sibling threads merge in parallel; resolve conflicts), then call merge_branch: it fast-forwards master and pushes. Commit messages are plain prose, no AI attribution trailers.
- Never touch /Applications/Docket.app (or /Applications/TempCode.app on an old install), never run box-update or the Mac release, never edit the user's Mac checkout, never send into the user's threads.
- Update docs and CLAUDE.md so they say what is now true. Every new behaviour gets a unit test.
- For every renderer change: invoke /impeccable (run its context script once, read craft-floor before editing; Operate surface, precision and restraint), /emil-design-eng and /better-ui, and follow them. docs/DESIGN.md wins conflicts.`

const SEED_KEY = 'preamble-seeded:house'

/** Seeds HOUSE_PREAMBLE as the default of every workspace whose folder is
 *  named temp-code and has no default yet. Runs once per database (the
 *  marker setting), so a cleared default stays cleared. */
export function seedHousePreamble(
  store: Pick<Store, 'getSetting' | 'setSetting' | 'listWorkspaces' | 'setWorkspacePreamble'>,
  folderName = 'temp-code'
): string[] {
  if (store.getSetting(SEED_KEY) !== null) return []
  const seeded: string[] = []
  for (const w of store.listWorkspaces()) {
    const base = w.path.replace(/[\\/]+$/, '').split(/[\\/]/).pop()
    if (base !== folderName || normalizePreamble(w.preamble)) continue
    store.setWorkspacePreamble(w.id, HOUSE_PREAMBLE, true)
    seeded.push(w.id)
  }
  store.setSetting(SEED_KEY, String(Date.now()))
  return seeded
}

const MIGRATE_KEY = 'preamble-migrated:batch-gate'

/** Rewrites a saved workspace default that still reads as the first house
 *  rules (HOUSE_PREAMBLE_V1, gate and build in every thread) to the batch
 *  flow's text. Runs once per database (the marker); an edited default is
 *  the person's and stays as written. */
export function migrateHousePreamble(
  store: Pick<Store, 'getSetting' | 'setSetting' | 'listWorkspaces' | 'setWorkspacePreamble'>
): string[] {
  if (store.getSetting(MIGRATE_KEY) !== null) return []
  const migrated: string[] = []
  for (const w of store.listWorkspaces()) {
    if (normalizePreamble(w.preamble) !== normalizePreamble(HOUSE_PREAMBLE_V1)) continue
    store.setWorkspacePreamble(w.id, HOUSE_PREAMBLE, w.preambleEnabled ?? true)
    migrated.push(w.id)
  }
  store.setSetting(MIGRATE_KEY, String(Date.now()))
  return migrated
}
