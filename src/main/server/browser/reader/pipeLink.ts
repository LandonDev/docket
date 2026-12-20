import type { Readable, Writable } from 'node:stream'

export interface CdpMessage {
  id?: number
  result?: { sessionId?: string }
  error?: { message: string }
  method?: string
  params?: Record<string, unknown>
  sessionId?: string
}

interface Client {
  receive: (message: CdpMessage) => void
  end: () => void
}

/**
 * Chromium reads fd 3 and writes fd 4. Each message is UTF-8 JSON followed by NUL. The stage, service and
 * carriers used to have separate sockets. Give each a logical connection, one id space across the pipe, and
 * only its own flattened session events. Closing a connection leaves the other clients running.
 */
export class PipeLink {
  private id = 0
  private readonly clients = new Set<Client>()
  private readonly requests = new Map<number, Client>()
  private readonly sessions = new Map<string, Client>()
  private closed = false
  private fragments: Buffer[] = []
  private bytes = 0

  constructor(private readonly input: Writable, private readonly output: Readable) {
    for (const stream of [input, output]) {
      stream.once('error', () => this.close())
      stream.once('close', () => this.close())
    }
    output.once('end', () => this.close())
    output.on('data', (chunk: Buffer) => this.read(chunk))
  }

  connect(receive: Client['receive'], end: Client['end']) {
    if (this.closed) throw new Error('the browser is gone')
    const client = { receive, end }
    this.clients.add(client)
    return {
      next: () => ++this.id,
      write: (id: number, raw: string) => {
        this.requests.set(id, client)
        this.input.write(raw + '\0')
      },
      forget: (id: number) => this.requests.delete(id),
      close: () => {
        this.clients.delete(client)
        for (const [id, caller] of this.requests) if (caller === client) this.requests.delete(id)
        for (const [sessionId, caller] of this.sessions) {
          if (caller !== client) continue
          this.sessions.delete(sessionId)
          if (!this.closed) this.input.write(JSON.stringify({ id: ++this.id, method: 'Target.detachFromTarget', params: { sessionId } }) + '\0')
        }
      }
    }
  }

  private read(chunk: Buffer): void {
    for (let start = 0; start < chunk.length && !this.closed;) {
      const end = chunk.indexOf(0, start)
      const part = chunk.subarray(start, end === -1 ? undefined : end)
      this.bytes += part.length
      // Limit even a message with no terminator. Never decode a split UTF-8 character on its own.
      if (this.bytes > 64 * 1024 * 1024) return this.close()
      this.fragments.push(part)
      if (end < 0) return
      const raw = this.fragments.length === 1 ? part : Buffer.concat(this.fragments, this.bytes)
      this.fragments = []
      this.bytes = 0
      start = end + 1
      let message: CdpMessage
      try {
        message = JSON.parse(raw.toString())
      } catch {
        return this.close()
      }
      if (message.id !== undefined) {
        const caller = this.requests.get(message.id)
        this.requests.delete(message.id)
        if (caller && message.result?.sessionId) this.sessions.set(message.result.sessionId, caller)
        caller?.receive(message)
        continue
      }
      const child = message.params?.sessionId
      const parent = message.sessionId && this.sessions.get(message.sessionId)
      if (message.method === 'Target.attachedToTarget' && parent && typeof child === 'string') this.sessions.set(child, parent)
      if (message.method === 'Target.detachedFromTarget' && typeof child === 'string') this.sessions.delete(child)
      if (parent) parent.receive(message)
      else if (!message.sessionId) for (const client of this.clients) client.receive(message)
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.fragments = []
    for (const c of this.clients) c.end()
    this.clients.clear()
    this.requests.clear()
    this.sessions.clear()
    this.input.destroy()
    this.output.destroy()
  }
}
