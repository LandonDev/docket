import { createServer, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import type { BaseAgent, ParsedKey } from 'ssh2'

/**
 * An SSH agent of ours on a socket that the system's ssh asks, so a key the service holds signs in through it and is
 * never written to a disk. ssh2's own server half of the agent protocol loses its place after a request it does not
 * know, and OpenSSH opens with one (`session-bind@openssh.com`), so the few bytes are read here.
 */
const FAILURE = 5
const SUCCESS = 6
const LIST = 11
const LISTED = 12
const SIGN = 13
const SIGNED = 14
const EXTENSION = 27
const RSA_SHA256 = 2
const RSA_SHA512 = 4
/** The largest request taken: what is signed is a sign-in, a few hundred bytes. */
const MOST = 256 * 1024

const u32 = (n: number): Buffer => {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}
const string = (b: Buffer | string): Buffer => {
  const bytes = Buffer.from(b as string)
  return Buffer.concat([u32(bytes.length), bytes])
}
const strings = (b: Buffer, n: number): { parts: Buffer[]; rest: Buffer } => {
  const parts: Buffer[] = []
  let at = 0
  for (; n > 0; n--) {
    const length = b.readUInt32BE(at)
    if (at + 4 + length > b.length) throw new Error('cut short')
    parts.push(b.subarray(at + 4, at + 4 + length))
    at += 4 + length
  }
  return { parts, rest: b.subarray(at) }
}
/** ECDSA's two numbers, out of Node's DER into SSH's own form. */
const numbers = (der: Buffer): Buffer => {
  let at = der[1] & 0x80 ? 2 + (der[1] & 0x7f) : 2
  const out: Buffer[] = []
  for (let i = 0; i < 2; i++) {
    const length = der[at + 1]
    out.push(string(der.subarray(at + 2, at + 2 + length)))
    at += 2 + length
  }
  return Buffer.concat(out)
}

export function answerAs(key: ParsedKey, request: Buffer): Buffer {
  const blob = key.getPublicSSH()
  try {
    if (request[0] === LIST) return Buffer.concat([Buffer.from([LISTED]), u32(1), string(blob), string('docket')])
    if (request[0] === SIGN) {
      const { parts, rest } = strings(request.subarray(1), 2)
      const flags = rest.readUInt32BE(0)
      if (parts[0].equals(blob)) {
        const rsa = key.type === 'ssh-rsa'
        const hash = !rsa ? undefined : flags & RSA_SHA512 ? 'sha512' : flags & RSA_SHA256 ? 'sha256' : undefined
        const signed = key.sign(parts[1], hash) as Buffer | Error
        if (Buffer.isBuffer(signed)) return Buffer.concat([Buffer.from([SIGNED]), string(Buffer.concat([string(hash ? `rsa-sha2-${hash.slice(3)}` : key.type), string(key.type.startsWith('ecdsa-') ? numbers(signed) : signed)]))])
      }
    }
  } catch {
    // no request of the protocol: refused as one this agent does not do
  }
  return Buffer.from([FAILURE])
}

async function listen(path: string, take: (socket: Socket) => void): Promise<{ stop(): void }> {
  const open = new Set<Socket>()
  const server = createServer((socket) => {
    open.add(socket)
    socket.on('error', () => {}).on('close', () => open.delete(socket))
    take(socket)
  })
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(path, resolve))
  return {
    stop: () => {
      server.close()
      for (const s of open) s.destroy()
    }
  }
}

/** Answers for one key. */
export const keySocket = (path: string, key: ParsedKey): Promise<{ stop(): void }> =>
  listen(path, (socket) => {
    let left: Buffer = Buffer.alloc(0)
    socket.on('data', (d: Buffer) => {
      left = left.length ? Buffer.concat([left, d]) : d
      while (left.length >= 4) {
        const length = left.readUInt32BE(0)
        if (length === 0 || length > MOST) return void socket.destroy()
        if (left.length < 4 + length) return
        socket.write(string(answerAs(key, left.subarray(4, 4 + length))))
        left = left.subarray(4 + length)
      }
    })
  })

/**
 * Whether a request is the word OpenSSH sends before it passes a server's own through: it names its connection to that
 * server, and says that the one who asks next stands behind it. The lent agent (pairs/agent.ts) refuses whoever says so.
 */
export function isOwnWord(request: Buffer): boolean {
  if (request[0] !== EXTENSION || request.at(-1) !== 1) return false
  try {
    const { parts, rest } = strings(request.subarray(1), 4)
    return parts[0].toString('latin1') === 'session-bind@openssh.com' && rest.length === 1
  } catch {
    return false
  }
}

/**
 * A lent key's agent, as ssh2 would hand it to a session that lends. The first request alone may be ssh's own word,
 * answered here: a server that sent it itself would have told the agent nothing, and proved nothing.
 */
export const lentSocket = (path: string, agent: BaseAgent): Promise<{ stop(): void }> =>
  listen(path, (socket) =>
    (agent as unknown as { getStream(cb: (err: Error | null | undefined, stream?: Duplex) => void): void }).getStream((err, stream) => {
      if (err || !stream) return void socket.destroy()
      stream.on('error', () => socket.destroy()).on('close', () => socket.destroy())
      socket.on('close', () => stream.destroy())
      stream.pipe(socket)
      let first: Buffer = Buffer.alloc(0)
      const read = (d: Buffer): void => {
        first = Buffer.concat([first, d])
        const length = first.length < 4 ? 0 : first.readUInt32BE(0)
        if (first.length < 4 || (length <= MOST && first.length < 4 + length)) return
        socket.off('data', read)
        const own = isOwnWord(first.subarray(4, 4 + length))
        if (own) socket.write(string(Buffer.from([SUCCESS])))
        const rest = own ? first.subarray(4 + length) : first
        if (rest.length) stream.write(rest)
        socket.pipe(stream)
      }
      socket.on('data', read)
    })
  )
