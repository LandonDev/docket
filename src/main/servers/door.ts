import { chmodSync, existsSync, rmSync } from 'node:fs'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { ServiceRequestSchema, StreamClaimSchema, type ServersService, type ServicePush, type ServiceReply } from '@shared/servers/service'
import { decodeFrame, encodeFrame, lengthPrefixed, PieceReader, VIEWER_SENDS } from '@shared/servers/wire'
import { asServersError, ServersError } from '@shared/servers/words'

/**
 * The service's own socket (docs/agents/servers.md "The private protocol"): it puts any `ServersService` behind a Unix
 * socket or a named pipe, the real one and the fake alike. A connection's first line says what it is: `hello` makes it
 * the control connection, a stream claim makes it one stream's bytes. Anything else, or nothing in 5 s, is dropped.
 *
 * One control connection at a time. Any process that may open the socket could say it is Docket, so the first to say
 * hello holds the service until it closes, and a second is told `service-busy`: another process cannot drive the
 * service beside Docket unseen, and Docket is told when one got there first.
 */

/** A line of the control connection is at most a saved file in base64, and some. */
const LINE_MAX = 12 * 1024 * 1024
const FIRST_LINE_MS = 5_000
/** Of one that has not said what it is: anyone who may open the socket can send that much, on as many as there may be. */
const FIRST_LINE_MAX = 64 * 1024
const STRANGERS_MOST = 64
/** `settled` and `ended` pushes kept while no Docket is connected: an act that ends while Docket restarts is still told. */
const KEPT_SETTLED = 200
export const BUSY = 'service-busy: another Docket holds the Servers service'

export interface Door {
  /** whether a Docket holds the control connection now */
  held(): boolean
  close(): Promise<void>
}

/** Splits a socket into lines, until told that what follows is no longer lines. */
function readLines(socket: Socket, onLine: (line: string) => void, most: () => number, onLong: () => void): { stop(): void; rest(): Buffer } {
  let held: Buffer[] = []
  let size = 0
  let on = true
  const onData = (chunk: Buffer): void => {
    let from = 0
    while (on) {
      const at = chunk.indexOf(10, from)
      if (at < 0) break
      const line = Buffer.concat([...held, chunk.subarray(from, at)]).toString('utf8')
      held = []
      size = 0
      from = at + 1
      onLine(line)
    }
    const rest = chunk.subarray(from)
    if (rest.length) {
      held.push(rest)
      size += rest.length
      if (on && size > most()) onLong()
    }
  }
  socket.on('data', onData)
  return {
    // no byte after this line is read as one
    stop: () => void (on = false),
    // asked once `onData` has returned: what came after that line
    rest: () => {
      socket.off('data', onData)
      return Buffer.concat(held.splice(0))
    }
  }
}

export async function openDoor(service: ServersService, path: string, o: { mode?: number; log?: (line: string) => void } = {}): Promise<Door> {
  const log = o.log ?? (() => {})
  const sockets = new Set<Socket>()
  /** those that have not said what they are, the oldest first */
  const strangers = new Set<Socket>()
  let control: Socket | null = null
  const kept: ServicePush[] = []
  const offKept = service.onPush((push) => {
    if (control || (push.push !== 'settled' && push.push !== 'ended')) return
    kept.push(push)
    if (kept.length > KEPT_SETTLED) kept.shift()
  })

  const say = (socket: Socket, frame: unknown): void => {
    if (!socket.destroyed) socket.write(`${JSON.stringify(frame)}\n`)
  }

  const serveControl = (socket: Socket): ((line: string) => void) => {
    const running = new Map<number, AbortController>()
    const off = service.onPush((push) => say(socket, push))
    socket.once('close', () => {
      off()
      if (control === socket) control = null
      // a caller that went away gave up on its calls; its waits stay in the service
      for (const c of running.values()) c.abort()
    })
    return (line) => {
      let raw: unknown
      try {
        raw = JSON.parse(line)
      } catch {
        return void socket.destroy()
      }
      const read = ServiceRequestSchema.safeParse(raw)
      const id = typeof (raw as { id?: unknown } | null)?.id === 'number' ? (raw as { id: number }).id : -1
      if (!read.success) return say(socket, { id, ok: false, error: new ServersError('bad-request', { detail: read.error.issues[0]?.message }).message } satisfies ServiceReply)
      const req = read.data
      const reply = (work: Promise<unknown>): void =>
        void work.then(
          (result) => say(socket, { id, ok: true, result: result ?? null } satisfies ServiceReply),
          (err) => say(socket, { id, ok: false, error: asServersError(err).message } satisfies ServiceReply)
        )
      switch (req.op) {
        case 'hello':
          say(socket, { id, ok: true, result: service.welcome() } satisfies ServiceReply)
          for (const push of kept.splice(0)) say(socket, push)
          return
        case 'ping':
          return reply(Promise.resolve(service.welcome()))
        case 'end':
          if (!service.end) return say(socket, { id, ok: false, error: new ServersError('not-built', { what: 'end the service' }).message } satisfies ServiceReply)
          // answered first: the process that answers is the one that goes
          return void socket.write(`${JSON.stringify({ id, ok: true, result: null } satisfies ServiceReply)}\n`, () => service.end!())
        case 'cancel':
          running.get(req.of)?.abort()
          return
        case 'mirror':
          return reply(Promise.resolve().then(() => service.mirror(req.rows)))
        case 'stream':
          return reply(service.stream(req.ask))
        case 'call': {
          const abort = new AbortController()
          running.set(id, abort)
          return reply(service.call(req.call as Parameters<ServersService['call']>[0], abort.signal).finally(() => running.delete(id)))
        }
      }
    }
  }

  const serveStream = (socket: Socket, claim: { stream: string; ticket: string }, rest: Buffer): void => {
    const stream = service.join(claim.stream, claim.ticket)
    if (!stream) return void socket.destroy()
    const pieces = new PieceReader()
    const take = (chunk: Buffer): void => {
      try {
        for (const piece of pieces.push(chunk)) {
          const frame = decodeFrame(piece)
          if (frame && VIEWER_SENDS[stream.kind].has(frame.type)) stream.send(frame)
        }
      } catch {
        socket.destroy()
      }
    }
    stream.onFrame((frame) => void (socket.destroyed || socket.write(lengthPrefixed(encodeFrame(frame)))))
    stream.onClose(() => void socket.end())
    socket.once('close', () => stream.close())
    take(rest)
    socket.on('data', take)
  }

  const onSocket = (socket: Socket): void => {
    sockets.add(socket)
    socket.setNoDelay(true)
    socket.on('error', () => socket.destroy())
    socket.once('close', () => (sockets.delete(socket), strangers.delete(socket)))
    strangers.add(socket)
    if (strangers.size > STRANGERS_MOST) strangers.values().next().value!.destroy()
    const late = setTimeout(() => socket.destroy(), FIRST_LINE_MS)
    socket.once('close', () => clearTimeout(late))
    let onLine: ((line: string) => void) | null = null
    const lines = readLines(
      socket,
      (line) => {
        if (onLine) return onLine(line)
        clearTimeout(late)
        strangers.delete(socket)
        let first: unknown
        try {
          first = JSON.parse(line)
        } catch {
          return void socket.destroy()
        }
        const claim = StreamClaimSchema.safeParse(first)
        if (claim.success) {
          lines.stop()
          socket.pause()
          return void setImmediate(() => {
            serveStream(socket, claim.data, lines.rest())
            socket.resume()
          })
        }
        const read = ServiceRequestSchema.safeParse(first)
        if (!read.success || read.data.op !== 'hello') return void socket.destroy()
        if (control) {
          log(`a second Docket (${read.data.hello.env}, ${read.data.hello.build}) was refused`)
          say(socket, { id: read.data.id, ok: false, error: BUSY } satisfies ServiceReply)
          return void socket.end()
        }
        control = socket
        log(`Docket ${read.data.hello.build} of ${read.data.hello.env} took the service`)
        onLine = serveControl(socket)
        onLine(line)
      },
      () => (strangers.has(socket) ? FIRST_LINE_MAX : LINE_MAX),
      () => socket.destroy()
    )
  }

  const pipe = process.platform === 'win32'
  if (!pipe && existsSync(path)) {
    // a service that died leaves its socket; a live one answers and is never put aside
    if (await answers(path)) throw new Error(`a Servers service already listens at ${path}`)
    rmSync(path, { force: true })
  }
  const server: Server = createServer(onSocket)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    // 0600 from the moment it exists, then what the unit asks for
    const mask = pipe ? 0 : process.umask(0o177)
    server.listen(path, resolve)
    if (!pipe) process.umask(mask)
  })
  if (!pipe) chmodSync(path, o.mode ?? 0o600)
  return {
    held: () => control !== null,
    close: async () => {
      offKept()
      for (const s of sockets) s.destroy()
      await new Promise((resolve) => server.close(resolve))
      if (!pipe) rmSync(path, { force: true })
    }
  }
}

const answers = (path: string): Promise<boolean> =>
  new Promise((resolve) => {
    const s = connect(path)
    s.once('connect', () => (s.destroy(), resolve(true)))
    s.once('error', () => resolve(false))
  })
