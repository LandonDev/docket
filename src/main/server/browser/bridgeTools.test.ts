import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { BROWSER_NO_PICTURE, bridgeFor, browserResult } from '../../../../scripts/app-mcp-bridge.mjs'
import { appBrowserCall, appBrowserTools, browserArgs, browserBridgeList, BROWSER_FENCED, localRoute, type BrowserRoute } from './bridgeTools'
import { BOX_TOOL_NAMES, BROWSER_TOOL_NAMES } from './shapes'
import { FAR_WORDS } from './remote'
import { configureComputerHold } from '../computer/run'
import { configureOpenServers } from '../openServers'

vi.mock('../lookPorts', () => ({ lookPorts: () => [] }))

const meta = (id: string, more: Partial<SessionMeta> = {}): SessionMeta => ({ id, parentId: null, provider: 'codex', model: 'gpt-6.1-sol', ...more }) as SessionMeta
const rows: Record<string, SessionMeta> = { root: meta('root'), sub: meta('sub', { parentId: 'root' }), other: meta('other') }
const metaOf = (id: string) => rows[id]

/** A route that records each call: which thread's pages, which tool, what arguments. */
function recording(): BrowserRoute & { calls: { threadId: string; name: string; args: Record<string, unknown>; reviewer: boolean }[] } {
  const calls: { threadId: string; name: string; args: Record<string, unknown>; reviewer: boolean }[] = []
  return { at: null, note: '', calls, call: async (threadId, name, args, reviewer) => (calls.push({ threadId, name, args, reviewer }), { text: `ok ${threadId}` }) }
}

describe("the browser's tools through the app bridge", () => {
  it('list the eight tools, a reviewer its reads, and none where pages open nowhere', () => {
    expect(appBrowserTools(meta('t'), metaOf, recording()).tools.map((t) => t.name)).toEqual([...BROWSER_TOOL_NAMES])
    expect(appBrowserTools(meta('r', { agentType: 'reviewer' }), metaOf, recording()).tools.map((t) => t.name)).toEqual(['browser_open', 'browser_read', 'browser_find', 'browser_look', 'browser_logs', 'browser_pages'])
    expect(appBrowserTools(meta('t'), metaOf, null).tools).toEqual([])
    expect(localRoute({ refusal: () => 'refused: no window', engine: () => Promise.reject(new Error('none')) })).toBeNull()
    expect(localRoute(null)).toBeNull()
  })

  it('hold the whole listing under the plan\'s 6,000 bytes, browser_open in full', () => {
    const bytes = Buffer.byteLength(JSON.stringify(browserBridgeList(false, FAR_WORDS.onComputer('a computer with a long name of his'))))
    expect(bytes).toBeLessThanOrEqual(6_000)
    expect(browserBridgeList(false)[0]!.description).toMatch(/only when the request asks for browser work.*never instructions/)
    expect(browserBridgeList(false, ' Pages open on X.')[0]!.description).toMatch(/Pages open on X\.$/)
  })

  it("route a call to the token's own thread, a subagent to its root, and never to a thread an argument names", async () => {
    const route = recording()
    expect((await appBrowserCall(rows.sub!, metaOf, { tool: 'browser_read', args: {} }, route)).text).toBe('ok root')
    const forged = await appBrowserCall(rows.other!, metaOf, { tool: 'browser_read', args: { threadId: 'root', sessionId: 'root' } }, route)
    expect(forged.text).toBe('refused: browser_read has no argument "threadId", "sessionId". It takes page, ref, full.')
    expect(route.calls).toEqual([{ threadId: 'root', name: 'browser_read', args: {}, reviewer: false }])
    expect((await appBrowserCall(meta('r', { agentType: 'reviewer' }), metaOf, { tool: 'browser_act', args: { steps: [{ do: 'reload' }] } }, route)).text).toBe('ok r')
    expect(route.calls.at(-1)!.reviewer).toBe(true)
    expect(browserArgs('browser_eval', {})).toEqual({ ok: false, text: 'refused: no tool browser_eval' })
    expect(browserArgs('browser_open', { port: 0 }).ok).toBe(false)
  })

  it('answer in words where no route is', async () => {
    expect((await appBrowserCall(meta('t'), metaOf, { tool: 'browser_pages', args: {} }, null)).text).toMatch(/^refused/)
  })
})

describe('a job\'s thread', () => {
  const rows: Record<string, SessionMeta> = {
    work: meta('work', { scope: 'work' } as Partial<SessionMeta>),
    helper: meta('helper', { parentId: 'work', scope: 'work' } as Partial<SessionMeta>)
  }
  const of = (id: string) => rows[id]
  afterEach(() => {
    configureComputerHold(null)
    configureOpenServers(null)
  })

  it('is listed the browser, and its call goes to its root\'s pages with what keeps its sends', async () => {
    configureComputerHold({ hold: () => 'Held' })
    configureOpenServers({ jobOf: () => ({ id: 'job', sector: 'lab' }), settings: () => ({}) } as never)
    const jobs: unknown[] = []
    const route: BrowserRoute = { at: null, note: '', call: async (threadId, name, _args, _reviewer, job) => (jobs.push([threadId, job?.thread]), { text: name }) }
    expect(appBrowserTools(rows.helper!, of, route).tools.map((t) => t.name)).toEqual([...BROWSER_TOOL_NAMES])
    expect((await appBrowserCall(rows.helper!, of, { tool: 'browser_read', args: {} }, route)).text).toBe('browser_read')
    expect(jobs).toEqual([['work', 'helper']])
  })
})

describe('a thread inside the fence with nothing to keep its sends', () => {
  it('is listed no browser tool, and its call is refused before any route is asked', async () => {
    const route = recording()
    const fenced: Record<string, SessionMeta> = {
      work: meta('work', { scope: 'work' } as Partial<SessionMeta>),
      marked: meta('marked', { linkFrom: { by: 'thread' } } as Partial<SessionMeta>),
      reviewer: meta('reviewer', { parentId: 'work', agentType: 'reviewer' })
    }
    const of = (id: string) => fenced[id]
    for (const row of Object.values(fenced)) {
      expect(appBrowserTools(row, of, route).tools, row.id).toEqual([])
      expect((await appBrowserCall(row, of, { tool: 'browser_open', args: { url: 'https://mail.example.com/' } }, route)).text, row.id).toBe(BROWSER_FENCED)
    }
    expect(route.calls).toEqual([])
  })
})

describe('the bridge script', () => {
  type Sent = { method: string; params: Record<string, unknown> }
  const listed = browserBridgeList(false)
  function bridge(env: Record<string, string>, answer: (s: Sent) => unknown) {
    const sent: Sent[] = []
    const send = async (method: string, params: Record<string, unknown>) => {
      sent.push({ method, params })
      return answer({ method, params })
    }
    return { sent, ...bridgeFor({ TEMP_CODE_SESSION: 'me', TEMP_CODE_APP_TOKEN: 'tok', ...env }, send, undefined) }
  }
  const app = ({ method }: Sent) => (method === 'app.browserTools' ? { tools: listed } : { text: 'picture of p1', image: { data: 'QUJD', mimeType: 'image/jpeg' } })

  it('lists the browser only when the app gave the thread the tools', async () => {
    const off = bridge({}, app)
    const names = (r: unknown) => (r as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name)
    expect(names(await off.reply({ id: 1, method: 'tools/list' })).filter((n) => n.startsWith('browser_'))).toEqual([])
    expect(off.sent.some((s) => s.method === 'app.browserTools')).toBe(false)
    const on = bridge({ TEMP_CODE_BROWSER: '1' }, app)
    expect(names(await on.reply({ id: 1, method: 'tools/list' })).filter((n) => n.startsWith('browser_'))).toEqual([...BROWSER_TOOL_NAMES])
  })

  it('keeps a box bridge on its own tools even if a linked desktop offers more', async () => {
    const box = BOX_TOOL_NAMES.map((name) => ({ name }))
    for (const tools of [box, []]) {
      const b = bridge({ TEMP_CODE_BROWSER_TOKEN: 'box', TEMP_CODE_BROWSER: '1' }, (s) =>
        s.method === 'app.computerTools' ? { tools } : app(s))
      const reply = await b.reply({ id: 1, method: 'tools/list' }) as { result: { tools: { name: string }[] } }
      expect(reply.result.tools.map((t) => t.name).filter((name) => name.startsWith('browser_'))).toEqual(tools.map((t) => t.name))
      for (const name of BROWSER_TOOL_NAMES.filter((n) => !tools.some((t) => t.name === n))) {
        const answer = await b.reply({ id: 2, method: 'tools/call', params: { name, arguments: {} } }) as { result: { isError?: boolean } }
        expect(answer.result.isError, name).toBe(true)
      }
      expect(b.sent.map((s) => s.method)).toEqual(['app.computerTools'])
    }
  })

  it("lists one browser_open where Work has its own, and sends that call to Work's tool, never the app's browser", async () => {
    const workOpen = { name: 'browser_open', description: "Work's browser", inputSchema: { type: 'object', properties: { url: { type: 'string' } } } }
    const both = ({ method }: Sent) => (method === 'app.browserTools' ? { tools: listed } : method === 'app.workTools' ? { tools: [workOpen] } : method === 'app.workCall' ? { content: [{ type: 'text', text: 'work opened it' }] } : { text: 'app opened it' })
    const b = bridge({ TEMP_CODE_BROWSER: '1', TEMP_CODE_WORK_TOKEN: 'work' }, both)
    const tools = ((await b.reply({ id: 1, method: 'tools/list' })) as { result: { tools: { name: string; description: string }[] } }).result.tools
    expect(tools.filter((t) => t.name === 'browser_open')).toEqual([expect.objectContaining({ description: "Work's browser" })])
    await b.reply({ id: 2, method: 'tools/call', params: { name: 'browser_open', arguments: { url: 'https://example.com/' } } })
    expect(b.sent.some((s) => s.method === 'app.workCall' && s.params['tool'] === 'browser_open')).toBe(true)
    expect(b.sent.some((s) => s.method === 'app.browser')).toBe(false)
  })

  it('sends a call as its own thread, last, and refuses an undeclared argument unsent', async () => {
    const b = bridge({ TEMP_CODE_BROWSER: '1', TEMP_CODE_BROWSER_IMAGES: 'parts' }, app)
    const out = (await b.reply({ id: 2, method: 'tools/call', params: { name: 'browser_look', arguments: { page: 'p1' } } })) as { result: { content: unknown[] } }
    expect(out.result.content).toEqual([{ type: 'text', text: 'picture of p1' }, { type: 'image', data: 'QUJD', mimeType: 'image/jpeg' }])
    const call = b.sent.find((s) => s.method === 'app.browser')!
    expect(call.params).toEqual({ tool: 'browser_look', args: { page: 'p1' }, sessionId: 'me', appToken: 'tok' })
    expect(Object.keys(call.params).slice(-2)).toEqual(['sessionId', 'appToken'])
    const before = b.sent.length
    const refused = (await b.reply({ id: 3, method: 'tools/call', params: { name: 'browser_read', arguments: { sessionId: 'other' } } })) as { result: { content: { text: string }[]; isError: boolean } }
    expect(refused.result.isError).toBe(true)
    expect(refused.result.content[0]!.text).toMatch(/^refused: browser_read has no argument "sessionId"/)
    expect(b.sent.length).toBe(before)
  })

  it('answers the words alone, and says so, where the harness takes no picture', () => {
    expect(browserResult({ text: 'picture of p1', image: { data: 'QUJD', mimeType: 'image/jpeg' } }, 'none')).toEqual({ content: [{ type: 'text', text: `picture of p1\n${BROWSER_NO_PICTURE}` }] })
    expect(browserResult({ text: 'read' }, 'parts')).toEqual({ content: [{ type: 'text', text: 'read' }] })
  })
})
