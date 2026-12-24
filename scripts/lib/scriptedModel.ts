/**
 * A stand-in for the Messages API on the loopback, so a proof runs the real Claude CLI with no account, no model and
 * no cost: `reply` reads each main request and answers the blocks the "model" says next. Requests with no tools (the
 * CLI's own side calls) get a one-word answer.
 */
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export type Block = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }

export interface ModelRequest {
  /** When it reached the stand-in. */
  at: number
  /** Everything new since the last assistant message, as the model reads it. */
  news: string
  /** The whole conversation's text: which thread asks. */
  all: string
}

export interface ScriptedModel {
  url: string
  requests: ModelRequest[]
  close(): Promise<void>
}

/** The text of messages, from the one at `from`. */
function textOf(messages: { role: string; content: unknown }[], from = 0): string {
  const text = (c: unknown): string =>
    typeof c === 'string' ? c : Array.isArray(c) ? c.map(text).join('\n') : c && typeof c === 'object' ? text((c as { text?: unknown; content?: unknown }).text ?? (c as { content?: unknown }).content) : ''
  return messages.slice(from).map((m) => text(m.content)).join('\n')
}

export async function scriptedModel(reply: (request: ModelRequest, index: number) => Block[]): Promise<ScriptedModel> {
  const requests: ModelRequest[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    if (!req.url?.includes('/v1/messages') || req.url.includes('count_tokens')) {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ input_tokens: 10 }))
      return
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { model: string; stream?: boolean; tools?: unknown[]; messages: { role: string; content: unknown }[] }
    let blocks: Block[] = [{ type: 'text', text: 'ok' }]
    if (body.tools?.length) {
      const request = { at: Date.now(), news: textOf(body.messages, body.messages.map((m) => m.role).lastIndexOf('assistant') + 1), all: textOf(body.messages) }
      requests.push(request)
      blocks = reply(request, requests.length - 1)
    }
    const stop_reason = blocks.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'
    const message = { id: `msg_${Math.random().toString(36).slice(2)}`, type: 'message', role: 'assistant', model: body.model, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 } }
    if (!body.stream) {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...message, content: blocks, stop_reason }))
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const say = (type: string, data: object): void => void res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
    say('message_start', { message: { ...message, content: [], stop_reason: null } })
    blocks.forEach((b, index) => {
      say('content_block_start', { index, content_block: b.type === 'text' ? { type: 'text', text: '' } : { ...b, input: {} } })
      say('content_block_delta', { index, delta: b.type === 'text' ? { type: 'text_delta', text: b.text } : { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } })
      say('content_block_stop', { index })
    })
    say('message_delta', { delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 5 } })
    say('message_stop', {})
    res.end()
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () => new Promise((ok) => (server.closeAllConnections(), server.close(() => ok())))
  }
}
