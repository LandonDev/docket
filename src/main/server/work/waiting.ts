import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * What a Work tool call waits for, on its thread's row (docs/agents/work.md "What a call waits for"). Every call runs
 * inside `inToolCall`; code deep in a pillar says what holds it with `waitingOn` ("Waking the Windows VM"), and the
 * row's status line says it (the registry's tool hold) until that wait ends. A call past `LONG_CALL_MS` with nothing
 * said reads "Waiting on <what it uses> since <time>", so "is it stuck?" has an answer. Outside a call, nothing is said.
 */

export interface CallRow {
  /** the thread's row line: a line, or null to clear it */
  hold(line: string | null): void
  /** the row's line now (a computer hold may have set its own) */
  held(): string | null
}

interface Call {
  /** the generic line once the call has run long, else null */
  long: string | null
  /** the waits said now, newest last */
  waits: string[]
}

/** One thread's row: its live calls, oldest first, the line they put there last, and the line they put theirs over. */
interface Row {
  row: CallRow
  calls: Call[]
  shown: string | null
  under: string | null
}

const scope = new AsyncLocalStorage<{ call: Call; row: Row }>()
const rows = new Map<string, Row>()

/** How long a call runs before its row says what it waits on. */
export const LONG_CALL_MS = 15_000

/** What a tool uses, by its name's lead, as the row names it; plain words, never the tool's name. */
const USES: readonly [RegExp, string][] = [
  [/^windows_/, 'the Windows VM'],
  [/^box_browser_/, 'the box browser'],
  [/^browser_/, 'the browser'],
  [/^office_/, 'Office'],
  [/^(files|teams)_/, 'Files'],
  [/^msform_/, 'Microsoft Forms'],
  [/^mail_/, 'Mail'],
  [/^(sheet|sheets)_/, 'the sheet'],
  [/^doc_/, 'the document'],
  [/^(deck|slides)_/, 'the deck'],
  [/^lifeos_/, 'LifeOS']
]
export const usesOf = (tool: string): string => USES.find(([re]) => re.test(tool))?.[1] ?? 'Work'

/** The row's line when a call has run long with nothing said: what it uses, and since when ("since 3:04 PM"). */
export const longLine = (tool: string, since: string): string => `Waiting on ${usesOf(tool)} since ${since}`

/**
 * The thread's row says the newest wait of its newest call that has one, else the long line of the newest that ran
 * long. Overlapping calls share it, so one ending never clears a line another still holds. A line another hold put
 * there (a computer step waiting for the Mac) is cleared by none of them: one a Work line covered is put back when
 * the Work line ends. It is still that hold's while the Work line stands, since a computer hold that ends writes null
 * over whatever the row says.
 */
function show(r: Row): void {
  let line: string | null = null
  for (let i = r.calls.length - 1; i >= 0 && line === null; i--) line = r.calls[i]!.waits.at(-1) ?? null
  for (let i = r.calls.length - 1; i >= 0 && line === null; i--) line = r.calls[i]!.long
  if (line === r.shown) return
  if (line !== null) {
    const now = r.row.held()
    if (r.shown === null || now !== r.shown) r.under = now
    r.row.hold(line)
  } else if (r.shown !== null && r.row.held() === r.shown) r.row.hold(r.under)
  r.shown = line
}

/**
 * Runs one tool call of thread `key` with its row: what `waitingOn` says inside it shows on the row, and past `longMs`
 * with nothing said, `long()`. The row clears once no call of the thread holds a line.
 */
export async function inToolCall<T>(o: { key: string; row: CallRow; long: () => string; longMs?: number }, run: () => Promise<T>): Promise<T> {
  const r = rows.get(o.key) ?? { row: o.row, calls: [], shown: null, under: null }
  r.row = o.row
  rows.set(o.key, r)
  const call: Call = { long: null, waits: [] }
  r.calls.push(call)
  const timer = setTimeout(() => {
    call.long = o.long()
    show(r)
  }, o.longMs ?? LONG_CALL_MS)
  timer.unref?.()
  try {
    return await scope.run({ call, row: r }, run)
  } finally {
    clearTimeout(timer)
    r.calls.splice(r.calls.indexOf(call), 1)
    show(r)
    if (!r.calls.length) rows.delete(o.key)
  }
}

/**
 * Says on the calling thread's row what the call now waits for, until the returned `done`. Outside a tool call (his
 * press, a routine, a test) it says nothing and `done` does nothing.
 */
export function waitingOn(line: string): () => void {
  const at = scope.getStore()
  if (!at || !at.row.calls.includes(at.call)) return () => {}
  const { call, row } = at
  call.waits.push(line)
  show(row)
  let over = false
  return () => {
    if (over) return
    over = true
    const i = call.waits.lastIndexOf(line)
    if (i >= 0) call.waits.splice(i, 1)
    if (row.calls.includes(call)) show(row)
  }
}

/** `run` with `line` on the row while it runs. */
export async function waitingWhile<T>(line: string, run: () => Promise<T>): Promise<T> {
  const done = waitingOn(line)
  try {
    return await run()
  } finally {
    done()
  }
}
