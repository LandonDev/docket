import { Duplex } from 'node:stream'
import { BaseAgent, type ParsedKey } from 'ssh2'
import { fingerprintOf } from '../keys/material'
import { fromDer, Reader, signedBy, str } from './wire'

/**
 * The agent that lends a key to one session on a server (docs/agents/servers.md "11. Links between servers"). The
 * server it runs on is taken for hostile: whoever is root there can ask this agent anything for as long as the session
 * lives. So it never signs on the asker's word for where a signature goes. It signs only when both of these hold:
 *
 *  1. The asker first named the connection (`session-bind@openssh.com`): its id, the far host key, and that key's
 *     signature over the id. The signature proves that the connection ends at the machine that holds the host key, for
 *     the id is a hash both its ends made. The host key must be one of a server he chose.
 *  2. What is to be signed is a sign-in on that very connection, as that server's own login, with that server's key.
 *
 * A server takes a signature for its own connection's id alone, so one made here opens nothing but the server he chose.
 * An `ssh` from before 8.9 (2022) does not name its connection, and is refused: nothing it says could be checked.
 */

const [FAILURE, SUCCESS, LIST, LISTED, SIGN, SIGNED, EXTENSION] = [5, 6, 11, 12, 13, 14, 27]
const SIGN_IN = 50
const FRAME_MOST = 64 * 1024
const STREAMS_MOST = 16
/** More in a minute is no person and no script of his; and each is a line of the record, which must not wash out. */
export const USES_A_MINUTE = 30

export interface LentServer {
  serverId: string
  user: string
  key: ParsedKey
  /** `SHA256:…` of every host key it is known by, as they stand now */
  hostKeys(): ReadonlySet<string>
}
export interface LentNeeds {
  to: readonly LentServer[]
  /** asked before each signature: why it is no longer his wish, or null */
  shut(serverId: string): string | null
  used(serverId: string): void
  /** `serverId`: the one it was for, where that much is known */
  refused(serverId: string | null, why: string): void
}

/** A connection of the asker's to some server, proved. */
interface Bound {
  id: Buffer
  hostKey: Buffer
  fingerprint: string
}

export class LentAgent extends BaseAgent {
  private readonly streams = new Set<Duplex>()
  private readonly uses: number[] = []
  private over = false

  constructor(private readonly needs: LentNeeds) {
    super()
  }

  /** ssh2 asks these of an agent that signs Docket's own way in, which this one never does. */
  getIdentities(cb: (err?: Error | null, keys?: ParsedKey[]) => void): void {
    cb(null, [])
  }
  sign(...args: unknown[]): void {
    ;(args.at(-1) as (err: Error) => void)(new Error('not for this'))
  }

  /** The session ended: nothing is answered any more, whatever is still connected. */
  end(): void {
    this.over = true
    for (const s of this.streams) s.destroy()
    this.streams.clear()
  }

  /** One conversation with a program there: ssh2 joins it to the channel the server opened. */
  getStream(cb: (err?: Error | null, stream?: Duplex) => void): void {
    if (this.over || this.streams.size >= STREAMS_MOST) return cb(new Error('no more'))
    let held = Buffer.alloc(0)
    const talk: { bound: Bound | null; spoilt: boolean } = { bound: null, spoilt: false }
    // a server that asks and never reads is answered no further than what it has not read
    let go: (() => void) | null = null
    const stream = new Duplex({
      read: () => {
        const next = go
        go = null
        next?.()
      },
      write: (chunk: Buffer, _enc, next) => {
        held = Buffer.concat([held, chunk])
        let room = true
        while (held.length >= 4) {
          const n = held.readUInt32BE(0)
          if (n < 1 || n > FRAME_MOST) return stream.destroy(), next()
          if (held.length < 4 + n) break
          const frame = held.subarray(4, 4 + n)
          held = held.subarray(4 + n)
          room = stream.push(str(this.answer(talk, frame)))
        }
        if (room) next()
        else go = next
      },
      final: (next) => (stream.push(null), next())
    })
    stream.on('error', () => {}).once('close', () => this.streams.delete(stream))
    this.streams.add(stream)
    cb(null, stream)
  }

  private answer(talk: { bound: Bound | null; spoilt: boolean }, frame: Buffer): Buffer {
    const no = Buffer.from([FAILURE])
    if (this.over) return no
    try {
      const r = new Reader(frame)
      const type = r.byte()
      if (type === LIST) {
        // of the server at the other end alone: a program that names none, or another, is shown none
        const mine = talk.spoilt ? [] : this.at(talk.bound)
        const keys = [...new Map(mine.map((s) => [s.key.getPublicSSH().toString('base64'), s.key.getPublicSSH()])).values()]
        const count = Buffer.alloc(4)
        count.writeUInt32BE(keys.length)
        return Buffer.concat([Buffer.from([LISTED]), count, ...keys.flatMap((k) => [str(k), str('lent by Docket')])])
      }
      if (type === EXTENSION) {
        if (r.text() !== 'session-bind@openssh.com') return no
        const [hostKey, id, signature, onward] = [r.string(), r.string(), r.string(), r.byte()]
        r.end()
        // one conversation is about one connection. `onward`: the next machine would be asking, and it was lent nothing
        const good = !talk.bound && !talk.spoilt && !onward && id.length >= 16 && id.length <= 64 && signedBy(hostKey, id, signature)
        if (!good) return (talk.spoilt = true), no
        talk.bound = { id: Buffer.from(id), hostKey: Buffer.from(hostKey), fingerprint: fingerprintOf(hostKey) }
        return Buffer.from([SUCCESS])
      }
      return type === SIGN ? this.signFor(talk.spoilt ? null : talk.bound, r) : no
    } catch {
      return no
    }
  }

  /** The chosen servers that a connection ends at: two logins of one machine are two. */
  private at(bound: Bound | null): LentServer[] {
    return bound ? this.needs.to.filter((s) => s.hostKeys().has(bound.fingerprint)) : []
  }

  private signFor(bound: Bound | null, r: Reader): Buffer {
    const [blob, data, flags] = [r.string(), r.string(), r.number()]
    r.end()
    const refuse = (serverId: string | null, why: string): Buffer => (this.needs.refused(serverId, why), Buffer.from([FAILURE]))
    if (!bound) return refuse(null, 'it did not prove which server it was signing in to')
    const here = this.at(bound)
    if (!here.length) return refuse(null, 'it was signing in to a server it was not lent for')
    const d = new Reader(data)
    const [id, message, user, service, method, has, algorithm, key] = [d.string(), d.byte(), d.text(), d.text(), d.text(), d.byte(), d.text(), d.string()]
    // the newer way of signing in names the host key in what is signed, too
    const said = method === 'publickey-hostbound-v00@openssh.com' ? d.string() : bound.hostKey
    d.end()
    const itself = id.equals(bound.id) && message === SIGN_IN && service === 'ssh-connection' && has === 1 && (method === 'publickey' || method.startsWith('publickey-hostbound-')) && key.equals(blob) && said.equals(bound.hostKey)
    if (!itself) return refuse(here[0].serverId, 'what it asked to have signed was not that sign-in')
    const to = here.find((s) => s.user === user && s.key.getPublicSSH().equals(blob))
    if (!to) return refuse(here[0].serverId, 'it asked for another login or another key')
    const shut = this.needs.shut(to.serverId)
    if (shut) return refuse(to.serverId, shut)
    const from = Date.now() - 60_000
    while (this.uses.length && this.uses[0] < from) this.uses.shift()
    if (this.uses.length >= USES_A_MINUTE) return refuse(to.serverId, `it was used ${USES_A_MINUTE} times in a minute`)
    const signed = signature(to.key, data, flags, algorithm)
    if (!signed) return refuse(to.serverId, 'it asked for a kind of signature Docket does not make')
    this.uses.push(Date.now())
    this.needs.used(to.serverId)
    return Buffer.concat([Buffer.from([SIGNED]), str(signed)])
  }
}

function signature(key: ParsedKey, data: Buffer, flags: number, algorithm: string): Buffer | null {
  const hash = key.type !== 'ssh-rsa' ? undefined : flags & 4 ? 'sha512' : flags & 2 ? 'sha256' : null
  const name = hash ? `rsa-sha2-${hash.slice(3)}` : key.type
  if (hash === null || name !== algorithm) return null
  const raw = (key.sign as (data: Buffer, hash?: string) => Buffer | Error)(data, hash)
  return raw instanceof Error ? null : Buffer.concat([str(name), str(key.type.startsWith('ecdsa-') ? fromDer(raw) : raw)])
}
