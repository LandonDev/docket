#!/usr/bin/node
// Extends the wire in drivers/fixtures/fake-app-server.mjs with real app MCP
// calls. No provider SDK, provider request, account or model runs here.
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

export function scriptId(input) {
  for (const item of input ?? []) {
    const match = item.type === 'text' && item.text?.match(/proof-turn-([0-9a-f]{32})\b/)
    if (match) return match[1]
  }
  throw Error('Expected a proof turn')
}

/** What the host told this turn of Away: the `<away>` block's state in the turn's own text, or null when it carries none. */
export function awaySaid(input) {
  let said = null
  for (const item of input ?? []) {
    if (item.type !== 'text') continue
    for (const match of item.text?.matchAll(/<away state="(on|off)">/g) ?? []) said = match[1]
  }
  return said
}

/** The blocks the host put before this turn's words, whole: `<batch-context>` and `<project-context>`, null where it sent none. */
export function blocksSaid(input) {
  const text = (input ?? []).map((item) => (item.type === 'text' && item.text) || '').join('\n')
  const block = (tag) => text.match(new RegExp('<' + tag + '>[\\s\\S]*?</' + tag + '>'))?.[0] ?? null
  return { batch: block('batch-context'), project: block('project-context') }
}

/**
 * Scratch processes a scripted thread keeps running under its agent app, for the proof of Stop (`drive.mjs`
 * `running`): `own` is three processes in a process group of their own, whose top ends them all on SIGTERM;
 * `beside` is one process left in the agent app's own group. Each sleeps and does nothing else.
 */
export const HOLDS = ['own', 'beside']
export function hold(kind) {
  if (!HOLDS.includes(kind)) throw Error('Unsupported hold')
  const child =
    kind === 'own'
      ? spawn('/bin/sh', ['-c', 'trap "kill 0; wait; exit 0" TERM; sleep 900 & sleep 900 & wait'], { detached: true, stdio: 'ignore' })
      : spawn('/bin/sleep', ['901'], { stdio: 'ignore' })
  return { hold: kind, pid: child.pid }
}

export async function invoke(entry, script) {
  if (!/^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(entry?.url)) throw Error('Missing local app bridge')
  let id = 0
  const call = async (method, params) => {
    const reply = await fetch(entry.url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
      headers: { 'content-type': 'application/json', ...entry.http_headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params })
    })
    if (!reply.ok) throw Error('Bridge status ' + reply.status)
    const frame = await reply.json()
    if (frame.error) throw Error(frame.error.message)
    return frame.result
  }
  const list = await call('tools/list', {})
  const tools = list.tools.map((t) => t.name)
  const results = []
  for (const step of script) {
    if (!tools.includes(step.tool)) throw Error('Tool not offered: ' + step.tool)
    const result = await call('tools/call', { name: step.tool, arguments: step.args ?? {} })
    results.push({ tool: step.tool, result })
    if (result.isError) break
  }
  return { tools, results }
}

async function serve(folder) {
  const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
  let servers, threadId
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line)
    if (id === undefined) continue
    const answer = (result) => send({ id, result })
    if (method === 'initialize') answer({ userAgent: 'proof' })
    else if (method === 'thread/start' || method === 'thread/resume') {
      servers = params.config.mcp_servers
      threadId = params.threadId ?? randomUUID()
      answer({ thread: { id: threadId } })
    } else if (method === 'turn/start') {
      const turn = { id: randomUUID(), status: 'inProgress' }
      answer({ turn })
      const notify = (method, fields) => send({ method, params: { threadId, ...fields } })
      notify('turn/started', { turn })
      let path
      try {
        path = join(folder, scriptId(params.input))
        const steps = JSON.parse(readFileSync(path + '.json', 'utf8'))
        // A hold is no tool call: the stand-in starts it itself, as an agent app starts a command.
        const held = steps.filter((step) => step.hold !== undefined).map((step) => hold(step.hold))
        const report = await invoke(servers.app, steps.filter((step) => step.hold === undefined))
        const result = {
          sessionId: process.env.TEMP_CODE_THREAD,
          ...(held.length && { agent: process.pid, held }),
          servers: Object.keys(servers),
          away: awaySaid(params.input),
          said: blocksSaid(params.input),
          ...report
        }
        writeFileSync(path + '.tmp', JSON.stringify(result), { flag: 'wx', mode: 0o600 })
        renameSync(path + '.tmp', path + '.result')
        notify('turn/completed', { turn: { ...turn, status: 'completed' } })
      } catch (e) {
        if (path)
          writeFileSync(path + '.error', JSON.stringify({ error: e.message }), { mode: 0o600 })
        notify('turn/completed', {
          turn: { ...turn, status: 'failed', error: { message: 'Proof tool call failed' } }
        })
      }
    } else if (method === 'model/list')
      answer({ data: [{ id: 'gpt-6.3-astra' }], nextCursor: null })
    else if (method === 'mcpServerStatus/list')
      answer({
        data: Object.keys(servers ?? {}).map((name) => ({ name, runtimeStatus: 'connected' })),
        nextCursor: null
      })
    else answer({})
  }
}
if (process.argv[1] === import.meta.filename) {
  if (process.argv.includes('--version')) console.log('proof 0.177.0')
  else if (process.argv.includes('app-server')) await serve(process.argv[2])
  else process.exitCode = 1
}
