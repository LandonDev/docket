import { describe, expect, it } from 'vitest'
import { HARDWARE_STAMP } from '../shared/hardware'
import { cachedHardware, hardwareStamp, machineKey, parseIoreg, parseReg, readHardware, type CachedHardwareDeps, type HardwareDeps } from './hardwareId'
import { SAMPLE_ID, SAMPLE_STAMP } from './hardwareId.sample'

const IOREG = `+-o J714sAP  <class IOPlatformExpertDevice, id 0x100000271, registered, matched, active, busy 0 (95883 ms), retain 40>
    {
      "IOPolledInterface" = "AppleARMWatchdogTimerHibernateHandler is not serializable"
      "IOPlatformUUID" = "${SAMPLE_ID}"
      "manufacturer" = <"Apple Inc.">
      "model" = <"Mac17,11">
      "IOPlatformSerialNumber" = "XXXXXXXXXX"
    }
`
const REG_GUID = `\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography\r\n    MachineGuid    REG_SZ    ${SAMPLE_ID.toLowerCase()}\r\n\r\n`
const REG_MODEL = `\r\nHKEY_LOCAL_MACHINE\\HARDWARE\\DESCRIPTION\\System\\BIOS\r\n    SystemProductName    REG_SZ    Standard PC (Q35 + ICH9, 2009)\r\n\r\n`

const never = async (): Promise<string> => {
  throw new Error('not here')
}
const deps = (over: Partial<HardwareDeps>): Partial<HardwareDeps> => ({ run: never, read: never, env: {}, ...over })

describe('hardwareStamp', () => {
  it('is one value for one machine, whatever the case or the space around its id', () => {
    expect(hardwareStamp(SAMPLE_ID)).toBe(SAMPLE_STAMP)
    expect(hardwareStamp(`  ${SAMPLE_ID.toLowerCase()}\n`)).toBe(SAMPLE_STAMP)
    expect(SAMPLE_STAMP).toMatch(HARDWARE_STAMP)
  })
  it('differs by machine and never holds the id', () => {
    expect(hardwareStamp('another-machine')).not.toBe(SAMPLE_STAMP)
    expect(SAMPLE_STAMP).not.toContain(SAMPLE_ID.toLowerCase().slice(0, 8))
  })
})

describe('readHardware', () => {
  it('reads a Mac from one ioreg call', async () => {
    const calls: string[] = []
    const read = await readHardware(
      'darwin',
      deps({
        run: async (command, args) => {
          calls.push([command, ...args].join(' '))
          return IOREG
        }
      })
    )
    expect(read).toEqual({ stamp: SAMPLE_STAMP, model: 'Mac17,11' })
    expect(calls).toEqual(['/usr/sbin/ioreg -rd1 -c IOPlatformExpertDevice'])
  })
  it('reads Linux from /etc/machine-id, else dbus’s copy, with the board’s product name', async () => {
    const files: Record<string, string> = { '/etc/machine-id': `${SAMPLE_ID.toLowerCase()}\n`, '/sys/devices/virtual/dmi/id/product_name': 'NUC13ANHi7\n' }
    const read = (path: string): Promise<string> => (path in files ? Promise.resolve(files[path]) : never())
    expect(await readHardware('linux', deps({ read }))).toEqual({ stamp: SAMPLE_STAMP, model: 'NUC13ANHi7' })
    delete files['/etc/machine-id']
    files['/var/lib/dbus/machine-id'] = SAMPLE_ID
    delete files['/sys/devices/virtual/dmi/id/product_name']
    expect(await readHardware('linux', deps({ read }))).toEqual({ stamp: SAMPLE_STAMP, model: null })
  })
  it('reads Windows from the registry', async () => {
    const read = await readHardware(
      'win32',
      deps({
        env: { SystemRoot: 'D:\\Windows' },
        run: async (command, args) => {
          expect(command).toMatch(/Windows.System32.reg\.exe$/)
          return args.includes('MachineGuid') ? REG_GUID : REG_MODEL
        }
      })
    )
    expect(read).toEqual({ stamp: SAMPLE_STAMP, model: 'Standard PC (Q35 + ICH9, 2009)' })
  })
  it('gives no stamp when the read fails, never a made-up one', async () => {
    for (const platform of ['darwin', 'linux', 'win32']) expect(await readHardware(platform, deps({}))).toEqual({ stamp: null, model: null })
    expect(await readHardware('darwin', deps({ run: async () => 'nothing of use' }))).toEqual({ stamp: null, model: null })
  })
  it('takes TEMP_CODE_HARDWARE_ID in an isolated instance only', async () => {
    const run = async (): Promise<string> => IOREG
    const played = await readHardware('darwin', deps({ run, env: { TEMP_CODE_USER_DATA: '/tmp/x', TEMP_CODE_HARDWARE_ID: 'machine-b' } }))
    expect(played).toEqual({ stamp: hardwareStamp('machine-b'), model: 'Mac17,11' })
    const installed = await readHardware('darwin', deps({ run, env: { TEMP_CODE_HARDWARE_ID: 'machine-b' } }))
    expect(installed.stamp).toBe(SAMPLE_STAMP)
    // A proof plays a machine even where the platform read gives nothing.
    expect((await readHardware('linux', deps({ env: { TEMP_CODE_USER_DATA: '/tmp/x', TEMP_CODE_HARDWARE_ID: 'machine-b' } }))).stamp).toBe(hardwareStamp('machine-b'))
  })
})

describe('the parsers', () => {
  it('ioreg: the id and the model, or nothing', () => {
    expect(parseIoreg(IOREG)).toEqual({ id: SAMPLE_ID, model: 'Mac17,11' })
    expect(parseIoreg('')).toEqual({ id: null, model: null })
  })
  it('reg: the named value alone', () => {
    expect(parseReg(REG_GUID, 'MachineGuid')).toBe(SAMPLE_ID.toLowerCase())
    expect(parseReg(REG_GUID, 'Other')).toBeNull()
  })
})

describe('machineKey', () => {
  const nic = (mac: string, internal = false) => ({ mac, internal })
  it('names a machine by its burned-in addresses, in any order', () => {
    const a = machineKey({ en0: [nic('a4:83:e7:01:02:03')], en1: [nic('a4:83:e7:01:02:04')] }, undefined)
    const b = machineKey({ en1: [nic('A4:83:E7:01:02:04')], en0: [nic('a4:83:e7:01:02:03')] }, undefined)
    expect(a).toMatch(HARDWARE_STAMP)
    expect(a).toBe(b)
  })
  it('leaves out loopback, empty and locally administered addresses', () => {
    const base = machineKey({ en0: [nic('a4:83:e7:01:02:03')] }, undefined)
    expect(
      machineKey({ en0: [nic('a4:83:e7:01:02:03')], lo0: [nic('00:00:00:00:00:00', true)], utun: [nic('00:00:00:00:00:00')], bridge: [nic('36:1d:00:00:00:01')] }, undefined)
    ).toBe(base)
    expect(machineKey({ bridge: [nic('36:1d:00:00:00:01')], lo0: [nic('00:00:00:00:00:00', true)] }, undefined)).toBeNull()
  })
  it('differs on another machine and under another played id', () => {
    const base = machineKey({ en0: [nic('a4:83:e7:01:02:03')] }, undefined)
    expect(machineKey({ en0: [nic('a4:83:e7:01:02:05')] }, undefined)).not.toBe(base)
    expect(machineKey({ en0: [nic('a4:83:e7:01:02:03')] }, 'other')).not.toBe(base)
  })
})

describe('cachedHardware', () => {
  const fresh = { stamp: SAMPLE_STAMP, model: 'Mac17,11' }
  const rig = (over: Partial<CachedHardwareDeps> = {}) => {
    const files = new Map<string, string>()
    let reads = 0
    const deps: CachedHardwareDeps = {
      userData: '/data',
      key: 'k1',
      readCache: (path) => files.get(path) ?? null,
      writeCache: (path, body) => void files.set(path, body),
      read: async () => {
        reads++
        return fresh
      },
      ...over
    }
    return { deps, files, reads: () => reads }
  }

  it('reads once and keeps it, then the next launch on the same machine reads nothing', async () => {
    const r = rig()
    const first = cachedHardware(r.deps)
    expect(first.cached).toBe(false)
    expect(await first.read).toEqual(fresh)
    expect(r.reads()).toBe(1)
    const second = cachedHardware(r.deps)
    expect(second.cached).toBe(true)
    expect(await second.read).toEqual(fresh)
    expect(r.reads()).toBe(1)
  })
  it('reads afresh on another machine or from a damaged file', async () => {
    const r = rig()
    await cachedHardware(r.deps).read
    expect(cachedHardware({ ...r.deps, key: 'k2' }).cached).toBe(false)
    r.files.set('/data/hardware.json', '{not json')
    expect(cachedHardware(r.deps).cached).toBe(false)
    r.files.set('/data/hardware.json', JSON.stringify({ v: 1, key: 'k1', stamp: 'short', model: null }))
    expect(cachedHardware(r.deps).cached).toBe(false)
  })
  it('keeps nothing without a key or a stamp', async () => {
    const r = rig({ key: null })
    await cachedHardware(r.deps).read
    expect(r.files.size).toBe(0)
    const s = rig({ read: async () => ({ stamp: null, model: null }) })
    await cachedHardware(s.deps).read
    expect(s.files.size).toBe(0)
  })
  it('verify reads afresh and keeps what it finds for the next launch', async () => {
    const r = rig()
    r.files.set('/data/hardware.json', JSON.stringify({ v: 1, key: 'k1', stamp: hardwareStamp('stale'), model: null }))
    const boot = cachedHardware(r.deps)
    expect((await boot.read).stamp).toBe(hardwareStamp('stale'))
    expect(await boot.verify()).toEqual(fresh)
    expect(await cachedHardware(r.deps).read).toEqual(fresh)
  })
  it('a write that fails still gives the read', async () => {
    const r = rig({ writeCache: () => { throw new Error('read-only') } })
    expect(await cachedHardware(r.deps).read).toEqual(fresh)
  })
})
