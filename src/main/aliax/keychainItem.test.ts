import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { configure, vault } from 'aliax-core'
import { ensureSafeStorageItem, type SecurityRun } from './keychainItem'
import { secretsModeFor, type SafeStorageLike } from './vaultMode'

const ITEM = 'aliax Safe Storage'
const MAC = { mode: 'chromiumKey', keychainItem: ITEM } as const

/** A Keychain in memory, speaking `security`'s exit codes; never the real tool. */
function fakeKeychain(opts: { look?: number | null; add?: number | null; appearsDuringAdd?: boolean } = {}) {
  const items = new Map<string, { account: string; label: string; password: string }>()
  const calls: { args: string[]; input?: string }[] = []
  const run: SecurityRun = (args, input) => {
    calls.push({ args, input })
    const service = args[args.indexOf('-s') + 1]
    if (args[0] === 'find-generic-password') {
      if (opts.look !== undefined && calls.length === 1) return { status: opts.look }
      return { status: items.has(service) ? 0 : 44 }
    }
    if (args[0] === 'add-generic-password') {
      if (args.includes('-U')) throw new Error('never update an item')
      if (opts.appearsDuringAdd) items.set(service, { account: 'aliax Key', label: service, password: 'theirs' })
      if (opts.add !== undefined) return { status: opts.add }
      if (items.has(service)) return { status: 45 }
      // -w last: getpass reads it twice from stdin.
      const [first, second] = (input ?? '').split('\n')
      if (args.at(-1) !== '-w' || !first || first !== second) return { status: 1 }
      items.set(service, { account: args[args.indexOf('-a') + 1], label: args[args.indexOf('-l') + 1], password: first })
      return { status: 0 }
    }
    throw new Error(`unexpected security ${args[0]}`)
  }
  return { items, calls, run: vi.fn(run) }
}

const adds = (calls: { args: string[] }[]): number => calls.filter((c) => c.args[0] === 'add-generic-password').length

/** No argv, message or result may hold the password. */
function expectNoPassword(k: ReturnType<typeof fakeKeychain>, ...seen: unknown[]): void {
  for (const { password } of k.items.values()) {
    for (const c of k.calls) expect(c.args.join(' ')).not.toContain(password)
    for (const s of seen) expect(JSON.stringify(s) ?? '').not.toContain(password)
  }
}

const dirs: string[] = []
afterEach(() => {
  vault.resetKeyCache()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('ensureSafeStorageItem', () => {
  it('makes the item safeStorage would on a Mac that never ran Aliax, and the vault opens with it', () => {
    const k = fakeKeychain()
    const result = ensureSafeStorageItem(MAC, k.run)
    expect(result).toBe('made')
    expect(adds(k.calls)).toBe(1)
    const made = k.items.get(ITEM)!
    expect(made.account).toBe('aliax Key')
    expect(made.label).toBe(ITEM)
    expect(Buffer.from(made.password, 'base64')).toHaveLength(16)
    expect(Buffer.from(made.password, 'base64').toString('base64')).toBe(made.password)
    // The first look never asks for the secret.
    expect(k.calls[0].args).toEqual(['find-generic-password', '-s', ITEM])
    expectNoPassword(k, result)

    // The core reads that password as its key: a secret seals and opens under it.
    const dataDir = mkdtempSync(join(tmpdir(), 'tc-keychain-item-'))
    dirs.push(dataDir)
    configure({ dataDir, fetch: async () => new Response(), secrets: MAC })
    vault.useFixedChromiumKey(ITEM, vault.deriveChromiumKey(made.password))
    vault.saveSecret('codex', 'fake', 'x')
    expect(vault.vaultLocked()).toBe(false)
    expect(vault.readSecret('codex', 'fake')).toBe('x')
  })

  it('adds nothing when the item is there', () => {
    const k = fakeKeychain()
    k.items.set(ITEM, { account: 'aliax Key', label: ITEM, password: 'his' })
    expect(ensureSafeStorageItem(MAC, k.run)).toBe('found')
    expect(k.run).toHaveBeenCalledTimes(1)
    expect(k.items.get(ITEM)!.password).toBe('his')
  })

  it('changes nothing on any answer but a certain "not found"', () => {
    // 51: errSecAuthFailed (-25293), 36: errSecInteractionNotAllowed (-25308, a locked Keychain or an SSH session),
    // 128: errSecUserCanceled's byte (-128, a denied prompt), null: a timeout or a kill, 1: any other failure.
    for (const look of [51, 36, 128, null, 1, 2]) {
      const k = fakeKeychain({ look })
      expect(ensureSafeStorageItem(MAC, k.run)).toBe('unsure')
      expect(k.run).toHaveBeenCalledTimes(1)
      expect(k.items.size).toBe(0)
    }
  })

  it('takes an item made meanwhile and never overwrites it', () => {
    const k = fakeKeychain({ appearsDuringAdd: true })
    expect(ensureSafeStorageItem(MAC, k.run)).toBe('raced')
    expect(adds(k.calls)).toBe(1)
    expect(k.items.get(ITEM)!.password).toBe('theirs')
    expect(k.calls.some((c) => c.args.includes('-U'))).toBe(false)
  })

  it('reports a failed add without trying again', () => {
    for (const add of [1, 36, null]) {
      const k = fakeKeychain({ add })
      const result = ensureSafeStorageItem(MAC, k.run)
      expect(result).toBe('failed')
      expect(adds(k.calls)).toBe(1)
      expect(k.items.size).toBe(0)
      expect(JSON.stringify(k.calls.filter((c) => c.args[0] !== 'add-generic-password'))).not.toMatch(/-w/)
    }
  })

  it('never runs security for an isolated vault or off the Mac', () => {
    const store: SafeStorageLike = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() }
    for (const [platform, isolated] of [['darwin', true], ['linux', false], ['linux', true], ['win32', false], ['win32', true]] as const) {
      const k = fakeKeychain()
      expect(ensureSafeStorageItem(secretsModeFor(platform, isolated, store), k.run)).toBeNull()
      expect(k.run).not.toHaveBeenCalled()
    }
    const k = fakeKeychain()
    expect(ensureSafeStorageItem(secretsModeFor('darwin', false, store), k.run)).toBe('made')
  })
})
