import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { closeSync, fsyncSync, lstatSync, openSync, readdirSync, readFileSync, writeSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { ServersError } from '@shared/servers/words'
import type { SecretStore } from '../parts'

/**
 * Private keys, passwords and passphrases at rest (docs/agents/servers.md "2. Keys"). Each is a row of `secrets`,
 * sealed with AES-256-GCM under a random key of its own file beside the database. That file is what the computer
 * protects: on the box its folder belongs to a user no thread runs as; on a Mac and a PC the Keychain or DPAPI wraps
 * it. Where the protection is missing nothing is kept: `set` throws, and there is no weaker way round it.
 *
 * A key file that no longer opens (a folder copied to another computer, a lost Keychain) is left alone and a new one
 * is made beside it, so what it sealed can still open if its protection comes back.
 */
export interface Protection {
  /** why nothing may be kept here, in words, or null */
  refusal(): string | null
  wrap(key: Buffer): Buffer
  /** throws when this user on this computer cannot open it */
  unwrap(wrapped: Buffer): Buffer
}

/** The Linux user the box's service runs as (scripts/box/86-docket-servers.sh). */
export const SERVICE_USER = 'docket-servers'

/** The box: a folder no other user reads, and never the user Docket and its threads run as. A test names its own user. */
export function boxProtection(dir: string, user = SERVICE_USER): Protection {
  const refusal = (): string | null => {
    if (userInfo().username !== user) return `keys are kept only by the user ${user}`
    const at = lstatSync(dir, { throwIfNoEntry: false })
    if (!at?.isDirectory() || at.uid !== process.getuid?.() || (at.mode & 0o077) !== 0) return 'its folder is open to other users'
    return null
  }
  return { refusal, wrap: (key) => Buffer.from(key), unwrap: (wrapped) => Buffer.from(wrapped) }
}

/** What Electron's `safeStorage` gives; the service's entry hands it in, since nothing here imports Electron. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(sealed: Buffer): string
}

/**
 * On Windows `safeStorage` seals with a key of its profile's, which DPAPI wraps, and Chromium writes that key down ten
 * seconds after it made it, or as the process ends. A service that was killed before, by a crash or by Docket's own
 * installer, left keys that nothing could open (seen on Windows 11, 2026-12-25).
 */
export function windowsKeyKept(profile: string): boolean {
  try {
    const key = (JSON.parse(readFileSync(join(profile, 'Local State'), 'utf8')) as { os_crypt?: { encrypted_key?: unknown } }).os_crypt?.encrypted_key
    return typeof key === 'string' && key.length > 0
  } catch {
    return false
  }
}

/** A Mac's Keychain or a PC's DPAPI. On Linux `safeStorage` may seal with a fixed password, so there it is refused. `kept`: whether what seals is on the disk. */
export function safeStorageProtection(store: SafeStorageLike, platform: NodeJS.Platform = process.platform, kept: () => boolean = () => true): Protection {
  return {
    refusal: () => {
      if (platform !== 'darwin' && platform !== 'win32') return 'this computer has no Keychain'
      if (!store.isEncryptionAvailable()) return platform === 'darwin' ? 'the Keychain is not open' : 'Windows did not offer its protection'
      return kept() ? null : 'its own key is not on the disk yet. Try again in a few seconds'
    },
    wrap: (key) => store.encryptString(key.toString('base64')),
    unwrap: (wrapped) => Buffer.from(store.decryptString(wrapped), 'base64')
  }
}

const SEAL_FILE = /^seal-\d+-[0-9a-f]{8}\.key$/
const KEY_BYTES = 32

export function openSecretStore(o: { db: DatabaseSync; dir: string; protection: Protection; now?: () => number }): SecretStore {
  const { db, dir, protection } = o
  const now = o.now ?? Date.now
  db.exec('CREATE TABLE IF NOT EXISTS secrets (ref TEXT PRIMARY KEY, seal TEXT NOT NULL, nonce BLOB NOT NULL, tag BLOB NOT NULL, sealed BLOB NOT NULL, at INTEGER NOT NULL)')
  /** typed and not to be kept */
  const held = new Map<string, Buffer>()
  const opened = new Map<string, Buffer>()

  const mayKeep = (): void => {
    const why = protection.refusal()
    if (why) throw new ServersError('failed', {}, `Docket keeps no key or password on this computer: ${why}.`)
  }
  const sealKey = (file: string): Buffer | null => {
    const had = opened.get(file)
    if (had) return had
    if (!SEAL_FILE.test(file) || protection.refusal()) return null
    try {
      const key = protection.unwrap(readFileSync(join(dir, file)))
      if (key.length !== KEY_BYTES) return null
      opened.set(file, key)
      return key
    } catch {
      return null
    }
  }
  /** The newest one that opens, else a new one, on the disk before anything is sealed with it. */
  const current = (): { file: string; key: Buffer } => {
    for (const file of readdirSync(dir).filter((f) => SEAL_FILE.test(f)).sort().reverse()) {
      const key = sealKey(file)
      if (key) return { file, key }
    }
    const key = randomBytes(KEY_BYTES)
    const file = `seal-${now()}-${randomBytes(4).toString('hex')}.key`
    const wrapped = protection.wrap(key)
    if (!protection.unwrap(wrapped).equals(key)) throw new ServersError('failed', {}, 'Docket keeps no key or password on this computer: its protection did not give back what it was given.')
    const fd = openSync(join(dir, file), 'wx', 0o600)
    try {
      writeSync(fd, wrapped)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    if (process.platform !== 'win32') {
      // its name too: a row sealed under a file that a power cut lost would never open
      const folder = openSync(dir, 'r')
      fsyncSync(folder)
      closeSync(folder)
    }
    opened.set(file, key)
    return { file, key }
  }
  /** Bound to its place: a row's bytes moved to another ref do not open. */
  const bound = (ref: string, file: string): Buffer => Buffer.from(`${ref}\0${file}`)
  const forget = (ref: string): void => {
    held.get(ref)?.fill(0)
    held.delete(ref)
  }

  return {
    get(ref) {
      const typed = held.get(ref)
      if (typed) {
        const copy = Buffer.from(typed)
        // a password typed for one sign-in is spent by it; a passphrase opens its key until the service ends
        if (ref.startsWith('server:')) forget(ref)
        return copy
      }
      const row = db.prepare('SELECT seal, nonce, tag, sealed FROM secrets WHERE ref = ?').get(ref) as { seal: string; nonce: Uint8Array; tag: Uint8Array; sealed: Uint8Array } | undefined
      if (!row) return null
      const key = sealKey(row.seal)
      try {
        if (!key) throw new Error('no seal key')
        const open = createDecipheriv('aes-256-gcm', key, row.nonce, { authTagLength: 16 })
        open.setAAD(bound(ref, row.seal))
        open.setAuthTag(row.tag)
        return Buffer.concat([open.update(row.sealed), open.final()])
      } catch {
        throw new ServersError('failed', {}, `What Docket keeps for this no longer opens on this computer${protection.refusal() ? `: ${protection.refusal()}` : ''}.`)
      }
    },
    set(ref, value, keep) {
      if (!keep) {
        forget(ref)
        held.set(ref, Buffer.from(value))
        return
      }
      mayKeep()
      const { file, key } = current()
      const nonce = randomBytes(12)
      const seal = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 })
      seal.setAAD(bound(ref, file))
      const sealed = Buffer.concat([seal.update(value), seal.final()])
      db.prepare('INSERT OR REPLACE INTO secrets (ref, seal, nonce, tag, sealed, at) VALUES (?, ?, ?, ?, ?, ?)').run(ref, file, nonce, seal.getAuthTag(), sealed, now())
      forget(ref)
    },
    delete(ref) {
      forget(ref)
      db.prepare('DELETE FROM secrets WHERE ref = ?').run(ref)
    }
  }
}
