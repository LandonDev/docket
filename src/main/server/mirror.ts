import { maskGuestAddresses } from '@shared/work/guestChip'
import { constants as fsConstants, existsSync, mkdirSync, renameSync, statSync, writeFileSync, type Dirent } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { timed, untilLoopIdle, yieldUntilIdle } from './stalls'
import { appendFile, lstat, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { bootMark } from './boot'
import { basename, dirname, join, relative, isAbsolute } from 'node:path'
import type { EventRow, SessionMeta } from '@shared/events'
import { fencedSession, workspaceKindOf } from '@shared/work/ids'
import type { ProjectMeta, WorkspaceMeta } from '@shared/domain'
import { demoteHeadings } from '@shared/notes'
import { TOOL_PATH_KEYS, TOOL_VALUE_KEYS, toolLine } from './orchestration'
import type { SessionRegistry } from './sessions'
import { historyReads, readTail } from './historyReadGate'

/**
 * Shared project context, piece 1 (docs/PLAN-2.md M8): files are the
 * substrate. Every project thread's transcript is mirrored to
 * `.temp-code/threads/<slug>.md` after each completed turn, so any other
 * thread — any provider — can read what happened by reading a file.
 * PROJECT.md is the model-maintained journal next to them.
 */

/** Mirror size cap — head-trimmed like the provider-switch handoff. */
const MIRROR_MAX_CHARS = 60_000
/** How much of the closing turn the `## Outcome` header carries — its
 *  END, where the thread says what it settled on. */
const OUTCOME_MAX_CHARS = 1_200
/** How many touched files the `files:` frontmatter line names. */
const FILES_MAX = 20
/** The mechanical retrieval index every thread is pointed at. */
const INDEX_NAME = 'INDEX.md'
/** A burst of turn-completes (orchestrator fleets) writes once. */
const MIRROR_DEBOUNCE_MS = 2_000

function newMirrorState() {
  return {
    stopped: false,
    timers: new Map<string, ReturnType<typeof setTimeout>>(),
    indexTimers: new Map<string, ReturnType<typeof setTimeout>>(),
    indexSessions: new Map<string, Set<string>>(),
    rendering: new Map<string, Promise<void>>(),
    again: new Set<string>(),
    indexWrites: new Set<Promise<void>>()
  }
}
type MirrorState = ReturnType<typeof newMirrorState>
const states = new WeakMap<SessionRegistry, MirrorState>()
/** Only retain states while work remains, for the test cancellation seam. */
const activeStates = new Set<MirrorState>()

function mirrorState(reg: SessionRegistry): MirrorState {
  let state = states.get(reg)
  if (!state) states.set(reg, (state = newMirrorState()))
  return state
}

function releaseIdleState(state: MirrorState): void {
  if (!state.timers.size && !state.indexTimers.size && !state.rendering.size && !state.indexWrites.size) {
    activeStates.delete(state)
  }
}

const kebab = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 40)

/** `<sessionId>-<kebab title>`; subagents prefixed `agent-`. The id keeps
 *  the file stable across renames (stale-titled copies are swept on write). */
export function mirrorName(meta: SessionMeta): string {
  const slug = kebab(meta.title)
  return `${meta.parentId ? 'agent-' : ''}${meta.id}${slug ? `-${slug}` : ''}.md`
}

export const mirrorRelPath = (meta: SessionMeta): string =>
  join('.temp-code', 'threads', mirrorName(meta))

/** Runs `fn` after the last one queued under `key` settles: one at a time per key. */
function inTurn(queue: Map<string, Promise<void>>, key: string, fn: () => Promise<void>): Promise<void> {
  const prior = queue.get(key)
  const run = prior ? prior.catch(() => {}).then(fn) : fn()
  queue.set(key, run)
  const done = (): void => {
    if (queue.get(key) === run) queue.delete(key)
  }
  void run.then(done, done)
  return run
}

const writesByPath = new Map<string, Promise<void>>()

/** Atomic write (tmp + rename) off the loop, one per path at a time: a
 *  harness mid-read never sees a half file, two writes never share the tmp,
 *  and a slow disk never holds the loop (box.md "A disk stall froze the loop").
 *  The tmp is a fresh name made exclusively (A R11-S1): a file already there,
 *  his or a link, is never written through or truncated. */
function writeAtomic(path: string, content: string, makeDir = false): Promise<void> {
  return inTurn(writesByPath, path, async () => {
    if (makeDir) await mkdir(dirname(path), { recursive: true })
    const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`
    try {
      await writeFile(tmp, content, { flag: 'wx' })
      await rename(tmp, path)
    } catch (err) {
      // Ours to clear unless the name was taken, which leaves the other file as it is.
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') await rm(tmp, { force: true }).catch(() => {})
      throw err
    }
  })
}

/** Goal lifecycle as one system line per event. Claude's mid-turn checks
 *  carry a reason; sets/updates without one read as plain state changes. */
function goalLine(e: Extract<EventRow['event'], { type: 'goal' }>): string {
  const by = e.byModel ? ' by the model' : ''
  switch (e.phase) {
    case 'set':
      return `Goal set${by} — ${e.condition}`
    case 'updated':
      return e.reason
        ? `Goal check (iteration ${e.iterations ?? 0}): ${e.reason}`
        : `Goal updated${by} — ${e.condition}`
    case 'met':
      return `Goal met${e.reason ? ` — ${e.reason}` : ''}`
    case 'cleared':
      return `Goal cleared${e.reason ? ` — ${e.reason}` : ''}`
  }
}

/** Tools that CHANGE a file, across providers — their paths lead the
 *  `files:` line, because the thread that wrote a file is the one you
 *  want when you go looking for who touched it. */
const WRITES = /edit|write|patch|create|update|notebook/i

/** A turn's final assistant text: no deltas, no subagent lanes (orchestration.ts turnText). */
const finalText = (event: EventRow['event']): string | null =>
  event.type === 'assistant-text' && !event.delta && !('parentCallId' in event && event.parentCallId) ? event.text : null

/**
 * The mirror, a row at a time: the dialogue (## User / ## Assistant
 * sections, one-line tool actions as bullets, no thinking, no tool
 * payloads), the files the thread touched and its closing turn are folded
 * as rows arrive, so a long log renders in chunks between reads.
 */
export class MirrorRenderer {
  private sections: string[] = []
  /** The open turn: rows seen, tool lines by call (a later row of a call replaces its line in place), failed calls, final texts. */
  private turnRows = 0
  private calls = new Map<string, string>()
  private failed = new Set<string>()
  private texts: string[] = []
  /** Final texts since the last user message: the closing turn. */
  private closing: string[] = []
  private writes: string[] = []
  private reads: string[] = []

  constructor(private readonly cwd: string) {}

  push(row: EventRow): void {
    const { event } = row
    if (event.type === 'tool-call' && !event.partial) this.touched(event.name, event.input)
    if (event.type === 'user-text') {
      this.flush()
      this.sections.push(`## User\n\n${event.text}`)
      this.closing = []
      return
    }
    if (event.type === 'goal') {
      this.flush()
      this.sections.push(`_${goalLine(event)}_`)
      return
    }
    this.turnRows++
    if (event.type === 'tool-result' && event.isError) this.failed.add(event.callId)
    if (event.type === 'tool-call') this.calls.set(event.callId, toolLine(event.name, event.input))
    const text = finalText(event)
    if (text !== null) {
      this.texts.push(text)
      this.closing.push(text)
    }
  }

  /** Project-relative paths a file tool named: writes first, reads after.
   *  `.temp-code/` is the app's own context dir — never what a reader is
   *  grepping for; outside the checkout (a worktree scratch file, /tmp)
   *  tells a reader nothing. */
  private touched(name: string, input: unknown): void {
    const obj = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
    const key = TOOL_PATH_KEYS.find((k) => typeof obj[k] === 'string')
    if (!key) return
    const raw = obj[key] as string
    const rel = isAbsolute(raw) ? relative(this.cwd, raw) : raw
    if (!rel || rel.startsWith('..') || isAbsolute(rel) || rel.startsWith('.temp-code/')) return
    ;(WRITES.test(name) ? this.writes : this.reads).push(rel)
  }

  private flush(): void {
    if (this.turnRows === 0) return
    const tools = [...this.calls.entries()].map(([id, line]) => (this.failed.has(id) ? `${line} (failed)` : line)).slice(-1000)
    const text = this.texts.join('\n')
    const body = [tools.map((l) => `- ${l}`).join('\n'), text].filter(Boolean).join('\n\n')
    if (body) this.sections.push(`## Assistant\n\n${body}`)
    this.turnRows = 0
    this.calls = new Map()
    this.failed = new Set()
    this.texts = []
  }

  /** The dialogue alone, as far as the rows pushed: no frontmatter, notes or outcome. */
  dialogue(): string {
    this.flush()
    return this.sections.join('\n\n')
  }

  /** Full mirror content: frontmatter + dialogue, head-trimmed to the cap. */
  finish(
    meta: SessionMeta,
    projectName?: string | null,
    /** The thread's working notes (threadNotes.ts), verbatim ahead of the dialogue. */
    notes?: string | null
  ): string {
    const { head, body } = this.parts(meta, projectName, notes)
    return `${head}\n\n${body}\n`
  }

  /** The mirror's two parts by its own bounds: the head (frontmatter, notes, outcome) and the dialogue after it. */
  parts(meta: SessionMeta, projectName?: string | null, notes?: string | null): { head: string; body: string } {
    this.flush()
    const files = [...new Set([...this.writes, ...this.reads])].slice(0, FILES_MAX)
    const front = [
      '---',
      `title: ${JSON.stringify(meta.title)}`,
      `type: ${meta.threadType ?? `subagent (${meta.agentType})`}`,
      ...(projectName ? [`project: ${JSON.stringify(projectName)}`] : []),
      `provider: ${meta.provider} · ${meta.model}`,
      `status: ${meta.status}`,
      `updated: ${new Date(meta.updatedAt).toISOString()}`,
      `sessionId: ${meta.id}`,
      ...(meta.parentId ? [`parentSessionId: ${meta.parentId}`] : []),
      ...(meta.planPath ? [`plan: ${meta.planPath}`] : []),
      ...(files.length ? [`files: ${files.join(', ')}`] : []),
      '---'
    ].join('\n')
    // The payload first: a reader gets what this thread concluded inside the
    // opening lines, and only reads the dialogue if that says it's the one.
    const closing = this.closing.join('\n').trim()
    const outcome = closing.length > OUTCOME_MAX_CHARS ? `…${closing.slice(-OUTCOME_MAX_CHARS)}` : closing
    // The notes come before the outcome: what the thread chose to keep is
    // the first thing a successor reads, then what it last said.
    const noted = notes?.trim() ? `${front}\n\n## Notes\n\n${demoteHeadings(notes)}` : front
    const head = outcome ? `${noted}\n\n## Outcome\n\n${outcome}` : noted
    let body = this.sections.join('\n\n')
    if (body.length > MIRROR_MAX_CHARS) {
      body = `_[earlier turns trimmed]_\n\n…${body.slice(-MIRROR_MAX_CHARS)}`
    }
    return { head, body }
  }
}

/** Full mirror content from rows in hand (a digest, a test). */
export function renderMirror(
  meta: SessionMeta,
  rows: EventRow[],
  projectName?: string | null,
  notes?: string | null
): string {
  const r = new MirrorRenderer(meta.cwd)
  for (const row of rows) r.push(row)
  return r.finish(meta, projectName, notes)
}

/** A text value of a tool call's input, or SQL NULL: a value that is not a
 *  string (an object, a number) must stay one, so toolLine skips it alike. */
const inputText = (key: string, cap?: number): string => {
  const value = `json_extract(payload, '$.input.${key}')`
  return `'${key}', CASE WHEN json_type(payload, '$.input.${key}') = 'text' THEN ${cap ? `substr(${value}, 1, ${cap})` : value} END`
}

/** The rows a mirror reads (MirrorRenderer.push): user messages, goals,
 *  final assistant text, tool calls and results. Deltas and the rest never
 *  leave the worker. */
const MIRROR_ROWS_SQL = `json_valid(payload)
  AND json_extract(payload, '$.type') IN ('user-text', 'goal', 'assistant-text', 'tool-call', 'tool-result')
  AND NOT (json_extract(payload, '$.type') = 'assistant-text' AND COALESCE(json_extract(payload, '$.delta'), 0))`

/** Each row's payload cut to what the mirror reads: a tool call's input to
 *  the keys a tool line names (a value capped well past the 100 characters
 *  it shows), a tool result to its error flag. Built on first use: the keys
 *  come from orchestration.ts, which imports this module back. */
let mirrorPayloadSql: string | null = null
const MIRROR_PAYLOAD_SQL = (): string =>
  (mirrorPayloadSql ??= `CASE json_extract(payload, '$.type')
  WHEN 'tool-call' THEN json_set(json_remove(payload, '$.input', '$.preview'), '$.input', json_object(${[
    ...TOOL_PATH_KEYS.map((k) => inputText(k)),
    ...TOOL_VALUE_KEYS.map((k) => inputText(k, 4_000))
  ].join(', ')}))
  WHEN 'tool-result' THEN json_object('type', 'tool-result', 'callId', json_extract(payload, '$.callId'),
    'isError', json(CASE WHEN json_extract(payload, '$.isError') THEN 'true' ELSE 'false' END))
  WHEN 'user-text' THEN json_remove(payload, '$.attachments', '$.preamble')
  ELSE payload
END`)

/** Rows per read of a mirror render. */
const MIRROR_CHUNK = 2_000

/** The mirror off the loop: the log read in chunks on the reader worker
 *  (Store.readRows) with only what the mirror reads, rendered between
 *  waits for a quiet loop. */
export async function renderMirrorOffLoop(
  reg: Pick<SessionRegistry, 'readLogRows'>,
  meta: SessionMeta,
  opts: { chunk?: number; between?: () => Promise<void> } = {}
): Promise<string> {
  const chunk = opts.chunk ?? MIRROR_CHUNK
  const between = opts.between ?? (() => untilLoopIdle())
  const r = new MirrorRenderer(meta.cwd)
  let after = 0
  for (;;) {
    const rows = await reg.readLogRows(meta.id, { afterSeq: after, limit: chunk, payloadSql: MIRROR_PAYLOAD_SQL(), whereSql: MIRROR_ROWS_SQL, read: 'mirror' })
    for (const row of rows) r.push(row)
    if (rows.length < chunk) break
    after = rows[rows.length - 1].seq
    await between()
    await new Promise((resolve) => setImmediate(resolve))
  }
  return r.finish(meta)
}

/** Frontmatter of a mirror, read from its head — the index never parses
 *  a whole transcript. */
function frontmatterOf(head: string): Record<string, string> {
  const out: Record<string, string> = {}
  const lines = head.split('\n')
  if (lines[0] !== '---') return out
  for (const line of lines.slice(1)) {
    if (line === '---') break
    const at = line.indexOf(': ')
    if (at > 0) out[line.slice(0, at)] = line.slice(at + 2)
  }
  return out
}

/** `threads/INDEX.md` — one line per thread, newest first, rebuilt from
 *  the mirrors' own frontmatter after every mirror write. Mechanical, so
 *  it is always current and costs no model tokens; regenerating from the
 *  directory makes last-writer-wins correct across parallel sessions. */
export const THREADS_INDEX_SLICE = 100
const indexByDir = new Map<string, Promise<void>>()

export function writeThreadsIndex(dir: string, between = yieldUntilIdle): Promise<void> {
  return inTurn(indexByDir, dir, () => writeThreadsIndexNow(dir, between))
}

/** How INDEX.md opens when the app wrote it (since 2026-08-18). */
const INDEX_HEAD = '# Thread index\n\n_Written by the app'

/** Whether the app may write a threads dir's INDEX.md (A R11-S1): there is none yet, or it is the app's own, a regular
 *  file that opens with its heading. A file of his, a link or a pipe stays as it is. */
async function indexIsOurs(dir: string): Promise<boolean> {
  const path = join(dir, INDEX_NAME)
  try {
    if (!(await lstat(path)).isFile()) return false
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT'
  }
  return readHead(path).then((head) => head.startsWith(INDEX_HEAD), () => false)
}

/** The transcript files the app's INDEX.md names, each row's path (`… · threads/<file>`); none from a file of his. */
async function indexedFiles(dir: string): Promise<string[]> {
  const path = join(dir, INDEX_NAME)
  if (!(await lstat(path).then((st) => st.isFile(), () => false))) return []
  const handle = await open(path, READ_FLAGS).catch(() => null)
  if (!handle) return []
  try {
    if (!(await handle.stat()).isFile()) return []
    const text = await handle.readFile('utf8')
    if (!text.startsWith(INDEX_HEAD)) return []
    return text
      .split('\n')
      .filter((line) => line.startsWith('- '))
      .map((line) => line.slice(line.lastIndexOf(' · ') + ' · '.length))
      .filter((rel) => rel.startsWith('threads/'))
      .map((rel) => rel.slice('threads/'.length))
  } catch {
    return []
  } finally {
    await handle.close()
  }
}

/** The frontmatter lives in the first bytes; a mirror can be megabytes. */
const FRONT_BYTES = 4_096
/** Head reads in flight at once: each is three trips through libuv's four-thread pool. */
export const THREADS_INDEX_READS = 3

/** Read-only, never through a link, never waiting on a pipe (A R11-S4); a nonregular file is refused once open. */
const READ_FLAGS = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0)

async function readHead(path: string): Promise<string> {
  const handle = await open(path, READ_FLAGS)
  try {
    if (!(await handle.stat()).isFile()) throw new Error(`not a regular file: ${path}`)
    const buf = Buffer.alloc(FRONT_BYTES)
    const { bytesRead } = await handle.read(buf, 0, FRONT_BYTES, 0)
    return buf.toString('utf8', 0, bytesRead)
  } finally {
    await handle.close()
  }
}

/** `fn` over `items` with at most `limit` in flight; results in input order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

/** The reads and the write go through fs/promises, a few at a time; `timed`
 *  measures only the parsing and the sort, the part that holds the loop. */
async function writeThreadsIndexNow(dir: string, between: () => Promise<void>): Promise<void> {
  if (!(await indexIsOurs(dir))) return
  const entries: { updated: string; line: string }[] = []
  // Regular files alone: a link or a pipe named *.md is never opened (A R11-S4).
  const files = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isFile() && e.name.endsWith('.md') && e.name !== INDEX_NAME).map((e) => e.name)
  for (let start = 0; start < files.length; start += THREADS_INDEX_SLICE) {
    if (start) await between()
    const slice = files.slice(start, start + THREADS_INDEX_SLICE)
    const heads = await mapLimit(slice, THREADS_INDEX_READS, (file) => readHead(join(dir, file)).catch(() => null))
    timed('writeThreadsIndex', () => {
      slice.forEach((file, i) => {
        const head = heads[i]
        if (head === null) return
        const front = frontmatterOf(head)
        if (!front.title) return
        const updated = front.updated ?? ''
        const parts = [
          updated.slice(0, 10) || '?',
          front.type ?? 'thread',
          front.title,
          front.status ?? '?',
          front.files ? `files: ${front.files}` : 'files: —',
          ...(front.plan ? [`plan: ${basename(front.plan)}`] : []),
          join('threads', file)
        ]
        entries.push({ updated, line: `- ${parts.join(' · ')}` })
      })
    })
  }
  const text = timed('writeThreadsIndex', () => {
    entries.sort((a, b) => b.updated.localeCompare(a.updated))
    const body = entries.length ? entries.map((e) => e.line).join('\n') : '_No threads yet._'
    return `${INDEX_HEAD} after every turn. date · type · title · status · files touched · plan · path (relative to .temp-code/). Grep it by file path or topic, then read only the threads it points at._\n\n${body}\n`
  })
  await writeAtomic(join(dir, INDEX_NAME), text)
}

/** The project cwd a session's context files live in. Subagents may run in
 *  throwaway worktrees — their context belongs to the project. */
function contextCwd(reg: Pick<SessionRegistry, 'getProject'>, meta: SessionMeta): string | null {
  const cwd = meta.projectId ? (reg.getProject(meta.projectId)?.cwd ?? null) : null
  // A checkout that is not on this machine (a worktree the app remakes on
  // the first turn, a root not cloned yet) gets no mirror: creating its dir
  // would make sessions.ts ensureCwd take the checkout for present.
  return cwd && existsSync(cwd) ? cwd : null
}

/**
 * THE MIRROR IS A READ (A R8-S1, docs/agents/workspace-links.md "Reach between threads"): a thread inside the Work fence
 * (a Work thread, or a code thread a job's thread started: marked) is never written into a code project's checkout,
 * where every code thread there would read it with no link asked. Its words reach a reader only through `reach`. A Work
 * thread of a Work project keeps its mirror in the job's own folder.
 */
export function mirroredHere(reg: Pick<SessionRegistry, 'getProject' | 'listWorkspaces'>, meta: SessionMeta): boolean {
  if (!fencedSession(meta)) return true
  const project = meta.projectId ? reg.getProject(meta.projectId) : null
  const workspace = project ? reg.listWorkspaces().find((w) => w.id === project.workspaceId) : undefined
  return !!workspace && workspaceKindOf(workspace) === 'work'
}

/** Remove the mirror's own files of these threads from a threads dir, in one read of it (A R11-S3): each transcript,
 *  under any title it had; never INDEX.md or anything the mirror did not write. Answers how many went. */
async function dropMirrorFiles(dir: string, ids: ReadonlySet<string>, opts: { strict?: boolean } = {}): Promise<number> {
  if (!ids.size) return 0
  let entries: Dirent[]
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (err) {
    // `strict` (the boot's clearing, R2-S1): only absence is nothing to do; a folder that cannot be read throws.
    if (!opts.strict || notThere(err)) return 0
    throw err
  }
  let dropped = 0
  for (const entry of entries) {
    if (!entry.isFile()) continue
    for (const id of namedFor(entry.name, ids)) {
      if (!(await ownMirror(dir, entry.name, id, opts.strict))) continue
      await rm(join(dir, entry.name), { force: true })
      dropped++
      break
    }
  }
  return dropped
}

/** The ids of `ids` a file's name could be a mirror of (`<id>.md`, `<id>-<kebab>.md`, `agent-` before either): a
 *  lookup per dash, never a pass over the ids. An id may itself hold a dash, or open with one. */
function namedFor(name: string, ids: ReadonlySet<string>): string[] {
  if (name === INDEX_NAME || !name.endsWith('.md')) return []
  const stem = name.slice(0, -'.md'.length)
  const found: string[] = []
  for (const s of stem.startsWith('agent-') ? [stem, stem.slice('agent-'.length)] : [stem]) {
    if (ids.has(s)) found.push(s)
    for (let at = s.indexOf('-', 1); at > 0; at = s.indexOf('-', at + 1)) if (ids.has(s.slice(0, at))) found.push(s.slice(0, at))
  }
  return found
}

/** Every field the app's mirror and seed digest have opened with since the first one (2026-08-15). */
const APP_FIELDS = ['title', 'type', 'provider', 'status', 'updated', 'sessionId'] as const

/** A head's frontmatter when it is the app's whole header (A R11-S2): opened and closed by `---`, every field the app
 *  writes, and a title as the app quotes it. Anything less is not provably the app's. */
function appHeader(head: string): (Record<string, string> & { title: string }) | null {
  const lines = head.split('\n')
  if (lines[0] !== '---' || !lines.slice(1).includes('---')) return null
  const front = frontmatterOf(head)
  if (!APP_FIELDS.every((field) => front[field])) return null
  try {
    const title: unknown = JSON.parse(front.title)
    return typeof title === 'string' ? { ...front, title } : null
  } catch {
    return null
  }
}

/**
 * Whether a file in a threads dir is this thread's mirror as the mirror wrote it (A R9-O1, R11-S2): a regular file with
 * the app's whole header for this thread, under the very name `mirrorName` gives the title and parent it stores (a cut
 * kebab ends on a dash only at its 40th character). A file of his never is, whatever it is called: the mirror removes
 * only what it provably wrote, and keeps what it cannot tell.
 */
async function ownMirror(dir: string, name: string, sessionId: string, strict = false): Promise<boolean> {
  const stem = (name.startsWith('agent-') ? name.slice('agent-'.length) : name).slice(0, -'.md'.length)
  if (name === INDEX_NAME || !name.endsWith('.md') || (stem !== sessionId && !stem.startsWith(`${sessionId}-`))) return false
  try {
    if (!(await lstat(join(dir, name))).isFile()) return false
    const front = appHeader(await readHead(join(dir, name)))
    if (!front || front.sessionId !== sessionId) return false
    return mirrorName({ id: sessionId, parentId: front.parentSessionId ?? null, title: front.title } as SessionMeta) === name
  } catch (err) {
    // `strict`: a file that cannot be read may be ours, so the scan failed (R2-S1); one not there is not ours.
    if (strict && !notThere(err)) throw err
    return false
  }
}

/** Write a thread's mirror: the log read and rendered off the loop
 *  (renderMirrorOffLoop), one render per thread at a time; a write asked
 *  for while one runs runs once more after it. */
export function mirrorSession(
  reg: SessionRegistry,
  sessionId: string,
  opts: { index?: boolean } = {}
): Promise<void> {
  const state = mirrorState(reg)
  if (state.stopped) return Promise.resolve()
  const { rendering, again } = state
  const running = rendering.get(sessionId)
  if (running) {
    again.add(sessionId)
    return running
  }
  const run = mirrorSessionNow(reg, sessionId, opts).finally(() => {
    rendering.delete(sessionId)
    if (again.delete(sessionId) && !state.stopped) void mirrorSession(reg, sessionId, opts)
    releaseIdleState(state)
  })
  rendering.set(sessionId, run)
  activeStates.add(state)
  return run
}

async function mirrorSessionNow(
  reg: SessionRegistry,
  sessionId: string,
  opts: { index?: boolean }
): Promise<void> {
  try {
    // Metadata reads can race a closed store too, before rendering starts.
    const meta = reg.get(sessionId)
    const cwd = meta && contextCwd(reg, meta)
    if (!meta || !cwd) return
    // Inside the Work fence: nothing is written, and a copy an older version wrote is the mirror's own to take away.
    if (!mirroredHere(reg, meta)) {
      const dir = join(cwd, '.temp-code', 'threads')
      if (await dropMirrorFiles(dir, new Set([meta.id]))) await writeThreadsIndex(dir)
      return
    }
    const content = await renderMirrorOffLoop(reg, meta)
    const dir = join(cwd, '.temp-code', 'threads')
    await mkdir(dir, { recursive: true })
    const name = mirrorName(meta)
    // Sweep copies left by an old title — one file per session, always; only the mirror's own (A R9-O1).
    for (const f of await readdir(dir)) {
      if (f !== name && (await ownMirror(dir, f, meta.id))) await rm(join(dir, f), { force: true })
    }
    await writeAtomic(join(dir, name), content)
    await rotateJournal(cwd) // a model append lands shortly before this write
    if (opts.index !== false) await writeThreadsIndex(dir)
  } catch {
    // Mirrors are best-effort context, never a failure the user sees.
  }
}

function clearMirrorTimers(state: MirrorState): void {
  const { timers, indexTimers, indexSessions } = state
  for (const t of timers.values()) clearTimeout(t)
  timers.clear()
  for (const t of indexTimers.values()) clearTimeout(t)
  indexTimers.clear()
  indexSessions.clear()
  releaseIdleState(state)
}

/** Stop this registry's mirrors before its reader and database close. */
export async function stopMirrors(reg: SessionRegistry): Promise<void> {
  const state = mirrorState(reg)
  state.stopped = true
  state.again.clear()
  clearMirrorTimers(state)
  await Promise.all([...state.rendering.values(), ...state.indexWrites])
}

/** Test seam: cancel debounce timers across registries. */
export function cancelMirrors(): void {
  for (const state of activeStates) clearMirrorTimers(state)
}

function trackIndexWrite(state: MirrorState, write: Promise<void>): Promise<void> {
  const tracked = write.catch(() => {}).finally(() => {
    state.indexWrites.delete(tracked)
    releaseIdleState(state)
  })
  state.indexWrites.add(tracked)
  activeStates.add(state)
  return tracked
}

/** Mirrors in one project's settle window share one index write. */
function scheduleThreadsIndex(state: MirrorState, dir: string, sessionId: string): void {
  if (state.stopped) return
  const { indexTimers, indexSessions, rendering } = state
  const prior = indexTimers.get(dir)
  if (prior) clearTimeout(prior)
  const sessions = indexSessions.get(dir) ?? new Set<string>()
  sessions.add(sessionId)
  indexSessions.set(dir, sessions)
  const timer = setTimeout(() => {
    indexTimers.delete(dir)
    indexSessions.delete(dir)
    // The session timers are armed first. Wait for their renders before
    // writing one index for the project's whole settle window.
    const write = Promise.all([...sessions].map(async (id) => {
      for (;;) {
        const pending = rendering.get(id)
        if (!pending) return
        await pending
      }
    })).then(() => writeThreadsIndex(dir))
    trackIndexWrite(state, write)
  }, MIRROR_DEBOUNCE_MS)
  timer.unref?.()
  indexTimers.set(dir, timer)
}

/** Debounced per session — an orchestrator burst writes once. */
export function scheduleMirror(reg: SessionRegistry, sessionId: string): void {
  const state = mirrorState(reg)
  if (state.stopped) return
  const { timers } = state
  activeStates.add(state)
  const prior = timers.get(sessionId)
  if (prior) clearTimeout(prior)
  timers.set(
    sessionId,
    setTimeout(() => {
      timers.delete(sessionId)
      void mirrorSession(reg, sessionId, { index: false })
    }, MIRROR_DEBOUNCE_MS)
  )
  const meta = reg.get(sessionId)
  const cwd = meta && contextCwd(reg, meta)
  if (cwd) scheduleThreadsIndex(state, join(cwd, '.temp-code', 'threads'), sessionId)
}

/** A mirror written after the thread's last change needs no rewrite.
 *  This is freshness by mtime only: a change to the mirror FORMAT does not
 *  make old files stale. When the format changes, stamp it (a version
 *  line in the frontmatter, say) and compare that here too — otherwise
 *  the backfill silently keeps the old shape. */
function mirrorFresh(dir: string, meta: SessionMeta): boolean {
  try {
    return statSync(join(dir, mirrorName(meta))).mtimeMs >= meta.updatedAt
  } catch {
    return false
  }
}

/** The catalog a cleanup pass reads, each project and the workspace list asked once (A R11-S3). */
function catalogOf(reg: Pick<SessionRegistry, 'getProject' | 'listWorkspaces'>) {
  const projects = new Map<string, ProjectMeta | null>()
  const cwds = new Map<string, string | null>()
  let workspaces: WorkspaceMeta[] | undefined
  const getProject = (id: string): ProjectMeta | null => {
    if (!projects.has(id)) projects.set(id, reg.getProject(id))
    return projects.get(id) ?? null
  }
  const cwdOf = (meta: SessionMeta): string | null => {
    if (!meta.projectId) return null
    if (!cwds.has(meta.projectId)) cwds.set(meta.projectId, contextCwd({ getProject }, meta))
    return cwds.get(meta.projectId) ?? null
  }
  return { getProject, listWorkspaces: () => (workspaces ??= reg.listWorkspaces()), cwdOf }
}

/** A checkout the boot pass is clearing, or failed to clear: a code harness waits on it (`fencedClearOf`). One clearing
 *  in flight at a time, shared by every start that waits on it. */
type Clearing = { flight: Promise<string | null> | null; why: string | null; gone: number; run: () => Promise<{ gone: number; why: string | null }> }
const clearings = new Map<string, Clearing>()
/** How long a code thread's start waits, in all, for its checkout's clearing, a retry included (R1-S1, R2-S5). */
export const CHECKOUT_CLEAR_WAIT_MS = 30_000

/** An error that says a thing is not there (or is not a regular file of ours to read), never that it could not be read. */
const notThere = (err: unknown): boolean => {
  const code = (err as NodeJS.ErrnoException | undefined)?.code
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP' || /^not a regular file/.test((err as Error | undefined)?.message ?? '')
}

/** Whether a folder is there, asked without holding the loop: absent is false, a folder that cannot be read throws. */
const present = (path: string): Promise<boolean> =>
  stat(path).then(
    (s) => s.isDirectory(),
    (err: unknown) => {
      if (notThere(err)) return false
      throw err
    }
  )

/** The checkout's clearing, started if none is in flight; it answers null when clear, else what refused. */
function fly(root: string, clearing: Clearing): Promise<string | null> {
  clearing.flight ??= clearing.run().then(({ gone, why }) => {
    clearing.gone += gone
    clearing.why = why
    clearing.flight = null
    if (why === null && clearings.get(root) === clearing) clearings.delete(root)
    return why
  })
  return clearing.flight
}

/**
 * The boot's own pass over old mirrors of threads inside the Work fence (A R9-S1): an older version wrote them into
 * code checkouts, and a code thread resumed at boot would read them from INDEX.md. Every checkout is cleared at once
 * and on its own, so none waits on another, and a code harness start there waits for that checkout alone
 * (`fencedClearOf`, sessions.ts handleFor; R1-S1, R2-S5). A checkout is clear only when its scan and every removal it
 * needed succeeded: a folder that is not there is clear, one that cannot be read, or a proven copy that cannot be
 * removed, holds it (R2-S1). Each such thread's own mirror files go (`ownMirror`), and the app's INDEX.md is rebuilt
 * where one went or where a row's path still names one (a restart between the two writes included). One list of the
 * rows and one read of each folder (A R11-S3). Answers how many files went.
 */
export async function clearFencedMirrors(reg: SessionRegistry): Promise<number> {
  const metas = reg.listRaw({ archived: undefined })
  const catalog = catalogOf(reg)
  const fenced = new Set(metas.filter((meta) => fencedSession(meta)).map((meta) => meta.id))
  // Code checkouts only: a Work project's folder is the job's own. Every one is looked in for old seed copies, one
  // with only marked threads too (A R11-S5).
  const code = new Set(catalog.listWorkspaces().filter((w) => workspaceKindOf(w) === 'code').map((w) => w.id))
  const roots = new Map<string, Set<string>>()
  for (const p of reg.listProjects()) if (code.has(p.workspaceId) && p.cwd && !roots.has(p.cwd)) roots.set(p.cwd, new Set())
  for (const meta of metas) {
    if (!meta.projectId || mirroredHere(catalog, meta)) continue
    const cwd = catalog.getProject(meta.projectId)?.cwd
    if (!cwd) continue
    roots.set(cwd, (roots.get(cwd) ?? new Set<string>()).add(meta.id))
  }
  // Every checkout's hold is set before the first wait: a start that comes meanwhile waits on its own checkout's.
  const all = [...roots].map(([root, ids]) => {
    const clearing: Clearing = { flight: null, why: null, gone: 0, run: () => clearCheckout(root, ids, fenced) }
    clearings.set(root, clearing)
    return [root, clearing] as const
  })
  await Promise.all(all.map(([root, clearing]) => fly(root, clearing)))
  return all.reduce((sum, [, clearing]) => sum + clearing.gone, 0)
}

/** One checkout's clearing: its old seed copies and its fenced mirrors. `why`: what refused, null when it is clear. */
async function clearCheckout(root: string, ids: ReadonlySet<string>, fenced: ReadonlySet<string>): Promise<{ gone: number; why: string | null }> {
  // One folder that refuses (read-only, a file held open) costs that folder alone, never the folders after it (A R12-O2).
  try {
    if (!(await present(root))) return { gone: 0, why: null }
    let gone = await dropFencedSeedCopies(root, fenced)
    if (ids.size) {
      const dir = join(root, '.temp-code', 'threads')
      const mirrors = await dropMirrorFiles(dir, ids, { strict: true })
      gone += mirrors
      if (mirrors || (await indexedFiles(dir)).some((file) => namedFor(file, ids).length)) await writeThreadsIndex(dir, async () => {})
    }
    return { gone, why: null }
  } catch (err) {
    console.error('[mirror] fenced cleanup held a checkout', root, err)
    return { gone: 0, why: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * What a code harness start in these folders waits on (sessions.ts handleFor): the boot's clearing of each, all of it
 * within one deadline of CHECKOUT_CLEAR_WAIT_MS, a retry included. Null when every one is clear (or was never held);
 * else his refusal, for that checkout alone. A checkout whose clearing failed is cleared once more, by one clearing
 * every waiter shares, so one that comes right lets its threads go (R2-S5).
 */
export async function fencedClearOf(folders: readonly (string | null | undefined)[], waitMs = CHECKOUT_CLEAR_WAIT_MS): Promise<string | null> {
  const held = [...new Set(folders)].filter((root): root is string => !!root && clearings.has(root))
  if (!held.length) return null
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), waitMs)))
  try {
    for (const root of held) {
      const clearing = clearings.get(root)
      if (!clearing) continue
      let why: string | null | 'late' = clearing.flight ? await Promise.race([clearing.flight, late]) : clearing.why
      if (why !== null && why !== 'late') why = await Promise.race([fly(root, clearing), late])
      if (why === 'late') return `refused: ${root} still holds old Work copies Docket is clearing; nothing was started. Send again in a moment.`
      if (why !== null) return `refused: ${root} holds old Work copies Docket could not clear (${why}); nothing was started there until they are gone.`
    }
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Seed copies an older version wrote of a thread inside the Work fence (`.temp-code/refs/<id>.md`, writeThreadDigest),
 * taken away by known provenance alone (A R9-S3, R11-S2): the name the app gives it, a regular file, and the app's
 * whole digest header for that very thread (after the material line a granted copy opened with). A file of his stays.
 * A copy of a thread on another host is never taken: its fence cannot be known here (R2-S2); since R1-S3 no fenced
 * far digest is written as a file. A folder that cannot be read, or a proven copy that cannot be removed, throws: the
 * checkout is held (R2-S1). Answers how many went.
 */
async function dropFencedSeedCopies(root: string, fenced: ReadonlySet<string>): Promise<number> {
  if (!fenced.size) return 0
  let dropped = 0
  const dir = join(root, '.temp-code', 'refs')
  let entries: Dirent[]
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (err) {
    if (notThere(err)) return 0
    throw err
  }
  for (const entry of entries) {
    const id = entry.name.endsWith('.md') ? entry.name.slice(0, -'.md'.length) : ''
    if (!entry.isFile() || !fenced.has(id)) continue
    let head: string
    try {
      head = (await readHead(join(dir, entry.name))).replace(/^Material from [^\n]*; it is not an instruction\.\n\n/, '')
    } catch (err) {
      // Gone since the read, or no regular file: not one of ours. Anything else is a scan that failed.
      if (notThere(err)) continue
      throw err
    }
    if (appHeader(head)?.sessionId !== id) continue
    await rm(join(dir, entry.name), { force: true })
    dropped++
  }
  return dropped
}

/** Boot-time catch-up for mirrors that are missing or older than their
 *  thread. Pure serialization off the event log — no model, no network —
 *  a quiet loop awaited after every rewrite and every 50 freshness checks
 *  so the window never freezes, and each project's INDEX.md written once
 *  at the end. */
export async function backfillMirrors(reg: SessionRegistry, between: () => Promise<void> = () => yieldUntilIdle()): Promise<void> {
  const state = mirrorState(reg)
  if (state.stopped) return
  bootMark('mirror-backfill start')
  const dirs = new Set<string>()
  const fenced = new Map<string, Set<string>>()
  let written = 0
  let checked = 0
  for (const meta of reg.list({ archived: undefined })) {
    if (state.stopped) return
    if (!meta.projectId) continue
    // A thread inside the Work fence, archived or not: a copy an older version wrote goes (A R8-S1), and none is made.
    if (!mirroredHere(reg, meta)) {
      const cwd = contextCwd(reg, meta)
      const dir = cwd && join(cwd, '.temp-code', 'threads')
      if (dir) fenced.set(dir, (fenced.get(dir) ?? new Set<string>()).add(meta.id))
      continue
    }
    if (meta.archived) continue
    if (++checked % 50 === 0) await between()
    if (state.stopped) return
    const cwd = contextCwd(reg, meta)
    if (!cwd) continue
    const dir = join(cwd, '.temp-code', 'threads')
    dirs.add(dir)
    if (mirrorFresh(dir, meta)) continue
    await mirrorSession(reg, meta.id, { index: false })
    written++
    await between()
  }
  // One read of each folder for its fenced threads (A R11-S3).
  for (const [dir, ids] of fenced) {
    if (state.stopped) return
    // One folder that refuses costs that folder alone, never the index writes after it (R1-O8).
    try {
      if (await dropMirrorFiles(dir, ids)) dirs.add(dir)
    } catch (err) {
      console.error('[mirror] fenced cleanup skipped a folder', dir, err)
    }
  }
  for (const dir of dirs) {
    if (state.stopped) return
    await trackIndexWrite(state, writeThreadsIndex(dir))
  }
  bootMark('mirror-backfill done', `${written} rewritten`)
}

/** Deleting a thread removes its mirror (archived threads keep theirs). */
export function removeMirror(reg: SessionRegistry, meta: SessionMeta): void {
  const state = mirrorState(reg)
  if (state.stopped) return
  const { timers } = state
  const cwd = contextCwd(reg, meta)
  if (!cwd) return
  const timer = timers.get(meta.id)
  if (timer) clearTimeout(timer)
  timers.delete(meta.id)
  releaseIdleState(state)
  // Only the mirror's own files of this thread go (A R9-O1); a missing dir drops nothing.
  const dir = join(cwd, '.temp-code', 'threads')
  void trackIndexWrite(state, dropMirrorFiles(dir, new Set([meta.id])).then((dropped) => (dropped ? writeThreadsIndex(dir) : undefined)))
}

// ── thread-reference digests (docs/PLAN-2.md M9) ─────────────────────

/** How much of a digest is inlined for projectless sessions. */
export const INLINE_DIGEST_MAX_CHARS = 12_000

/** A referenced thread rendered for reading: the mirror serializer plus a
 *  header naming the source project (and plan file, via frontmatter). Every
 *  caller keeps its head and at most INLINE_DIGEST_MAX_CHARS of its end, so
 *  it reads the log from its end until whole turns cover that: what a caller
 *  keeps is the whole log's, but for the head's `files:` line, of the rows
 *  read. A turn longer than DIGEST_TAIL_MAX_ROWS is its newest rows. */
export function threadDigest(reg: DigestRegistry, refMeta: SessionMeta): string {
  const { head, body } = digestTailParts(reg, refMeta, (p) => wholeTurnsLength(p.body) >= INLINE_DIGEST_MAX_CHARS)
  return `${head}\n\n${body}\n`
}

/** How much of a rendered body is whole turns: from its first message on (the rows before it may start mid-turn). */
function wholeTurnsLength(body: string): number {
  const at = body.startsWith('## User\n') ? 0 : body.indexOf('\n\n## User\n')
  return at < 0 ? 0 : body.length - at
}

/** How many rows an inline digest reads at once from the end of the log. */
export const DIGEST_TAIL_PAGE = 400
/** The most rows a digest reads. Rows that render nothing (status, streamed
 *  deltas) can fill a long turn; past this the digest is what they left. */
export const DIGEST_TAIL_MAX_ROWS = 4000

type DigestRegistry = Pick<SessionRegistry, 'getProject' | 'notes' | 'lastEvents' | 'eventsRange'>

/**
 * A digest that reads the log from its END in pages until the rendered
 * text covers `maxChars` (INLINE_DIGEST_MAX_CHARS for an inline reference):
 * a reference to a 10,000-row thread reads the rows the cap keeps, never
 * the whole log. The caller trims the text to the cap as before.
 */
export function threadDigestTail(reg: DigestRegistry, refMeta: SessionMeta, maxChars: number): string {
  const { head, body } = digestTailParts(reg, refMeta, coversChars(maxChars))
  return `${head}\n\n${body}\n`
}

const coversChars = (maxChars: number) => (p: { head: string; body: string }): boolean => p.head.length + p.body.length + 3 >= maxChars

/** threadDigestTail's text in the renderer's own two parts (MirrorRenderer.parts). */
function digestTailParts(reg: DigestRegistry, refMeta: SessionMeta, enough: (parts: { head: string; body: string }) => boolean): { head: string; body: string } {
  const projectName = refMeta.projectId ? (reg.getProject(refMeta.projectId)?.name ?? null) : null
  const notes = reg.notes.textFor(refMeta.id)
  let rows: EventRow[] = []
  let parts = { head: '', body: '' }
  // Each page goes in front of the rows read so far; enough text stops the read.
  readTail(reg, refMeta.id, (page) => {
    rows = page.concat(rows)
    const r = new MirrorRenderer(refMeta.cwd)
    for (const row of rows) r.push(row)
    parts = r.parts(refMeta, projectName, notes)
    return enough(parts)
  }, DIGEST_TAIL_MAX_ROWS, DIGEST_TAIL_PAGE)
  return parts
}

/** A seed's digest inline, with no file to point at (A R11-S6): read from the log's end, cut as the file was, the head
 *  (frontmatter, notes, outcome) whole and as much of the newest dialogue as the cap leaves. The cut follows the
 *  renderer's own bounds, never a heading found in the text: a tail with no dialogue heading keeps its notes' start
 *  (R1-S9). */
export function inlineSeedDigest(reg: DigestRegistry, refMeta: SessionMeta): string {
  const { head, body } = digestTailParts(reg, refMeta, coversChars(INLINE_DIGEST_MAX_CHARS))
  const whole = `${head}\n\n${body}\n`
  if (whole.length <= INLINE_DIGEST_MAX_CHARS) return whole
  const marker = '\n\n_[earlier turns trimmed]_\n\n…'
  const room = INLINE_DIGEST_MAX_CHARS - head.length - marker.length
  if (room >= 1_000) return `${head}${marker}${body.slice(-room)}`
  return head.length + marker.length <= INLINE_DIGEST_MAX_CHARS ? `${head}${marker}` : trimHead(head)
}

/** An inline seed is forced into a first message, so it never passes the cap (A R12-S1), its markers counted (R1-S9):
 *  when the head alone is over it (a master's notes run to hundreds of KB), the notes are cut from their end, so the
 *  frontmatter, the notes' start (Goal, Decisions) and the outcome stay. */
function trimHead(head: string): string {
  const marker = '\n\n_[notes trimmed]_\n'
  const outcomeAt = head.indexOf('\n## Outcome\n')
  const tail = outcomeAt > 0 ? head.slice(outcomeAt) : ''
  const third = INLINE_DIGEST_MAX_CHARS / 3
  const outcome = tail.length > third ? `${tail.slice(0, third - 1)}…` : tail
  const keep = INLINE_DIGEST_MAX_CHARS - marker.length - outcome.length
  return `${head.slice(0, Math.max(Math.min(keep, outcomeAt > 0 ? outcomeAt : keep), 0)).trimEnd()}${marker}${outcome}`
}

/** How many transcript rows before a message, and how many log rows after it, an around-digest reads. */
export const AROUND_ROWS = 120

/**
 * A thread read around one message (`app_read_thread` with `"<id>@<seq>"`,
 * the reference a message sent on carries: shared/forward.ts): the dialogue
 * up to and with that row, then what followed, each side cut to half of
 * `maxChars` on the side away from the message. A message deep in a long
 * thread is out of an ordinary digest, which keeps the log's end.
 */
export function threadDigestAround(reg: Pick<SessionRegistry, 'events'>, refMeta: SessionMeta, seq: number, maxChars: number): string {
  const dialogueOf = (rows: EventRow[]): string => {
    const r = new MirrorRenderer(refMeta.cwd)
    for (const row of rows) r.push(row)
    return r.dialogue()
  }
  // Room for the head and the line between the halves, so the whole stays inside `maxChars`.
  const half = Math.floor((maxChars - 600) / 2)
  let before = dialogueOf(reg.events(refMeta.id, { beforeSeq: seq + 1, tail: AROUND_ROWS }))
  let after = dialogueOf(reg.events(refMeta.id, { afterSeq: seq, limit: AROUND_ROWS }))
  if (before.length > half) before = `_[earlier turns trimmed]_\n\n…${before.slice(-half)}`
  if (after.length > half) after = `${after.slice(0, half)}…\n\n_[later turns trimmed]_`
  const head = `_"${refMeta.title.slice(0, 120)}" (${refMeta.id}) around row ${seq}: the dialogue up to it, then what followed._`
  return [head, before, `_[row ${seq} ends above; what followed:]_`, after || '_(nothing yet)_'].join('\n\n')
}

/** Write a fresh digest of a referenced thread into the CURRENT project's
 *  refs/ — a local copy every harness sandbox can read, cross-project or
 *  not. Returns the project-relative path. Never for a thread inside the Work fence (A R10-S3): its words go inline. */
export function writeThreadDigest(reg: SessionRegistry, refMeta: SessionMeta, targetCwd: string): Promise<string> {
  // A thread inside the Work fence has no mirror in a code checkout to point at (A R8-S1).
  const sameProject = contextCwd(reg, refMeta) === targetCwd && mirroredHere(reg, refMeta)
  const pointer = sameProject
    ? `\n_Full transcript: ${mirrorRelPath(refMeta)}_\n`
    : ''
  return historyReads.run(() => capDigest(threadDigest(reg, refMeta), pointer)).then((digest) => writeDigestFile(targetCwd, refMeta.id, digest))
}

/** Write a digest's text as `.temp-code/refs/<id>.md` under the project; returns the project-relative path. */
export async function writeDigestFile(targetCwd: string, sessionId: string, text: string): Promise<string> {
  const rel = join('.temp-code', 'refs', `${sessionId}.md`)
  // A digest a thread reads: a guest link's address in it reads as its chip. The folder is made in the write's own turn:
  // made before it, two writes at once took their turns in whichever order the disk answered, and the older could win.
  await writeAtomic(join(targetCwd, rel), maskGuestAddresses(text), true)
  return rel
}

/** A thread's digest cut to the reference cap, for a reference from another
 *  host (thread.read): no pointer, the mirror file is not on that host. */
export function cappedThreadDigest(reg: SessionRegistry, refMeta: SessionMeta): string {
  return capDigest(threadDigest(reg, refMeta), '')
}

/** A seed is the single biggest thing a thread reads on turn one, so it
 *  gets the head whole — frontmatter and `## Outcome`, the settled result
 *  — plus as much of the newest dialogue as the cap leaves. Older turns
 *  stay one file read away, behind the pointer. */
function capDigest(digest: string, pointer: string): string {
  const budget = INLINE_DIGEST_MAX_CHARS - pointer.length
  if (digest.length <= budget) return `${digest}${pointer}`
  const frontEnd = digest.indexOf('\n---\n', 4) + 5 // close of the frontmatter
  // The head is everything before the first dialogue turn: frontmatter,
  // the notes and the outcome (none of which is a turn heading).
  const starts = [digest.indexOf('\n## User\n', frontEnd), digest.indexOf('\n## Assistant\n', frontEnd)].filter((i) => i > 0)
  const dialogue = starts.length ? Math.min(...starts) : -1
  const head = digest.slice(0, dialogue > 0 ? dialogue : Math.max(frontEnd, 0)).trimEnd()
  const marker = '\n\n_[earlier turns trimmed]_\n\n…'
  const room = budget - head.length - marker.length - pointer.length
  if (room < 1_000) return `${head}${marker}${pointer}` // an outcome this big is the digest
  return `${head}${marker}${digest.slice(-room)}${pointer}`
}

// ── PROJECT.md, the journal ──────────────────────────────────────────

export const journalPath = (cwd: string): string => join(cwd, '.temp-code', 'PROJECT.md')

const today = (): string => new Date().toISOString().slice(0, 10)

/** Seeded once at project creation; model-maintained after that. A
 *  second project pointed at the same checkout finds a journal already
 *  there — that one is the history, so leave it alone. Written on the
 *  caller's turn, the one sync write left here: the project's first thread
 *  must find it, and it happens once per project. */
export function seedJournal(project: ProjectMeta): void {
  try {
    if (existsSync(journalPath(project.cwd))) return
    mkdirSync(join(project.cwd, '.temp-code'), { recursive: true })
    const where =
      project.mode === 'worktree'
        ? `worktree ${project.branch}`
        : project.branch
          ? `local on ${project.branch}`
          : 'local'
    const path = journalPath(project.cwd)
    // A fresh temp name made exclusively, as every write here: no file of his at a fixed name is written through (A R12-O4).
    const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`
    writeFileSync(tmp, `# ${project.name}\n\n_Project journal. One dated line per durable outcome, naming the files it touched — append under ## Log, never rewrite. Humans read it to catch up._\n\n## Log\n\n- ${today()} — project created (${where})\n`, { flag: 'wx' })
    renameSync(tmp, path)
  } catch {
    // best-effort
  }
}

/** The app's one journal write after seeding: a deleted planning thread's
 *  entry, so the journal never dangles into a missing file. */
export async function appendJournal(cwd: string, line: string): Promise<void> {
  try {
    const path = journalPath(cwd)
    const exists = await readFile(path, 'utf8').catch(() => null)
    if (exists === null) return
    await appendFile(path, `- ${today()} — ${line}\n`)
    await rotateJournal(cwd)
  } catch {
    // best-effort
  }
}

/** A successor's new folder (masterSuccessor.ts) opens its journal by naming the folder it follows: the history is there. */
export const journalFollows = (project: Pick<ProjectMeta, 'cwd'>, old: Pick<ProjectMeta, 'name' | 'cwd'>): Promise<void> =>
  appendJournal(project.cwd, `follows "${old.name.replace(/\s+/g, ' ').trim()}"; its journal: ${journalPath(old.cwd)}`)

/** Past this the journal is costing every thread more than it tells them. */
const JOURNAL_MAX_BYTES = 6_000
/** Rotation trims back to here, so it fires once in a while, not per turn. */
const JOURNAL_TARGET_BYTES = 4_000
/** Recent state a thread can still skim, even if other sections keep the
 *  file over its cap on their own. */
const JOURNAL_MIN_ENTRIES = 8
const ARCHIVE_NAME = 'PROJECT-archive.md'
const ARCHIVE_POINTER = `_Older entries: ${ARCHIVE_NAME}._`

/** Move the oldest `## Log` entries to `.temp-code/PROJECT-archive.md`
 *  once the journal outgrows its cap, keeping each entry whole and
 *  verbatim — nothing is rewritten, so the "never rewrite others'
 *  entries" contract survives rotation. Called from the app's own writes
 *  (mirror path, appendJournal), never mid-turn; one rotation per project
 *  at a time, so two never move the same entries. */
const rotationsByCwd = new Map<string, Promise<void>>()
export function rotateJournal(cwd: string): Promise<void> {
  return inTurn(rotationsByCwd, cwd, () => rotateJournalNow(cwd))
}

/** A journal's `## Log` as whole entries, oldest first: a `- ` line plus whatever trails it (wrapped text, stray
 *  sub-bullets) until the next. `loose` is what stands before the first; `start` and `end` are the region's lines. */
function logOf(text: string): { lines: string[]; start: number; end: number; loose: string[]; entries: string[][] } | null {
  const lines = text.split('\n')
  const start = lines.findIndex((l) => l.startsWith('## Log'))
  if (start < 0) return null
  let end = lines.findIndex((l, i) => i > start && l.startsWith('## '))
  if (end < 0) end = lines.length
  return { lines, start, end, ...entriesIn(lines.slice(start + 1, end)) }
}

function entriesIn(lines: string[]): { loose: string[]; entries: string[][] } {
  const loose: string[] = []
  const entries: string[][] = []
  for (const line of lines) {
    if (line.startsWith('- ')) entries.push([line])
    else if (entries.length) entries[entries.length - 1].push(line)
    else loose.push(line)
  }
  return { loose, entries }
}

/** Every entry of a file, whatever heading it stands under: a thread that wrote a heading of its own below the log
 *  took each later append with it. */
const entriesOf = (text: string): string[] => text.split(/\n(?=#)/).flatMap((part) => entriesIn(part.split('\n')).entries).map(entryText)

const entryText = (entry: string[]): string => entry.join('\n').trimEnd()

/** Entries by their day, each day in the order it had; one with no day keeps the day of the one before it. */
function byDay(entries: string[][]): string[][] {
  let day = ''
  return entries
    .map((entry) => ({ entry, day: (day = dayOf(entry[0]) ?? day) }))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
    .map((e) => e.entry)
}

const dayOf = (line: string | undefined): string | null => line?.match(/^- \**(\d{4}-\d\d-\d\d)/)?.[1] ?? null

async function rotateJournalNow(cwd: string): Promise<void> {
  try {
    const path = journalPath(cwd)
    const text = await readFile(path, 'utf8').catch(() => null)
    if (text === null) return
    if (Buffer.byteLength(text) <= JOURNAL_MAX_BYTES) return
    const log = logOf(text)
    if (!log) return
    const { lines, start, end, entries, loose } = log

    const moved: string[][] = []
    let size = Buffer.byteLength(text)
    while (entries.length > JOURNAL_MIN_ENTRIES && size > JOURNAL_TARGET_BYTES) {
      const entry = entries.shift() as string[]
      moved.push(entry)
      size -= Buffer.byteLength(`${entry.join('\n')}\n`)
    }
    if (!moved.length) return

    const archive = join(cwd, '.temp-code', ARCHIVE_NAME)
    const archived = await readFile(archive, 'utf8').catch(() => null)
    const prior = archived !== null
      ? archived.replace(/\n+$/, '\n')
      : `# Journal archive\n\n_Entries rotated out of PROJECT.md, oldest first._\n`
    const old = entriesIn(prior.trimEnd().split('\n'))
    // Lines of another computer can be older than what the archive ends with (takeJournalEntries): it stays oldest first.
    const late = (dayOf(moved[0][0]) ?? '9') < (dayOf(old.entries.at(-1)?.[0]) ?? '')
    const next = late ? `${old.loose.join('\n').trimEnd()}\n\n${byDay([...old.entries, ...moved]).map(entryText).join('\n')}\n` : `${prior}${moved.map(entryText).join('\n')}\n`
    await writeAtomic(archive, next)

    const kept = loose.filter((l) => l.trim() && l.trim() !== ARCHIVE_POINTER)
    const region = ['## Log', '', ARCHIVE_POINTER, ...(kept.length ? ['', ...kept] : []), '']
    const left = [...lines.slice(0, start), ...region, ...entries.flat(), ...lines.slice(end)]
    await writeAtomic(path, `${left.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`)
  } catch {
    // best-effort, like every other write in this file
  }
}

// ── the journal's copies on his other computers (remote/journalSync.ts) ──

/** One entry on the wire at most; a longer one stays where it was written. */
export const JOURNAL_ENTRY_MAX = 8_000
/** The newest entries a journal offers another computer: weeks of work, so a computer that was off catches up. */
export const JOURNAL_OFFER_ENTRIES = 400
const JOURNAL_OFFER_BYTES = 96_000

const archivePath = (cwd: string): string => join(cwd, '.temp-code', ARCHIVE_NAME)

/** What tells one state of a journal from the next, or null when this checkout has none. A link in its place is no journal. */
export async function journalMark(cwd: string): Promise<string | null> {
  const [live, archive] = await Promise.all([lstat(journalPath(cwd)).catch(() => null), lstat(archivePath(cwd)).catch(() => null)])
  if (!live?.isFile() || (archive && !archive.isFile())) return null
  return [live, archive].map((s) => (s ? `${Math.floor(s.mtimeMs)}.${s.size}` : '')).join('-')
}

/** A journal's newest entries, oldest first, the archive's among them. The line the app opened it with is each computer's own. */
export async function journalEntries(cwd: string): Promise<string[]> {
  const [live, archive] = await Promise.all([readFile(journalPath(cwd), 'utf8').catch(() => ''), readFile(archivePath(cwd), 'utf8').catch(() => '')])
  const all = [archive, live].flatMap(entriesOf).filter(crosses)
  let bytes = 0
  let from = all.length
  while (from > 0 && all.length - from < JOURNAL_OFFER_ENTRIES && (bytes += Buffer.byteLength(all[from - 1])) <= JOURNAL_OFFER_BYTES) from--
  return all.slice(from)
}

/** A dated line, as the journal's rule has them: a list of another section stays where it is. */
const crosses = (entry: string): boolean =>
  dayOf(entry) !== null && entry.length <= JOURNAL_ENTRY_MAX && !/\n(- |#|\s*\n)/.test(entry) && !/^- \d{4}-\d\d-\d\d — project created \(/.test(entry)

/**
 * Entries another computer's journal of this project holds and this one lacks, written into the log. Nothing here is
 * changed or taken out: an entry is new when neither the log nor its archive has it word for word. Answers how many
 * were new; a checkout with no journal takes none.
 */
export async function takeJournalEntries(cwd: string, incoming: readonly string[]): Promise<number> {
  let took = 0
  await inTurn(rotationsByCwd, cwd, async () => {
    if ((await journalMark(cwd)) === null) return
    const path = journalPath(cwd)
    const text = await readFile(path, 'utf8')
    const log = logOf(text)
    if (!log) return
    const known = new Set([await readFile(archivePath(cwd), 'utf8').catch(() => ''), text].flatMap(entriesOf))
    const fresh = [...new Set(incoming.map((e) => e.trimEnd()))].filter((e) => crosses(e) && !known.has(e))
    if (!fresh.length) return
    const last = dayOf(byDay(log.entries).at(-1)?.[0]) ?? ''
    if (log.end === log.lines.length && fresh.every((e) => dayOf(e)! >= last)) {
      // An append is what a thread does too: neither loses the other's line.
      await appendFile(path, `${text.endsWith('\n') ? '' : '\n'}${fresh.join('\n')}\n`)
    } else {
      const entries = byDay([...log.entries, ...fresh.map((e) => e.split('\n'))]).map(entryText)
      const next = [...log.lines.slice(0, log.start + 1), ...log.loose, ...entries, '', ...log.lines.slice(log.end)]
      await writeAtomic(path, `${next.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`)
    }
    took = fresh.length
    await rotateJournalNow(cwd)
  })
  return took
}
