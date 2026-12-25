import { connect, type Socket } from 'node:net'
import type { ServersMethod, ServersState } from '@shared/contract-servers'
import { applyServers } from '@shared/servers/state'
import {
  agree,
  ServicePushSchema,
  ServiceWelcomeSchema,
  SERVICE_PROTOCOL,
  SERVICE_PROTOCOL_MIN,
  type MirrorRows,
  type ServerStream,
  type ServersService,
  type ServiceAnswer,
  type ServiceCall,
  type ServicePush,
  type ServiceReply,
  type ServiceStreamAsk,
  type ServiceWelcome,
  type StreamGrant
} from '@shared/servers/service'
import { decodeFrame, encodeFrame, lengthPrefixed, PieceReader, STREAM_WINDOW_BYTES, type StreamKind } from '@shared/servers/wire'
import { ServersError, serversErrorOf } from '@shared/servers/words'

/**
 * Docket's end of the service's own socket (docs/agents/servers.md "The private protocol"): one control connection,
 * one more for each stream. It answers as the service itself does, so the host is built and tested against
 * the fake and the real one alike. It keeps a copy of the state by the service's pushes. It connects once: whoever
 * holds it (host.ts) opens another when it closes.
 */
export interface ServersClient extends Omit<ServersService, 'join' | 'end'> {
  /** Asks the service to end; it answers, then goes, and `onLost` is told */
  end(): Promise<void>
  /** The control connection ended; never told for `close()`. */
  onLost(fn: () => void): void
  /** `join` over a connection of its own; one whose ticket is refused closes at once. */
  joinStream(grant: Pick<StreamGrant, 'stream' | 'ticket' | 'kind'>): Promise<ServerStream>
  close(): void
}

const HELLO_MS = 5_000

const dial = (path: string): Promise<Socket> =>
  new Promise((resolve, reject) => {
    const socket = connect(path)
    socket.setNoDelay(true)
    socket.once('connect', () => resolve(socket))
    socket.once('error', () => reject(new ServersError('service-away')))
  })

export async function connectService(path: string, me: { build: string; env: string }): Promise<ServersClient> {
  const socket = await dial(path)
  socket.on('error', () => socket.destroy())
  const asking = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>()
  const listeners = new Set<(push: ServicePush) => void>()
  /** what came before anyone listened: the door says what it kept right after the welcome */
  let early: ServicePush[] | null = []
  const lost = new Set<() => void>()
  let count = 0
  let closed = false
  let state: ServersState | null = null
  let reading: Promise<void> | null = null

  const ask = <T>(frame: Record<string, unknown>, signal?: AbortSignal): Promise<T> => {
    const id = ++count
    if (closed) return Promise.reject(new ServersError('service-away'))
    return new Promise<T>((resolve, reject) => {
      const stop = (): void => {
        asking.delete(id)
        send({ id: ++count, op: 'cancel', of: id })
        reject(signal!.reason instanceof Error ? signal!.reason : new Error('stopped'))
      }
      const done = (): void => signal?.removeEventListener('abort', stop)
      asking.set(id, { resolve: (v) => (done(), resolve(v as T)), reject: (e) => (done(), reject(e)) })
      if (signal?.aborted) return stop()
      signal?.addEventListener('abort', stop, { once: true })
      send({ id, ...frame })
    })
  }
  const send = (frame: unknown): void => void (socket.destroyed || socket.write(`${JSON.stringify(frame)}\n`))

  /** The whole state again: at the start, and after a missed push. */
  const read = (): Promise<void> =>
    (reading ??= ask<{ done: ServersState }>({ op: 'call', call: { method: 'servers.state', params: {}, by: { who: 'service' } } })
      .then((a) => void (state = a.done))
      .finally(() => (reading = null)))

  const heard = (raw: unknown): void => {
    const push = ServicePushSchema.safeParse(raw)
    // a push of a newer service, or a field of one: skipped, never a fault
    if (!push.success) return
    const said = push.data as ServicePush
    if (said.push === 'servers' && state) {
      const next = applyServers(state, said)
      if (next) state = next
      else {
        const was = state.rev
        void read().then(() => {
          // whoever listens lost the same push: the whole of it is what changed
          if (state && state.rev !== was) for (const fn of listeners) fn({ push: 'servers', rev: state.rev, change: state })
        }, () => {})
        return
      }
    }
    if (early) return void early.push(said)
    for (const fn of listeners) fn(said)
  }

  let held: Buffer[] = []
  socket.on('data', (chunk) => {
    let from = 0
    for (;;) {
      const at = chunk.indexOf(10, from)
      if (at < 0) break
      const line = Buffer.concat([...held, chunk.subarray(from, at)]).toString('utf8')
      held = []
      from = at + 1
      let frame: ServiceReply | { push?: unknown }
      try {
        frame = JSON.parse(line)
      } catch {
        return void socket.destroy()
      }
      if (!('id' in frame)) heard(frame)
      else {
        const waiting = asking.get(frame.id)
        asking.delete(frame.id)
        if (frame.ok) waiting?.resolve(frame.result)
        else {
          const own = serversErrorOf(frame.error)
          waiting?.reject(own ? new ServersError(own.code, {}, own.words) : new Error(frame.error))
        }
      }
    }
    if (from < chunk.length) held.push(chunk.subarray(from))
  })
  socket.once('close', () => {
    const mine = closed
    closed = true
    for (const w of asking.values()) w.reject(new ServersError('service-away'))
    asking.clear()
    if (!mine) for (const fn of lost) fn()
  })

  let welcome: ServiceWelcome
  const late = setTimeout(() => socket.destroy(), HELLO_MS)
  try {
    const mine = { protocol: SERVICE_PROTOCOL, protocolMin: SERVICE_PROTOCOL_MIN }
    welcome = ServiceWelcomeSchema.parse(await ask({ op: 'hello', hello: { ...mine, ...me } }))
    const both = agree(mine, welcome)
    if ('tooOld' in both) throw both.tooOld === 'them' ? new ServersError('service-old') : new ServersError('service-old', {}, 'Servers is newer than this Docket. Update Docket to go on.')
    await read()
  } catch (err) {
    closed = true
    socket.destroy()
    throw err
  } finally {
    clearTimeout(late)
  }

  return {
    welcome: () => welcome,
    state: () => state!,
    call: <M extends ServersMethod>(call: ServiceCall<M>, signal?: AbortSignal) => ask<ServiceAnswer<M>>({ op: 'call', call }, signal),
    stream: (what: ServiceStreamAsk) => ask<StreamGrant>({ op: 'stream', ask: what }),
    mirror: async (rows: MirrorRows) => void (await ask({ op: 'mirror', rows })),
    end: async () => void (await ask({ op: 'end' })),
    joinStream: async (grant) => {
      const s = await dial(path)
      s.write(`${JSON.stringify({ stream: grant.stream, ticket: grant.ticket })}\n`)
      return streamOver(s, grant.kind)
    },
    onPush: (fn) => {
      listeners.add(fn)
      const missed = early
      early = null
      // `servers` pushes are in the state already
      if (missed?.length) queueMicrotask(() => missed.forEach((p) => p.push !== 'servers' && fn(p)))
      return () => void listeners.delete(fn)
    },
    onLost: (fn) => void lost.add(fn),
    close: () => {
      closed = true
      socket.destroy()
    }
  }
}

/** Ends a service this Docket cannot speak to: hello, then `end`, which every protocol has. False when it did not answer. */
export async function endService(path: string, me: { build: string; env: string }): Promise<boolean> {
  const socket = await dial(path).catch(() => null)
  if (!socket) return false
  socket.on('error', () => socket.destroy())
  const mine = { protocol: SERVICE_PROTOCOL, protocolMin: SERVICE_PROTOCOL_MIN }
  socket.write(`${JSON.stringify({ id: 1, op: 'hello', hello: { ...mine, ...me } })}\n${JSON.stringify({ id: 2, op: 'end' })}\n`)
  return new Promise((resolve) => {
    let text = ''
    const late = setTimeout(() => socket.destroy(), HELLO_MS)
    socket.on('data', (d) => (text += d.toString('utf8')))
    socket.once('close', () => (clearTimeout(late), resolve(/"id":2,"ok":true/.test(text))))
  })
}

/** A stream's connection as frames. What comes before anyone listens waits in the socket. */
export function streamOver(socket: Socket, kind: StreamKind): ServerStream {
  const pieces = new PieceReader()
  const frames = new Set<(f: Parameters<ServerStream['send']>[0]) => void>()
  socket.on('error', () => socket.destroy())
  socket.pause()
  socket.on('data', (chunk: Buffer) => {
    try {
      for (const piece of pieces.push(chunk)) {
        const frame = decodeFrame(piece)
        if (frame) for (const fn of frames) fn(frame)
      }
    } catch {
      socket.destroy()
    }
  })
  return {
    kind,
    send: (frame) => {
      if (socket.destroyed) return true
      socket.write(lengthPrefixed(encodeFrame(frame)))
      return socket.writableLength < STREAM_WINDOW_BYTES
    },
    onFrame: (fn) => {
      frames.add(fn)
      socket.resume()
    },
    onDrain: (fn) => void socket.on('drain', fn),
    onClose: (fn) => void socket.once('close', fn),
    close: () => void socket.end()
  }
}
