import { describe, expect, it, vi } from 'vitest'
import type { Appearance } from '@shared/appearanceSync'
import { APPEARANCE_REFUSAL, AppearanceBook, AppearanceSync, writesAppearance } from './appearanceSync'

function memoryStore() {
  const map = new Map<string, string>()
  return {
    getSetting: (key: string) => map.get(key) ?? null,
    setSetting: (key: string, value: string | null) => (value === null ? map.delete(key) : map.set(key, value))
  }
}

/** A host as the leg sees it over a link: its own book, and its refusal for a follower. */
function farHost(opts: { refuse?: boolean; connected?: boolean } = {}) {
  const book = new AppearanceBook(memoryStore())
  const request = vi.fn(async (method: string, params: { appearance?: Appearance }) => {
    if (method === 'appearance.get') return { appearance: book.get() }
    if (method === 'appearance.set') {
      if (opts.refuse) throw new Error(APPEARANCE_REFUSAL)
      book.take(params.appearance!)
      return { appearance: book.get() }
    }
    throw new Error(`unknown method ${method}`)
  })
  const link = { id: 'box', connected: opts.connected ?? true, env: { name: 'The box' }, request }
  return { book, link }
}

function leg(far: ReturnType<typeof farHost>, policy?: () => 'off' | 'follow' | 'edit') {
  const book = new AppearanceBook(memoryStore())
  const peers = { get: (id: string) => (id === far.link.id ? far.link : undefined), all: () => [far.link] }
  const sync = new AppearanceSync({ book, peers: peers as never, policy, log: () => {} })
  sync.start()
  return { book, sync }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('AppearanceBook', () => {
  it('stores the newer fields and tells listeners only of a move', () => {
    const book = new AppearanceBook(memoryStore())
    const heard = vi.fn()
    book.onChange(heard)
    expect(book.take({ code: { value: 'light', at: 5 } })).toEqual(['code'])
    expect(book.take({ code: { value: 'dark', at: 4 } })).toEqual([])
    expect(book.get().code).toEqual({ value: 'light', at: 5 })
    expect(heard).toHaveBeenCalledTimes(1)
  })
})

describe('AppearanceSync', () => {
  it('sends a choice made here to the box at once', async () => {
    const far = farHost()
    const here = leg(far)
    here.book.take({ favorites: { value: ['m1'], at: 10 } })
    await flush()
    expect(far.book.get().favorites).toEqual({ value: ['m1'], at: 10 })
  })

  it('keeps a choice made while the box was away and gives it at link-up, taking the box newer fields', async () => {
    const far = farHost({ connected: false })
    const here = leg(far)
    here.book.take({ code: { value: 'light', at: 20 } })
    far.book.take({ code: { value: 'dark', at: 10 }, work: { value: 'system', at: 30 } })
    await flush()
    expect(far.link.request).not.toHaveBeenCalled()
    expect(here.book.get().code?.value).toBe('light')

    far.link.connected = true
    await here.sync.linkUp('box')
    expect(here.book.get()).toEqual({ code: { value: 'light', at: 20 }, work: { value: 'system', at: 30 } })
    expect(far.book.get()).toEqual(here.book.get())
  })

  it('merges a push from a link and never sends it back there', async () => {
    const far = farHost()
    const here = leg(far)
    expect(here.sync.onPeerPush('box', { push: 'appearance', appearance: { work: { value: 'light', at: 3 } } } as never)).toBe(true)
    await flush()
    expect(here.book.get().work?.value).toBe('light')
    expect(far.link.request).not.toHaveBeenCalledWith('appearance.set', expect.anything())
  })

  it('follows a host that refuses its writes, and sends it nothing more until the link comes up again', async () => {
    const far = farHost({ refuse: true })
    far.book.take({ code: { value: 'light', at: 50 } })
    const here = leg(far)
    here.book.take({ work: { value: 'dark', at: 60 } })
    await here.sync.linkUp('box')
    expect(here.book.get().code?.value).toBe('light')
    far.link.request.mockClear()
    here.book.take({ favorites: { value: ['x'], at: 70 } })
    await flush()
    expect(far.link.request).not.toHaveBeenCalled()
    expect(far.book.get().work).toBeUndefined()
  })
})

describe('sync options', () => {
  it('follow: takes the box newer fields at link-up and from its pushes, and sends none', async () => {
    const far = farHost()
    far.book.take({ code: { value: 'light', at: 50 } })
    const here = leg(far, () => 'follow')
    here.book.take({ work: { value: 'dark', at: 60 } })
    await here.sync.linkUp('box')
    here.sync.onPeerPush('box', { push: 'appearance', appearance: { favorites: { value: ['m'], at: 70 } } } as never)
    await flush()
    expect(here.book.get().code?.value).toBe('light')
    expect(here.book.get().favorites?.value).toEqual(['m'])
    expect(far.link.request).not.toHaveBeenCalledWith('appearance.set', expect.anything())
    expect(far.book.get().work).toBeUndefined()
  })

  it('a host that refused a write is asked again once the options move', async () => {
    const far = farHost({ refuse: true })
    let value: 'follow' | 'edit' = 'edit'
    const here = leg(far, () => value)
    await here.sync.linkUp('box')
    far.link.request.mockClear()
    here.book.take({ favorites: { value: ['x'], at: 70 } })
    await flush()
    expect(far.link.request).not.toHaveBeenCalled()
    value = 'edit'
    here.sync.policyMoved()
    here.book.take({ favorites: { value: ['y'], at: 80 } })
    await flush()
    expect(far.link.request).toHaveBeenCalledWith('appearance.set', expect.anything())
  })

  it('off: takes nothing and sends nothing', async () => {
    const far = farHost()
    far.book.take({ code: { value: 'light', at: 50 } })
    const here = leg(far, () => 'off')
    here.book.take({ work: { value: 'dark', at: 60 } })
    await here.sync.linkUp('box')
    expect(here.sync.onPeerPush('box', { push: 'appearance', appearance: { favorites: { value: ['m'], at: 70 } } } as never)).toBe(true)
    await flush()
    expect(far.link.request).not.toHaveBeenCalled()
    expect(here.book.get()).toEqual({ work: { value: 'dark', at: 60 } })
  })
})

describe('writesAppearance', () => {
  it('lets the giver and his own computers write; a given, managed or old full key follows', () => {
    expect(writesAppearance('giver')).toBe(true)
    expect(writesAppearance('own')).toBe(true)
    expect(writesAppearance('given')).toBe(false)
    expect(writesAppearance('managed')).toBe(false)
    expect(writesAppearance('admin')).toBe(false)
  })
})
