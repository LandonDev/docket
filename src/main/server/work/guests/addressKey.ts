import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { vault } from 'aliax-core'
import { ADDON_SERVICE } from '@shared/addonGrant'

/**
 * The key that seals each guest link's secret in its row (store.ts `secret_sealed`), so the host can give the owner
 * a link's address again, every time he asks, and never a thread. It lives in this host's vault as a bare sealed
 * secret with no profile entry (as LifeOS's device token, lifeos/deviceToken.ts), so the account sync never sends it
 * to another host: the database alone holds no address, the database and this host's vault together hold them all.
 * Where the vault cannot be read (a test's process, a broken vault) there is no key: a link's address is then shown
 * once, as before.
 */
export const ADDRESS_KEY_NAME = '~guest-address-key'

export interface AddressKey {
  /** the 32-byte key, made on first use; null where none can be kept */
  get(): Buffer | null
}

let warned = false
export const vaultAddressKey: AddressKey = {
  get() {
    try {
      const held = vault.readSecret(ADDON_SERVICE, ADDRESS_KEY_NAME)
      if (held) return Buffer.from(held, 'base64url')
      const made = randomBytes(32)
      vault.saveSecret(ADDON_SERVICE, ADDRESS_KEY_NAME, made.toString('base64url'))
      return made
    } catch {
      if (!warned) console.warn('[work] guests: the address key could not be kept in the vault; new addresses are shown once')
      warned = true
      return null
    }
  }
}

/** A key in memory, for tests and an in-process proof. */
export const memoryAddressKey = (key: Buffer | null = randomBytes(32)): AddressKey => ({ get: () => key })

let current: AddressKey = vaultAddressKey
/** The key a store takes when it is handed none: the vault's, unless a test or a proof put its own (`setAddressKey`). */
export const hostAddressKey: AddressKey = { get: () => current.get() }
export const setAddressKey = (key: AddressKey | null): void => void (current = key ?? vaultAddressKey)

/** A link's secret sealed to its id (AES-256-GCM, the id as associated data): a blob moved to another row opens nothing. */
export function seal(key: Buffer, id: string, secret: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(id, 'utf8'))
  const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')
}

/** The secret back, or null for a blob that does not open with this key and id. */
export function unseal(key: Buffer, id: string, sealed: string): string | null {
  try {
    const raw = Buffer.from(sealed, 'base64url')
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12))
    decipher.setAAD(Buffer.from(id, 'utf8'))
    decipher.setAuthTag(raw.subarray(12, 28))
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}
