import { describe, expect, it } from 'vitest'
import { OfficeRequestSchemas } from '@shared/contract-work-office'
import type { LifeosClient } from '../../lifeos/ctx'
import type { PhotoAnswer } from './carrier'
import { addressOf, Faces, FACES_KEPT, mayOpen, NO_CARRIER, NOT_OUTLOOK, RETRY_MS, START_EVERY_MS, type FacesCarrier } from './faces'

const HOUR = 3_600_000
const PURDUE = 'lphale@purdue.edu'
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9])

/** A Purdue mailbox in LifeOS, Outlook on the box signed in as its owner, and a clock. */
function rig(o: { signed?: string | null; running?: boolean; inbox?: string[] } = {}) {
  const t = { now: Date.UTC(2026, 11, 1), signed: o.signed === undefined ? PURDUE : o.signed, running: o.running ?? true }
  const inbox = o.inbox ?? ['ann.lee@purdue.edu', 'bo.wu@purdue.edu', 'outside@gmail.com']
  const asked: string[] = []
  const finds: string[] = []
  const starts: string[] = []
  const carrier: FacesCarrier = {
    known: () => t.signed,
    photosNow: () => t.running && !!t.signed,
    photo: async (a, opts): Promise<PhotoAnswer | null> => {
      if (opts?.start) {
        starts.push(a)
        t.running = true
      }
      if (!t.running) return null
      asked.push(a)
      if (a === 'bo.wu@purdue.edu') return { picture: null, until: t.now + 24 * HOUR }
      return { picture: { type: 'image/jpeg', bytes: JPEG }, until: t.now + 72 * HOUR }
    }
  }
  const lifeos = {
    query: async (fn: string, args: Record<string, unknown> = {}) => {
      if (fn === 'mail:accounts')
        return [
          { _id: 'acc-cosmic', address: 'landon@cosmic.games', defaultSector: 'cosmic' },
          { _id: 'acc-purdue', address: PURDUE, defaultSector: 'purdue' }
        ]
      if (fn === 'mail:find') {
        finds.push(String(args.text))
        const text = String(args.text)
        // a thread he moved into Purdue from another of his accounts: found only when all his mail is searched
        if (!args.accountId) return { rows: text === 'moved.in@purdue.edu' ? [{ sector: 'purdue', participants: ['Moved In <moved.in@purdue.edu>'] }] : [] }
        expect(args.accountId).toBe('acc-purdue')
        // the search's words match more than the address: only a participant counts, and only in the sector
        // as LifeOS keeps them: mostly `Name <Address>` in the address's own case, sometimes bare
        const named = inbox.filter((a) => a === text).map((a, i) => (i % 2 ? a : `Someone Here <${a.replace(/^./, (c) => c.toUpperCase())}>`))
        return { rows: [{ sector: 'purdue', participants: named }, { sector: 'life', participants: ['Private One <private@gmail.com>'] }, { sector: 'purdue', participants: ['Other <other@purdue.edu>'] }] }
      }
      throw new Error(fn)
    }
  } as unknown as LifeosClient
  const sectors: Record<string, string> = { 'w-purdue': 'purdue', 'w-cosmic': 'cosmic' }
  const faces = new Faces({
    carrier: () => carrier,
    lifeos: () => lifeos,
    sector: (id) => {
      if (!sectors[id]) throw new Error('Waiting on is for a Work workspace with a sector')
      return sectors[id] as never
    },
    now: () => t.now
  })
  return { t, faces, asked, finds, starts }
}

describe("Purdue faces from Outlook on the box", () => {
  it('answers a picture or none for addresses in the mailbox, each with how long it holds', async () => {
    const { faces, asked, t } = rig()
    const got = await faces.faces('w-purdue', ['Ann.Lee@purdue.edu', 'bo.wu@purdue.edu'])
    expect(got['ann.lee@purdue.edu']).toEqual({ type: 'image/jpeg', bytes: JPEG.toString('base64'), until: t.now + 72 * HOUR })
    expect(got['bo.wu@purdue.edu']).toEqual({ until: t.now + 24 * HOUR })
    expect(asked).toEqual(['ann.lee@purdue.edu', 'bo.wu@purdue.edu'])
  })

  it('answers again from memory with no call to Outlook, until the answer runs out', async () => {
    const { faces, asked, finds, t } = rig()
    await faces.faces('w-purdue', ['ann.lee@purdue.edu', 'bo.wu@purdue.edu'])
    const again = await faces.faces('w-purdue', ['ann.lee@purdue.edu', 'bo.wu@purdue.edu'])
    expect(again['ann.lee@purdue.edu']).toMatchObject({ type: 'image/jpeg', kept: true })
    expect(again['bo.wu@purdue.edu']).toEqual({ until: t.now + 24 * HOUR, kept: true })
    expect(asked).toHaveLength(2)
    expect(finds).toEqual(['ann.lee@purdue.edu', 'bo.wu@purdue.edu'])
    // a day on, none has run out and is asked again; the photo still holds
    t.now += 25 * HOUR
    await faces.faces('w-purdue', ['ann.lee@purdue.edu', 'bo.wu@purdue.edu'])
    expect(asked).toEqual(['ann.lee@purdue.edu', 'bo.wu@purdue.edu', 'bo.wu@purdue.edu'])
  })

  it("reads a participant's address whether LifeOS keeps it as `Name <address>` or bare", () => {
    expect(addressOf('Ann Lee <Ann.Lee@Purdue.edu>')).toBe('ann.lee@purdue.edu')
    expect(addressOf('"Lee, Ann" <ann.lee@purdue.edu> ')).toBe('ann.lee@purdue.edu')
    expect(addressOf(' Bo.Wu@purdue.edu')).toBe('bo.wu@purdue.edu')
  })

  it('refuses an address that is not in the mailbox: no photo is asked for it', async () => {
    const { faces, asked, t } = rig()
    const got = await faces.faces('w-purdue', ['stranger@purdue.edu', 'private@gmail.com', 'ann.lee@purdue.edu'])
    expect(got['stranger@purdue.edu']).toEqual({ until: t.now + HOUR, refused: true })
    // in his mail, but in another sector's thread
    expect(got['private@gmail.com']).toEqual({ until: t.now + HOUR, refused: true })
    expect(asked).toEqual(['ann.lee@purdue.edu'])
  })

  it('refuses a workspace whose mail does not go through Outlook on the box, and one that is not Work', async () => {
    const { faces, asked } = rig()
    await expect(faces.faces('w-cosmic', ['ann.lee@purdue.edu'])).rejects.toThrow(NOT_OUTLOOK)
    await expect(faces.faces('w-code', ['ann.lee@purdue.edu'])).rejects.toThrow('Work workspace')
    // a sector is decided by its mailbox, not its name: Outlook signed in as someone else has no Purdue faces either
    const other = rig({ signed: 'someone@contoso.com' })
    await expect(other.faces.faces('w-purdue', ['ann.lee@purdue.edu'])).rejects.toThrow(NOT_OUTLOOK)
    expect([...asked, ...other.asked]).toEqual([])
    const none = new Faces({ carrier: () => null, lifeos: () => ({}) as LifeosClient, sector: () => 'purdue' })
    await expect(none.faces('w-purdue', ['ann.lee@purdue.edu'])).rejects.toThrow(NO_CARRIER)
  })

  it('refuses more than 20 at once, here and on the wire', async () => {
    const many = Array.from({ length: 21 }, (_, i) => `p${i}@purdue.edu`)
    await expect(rig().faces.faces('w-purdue', many)).rejects.toThrow('At most 20')
    const schema = OfficeRequestSchemas.find((r) => r.shape.method.value === 'work.office.faces')!
    expect(schema.safeParse({ id: '1', method: 'work.office.faces', params: { workspaceId: 'w', addresses: many } }).success).toBe(false)
    expect(schema.safeParse({ id: '1', method: 'work.office.faces', params: { workspaceId: 'w', addresses: many.slice(1) } }).success).toBe(true)
  })

  it('signed out: every face is "later", nothing asked, and no error', async () => {
    const { faces, asked, finds, t } = rig({ signed: null })
    expect(await faces.faces('w-purdue', ['ann.lee@purdue.edu'], { open: true })).toEqual({ 'ann.lee@purdue.edu': { until: t.now + RETRY_MS, later: true } })
    expect([...asked, ...finds]).toEqual([])
  })

  it('drops every face when he signs out or Outlook signs in as someone else', async () => {
    const { faces, t } = rig()
    await faces.faces('w-purdue', ['ann.lee@purdue.edu'])
    expect(faces.sizes().kept).toBe(1)
    t.signed = null
    await faces.faces('w-purdue', ['ann.lee@purdue.edu'])
    expect(faces.sizes().kept).toBe(0)
    t.signed = PURDUE
    await faces.faces('w-purdue', ['ann.lee@purdue.edu'])
    expect(faces.sizes().kept).toBe(1)
    t.signed = 'someone@contoso.com'
    await faces.faces('w-purdue', ['ann.lee@purdue.edu']).catch(() => null)
    expect(faces.sizes().kept).toBe(0)
  })

  it('never starts the browser: a face asked while it is stopped waits, and fills once it runs for something else', async () => {
    const { faces, asked, t } = rig({ running: false })
    expect(await faces.faces('w-purdue', ['ann.lee@purdue.edu'])).toEqual({ 'ann.lee@purdue.edu': { until: t.now + RETRY_MS, later: true } })
    expect(asked).toEqual([])
    await faces.drain()
    expect(faces.sizes()).toEqual({ kept: 0, wanted: 1 })
    t.running = true
    await faces.drain()
    expect(asked).toEqual(['ann.lee@purdue.edu'])
    expect(faces.sizes()).toEqual({ kept: 1, wanted: 0 })
    expect(await faces.faces('w-purdue', ['ann.lee@purdue.edu'])).toMatchObject({ 'ann.lee@purdue.edu': { kept: true } })
    faces.stop()
  })

  it(`keeps at most ${FACES_KEPT}, the one asked longest ago going first`, async () => {
    const inbox = Array.from({ length: FACES_KEPT + 5 }, (_, i) => `p${i}@purdue.edu`)
    const { faces } = rig({ inbox })
    for (let i = 0; i < inbox.length; i += 20) await faces.faces('w-purdue', inbox.slice(i, i + 20))
    expect(faces.sizes().kept).toBe(FACES_KEPT)
  })

  it('his opening Mail starts the stopped browser once, for the first face that needs Outlook, and the rest ride it', async () => {
    const { faces, asked, starts } = rig({ running: false })
    const got = await faces.faces('w-purdue', ['ann.lee@purdue.edu', 'bo.wu@purdue.edu'], { open: true })
    expect(starts).toEqual(['ann.lee@purdue.edu'])
    expect(asked).toEqual(['ann.lee@purdue.edu', 'bo.wu@purdue.edu'])
    expect(got['ann.lee@purdue.edu']).toMatchObject({ type: 'image/jpeg' })
  })

  it('starts nothing without an open: a paint, a list, a pane', async () => {
    const { faces, starts } = rig({ running: false })
    await faces.faces('w-purdue', ['ann.lee@purdue.edu', 'bo.wu@purdue.edu'])
    expect(starts).toEqual([])
  })

  it('starts at most once in ten minutes per workspace, whatever the opens', async () => {
    const { faces, starts, t } = rig({ running: false, inbox: ['ann.lee@purdue.edu', 'bo.wu@purdue.edu', 'cy.ng@purdue.edu'] })
    await faces.faces('w-purdue', ['ann.lee@purdue.edu'], { open: true })
    // the browser's idle stop ended it; he opens Mail again within ten minutes with a face not read yet
    t.running = false
    t.now += START_EVERY_MS - 1
    expect(await faces.faces('w-purdue', ['cy.ng@purdue.edu'], { open: true })).toMatchObject({ 'cy.ng@purdue.edu': { later: true } })
    expect(starts).toEqual(['ann.lee@purdue.edu'])
    t.now += 1
    await faces.faces('w-purdue', ['cy.ng@purdue.edu'], { open: true })
    expect(starts).toEqual(['ann.lee@purdue.edu', 'cy.ng@purdue.edu'])
  })

  it('starts nothing when every face on screen is answered and still holding, or not in the mailbox', async () => {
    const { faces, starts, t } = rig({ running: false })
    t.running = true
    await faces.faces('w-purdue', ['ann.lee@purdue.edu', 'bo.wu@purdue.edu'])
    t.running = false
    t.now += START_EVERY_MS
    // a photo and a "none" both still hold; a stranger is refused before anything
    const got = await faces.faces('w-purdue', ['ann.lee@purdue.edu', 'bo.wu@purdue.edu', 'stranger@purdue.edu'], { open: true })
    expect(got['bo.wu@purdue.edu']).toMatchObject({ kept: true })
    expect(got['stranger@purdue.edu']).toMatchObject({ refused: true })
    expect(starts).toEqual([])
  })

  it('lets only his own windows open: this computer, a desktop key; never another host, an MCP client or his phone', () => {
    expect(mayOpen({ kind: 'local' })).toBe(true)
    expect(mayOpen({ kind: 'remote', audience: 'client', client: 'desktop' })).toBe(true)
    expect(mayOpen({ kind: 'remote', audience: 'client' })).toBe(true)
    expect(mayOpen({ kind: 'remote', audience: 'client', client: 'phone' })).toBe(false)
    expect(mayOpen({ kind: 'remote', audience: 'mcp' })).toBe(false)
    expect(mayOpen({ kind: 'remote', audience: 'client', peer: 'env_mac' })).toBe(false)
    expect(mayOpen({ kind: 'model' })).toBe(false)
  })

  it("answers a window whose Purdue workspace is on another host by the sector, and shares one start limit per sector", async () => {
    const { faces, starts, t } = rig({ running: false, inbox: ['ann.lee@purdue.edu', 'bo.wu@purdue.edu'] })
    const got = await faces.faces({ sector: 'purdue' }, ['ann.lee@purdue.edu'], { open: true })
    expect(got['ann.lee@purdue.edu']).toMatchObject({ type: 'image/jpeg' })
    expect(starts).toEqual(['ann.lee@purdue.edu'])
    // the box's own Purdue Mail opened inside the ten minutes starts nothing more
    t.running = false
    await faces.faces('w-purdue', ['bo.wu@purdue.edu'], { open: true })
    expect(starts).toEqual(['ann.lee@purdue.edu'])
    // a sector whose mail goes elsewhere is refused by its sector as by its workspace
    await expect(faces.faces({ sector: 'cosmic' }, ['ann.lee@purdue.edu'])).rejects.toThrow(NOT_OUTLOOK)
  })

  it('takes a workspace or a sector on the wire, never both or neither', () => {
    const schema = OfficeRequestSchemas.find((r) => r.shape.method.value === 'work.office.faces')!
    const ask = (params: object) => schema.safeParse({ id: '1', method: 'work.office.faces', params: { addresses: ['a@b.c'], ...params } }).success
    expect(ask({ workspaceId: 'w' })).toBe(true)
    expect(ask({ sector: 'purdue' })).toBe(true)
    expect(ask({ workspaceId: 'w', sector: 'purdue' })).toBe(false)
    expect(ask({})).toBe(false)
  })

  it("finds a sender of a Purdue thread that came from another of his accounts", async () => {
    const { faces, asked } = rig()
    const got = await faces.faces('w-purdue', ['moved.in@purdue.edu'])
    expect(got['moved.in@purdue.edu']).toMatchObject({ type: 'image/jpeg' })
    expect(asked).toEqual(['moved.in@purdue.edu'])
  })
})
