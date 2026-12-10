import { once } from 'node:events'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocketServer, type WebSocket } from 'ws'
import { appMcpHttpState, disposeAppMcpHttp } from '../../appMcpHttp'
import { AGY_TOOL_RESULT_MAX, appToolsServer, startAppTools } from './antigravityTools'

// The endpoint's refusals and cancels are appMcpHttp.test.ts's, its answers on
// a running host app-bridge.server.test.ts's; here, a thread's entry and close.
const env = { TEMP_CODE_PORT: '1', TEMP_CODE_SESSION: 's1', TEMP_CODE_APP_TOKEN: 'tok' }
afterEach(() => disposeAppMcpHttp())

describe("an Antigravity thread's app tools", () => {
  it('the entry: loopback, the token in a header and never in the URL', () => {
    expect(appToolsServer(41234, 'tok')).toEqual({ type: 'http', name: 'app', url: 'http://127.0.0.1:41234/mcp', headers: [{ name: 'Authorization', value: 'Bearer tok' }] })
  })

  it('none where this server has no bridge', async () => {
    expect(await startAppTools('s1', null)).toBeNull()
  })

  it("add-ons as a Muse thread has them, served in this process with no child, and gone at the close", async () => {
    const tools = (await startAppTools('s1', { env: { ...env, TEMP_CODE_ADDONS: '1' } }))!
    const [{ url, headers }] = tools.servers
    const list = () => fetch(url, { method: 'POST', headers: { authorization: headers[0].value, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
    const names = ((await (await list()).json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map((t) => t.name)
    expect(names).toEqual(expect.arrayContaining(['addon_find', 'addon_call']))
    tools.close()
    tools.close()
    expect(appMcpHttpState()).toEqual({ threads: 0, serving: false, pending: 0 })
  })

  it("an app tool's long answer reaches agy cut under agy's own read cut, with a line saying how to read the rest", async () => {
    // A stand-in app whose note_decision answers 60 KB, as a long thread digest would.
    const app = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    await once(app, 'listening')
    app.on('connection', (ws: WebSocket) => ws.on('message', (data) => ws.send(JSON.stringify({ id: JSON.parse(String(data)).id, ok: true, result: 'y'.repeat(60 * 1024) }))))
    try {
      const tools = (await startAppTools('s1', { env: { ...env, TEMP_CODE_PORT: String((app.address() as { port: number }).port) } }))!
      const [{ url, headers }] = tools.servers
      const body = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'note_decision', arguments: { decision: 'x' } } })
      const answer = (await (await fetch(url, { method: 'POST', headers: { authorization: headers[0].value, 'content-type': 'application/json' }, body })).json()) as { result: { content: Array<{ text: string }> } }
      const text = answer.result.content[0].text
      expect(AGY_TOOL_RESULT_MAX).toBeLessThan(46_080)
      expect(text.indexOf('\n\n[Cut at 40 KB of 60 KB.')).toBe(AGY_TOOL_RESULT_MAX)
      tools.close()
    } finally {
      for (const ws of app.clients) ws.terminate()
      await new Promise<void>((resolve) => app.close(() => resolve()))
    }
  })
})
