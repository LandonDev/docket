import { describe, expect, it } from 'vitest'
import type { HostKind } from '@shared/computerKind'
import { hostComputers, SEEN_KEY } from './hostComputers'

function world(registered: Record<string, { kind: HostKind | null; name: string; platform: string }>, order: string[] = []) {
  const settings = new Map<string, string | null>()
  const store = { getSetting: (key: string) => settings.get(key) ?? null, setSetting: (key: string, value: string | null) => void settings.set(key, value) }
  const ids = Object.keys(registered)
  const deps = {
    environmentId: 'env_box',
    name: () => 'box',
    platform: 'linux',
    calls: {
      registeredIds: () => ids,
      info: (id: string) => (registered[id] ? ({ name: registered[id].name, build: { platform: registered[id].platform } } as never) : null)
    },
    kindOf: (id: string) => registered[id]?.kind ?? null,
    order: () => order,
    store
  }
  return { deps, ids, settings }
}

describe('hostComputers', () => {
  it('lists this host, the giver, an own computer and an old full key, by kind; never a given or managed computer', () => {
    const { deps } = world({
      env_14: { kind: 'giver', name: 'MacBook Pro 14', platform: 'darwin' },
      env_pc: { kind: 'admin', name: 'Gaming PC', platform: 'win32' },
      env_own: { kind: 'own', name: 'Mac mini', platform: 'darwin' },
      env_given: { kind: 'given', name: 'Lab Mac', platform: 'darwin' },
      env_purdue: { kind: 'managed', name: 'PURDUE-LT', platform: 'win32' }
    })
    expect(hostComputers(deps)).toEqual([
      { id: 'env_box', name: 'box', platform: 'linux', online: true },
      { id: 'env_14', name: 'MacBook Pro 14', platform: 'darwin', online: true },
      { id: 'env_pc', name: 'Gaming PC', platform: 'win32', online: true },
      { id: 'env_own', name: 'Mac mini', platform: 'darwin', online: true }
    ])
  })

  it('keeps a placed computer that is away, by the name it last gave', () => {
    const w = world({ env_14: { kind: 'giver', name: 'MacBook Pro 14', platform: 'darwin' } }, ['env_14', 'env_never'])
    hostComputers(w.deps)
    expect(JSON.parse(w.settings.get(SEEN_KEY)!)).toEqual({ env_14: { name: 'MacBook Pro 14', platform: 'darwin' } })
    w.ids.length = 0
    expect(hostComputers(w.deps)).toEqual([
      { id: 'env_box', name: 'box', platform: 'linux', online: true },
      { id: 'env_14', name: 'MacBook Pro 14', platform: 'darwin', online: false }
    ])
  })
})
