import { describe, expect, it } from 'vitest'
import { pastIdentities, shortHostName } from './hostNames'

describe('shortHostName', () => {
  it('drops the network domain of a hostname', () => {
    expect(shortHostName('Mac.attlocal.net')).toBe('Mac')
    expect(shortHostName('Landons-MBP.attlocal.net')).toBe('Landons-MBP')
    expect(shortHostName('studio.local')).toBe('studio')
  })

  it('keeps a bare name, an address and an odd name whole', () => {
    expect(shortHostName('tempcode-box')).toBe('tempcode-box')
    expect(shortHostName('192.168.1.20')).toBe('192.168.1.20')
    expect(shortHostName('fe80::1')).toBe('fe80::1')
    expect(shortHostName('.hidden')).toBe('.hidden')
    expect(shortHostName('  box.lan  ')).toBe('box')
  })
})

describe('pastIdentities', () => {
  const row = (environmentId: string, link: 'up' | 'down', since: number, hardware?: string) => ({ environmentId, link, since, ...(hardware ? { hardware } : {}) })

  it('folds a down row into an up row of its stamp that came up after it, or into the carrier, whatever the names', () => {
    const rows = [
      row('env_mac', 'up', 3_000, 'stamp_mac'),
      row('env_mac_old', 'down', 2_000, 'stamp_mac'),
      row('env_box_old', 'down', 1_000, 'stamp_box'),
      row('env_studio', 'down', 1_000, 'stamp_studio')
    ]
    expect(pastIdentities(rows, 'stamp_box')).toEqual(new Set(['env_mac_old', 'env_box_old']))
  })

  it('never folds by name: a row with no stamp, an up row, or one that went down after the other came up stays', () => {
    const rows = [row('env_a', 'up', 1_000, 'stamp_a'), row('env_b', 'down', 2_000, 'stamp_a'), row('env_c', 'down', 500), row('env_d', 'up', 500, 'stamp_a')]
    expect(pastIdentities(rows, null)).toEqual(new Set())
  })
})
