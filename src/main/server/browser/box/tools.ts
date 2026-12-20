import { z } from 'zod'
import { computerToolJsonSchema } from '@shared/computer/tools'
import { projectThread } from '@shared/work/ids'
import { workText } from '@shared/work'
import { MacThreadTokens } from '../../macTools'
import type { WorkTool } from '../../work/modules'
import { browserHooks } from '../hooks'
import { BROWSER_TOOL_NAMES, BOX_DESCRIPTIONS, BOX_SHAPES } from '../shapes'
import type { BoxSpaces } from './spaces'
import type { BoxPages } from './pages'

type Name = typeof BROWSER_TOOL_NAMES[number]

function call(pages: BoxPages, thread: string, tool: string, args: unknown, signal?: AbortSignal): Promise<string> {
  if (!BROWSER_TOOL_NAMES.includes(tool as Name)) return Promise.resolve('refused: unknown browser tool')
  const parsed = z.object(BOX_SHAPES[tool as Name]).strict().safeParse(args)
  if (!parsed.success) return Promise.resolve('refused: check this browser tool’s arguments')
  if ('steps' in parsed.data && Array.isArray(parsed.data.steps)) {
    for (const s of parsed.data.steps) {
      if ((s.do === 'fill' && !s.ref) || ((s.do === 'type' || s.do === 'fill') && s.text === undefined) ||
          (s.do === 'press' && !s.key) || (s.do === 'select' && (!s.ref || !s.values?.length))) {
        return Promise.resolve('refused: missing step arguments')
      }
    }
  }
  return pages.call(thread, tool, parsed.data as Parameters<BoxPages['call']>[2], signal)
}

/** The app bridge already transports tool schemas, text and cancellation. Its browser token cannot
 * call a computer tool. Work calls take the Work mount below, including its live narrowing checks. */
export function installBoxTools(spaces: BoxSpaces, pages: BoxPages): void {
  const tokens = new MacThreadTokens(null, 'browser')
  const meta = (id: string) => spaces.wiring.registry.get(id)
  const viaWork = (id: string) => {
    const row = meta(id)
    return !!row && row.agentType !== 'reviewer' && (row.scope === 'work' || projectThread(row))
  }
  const offered = (id: string) => {
    const row = meta(id)
    if (!row || row.archived) return false
    return !viaWork(id) || !!spaces.wiring.workTools?.()?.of(row)?.tools.some((t) => t.name === 'browser_open')
  }
  browserHooks.box = {
    offered, viaWork,
    tokenFor: (id) => tokens.tokenFor(id),
    check: (id, token) => tokens.check(id, token),
    list: (id) => BROWSER_TOOL_NAMES.filter((name) => name !== 'browser_act' || meta(id)?.agentType !== 'reviewer').map((name) => ({
      name, description: BOX_DESCRIPTIONS[name], inputSchema: computerToolJsonSchema(z.object(BOX_SHAPES[name]))
    })),
    async call(id, name, args, signal) {
      if (!offered(id) || !BROWSER_TOOL_NAMES.includes(name as Name)) return 'refused: browser access changed'
      if (!viaWork(id)) return call(pages, id, name, args, signal)
      const result = await spaces.wiring.workTools?.()?.call(meta(id)!, name, args, signal ?? new AbortController().signal)
      if (!result) return 'refused: Work is unavailable'
      const text = result.content.map((p) => p.type === 'text' ? p.text : '').join('\n')
      return result.isError && !text.startsWith('refused:') ? 'refused: ' + text : text
    }
  }
  browserHooks.closeThread = (id) => pages.closeThread(id)
}

export function workBrowserTools(pages: BoxPages): WorkTool[] {
  return BROWSER_TOOL_NAMES.map((name) => ({
    name, input: z.object(BOX_SHAPES[name]), description: BOX_DESCRIPTIONS[name], readOnly: name === 'browser_read',
    async run(args, ctx) {
      const text = await call(pages, ctx.sessionId, name, args, ctx.signal)
      return { ...workText(text), isError: text.startsWith('refused:') }
    }
  }))
}
