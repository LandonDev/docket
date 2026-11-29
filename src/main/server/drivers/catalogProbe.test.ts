import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { seamedProbes } from './catalogProbe'

it('answers probes from TEMP_CODE_PROBED_CATALOG only on an isolated instance', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'tc-probe-')), 'catalog.json')
  writeFileSync(file, JSON.stringify({ muse: { models: [{ id: 'muse-wonder-full-1.0', label: 'Muse Wonder Full 1.0', reasoning: ['low'] }], defaultModel: 'muse-wonder-full-1.0' } }))
  expect(seamedProbes({ TEMP_CODE_PROBED_CATALOG: file })).toBeNull()
  expect(seamedProbes({ TEMP_CODE_PROBED_CATALOG: file, TEMP_CODE_USER_DATA: '/tmp/x' })?.muse).toMatchObject({ defaultModel: 'muse-wonder-full-1.0' })
  expect(seamedProbes({ TEMP_CODE_USER_DATA: '/tmp/x' })).toBeNull()
})

it('starts no CLI to probe a catalog on a host with TEMP_CODE_NO_PROVIDER_CLI=1', async () => {
  const muse = await import('./harness/museCatalog')
  const binaries = await import('./binaries')
  const museProbe = vi.spyOn(muse, 'probeCatalog').mockResolvedValue(null as never)
  const lookup = vi.spyOn(binaries, 'resolveBinary').mockResolvedValue(null)
  const { probeCatalogs } = await import('./catalogProbe')
  const { probeCodexTiers } = await import('./codexTiers')
  vi.stubEnv('TEMP_CODE_NO_PROVIDER_CLI', '1')
  try {
    await probeCatalogs(true)
    await probeCodexTiers({ getSetting: () => null, setSetting: () => {} } as never)
    expect(museProbe).not.toHaveBeenCalled()
    expect(lookup).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  }
})
