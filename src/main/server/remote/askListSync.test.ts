import { DatabaseSync } from 'node:sqlite'
import { expect, it, vi } from 'vitest'
import type { AskEvent } from '@shared/askList'
import type { SyncPolicyValue } from '@shared/syncPolicy'
import { AskBook, noteAsks, pressAsk, type AskCaller } from '../askList'
import { AskListSync } from './askListSync'

type Host = { name: string; book: AskBook; sync: AskListSync; links: Map<string, { id: string; connected: boolean; env: { name: string }; request: ReturnType<typeof vi.fn> }> }

function host(name: string, policy: () => SyncPolicyValue = () => 'edit'): Host {
  const book = new AskBook(new DatabaseSync(':memory:'))
  const links: Host['links'] = new Map()
  const sync = new AskListSync({ book, peers: { all: () => [...links.values()], get: (id: string) => links.get(id) } as never, policy, log: () => {} })
  sync.start()
  return { name, book, sync, links }
}

/** A link between two hosts: each side's calls are answered by the other's book, as index.ts answers them. */
function link(a: Host, b: Host): void {
  const end = (from: Host, to: Host) => ({
    id: to.name,
    connected: true,
    env: { name: to.name },
    request: vi.fn(async (method: string, params: { askList?: AskEvent[] }) => {
      if (method === 'askList.get') return { askList: to.book.get() }
      // A host hears a write as a peer's push: what it adds is not sent back to the sender.
      to.sync.onPeerPush(from.name, { push: 'askList', askList: params.askList ?? [] })
      return { askList: [] }
    })
  })
  a.links.set(b.name, end(a, b))
  b.links.set(a.name, end(b, a))
}

const caller = (name: string): AskCaller => ({ thread: { host: name, sessionId: 't', title: 'Polish' }, place: { key: 'code:garden', name: 'Garden' }, batch: false })
const deps = { threadOf: () => null, keep: async () => 'refused' }
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 0))
const ids = (h: Host): string[] => h.book.list().map((ask) => `${ask.words}:${ask.state}:${ask.times}`).sort()

it('gives every computer the same list: what each recorded apart, then each change as it happens', async () => {
  const mac = host('mac')
  const box = host('box')
  const mini = host('mini')
  await noteAsks(mac.book, caller('mac'), { asks: [{ words: 'Even cards' }] }, deps)
  await noteAsks(box.book, caller('box'), { asks: [{ words: 'Dark price tags' }] }, deps)
  link(mac, box)
  link(mini, box)
  await mac.sync.linkUp('box')
  await mini.sync.linkUp('box')
  await settle()
  expect(ids(mac)).toEqual(['Dark price tags:heard:1', 'Even cards:heard:1'])
  expect(ids(box)).toEqual(ids(mac))
  expect(ids(mini)).toEqual(ids(mac))

  // A press on the mini reaches the Mac through the box, as the new event alone.
  const cards = mini.book.list().find((ask) => ask.words === 'Even cards')!
  for (const h of [mac, box, mini]) for (const l of h.links.values()) l.request.mockClear()
  pressAsk(mini.book, { press: 'wrong', id: cards.id })
  await settle()
  expect(ids(mac)).toContain('Even cards:heard:2')
  expect(ids(box)).toEqual(ids(mac))
  expect(mini.links.get('box')!.request).toHaveBeenCalledExactlyOnceWith('askList.set', { askList: [expect.objectContaining({ kind: 'wrong', ask: cards.id })] })
  // The box passed it on to the Mac and not back to the mini; the Mac had nobody new to tell.
  expect(box.links.get('mac')!.request).toHaveBeenCalledTimes(1)
  expect(box.links.get('mini')!.request).not.toHaveBeenCalled()
  expect(mac.links.get('box')!.request).not.toHaveBeenCalled()
})

it('takes and sends nothing with sync off, and only takes when it follows', async () => {
  let policy: SyncPolicyValue = 'off'
  const mac = host('mac', () => policy)
  const box = host('box')
  await noteAsks(mac.book, caller('mac'), { asks: [{ words: 'Mine' }] }, deps)
  await noteAsks(box.book, caller('box'), { asks: [{ words: 'Theirs' }] }, deps)
  link(mac, box)
  await mac.sync.linkUp('box')
  expect(mac.links.get('box')!.request).not.toHaveBeenCalled()
  policy = 'follow'
  await mac.sync.linkUp('box')
  expect(ids(mac)).toEqual(['Mine:heard:1', 'Theirs:heard:1'])
  expect(ids(box)).toEqual(['Theirs:heard:1'])
})

it('agrees on delete against merge made on two computers apart, and a trimmed ask does not come back from a third', async () => {
  const mac = host('mac')
  const box = host('box')
  const mini = host('mini')
  await noteAsks(box.book, caller('box'), { asks: [{ words: 'Even cards' }, { words: 'Cards one height' }] }, deps)
  link(mac, box)
  link(mini, box)
  await mac.sync.linkUp('box')
  await mini.sync.linkUp('box')
  await settle()
  const [cards, height] = box.book.list().map((ask) => ask.id)
  expect(ids(mini)).toEqual(ids(mac))

  // Out of reach of each other: he deletes the ask on the Mac and merges the other ask into it on the mini.
  for (const h of [mac, box, mini]) for (const l of h.links.values()) l.connected = false
  pressAsk(mac.book, { press: 'remove', id: cards })
  pressAsk(mini.book, { press: 'join', id: height, into: cards })
  expect(ids(mac)).toEqual(['Cards one height:heard:1'])
  expect(ids(mini)).toEqual(['Even cards:heard:2'])

  // Back in reach, in either order: the deletion stands, the other ask is its own line, and all three agree.
  for (const h of [mac, box, mini]) for (const l of h.links.values()) l.connected = true
  await mini.sync.linkUp('box')
  await mac.sync.linkUp('box')
  await mini.sync.linkUp('box')
  await settle()
  for (const h of [mac, box, mini]) expect(ids(h), h.name).toEqual(['Cards one height:heard:1'])
  // Every computer keeps of the deleted ask only its deletion, and takes its old events from nobody.
  for (const h of [mac, box, mini]) expect(h.book.get().filter((event) => event.ask === cards).map((event) => event.kind), h.name).toEqual(['removed'])
  const old = { id: 'late', ask: cards, at: 5, by: 'thread', kind: 'said', words: 'Even cards' } as AskEvent
  expect(mini.book.take([old])).toEqual([])
  expect(ids(mini)).toEqual(['Cards one height:heard:1'])
})
