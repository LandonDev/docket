import { describe, expect, it } from 'vitest'
import { macChoice } from './macChoice'

/** A registry of who registered: platform (none for an older build) and the key each socket proved. */
function calls(hosts: Record<string, { platform?: string; hasReleaseCheckout?: boolean; canSign?: boolean; key: string | null }>) {
  return {
    info: (id: string) => (id in hosts ? ({ hasReleaseCheckout: hosts[id].hasReleaseCheckout, canSign: hosts[id].canSign, build: hosts[id].platform ? { platform: hosts[id].platform } : null } as never) : null),
    registrantOf: (id: string) => hosts[id]?.key,
    registeredIds: () => Object.keys(hosts)
  }
}

describe('macChoice', () => {
  const hosts = calls({
    env_a: { platform: 'darwin', key: 'k_a' },
    env_g: { platform: 'darwin', key: 'k_giver' },
    env_0: { platform: 'win32', key: 'k_giver' },
    env_old: { key: 'k_old' }
  })

  it('reads a Mac from its build; a host that never said is a Mac, a PC never', () => {
    const macs = macChoice({ calls: hosts, giverKey: () => 'k_giver' })
    expect(macs.isMac('env_a')).toBe(true)
    expect(macs.isMac('env_old')).toBe(true)
    expect(macs.isMac('env_0')).toBe(false)
  })

  it("picks the Mac the giver's key registered, even where a PC holds the same key", () => {
    expect(macChoice({ calls: hosts, giverKey: () => 'k_giver' }).pick(['env_0', 'env_a', 'env_g'])).toBe('env_g')
  })

  it('picks the first of his order online before the giver', () => {
    expect(macChoice({ calls: hosts, giverKey: () => 'k_giver', order: () => ['env_old', 'env_a'] }).pick(['env_a', 'env_g'])).toBe('env_a')
  })

  it('with no giver, picks the Mac whose id sorts first; with only a PC, none', () => {
    const macs = macChoice({ calls: hosts, giverKey: () => null })
    expect(macs.pick(['env_old', 'env_g', 'env_0'])).toBe('env_g')
    expect(macs.pick(['env_0'])).toBeNull()
  })

  it('passes over a PC in his order of computers', () => {
    expect(macChoice({ calls: hosts, giverKey: () => null, order: () => ['env_0', 'env_a'] }).pick(['env_0', 'env_a', 'env_g'])).toBe('env_a')
  })

  it('runs a release on the Mac he set when online, else the thread\'s own Mac, else the giver\'s, never a PC', () => {
    const set = macChoice({ calls: hosts, giverKey: () => 'k_giver', order: () => ['env_a'], releaseMac: () => 'env_old' })
    expect(set.release(['env_a', 'env_g', 'env_old'], 'env_a')).toBe('env_old')
    expect(set.release(['env_a', 'env_g'], 'env_a')).toBe('env_a')
    expect(set.release(['env_a', 'env_g'], 'env_0')).toBe('env_g')
    expect(set.release(['env_a', 'env_g'], null)).toBe('env_g')
    const noGiver = macChoice({ calls: hosts, giverKey: () => null, order: () => ['env_a'], releaseMac: () => 'env_0' })
    expect(noGiver.release(['env_0', 'env_a', 'env_g'])).toBe('env_a')
    expect(noGiver.release(['env_0'])).toBeNull()
  })

  it('skips a Mac with no checkout or no signing identity, on the thread, the giver and his pick alike', () => {
    const deps = {
      calls: calls({
        mini: { key: 'mini', hasReleaseCheckout: false },
        giver: { key: 'g', hasReleaseCheckout: false },
        old: { key: 'old' }
      }),
      giverKey: () => 'g'
    }
    const online = deps.calls.registeredIds()
    expect(macChoice(deps).release(online, 'mini')).toBe('old')
    expect(macChoice(deps).release(['mini', 'giver'], 'mini')).toBeNull()
    // His pick that cannot publish is passed over for a Mac that can; with none, the publish waits.
    expect(macChoice({ ...deps, releaseMac: () => 'mini' }).release(online)).toBe('old')
    expect(macChoice({ ...deps, releaseMac: () => 'mini' }).release(['mini', 'giver'])).toBeNull()
    const signing = { calls: calls({ pro: { key: 'pro', canSign: false }, air: { key: 'air', canSign: true } }), giverKey: () => 'pro', releaseMac: () => 'pro' }
    expect(macChoice(signing).release(['pro', 'air'])).toBe('air')
    expect(macChoice(signing).canPublish('pro')).toBe(false)
  })
})
