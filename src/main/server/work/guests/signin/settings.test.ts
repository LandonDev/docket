import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configure, vault } from 'aliax-core'
import { ADDON_SERVICE } from '@shared/addonGrant'
import { AccountSync } from '../../../remote/accountSync'
import { ADDRESS_KEY_NAME } from '../addressKey'
import { memorySigninSecrets, signinClient, signinIdSetting, signinRead, signinSecretName, signinWrite, vaultSigninSecrets } from './settings'

/*
 * Where a sign-in client is kept (docs/agents/work-guests.md "Sign-in"): the id in this host's settings, the secret
 * in this host's vault as a bare secret the account sync never sends. A vault of the test's own, in a temp folder.
 */

// No Keychain in tests.
vi.mock('aliax-core/keychain', () => ({
  readPassword: async () => {
    throw new Error('no keychain in tests')
  },
  writePassword: async () => {}
}))

const SECRET = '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1'
let dataDir = ''
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'tc-signin-vault-'))
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(dataDir, { recursive: true, force: true })
})

function db(): DatabaseSync {
  const d = new DatabaseSync(':memory:')
  d.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)')
  return d
}

describe('a sign-in client’s secret', () => {
  it('is a bare secret of this host’s vault that the account sync never sends', async () => {
    vi.useFakeTimers()
    const peer = { id: 'env_mac', env: { id: 'env_mac', name: 'Mac' }, connected: true, lastSyncAt: null, lastError: null, request: vi.fn(async () => ({ transfers: [] })) }
    const sent: unknown[] = []
    const rows = new Map<string, string>()
    const sync = new AccountSync({
      environmentId: 'env_box',
      store: { getSetting: (key: string) => rows.get(key) ?? null, setSetting: (key: string, value: string | null) => void (value === null ? rows.delete(key) : rows.set(key, value)) },
      peers: { get: () => peer as never, all: () => [peer] as never },
      nudge: () => {},
      log: () => {},
      liveAccountId: async () => null,
      activate: async () => {}
    })
    // The vault's hooks reach the sync as aliax.ts wires them in the app, and a window is listening for pushes.
    configure({ dataDir, fetch: async (url) => Promise.reject(new Error(`unexpected fetch ${String(url)}`)), secrets: { mode: 'fileKey', path: join(dataDir, 'vault.key') }, environmentId: 'env_box', hooks: { onSecretSaved: sync.onSecretSaved, askOwner: sync.askOwner } })
    const unsubscribe = sync.subscribe((push: unknown) => sent.push(push), 'env_mac')
    try {
      for (const way of ['google', 'microsoft'] as const) vaultSigninSecrets.set(way, `${SECRET}-${way}`)
      // Past the sync's debounce, and a full pass of everything it would send a peer.
      await vi.advanceTimersByTimeAsync(5_000)
      await sync.syncAll().catch(() => {})
      await vi.advanceTimersByTimeAsync(5_000)
      // Named as the address key is: a `~` name, and no profile row for the sync to walk.
      expect(signinSecretName('google')).toBe('~guest-signin-google')
      expect(signinSecretName('microsoft')).toBe('~guest-signin-microsoft')
      expect(ADDRESS_KEY_NAME.startsWith('~')).toBe(true)
      expect(vault.profiles(ADDON_SERVICE)).toEqual([])
      expect(JSON.stringify([sent, peer.request.mock.calls])).not.toContain(SECRET)
      for (const call of peer.request.mock.calls) expect(JSON.stringify(call)).not.toContain('guest-signin')
      // Kept: read back by the host's own code alone, and sealed on disk.
      expect(vaultSigninSecrets.get('google')).toBe(`${SECRET}-google`)
      const onDisk = readdirSync(dataDir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(join(f.parentPath, f.name)).toString('latin1')).join('\n')
      expect(onDisk).not.toContain(SECRET)
      // Taken away: an empty secret reads as none.
      vaultSigninSecrets.set('google', null)
      expect(vaultSigninSecrets.get('google')).toBeNull()
      expect(vaultSigninSecrets.get('microsoft')).toBe(`${SECRET}-microsoft`)
    } finally {
      unsubscribe()
      sync.close()
    }
  })

  it('turns a way on only beside its client id, and goes when the id does', () => {
    const d = db()
    const secrets = memorySigninSecrets()
    expect(signinRead(d, secrets, null)).toEqual({ redirect: null, google: { clientId: '', secretSet: false }, microsoft: { clientId: '', secretSet: false } })
    expect(signinClient(d, secrets, 'google')).toBeNull()
    // A secret that could not be kept keeps no id either.
    const broken = { get: () => null, set: () => void (() => { throw new Error('the vault is locked') })() }
    expect(() => signinWrite(d, broken, { way: 'google', clientId: 'an-id.apps.googleusercontent.com', secret: SECRET })).toThrow('the vault is locked')
    expect(d.prepare('SELECT COUNT(*) AS n FROM settings').get()).toEqual({ n: 0 })
    signinWrite(d, secrets, { way: 'google', clientId: '  an-id.apps.googleusercontent.com ', secret: ` ${SECRET} ` })
    expect(signinClient(d, secrets, 'google')).toEqual({ clientId: 'an-id.apps.googleusercontent.com', secret: SECRET })
    expect(signinClient(d, secrets, 'microsoft')).toBeNull()
    // What Settings reads holds no secret, only that one is kept.
    const read = signinRead(d, secrets, 'https://share.example/g/auth/callback')
    expect(read).toEqual({ redirect: 'https://share.example/g/auth/callback', google: { clientId: 'an-id.apps.googleusercontent.com', secretSet: true }, microsoft: { clientId: '', secretSet: false } })
    expect(JSON.stringify([read, d.prepare('SELECT * FROM settings').all()])).not.toContain(SECRET)
    expect(d.prepare('SELECT key FROM settings').all()).toEqual([{ key: signinIdSetting('google') }])
    // A secret with its id gone is no client; an empty id forgets both.
    d.prepare('DELETE FROM settings').run()
    expect(signinClient(d, secrets, 'google')).toBeNull()
    signinWrite(d, secrets, { way: 'google', clientId: '' })
    expect(secrets.held.size).toBe(0)
    expect(() => signinWrite(d, secrets, { way: 'hub' as never, clientId: 'x'.repeat(10), secret: SECRET })).toThrow('No such way of signing in.')
  })
})
