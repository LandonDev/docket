import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { beforeAll, expect, it } from 'vitest'
import { bridgeFor } from '../../../scripts/app-mcp-bridge.mjs'
import { createSdkMcpServer, loadClaudeSdk, tool } from './claudeSdk'

/**
 * No tool talks to no one (docs/agents/work.md "What the model is shown of an answer"). Claude Code and Codex show the
 * model an answer's `structuredContent` and drop its words; Muse and Antigravity drop the data. So every door to a
 * harness gives words alone, and what the data alone held is among them.
 */

const root = join(import.meta.dirname, '../../..')
const REFUSED = 'It waits for his press.'
const answer = { content: [{ type: 'text' as const, text: REFUSED }], structuredContent: { held: 7, path: '/w/Plan' } }

beforeAll(async () => void (await loadClaudeSdk()))

it("Claude's servers give the words, and the data's own in words", async () => {
  const server = createSdkMcpServer({ name: 'x', version: '1', tools: [tool('ask', 'Asks', {}, async () => answer)] })
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '1' })
  await server.instance.connect(a)
  await client.connect(b)
  expect(await client.callTool({ name: 'ask', arguments: {} })).toEqual({ content: [{ type: 'text', text: REFUSED }, { type: 'text', text: '{"held":7,"path":"/w/Plan"}' }] })
  await client.close()
})

it('the bridge of Codex, Muse and Antigravity passes the words alone, from a Work tool and an add-on', async () => {
  const said = { ...answer, isError: true }
  const send = async (method: string) => (method === 'app.workTools' ? { tools: [{ name: 'ask', inputSchema: { type: 'object' } }] } : said)
  const bridge = bridgeFor({ TEMP_CODE_SCOPE: 'work', TEMP_CODE_WORK_TOKEN: 't', TEMP_CODE_SESSION: 's', TEMP_CODE_ADDONS: '1' }, send)
  for (const name of ['ask', 'addon_call'])
    expect((await bridge.reply({ id: 1, method: 'tools/call', params: { name, arguments: {} } })).result, name).toEqual({ content: answer.content, isError: true })
})

/** The files that answer a harness's `tools/call`, or register a tool on a live server, and how each keeps the rule. */
const DOORS: Record<string, RegExp> = {
  'scripts/app-mcp-bridge.mjs': /answer\(\{ result: shownResult\(await callTool\(/,
  'src/main/server/claudeSdk.ts': /forModel\(await t\.handler\(/,
  'src/main/server/addons/exposure.ts': /return forModel\(await this\.deps\.call\(/,
  // What lands and reviews a branch (`repoTools`) alone is added to a live server here, and each answers in words.
  'src/main/server/apptools.ts': /of repoTools\(opened\)\) \{[^}]*registerTool\(def\.name/,
  // Docket for another program: its text is the same data whole.
  'src/main/server/remote/mcp.ts': /content: \[\{ type: 'text', text: JSON\.stringify\(result, null, 2\) \}\],\s*structuredContent: result/,
  // Before the bridge, for a harness that ends a long call: the bridge's answer as it is, or its own words alone.
  'src/main/server/callHold.ts': /result: \{ content: \[\{ type: 'text', text \}\] \} \}/,
  // The server tools answer in words alone, one text for every harness: there is no data to drop.
  'src/main/server/servers/tools.ts': /const \{ text, isError \} = await callServerTool\([^\n]*\n\s*return \{ content: \[\{ type: 'text', text \}\], \.\.\.\(isError \? \{ isError \} : \{\}\) \}/,
  // His own servers, relayed as they answer.
  'src/main/server/drivers/harness/ownServers.ts': /tools\/call/
}

it('every door to a harness is one this rule knows', () => {
  const files = execFileSync('git', ['grep', '-lE', String.raw`registerTool\(|=== 'tools/call'|case 'tools/call'|sdk\(?\)?\.createSdkMcpServer\(|createSdkMcpServer.*from '@anthropic`, '--', 'src/main', 'scripts/*.mjs', ':!*.test.ts'], { cwd: root, encoding: 'utf8' }).trim().split('\n')
  expect(files.filter((f) => !(f in DOORS)), 'a new door: give the model forModel(answer) (src/shared/toolAnswer.ts) and name it here').toEqual([])
  for (const [file, keeps] of Object.entries(DOORS)) expect(readFileSync(join(root, file), 'utf8'), file).toMatch(keeps)
})

it("the job's tools and the add-ons put what the data holds in words before they answer", () => {
  expect(readFileSync(join(root, 'src/main/server/work/ctx.ts'), 'utf8')).toMatch(/return handled\(inWords\(await tools\.call\(/)
  expect(readFileSync(join(root, 'src/main/server/addons/tools.ts'), 'utf8')).toMatch(/return forModel\(await deps\.host\.call\(/)
})
