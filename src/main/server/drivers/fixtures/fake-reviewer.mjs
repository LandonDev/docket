#!/usr/bin/env node
// A stand-in `codex app-server` whose turns do what the host asked of a reviewer, over the app's own HTTP door: a
// review seat reports its score (report_review), a merge's reviewer its findings (report_findings), and any other turn
// says it is done. No model, no sign-in. Used by work/jobMaster.server.test.ts.
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'

const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
const call = async (entry, method, params) => {
  const reply = await fetch(entry.url, { method: 'POST', headers: { 'content-type': 'application/json', ...entry.http_headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  const frame = await reply.json()
  if (frame.error) throw new Error(frame.error.message)
  return frame.result
}
if (process.argv.includes('--version')) {
  console.log('codex-cli 0.177.0')
  process.exit(0)
}
let servers = {}
let threadId = ''
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) continue
  const answer = (result) => send({ id, result })
  if (method === 'initialize') answer({ userAgent: 'fake' })
  else if (method === 'thread/start' || method === 'thread/resume') {
    servers = params.config?.mcp_servers ?? {}
    threadId = params.threadId ?? randomUUID()
    answer({ thread: { id: threadId } })
  } else if (method === 'turn/start') {
    const turn = { id: randomUUID(), status: 'inProgress' }
    answer({ turn })
    const notify = (name, fields) => send({ method: name, params: { threadId, ...fields } })
    notify('turn/started', { turn })
    try {
      const tools = servers.app?.url ? (await call(servers.app, 'tools/list', {})).tools.map((t) => t.name) : []
      if (tools.includes('report_review')) await call(servers.app, 'tools/call', { name: 'report_review', arguments: { score: 9, said: 'The change is sound.', findings: [{ kind: 'should', title: 'Name the constant', body: 'A bare number.', file: 'shop.txt', line: 1 }] } })
      else if (tools.includes('report_findings')) await call(servers.app, 'tools/call', { name: 'report_findings', arguments: { findings: [] } })
      const item = { id: randomUUID(), type: 'agentMessage', text: 'Done.' }
      notify('item/completed', { item })
      notify('turn/completed', { turn: { ...turn, status: 'completed' } })
    } catch (e) {
      notify('turn/completed', { turn: { ...turn, status: 'failed', error: { message: String(e.message ?? e) } } })
    }
  } else if (method === 'model/list') answer({ data: [{ id: 'gpt-6.3-astra' }], nextCursor: null })
  else if (method === 'mcpServerStatus/list') answer({ data: Object.keys(servers).map((name) => ({ name, runtimeStatus: 'connected' })), nextCursor: null })
  else answer({})
}
