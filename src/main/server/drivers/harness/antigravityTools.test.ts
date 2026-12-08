import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { describe, expect, it } from 'vitest'
import { appToolsServer, startAppTools } from './antigravityTools'

// The bridge's answers on a running host are app-bridge.server.test.ts's;
// here, how a thread's bridge starts, fails and ends.
const bridgePath = join(process.cwd(), 'scripts', 'app-mcp-bridge.mjs')
const env = { TEMP_CODE_PORT: '1', TEMP_CODE_SESSION: 's1', TEMP_CODE_APP_TOKEN: 'tok' }

describe("an Antigravity thread's app tools", () => {
  it('the entry: loopback, the token in a header and never in the URL', () => {
    expect(appToolsServer(41234, 'tok')).toEqual({ type: 'http', name: 'app', url: 'http://127.0.0.1:41234/mcp', headers: [{ name: 'Authorization', value: 'Bearer tok' }] })
  })

  it('none where this server has no bridge', async () => {
    expect(await startAppTools('s1', null)).toBeNull()
  })

  it("a bridge that dies before its port fails the start in words that carry no token", async () => {
    const failed = startAppTools('s1', { command: process.execPath, args: ['-e', 'process.exit(4)'], env })
    await expect(failed).rejects.toThrow("the app's tools for Antigravity did not start: it exited (4)")
    await expect(failed).rejects.not.toThrow(/tok/)
  })

  it('a bridge that never says its port is ended at the wait', async () => {
    await expect(startAppTools('s1', { command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], env }, 200)).rejects.toThrow('no port in 0.2 s')
  })

  it('the bridge ends with its stdin: a server that dies takes it along', async () => {
    const child = spawn(process.execPath, [bridgePath], { env: { ...env, TEMP_CODE_MCP_HTTP: '1' }, stdio: ['pipe', 'pipe', 'pipe'] })
    const [line] = (await once(createInterface({ input: child.stdout }), 'line')) as [string]
    expect(line).toMatch(/^listening \d+$/)
    child.stdin.end()
    expect((await once(child, 'exit'))[0]).toBe(0)
  })

  it("add-ons as a Muse thread has them: addon_find and addon_call where the thread's scope holds one", async () => {
    const tools = await startAppTools('s1', { command: process.execPath, args: [bridgePath], env: { ...env, TEMP_CODE_ADDONS: '1' } })
    try {
      const [{ url, headers }] = tools!.servers
      const res = await fetch(url, { method: 'POST', headers: { authorization: headers[0].value, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
      const names = ((await res.json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map((t) => t.name)
      expect(names).toEqual(expect.arrayContaining(['addon_find', 'addon_call']))
    } finally {
      tools?.close()
    }
  })
})
