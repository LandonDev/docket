// Whether a prototype thread is at work, for the rail and every client that holds no looks: plain rules with no
// zod, so the window's first paint reads them without the looks' wire shapes (looks.ts re-exports them).

/** The statuses a thread works in: it is not showing looks while in one. */
const AT_WORK: ReadonlySet<string> = new Set(['queued', 'starting', 'running', 'watching'])

/** A thread as the looks' rules read it: its status, and what it still waits on in the background (`SessionMeta.background`). */
export interface LooksThread {
  status: string
  background?: { agents: readonly string[]; tasks?: readonly { kind: string; callId?: string }[] } | null
}

/**
 * The shell calls that opened a thread's live dev servers (the `port` rows'
 * `callId`): what a host that holds the ledger knows of a thread's preview.
 * A client that holds no ledger passes none, and reads every shell task as one.
 */
export type PreviewCalls = ReadonlySet<string>

/**
 * Whether what a thread watches is no more than a preview: no subagent out,
 * and no background task but shell tasks (a dev server is one). A monitor,
 * a workflow, a cron or a subagent is work it waits on. Where the host names
 * its previews, a shell task is one only when it opened a live port of the
 * thread's: a build or a capture still running is work.
 */
const previewOnly = (background: LooksThread['background'], previews?: PreviewCalls): boolean =>
  !background?.agents.length &&
  !(background?.tasks ?? []).some((task) => task.kind !== 'shell' || (previews !== undefined && !(task.callId && previews.has(task.callId))))

/**
 * Whether a prototype still works: it holds its batch open only then
 * (batch.ts), and shows no looks. A thread told to leave its dev server
 * running ends its turn `watching` that server for good, so a watch counts
 * as work before a look is pinned, while a subagent of it is out, and
 * while it waits on anything but its preview: with looks pinned and only
 * its dev server left (`previews`, where the host knows them; any shell
 * task where it does not), what it watches is its own preview.
 */
export function looksAtWork(thread: LooksThread, pinned = 0, previews?: PreviewCalls): boolean {
  if (thread.status !== 'watching') return AT_WORK.has(thread.status)
  return pinned === 0 || !previewOnly(thread.background, previews)
}

/**
 * For a client that does not hold a thread's looks (the rail, a project's
 * card, the Dock's count): a root prototype that watches no more than a
 * preview reads as settled, so its unread dot shows and its row does not
 * say it is at work.
 */
export function watchesPreview(thread: LooksThread & { threadType?: string | null; parentId?: string | null }): boolean {
  return thread.status === 'watching' && thread.threadType === 'prototype' && !thread.parentId && previewOnly(thread.background)
}
