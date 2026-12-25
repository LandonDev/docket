/** The reconnect fixture and measurements shared by the synthetic host and the runner. */
import type { AgentEvent } from '../../src/shared/events'
import type { SoakProfile } from './soakLoad'

export const RECONNECT_CUT_MS = 6_000
export const RECONNECT_WINDOW_MS = 20_000
export const RECONNECT_TIMEOUT_MS = 45_000

export const RECONNECT_PROFILE: SoakProfile = {
  children: 6,
  focused: 0,
  streamers: [1, 2],
  streams: [
    { kind: 'tool', child: 0, perSecond: 11, phase: 0 },
    { kind: 'tool', child: 1, perSecond: 11, phase: 0 },
    { kind: 'tool', child: 2, perSecond: 4, phase: 0 }
  ]
}

const source = (n: number, lines: number): string =>
  Array.from({ length: lines }, (_, i) => `export const billingRule${n}_${i} = (row: Row) => quote(row.cells[${i}] ?? '')`).join('\n')

/** Stay below the body omission threshold so each Read result and its markdown reach the window. */
type ToolRows = [
  Extract<AgentEvent, { type: 'assistant-text' }>,
  Extract<AgentEvent, { type: 'tool-call' }>,
  Extract<AgentEvent, { type: 'tool-result' }>
]

export function reconnectToolRows(key: string, n: number, rich: boolean): ToolRows {
  const callId = `${key}-read`
  const text = rich
    ? `### Export rule ${n}\n\nThe export reads \`row.cells\` and quotes empty cells.\n\n` +
      Array.from({ length: 8 }, (_, i) =>
        `#### Check ${i + 1}\n\n| Cell | Expected |\n| --- | --- |\n| Empty | Quoted |\n| Number | Unchanged |\n\n` +
        '- Keep the existing trim rule.\n- Check the blue, green, and red columns.\n\n' +
        '```ts\n' + source(n + i, 6) + '\n```\n\n'
      ).join('')
    : `Adjusted export rule ${n} to quote empty cells. **Checked** the header and the first data row.\n\n- Keep the trim rule.\n- Test the quoted column.`
  return [
    { type: 'assistant-text', text, delta: false, msgId: `${key}-text`, blockIndex: 0 },
    { type: 'tool-call', callId, name: 'Read', input: { file_path: `src/billing/rule${n}.ts` } },
    { type: 'tool-result', callId, output: source(n, rich ? 24 : 9), isError: false }
  ]
}

/**
 * Stream one markdown response, then finish it and run a Read. The
 * persisted deltas push the resume row budget without making twenty
 * unrelated markdown blocks per second during normal streaming.
 */
export function reconnectLiveRows(id: string, n: number): AgentEvent[] {
  const perMessage = 8
  const message = Math.floor(n / perMessage)
  const [text, call, result] = reconnectToolRows(`${id}-live-${message}`, message, true)
  const part = n % perMessage
  if (part === perMessage - 1) return [text, call, result]
  return Array.from({ length: 3 }, (_, i) => {
    const chunk = part * 3 + i
    const size = text.text.length / ((perMessage - 1) * 3)
    return { ...text, delta: true, text: text.text.slice(Math.floor(chunk * size), Math.floor((chunk + 1) * size)) }
  })
}

export function* reconnectHistory(id: string): Generator<AgentEvent> {
  for (let turn = 0; turn < 4_100; turn++) {
    yield { type: 'user-text', text: `Check billing export rule ${turn} and show what changed.` }
    yield* reconnectToolRows(`${id}-history-${turn}`, turn, false)
    yield { type: 'turn-complete' }
  }
  // Recent turns carry denser outputs, near the remote tail's byte budget.
  for (let turn = 0; turn < 10; turn++) {
    yield { type: 'user-text', text: `Review each of the export checks in group ${turn}.` }
    for (let i = 0; i < 12; i++) yield* reconnectToolRows(`${id}-recent-${turn}-${i}`, i, true)
    yield { type: 'turn-complete' }
  }
}

export type ReconnectPhase = 'cut' | 'relaunch'
export type Cursors = Record<string, number>
export type ReconnectTask = { at: number; ms: number }

export interface ReconnectWire {
  phase: ReconnectPhase
  start: number
  end: number
  connectedAt: number | null
  connections: number
  refusedUpgrades: number
  remote: boolean
  bytes: { events: number; pushes: number; other: number }
  socketBytes: number
  maxUnsentBytes: number
  answers: { events: number; queue: number; resets: number; gaps: number; tails: number }
  before: Cursors
  through: Cursors
  connected: Cursors
  /** The block a thread's cursor stood inside at `before`: its last row then was a streamed piece of it. */
  open: Record<string, string>
}

export function reconnectTasks(tasks: readonly ReconnectTask[], start: number, end: number) {
  const window = tasks.filter((task) => task.at >= start && task.at < end)
  return {
    tasks: window,
    stats: {
      count: window.length,
      maxMs: Math.max(0, ...window.map((task) => task.ms)),
      sumMs: window.reduce((sum, task) => sum + task.ms, 0),
      over100: window.filter((task) => task.ms > 100).length
    }
  }
}

/** A row the window holds: its seq and, for a reply's or a thought's row, its block and whether it is a streamed piece. */
export type SeenRow = { seq: number; block?: string; piece?: boolean }

/** A reply's or a thought's block, as `readWindow` (soakReconnectRun.ts) names it in the page. */
export function pieceBlock(event: AgentEvent | undefined): string | undefined {
  if (event?.type !== 'assistant-text' && event?.type !== 'thinking') return undefined
  return event.delta ? `${event.type}:${event.parentCallId ?? ''}:${event.msgId}:${event.blockIndex}` : undefined
}

/**
 * Compare the rows the window holds with what the host appended while it was away. A remote page leaves out the
 * streamed pieces a whole row replaces (PageRows, src/main/server/wire.ts), so a gap is exact only inside one block:
 * after a piece of it and before another of its rows. `seen` runs one row past `through`, so a block still open at
 * the cut closes its gap there. `open` names the block the cursor itself stood inside: the page that answers it may
 * leave out the rest of that block's pieces, with none of them after the cursor to show it. Anything else missing, repeated or out of order is not exact.
 */
export function reconnectRows(before: Cursors, through: Cursors, seen: Record<string, SeenRow[]>, open: Record<string, string> = {}) {
  let expected = 0
  let observed = 0
  let exact = true
  for (const [id, first] of Object.entries(before)) {
    const end = through[id]!
    const rows = seen[id] ?? []
    expected += end - first
    observed += rows.filter((row) => row.seq > first && row.seq <= end).length
    let last = first
    let prev: SeenRow | undefined = open[id] === undefined ? undefined : { seq: first, block: open[id], piece: true }
    for (const row of rows) {
      if (last === end) break
      const gap = row.seq > last + 1
      if (row.seq <= last || (gap && !(prev?.piece && prev.block !== undefined && prev.block === row.block))) break
      last = Math.min(row.seq, end)
      prev = row
    }
    exact &&= last === end
  }
  return { expected, observed, exact }
}
