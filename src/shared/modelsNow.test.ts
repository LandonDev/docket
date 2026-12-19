import { describe, expect, it } from 'vitest'
import type { ProfileView, UsageReport } from 'aliax-core/shared/types'
import { emptyAccounts, type AccountsSnapshot } from './accounts'
import { modelNow, modelsNow } from './modelsNow'

const NOW = 1_000_000_000
const HOUR = 3_600_000
const profile = (name: string): ProfileView => ({ name, email: name, createdAt: 1, active: false })
type W = [label: string, usedPercent: number, resetsAt?: number]
const report = (name: string, windows: W[], extra: Partial<UsageReport> = {}): UsageReport => ({
  profileName: name,
  windows: windows.map(([label, usedPercent, resetsAt]) => ({ label, usedPercent, resetsAt })),
  ...extra
})
const snapshot = (reports: UsageReport[], provider: 'claude' | 'codex' = 'claude', names = reports.map((r) => r.profileName)): AccountsSnapshot => {
  const s = emptyAccounts()
  s.providers[provider] = { ...s.providers[provider], profiles: names.map(profile), reports }
  return s
}

describe('modelsNow: what a model has left right now', () => {
  it('is not known with no account on file, with none that reported, or for a provider with no accounts', () => {
    expect(modelNow(emptyAccounts(), 'claude', 'claude-opus-5-5', NOW)).toEqual({ provider: 'claude', model: 'claude-opus-5-5', accounts: 0, room: null, limited: false, until: null })
    expect(modelNow(snapshot([], 'claude', ['a']), 'claude', 'claude-opus-5-5', NOW)).toMatchObject({ accounts: 1, room: null, limited: false })
    expect(modelNow(null, 'grok', 'grok-4', NOW)).toMatchObject({ room: null, limited: false })
  })

  it('reads the account with the most room, and is limited only when every account is out', () => {
    const s = snapshot([report('a', [['5h', 100, NOW + 2 * HOUR], ['Weekly', 10]]), report('b', [['5h', 40], ['Weekly', 20]])])
    expect(modelNow(s, 'claude', 'claude-opus-5-5', NOW)).toMatchObject({ accounts: 2, room: 0.6, limited: false, until: null })
  })

  it("says when the soonest account has room again for a model out everywhere, by the model's own cap", () => {
    const s = snapshot([report('a', [['5h', 10], ['Weekly', 30], ['Fable', 100, NOW + 5 * HOUR]]), report('b', [['5h', 10], ['Weekly', 30], ['Fable', 100, NOW + 3 * HOUR]])])
    expect(modelNow(s, 'claude', 'claude-fable-5-2', NOW)).toMatchObject({ room: 0, limited: true, until: NOW + 3 * HOUR })
    // Fable's cap never stops Opus.
    expect(modelNow(s, 'claude', 'claude-opus-5-5', NOW)).toMatchObject({ limited: false })
  })

  it('answers a list in the order asked', () => {
    const s = snapshot([report('a', [['5h', 50], ['Weekly', 50]])])
    expect(modelsNow(s, [{ provider: 'codex', model: 'gpt-6.3-astra' }, { provider: 'claude', model: 'claude-opus-5-5' }], NOW).map((m) => [m.model, m.room])).toEqual([
      ['gpt-6.3-astra', null],
      ['claude-opus-5-5', 0.5]
    ])
  })
})
