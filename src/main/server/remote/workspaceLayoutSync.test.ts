import { expect, it, vi } from 'vitest'
import type { SyncPolicyValue } from '@shared/syncPolicy'
import type { WorkspaceLayout } from '@shared/workspaceLayout'
import { WorkspaceLayoutBook, WorkspaceLayoutSync } from './workspaceLayoutSync'

const order = { at: 7, value: ['job:abc', 'chats'] }
const star = { workspaces: { 'job:abc': { favorites: { mail: { at: 8, value: true } } } } }
function setup(policy: SyncPolicyValue = 'edit') {
  const store = { raw: '{bad', getSetting() { return this.raw }, setSetting(_: string, value: string) { this.raw = value } }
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
