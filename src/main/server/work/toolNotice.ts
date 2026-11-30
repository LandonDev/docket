import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { WORK_TOOL_SERVER } from '@shared/work/tools'
import type { WorkTool } from './modules'

/**
 * A running thread learns when its Work tools changed (docs/agents/work.md "When a tool changes"). A thread answers
 * from the tool descriptions and results already in its transcript, and a schema it fetched with ToolSearch stays
 * there: after a deploy that changed `guest_link`, the Unify thread of 2026-11-30 kept saying it could only file a
 * request. So each thread's tools are kept as one digest a tool (its description and input schema) at the turn it
 * last started, and at its next turn's start a change since is said once, in one host line that rides ahead of the
 * turn's first message (sessions.ts `takeNotices`); it never starts a turn of its own.
 */

export const TOOL_SEEN_TABLE = 'work_tool_seen'

/** One tool's digest: its description and its input as the model reads them. */
export const toolDigest = (tool: Pick<WorkTool, 'description' | 'input'>): string =>
  createHash('sha256')
    .update(JSON.stringify([tool.description, z.toJSONSchema(tool.input, { io: 'input' })]))
    .digest('hex')
    .slice(0, 16)

export interface ToolChanges {
  changed: string[]
  added: string[]
  gone: string[]
}

/** What changed between two sets of digests, each list in name order. */
export function toolChanges(before: Record<string, string>, now: Record<string, string>): ToolChanges {
  const names = (o: Record<string, string>) => Object.keys(o).sort()
  return {
    changed: names(now).filter((n) => n in before && before[n] !== now[n]),
    added: names(now).filter((n) => !(n in before)),
    gone: names(before).filter((n) => !(n in now))
  }
}

/** The one line a thread is told: which tools changed, and to read them again, a fetched schema included. */
export function toolChangeLine(c: ToolChanges | null): string {
  const parts = c ? [c.changed.length ? `changed: ${c.changed.join(', ')}` : '', c.added.length ? `new: ${c.added.join(', ')}` : '', c.gone.length ? `gone: ${c.gone.join(', ')}` : ''].filter(Boolean) : []
  const fetch = c ? [...c.changed, ...c.added] : []
  return [
    '<tools-changed>',
    parts.length ? `The app's Work tools changed since your last turn (${parts.join('; ')}).` : "The app's Work tools may have changed since your earlier turns.",
    "Read a tool's description again before saying what it can or cannot do; what an earlier result or description in this thread said may no longer be true.",
    fetch.length
      ? `A schema you fetched earlier (ToolSearch) is stale: fetch it again before calling (select:${fetch.map((n) => `mcp__${WORK_TOOL_SERVER}__${n}`).join(',')}).`
      : 'A schema you fetched earlier (ToolSearch) may be stale: fetch a tool again before calling it.',
    '</tools-changed>'
  ].join('\n')
}

/**
 * At a turn's start: the line to tell the thread, or null, and the thread's digests kept as they are now. A thread
 * with no digest kept yet (new, or from before this rule) is told the general line only once it has had a turn.
 */
export function toolNotice(db: DatabaseSync, sessionId: string, tools: readonly Pick<WorkTool, 'name' | 'description' | 'input'>[], ranBefore: boolean): string | null {
  db.exec(`CREATE TABLE IF NOT EXISTS ${TOOL_SEEN_TABLE} (session_id TEXT PRIMARY KEY, digests TEXT NOT NULL, at INTEGER NOT NULL)`)
  const now = Object.fromEntries(tools.map((t) => [t.name, toolDigest(t)]))
  const row = db.prepare(`SELECT digests FROM ${TOOL_SEEN_TABLE} WHERE session_id = ?`).get(sessionId) as { digests: string } | undefined
  db.prepare(`INSERT INTO ${TOOL_SEEN_TABLE} (session_id, digests, at) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET digests = excluded.digests, at = excluded.at`).run(sessionId, JSON.stringify(now), Date.now())
  if (!row) return ranBefore && tools.length ? toolChangeLine(null) : null
  let before: Record<string, string>
  try {
    before = JSON.parse(row.digests) as Record<string, string>
  } catch {
    return null
  }
  const c = toolChanges(before, now)
  return c.changed.length || c.added.length || c.gone.length ? toolChangeLine(c) : null
}
