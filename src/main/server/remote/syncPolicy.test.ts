import { describe, expect, it } from 'vitest'
import type { HostKind } from '@shared/computerKind'
import type { ServerPush } from '@shared/contract'
import { POLICY_HERE_SETTING, POLICY_SETTING, SyncPolicyBook, SyncPolicyHere, callerOf, forwardRefusal, type CallerSeen } from './syncPolicy'

function memStore(init: Record<string, string> = {}) {
  const map = new Map(Object.entries(init))
  return { map, getSetting: (k: string) => map.get(k) ?? null, setSetting: (k: string, v: string | null) => void (v === null ? map.delete(k) : map.set(k, v)) }
}

function box(kinds: Record<string, HostKind>, init: Record<string, string> = {}) {
  const store = memStore(init)
  const pushed: [string, ServerPush][] = []
  const book = new SyncPolicyBook({
    store,
    self: 'box',
    kindOf: (id) => kinds[id] ?? null,
    computers: () => Object.keys(kinds),
    push: (id, frame) => void pushed.push([id, frame]),
    log: () => {}
  })
  return { book, store, pushed, kinds }
}

describe('the box keeps every computer’s row', () => {
  it('reads the defaults for each kind; an old full key has no row until its key is swapped, so nothing of its is refused', () => {
    const { book } = box({ mini: 'own', pc: 'given', purdue: 'managed', old: 'admin', mac: 'giver' })
    expect(book.rowFor('mini')).toEqual({ shared: 'edit', harness: 'edit', memory: 'edit', looks: 'edit' })
    expect(book.rowFor('pc')).toEqual({ shared: 'follow', harness: 'off', memory: 'off', looks: 'follow' })
    expect(book.rowFor('old')).toBeNull()
    expect(book.refusal('old', 'rules.set')).toBeNull()
    expect(book.list('giver', null).map((c) => c.environmentId)).not.toContain('old')
    expect(() => book.set('giver', 'mac', 'old', 'shared', 'off')).toThrow(/not a computer the box knows/)
    expect(book.rowFor('purdue')).toEqual({ shared: 'off', harness: 'off', memory: 'off', looks: 'follow' })
    expect(book.rowFor('phone')).toBeNull()
    expect(book.rowFor(null)).toBeNull()
  })

  it('a set by the giver is kept, the computer hears its row moved, and a default value leaves nothing stored', () => {
    const { book, store, pushed } = box({ mini: 'own' })
    book.set('giver', 'mac', 'mini', 'memory', 'off')
    expect(JSON.parse(store.map.get(POLICY_SETTING)!)).toEqual({ mini: { memory: 'off' } })
    expect(pushed).toEqual([['mini', { push: 'sync.policy' }]])
    expect(book.rowFor('mini')?.memory).toBe('off')
    book.set('phone', null, 'mini', 'memory', 'edit')
    expect(store.map.has(POLICY_SETTING)).toBe(false)
  })

  it('reads its setting once for every frame that asks, and again after its own write', () => {
    const { book, store } = box({ mini: 'own' }, { [POLICY_SETTING]: JSON.stringify({ mini: { memory: 'off' } }) })
    let reads = 0
    const get = store.getSetting
    store.getSetting = (k: string) => (k === POLICY_SETTING && reads++, get(k))
    for (let i = 0; i < 100; i++) {
      expect(book.refusal('mini', 'session.list')).toBeNull()
      expect(book.refusal('mini', 'memory.files')).toMatch(/memory.files is off/)
    }
    expect(reads).toBe(1)
    book.set('giver', 'mac', 'mini', 'memory', 'edit')
    expect(book.refusal('mini', 'memory.files')).toBeNull()
    expect(reads).toBe(2)
  })

  it("an own computer sets its own and other own computers' rows, never the giver's or a given's", () => {
    const { book } = box({ mini: 'own', gaming: 'own', mac: 'giver', pc: 'given' })
    expect(() => book.set('own', 'mini', 'gaming', 'shared', 'follow')).not.toThrow()
    expect(() => book.set('own', 'mini', 'mini', 'looks', 'off')).not.toThrow()
    expect(() => book.set('own', 'mini', 'mac', 'shared', 'follow')).toThrow(/forbidden: sync.policy.set/)
    expect(() => book.set('own', 'mini', 'pc', 'shared', 'off')).toThrow(/forbidden/)
  })

  it('a given or managed computer, an old full key and the box set nothing, their own row included', () => {
    const { book } = box({ pc: 'given', purdue: 'managed', old: 'admin' })
    expect(() => book.set('given', 'pc', 'pc', 'shared', 'off')).toThrow(/forbidden/)
    expect(() => book.set('managed', 'purdue', 'purdue', 'looks', 'off')).toThrow(/forbidden/)
    expect(() => book.set('admin', 'old', 'pc', 'shared', 'off')).toThrow(/forbidden/)
    expect(() => book.set('box', null, 'pc', 'shared', 'off')).toThrow(/forbidden/)
  })

  it('refuses a value outside the table and a computer it does not know', () => {
    const { book } = box({ pc: 'given' })
    expect(() => book.set('giver', 'mac', 'pc', 'shared', 'edit')).toThrow(/cannot be follow and edit on a given computer/)
    expect(() => book.set('giver', 'mac', 'gone', 'shared', 'off')).toThrow(/not a computer the box knows/)
  })

  it('a stored value its new kind may not hold reads as that kind’s default', () => {
    const { book, kinds } = box({ mini: 'own' }, { [POLICY_SETTING]: JSON.stringify({ mini: { shared: 'edit', looks: 'off' } }) })
    kinds.mini = 'given'
    expect(book.rowFor('mini')).toEqual({ shared: 'follow', harness: 'off', memory: 'off', looks: 'off' })
  })

  it('lists every row to the giver and his phone, own rows to an own computer, and its own row alone to any other', () => {
    const { book } = box({ mini: 'own', gaming: 'own', mac: 'giver', pc: 'given' })
    const ids = (c: { environmentId: string }[]) => c.map((x) => x.environmentId)
    expect(ids(book.list('giver', 'mac'))).toEqual(['mini', 'gaming', 'mac', 'pc'])
    expect(ids(book.list('phone', null))).toEqual(['mini', 'gaming', 'mac', 'pc'])
    expect(ids(book.list('own', 'mini'))).toEqual(['mini', 'gaming'])
    expect(ids(book.list('given', 'pc'))).toEqual(['pc'])
    expect(book.list('given', 'pc')[0].allowed.shared).toEqual(['off', 'follow'])
  })

  describe('beside the capability check', () => {
    it('off: a write of that kind is refused', () => {
      const { book } = box({ mini: 'own' }, { [POLICY_SETTING]: JSON.stringify({ mini: { memory: 'off' } }) })
      expect(book.refusal('mini', 'memory.exchange')).toMatch(/^forbidden: memory.exchange is off/)
      expect(book.refusal('mini', 'memory.files')).toMatch(/is off/)
    })

    it('follow: a write is refused and a read is not', () => {
      const { book } = box({ mini: 'own' }, { [POLICY_SETTING]: JSON.stringify({ mini: { shared: 'follow' } }) })
      for (const m of ['skills.set', 'addons.remove', 'rules.set', 'defaults.set', 'project.settings.set']) expect(book.refusal('mini', m)).toMatch(/follow only/)
      expect(book.refusal('mini', 'skills.list')).toBeNull()
      expect(book.refusal('mini', 'rules.get')).toBeNull()
    })

    it('a given computer writes no themes, as before sync options', () => {
      const { book } = box({ pc: 'given' })
      expect(book.refusal('pc', 'appearance.set')).toMatch(/follow only/)
    })

    it('what is never switchable passes whatever the row: Away, acks, withdrawals, Remove, the deploy', () => {
      const all = { shared: 'off', harness: 'off', memory: 'off', looks: 'off' }
      const { book } = box({ pc: 'given', mini: 'own' }, { [POLICY_SETTING]: JSON.stringify({ pc: all, mini: all }) })
      for (const m of ['away.apply', 'devices.ack', 'devices.mail', 'accounts.pull', 'peer.register', 'code.latest', 'release.announce', 'host.deployStatus']) {
        expect(book.refusal('pc', m)).toBeNull()
        expect(book.refusal('mini', m)).toBeNull()
      }
    })

    it('his phone and the box’s own socket have no row and are never refused by it', () => {
      const { book } = box({ mini: 'own' })
      expect(book.refusal(null, 'skills.set')).toBeNull()
    })
  })
})

describe('his pick of projects, in the same row (lane L4)', () => {
  it("reads a pick L4 kept in its own setting, and moves it into the computer's row at the next set, clearing that setting", () => {
    const { book, store } = box({ mini: 'own' }, { 'sync.checkouts.mini': '["p1","p2"]', 'sync.checkouts.box': '["p3"]' })
    expect(book.pickOf('mini')).toEqual(['p1', 'p2'])
    expect(book.list('giver', null)[0].checkouts).toEqual(['p1', 'p2'])
    // A read writes nothing: an older build on the same data still reads it.
    expect(store.map.get('sync.checkouts.mini')).toBe('["p1","p2"]')
    expect(store.map.has(POLICY_SETTING)).toBe(false)
    book.setPick('giver', 'mini', ['p2'])
    expect(store.map.has('sync.checkouts.mini')).toBe(false)
    expect(JSON.parse(store.map.get(POLICY_SETTING)!)).toEqual({ mini: { checkouts: ['p2'] } })
    expect(book.pickOf('box')).toEqual(['p3'])
    expect(book.pickOf('gaming')).toBeNull()
  })

  it('a pick sits beside the values: setting one keeps the other', () => {
    const { book, store, pushed } = box({ mini: 'own' })
    book.setPick('giver', 'mini', ['p1', 'p1', 'p2'])
    book.set('giver', 'mac', 'mini', 'shared', 'follow')
    expect(JSON.parse(store.map.get(POLICY_SETTING)!)).toEqual({ mini: { checkouts: ['p1', 'p2'], shared: 'follow' } })
    book.setPick('giver', 'mini', null)
    book.set('giver', 'mac', 'mini', 'shared', 'edit')
    expect(store.map.has(POLICY_SETTING)).toBe(false)
    expect(pushed.map(([id]) => id)).toEqual(['mini', 'mini', 'mini', 'mini'])
  })

  it("checkouts.pick.set's rule holds: own sets own, never the giver's or the box's; given and managed keep none; the box's socket none", () => {
    const { book } = box({ mini: 'own', gaming: 'own', mac: 'giver', pc: 'given', purdue: 'managed' })
    expect(() => book.setPick('own', 'gaming', ['p1'])).not.toThrow()
    expect(() => book.setPick('own', 'mac', ['p1'])).toThrow(/^forbidden/)
    expect(() => book.setPick('own', 'box', ['p1'])).toThrow(/^forbidden/)
    expect(() => book.setPick('giver', 'box', ['p1'])).not.toThrow()
    expect(() => book.setPick('giver', 'pc', ['p1'])).toThrow(/keeps no checkouts/)
    expect(() => book.setPick('giver', 'purdue', [])).toThrow(/keeps no checkouts/)
    expect(() => book.setPick('giver', 'gone', [])).toThrow(/does not know/)
    expect(() => book.setPick('box', 'mini', ['p2'])).toThrow(/^forbidden/)
  })

  it('sync.policy.get carries the pick where the kind keeps checkouts, null for every project', () => {
    const { book } = box({ mini: 'own', gaming: 'own', pc: 'given' }, { [POLICY_SETTING]: JSON.stringify({ mini: { checkouts: ['p1'] } }) })
    const rows = book.list('giver', null)
    expect(rows.map((r) => [r.environmentId, r.checkouts])).toEqual([['mini', ['p1']], ['gaming', null], ['pc', undefined]])
  })
})

describe('who asks, on the box', () => {
  const seen = (over: Partial<CallerSeen>): CallerSeen => ({ local: false, keyId: 'k', linkEnv: null, registeredEnv: null, boundEnv: null, giverKeyId: 'kg', ...over })
  const kinds: Record<string, HostKind> = { mac: 'giver', mini: 'own', pc: 'given' }
  const kindOf = (id: string) => kinds[id] ?? null

  it('a computer by its link, else its live registration, else its binding, read as its kind', () => {
    expect(callerOf(seen({ linkEnv: 'mini', registeredEnv: 'pc' }), kindOf)).toEqual({ caller: 'own', env: 'mini' })
    expect(callerOf(seen({ registeredEnv: 'mac', boundEnv: 'pc' }), kindOf)).toEqual({ caller: 'giver', env: 'mac' })
    expect(callerOf(seen({ boundEnv: 'pc' }), kindOf)).toEqual({ caller: 'given', env: 'pc' })
  })

  it('a computer the box has no kind for is an old full key; no computer is the giver by key, else his phone; this host is null', () => {
    expect(callerOf(seen({ registeredEnv: 'purdue' }), kindOf)).toEqual({ caller: 'admin', env: 'purdue' })
    expect(callerOf(seen({ keyId: 'kg' }), kindOf)).toEqual({ caller: 'giver', env: null })
    expect(callerOf(seen({}), kindOf)).toEqual({ caller: 'phone', env: null })
    expect(callerOf(seen({ local: true, linkEnv: 'mini' }), kindOf)).toEqual({ caller: null, env: null })
  })

  it("a sync option's set takes only a key paired as his phone for the phone; any other unplaced key is an old full key", () => {
    expect(callerOf(seen({ client: 'phone' }), kindOf, true)).toEqual({ caller: 'phone', env: null })
    expect(callerOf(seen({ client: 'desktop' }), kindOf, true)).toEqual({ caller: 'admin', env: null })
    expect(callerOf(seen({}), kindOf, true)).toEqual({ caller: 'admin', env: null })
    expect(callerOf(seen({ keyId: 'kg' }), kindOf, true)).toEqual({ caller: 'giver', env: null })
    expect(callerOf(seen({ boundEnv: 'mini' }), kindOf, true)).toEqual({ caller: 'own', env: 'mini' })
  })

  it('a computer that is not the box forwards only its own window’s ask', () => {
    expect(forwardRefusal('sync.policy.set', true)).toBeNull()
    expect(forwardRefusal('sync.policy.set', false)).toBe("forbidden: sync.policy.set is his own press in this computer's window")
    expect(forwardRefusal('checkouts.pick.set', false)).toMatch(/^forbidden/)
  })

  it('keeps the row of a computer whose kind it knew while it is asleep (the giver off its link)', () => {
    const { book, kinds: k } = box({ mac: 'giver' })
    book.set('phone', null, 'mac', 'looks', 'follow')
    delete k.mac
    expect(book.rowFor('mac')?.looks).toBe('follow')
    expect(() => book.set('phone', null, 'mac', 'looks', 'edit')).not.toThrow()
  })
})

describe('a computer keeps its own row as the box said it', () => {
  function here(answer: unknown | Error) {
    const store = memStore()
    let moved = 0
    const asked: string[] = []
    const h = new SyncPolicyHere({
      store,
      environmentId: 'mini',
      link: (id) =>
        id === 'down'
          ? null
          : {
              request: async <T,>(method: string): Promise<T> => {
                asked.push(`${id}:${method}`)
                if (answer instanceof Error) throw answer
                return answer as T
              }
            },
      moved: () => void moved++,
      log: () => {}
    })
    return { h, store, asked, moved: () => moved }
  }
  const mine = { environmentId: 'mini', kind: 'own', row: { shared: 'follow', harness: 'edit', memory: 'off', looks: 'edit' }, allowed: {} }

  it('every kind reads edit until the box first answers', () => {
    const { h } = here({ computers: [] })
    expect(h.value('shared')).toBe('edit')
    expect(h.value('memory')).toBe('edit')
  })

  it("a given or managed computer reads a managed computer's defaults until the box first answers: nothing copied", () => {
    const store = memStore()
    const h = new SyncPolicyHere({ store, environmentId: 'pc', defaultKind: () => 'managed', link: () => null, log: () => {} })
    expect([h.value('shared'), h.value('harness'), h.value('memory'), h.value('looks')]).toEqual(['off', 'off', 'off', 'follow'])
  })

  it('reads its row at a link-up and keeps it; the facts read the sync part again', async () => {
    const { h, store, moved } = here({ computers: [{ ...mine, environmentId: 'other' }, mine] })
    await h.refresh('box')
    expect(h.value('shared')).toBe('follow')
    expect(h.value('memory')).toBe('off')
    expect(JSON.parse(store.map.get(POLICY_HERE_SETTING)!)).toEqual(mine.row)
    expect(moved()).toBe(1)
    await h.refresh('box')
    expect(moved()).toBe(1)
  })

  it('keeps only the values the table knows from what a link answers', async () => {
    const { h, store } = here({ computers: [{ ...mine, row: { shared: 'everything', harness: 'off' } }] })
    await h.refresh('box')
    expect(JSON.parse(store.map.get(POLICY_HERE_SETTING)!)).toEqual({ harness: 'off' })
    expect(h.value('shared')).toBe('edit')
    expect(h.value('harness')).toBe('off')
  })

  it('a host that keeps no row for it, or does not know the method, leaves the row as it was', async () => {
    const none = here({ computers: [] })
    await none.h.refresh('mac')
    expect(none.store.map.has(POLICY_HERE_SETTING)).toBe(false)
    const old = here(new Error('unknown method sync.policy.get'))
    await old.h.refresh('box')
    expect(old.h.value('shared')).toBe('edit')
    await old.h.refresh('down')
    expect(old.asked).toEqual(['box:sync.policy.get'])
  })

  it("the box's sync.policy push reads it again from that link", async () => {
    const { h, asked } = here({ computers: [mine] })
    expect(h.onPeerPush('box', { push: 'sync.policy' } as ServerPush)).toBe(true)
    expect(h.onPeerPush('box', { push: 'sync.now' } as ServerPush)).toBe(false)
    await new Promise((r) => setTimeout(r, 0))
    expect(asked).toEqual(['box:sync.policy.get'])
    expect(h.value('shared')).toBe('follow')
  })
})
