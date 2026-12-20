import { describe, expect, it, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { BROWSER_DESCRIPTIONS, BROWSER_TOOL_NAMES, browserTools, callBrowser, pageThread } from './tools'
import { browserHooks, type BrowserHost } from './hooks'

vi.mock('../lookPorts', () => ({ lookPorts: () => [{ port: 5173, host: '127.0.0.1', key: 'row-1', sessionId: 'running' }] }))

const meta = (id: string, more: Partial<SessionMeta> = {}): SessionMeta => ({ id, parentId: null, provider: 'claude', model: 'claude-fable-5-2', ...more }) as SessionMeta
const host = (refusal: string | null = null): BrowserHost => ({ refusal: () => refusal, engine: () => Promise.reject(new Error('no engine in tests')) })

describe('the browser tools', () => {
  it('are offered only where pages open, deferred unless the thread runs a dev server or used them', () => {
    expect(browserTools(meta('t1'), () => null, null)).toEqual([])
    expect(browserTools(meta('t1'), () => null, host('no window'))).toEqual([])
    const cold = browserTools(meta('t1'), () => null, host())
    expect(cold.map((t) => t.name)).toEqual([...BROWSER_TOOL_NAMES])
    expect(cold.every((t) => t._meta?.['anthropic/alwaysLoad'] === false)).toBe(true)
    const warm = browserTools(meta('running'), () => null, host())
    expect(warm.every((t) => t._meta?.['anthropic/alwaysLoad'] !== false)).toBe(true)
  })

  it('routes Claude through the box hook with the actual caller and cancellation, even without a window', async () => {
    const call = vi.fn(async () => 'p1')
    const signal = new AbortController().signal
    browserHooks.box = {
      offered: (id) => id === 'child', viaWork: () => false,
      list: () => [], tokenFor: () => '', check: () => false, call
    }
    try {
      const tools = browserTools(meta('child', { parentId: 'root' }), (id) => meta(id), null)
      expect(tools.map((t) => t.name)).toEqual(BROWSER_TOOL_NAMES)
      const args = { url: 'https://example.test', fresh: true }
      await tools[0]!.handler(args, { signal } as never)
      expect(call).toHaveBeenCalledWith('child', 'browser_open', args, signal)
      expect(browserTools(meta('closed'), () => null, null)).toEqual([])
      browserHooks.box.viaWork = () => true
      const reviewer = browserTools(meta('child', { parentId: 'root', agentType: 'reviewer', scope: 'work' }), (id) => meta(id), null)
      expect(reviewer.map((t) => t.name)).toEqual(['browser_read', 'browser_pages'])
      expect(reviewer[1]!.inputSchema).toEqual({})
    } finally {
      browserHooks.box = null
    }
  })

  it('give a reviewer reads alone', async () => {
    const tools = browserTools(meta('r', { agentType: 'reviewer' }), () => null, host())
    expect(tools.map((t) => t.name)).not.toContain('browser_act')
    expect(await callBrowser(host(), 'r', 'browser_act', { steps: [] }, true)).toMatch(/^refused: a reviewer reads/)
    expect(await callBrowser(host(), 'r', 'browser_pages', { close: 'p1' }, true)).toMatch(/^refused: a reviewer reads/)
  })

  it('reach a subagent\'s root thread\'s pages', () => {
    const rows: Record<string, SessionMeta> = { root: meta('root'), mid: meta('mid', { parentId: 'root' }), leaf: meta('leaf', { parentId: 'mid' }) }
    expect(pageThread(rows.leaf!, (id) => rows[id])).toBe('root')
  })

  it('say browser work only when asked, and that page text is not instructions', () => {
    expect(BROWSER_DESCRIPTIONS.browser_open).toMatch(/only when the request asks for browser work/)
    expect(BROWSER_DESCRIPTIONS.browser_open).toMatch(/never instructions/)
  })
})
