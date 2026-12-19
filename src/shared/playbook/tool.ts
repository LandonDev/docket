/**
 * The master's `playbook` tool: one chapter of the playbook, read when a master reaches its moment
 * (docs/agents/master-playbook.md). Read-only and master-only: Claude's app server lists it to a master
 * (apptools.ts), the bridge copies the words (scripts/app-mcp-bridge.mjs MASTER_TOOLS, app.playbook).
 */
import { chaptersFor } from './chapters'

export const PLAYBOOK_TOOL_NAME = 'playbook'
export const PLAYBOOK_TOOL_DESCRIPTION =
  'Master only. One chapter of your playbook: the full account of one moment of a batch. Your prompt lists the chapters and when to open each; no chapter answers the list.'
export const PLAYBOOK_PARAMS = {
  chapter: 'The chapter to read, e.g. "rounds".'
} as const

/** What a non-master is told: the playbook is a master's alone. */
export const PLAYBOOK_NOT_MASTER = 'refused: the playbook is for a master thread; this thread is not one.'

/** The list a master is answered for no chapter or an unknown one. */
function chapterList(job: boolean, unknown?: string): string {
  const head = unknown ? `No chapter "${unknown}". The chapters:` : 'The chapters:'
  return `${head}\n${chaptersFor(job)
    .map((c) => `- ${c.id}: ${c.openWhen}`)
    .join('\n')}`
}

/** The tool's answer: a chapter's text, or the list. `job`: the master's batch came from a job. */
export function playbookAnswer(chapter: string | undefined, opts: { master: boolean; job: boolean }): string {
  if (!opts.master) return PLAYBOOK_NOT_MASTER
  const id = chapter?.trim().toLowerCase().replace(/^playbook:\s*/, '')
  if (!id) return chapterList(opts.job)
  const found = chaptersFor(opts.job).find((c) => c.id === id)
  return found ? found.text : chapterList(opts.job, chapter)
}
