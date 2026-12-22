import type { Options } from '@anthropic-ai/claude-agent-sdk'
import type { SessionMeta } from '@shared/events'
import { isTrial } from '../modelTests/fence'
import { isReviewSeat } from '../reviews/seats'
import { sisterHooks } from '../sister/harness'
import { harnessDeniedOf } from '../work/narrowing'
import { memoryWords, threadMemory, threadMemoryWords, type ThreadMemory } from '../work/shelf'

/**
 * A thread's memory of its job and that job's repos (work/shelf.ts, docs/agents/work-scope.md "Memory"), as each app
 * is handed it. A mail chat, a reviewer, a review seat, a model-test attempt and the sister read none of it.
 */
const readsNotes = (session: SessionMeta): boolean =>
  session.agentType !== 'reviewer' && !isReviewSeat(session.id) && !isTrial(session.id) && !sisterHooks.current?.masterOf(session.id) && !harnessDeniedOf(session.id).length

/** What Claude Code is handed: it loads the thread's own pile itself. */
export const claudeNotesOf = (session: SessionMeta): ThreadMemory | null => (readsNotes(session) ? threadMemory(session) : null)

/** What Codex, Muse Code and Antigravity are told, which load no project memory by themselves: the thread's own pile too. */
export const notesWordsOf = (session: SessionMeta): string | null => (readsNotes(session) ? threadMemoryWords(session) : null)

/** A folder as Claude Code's permission rules spell it: `//` and the whole path, a Windows drive as its letter. */
export const ruleFolder = (dir: string): string => `//${dir.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_all, drive: string) => drive.toLowerCase()).replace(/^\/+/, '')}/**`

/**
 * Claude Code's options with the thread's linked memory: the words in its system prompt, where a compaction does not
 * reach; leave to read and write those folders as it has for its own; and, where its own pile is not the one the CLI
 * would pick for the folder, where that is.
 */
export function withThreadNotes(options: Options, notes: ThreadMemory | null): Options {
  if (!notes) return options
  if (notes.place) {
    const flags = JSON.parse(options.extraArgs?.settings ?? '{}') as Record<string, unknown>
    const own = notes.place === 'off' ? { autoMemoryEnabled: false } : { autoMemoryDirectory: notes.place.dir }
    options.extraArgs = { ...options.extraArgs, settings: JSON.stringify({ ...flags, ...own }) }
  }
  const words = memoryWords(notes, false)
  if (!words) return options
  options.allowedTools = [...(options.allowedTools ?? []), ...notes.beside.flatMap(({ dir }) => [`Read(${ruleFolder(dir)})`, `Edit(${ruleFolder(dir)})`])]
  const prompt = options.systemPrompt
  if (prompt && typeof prompt === 'object' && !Array.isArray(prompt) && 'preset' in prompt) options.systemPrompt = { ...prompt, append: prompt.append ? `${prompt.append}\n\n${words}` : words }
  else if (prompt === undefined) options.systemPrompt = { type: 'preset', preset: 'claude_code', append: words }
  return options
}
