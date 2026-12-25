import { createHash, createPrivateKey } from 'node:crypto'
import { utils, type ParsedKey } from 'ssh2'
import type { ServerKey } from '@shared/contract-servers'

/**
 * A key's bytes: made, read, and told apart (docs/agents/servers.md "2. Keys"). What goes wrong is one of a few words
 * of our own (`KeyTextError`): no message of a parser, and nothing of the text, leaves here.
 */
export type KeyTextFault = 'locked' | 'wrong-passphrase' | 'not-a-key' | 'public' | 'hardware' | 'unsupported'
export class KeyTextError extends Error {
  constructor(readonly fault: KeyTextFault) {
    super(fault)
    this.name = 'KeyTextError'
  }
}

/** Whether a private key's text is sealed by a passphrase, whatever its format. */
export function isEncrypted(text: Buffer): boolean {
  const words = text.toString('latin1')
  const openssh = /-----BEGIN OPENSSH PRIVATE KEY-----([\s\S]*?)-----END/.exec(words)
  if (openssh) {
    const bytes = Buffer.from(openssh[1], 'base64')
    const at = 'openssh-key-v1\0'.length
    if (bytes.length < at + 4) return false
    const cipher = bytes.subarray(at + 4, at + 4 + bytes.readUInt32BE(at)).toString('latin1')
    bytes.fill(0)
    return cipher !== 'none'
  }
  const ppk = /^Encryption: *(\S+)/m.exec(words)
  if (/^PuTTY-User-Key-File-/m.test(words) && ppk) return ppk[1] !== 'none'
  return /-----BEGIN ENCRYPTED PRIVATE KEY-----|^Proc-Type: *4,ENCRYPTED/m.test(words)
}

/** An Ed25519 key read by Node (PKCS#8), written the way OpenSSH does, which is the way ssh2 reads. */
function opensshEd25519(seed: Buffer, pub: Buffer): string {
  const str = (b: Buffer | string): Buffer => {
    const bytes = Buffer.from(b as string)
    const n = Buffer.alloc(4)
    n.writeUInt32BE(bytes.length)
    return Buffer.concat([n, bytes])
  }
  const blob = Buffer.concat([str('ssh-ed25519'), str(pub)])
  let inner = Buffer.concat([Buffer.alloc(8, 7), blob, str(Buffer.concat([seed, pub])), str('')])
  inner = Buffer.concat([inner, Buffer.from(Array.from({ length: (8 - (inner.length % 8)) % 8 }, (_, i) => i + 1))])
  const all = Buffer.concat([Buffer.from('openssh-key-v1\0'), str('none'), str('none'), str(''), Buffer.from([0, 0, 0, 1]), str(blob), str(inner)])
  return `-----BEGIN OPENSSH PRIVATE KEY-----\n${all.toString('base64').replace(/.{70}/g, '$&\n')}\n-----END OPENSSH PRIVATE KEY-----\n`
}

/** PKCS#8, which ssh2 does not read. */
function throughNode(text: Buffer, passphrase: Buffer | null): ParsedKey | null {
  if (!/-----BEGIN (ENCRYPTED )?PRIVATE KEY-----/.test(text.toString('latin1'))) return null
  const key = createPrivateKey({ key: text, format: 'pem', ...(passphrase ? { passphrase } : {}) })
  const kind = key.asymmetricKeyType
  if (kind === 'ed25519') {
    const jwk = key.export({ format: 'jwk' }) as { d: string; x: string }
    return utils.parseKey(opensshEd25519(Buffer.from(jwk.d, 'base64url'), Buffer.from(jwk.x, 'base64url'))) as ParsedKey
  }
  if (kind === 'rsa') return utils.parseKey(key.export({ type: 'pkcs1', format: 'pem' })) as ParsedKey
  if (kind === 'ec') return utils.parseKey(key.export({ type: 'sec1', format: 'pem' })) as ParsedKey
  throw new KeyTextError('unsupported')
}

/** Opens a private key's text. A slow passphrase takes hundreds of milliseconds here: keep what it answers. */
export function openKey(text: Buffer, passphrase: Buffer | null): ParsedKey {
  const sealed = isEncrypted(text)
  if (sealed && !passphrase) throw new KeyTextError('locked')
  let read: ParsedKey | Error | null
  try {
    read = throughNode(text, sealed ? passphrase : null) ?? utils.parseKey(text, sealed ? passphrase! : undefined)
    // OpenSSH's newer format is answered as a list, by its types' word one key
    if (Array.isArray(read)) read = read[0] as ParsedKey
  } catch (err) {
    if (err instanceof KeyTextError) throw err
    throw new KeyTextError(sealed ? 'wrong-passphrase' : 'not-a-key')
  }
  if (read instanceof Error) {
    if (/\bsk-/.test(read.message)) throw new KeyTextError('hardware')
    if (/unsupported (cipher|kdf|openssh private)/i.test(read.message)) throw new KeyTextError('unsupported')
    throw new KeyTextError(sealed ? 'wrong-passphrase' : 'not-a-key')
  }
  if (!read.isPrivateKey()) throw new KeyTextError('public')
  if (!kindOf(read.type)) throw new KeyTextError('unsupported')
  return read
}

const kindOf = (type: string): ServerKey['kind'] | null => (type === 'ssh-ed25519' ? 'ed25519' : type === 'ssh-rsa' ? 'rsa' : type.startsWith('ecdsa-sha2-nistp') ? 'ecdsa' : null)

/** `SHA256:…`, as `ssh-keygen -l` prints it, of a public key's bytes: a login's or a host's. */
export const fingerprintOf = (blob: Buffer): string => `SHA256:${createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`

/** What may be told of a key. The comment is of a few plain letters: the line is written into files on servers. */
export function publicOf(key: ParsedKey, name: string): Pick<ServerKey, 'kind' | 'fingerprint' | 'publicKey'> {
  const blob = key.getPublicSSH()
  const comment = `docket-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'key'}`
  return { kind: kindOf(key.type)!, fingerprint: fingerprintOf(blob), publicKey: `${key.type} ${blob.toString('base64')} ${comment}` }
}

/** A new key's text, off the service's own loop: RSA 4096 takes a second or more. */
export function makeKeyText(kind: 'ed25519' | 'rsa'): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const done = (err: Error | null, pair: { private: string }): void => (err ? reject(new KeyTextError('unsupported')) : resolve(Buffer.from(pair.private)))
    if (kind === 'rsa') utils.generateKeyPair('rsa', { bits: 4096 }, done)
    else utils.generateKeyPair('ed25519', {}, done)
  })
}
