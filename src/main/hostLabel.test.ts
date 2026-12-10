import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { flushLaunchFacts, keepLaunchFactsIn } from './server/launchFacts'
import { chosenHostName, defaultHostLabel, hostLabel, hostNameOf, loadSystemName, onHostLabel, readSystemName, resetHostLabelForTests, setChosenHostName } from './hostLabel'

afterEach(() => resetHostLabelForTests())

describe('hostNameOf', () => {
  it('is his choice, else the Computer Name, else the hostname without its domain', () => {
    expect(hostNameOf({ chosen: 'Studio', system: "Landon's MacBook Pro", hostname: 'Mac.attlocal.net' })).toBe('Studio')
    expect(hostNameOf({ chosen: null, system: "Landon's MacBook Pro", hostname: 'Mac.attlocal.net' })).toBe("Landon's MacBook Pro")
    expect(hostNameOf({ chosen: '  ', system: ' ', hostname: 'Mac.attlocal.net' })).toBe('Mac')
  })

  it('never shortens a name he chose or the Computer Name', () => {
    expect(hostNameOf({ chosen: 'mac.studio', system: null, hostname: 'x' })).toBe('mac.studio')
    expect(hostNameOf({ chosen: null, system: 'Studio.Mac', hostname: 'x' })).toBe('Studio.Mac')
  })
})

describe('the name this computer says', () => {
  it('takes his choice and gives it back, trimmed and capped; null or blank clears it to the default', () => {
    resetHostLabelForTests({ system: 'Computer Name' })
    setChosenHostName('  Studio  ')
    expect(hostLabel()).toBe('Studio')
    expect(chosenHostName()).toBe('Studio')
    expect(defaultHostLabel()).toBe('Computer Name')
    setChosenHostName('x'.repeat(100))
    expect(hostLabel()).toHaveLength(64)
    setChosenHostName('   ')
    expect(chosenHostName()).toBeNull()
    expect(hostLabel()).toBe('Computer Name')
  })

  it('tells its listeners when the name moves, and only then', async () => {
    const heard: string[] = []
    const off = onHostLabel((name) => heard.push(name))
    setChosenHostName('Studio')
    setChosenHostName('Studio')
    await loadSystemName(async () => 'Computer Name')
    setChosenHostName(null)
    off()
    setChosenHostName('Gone')
    expect(heard).toEqual(['Studio', 'Computer Name'])
  })
})

describe('readSystemName', () => {
  it('asks scutil on a Mac, trimmed; nothing elsewhere, on a blank answer or a failure', async () => {
    expect(await readSystemName('darwin', async () => "Landon's MacBook Pro\n")).toBe("Landon's MacBook Pro")
    expect(await readSystemName('darwin', async () => '\n')).toBeNull()
    expect(await readSystemName('darwin', () => Promise.reject(new Error('no scutil')))).toBeNull()
    expect(await readSystemName('linux', async () => 'never asked')).toBeNull()
  })

  it("says the name the last launch read at once, and asks scutil only once the launch has settled", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-host-label-'))
    keepLaunchFactsIn(() => dir)
    try {
      await loadSystemName(async () => 'Studio Mac', (fn) => fn())
      flushLaunchFacts()
      resetHostLabelForTests()
      let settle!: () => void
      let asked = 0
      const loading = loadSystemName(async () => (asked++, 'Renamed Mac'), (fn) => (settle = fn))
      expect(hostLabel()).toBe('Studio Mac')
      await Promise.resolve()
      expect(asked).toBe(0)
      settle()
      await loading
      expect(asked).toBe(1)
      expect(hostLabel()).toBe('Renamed Mac')
    } finally {
      keepLaunchFactsIn(null)
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
