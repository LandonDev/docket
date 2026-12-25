import { connect } from 'node:net'
import { Client, type BaseAgent } from 'ssh2'
import { ServersError } from '@shared/servers/words'

/**
 * ssh2's client over a connection the system's OpenSSH holds (docs/agents/servers.md "13. OpenSSH fallback and import").
 * A master's control socket can be asked for its `proxy` mode (OpenSSH's PROTOCOL.mux, 7.4 and later): from then on it
 * carries bare SSH packets, which the master puts on its own connection, with the channel numbers changed. So commands,
 * terminals, SFTP and forwards are channels of one connection and no local process is started for any of them.
 *
 * What is reached inside ssh2 is its packet writer and reader, before any key exchange; the package is pinned, and
 * mux.test.ts runs all of it over a real sshd.
 */
const HELLO = 1
const VERSION = 4
const C_PROXY = 0x1000000f
const S_PROXY = 0x8000000f

const GLOBAL_REQUEST = 80
const REQUEST_FAILURE = 82
const CHANNEL_OPEN = 90
const OPEN_FAILURE = 92
/** The proxy carries no keepalive of ours. A channel of a kind no server knows is refused at once, which is a round trip. */
const PING_ID = 0x7fffff00
const PING_KIND = 'docket-ping'

/** The parts of ssh2's `Protocol` this takes the place of. */
interface Inside {
  _protocol: {
    start?: () => void
    parse(chunk: Buffer, at: number, length: number): void
    _cipher: { outSeqno: number; allocPacket(length: number): Buffer; encrypt(packet: Buffer): void; free(): void }
    _authenticated: boolean
    _onPayload(payload: Buffer): unknown
  }
  _sock: { write(data: Buffer): boolean; writable: boolean }
  _remoteVer?: string
  /** without one ssh2 leaves out the word that a session may use it */
  _agent?: BaseAgent
}

const words = (...n: number[]): Buffer => {
  const out = Buffer.alloc(4 * (n.length + 1))
  ;[4 * n.length, ...n].forEach((v, i) => out.writeUInt32BE(v, i * 4))
  return out
}

/** One bare packet as the proxy carries it: its length, no padding, its payload. */
const bare = (payload: Buffer): Buffer => {
  const out = Buffer.alloc(5 + payload.length)
  out.writeUInt32BE(1 + payload.length, 0)
  payload.copy(out, 5)
  return out
}
const PING = ((): Buffer => {
  const kind = Buffer.from(PING_KIND)
  const p = Buffer.alloc(1 + 4 + kind.length + 12)
  p[0] = CHANNEL_OPEN
  p.writeUInt32BE(kind.length, 1)
  kind.copy(p, 5)
  p.writeUInt32BE(PING_ID, 5 + kind.length)
  p.writeUInt32BE(1024, 9 + kind.length)
  p.writeUInt32BE(1024, 13 + kind.length)
  return bare(p)
})()

/** `version`: what the server said it runs, for what ssh2 asks of an OpenSSH alone. `lent`: the agent the master answers a session with. */
export async function muxClient(socketPath: string, version: string | null, on: string, lent?: BaseAgent): Promise<Client> {
  const client = new Client()
  const inside = client as unknown as Inside
  const sock = connect(socketPath)
  client.connect({ sock, username: 'mux', readyTimeout: 0 })
  const p = inside._protocol
  const failed = (detail: string): Error => new ServersError('failed', { what: `Signing in to ${on}`, detail })

  await new Promise<void>((resolve, reject) => {
    let open = false
    let left: Buffer = Buffer.alloc(0)
    // stays for the client's life: an error with nobody listening would end the whole service
    client.on('error', reject)
    client.once('close', () => reject(failed('OpenSSH closed the connection')))
    p.start = () => {
      sock.write(Buffer.concat([words(HELLO, VERSION), words(C_PROXY, 0)]))
    }
    p.parse = (chunk, at, length) => {
      const data = at === 0 && length === chunk.length ? chunk : chunk.subarray(at, length)
      left = left.length ? Buffer.concat([left, data]) : data
      let i = 0
      while (left.length - i >= 4) {
        const size = left.readUInt32BE(i)
        if (size > 1024 * 1024) throw failed('OpenSSH sent something else than packets')
        if (left.length - i - 4 < size) break
        const body = left.subarray(i + 4, i + 4 + size)
        i += 4 + size
        if (open) take(body)
        else if (body.readUInt32BE(0) === S_PROXY) {
          open = true
          resolve()
        } else if (body.readUInt32BE(0) !== HELLO) throw failed('this OpenSSH cannot share its connection')
      }
      left = left.subarray(i)
    }
    const take = (body: Buffer): void => {
      const payload = body.subarray(1)
      const ping = payload[0] === OPEN_FAILURE && payload.readUInt32BE(1) === PING_ID
      p._onPayload(ping ? Buffer.from([REQUEST_FAILURE]) : payload)
    }
    p._cipher = {
      outSeqno: 0,
      allocPacket: (length) => {
        const packet = Buffer.allocUnsafe(5 + length)
        packet.writeUInt32BE(1 + length, 0)
        packet[4] = 0
        return packet
      },
      encrypt: (packet) => {
        // the only one ssh2 sends here is its keepalive
        if (sock.writable) sock.write(packet[5] === GLOBAL_REQUEST ? PING : packet)
      },
      free: () => {}
    }
    p._authenticated = true
    inside._remoteVer = version ?? 'unknown'
    if (lent) inside._agent = lent
  }).catch((err) => {
    client.destroy()
    throw err
  })
  return client
}
