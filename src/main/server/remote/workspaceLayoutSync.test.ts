import { expect, it, vi } from 'vitest'
import type { SyncPolicyValue } from '@shared/syncPolicy'
import type { WorkspaceLayout } from '@shared/workspaceLayout'
import { mayReadLayout, WorkspaceLayoutBook, WorkspaceLayoutSync } from './workspaceLayoutSync'

const order = { at: 7, value: ['job:abc', 'chats'] }
const star = { workspaces: { 'job:abc': { favorites: { mail: { at: 8, value: true } } } } }
function setup(policy: SyncPolicyValue = 'edit') {
  const store = { raw: '{bad' as string | null, getSetting() { return this.raw }, setSetting(_: string, value: string | null) { this.raw = value } }
  const book = new WorkspaceLayoutBook(store, () => policy === 'follow')
  const request = vi.fn(async (method: string, params: { workspaceLayout?: WorkspaceLayout }) =>
    ({ workspaceLayout: method === 'workspaceLayout.get' ? star : params.workspaceLayout }))
  const link = { id: 'box', connected: true, env: { name: 'Box' }, request }
  const sync = new WorkspaceLayoutSync({ book, peers: { all: () => [link], get: () => link } as never, policy: () => policy })
  sync.start()
  return { store, book, sync, request }
}

it('persists local choices, merges the peer record at link-up and does not echo pushes', async () => {
  const { store, book, sync, request } = setup()
  expect(book.get()).toEqual({})
  book.write(null, { order })
  expect(request).toHaveBeenCalledWith('workspaceLayout.set', { workspaceLayout: { order } })
  expect(new WorkspaceLayoutBook(store, () => false).get()).toEqual({ order })
  await sync.linkUp('box')
  expect(request).toHaveBeenLastCalledWith('workspaceLayout.set', { workspaceLayout: { order, ...star } })
  request.mockClear()
  const changed = vi.fn()
  book.onChange(changed)
  const newer = { order: { at: 15, value: [] } }
  sync.onPeerPush('box', { push: 'workspaceLayout', workspaceLayout: newer, follow: false })
  book.write('own', newer)
  book.write('giver', { order })
  expect(changed).toHaveBeenCalledTimes(1)
  expect(request).not.toHaveBeenCalled()
})

it('rejects remote writes from computers other than the giver and his own', () => {
  const { book } = setup()
  for (const caller of ['admin', 'managed', 'given', 'phone'] as const)
    expect(() => book.write(caller, star)).toThrow(/forbidden/)
  expect(book.get()).toEqual({})
})

it('a follower takes the box record, even over stale local data, and writes nothing', async () => {
  const { book, store, sync, request } = setup('follow')
  store.raw = JSON.stringify({ order })
  await sync.linkUp('box')
  expect(book.read()).toEqual({ workspaceLayout: star, follow: true })
  expect(() => book.write(null, { order })).toThrow(/forbidden/)
  sync.onPeerPush('box', { push: 'workspaceLayout', workspaceLayout: { order }, follow: false })
  expect(book.get()).toEqual({ order })
  expect(request).toHaveBeenCalledExactlyOnceWith('workspaceLayout.get', {})
})

it('off ignores link-up and pushes and keeps a local choice here', async () => {
  const { book, sync, request } = setup('off')
  await sync.linkUp('box')
  book.write(null, { order })
  sync.onPeerPush('box', { push: 'workspaceLayout', workspaceLayout: star, follow: false })
  expect(book.get()).toEqual({ order })
  expect(request).not.toHaveBeenCalled()
})

it('allows only the local window, live giver and proved own device on reads and pushes', () => {
  const client = { kind: 'remote', keyId: 'key', name: 'host', audience: 'client' } as const
  expect(mayReadLayout({ kind: 'local' }, false, false)).toBe(true)
  expect(mayReadLayout({ kind: 'local', thread: 't' }, false, false)).toBe(false)
  expect(mayReadLayout({ ...client, caps: ['admin'] }, true, false)).toBe(true)
  expect(mayReadLayout({ ...client, caps: ['admin'] }, false, false)).toBe(false)
  expect(mayReadLayout({ ...client, caps: ['device', 'own'] }, false, true)).toBe(true)
  expect(mayReadLayout({ ...client, caps: ['device', 'own'] }, false, false)).toBe(false)
  expect(mayReadLayout({ ...client, caps: ['device'] }, false, false)).toBe(false)
  expect(mayReadLayout({ ...client, caps: ['read'] }, true, false)).toBe(false)
  expect(mayReadLayout({ ...client, caps: ['admin'], client: 'phone' }, true, false)).toBe(false)
  expect(mayReadLayout({ ...client, caps: ['admin'], audience: 'mcp' }, true, false)).toBe(false)
  expect(mayReadLayout({ ...client, caps: ['admin'], via: 'box' }, true, false)).toBe(false)
})

it('purges a demoted host, rejects requests and drops late data until access returns', () => {
  const { book, store, request } = setup()
  const reset = vi.fn()
  book.onReset(reset)
  book.write(null, star)
  request.mockClear()
  book.setAccess('denied')
  book.take(star)
  book.announce()
  expect(store.raw).toBeNull()
  expect(reset).toHaveBeenCalledTimes(1)
  expect(() => book.read()).toThrow(/forbidden/)
  expect(() => book.write(null, star)).toThrow(/forbidden/)
  expect(request).not.toHaveBeenCalled()
  book.setAccess('allowed')
  expect(book.get()).toEqual({})
})

it('keeps a current unstar when a window or link sends a stamp 100 days ahead and the box replays its star', () => {
  const day = 86_400_000
  const now = 200 * day
  const future = now + 100 * day
  const ahead = {
    order: { at: future, value: ['chats'] },
    workspaces: { 'job:abc': { hidden: { at: future, value: true }, favorites: {
      mail: { at: future, value: true }, tasks: { at: now + day, value: true }
    } } }
  }
  for (const source of ['window', 'link', 'push']) {
    const { store } = setup()
    const book = new WorkspaceLayoutBook(store, () => false, () => now)
    book.take(star)
    if (source === 'push') book.take(ahead)
    else book.write(source === 'window' ? null : 'own', ahead)
    const mail = { at: now, value: false }
    book.write(null, { workspaces: { 'job:abc': { favorites: { mail } } } })
    book.take(star)
    expect(JSON.parse(store.raw!)).toEqual({ workspaces: { 'job:abc': {
      favorites: { mail, tasks: { at: now + day, value: true } }
    } } })
  }
})

it('withholds a cached own record until confirmation and purges it on an offline demotion', () => {
  for (const access of ['allowed', 'denied'] as const) {
    const { book, store, request } = setup()
    const changed = vi.fn()
    store.raw = JSON.stringify(star)
    book.onChange(changed)
    book.setAccess('pending')
    book.announce()
    book.take({ order })
    expect(book.get()).toEqual({})
    expect(() => book.read()).toThrow(/forbidden/)
    expect(() => book.write(null, { order })).toThrow(/forbidden/)
    expect(changed).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
    expect(store.raw).toEqual(JSON.stringify(star))
    book.setAccess(access)
    if (access === 'allowed') {
      expect(changed).toHaveBeenCalledExactlyOnceWith(star)
      expect(book.read().workspaceLayout).toEqual(star)
    } else {
      expect(store.raw).toBeNull()
      expect(changed).not.toHaveBeenCalled()
      expect(() => book.read()).toThrow(/forbidden/)
    }
  }
})

it('allows a local cached read for 30 days on the same pairing without extending it or accepting writes', () => {
  const day = 86_400_000
  let now = 100 * day
  const settings = new Map<string, string>()
  const store = {
    getSetting: (key: string) => settings.get(key) ?? null,
    setSetting(key: string, value: string | null) {
      if (value === null) settings.delete(key)
      else settings.set(key, value)
    }
  }
  const start = () => new WorkspaceLayoutBook(store, () => false, () => now)
  const owner = start()
  owner.setAccess('allowed', { box: 'box', generation: 3, at: now })
  owner.write(null, star)
  const offline = start()
  offline.setAccess('pending')
  const reset = vi.fn()
  offline.onReset(reset)
  const read = () => offline.readCached('box', 3)
  expect(() => offline.readCached('other', 3)).toThrow(/forbidden/)
  expect(() => offline.readCached('box', 4)).toThrow(/forbidden/)
  now--
  expect(read).toThrow(/forbidden/)
  now += 30 * day + 1
  expect(read()).toEqual({ workspaceLayout: star, follow: true })
  expect(offline.get()).toEqual({})
  expect(() => offline.write(null, { order })).toThrow(/forbidden/)
  offline.take({ order })
  expect(read().workspaceLayout).toEqual(star)
  now++
  expect(read).toThrow(/forbidden/)
  offline.setAccess('allowed', { box: 'box', generation: 3, at: now })
  offline.setAccess('pending')
  expect(read().workspaceLayout).toEqual(star)
  reset.mockClear()
  offline.setAccess('denied')
  expect(reset).toHaveBeenCalledTimes(1)
  expect(settings.size).toBe(0)
  offline.setAccess('pending')
  expect(read).toThrow(/forbidden/)
})

it('remembers the latest cached read across restarts, including a read after expiry', () => {
  const day = 86_400_000
  const at = 100 * day
  const settings = new Map<string, string>()
  const store = {
    getSetting: (key: string) => settings.get(key) ?? null,
    setSetting(key: string, value: string | null) {
      if (value === null) settings.delete(key)
      else settings.set(key, value)
    }
  }
  const owner = new WorkspaceLayoutBook(store, () => false, () => at)
  owner.setAccess('allowed', { box: 'box', generation: 1, at })
  owner.write(null, star)
  function restart(days: number) {
    const offline = new WorkspaceLayoutBook(store, () => false, () => at + days * day)
    offline.setAccess('pending')
    return offline.readCached('box', 1).workspaceLayout
  }
  expect(restart(12)).toEqual(star)
  expect(() => restart(11)).toThrow(/forbidden/)
  expect(restart(12)).toEqual(star)
  expect(restart(29)).toEqual(star)
  expect(() => restart(31)).toThrow(/forbidden/)
  expect(() => restart(30)).toThrow(/forbidden/)
})
