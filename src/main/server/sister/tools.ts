import { SISTER_SERVER, withSources } from '@shared/sister'
import type { SessionMeta } from '@shared/events'
import { z } from 'zod'
import { createSdkMcpServer, tool } from '../claudeSdk'
import { readBoard, readFind, readLog, readThread, type SisterReadDeps } from './reads'

/**
 * Her one tool server (docs/agents/sister.md), run in process by the host for her Claude Code harness. Every tool is
 * a read over the batch of the master she is tied to; the master is fixed when the server is built, never taken from
 * her input. The tool seam for slice S3 (files, git, reviews, pictures, usage, other masters) is `SISTER_TOOLS_ON_USE`
 * in src/shared/sister.ts: each new read is listed there and added here as a deferred tool.
 */
export const SISTER_TOOL_TEXT = {
  batch_now: 'The batch as rows: the master\'s status, each thread\'s state, what it waits on, its expected finish, landings, and what needs him. Read first.',
  log: 'The batch\'s log, newest first: statuses, his messages, starts, landings, failures, limits, decisions and steps, with times. Page with before.',
  thread_read: 'One thread of this batch: its notes, then the end of its words, or the words around one row (seq, from find). Use a thread id from batch_now or log.',
  find: 'Search the titles and words of every thread of this batch. Returns rows to read around with thread_read.',
  cannot_know: 'Call when you looked and cannot find out. Say what would settle it. Reads nothing.',
  file_page: 'File a finished page into his Resources, to keep. Parts as in a page fence.'
} as const

/** Her one act, run by the host (work/resources/sisterPage.ts): files a page of her words into the master's Resources. */
export type SisterFile = (master: SessionMeta, title: string, parts: unknown) => Promise<{ id: string; title: string; changedAt: number }>

/**
 * Her one act as the host builds it for the sister `id` (index.ts): the master and her stamp come from the registry,
 * never from her input, and a sister not tied to that master files nothing.
 */
export function sisterFiler(
  id: string,
  sisterOf: (id: string) => string | null,
  get: (id: string) => SessionMeta | null | undefined,
  file: (master: SessionMeta, me: SessionMeta, title: string, parts: unknown) => Promise<{ id: string; title: string; changedAt: number }>
): SisterFile {
  return async (master, title, parts) => {
    const me = sisterOf(id) === master.id ? get(id) : null
    if (!me) throw new Error('This sister is not this master’s.')
    return file(master, me, title, parts)
  }
}

const text = (t: string): { content: [{ type: 'text'; text: string }] } => ({ content: [{ type: 'text', text: t }] })

/** What a read that failed tells her, the host's words alone. */
const failed = (err: unknown, what = 'The read failed'): string => withSources([], `${what}: ${err instanceof Error ? err.message : String(err)}`)

export function sisterServer(deps: SisterReadDeps, masterOf: () => SessionMeta | null, filePage: SisterFile): ReturnType<typeof createSdkMcpServer> {
  const run = async (read: (master: SessionMeta) => Promise<string>, what?: string): Promise<ReturnType<typeof text>> => {
    const master = masterOf()
    if (!master) return text(withSources([], 'The master is gone from this computer; there is nothing to read.'))
    try {
      return text(await read(master))
    } catch (err) {
      return text(failed(err, what))
    }
  }
  return createSdkMcpServer({
    name: SISTER_SERVER,
    version: '0.1.0',
    alwaysLoad: true,
    tools: [
      tool('batch_now', SISTER_TOOL_TEXT.batch_now, {}, async () => run((m) => readBoard(deps, m)), { annotations: { readOnlyHint: true } }),
      tool(
        'log',
        SISTER_TOOL_TEXT.log,
        { before: z.number().int().optional().describe('An entry time: lines older than it'), limit: z.number().int().min(1).max(200).optional() },
        async (args) => run((m) => readLog(deps, m, args.before, args.limit)),
        { annotations: { readOnlyHint: true } }
      ),
      tool(
        'thread_read',
        SISTER_TOOL_TEXT.thread_read,
        { thread: z.string().min(1).max(200).describe('The thread id'), seq: z.number().int().min(0).optional().describe('A row to read around') },
        async (args) => run((m) => readThread(deps, m, args.thread, args.seq)),
        { annotations: { readOnlyHint: true } }
      ),
      tool('find', SISTER_TOOL_TEXT.find, { query: z.string().min(1).max(200) }, async (args) => run((m) => readFind(deps, m, args.query)), { annotations: { readOnlyHint: true } }),
      tool(
        'cannot_know',
        SISTER_TOOL_TEXT.cannot_know,
        { settle: z.string().min(1).max(400).describe('What would settle it') },
        async () => text(withSources([], 'Noted. Say so plainly, then give what you did find.')),
        { annotations: { readOnlyHint: true } }
      ),
      tool(
        'file_page',
        SISTER_TOOL_TEXT.file_page,
        { title: z.string().min(1).max(200), parts: z.array(z.unknown()).min(1).max(200) },
        async (args) =>
          run(async (m) => {
            const made = await filePage(m, args.title, args.parts)
            return withSources([{ kind: 'resource', id: made.id, name: made.title, changedAt: made.changedAt }], `Filed “${made.title}” in his Resources. Say so in one line; do not repeat the page.`)
          }, 'Not filed'),
        { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } }
      )
    ]
  })
}
