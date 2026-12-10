import { describe, expect, it } from 'vitest'
import { hostComputers, SEEN_KEY } from './hostComputers'

function world(registered: Record<string, { key: string; name: string; platform: string }>, order: string[] = []) {
  const settings = new Map<string, string | null>()
  const store = { getSetting: (key: string) => settings.get(key) ?? null, setSetting: (key: string, value: string | null) => void settings.set(key, value) }
  const ids = Object.keys(registered)
  const deps = {
    environmentId: 'env_box',
    name: () => 'box',
    platform: 'linux',
    calls: {
      registeredIds: () => ids,
      registrantOf: (id: string) => registered[id]?.key ?? null,
      info: (id: string) => (registered[id] ? ({ name: registered[id].name, build: { platform: registered[id].platform } } as never) : null)
    },
    giverKey: () => 'k_giver',
    isAdmin: (key: string) => key === 'k_admin',
    order: () => order,
    store
  }
  return { deps, ids, settings }
}

describe('hostComputers', () => {
  it('lists this host, the giver and a host with an admin key; never a given or managed computer', () => {
    const { deps } = world({
      env_14: { key: 'k_giver', name: 'MacBook Pro 14', platform: 'darwin' },
      env_pc: { key: 'k_admin', name: 'Gaming PC', platform: 'win32' },
      env_given: { key: 'k_device', name: 'Lab Mac', platform: 'darwin' }
    })
    expect(hostComputers(deps)).toEqual([
      { id: 'env_box', name: 'box', platform: 'linux', online: true },
      { id: 'env_14', name: 'MacBook Pro 14', platform: 'darwin', online: true },
      { id: 'env_pc', name: 'Gaming PC', platform: 'win32', online: true }
    ])
  })

  it('keeps a placed computer that is away, by the name it last gave', () => {
    const w = world({ env_14: { key: 'k_giver', name: 'MacBook Pro 14', platform: 'darwin' } }, ['env_14', 'env_never'])
    hostComputers(w.deps)
    expect(JSON.parse(w.settings.get(SEEN_KEY)!)).toEqual({ env_14: { name: 'MacBook Pro 14', platform: 'darwin' } })
    w.ids.length = 0
    expect(hostComputers(w.deps)).toEqual([
      { id: 'env_box', name: 'box', platform: 'linux', online: true },
      { id: 'env_14', name: 'MacBook Pro 14', platform: 'darwin', online: false }
    ])
  })
})
