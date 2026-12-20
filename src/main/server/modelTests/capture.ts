import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import type { EventRow } from '@shared/events'
import type { ProviderId } from '@shared/catalog'
import type { AttemptResult, TestTask } from '@shared/modelTests'
import { tokensOf } from '../orchestration'
import { diffOf, runCommand, sealForCapture } from './scratch'

/**
 * An attempt's result, taken by the host the same way for every model
 * (docs/agents/model-tests.md "Capture"): the reply, the named file, the diff
 * against the starting commit, the check's exit and last lines, worked and
 * wall time, tokens, helpers and compactions. The words go to files under
 * `<dataDir>/trials/<run>/<attempt>/`; the numbers to the attempt's row.
 */

/** The thread's last reply: the assistant's words after his last message, whole blocks first, streamed pieces when there are none. */
export function replyOf(rows: readonly EventRow[]): string {
  let from = 0
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i]!.event.type === 'user-text') {
      from = i + 1
      break
    }
  }
  const tail = rows.slice(from)
  const whole = tail.flatMap((r) => (r.event.type === 'assistant-text' && !r.event.delta ? [r.event.text] : []))
  if (whole.length) return whole.join('\n\n').trim()
  return tail.flatMap((r) => (r.event.type === 'assistant-text' ? [r.event.text] : [])).join('').trim()
}

/** Time the thread worked: each stretch from a `running` status to the next status that is not, waits on him and limits left out. */
export function workedOf(rows: readonly EventRow[], endedAt: number): number {
  let total = 0
  let since: number | null = null
  for (const { ts, event } of rows) {
    if (event.type !== 'status') continue
    if (event.status === 'running') since ??= ts
    else if (since !== null) {
      total += Math.max(0, ts - since)
      since = null
    }
  }
  if (since !== null) total += Math.max(0, endedAt - since)
  return total
}

export const compactionsOf = (rows: readonly EventRow[]): number => rows.filter((r) => r.event.type === 'compaction' && r.event.phase === 'done').length

/** A file the task names, read from inside the folder only: never a path that leaves it, never a link out of it. */
export function insideFile(dir: string, path: string): string | null {
  const root = resolve(dir)
  const full = resolve(root, path)
  if (full !== root && !full.startsWith(root + sep)) return null
  try {
    const st = statSync(full)
    if (!st.isFile() || st.size > MAX_KEPT) return null
    // A link inside the folder that points out of it is not the thread's file.
    const real = realpathSync(full)
    const realRoot = realpathSync(root)
    if (!real.startsWith(realRoot + sep)) return null
    return readFileSync(full, 'utf8')
  } catch {
    return null
  }
}

/** Each kept file is cut here; the judge reads words, not archives. */
export const MAX_KEPT = 8 * 1024 * 1024

const cut = (text: string): string => (text.length > MAX_KEPT ? `${text.slice(0, MAX_KEPT)}\n… cut at ${MAX_KEPT} bytes` : text)

export interface CaptureInput {
  task: TestTask
  provider: ProviderId
  /** The attempt's root thread's rows, and each helper's (for tokens). */
  rows: readonly EventRow[]
  helperRows: readonly (readonly EventRow[])[]
  /** The scratch folder, and the commit it started at (null for a task with no repo). */
  dir: string | null
  base: string | null
  /** Where the words go. */
  out: string
  startedAt: number
  endedAt: number
  stoppedItself: boolean
  /** The environment capture's git and the check run with: a trial's, with no credential (fence.ts `trialEnv`). */
  checkEnv: NodeJS.ProcessEnv
  checkTimeoutMs?: number
  /** The wall the check runs in (wall.ts `checkWall`): it runs code the model wrote. Null runs no check. */
  checkWall: readonly string[] | null
  /** The host's copy of the clone's git config (scratch.ts `makeScratch`), put back before any git runs. */
  keptConfig: string | null
  /** The object stores the host cloned it from (wall.ts `storeOf`): its alternates, put back with the config. */
  keptStore?: readonly string[]
}

export async function capture(input: CaptureInput): Promise<AttemptResult> {
  mkdirSync(input.out, { recursive: true })
  const files: AttemptResult['files'] = {}
  const keep = (name: string, text: string): string => {
    writeFileSync(join(input.out, name), cut(text))
    return name
  }
  if (input.task.result.reply) files.reply = keep('reply.md', replyOf(input.rows))
  let diff: AttemptResult['diff'] = null
  let sealed: string | null = null
  if (input.dir && input.base && existsSync(input.dir)) {
    // Git runs here only in a clone the host put back in order (scratch.ts `sealForCapture`).
    sealed = sealForCapture(input.dir, input.keptConfig, input.keptStore ?? [])
    if (input.task.result.diff && !sealed) {
      const d = await diffOf(input.dir, input.base, input.checkEnv)
      files.diff = keep('change.patch', d.patch)
      diff = { files: d.files, additions: d.additions, deletions: d.deletions, ...(d.from ? { from: d.from } : {}) }
    }
  }
  if (input.task.result.file && input.dir) {
    const text = insideFile(input.dir, input.task.result.file)
    if (text !== null) files.file = keep('file.md', text)
  }
  let check: AttemptResult['check'] = null
  if (input.task.result.check && input.dir && existsSync(input.dir)) {
    check = input.checkWall
      ? await runCommand(input.dir, input.task.result.check, input.checkEnv, input.checkTimeoutMs ?? 20 * 60_000, input.checkWall)
      : { exit: null, tail: 'not run: this computer has no sandbox for it' }
    files.check = keep('check.txt', check.tail)
  }
  if (sealed) files.diff = keep('change.patch', `no change taken: ${sealed}`)
  const tokenRows = [input.rows, ...input.helperRows].map((rows) => tokensOf([...rows], input.provider))
  const tokens = tokenRows.reduce((sum, t) => ({ input: sum.input + t.input, output: sum.output + t.output }), { input: 0, output: 0 })
  return {
    files,
    diff,
    check,
    workedMs: workedOf(input.rows, input.endedAt),
    wallMs: Math.max(0, input.endedAt - input.startedAt),
    tokens: tokens.input || tokens.output ? tokens : null,
    helpers: input.helperRows.length,
    compactions: compactionsOf(input.rows),
    stoppedItself: input.stoppedItself
  }
}

/** A kept file's words, cut at `max` bytes. Null when there is none. */
export function readKept(out: string, name: string | undefined, max = 512 * 1024): { text: string; cut: boolean } | null {
  if (!name || name.includes('/') || name.includes('\\')) return null
  try {
    const text = readFileSync(join(out, name), 'utf8')
    return text.length > max ? { text: text.slice(0, max), cut: true } : { text, cut: false }
  } catch {
    return null
  }
}
