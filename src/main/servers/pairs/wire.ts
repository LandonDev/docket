import { createPublicKey, verify, type JsonWebKey } from 'node:crypto'

/** The bytes of SSH that a lent key is judged by (docs/agents/servers.md "11. Links between servers"): strings with their length before them, a host key, and what it signed. */

export const str = (bytes: Buffer | string): Buffer => {
  const b = Buffer.from(bytes as string)
  const n = Buffer.alloc(4)
  n.writeUInt32BE(b.length)
  return Buffer.concat([n, b])
}

/** Reads what a server sent. Every read past the end throws, so nothing is ever judged on half a message. */
export class Reader {
  private at = 0
  constructor(private readonly bytes: Buffer) {}
  private take(n: number): Buffer {
    if (this.at + n > this.bytes.length) throw new Error('short')
    return this.bytes.subarray(this.at, (this.at += n))
  }
  byte = (): number => this.take(1)[0]
  number = (): number => this.take(4).readUInt32BE(0)
  string = (): Buffer => this.take(this.number())
  text = (): string => this.string().toString('latin1')
  end(): void {
    if (this.at !== this.bytes.length) throw new Error('long')
  }
}

const b64 = (b: Buffer): string => b.toString('base64url')
/** Without the zero that keeps a number from reading as below nought. */
const positive = (b: Buffer): Buffer => (b[0] === 0 ? b.subarray(1) : b)
const CURVES: Record<string, { crv: string; hash: string; size: number }> = {
  nistp256: { crv: 'P-256', hash: 'sha256', size: 32 },
  nistp384: { crv: 'P-384', hash: 'sha384', size: 48 },
  nistp521: { crv: 'P-521', hash: 'sha512', size: 66 }
}
const RSA: Record<string, string> = { 'rsa-sha2-256': 'sha256', 'rsa-sha2-512': 'sha512' }

/** Whether this host key signed `data`. A kind that is not known, and anything that does not read whole, is a no. */
export function signedBy(hostKey: Buffer, data: Buffer, signature: Buffer): boolean {
  try {
    const key = new Reader(hostKey)
    const type = key.text()
    const sig = new Reader(signature)
    const by = sig.text()
    const signed = sig.string()
    sig.end()
    const check = (jwk: JsonWebKey, hash: string | null, bytes: Buffer): boolean => {
      key.end()
      return verify(hash, data, { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, bytes)
    }
    if (type === 'ssh-ed25519') return by === type && check({ kty: 'OKP', crv: 'Ed25519', x: b64(key.string()) }, null, signed)
    if (type === 'ssh-rsa') {
      const e = b64(positive(key.string()))
      return by in RSA && check({ kty: 'RSA', e, n: b64(positive(key.string())) }, RSA[by], signed)
    }
    const curve = CURVES[type.replace('ecdsa-sha2-', '')]
    if (!curve || by !== type || `ecdsa-sha2-${key.text()}` !== type) return false
    const point = key.string()
    if (point[0] !== 4 || point.length !== 1 + curve.size * 2) return false
    const parts = new Reader(signed)
    const both = [parts.string(), parts.string()].map((n) => {
      const p = positive(n)
      return Buffer.concat([Buffer.alloc(curve.size - p.length), p])
    })
    parts.end()
    return check({ kty: 'EC', crv: curve.crv, x: b64(point.subarray(1, 1 + curve.size)), y: b64(point.subarray(1 + curve.size)) }, curve.hash, Buffer.concat(both))
  } catch {
    return false
  }
}

/** An ECDSA signature as OpenSSL writes it (two numbers in DER), as SSH does. */
export function fromDer(der: Buffer): Buffer {
  let at = der[1] & 0x80 ? 2 + (der[1] & 0x7f) : 2
  const number = (): Buffer => {
    const n = der[at + 1]
    const bytes = der.subarray(at + 2, at + 2 + n)
    at += 2 + n
    return str(bytes)
  }
  return Buffer.concat([number(), number()])
}
