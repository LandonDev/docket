import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { boxProtection, openSecretStore, safeStorageProtection, windowsKeyKept, type Protection, type SafeStorageLike } from './secretStore'

const SECRET = 'correct horse battery staple'
let dir: string
let db: DatabaseSync
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'docket-seal-'))
  db = new DatabaseSync(join(dir, 'servers.db'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})
const me = userInfo().username
/** A Keychain that opens only for the user who sealed. */
const keychain = (owner: string, open = true): SafeStorageLike => ({
  isEncryptionAvailable: () => open,
  encryptString: (plain) => Buffer.from(`${owner}:${Buffer.from(plain).toString('hex')}`),
  decryptString: (sealed) => {
    const [who, hex] = sealed.toString().split(':')
    if (who !== owner) throw new Error('not yours')
    return Buffer.from(hex, 'hex').toString()
  }
})
const store = (protection: Protection, now?: () => number): ReturnType<typeof openSecretStore> => openSecretStore({ db, dir, protection, now })
const onDisk = (): string => readdirSync(dir).map((f) => readFileSync(join(dir, f), 'latin1')).join('\n')

describe('the sealed store', () => {
  it('gives back what it kept after a restart, and no file holds it in the clear', () => {
    store(boxProtection(dir, me)).set('server:a', Buffer.from(SECRET), true)
    expect(store(boxProtection(dir, me)).get('server:a')?.toString()).toBe(SECRET)
    expect(onDisk()).not.toContain(SECRET)
    const key = readdirSync(dir).find((f) => f.endsWith('.key'))!
    if (process.platform !== 'win32') expect(statSync(join(dir, key)).mode & 0o777).toBe(0o600)
    expect(store(boxProtection(dir, me)).get('server:b')).toBeNull()
  })

  it.skipIf(process.platform === 'win32')('keeps nothing as another user, or in a folder others can open', () => {
    expect(() => store(boxProtection(dir)).set('key:a', Buffer.from(SECRET), true)).toThrow(/^servers\/failed: Docket keeps no key or password on this computer: keys are kept only by the user docket-servers/)
    chmodSync(dir, 0o750)
    expect(() => store(boxProtection(dir, me)).set('key:a', Buffer.from(SECRET), true)).toThrow(/open to other users/)
    expect(db.prepare('SELECT count(*) n FROM secrets').get()).toEqual({ n: 0 })
    expect(readdirSync(dir).filter((f) => f.endsWith('.key'))).toEqual([])
  })

  it('keeps nothing where there is no Keychain and no DPAPI', () => {
    expect(() => store(safeStorageProtection(keychain('me', false), 'darwin')).set('key:a', Buffer.from(SECRET), true)).toThrow(/the Keychain is not open/)
    expect(() => store(safeStorageProtection(keychain('me', false), 'win32')).set('key:a', Buffer.from(SECRET), true)).toThrow(/Windows/)
    expect(() => store(safeStorageProtection(keychain('me'), 'linux')).set('key:a', Buffer.from(SECRET), true)).toThrow(/no Keychain/)
  })

  it("keeps nothing on Windows until the key that seals is on the disk, since a kill before that loses all of it", () => {
    const kept = (): boolean => windowsKeyKept(dir)
    const s = store(safeStorageProtection(keychain('me'), 'win32', kept))
    const states = [null, '', '{"os_crypt":{}}', '{"os_crypt":{"encrypted_key":""}}']
    for (const state of states) {
      if (state !== null) writeFileSync(join(dir, 'Local State'), state)
      expect(() => s.set('key:a', Buffer.from(SECRET), true)).toThrow(/its own key is not on the disk yet/)
    }
    writeFileSync(join(dir, 'Local State'), '{"os_crypt":{"encrypted_key":"RFBBUEkB"}}')
    s.set('key:a', Buffer.from(SECRET), true)
    expect(s.get('key:a')?.toString()).toBe(SECRET)
  })

  it('says so when the folder came from another computer, seals anew there, and opens the old again at home', () => {
    let at = 1
    const home = store(safeStorageProtection(keychain('home'), 'darwin'), () => at++)
    home.set('key:old', Buffer.from(SECRET), true)
    const away = store(safeStorageProtection(keychain('away'), 'darwin'), () => at++)
    expect(() => away.get('key:old')).toThrow(/^servers\/failed: What Docket keeps for this no longer opens on this computer\.$/)
    away.set('key:new', Buffer.from('new'), true)
    expect(away.get('key:new')?.toString()).toBe('new')
    expect(store(safeStorageProtection(keychain('home'), 'darwin')).get('key:old')?.toString()).toBe(SECRET)
  })

  it("opens no row that was moved to another name, and none whose key file was changed", () => {
    const s = store(boxProtection(dir, me))
    s.set('server:a', Buffer.from(SECRET), true)
    db.exec("UPDATE secrets SET ref = 'server:mine' WHERE ref = 'server:a'")
    expect(() => s.get('server:mine')).toThrow(/no longer opens/)
    db.exec("UPDATE secrets SET ref = 'server:a'")
    expect(s.get('server:a')?.toString()).toBe(SECRET)
    writeFileSync(join(dir, readdirSync(dir).find((f) => f.endsWith('.key'))!), Buffer.alloc(32, 1))
    expect(() => store(boxProtection(dir, me)).get('server:a')).toThrow(/no longer opens/)
  })

  it('spends a password typed for one sign-in, and holds a passphrase until the service ends', () => {
    const s = store(boxProtection(dir))
    s.set('server:a', Buffer.from(SECRET), false)
    s.set('passphrase:k', Buffer.from(SECRET), false)
    expect(s.get('server:a')?.toString()).toBe(SECRET)
    expect(s.get('server:a')).toBeNull()
    s.get('passphrase:k')!.fill(0)
    expect(s.get('passphrase:k')?.toString()).toBe(SECRET)
    expect(store(boxProtection(dir)).get('passphrase:k')).toBeNull()
    expect(onDisk()).not.toContain(SECRET)
    s.delete('passphrase:k')
    expect(s.get('passphrase:k')).toBeNull()
  })
})
