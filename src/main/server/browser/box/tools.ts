import { AsyncLocalStorage } from 'node:async_hooks'
import { z } from 'zod'
import { computerToolJsonSchema } from '@shared/computer/tools'
import { fencedSession } from '@shared/work/ids'
import { workText } from '@shared/work'
import { MacThreadTokens } from '../../macTools'
import type { WorkTool } from '../../work/modules'
import { browserHooks } from '../hooks'
import { BOX_TOOL_NAMES, BOX_DESCRIPTIONS, BOX_SHAPES } from '../shapes'
import type { BoxSpaces } from './spaces'
import type { BoxPages } from './pages'

type Name = typeof BOX_TOOL_NAMES[number]

// Build each schema before indexing it so the parsed union keeps browser_act's typed steps.
const inputs = {
  browser_open: z.object(BOX_SHAPES.browser_open).strict(),
  browser_read: z.object(BOX_SHAPES.browser_read).strict(),
  browser_act: z.object(BOX_SHAPES.browser_act).strict(),
  browser_pages: z.object(BOX_SHAPES.browser_pages).strict()
}

// Carry the reviewer check through Work without adding an argument a tool caller can supply.
const reviewAccess = new AsyncLocalStorage<() => boolean>()

function call(pages: BoxPages, thread: string, tool: string, args: unknown, signal?: AbortSignal): Promise<string> {
  if (!BOX_TOOL_NAMES.includes(tool as Name)) return Promise.resolve('refused: unknown browser tool')
  const parsed = inputs[tool as Name].safeParse(args)
  if (!parsed.success) return Promise.resolve('refused: check this browser tool’s arguments')
  if ('steps' in parsed.data) {
    for (const s of parsed.data.steps) {
      if ((s.do === 'fill' && !s.ref) || ((s.do === 'type' || s.do === 'fill') && s.text === undefined) ||
          (s.do === 'press' && !s.key) || (s.do === 'select' && (!s.ref || !s.values?.length)) || (s.do === 'upload' && (!s.ref || !s.paths?.length))) {
        return Promise.resolve('refused: missing step arguments')
      }
    }
  }
  return pages.call(thread, tool, parsed.data as Parameters<BoxPages['call']>[2], signal, reviewAccess.getStore())
}

/** The app bridge already transports tool schemas, text and cancellation. Its browser token cannot
 * call a computer tool. Work calls take the Work mount below, including its live narrowing checks. */
export function installBoxTools(spaces: BoxSpaces, pages: BoxPages): void {
  const tokens = new MacThreadTokens(null, 'browser')
  const meta = (id: string) => spaces.wiring.registry.get(id)
  const review = (id: string) => {
    const row = meta(id)
    if (row?.agentType !== 'reviewer') return false
    const root = meta(spaces.wiring.registry.rootSessionOf(id))
    return fencedSession(row) || (!!root && fencedSession(root))
  }
  const viaWork = (id: string) => {
    const row = meta(id)
    return !!row && (review(id) || fencedSession(row))
  }
  const workCaller = (id: string) => {
    const row = meta(id)
    if (!row || !spaces.key(id)) return null
    if (!review(id)) return row
    const root = meta(spaces.wiring.registry.rootSessionOf(id))
    if (!root || root.id === id || root.archived || root.agentType === 'reviewer' || !viaWork(root.id)) return null
    return root
  }
  const offered = (id: string) => {
    const row = workCaller(id)
    if (!row) return false
    if (!viaWork(id)) return true
    const mount = spaces.wiring.workTools?.()
    const tools = mount?.of(row)?.tools
    const has = (name: Name) => !!tools?.some((t) => t.name === name) && !mount?.refusal?.(row.id, name)
    return has('browser_open') && (!review(id) || has('browser_read'))
  }
  browserHooks.box = {
    offered, viaWork,
    tokenFor(id) {
      if (viaWork(id) || !offered(id)) throw new Error('No direct browser token for this thread.')
      return tokens.tokenFor(id)
    },
    check(id, token) {
      if (review(id)) return !!spaces.wiring.reviewCaller?.(id, token)
      return !viaWork(id) && tokens.check(id, token)
    },
    list(id) {
      if (!offered(id)) return []
      const readOnly = review(id)
      return BOX_TOOL_NAMES.filter((name) => readOnly
        ? name === 'browser_read' || name === 'browser_pages'
        : name !== 'browser_act' || meta(id)?.agentType !== 'reviewer').map((name) => ({
        name, description: readOnly && name === 'browser_pages' ? 'List the pages your root already has open.' : BOX_DESCRIPTIONS[name],
        inputSchema: computerToolJsonSchema(z.object(readOnly && name === 'browser_pages' ? {} : BOX_SHAPES[name]))
      }))
    },
    async call(id, name, args, signal) {
      const caller = workCaller(id)
      if (!caller || !offered(id) || !BOX_TOOL_NAMES.includes(name as Name)) return 'refused: browser access changed'
      if (!viaWork(id)) return call(pages, id, name, args, signal)
      if (review(id)) {
        // Validate before calling as the root. In particular, browser_pages must never carry close.
        if (name !== 'browser_read' && name !== 'browser_pages') return 'refused: a Work reviewer only reads open pages'
        const input = z.object(name === 'browser_read' ? BOX_SHAPES.browser_read : {}).strict().safeParse(args)
        if (!input.success) return 'refused: a Work reviewer only reads open pages'
        args = input.data
      }
      const invoke = () => spaces.wiring.workTools?.()?.call(caller, name, args, signal ?? new AbortController().signal)
      const stillAllowed = () => review(id) && spaces.wiring.registry.rootSessionOf(id) === caller.id && offered(id)
      const result = await (review(id) ? reviewAccess.run(stillAllowed, invoke) : invoke())
      if (!result) return 'refused: Work is unavailable'
      const text = result.content.map((p) => p.type === 'text' ? p.text : '').join('\n')
      return result.isError && !text.startsWith('refused:') ? 'refused: ' + text : text
    }
  }
  browserHooks.closeThread = (id) => pages.closeThread(id)
}

export function workBrowserTools(pages: BoxPages): WorkTool[] {
  return BOX_TOOL_NAMES.map((name) => ({
    name, input: z.object(BOX_SHAPES[name]), description: BOX_DESCRIPTIONS[name], readOnly: name === 'browser_read',
    async run(args, ctx) {
      const text = await call(pages, ctx.sessionId, name, args, ctx.signal)
      return { ...workText(text), isError: text.startsWith('refused:') }
    }
  }))
}
