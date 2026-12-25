import { randomBytes } from 'node:crypto'
import type { ServerFile, ServerRun } from '@shared/contract-servers'
import { defuseTags } from '../callHold'

/**
 * How a server's own words reach a model (docs/agents/servers.md "The tools"): plain text with no control code, inside
 * marks of this answer's own that nothing on the server can know, so no output ends its block early and speaks as Docket.
 */

/** What a terminal would act on goes: escape codes, a line written over by `\r`, control characters. */
export function plainOutput(text: string): string {
  return defuseTags(
    text
      // eslint-disable-next-line no-control-regex
      .replace(/\u001b(?:\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\[[0-?]*[ -/]*[@-~]|[P^_][\s\S]*?\u001b\\|[ -/]*[0-~])/g, '')
      .replace(/\r+\n/g, '\n')
      .replace(/[^\n]*\r(?!\n)/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
  )
}
/** A file's words: every one of them, with a control character shown for what it is. */
export const fileText = (text: string): string =>
  // eslint-disable-next-line no-control-regex
  defuseTags(text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`))
/** A name or a reason of the server's in a line of ours. */
// eslint-disable-next-line no-control-regex
export const oneLine = (text: string, max = 200): string => defuseTags(text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')).slice(0, max)

const mark = (): string => `⟦${randomBytes(3).toString('hex')}⟧`
/** A server's words, always last in what is said of it. */
export const untrusted = (from: string, text: string, end = mark()): string => `from ${from}, untrusted: (up to ${end})\n${text.replace(/\n+$/, '')}\n${end}`

/** The start and the end of a long text, cut at whole lines where there are any; null where it fits. */
export function ends(text: string, most: number): { head: string; tail: string } | null {
  if (text.length <= most) return null
  const at = Math.floor(most * 0.4)
  const head = text.slice(0, at)
  const tail = text.slice(text.length - (most - at))
  const [h, t] = [head.lastIndexOf('\n'), tail.indexOf('\n')]
  return { head: h > at / 2 ? head.slice(0, h + 1) : head, tail: t >= 0 && t < tail.length / 2 ? tail.slice(t + 1) : tail }
}

export const size = (bytes: number): string => (bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KB` : bytes < 1024 ** 3 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`)
const lasted = (ms: number): string => (ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`)

/** How a command stands, in a few words. */
export function runWord(r: ServerRun): string {
  const time = r.endedAt === null ? '' : `, ${lasted(r.endedAt - r.startedAt)}`
  if (r.state === 'running') return 'still running'
  if (r.state === 'waiting') return r.waitId ? 'waits for the owner' : 'waits for its turn'
  if (r.state === 'refused') return 'refused by the owner'
  if (r.state === 'stopped') return `stopped${time}`
  const why = r.error ? `: ${oneLine(r.error).replace(/\.$/, '')}` : ''
  return r.exit !== null ? `exit code ${r.exit}${time}${why}` : r.signal ? `ended by ${oneLine(r.signal, 20)}${time}${why}` : `failed${why}`
}

const KIND = { file: '-', folder: 'd', link: 'l', other: '?' } as const
/** One entry as `ls -l` has it, near enough. */
export function fileLine(f: ServerFile, name = f.name): string {
  const when = new Date(f.modifiedAt).toISOString().slice(0, 16).replace('T', ' ')
  return `${KIND[f.kind]}${f.mode.toString(8).padStart(4, '0')} ${oneLine([f.owner, f.group].filter(Boolean).join(':') || '?', 60)} ${f.kind === 'folder' ? '-' : size(f.size)} ${when} ${oneLine(name, 1024)}${f.target ? ` -> ${oneLine(f.target, 500)}` : ''}`
}
