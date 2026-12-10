import { describe, expect, it } from 'vitest'
import { HARDWARE_STAMP } from '../shared/hardware'
import { hardwareStamp, parseIoreg, parseReg, readHardware, type HardwareDeps } from './hardwareId'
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
