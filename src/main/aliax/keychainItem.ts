import { spawnSync, type SpawnSyncOptions } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import type { SecretsMode } from 'aliax-core'

/** One run of `/usr/bin/security`: its exit code, null when it timed out, was killed or never started. */
export type SecurityRun = (args: string[], input?: string) => { status: number | null }

/** `security` exits with the low byte of the OSStatus: errSecItemNotFound (-25300) is 44, errSecDuplicateItem (-25299) 45. */
const NOT_FOUND = 44
const DUPLICATE = 45

/**
 * The real tool. Its own session (`detached`, so setsid) leaves it no
 * controlling terminal, so `-w` given last reads the password from stdin
 * (getpass(3) falls back to stdin when /dev/tty cannot be opened) and the
 * password never sits in argv. Nothing it prints is kept.
 */
const runSecurity: SecurityRun = (args, input) => {
  // spawnSync honours `detached` (libuv's setsid) though @types/node leaves it off SpawnSyncOptions.
  const options: SpawnSyncOptions & { detached: boolean } = { input, detached: true, stdio: ['pipe', 'ignore', 'ignore'], timeout: 10_000 }
  return { status: spawnSync('/usr/bin/security', args, options).status }
}

/** What the ensure step found: null when the vault does not use the Keychain. */
export type SafeStorageItem = 'found' | 'made' | 'raced' | 'unsure' | 'failed' | null

/**
 * Make the Keychain item Electron's safeStorage would, when a Mac has never
 * run Aliax: service `<app> Safe Storage`, account `<app> Key` (Electron's
 * rule outside the Mac App Store), a password of 16 random bytes in base64.
 * Aliax installed later finds and uses this same item. Only a certain "not
 * found" makes one: a locked Keychain, a denied prompt or a timeout changes
 * nothing, and the vault stays locked as before. No existing item is ever
 * updated or replaced, since a wrong key strands every sealed secret.
 */
export function ensureSafeStorageItem(mode: SecretsMode, run: SecurityRun = runSecurity): SafeStorageItem {
  if (mode.mode !== 'chromiumKey') return null
  const item = mode.keychainItem
  const app = /^(.+) Safe Storage$/.exec(item)?.[1]
  // No -w: attributes only, so no prompt for the secret.
  const look = run(['find-generic-password', '-s', item]).status
  if (look === 0) return 'found'
  if (look !== NOT_FOUND || !app) return 'unsure'
  const password = randomBytes(16).toString('base64')
  // No -U, so an item made meanwhile is never overwritten; -w last prompts twice, answered on stdin.
  const added = run(['add-generic-password', '-s', item, '-a', `${app} Key`, '-l', item, '-w'], `${password}\n${password}\n`).status
  const there = (): boolean => run(['find-generic-password', '-s', item]).status === 0
  if (added === 0) return there() ? 'made' : 'failed'
  if (added === DUPLICATE && there()) return 'raced'
  return 'failed'
}
