import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { configure, vault } from 'aliax-core'
import { ADDON_SERVICE } from '@shared/addonGrant'
import { setVaultAside } from '../../aliax/vaultMode'
import { GivenComputer, PINS_NAME, stampedPinsStore, WIPE_SETTING, type SecretStore } from './given'
import { givenHost } from './hostRules'
import { DeviceIdentities, memoryIdentityStore } from './identity'

let dataDir: string
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'tc-given-asks-'))
  configure({
    dataDir,
    fetch: async (url) => {
      throw new Error(`unexpected fetch ${url}`)
    },
    secrets: { mode: 'fileKey', path: join(dataDir, 'vault.key') },
    environmentId: 'env_pc'
  })
})
afterEach(() => {
  givenHost.current = () => false
  givenHost.own = () => false
  rmSync(dataDir, { recursive: true, force: true })
})

interface Rig {
  given: GivenComputer
  settings: Map<string, string>
  ask: (times?: number) => { said: boolean[]; reads: number }
}

/** A computer on the real vault that counts its reads, each of which makes and removes the vault's lock file. */
function rig(over: Partial<SecretStore> | 'its own' = {}): Rig {
  let reads = 0
  const settings = new Map<string, string>()
  const given = new GivenComputer({
    environmentId: 'env_pc',
    store: {
      getSetting: (k) => settings.get(k) ?? null,
      setSetting: (k, v) => void (v === null ? settings.delete(k) : settings.set(k, v)),
      settingsWithPrefix: (p) => [...settings].filter(([k]) => k.startsWith(p))
    },
    identity: new DeviceIdentities(memoryIdentityStore()),
    ...(over === 'its own' ? {} : { pins: { ...stampedPinsStore, read: () => (reads++, stampedPinsStore.read()), ...over } }),
    link: () => null,
    refreshNow: () => {},
    log: () => {}
  })
  given.start()
  return {
    given,
    settings,
    ask: (times = 1) => {
      const before = reads
      const said = new Set(Array.from({ length: times }, () => givenHost.current()))
      return { said: [...said], reads: reads - before }
    }
  }
}

const pin = (given: GivenComputer, generation = 1): Promise<void> =>
  given.pinGiver({ giver: { signPublic: 'a key', name: 'Mac', envId: 'env_mac' }, box: { envId: 'env_box', origin: 'https://box.example' }, boxKey: 'tc_k1.fake', generation })

describe('whether this computer is given, asked often', () => {
  it('reads the vault once for a thousand asks, on a computer that is not given and on one that is', async () => {
    const { given, ask } = rig()
    ask() // makes the vault's folder
    expect(ask(1000)).toEqual({ said: [false], reads: 1 })
    await pin(given)
    expect(ask(1000)).toEqual({ said: [true], reads: 1 })
    // Another secret saved beside it (a refreshed sign-in) asks for no read.
    vault.saveSecret('claude-code', 'mine@x', 'a token')
    expect(ask(1000)).toEqual({ said: [true], reads: 0 })
  })

  it('says yes at the first ask after this computer is set up, and after it is set up again', async () => {
    const { given, ask } = rig()
    expect(ask(3).said).toEqual([false])
    await pin(given)
    expect(ask().said).toEqual([true])
    await pin(given, 2)
    expect(ask().said).toEqual([true])
  })

  it.each<[string, (r: Rig) => unknown]>([
    ['a setup that ended before Allow', (r) => r.given.abandon()],
    ['Remove', (r) => (r.settings.set(WIPE_SETTING, JSON.stringify({ removalId: 'rm_9', at: 1, step: 'forget' })), r.given.wipe('rm_9'))],
    ['Start fresh', (r) => (setVaultAside(dataDir, 1), r.given.startFresh())]
  ])('says no at the first ask after this computer is given up: %s', async (_, giveUp) => {
    const r = rig()
    await pin(r.given)
    expect(r.ask(3).said).toEqual([true])
    await giveUp(r)
    expect(r.ask().said).toEqual([false])
    await pin(r.given, 2)
    expect(r.ask().said).toEqual([true])
  })

  it('says so after its own set up and give up even where the stamp would not move', async () => {
    const { given, ask } = rig({ stamp: () => 'same' })
    expect(ask(3)).toEqual({ said: [false], reads: 1 })
    await pin(given)
    expect(ask(3)).toEqual({ said: [true], reads: 1 })
    await given.abandon()
    expect(ask(3)).toEqual({ said: [false], reads: 1 })
  })

  it('says so at once when another process changes the vault', async () => {
    const { given, ask } = rig()
    await pin(given)
    const pins = vault.readSecret(ADDON_SERVICE, PINS_NAME)!
    ask(3)
    vault.deleteProfile(ADDON_SERVICE, PINS_NAME)
    expect(ask().said).toEqual([false])
    ask(3)
    vault.saveSecret(ADDON_SERVICE, PINS_NAME, pins, 'sync')
    expect(ask().said).toEqual([true])
    // Something else under that name, then the pins again: the same file name, another file.
    vault.saveSecret(ADDON_SERVICE, PINS_NAME, '{}', 'sync')
    expect(ask().said).toEqual([false])
    vault.saveSecret(ADDON_SERVICE, PINS_NAME, pins, 'sync')
    expect(ask().said).toEqual([true])
  })

  it.each([
    ['sets this computer up', false],
    ['gives it up', true]
  ])('is right at the next ask when another process %s while the vault is being read', async (_, before) => {
    await pin(rig().given)
    const pins = vault.readSecret(ADDON_SERVICE, PINS_NAME)!
    if (!before) vault.deleteProfile(ADDON_SERVICE, PINS_NAME)
    let other: (() => void) | null = () => (before ? vault.deleteProfile(ADDON_SERVICE, PINS_NAME) : vault.saveSecret(ADDON_SERVICE, PINS_NAME, pins, 'sync'))
    const { ask } = rig({
      read: () => {
        const was = stampedPinsStore.read()
        other?.()
        other = null
        return was
      }
    })
    expect(ask().said).toEqual([before])
    expect(ask().said).toEqual([!before])
  })

  it('follows the vault set aside for a new one, and put back', async () => {
    const { given, ask } = rig()
    await pin(given)
    ask(3)
    const aside = setVaultAside(dataDir, 1)!
    expect(ask().said).toEqual([false])
    expect(ask().said).toEqual([false])
    for (const part of ['secrets', 'vault.key']) {
      rmSync(join(dataDir, part), { recursive: true, force: true })
      renameSync(join(aside, part), join(dataDir, part))
    }
    expect(ask().said).toEqual([true])
  })

  it.each([
    ['its place gone', false],
    ['an empty folder a reader made in its place', true]
  ])('never takes a vault that is half moved for one without pins: %s', async (_, folder) => {
    const { given, ask } = rig()
    ask(3) // not given, and kept
    // Another process pins, and is cut off while it moves the vault to a new key: the set is aside.
    await pin(rig().given)
    givenHost.current = () => given.isGiven()
    renameSync(join(dataDir, 'secrets'), join(dataDir, 'secrets.old'))
    if (folder) mkdirSync(join(dataDir, 'secrets'))
    expect(ask().said).toEqual([true])
  })

  it('keeps no answer from a vault that would not open', async () => {
    const { given, ask } = rig()
    await pin(given)
    const key = readFileSync(join(dataDir, 'vault.key'), 'utf8')
    writeFileSync(join(dataDir, 'vault.key'), 'garbage')
    expect(ask(3)).toEqual({ said: [false], reads: 3 })
    // Nothing about the pins' own file moved: only the key came back.
    writeFileSync(join(dataDir, 'vault.key'), key)
    expect(ask(3)).toEqual({ said: [true], reads: 1 })
  })

  it('keeps its answer on the store a computer runs on', async () => {
    const { given, ask } = rig('its own')
    await pin(given)
    expect(ask().said).toEqual([true])
    // A read would fail now, and say no.
    writeFileSync(join(dataDir, 'vault.key'), 'garbage')
    expect(ask(3).said).toEqual([true])
  })

  it('asks a store with no stamp every time', () => {
    const { ask } = rig({ stamp: undefined })
    expect(ask(5)).toEqual({ said: [false], reads: 5 })
  })
})
