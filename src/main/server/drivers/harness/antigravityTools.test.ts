import { afterEach, describe, expect, it } from 'vitest'
import { appMcpHttpState, disposeAppMcpHttp } from '../../appMcpHttp'
import { appToolsServer, startAppTools } from './antigravityTools'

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
})
