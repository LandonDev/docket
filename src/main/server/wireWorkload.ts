import type { AgentEvent, SessionMeta, ToolPreview } from '@shared/events'
import { BODY_OMIT_BYTES, KIB } from '@shared/wireBudgets'

/**
 * The seeded synthetic workload behind wire.perf.test.ts and
 * scripts/seed-wire.ts: a busy thread whose rows carry large tool outputs,
 * diffs, file reads, writes and html renders in the proportions the prod
 * snapshot showed on 2026-10-19, a fleet of subagents, and a shell of
 * thousands of threads. Deterministic for a seed, so numbers hold run to run.
 */

export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const WORDS =
  'the renderer folds rows into blocks while the server keeps the log and ships what the client asked for budget bytes seq tail page cursor frame deflate body omit fetch expand store diff output shell'.split(
    ' '
  )

export function words(r: () => number, n: number): string {
  const out: string[] = []
  for (let i = 0; i < n; i++) out.push(WORDS[Math.floor(r() * WORDS.length)])
  return out.join(' ')
}

/** About `bytes` of text in lines of 40 to 100 characters. */
export function body(r: () => number, bytes: number): string {
  const lines: string[] = []
  let size = 0
  while (size < bytes) {
    const line = words(r, 6 + Math.floor(r() * 10))
    lines.push(line)
    size += line.length + 1
  }
  return lines.join('\n')
}

/** Log-uniform between lo and hi bytes. */
export function logUniform(r: () => number, lo: number, hi: number): number {
  return Math.round(Math.exp(Math.log(lo) + r() * (Math.log(hi) - Math.log(lo))))
}

/** The size of a tool output: 60% small, 25% medium, 15% large (2 KiB to
 *  200 KiB), the shape the prod snapshot showed on 2026-10-19. */
export function outputBytes(r: () => number): number {
  const p = r()
  if (p < 0.6) return Math.floor(r() * 400)
  if (p < 0.85) return 400 + Math.floor(r() * 1600)
  return logUniform(r, BODY_OMIT_BYTES, 200 * KIB)
}

export function diffLines(r: () => number, n: number): NonNullable<ToolPreview['lines']> {
  return Array.from({ length: n }, (_, i) => ({
    number: i + 1,
    kind: r() < 0.5 ? ('add' as const) : r() < 0.3 ? ('del' as const) : ('context' as const),
    text: words(r, 4 + Math.floor(r() * 8))
  }))
}

export const meta = (id: string, patch: Partial<SessionMeta>): SessionMeta => ({
  id,
  parentId: null,
  projectId: 'p1',
  workspaceId: 'w1',
  threadType: 'implementation',
  planPath: null,
  provider: 'claude',
  model: 'claude-opus-5-5',
  reasoning: 'high',
  agentType: 'implementer',
  title: id,
  cwd: '/Users/someone/IdeaProjects/project',
  status: 'idle',
  pinned: false,
  archived: false,
  fast: false,
  ultrafast: false,
  context1m: true,
  busySince: null,
  pausedAt: null,
  frozenActiveElapsed: null,
  threadRules: null,
  permission: 'edits',
  nativeId: null,
  createdAt: 1,
  updatedAt: 1,
  ...patch
})

/** The busy thread: `count` rows of prompts, thinking, assistant text and
 *  tool calls with outputs, diffs, file reads, writes and one html render
 *  per hundred rows. */
export function busyRows(r: () => number, count: number): AgentEvent[] {
  const out: AgentEvent[] = []
  let call = 0
  let turn = 0
  while (out.length < count) {
    out.push({ type: 'user-text', text: words(r, 20 + Math.floor(r() * 40)) })
    const msg = `m${turn++}`
    for (let i = 0; i < 6; i++) out.push({ type: 'thinking', text: words(r, 8), delta: true, msgId: msg, blockIndex: 0 })
    out.push({ type: 'thinking', text: words(r, 48), delta: false, msgId: msg, blockIndex: 0 })
    const tools = 10 + Math.floor(r() * 30)
    for (let t = 0; t < tools && out.length < count - 4; t++) {
      const id = `c${call++}`
      const p = r()
      if (p < 0.45) {
        out.push({ type: 'tool-call', callId: id, name: 'Bash', input: { command: words(r, 6), description: words(r, 4) } })
        out.push({ type: 'tool-result', callId: id, output: body(r, outputBytes(r)), isError: r() < 0.05 })
      } else if (p < 0.65) {
        out.push({ type: 'tool-call', callId: id, name: 'Read', input: { file_path: `/src/${words(r, 1)}.ts` } })
        out.push({ type: 'tool-result', callId: id, output: body(r, logUniform(r, 1 * KIB, 60 * KIB)), isError: false })
      } else if (p < 0.85) {
        const lines = 2 + Math.floor(r() * 120)
        const oldText = body(r, lines * 30)
        const newText = body(r, lines * 34)
        out.push({
          type: 'tool-call',
          callId: id,
          name: 'Edit',
          input: { file_path: `/src/${words(r, 1)}.tsx`, old_string: oldText, new_string: newText },
          preview: { kind: 'write', path: `/src/x.tsx`, additions: lines, deletions: lines, lines: diffLines(r, 2 * lines) }
        })
        out.push({ type: 'tool-result', callId: id, output: 'ok', isError: false })
      } else if (p < 0.97) {
        out.push({
          type: 'tool-call',
          callId: id,
          name: 'Write',
          input: { file_path: `/src/${words(r, 1)}.ts`, content: body(r, logUniform(r, 500, 40 * KIB)) }
        })
        out.push({ type: 'tool-result', callId: id, output: 'written', isError: false })
      } else {
        out.push({
          type: 'tool-call',
          callId: id,
          name: 'mcp__app__html_render',
          input: { title: words(r, 3), height: 600, html: `<!doctype html><style>${body(r, 4 * KIB)}</style><body>${body(r, 16 * KIB)}</body>` }
        })
        out.push({ type: 'tool-result', callId: id, output: JSON.stringify({ htmlRender: { sessionId: 's', pageId: id }, message: 'shown' }), isError: false })
      }
      for (let i = 0; i < 4; i++) out.push({ type: 'assistant-text', text: words(r, 6), delta: true, msgId: `${msg}.${t}`, blockIndex: 1 })
      out.push({ type: 'assistant-text', text: words(r, 24), delta: false, msgId: `${msg}.${t}`, blockIndex: 1 })
    }
    out.push({ type: 'turn-complete', costUsd: 0.5, inputTokens: 100_000, outputTokens: 4_000 })
  }
  return out.slice(0, count)
}

/**
 * A streamed thread as the drivers write it: every thought and reply arrives as `delta: true` pieces, about
 * `pieces` a thought and a quarter of that a reply, and ends in one whole row that holds all of its text. Claude
 * Code writes a message's whole rows together once all its blocks have streamed, Codex each block's as it ends;
 * both are here. On the box's log of 2026-12-10, 68% of the newest 200,000 rows were such pieces. Mixed in are what
 * a page has to get right: a first piece with no text, a block cut off before its whole row, subagents' nested
 * pieces under the same message ids, two of them streaming at once, and text with no message id.
 */
export function streamedRows(r: () => number, count: number, pieces = 40): AgentEvent[] {
  const out: AgentEvent[] = []
  let call = 0
  let msg = 0
  const around = (n: number): number => Math.max(1, Math.round(n * (0.5 + r())))
  /** One block's pieces, and its whole row, or none for the one block in twenty a stop or a dead harness cut off. */
  const stream = (type: 'thinking' | 'assistant-text', msgId: string, blockIndex: number, n: number, parentCallId?: string): AgentEvent[][] => {
    const under = parentCallId ? { parentCallId } : {}
    // Most pieces are a few words; one in twenty is a paragraph the provider sent in one go.
    const parts = Array.from({ length: n }, (_, i) => (i === 0 && r() < 0.2 ? '' : `${words(r, r() < 0.05 ? 30 + Math.floor(r() * 50) : 1 + Math.floor(r() * 4))} `))
    const whole: AgentEvent[] = r() < 0.05 ? [] : [{ type, text: parts.join(''), delta: false, msgId, blockIndex, ...under }]
    return [parts.map((text): AgentEvent => ({ type, text, delta: true, msgId, blockIndex, ...under })), whole]
  }
  /** One message: a thought, then a reply. */
  const message = (msgId: string, scale: number, parentCallId?: string): AgentEvent[] => {
    const [thinking, thought] = stream('thinking', msgId, 0, around(pieces * scale), parentCallId)
    const [text, reply] = stream('assistant-text', msgId, 1, around((pieces * scale) / 4), parentCallId)
    return r() < 0.5 ? [...thinking, ...text, ...thought, ...reply] : [...thinking, ...thought, ...text, ...reply]
  }
  /** Two streams running at once, each in its own order. */
  const mixed = (a: AgentEvent[], b: AgentEvent[]): AgentEvent[] => {
    const rows: AgentEvent[] = []
    for (let i = 0, j = 0; i < a.length || j < b.length; ) rows.push(j >= b.length || (i < a.length && r() < 0.5) ? a[i++] : b[j++])
    return rows
  }
  const task = (callId: string): AgentEvent => ({ type: 'tool-call', callId, name: 'Task', input: { description: words(r, 4), prompt: words(r, 30) } })
  const told = (callId: string): AgentEvent => ({ type: 'tool-result', callId, output: words(r, 40), isError: false })
  while (out.length < count) {
    out.push({ type: 'user-text', text: words(r, 20 + Math.floor(r() * 40)) })
    const steps = 2 + Math.floor(r() * 6)
    for (let s = 0; s < steps && out.length < count; s++) {
      const id = `msg_${msg++}`
      out.push(...message(id, 1))
      const tools = Math.floor(r() * 4)
      for (let t = 0; t < tools; t++) {
        const callId = `call_${call++}`
        if (r() < 0.1) {
          // Subagents' own thoughts and replies, nested under their calls: one keyed as its parent's are, or two at
          // once with their rows mixed, the second under a message id of its own.
          const other = r() < 0.5 ? `call_${call++}` : null
          out.push(task(callId), ...(other ? [task(other)] : []))
          out.push(...(other ? mixed(message(id, 0.5, callId), message(`${id}_sub`, 0.5, other)) : message(id, 0.5, callId)))
          out.push(told(callId), ...(other ? [told(other)] : []))
        } else {
          out.push({ type: 'tool-call', callId, name: 'Bash', input: { command: words(r, 6), description: words(r, 4) } })
          out.push({ type: 'tool-result', callId, output: body(r, outputBytes(r)), isError: r() < 0.05 })
        }
      }
      // A provider that names no message: nothing ties these pieces to a whole row.
      if (r() < 0.05) for (let i = 0; i < 3; i++) out.push({ type: 'assistant-text', text: `${words(r, 3)} `, delta: true })
    }
    out.push({ type: 'turn-complete', costUsd: 0.5, inputTokens: 100_000, outputTokens: 4_000 })
  }
  return out.slice(0, count)
}
