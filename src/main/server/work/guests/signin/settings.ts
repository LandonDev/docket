import type { DatabaseSync } from 'node:sqlite'
import { vault } from 'aliax-core'
import { ADDON_SERVICE } from '@shared/addonGrant'
import { SIGNIN_CLIENT_ID, SIGNIN_SECRET, SIGNIN_WAYS, SIGNIN_WORDS, type GuestSigninSettings, type GuestSigninWay, type SigninWay } from '@shared/work/guestSignin'

/**
 * Where a sign-in way's client is kept on the host that serves guest links (docs/agents/work-guests.md "Sign-in").
 * The client id, which every sign-in address shows anyway, is a row of this host's `settings`. The client secret is
 * a bare sealed secret in this host's vault with no profile entry (as `~guest-address-key`, guests/addressKey.ts):
 * the account sync walks profiles and never sends it, it is in no settings row and no message to the Work service,
 * and no call reads it back. Only the code exchange (signin/provider.ts) takes it out, to send to the provider.
 */

export const signinSecretName = (way: SigninWay): string => `~guest-signin-${way}`
export const signinIdSetting = (way: SigninWay): string => `work.guests.signin.${way}.clientId`

export interface SigninSecrets {
  /** the secret kept for a way; null for none, or where the vault cannot be read */
  get(way: SigninWay): string | null
  /** keeps a way's secret; null takes it away */
  set(way: SigninWay, secret: string | null): void
}

export const vaultSigninSecrets: SigninSecrets = {
  get(way) {
    try {
      return vault.readSecret(ADDON_SERVICE, signinSecretName(way)) || null
    } catch {
      return null
    }
  },
  // The vault has no delete for a bare secret: an empty one reads as none.
  set: (way, secret) => vault.saveSecret(ADDON_SERVICE, signinSecretName(way), secret ?? '')
}

/** Secrets in memory, for tests and an in-process proof. */
export function memorySigninSecrets(): SigninSecrets & { held: Map<SigninWay, string> } {
  const held = new Map<SigninWay, string>()
  return { held, get: (way) => held.get(way) ?? null, set: (way, secret) => void (secret ? held.set(way, secret) : held.delete(way)) }
}

let current: SigninSecrets = vaultSigninSecrets
/** What a runtime takes when it is handed none: the vault's, unless a test or a proof put its own (`setSigninSecrets`). */
export const hostSigninSecrets: SigninSecrets = { get: (way) => current.get(way), set: (way, secret) => current.set(way, secret) }
export const setSigninSecrets = (secrets: SigninSecrets | null): void => void (current = secrets ?? vaultSigninSecrets)

const setting = (db: DatabaseSync, key: string): string => {
  try {
    return (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value?: string } | undefined)?.value?.trim() ?? ''
  } catch {
    return ''
  }
}

/** A way's client, when it has both an id and a secret: what turns the way on. */
export function signinClient(db: DatabaseSync, secrets: SigninSecrets, way: SigninWay): { clientId: string; secret: string } | null {
  const clientId = setting(db, signinIdSetting(way))
  const secret = clientId ? secrets.get(way) : null
  return clientId && secret ? { clientId, secret } : null
}

/** What his Settings read: each way's id and whether a secret is kept. Never the secret. */
export function signinRead(db: DatabaseSync, secrets: SigninSecrets, redirect: string | null): GuestSigninSettings {
  const way = (w: SigninWay): GuestSigninWay => ({ clientId: setting(db, signinIdSetting(w)), secretSet: !!secrets.get(w) })
  return { redirect, google: way('google'), microsoft: way('microsoft') }
}

/**
 * His paste for one way. An id with a secret turns the way on; the same id alone keeps the secret already kept;
 * a new id needs its own secret, and is refused without one; an empty id takes the way off, its secret with it.
 * Throws in words a dialog shows.
 */
export function signinWrite(db: DatabaseSync, secrets: SigninSecrets, o: { way: SigninWay; clientId: string; secret?: string }): void {
  if (!SIGNIN_WAYS.includes(o.way)) throw new Error('No such way of signing in.')
  const clientId = o.clientId.trim()
  const secret = o.secret?.trim() ?? ''
  if (!clientId) {
    db.prepare('DELETE FROM settings WHERE key = ?').run(signinIdSetting(o.way))
    if (secrets.get(o.way)) secrets.set(o.way, null)
    return
  }
  if (!SIGNIN_CLIENT_ID.test(clientId)) throw new Error(SIGNIN_WORDS.badId)
  if (secret && !SIGNIN_SECRET.test(secret)) throw new Error(SIGNIN_WORDS.badSecret)
  // A secret is one client's: a new ID never rides on the secret kept for the ID before it.
  if (!secret && (!secrets.get(o.way) || clientId !== setting(db, signinIdSetting(o.way)))) throw new Error(SIGNIN_WORDS.noSecret)
  // The secret first: an id is never kept beside a secret that could not be.
  if (secret) secrets.set(o.way, secret)
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(signinIdSetting(o.way), clientId)
}
