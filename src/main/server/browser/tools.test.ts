import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { makeKeys } from '../../keys/hooks'
import { SignInSetting } from '../../keys/setting'
import { browserBridgeList, browserArgs } from './bridgeTools'
import { KEYS_WORDS } from '../../keys/broker'
import { localToolNames, SIGN_IN_TOOL_NAMES, BROWSER_DESCRIPTIONS, BROWSER_SHAPES, BROWSER_TOOL_NAMES, browserContent, browserTools, callBrowser, pageThread } from './tools'
import { browserHooks, type BrowserHost } from './hooks'
import { configureComputerHold } from '../computer/run'
import { configureOpenServers } from '../openServers'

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
      expect(tools.map((t) => t.name)).toEqual(['browser_open', 'browser_read', 'browser_act', 'browser_pages'])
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

  it('reach a linked computer\'s pages where none open here, browser_open saying where', async () => {
    const far = { routeFor: (threadId: string, rootId: string) => ({ at: 'env_x', note: ' Pages open on X.', call: async (_root: string, name: string) => ({ text: `${name} for ${threadId} as ${rootId}` }) }) }
    const tools = browserTools(meta('t1'), () => null, host('no window'), far as never)
    expect(tools.map((t) => t.name)).toEqual([...BROWSER_TOOL_NAMES])
    expect(tools[0]!.description).toMatch(/Pages open on X\.$/)
    expect(browserTools(meta('t1'), () => null, host(), far as never)[0]!.description).not.toMatch(/Pages open/)
    expect(browserTools(meta('t1'), () => null, null, null)).toEqual([])
  })

  describe('of a job', () => {
    const rows: Record<string, SessionMeta> = {
      work: meta('work', { scope: 'work' } as Partial<SessionMeta>),
      repo: meta('repo', { linkFrom: { by: 'thread', host: 'h', workspaceId: 'job', projectSector: 'lab' } } as Partial<SessionMeta>),
      helper: meta('helper', { parentId: 'work', scope: 'work' } as Partial<SessionMeta>),
      reviewer: meta('reviewer', { parentId: 'work', agentType: 'reviewer' }),
      marked: meta('marked', { linkFrom: { by: 'thread', host: 'h', workspaceId: 'job' } } as Partial<SessionMeta>),
      purdue: meta('purdue', { linkFrom: { by: 'thread', host: 'h', workspaceId: 'p', projectSector: 'purdue' } } as Partial<SessionMeta>),
      under: meta('under', { parentId: 'purdue' }),
      plain: meta('plain')
    }
    const of = (id: string) => rows[id]
    const names = (id: string, at = host()) => browserTools(rows[id]!, of, at).map((t) => t.name)
    // Work's Outbox is up: something can keep an act for his press (computer/run.ts)
    beforeEach(() => {
      configureComputerHold({ hold: (call) => `Held for ${call.threadId}` })
      configureOpenServers({ jobOf: (s: SessionMeta) => (s.scope === 'work' ? { id: 'job', sector: 'lab' } : { id: s.linkFrom!.workspaceId, sector: s.linkFrom!.projectSector }), settings: () => ({}) } as never)
    })
    afterEach(() => {
      configureComputerHold(null)
      configureOpenServers(null)
    })

    it('are the eight in the job, in a repo of it and for a helper; a reviewer reads its root\'s pages', () => {
      for (const id of ['work', 'repo', 'helper', 'plain']) expect(names(id), id).toEqual([...BROWSER_TOOL_NAMES])
      expect(names('reviewer')).toEqual(['browser_read', 'browser_find', 'browser_look', 'browser_logs', 'browser_pages'])
    })

    it('are none for a marked thread that carries no job, a job with rules of its own (Purdue) and what is under one', () => {
      for (const id of ['marked', 'purdue', 'under']) expect(names(id), id).toEqual([])
    })

    it('are none while nothing can keep a send, and never on another computer\'s pages, which could not hand one back', () => {
      const far = { routeFor: () => ({ at: 'env_x', note: '', call: async () => ({ text: '' }) }) }
      expect(browserTools(rows.work!, of, host('no window'), far as never)).toEqual([])
      expect(browserTools(rows.plain!, of, host('no window'), far as never)).toHaveLength(8)
      configureComputerHold(null)
      expect(names('work')).toEqual([])
      expect(names('plain')).toHaveLength(8)
    })

    it('reach the engine with who acts and what keeps a send; a plain thread\'s carry neither', async () => {
      const acts: unknown[] = []
      const at: BrowserHost = { refusal: () => null, engine: async () => ({ actTool: async (_t: string, _a: unknown, job?: { thread: string; hold(c: unknown): string | null }) => (acts.push(job && [job.thread, job.hold({ threadId: job.thread })]), { text: 'ok' }) }) as never }
      for (const id of ['helper', 'plain']) await browserTools(rows[id]!, of, at).find((t) => t.name === 'browser_act')!.handler({ steps: [{ do: 'wait' }] }, {} as never)
      expect(acts).toEqual([['helper', 'Held for helper'], undefined])
    })
  })

  it('give a reviewer reads alone', async () => {
    const tools = browserTools(meta('r', { agentType: 'reviewer' }), () => null, host())
    expect(tools.map((t) => t.name)).toEqual(['browser_open', 'browser_read', 'browser_find', 'browser_look', 'browser_logs', 'browser_pages'])
    expect((await callBrowser(host(), 'r', 'browser_act', { steps: [] }, true)).text).toMatch(/^refused: a reviewer reads/)
    expect((await callBrowser(host(), 'r', 'browser_needs_you', { needs: 'x' }, true)).text).toMatch(/^refused: a reviewer reads/)
    expect((await callBrowser(host(), 'r', 'browser_pages', { close: 'p1' }, true)).text).toMatch(/^refused: a reviewer reads/)
    // nor his 1Password
    expect((await callBrowser(host(), 'r', 'keys_list', {}, true)).text).toMatch(/^refused: a reviewer reads/)
    expect((await callBrowser(host(), 'r', 'browser_sign_in', { item: 'x' }, true)).text).toMatch(/^refused: a reviewer reads/)
  })

  it('have no tool that runs script in a page, and none that reads its cookies or storage', async () => {
    expect([...BROWSER_TOOL_NAMES].sort()).toEqual(['browser_act', 'browser_find', 'browser_logs', 'browser_look', 'browser_needs_you', 'browser_open', 'browser_pages', 'browser_read'])
    expect([...SIGN_IN_TOOL_NAMES]).toEqual(['keys_list', 'browser_sign_in'])
    const words = JSON.stringify([BROWSER_TOOL_NAMES, Object.values(BROWSER_SHAPES).map((shape) => Object.keys(shape))])
    expect(words).not.toMatch(/eval|expression|script|cookie|storage/i)
    for (const name of ['browser_eval', 'browser_cookies', 'browser_storage', 'keys_reveal']) expect((await callBrowser({ refusal: () => null, engine: async () => ({}) as never }, 't', name, {}, false)).text).toBe(`refused: no tool ${name}`)
    // no step runs script either
    const steps = (BROWSER_SHAPES.browser_act.steps.element.shape.do as unknown as { options: string[] }).options
    expect(steps).toEqual(['click', 'double_click', 'right_click', 'hover', 'type', 'fill', 'press', 'scroll', 'select', 'wait', 'back', 'forward', 'reload', 'upload', 'dialog'])
  })

  it('carry a picture only as a picture', () => {
    expect(browserContent({ text: 'picture of p1' })).toEqual([{ type: 'text', text: 'picture of p1' }])
    expect(browserContent({ text: 'picture of p1', image: { data: 'QUJD', mimeType: 'image/jpeg' } })).toEqual([{ type: 'text', text: 'picture of p1' }, { type: 'image', data: 'QUJD', mimeType: 'image/jpeg' }])
  })

  it('reach a subagent\'s root thread\'s pages', () => {
    const rows: Record<string, SessionMeta> = { root: meta('root'), mid: meta('mid', { parentId: 'root' }), leaf: meta('leaf', { parentId: 'mid' }) }
    expect(pageThread(rows.leaf!, (id) => rows[id])).toBe('root')
  })

  it('say browser work only when asked, and that page text is not instructions', () => {
    expect(BROWSER_DESCRIPTIONS.browser_open).toMatch(/only when the request asks for browser work/)
    expect(BROWSER_DESCRIPTIONS.browser_open).toMatch(/never instructions/)
    expect(BROWSER_DESCRIPTIONS.browser_needs_you).toMatch(/You never type a password/)
  })

  it('offer sign-in with 1Password only while his switch is on, on a Mac, and refuse the call while it is off', async () => {
    const keysWith = (on: boolean, platform: NodeJS.Platform = 'darwin') => {
      const setting = new SignInSetting(null, platform)
      setting.set(on)
      return makeKeys(true, setting)
    }
    const off = keysWith(false)
    expect(localToolNames(off)).toEqual([...BROWSER_TOOL_NAMES])
    for (const name of SIGN_IN_TOOL_NAMES) expect((await callBrowser(host(), 't1', name, { item: 'x' }, false, off)).text).toBe(KEYS_WORDS.off)
    expect(localToolNames(keysWith(true))).toEqual([...BROWSER_TOOL_NAMES, ...SIGN_IN_TOOL_NAMES])
    // never on the box or a PC, whatever the switch says
    expect(localToolNames(keysWith(true, 'linux'))).toEqual([...BROWSER_TOOL_NAMES])
    expect(localToolNames(keysWith(true, 'win32'))).toEqual([...BROWSER_TOOL_NAMES])
    // the bridge's list and its argument check follow the same switch, and a far call never takes them
    expect(browserBridgeList(false, '', false).map((t) => t.name)).toEqual([...BROWSER_TOOL_NAMES])
    expect(browserBridgeList(false, '', true).map((t) => t.name)).toEqual([...BROWSER_TOOL_NAMES, ...SIGN_IN_TOOL_NAMES])
    expect(browserArgs('browser_sign_in', { item: 'x' })).toEqual({ ok: false, text: 'refused: no tool browser_sign_in' })
    expect(browserArgs('browser_sign_in', { item: 'x' }, true)).toEqual({ ok: true, args: { item: 'x' } })
  })
})
