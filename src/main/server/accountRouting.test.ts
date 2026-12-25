import { describe, expect, it } from 'vitest'
import { emptyAccounts, type AccountHeadroom, type AccountsSnapshot } from '@shared/accounts'
import { chooseAccount, eligible, planReport, resolvePin } from './accountRouting'
import { STICKY } from './accountScore'

const NOW = 1_800_000_000_000
const full = (label: string) => ({ label, usedPercent: 100, resetsAt: NOW + 3_600_000 })
const fine = (label: string, usedPercent = 10, resetsAt = NOW + 60_000) => ({ label, usedPercent, resetsAt })

function snapshot(reports: Record<string, { label: string; usedPercent: number; resetsAt?: number }[]>): AccountsSnapshot {
  const snap = emptyAccounts()
  snap.providers.claude = {
    pinned: null,
    owner: 'temp-code',
    profiles: Object.keys(reports).map((name) => ({ name, createdAt: 1, active: false })),
    reports: Object.entries(reports).map(([profileName, windows]) => ({ profileName, windows }))
  }
  return snap
}

describe('resolvePin', () => {
  const project = { accountPins: { claude: 'proj@x.com' } }
  const workspace = { accountPins: { claude: 'ws@x.com', codex: 'ws-codex' } }
  it('project beats workspace; unset levels inherit; a thread has no pin of its own', () => {
    expect(resolvePin({ provider: 'claude' }, project, workspace)).toEqual({ name: 'proj@x.com', level: 'project' })
    expect(resolvePin({ provider: 'claude' }, { accountPins: {} }, workspace)).toEqual({ name: 'ws@x.com', level: 'workspace' })
    expect(resolvePin({ provider: 'claude' }, null, workspace)).toEqual({ name: 'ws@x.com', level: 'workspace' })
    expect(resolvePin({ provider: 'claude' }, null, null)).toBeNull()
  })
  it('pins are per provider: a codex thread ignores the claude pins', () => {
    expect(resolvePin({ provider: 'codex' }, project, workspace)).toEqual({ name: 'ws-codex', level: 'workspace' })
    expect(resolvePin({ provider: 'cursor' }, project, workspace)).toBeNull()
  })
  it('a muse thread is pinned like a routed one: its muse serve reads the pinned account\'s config dir', () => {
    expect(resolvePin({ provider: 'muse' }, { accountPins: { muse: 'landon@example.com' } }, workspace)).toEqual({ name: 'landon@example.com', level: 'project' })
    expect(resolvePin({ provider: 'muse' }, null, { accountPins: { muse: 'ws@example.com' } })).toEqual({ name: 'ws@example.com', level: 'workspace' })
  })
})

describe('chooseAccount for muse', () => {
  function museSnapshot(reports: Record<string, { label: string; usedPercent: number; resetsAt?: number }[]>): AccountsSnapshot {
    const snap = emptyAccounts()
    snap.providers.muse = {
      pinned: null,
      owner: null,
      profiles: Object.keys(reports).map((name) => ({ name, createdAt: 1, active: false, static: true })),
      reports: Object.entries(reports).map(([profileName, windows]) => ({ profileName, windows }))
    }
    return snap
  }
  const base = { model: 'muse-wonder-1.0', provider: 'muse' as const, now: NOW }
  it('picks by the observed windows alone (no gateway headroom): a spent 5h window excludes the account, a quota cooldown too', () => {
    const snap = museSnapshot({ 'a@x': [full('5h'), fine('Weekly')], 'b@x': [fine('5h', 20), fine('Weekly')] })
    expect(chooseAccount({ ...base, pin: null, current: null, snapshot: snap })).toEqual({ route: { account: 'b@x', pin: false }, current: 'b@x' })
    // a's 5h window lifted: the sticky account stays
    expect(chooseAccount({ ...base, pin: null, current: 'a@x', snapshot: snap, now: NOW + 3_600_001 }).current).toBe('a@x')
    // A pin is the route whatever its room; the row expects the account with room.
    expect(chooseAccount({ ...base, pin: 'a@x', current: null, snapshot: snap })).toEqual({ route: { account: 'a@x', pin: true }, current: 'b@x' })
    // An account never heard from has room (nothing says otherwise).
    const quiet = museSnapshot({ 'a@x': [], 'b@x': [full('Weekly')] })
    expect(chooseAccount({ ...base, pin: null, current: null, snapshot: quiet }).current).toBe('a@x')
    // Nothing in the vault for muse: no route, the CLI's own login runs.
    expect(chooseAccount({ ...base, pin: null, current: null, snapshot: emptyAccounts() })).toEqual({ route: null, current: null })
  })
})

describe('a Meta model routes to Meta keys', () => {
  const keyed = (): AccountsSnapshot => {
    const snap = snapshot({ 'a@x.com': [fine('5h')] })
    snap.providers.meta = {
      pinned: null,
      owner: 'temp-code',
      profiles: [
        { name: 'Meta key …LJY', createdAt: 1, active: false, static: true, kind: 'key' },
        { name: 'Team key', createdAt: 2, active: false, static: true, kind: 'key' }
      ],
      reports: [
        { profileName: 'Meta key …LJY', windows: [], note: 'pay as you go' },
        { profileName: 'Team key', windows: [], note: 'pay as you go' }
      ]
    }
    return snap
  }
  it('a Meta row under claude or codex picks a meta key, never a claude account, and the route names the service', () => {
    for (const provider of ['claude', 'codex'] as const) {
      const choice = chooseAccount({ model: 'muse-wonder-1.0', provider, pin: null, current: null, snapshot: keyed(), now: NOW })
      expect(choice.route).toEqual({ account: 'Meta key …LJY', pin: false, service: 'meta' })
      expect(choice.current).toBe('Meta key …LJY')
    }
    // The same harness on its own model spends its own accounts, with no service on the route.
    const own = chooseAccount({ model: 'claude-opus-5-5', provider: 'claude', pin: null, current: null, snapshot: keyed(), now: NOW })
    expect(own.route).toEqual({ account: 'a@x.com', pin: false })
    // The accounts service hands the routed provider itself (substitute, failover).
    expect(chooseAccount({ model: 'muse-spark-1.3', provider: 'meta', pin: null, current: null, snapshot: keyed(), now: NOW }).route).toMatchObject({ service: 'meta' })
  })
  it('a pin and a sticky key keep the service; a revoked key is out; no key at all is no route', () => {
    expect(chooseAccount({ model: 'muse-wonder-1.0', provider: 'claude', pin: 'Team key', current: null, snapshot: keyed(), now: NOW })).toEqual({
      route: { account: 'Team key', pin: true, service: 'meta' },
      current: 'Team key'
    })
    expect(chooseAccount({ model: 'muse-wonder-1.0', provider: 'codex', pin: null, current: 'Team key', snapshot: keyed(), now: NOW })).toEqual({
      route: { account: 'Team key', pin: false, service: 'meta' },
      current: 'Team key'
    })
    const revoked = keyed()
    revoked.providers.meta.reports[0] = { profileName: 'Meta key …LJY', windows: [], expired: true, note: 'key revoked' }
    expect(chooseAccount({ model: 'muse-wonder-1.0', provider: 'claude', pin: null, current: 'Meta key …LJY', snapshot: revoked, now: NOW }).current).toBe('Team key')
    // A pin the vault lost falls back to the keys and is reported vanished, as a claude pin would be.
    expect(chooseAccount({ model: 'muse-wonder-1.0', provider: 'claude', pin: 'gone', current: null, snapshot: keyed(), now: NOW })).toEqual({
      route: { account: 'Meta key …LJY', pin: false, service: 'meta' },
      current: 'Meta key …LJY',
      vanished: { pin: 'gone' }
    })
    expect(chooseAccount({ model: 'muse-wonder-1.0', provider: 'claude', pin: null, current: null, snapshot: snapshot({ 'a@x.com': [fine('5h')] }), now: NOW })).toEqual({ route: null, current: null })
  })
  it('resolvePin reads the meta pin for a Meta thread of either harness, and the harness pin otherwise', () => {
    const project = { accountPins: { claude: 'proj@x.com', meta: 'Team key' } }
    expect(resolvePin({ provider: 'claude', model: 'muse-wonder-1.0' }, project, null)).toEqual({ name: 'Team key', level: 'project' })
    expect(resolvePin({ provider: 'codex', model: 'muse-spark-1.3' }, null, { accountPins: { meta: 'Team key' } })).toEqual({ name: 'Team key', level: 'workspace' })
    expect(resolvePin({ provider: 'claude', model: 'claude-opus-5-5' }, project, null)).toEqual({ name: 'proj@x.com', level: 'project' })
    expect(resolvePin({ provider: 'cursor', model: 'muse-wonder-1.0' }, project, null)).toBeNull()
  })
})

describe('chooseAccount', () => {
  const base = { model: 'claude-opus-5-5', provider: 'claude' as const, now: NOW }
  it('a pin with room is the route and the expected account', () => {
    const snap = snapshot({ 'a@x.com': [fine('5h')], 'b@x.com': [fine('5h')] })
    expect(chooseAccount({ ...base, pin: 'a@x.com', current: null, snapshot: snap })).toEqual({ route: { account: 'a@x.com', pin: true }, current: 'a@x.com' })
  })
  it('a pin that is out stays the route (the gateway returns to it) while the row expects the fallback', () => {
    const snap = snapshot({ 'a@x.com': [full('Weekly')], 'b@x.com': [fine('Weekly', 50, NOW + 5)], 'c@x.com': [fine('Weekly', 10, NOW + 9)] })
    // Already fell over to c: sticky.
    expect(chooseAccount({ ...base, pin: 'a@x.com', current: 'c@x.com', snapshot: snap })).toEqual({ route: { account: 'a@x.com', pin: true }, current: 'c@x.com' })
    // First spawn: the best pick for the model, soonest reset first.
    expect(chooseAccount({ ...base, pin: 'a@x.com', current: null, snapshot: snap })).toEqual({ route: { account: 'a@x.com', pin: true }, current: 'b@x.com' })
    // Nothing has room: the pin it is, and the 429 surfaces.
    const none = snapshot({ 'a@x.com': [full('Weekly')], 'b@x.com': [full('5h')] })
    expect(chooseAccount({ ...base, pin: 'a@x.com', current: null, snapshot: none })).toEqual({ route: { account: 'a@x.com', pin: true }, current: 'a@x.com' })
  })
  it('a pin the vault no longer holds falls back to automatic routing and is reported as vanished', () => {
    const snap = snapshot({ 'b@x.com': [fine('5h')] })
    expect(chooseAccount({ ...base, pin: 'gone@x.com', current: null, snapshot: snap })).toEqual({
      route: { account: 'b@x.com', pin: false },
      current: 'b@x.com',
      vanished: { pin: 'gone@x.com' }
    })
    // The thread was spending from the pin too: both are named once each.
    expect(chooseAccount({ ...base, pin: 'gone@x.com', current: 'gone@x.com', snapshot: snap })).toEqual({
      route: { account: 'b@x.com', pin: false },
      current: 'b@x.com',
      vanished: { pin: 'gone@x.com', sticky: 'gone@x.com' }
    })
  })
  it('a sticky account the vault no longer holds re-picks fresh and is reported as vanished; an empty snapshot reports nothing', () => {
    const snap = snapshot({ 'b@x.com': [fine('5h')] })
    expect(chooseAccount({ ...base, pin: null, current: 'gone@x.com', snapshot: snap })).toEqual({
      route: { account: 'b@x.com', pin: false },
      current: 'b@x.com',
      vanished: { sticky: 'gone@x.com' }
    })
    // Nothing else has room: no route, no expected account, and the row still says the account is gone.
    const full5h = snapshot({ 'b@x.com': [full('5h')] })
    expect(chooseAccount({ ...base, pin: null, current: 'gone@x.com', snapshot: full5h })).toEqual({ route: null, current: null, vanished: { sticky: 'gone@x.com' } })
    // A fresh pick ignores the sticky account, but the row it shows is still reported gone.
    expect(chooseAccount({ ...base, pin: null, current: null, stored: 'gone@x.com', snapshot: snap })).toEqual({
      route: { account: 'b@x.com', pin: false },
      current: 'b@x.com',
      vanished: { sticky: 'gone@x.com' }
    })
    // Nothing known yet is not the same as gone: the sticky account is kept as the route.
    const empty = snapshot({})
    expect(chooseAccount({ ...base, pin: null, current: 'gone@x.com', snapshot: empty })).toEqual({ route: null, current: null })
    expect(chooseAccount({ ...base, pin: 'gone@x.com', current: null, snapshot: empty })).toEqual({ route: null, current: null })
  })
  it('without a pin the current account is sticky while it has room for the model', () => {
    const snap = snapshot({ 'a@x.com': [fine('Weekly', 10, NOW + 1)], 'b@x.com': [fine('Weekly', 90, NOW + 9)] })
    expect(chooseAccount({ ...base, pin: null, current: 'b@x.com', snapshot: snap })).toEqual({ route: { account: 'b@x.com', pin: false }, current: 'b@x.com' })
  })
  it('room is judged in the model\'s own windows: a Fable thread leaves a full Fable cap, an Opus thread does not', () => {
    const snap = snapshot({ 'a@x.com': [fine('Weekly', 10, NOW + 1), full('Fable')], 'b@x.com': [fine('Weekly', 20, NOW + 9)] })
    expect(chooseAccount({ ...base, model: 'claude-fable-5-1', pin: null, current: 'a@x.com', snapshot: snap }).route).toEqual({ account: 'b@x.com', pin: false })
    expect(chooseAccount({ ...base, model: 'claude-opus-5-5', pin: null, current: 'a@x.com', snapshot: snap }).route).toEqual({ account: 'a@x.com', pin: false })
  })
  it('an Opus thread leaves a Fable-fresh account for a Fable-spent one; a Fable thread and a thread on a spent account stay', () => {
    const spentB = { 'a@x.com': [fine('Weekly', 10, NOW + 1), fine('Fable', 0, NOW + 9)], 'b@x.com': [fine('Weekly', 20, NOW + 9), full('Fable')] }
    expect(chooseAccount({ ...base, model: 'claude-opus-5-5', pin: null, current: 'a@x.com', snapshot: snapshot(spentB) })).toEqual({
      route: { account: 'b@x.com', pin: false },
      current: 'b@x.com'
    })
    expect(chooseAccount({ ...base, model: 'claude-fable-5-1', pin: null, current: 'a@x.com', snapshot: snapshot(spentB) }).route).toEqual({ account: 'a@x.com', pin: false })
    expect(chooseAccount({ ...base, model: 'claude-opus-5-5', pin: null, current: 'b@x.com', snapshot: snapshot(spentB) }).route).toEqual({ account: 'b@x.com', pin: false })
    // Two Fable-fresh accounts: the fuller one ranks first, but the thread stays where it is.
    const bothFresh = { 'a@x.com': [fine('Weekly', 10, NOW + 1), fine('Fable', 20, NOW + 9)], 'b@x.com': [fine('Weekly', 10, NOW + 1), fine('Fable', 60, NOW + 9)] }
    expect(chooseAccount({ ...base, model: 'claude-opus-5-5', pin: null, current: 'a@x.com', snapshot: snapshot(bothFresh) }).route).toEqual({ account: 'a@x.com', pin: false })
    // The spent account has no weekly room: nothing outranks the current one.
    const spentOut = { 'a@x.com': [fine('Weekly', 10, NOW + 1), fine('Fable', 0, NOW + 9)], 'b@x.com': [full('Weekly'), full('Fable')] }
    expect(chooseAccount({ ...base, model: 'claude-opus-5-5', pin: null, current: 'a@x.com', snapshot: snapshot(spentOut) }).route).toEqual({ account: 'a@x.com', pin: false })
    // A pin holds whatever the classes say.
    expect(chooseAccount({ ...base, model: 'claude-opus-5-5', pin: 'a@x.com', current: 'a@x.com', snapshot: snapshot(spentB) }).route).toEqual({ account: 'a@x.com', pin: true })
  })
  it('an unpinned first spawn picks by soonest reset of the model\'s window, ties to the fuller account', () => {
    const snap = snapshot({
      'late@x.com': [fine('Weekly', 10, NOW + 9)],
      'soon@x.com': [fine('Weekly', 10, NOW + 1)],
      'soon-full@x.com': [fine('Weekly', 80, NOW + 1)]
    })
    expect(chooseAccount({ ...base, pin: null, current: null, snapshot: snap })).toEqual({ route: { account: 'soon-full@x.com', pin: false }, current: 'soon-full@x.com' })
  })
  it('a usage-poll throttle on the soonest-reset account does not push it behind the rest', () => {
    const snap = snapshot({
      'late@x.com': [fine('Weekly', 30, NOW + 9_000), fine('Fable', 30, NOW + 9_000)],
      'soon-marked@x.com': [fine('Weekly', 32, NOW + 1_000), fine('Fable', 45, NOW + 1_000)]
    })
    const marked = snap.providers.claude!.reports.find((r) => r.profileName === 'soon-marked@x.com')!
    marked.rateLimit = { provider: 'Claude', until: NOW + 180_000 }
    expect(chooseAccount({ ...base, model: 'claude-fable-5-1', pin: null, current: null, snapshot: snap })).toEqual({
      route: { account: 'soon-marked@x.com', pin: false },
      current: 'soon-marked@x.com'
    })
  })
  it('nothing with room keeps the current account; with nothing at all the URL goes unscoped', () => {
    const snap = snapshot({ 'a@x.com': [full('5h')], 'b@x.com': [full('5h')] })
    expect(chooseAccount({ ...base, pin: null, current: 'b@x.com', snapshot: snap })).toEqual({ route: { account: 'b@x.com', pin: false }, current: 'b@x.com' })
    expect(chooseAccount({ ...base, pin: null, current: null, snapshot: snap })).toEqual({ route: null, current: null })
    expect(chooseAccount({ ...base, pin: null, current: null, snapshot: emptyAccounts() })).toEqual({ route: null, current: null })
    expect(chooseAccount({ ...base, provider: 'cursor', pin: 'x', current: null, snapshot: snap })).toEqual({ route: null, current: null })
  })

  it('a new thread lands on the account with the most 5h headroom, then the fewest live threads', () => {
    const snap = snapshot({
      'soon-busy@x.com': [fine('5h', 60), fine('Weekly', 10, NOW + 1)],
      'fresh@x.com': [fine('5h', 5), fine('Weekly', 10, NOW + 9)],
      'fresh-loaded@x.com': [fine('5h', 8), fine('Weekly', 10, NOW + 2)]
    })
    const fable = { ...base, model: 'claude-fable-5-1', pin: null, current: null, snapshot: snap }
    // Same headroom bucket for the two fresh accounts: the reset used to decide, now the load does.
    expect(chooseAccount({ ...fable, load: { 'fresh@x.com': 1 } }).current).toBe('fresh-loaded@x.com')
    expect(chooseAccount({ ...fable, load: { 'fresh-loaded@x.com': 1 } }).current).toBe('fresh@x.com')
    expect(chooseAccount(fable).current).toBe('fresh-loaded@x.com')
  })
  it('an account at the cap is picked last; the pinned account counts as one thread', () => {
    const snap = snapshot({ 'a@x.com': [fine('5h', 5)], 'b@x.com': [fine('5h', 50)] })
    const input = { ...base, model: 'claude-fable-5-1', pin: null, current: null, snapshot: snap }
    expect(chooseAccount({ ...input, load: { 'a@x.com': 3 } }).current).toBe('b@x.com')
    expect(chooseAccount({ ...input, load: { 'a@x.com': 2 } }).current).toBe('a@x.com')
    // The global pin carries the terminals: two threads plus the pin reach the cap.
    snap.providers.claude!.pinned = 'a@x.com'
    expect(chooseAccount({ ...input, load: { 'a@x.com': 2 } }).current).toBe('b@x.com')
    // Everything at cap: the cap is soft and the emptiest still wins.
    expect(chooseAccount({ ...input, load: { 'a@x.com': 3, 'b@x.com': 3 } }).current).toBe('a@x.com')
  })
  it('a sticky current account with room stays even when another is emptier; the pin fallback uses the same order', () => {
    const snap = snapshot({ 'a@x.com': [fine('5h', 80)], 'b@x.com': [fine('5h', 5)], 'c@x.com': [full('5h')] })
    expect(chooseAccount({ ...base, pin: null, current: 'a@x.com', snapshot: snap, load: { 'a@x.com': 3 } }).route).toEqual({ account: 'a@x.com', pin: false })
    expect(chooseAccount({ ...base, pin: 'c@x.com', current: null, snapshot: snap, load: { 'b@x.com': 3 } })).toEqual({ route: { account: 'c@x.com', pin: true }, current: 'a@x.com' })
    expect(chooseAccount({ ...base, pin: 'c@x.com', current: null, snapshot: snap })).toEqual({ route: { account: 'c@x.com', pin: true }, current: 'b@x.com' })
  })
  it('an account that answered 401 is out: never a pick, no room for a pin or a sticky current', () => {
    const snap = snapshot({ 'dead@x.com': [fine('5h', 0)], 'b@x.com': [fine('5h', 50)] })
    const input = { ...base, model: 'claude-fable-5-1', pin: null, current: null, snapshot: snap, out: ['dead@x.com'] }
    // By headroom the dead account wins every pick; out, it never lands.
    expect(chooseAccount({ ...input, out: [] }).current).toBe('dead@x.com')
    expect(chooseAccount(input)).toEqual({ route: { account: 'b@x.com', pin: false }, current: 'b@x.com' })
    // A sticky thread leaves it; a pinned one keeps the pin as the route and expects the fallback.
    expect(chooseAccount({ ...input, current: 'dead@x.com' })).toEqual({ route: { account: 'b@x.com', pin: false }, current: 'b@x.com' })
    expect(chooseAccount({ ...input, pin: 'dead@x.com' })).toEqual({ route: { account: 'dead@x.com', pin: true }, current: 'b@x.com' })
    // Nothing else: the thread keeps what it had and the 401 surfaces.
    expect(chooseAccount({ ...input, current: 'dead@x.com', snapshot: snapshot({ 'dead@x.com': [fine('5h', 0)] }) })).toEqual({ route: { account: 'dead@x.com', pin: false }, current: 'dead@x.com' })
  })
})

describe('chooseAccount, scored (the registry passes the gateway\'s headroom)', () => {
  const base = { model: 'claude-fable-5-1', provider: 'claude' as const, now: NOW, pin: null }
  const seen = (room: number | null, extra: Partial<AccountHeadroom> = {}): AccountHeadroom => ({ room, ratePerMin: 0, seenAt: NOW, ...extra })
  const ten = () => {
    const reports: Record<string, { label: string; usedPercent: number; resetsAt?: number }[]> = {}
    for (let i = 0; i < 10; i++) reports[`acct${i}@x.com`] = [fine('5h', 10), fine('Weekly', 10, NOW + 9)]
    return snapshot(reports)
  }

  it('a new thread lands on the account with the most headroom, not the sticky one of its siblings', () => {
    const snap = ten()
    const headroom = { 'acct0@x.com': seen(0.05, { ratePerMin: 20 }), 'acct1@x.com': seen(0.5), 'acct2@x.com': seen(null) }
    expect(chooseAccount({ ...base, current: null, snapshot: snap, headroom, load: { 'acct0@x.com': 4 } }).current).toBe('acct2@x.com')
    // The same picture with every other account loaded: the one with room still wins over the hammered one.
    const load = Object.fromEntries(snap.providers.claude.profiles.map((p) => [p.name, p.name === 'acct0@x.com' ? 0 : 1]))
    expect(chooseAccount({ ...base, current: null, snapshot: snap, headroom, load }).current).not.toBe('acct0@x.com')
  })

  it('an account inside a 429 cooldown is skipped until its reset, for a first spawn and for a sticky thread', () => {
    const snap = snapshot({ 'a@x.com': [fine('5h', 5)], 'b@x.com': [fine('5h', 50)] })
    const headroom = { 'a@x.com': seen(1, { throttledUntil: NOW + 30_000 }) }
    expect(chooseAccount({ ...base, current: null, snapshot: snap, headroom }).current).toBe('b@x.com')
    expect(chooseAccount({ ...base, current: 'a@x.com', snapshot: snap, headroom, lastActiveAt: NOW }).current).toBe('b@x.com')
    // The cooldown lifted: the fuller account is a pick again.
    expect(chooseAccount({ ...base, current: null, snapshot: snap, headroom, now: NOW + 30_001 }).current).toBe('a@x.com')
    // Everything throttled: the thread keeps what it had, a first spawn gets nothing.
    const all = { 'a@x.com': seen(0, { throttledUntil: NOW + 30_000 }), 'b@x.com': seen(0, { throttledUntil: NOW + 30_000 }) }
    expect(chooseAccount({ ...base, current: 'a@x.com', snapshot: snap, headroom: all })).toEqual({ route: { account: 'a@x.com', pin: false }, current: 'a@x.com' })
    expect(chooseAccount({ ...base, current: null, snapshot: snap, headroom: all })).toEqual({ route: null, current: null })
  })

  it('a pin is the route regardless; its expected account skips a throttled pin', () => {
    const snap = snapshot({ 'a@x.com': [fine('5h', 5)], 'b@x.com': [fine('5h', 50)] })
    const headroom = { 'a@x.com': seen(0, { throttledUntil: NOW + 30_000 }) }
    expect(chooseAccount({ ...base, pin: 'a@x.com', current: null, snapshot: snap, headroom })).toEqual({ route: { account: 'a@x.com', pin: true }, current: 'b@x.com' })
    expect(chooseAccount({ ...base, pin: 'a@x.com', current: null, snapshot: snap, headroom: {} })).toEqual({ route: { account: 'a@x.com', pin: true }, current: 'a@x.com' })
    // Nothing usable at all: the pin it is.
    const none = snapshot({ 'a@x.com': [full('5h')] })
    expect(chooseAccount({ ...base, pin: 'a@x.com', current: null, snapshot: none, headroom })).toEqual({ route: { account: 'a@x.com', pin: true }, current: 'a@x.com' })
  })

  it('a sticky thread stays inside the tolerance and moves past it; a warm cache widens the tolerance', () => {
    const snap = snapshot({ 'own@x.com': [fine('5h', 5)], 'other@x.com': [fine('5h', 5)] })
    // The other account leads by 0.3 × 0.6 = 0.18: past the cold tolerance (0.10), inside a warm one (0.35).
    const headroom = { 'own@x.com': seen(0.4), 'other@x.com': seen(1) }
    expect(chooseAccount({ ...base, current: 'own@x.com', snapshot: snap, headroom, lastActiveAt: NOW - 3_600_000 }).current).toBe('other@x.com')
    expect(chooseAccount({ ...base, current: 'own@x.com', snapshot: snap, headroom, lastActiveAt: NOW - 10_000 }).current).toBe('own@x.com')
    // A small lead never moves a cold thread.
    expect(chooseAccount({ ...base, current: 'own@x.com', snapshot: snap, headroom: { 'own@x.com': seen(0.8), 'other@x.com': seen(1) } }).current).toBe('own@x.com')
    // A fresh pick with a cold cache takes the best outright; with a warm cache it still holds.
    expect(chooseAccount({ ...base, current: 'own@x.com', snapshot: snap, headroom: { 'own@x.com': seen(0.9), 'other@x.com': seen(1) }, fresh: true }).current).toBe('other@x.com')
    expect(chooseAccount({ ...base, current: 'own@x.com', snapshot: snap, headroom, fresh: true, lastActiveAt: NOW }).current).toBe('own@x.com')
  })

  it('a cached thread keeps its account whatever the lead, and leaves one that is full, throttled or dead at once', () => {
    const snap = snapshot({ 'own@x.com': [fine('5h', 95)], 'other@x.com': [fine('5h', 0)] })
    const input = { ...base, current: 'own@x.com', snapshot: snap, headroom: { 'own@x.com': seen(0.1), 'other@x.com': seen(1) }, load: { 'own@x.com': 5 }, lastActiveAt: NOW, fresh: true }
    expect(chooseAccount(input).current).toBe('other@x.com')
    expect(chooseAccount({ ...input, cached: true })).toEqual({ route: { account: 'own@x.com', pin: false }, current: 'own@x.com' })
    expect(chooseAccount({ ...input, cached: true, out: ['own@x.com'] }).current).toBe('other@x.com')
    expect(chooseAccount({ ...input, cached: true, headroom: { 'own@x.com': seen(1, { throttledUntil: NOW + 1 }) } }).current).toBe('other@x.com')
    expect(chooseAccount({ ...input, cached: true, snapshot: snapshot({ 'own@x.com': [full('5h')], 'other@x.com': [fine('5h', 0)] }) }).current).toBe('other@x.com')
    expect(chooseAccount({ ...input, cached: true, pin: 'other@x.com' }).route).toEqual({ account: 'other@x.com', pin: true })
  })

  it('counts the moves of 1,000 spawns with a warm cache: none are left by choice, and the forced ones stand', () => {
    // A fixed sequence (a linear congruential generator), so the counts are the same on every computer.
    let state = 1
    const next = (): number => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647
    const count = { chosenBefore: 0, chosenAfter: 0, forcedBefore: 0, forcedAfter: 0 }
    for (let i = 0; i < 1_000; i++) {
      const names = Array.from({ length: 10 }, (_, n) => `acct${n}@x.com`)
      const snap = snapshot(Object.fromEntries(names.map((n) => [n, [fine('5h', Math.floor(next() * 100)), fine('Weekly', Math.floor(next() * 100), NOW + 9)]])))
      const headroom = Object.fromEntries(names.map((n) => [n, seen(next(), { ratePerMin: next() * 30 })]))
      const load = Object.fromEntries(names.map((n) => [n, Math.floor(next() * 4)]))
      // One spawn in ten finds its account signed out.
      const out = i % 10 === 0 ? ['acct0@x.com'] : []
      const input = { ...base, current: 'acct0@x.com', snapshot: snap, headroom, load, out, fresh: true, lastActiveAt: NOW - next() * STICKY.cacheTtlMs }
      const kind = out.length ? 'forced' : 'chosen'
      if (chooseAccount(input).current !== 'acct0@x.com') count[`${kind}Before` as const]++
      if (chooseAccount({ ...input, cached: true }).current !== 'acct0@x.com') count[`${kind}After` as const]++
    }
    expect(count).toEqual({ chosenBefore: 662, chosenAfter: 0, forcedBefore: 100, forcedAfter: 100 })
  })

  it('an Opus thread still prefers a Fable-spent account, and a 401 account is never a pick', () => {
    const snap = snapshot({ 'fresh@x.com': [fine('Weekly', 10, NOW + 1), fine('Fable', 0, NOW + 9)], 'spent@x.com': [fine('Weekly', 10, NOW + 9), full('Fable')] })
    expect(chooseAccount({ ...base, model: 'claude-opus-5-5', current: null, snapshot: snap, headroom: {} }).current).toBe('spent@x.com')
    expect(chooseAccount({ ...base, model: 'claude-opus-5-5', current: 'fresh@x.com', snapshot: snap, headroom: {} }).current).toBe('spent@x.com')
    expect(chooseAccount({ ...base, model: 'claude-fable-5-1', current: null, snapshot: snap, headroom: {} }).current).toBe('fresh@x.com')
    expect(chooseAccount({ ...base, current: null, snapshot: snap, headroom: {}, out: ['fresh@x.com'] }).current).toBeNull()
  })
})


describe('eligible', () => {
  const input = { serviceId: 'claude-code' as const, reports: [{ profileName: 'a', windows: [fine('5h'), full('Fable')] }], tiers: ['5h', 'Weekly'], now: NOW }
  it('one predicate checks out marks, expired sign-ins, spent tiers and live cooldowns', () => {
    expect(eligible('a', input)).toBe(true)
    expect(eligible('a', { ...input, out: ['a'] })).toBe(false)
    expect(eligible('a', { ...input, tiers: [...input.tiers, 'Fable'] })).toBe(false)
    expect(eligible('a', { ...input, reports: [{ profileName: 'a', expired: true, windows: [] }] })).toBe(false)
    const headroom = { a: { room: 1, ratePerMin: 0, seenAt: NOW, throttledUntil: NOW + 1000 } }
    expect(eligible('a', { ...input, headroom })).toBe(false)
    expect(eligible('a', { ...input, headroom, now: NOW + 1000 })).toBe(true)
    expect(eligible('unknown', input)).toBe(true)
    expect(eligible('a', { ...input, tiers: ['Fable'], now: NOW + 3_600_000 })).toBe(true)
  })
})

describe('chooseAccount for antigravity', () => {
  // This host's Google accounts as G9 lists them, `<slot>@<host>`; another host's never reach this snapshot.
  function agySnapshot(reports: Record<string, { label: string; usedPercent: number; resetsAt?: number }[]>): AccountsSnapshot {
    const snap = emptyAccounts()
    snap.providers.antigravity = {
      pinned: null,
      owner: null,
      profiles: Object.keys(reports).map((name) => ({ name, createdAt: 1, active: false, static: true })),
      reports: Object.entries(reports).map(([profileName, windows]) => ({ profileName, windows }))
    }
    return snap
  }
  const base = { model: 'gemini-3-pro', provider: 'antigravity' as const, now: NOW }
  const snap = agySnapshot({ 'work@box': [full('5h'), fine('Weekly')], 'home@box': [fine('5h'), fine('Weekly')] })

  it('with the switch off, holds a thread on its account though its window is full', () => {
    expect(chooseAccount({ ...base, hold: true, pin: null, current: 'work@box', snapshot: snap })).toEqual({ route: { account: 'work@box', pin: false }, current: 'work@box' })
  })

  it('with the switch on, moves a thread off a full account to one with room', () => {
    expect(chooseAccount({ ...base, pin: null, current: 'work@box', snapshot: snap }).current).toBe('home@box')
  })

  it('the pin wins, held or not', () => {
    expect(chooseAccount({ ...base, hold: true, pin: 'work@box', current: 'home@box', snapshot: snap })).toEqual({ route: { account: 'work@box', pin: true }, current: 'work@box' })
    expect(chooseAccount({ ...base, pin: 'work@box', current: 'home@box', snapshot: snap }).route).toEqual({ account: 'work@box', pin: true })
  })

  it('names only this host\'s accounts: a pin or an account from another host is no route here', () => {
    // Both read as vanished, and the thread takes a first pick among this host's accounts.
    expect(chooseAccount({ ...base, hold: true, pin: 'work@mac', current: 'home@mac', snapshot: snap })).toEqual({
      route: { account: 'home@box', pin: false },
      current: 'home@box',
      vanished: { pin: 'work@mac', sticky: 'home@mac' }
    })
  })

  it('a first start takes an account with room; one a limit just stopped (`out`) is left', () => {
    expect(chooseAccount({ ...base, hold: true, pin: null, current: null, snapshot: snap }).current).toBe('home@box')
    const roomy = agySnapshot({ 'work@box': [], 'home@box': [] })
    expect(chooseAccount({ ...base, pin: null, current: null, snapshot: roomy, out: ['work@box'] }).current).toBe('home@box')
  })
})

describe('a Codex model\'s own bucket routes that model alone (GPT-6.3 Astra audit, G2)', () => {
  function codexSnapshot(reports: Record<string, { label: string; usedPercent: number; resetsAt?: number }[]>): AccountsSnapshot {
    const snap = emptyAccounts()
    snap.providers.codex = {
      pinned: null,
      owner: 'temp-code',
      profiles: Object.keys(reports).map((name) => ({ name, createdAt: 1, active: false })),
      reports: Object.entries(reports).map(([profileName, windows]) => ({ profileName, windows }))
    }
    return snap
  }
  // Both accounts have room in the week; A's GPT-6.3 Astra bucket is spent.
  const snap = codexSnapshot({ A: [fine('week', 10), full('gpt-6-3-astra:week')], B: [fine('week', 60), fine('gpt-6-3-astra:week', 20)] })
  const headroom: Record<string, AccountHeadroom> = { A: { room: null, ratePerMin: 0, seenAt: NOW }, B: { room: null, ratePerMin: 0, seenAt: NOW } }

  it('a 6.3 thread picks the account with room in the bucket; a Sol thread is unaffected', () => {
    for (const scored of [headroom, undefined]) {
      expect(chooseAccount({ pin: null, current: null, model: 'gpt-6.3-astra', provider: 'codex', snapshot: snap, headroom: scored, now: NOW }).current).toBe('B')
      // Sticky on A: the 6.3 thread leaves it, the Sol thread stays.
      expect(chooseAccount({ pin: null, current: 'A', model: 'gpt-6.3-astra', provider: 'codex', snapshot: snap, headroom: scored, now: NOW }).current).toBe('B')
      expect(chooseAccount({ pin: null, current: 'A', model: 'gpt-6.2-sol', provider: 'codex', snapshot: snap, headroom: scored, now: NOW }).current).toBe('A')
    }
    expect(chooseAccount({ pin: null, current: null, model: 'gpt-6.2-sol', provider: 'codex', snapshot: snap, headroom, now: NOW }).current).toBe('A')
  })

  it('a pin is still the route: the expected account follows the bucket', () => {
    expect(chooseAccount({ pin: 'A', current: null, model: 'gpt-6.3-astra', provider: 'codex', snapshot: snap, headroom, now: NOW })).toEqual({ route: { account: 'A', pin: true }, current: 'B' })
  })

  it('a model the poll calls unavailable is out on that account until its time, for that model alone', () => {
    const gated = codexSnapshot({ A: [fine('week', 10), { label: 'gpt-6-astra:gate', usedPercent: 100, resetsAt: NOW + 60_000 }], B: [fine('week', 60)] })
    expect(chooseAccount({ pin: null, current: 'A', model: 'gpt-6-astra', provider: 'codex', snapshot: gated, headroom, now: NOW }).current).toBe('B')
    expect(chooseAccount({ pin: null, current: 'A', model: 'gpt-6-astra', provider: 'codex', snapshot: gated, headroom, now: NOW + 60_001 }).current).toBe('A')
    expect(chooseAccount({ pin: null, current: 'A', model: 'gpt-6.3-astra', provider: 'codex', snapshot: gated, headroom, now: NOW }).current).toBe('A')
  })
})

describe('planReport (the live case of 2026-12-19)', () => {
  const report = { profileName: 'p', windows: [{ label: 'Fable', usedPercent: 0 }, { label: 'Credits', usedPercent: 100 }] }
  it('a Claude account\'s spent extra-usage credits are no plan window: the account keeps its room', () => {
    expect(eligible('p', { serviceId: 'claude-code', reports: [report], tiers: ['5h', 'Weekly', 'Fable'], now: 0 })).toBe(true)
    expect(planReport('claude-code', report).windows.map((w) => w.label)).toEqual(['Fable'])
  })
  it('every other service keeps its Credits window, and a report with none is the same object', () => {
    expect(eligible('p', { serviceId: 'codex', reports: [report], tiers: ['5h', 'week'], now: 0 })).toBe(false)
    const plain = { profileName: 'p', windows: [{ label: '5h', usedPercent: 1 }] }
    expect(planReport('claude-code', plain)).toBe(plain)
    expect(planReport('claude-code', undefined)).toBeUndefined()
  })
})
