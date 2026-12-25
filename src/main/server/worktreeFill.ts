import { existsSync, writeFileSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { ChildBudget, execFileBudgeted as run, withBudget } from './spawnBudget'
import { sharePackages } from './worktreePackages'

/**
 * A new agent's worktree in two steps (docs/agents/master-threads.md "What a start waits for"). `git worktree add`
 * makes the branch and the folder in a few hundredths of a second; writing the tree's files takes seconds on a large
 * repo. The caller of a start needs the folder's path and whether git refused it, so only the first step is waited for:
 * the files are written behind the answer, and every harness that starts in the folder waits for them
 * (sessions.ts `ensureCwd`). A mark beside the folder says it is not whole yet, so a host that stops in between writes
 * the files at the folder's next harness start, never leaves an agent in half a tree.
 */
const filling = new Map<string, Promise<void>>()
const stops = new Map<string, AbortController>()
/** Checkouts at once, on a lane of their own: a batch's worktrees share one disk, and no other git call waits for them. */
const lane = new ChildBudget(4)
/** A large tree on a loaded host: past this the write failed, and the agent's parent hears so. */
const WRITE_MS = 10 * 60_000
const mark = (dir: string): string => `${dir}.filling`

/** The mark is on disk before git makes the folder: call it, then the add, then `fillWorktree` (or `unmarkWorktree`). */
export const markWorktree = (from: string, dir: string): void => writeFileSync(mark(dir), from)
export const unmarkWorktree = (dir: string): Promise<void> => rm(mark(dir), { force: true })

async function write(dir: string, cut: boolean, signal: AbortSignal): Promise<void> {
  // The stopped host's git left its lock: nothing else has worked in a folder that is still marked.
  if (cut) {
    const { stdout } = await run('git', ['-C', dir, 'rev-parse', '--git-dir'])
    await rm(resolve(dir, stdout.trim(), 'index.lock'), { force: true })
  }
  for (let tries = 1; ; tries++) {
    try {
      await run('git', ['-C', dir, 'checkout', '-q', '-f'], { maxBuffer: 16 * 1024 * 1024, timeout: WRITE_MS, signal })
      return
    } catch (err) {
      // A status read of the new folder holds the index for a moment.
      if (tries === 3 || !/index\.lock/.test(String((err as { stderr?: unknown }).stderr))) throw err
      await sleep(300 * tries)
    }
  }
}

/** Write the folder's files, once at a time; its packages follow. Never awaited by a start. */
export function fillWorktree(from: string, dir: string, cut = false): Promise<void> {
  const already = filling.get(dir)
  if (already) return already
  const stop = new AbortController()
  stops.set(dir, stop)
  const fill = withBudget(lane, () => write(dir, cut, stop.signal))
    .then(async () => {
      await unmarkWorktree(dir)
      void sharePackages(from, dir)
    })
    .catch((err: unknown) => {
      const why = String((err as { stderr?: unknown }).stderr ?? '').trim() || (err instanceof Error ? err.message : String(err))
      throw new Error(`git could not write this thread's worktree at ${dir}: ${why}`)
    })
    .finally(() => {
      filling.delete(dir)
      stops.delete(dir)
    })
  filling.set(dir, fill)
  // Whoever starts in the folder hears a failure (`worktreeFilling`); no one else waits.
  fill.catch(() => {})
  return fill
}

/** A host that closes writes no more of a folder's files: the mark stays, so the folder's next harness start does. */
export async function stopFilling(dir: string): Promise<void> {
  stops.get(dir)?.abort()
  await filling.get(dir)?.catch(() => {})
}

/** The rest of a new worktree's files, still to come; null for any folder that is whole. One whose write failed, or was
 *  cut by a restart, is written again; it rejects with git's reason. Asks the disk only of folders this file makes:
 *  any other may sit on a mount that hangs. */
export function worktreeFilling(dir: string): Promise<void> | null {
  const now = filling.get(dir)
  if (now) return now
  if (dirname(dir) !== join(homedir(), '.temp-code', 'worktrees') || !existsSync(mark(dir))) return null
  return readFile(mark(dir), 'utf8').then((from) => fillWorktree(from, dir, true))
}
