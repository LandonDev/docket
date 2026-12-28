import type { DatabaseSync } from 'node:sqlite'
import { EVENTS_UNION, moduleRowsOf, type MoveHost } from './sessionMove'

/**
 * What keeps a thread off a worker (docs/agents/workspace-links.md "On a worker"). A move carries the whole log, and
 * other people may hold root on a worker, so a thread that read the job's LifeOS, mail, messages or files, or his
 * screen, stays. The app's own tools are named here one by one: a tool that is not on the list counts as one that read.
 */
const PLAIN_TOOLS = new Set([
  'addon_add', 'addon_edit', 'addon_find', 'addon_key', 'addon_list', 'addon_recipe', 'addon_remove', 'addon_sign_in', 'adopt_thread', 'answer_agent',
  'app_linked_workspaces', 'app_list_threads', 'app_start_thread', 'archive_threads', 'ask_user_question', 'batch_gate', 'batch_rules', 'build_look',
  'check_agent', 'cite_source', 'deploy_watch', 'html_preview', 'html_render', 'interrupt_agent', 'links_propose', 'list_agents', 'list_hosts',
  'list_limits', 'merge_branch', 'move_thread', 'needs_you', 'note_asks', 'note_decision', 'page_guide', 'pin_look', 'plan_complete', 'plan_threads',
  'playbook', 'post_status', 'report_findings', 'report_review', 'restart_elsewhere', 'review_read', 'review_request', 'send_to_agent', 'skill_list',
  'skill_remove', 'skill_write', 'spawn_agent', 'update_notes', 'update_plan', 'wait_for_agent',
  'repo_list', 'repo_open', 'work_connections',
  'server_files', 'server_key', 'server_link', 'server_list', 'server_run', 'server_run_read', 'server_setup', 'server_terminal', 'server_transfer', 'server_web'
])
const MAC_TOOL = /^mac_[a-z_]+$/
/** An add-on or connector of its own that holds his mail, messages, calendar or lists. */
const PRIVATE_SERVER = /lifeos|mail|slack|outlook|calendar|teams|drive|docs|notion|messages/i
const READ_THREAD = 'app_read_thread'
/** The move modules (sessionMove.ts) whose rows say nothing of a job. */
const PLAIN_MODULES = new Set(['usage-limit', 'first-rules', 'fable-return', 'review-pins', 'reviews', 'review-rounds', 'review-seats', 'review-findings'])

/** The name of a tool that may have read the job's own things, or null. */
export function privateTool(name: string): string | null {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? /^(app|work)\.(.+)$/.exec(name) ?? []
  // No server: a tool of the harness itself (a command, a file read, a search).
  if (!server || !tool) return null
  if (server === 'app' || server === 'work') return tool === READ_THREAD || PLAIN_TOOLS.has(tool) || MAC_TOOL.test(tool) ? null : tool
  return PRIVATE_SERVER.test(server) ? tool : null
}

const threadRead = (name: string): boolean => name === `mcp__app__${READ_THREAD}` || name === `app.${READ_THREAD}`

/** Why this tree may not go to a worker, in words, or null. `ids`: the root and every descendant. */
export function staysOffWorkers(host: Pick<MoveHost, 'db'> & Partial<MoveHost>, ids: readonly string[]): string | null {
  const { db } = host
  const seen = new Map<string, string | null>()
  for (const id of ids) {
    const row = db.prepare('SELECT scope, opened_repo FROM sessions WHERE id = ?').get(id) as { scope: string | null; opened_repo: string | null } | undefined
    if (row?.scope === 'work') return "it is a thread of the job itself, and only the job's code threads run on a worker"
    if (row?.opened_repo || db.prepare('SELECT 1 FROM session_repos WHERE session_id = ?').get(id)) return 'it opened a repo of the job in a checkout of its own'
    const read = readsOf(db, id, seen)
    if (read) return `${read}, and a move would carry that to a worker, where other people may read it. Start a new thread there with a short brief instead`
  }
  const kept = moduleRowsOf(host as MoveHost, ids).find((id) => !PLAIN_MODULES.has(id))
  return kept ? `it keeps ${kept} of the job. Start a new thread there with a short brief instead` : null
}

/** What a thread read of the job's, by its log: a tool of its own, or a thread it read that used one. */
function readsOf(db: DatabaseSync, id: string, seen: Map<string, string | null>): string | null {
  const known = seen.get(id)
  if (known !== undefined) return known
  // Two threads that read each other: the one being read answers for itself.
  seen.set(id, null)
  const answer = ((): string | null => {
    const threads = new Set<string>()
    for (const { payload } of db.prepare(`SELECT payload FROM (${EVENTS_UNION}) WHERE payload LIKE '%"tool-call"%' OR payload LIKE '%"at":"lifeos"%'`).iterate(id) as Iterable<{ payload: string }>) {
      const event = JSON.parse(payload) as { type?: string; name?: string; input?: unknown }
      if (event.type === 'user-text' && payload.includes('"at":"lifeos"')) return 'a message to it carried something from LifeOS'
      if (event.type !== 'tool-call' || !event.name) continue
      const tool = privateTool(event.name)
      if (tool) return `it used ${tool}`
      const other = threadRead(event.name) ? (event.input as { threadId?: unknown } | null)?.threadId : undefined
      if (typeof other === 'string') threads.add(other)
    }
    for (const other of threads) {
      if (other === id) continue
      const row = db.prepare('SELECT title, scope, moved_to FROM sessions WHERE id = ?').get(other) as { title: string; scope: string | null; moved_to: string | null } | undefined
      // Its log is not here to look at.
      if (!row || row.moved_to) return `it read the thread ${row ? `"${row.title}"` : other}, which this computer cannot check`
      const read = readsOf(db, other, seen)
      if (read) return `it read the thread "${row.title}", which used the job's things`
    }
    return null
  })()
  seen.set(id, answer)
  return answer
}
