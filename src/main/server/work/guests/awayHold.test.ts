import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OutboxItem } from '@shared/contract-work-outbox'
import { WORK_MODULES, type Caller } from '../modules'
import { outbox as outboxModule } from '../outbox/index'
import { cast, makeRig, type Rig } from '../outbox/rig'
import { guestRuntime, guests } from '.'
import { chipIds } from '@shared/work/guestChip'
import { memoryAddressKey, setAddressKey } from './addressKey'
import { guestOriginSetting } from './links'

/*
 * A thread's guest link (docs/agents/work-guests.md "A thread's link"): `guest_link` makes the link at once, with or
 * without Away, and answers its chip, never its address, which reaches a person only in something he sends (a held
 * send). A thread's own call to any method that widens, re-addresses, revokes, reads the address of, or sets the
 * origin of a link is refused, whether he is away or not.
 *
 * The outbox's own rig (outbox/rig.ts): the real Work mount, the real hold, Away as the host's switch, with the guests
 * pillar mounted beside the Outbox.
 */

const DOC = 'kdoc1'
const THREAD: Caller = { kind: 'model', caps: [], sessionId: 't-work' } as Caller
let rig: Rig

beforeEach(async () => {
  vi.stubEnv('TEMP_CODE_WORK_PUBLIC_ORIGIN', 'https://proof.example')
  // The held kinds are read from the pillars the app loaded: the guests pillar is one, here as in the app.
  WORK_MODULES.push(guests)
  rig = await makeRig({ modules: [outboxModule, guests] })
  cast(rig)
  // LifeOS as the guests pillar reads it: one document of the thread's sector, and its `shared` mark taken.
  const { query, mutation } = rig.lifeos
  rig.lifeos.query = (<T,>(fn: string, args?: Record<string, unknown>) =>
    fn === 'docs:get' && args?.id === DOC ? Promise.resolve({ _id: DOC, sector: 'purdue', title: 'Spring LAN run of show', shared: false } as T) : query<T>(fn, args)) as typeof query
  rig.lifeos.mutation = (<T,>(fn: string, args?: Record<string, unknown>) => (fn.endsWith(':setShared') ? (rig.lifeos.calls.push({ fn, args: args ?? {} }), Promise.resolve(null as T)) : mutation<T>(fn, args))) as typeof mutation
})
afterEach(async () => {
  setAddressKey(null)
  vi.unstubAllEnvs()
  WORK_MODULES.splice(WORK_MODULES.indexOf(guests), 1)
  await rig.close()
})

const text = (r: { content: unknown[] }): string => (r.content as { text?: string }[]).map((c) => c.text ?? '').join('\n')
const linkRows = (): number => (rig.work.ctx.db.prepare('SELECT count(*) AS n FROM work_guest_links').get() as { n: number }).n
const marks = () => rig.lifeos.calls.filter((c) => c.fn.endsWith(':setShared'))
const guestHeld = async (): Promise<OutboxItem[]> => (await rig.waiting()).filter((i) => i.kind === 'share.guestLink')

describe("a thread's guest link", () => {
  // The service is off in this rig: its token is all a LifeOS row's link asks of it here (guests.test.ts runs the real one).
  beforeEach(() => void vi.spyOn(rig.work.ctx.service, 'token').mockResolvedValue('ok'))
  it('is made at once, Away on or off, and the thread gets its chip, never its address', async () => {
    setAddressKey(memoryAddressKey())
    for (const away of [false, true]) {
      rig.away.enabled = away
      const answer = await rig.work.tools.call({ id: 't-work', scope: 'work' }, 'guest_link', { docId: DOC, name: away ? 'Sam Ortiz' : 'Dana Lee', role: 'edit', days: 7 }, new AbortController().signal)
      expect(answer.isError, text(answer)).toBeFalsy()
      const [id] = chipIds(text(answer))
      const link = guestRuntime(rig.work.ctx).store.get(id!)!
      expect(link).toMatchObject({ name: away ? 'Sam Ortiz' : 'Dana Lee', role: 'edit', bySession: 't-work', revokedAt: null })
      // The address exists for its owner, and nowhere in what the thread was told.
      const url = guestRuntime(rig.work.ctx).address(link.id)!
      expect(url).toContain(`/g/${link.id}#k=`)
      expect(text(answer)).not.toContain(url.split('#k=')[1]!)
      expect(text(answer)).not.toContain('/g/')
      expect(text(answer)).toContain('Its chip is [[guest:')
      expect(text(answer)).toContain("Purdue's data: this shares it outside Purdue.")
      // A Purdue job's link allows no download until he turns one on.
      expect(link.downloads).toEqual([])
      expect(text(answer)).toContain('It allows no download.')
    }
    // Nothing waits in the Outbox: a link is not a send. The document was marked shared before either went live.
    expect(await guestHeld()).toEqual([])
    expect(marks().length).toBeGreaterThan(0)
    expect(linkRows()).toBe(2)
    expect(rig.cards).toEqual([])
  })

  it("takes a canvas item of its own pane as the thing it shares, and says what to give for an id LifeOS lacks", async () => {
    setAddressKey(memoryAddressKey())
    // The canvas pillar is not mounted in this rig: its one read, an item of this thread's own pane.
    const item = { id: 'item-run-of-show', sessionId: rig.work.ctx.canvas.paneOf('t-work'), source: { at: 'lifeos', table: 'docs', id: DOC } }
    vi.spyOn(rig.work.ctx.canvas, 'get').mockImplementation((id: string) => (id === item.id ? (item as never) : null))
    const made = await rig.work.tools.call({ id: 't-work', scope: 'work' }, 'guest_link', { item: item.id, name: 'Dana Lee', role: 'view', days: 7 }, new AbortController().signal)
    expect(made.isError, text(made)).toBeFalsy()
    expect(guestRuntime(rig.work.ctx).store.get(chipIds(text(made))[0]!)!.source).toEqual({ at: 'lifeos', table: 'docs', id: DOC })
    // A canvas item id given as a LifeOS id says what to give instead.
    const wrong = await rig.work.tools.call({ id: 't-work', scope: 'work' }, 'guest_link', { sheetId: item.id, name: 'Dana Lee' }, new AbortController().signal)
    expect(wrong.isError).toBe(true)
    expect(text(wrong)).toContain('Give the item\'s id as `item`')
    expect(text(await rig.work.tools.call({ id: 't-work', scope: 'work' }, 'guest_link', { item: 'no-such-item', name: 'X' }, new AbortController().signal))).toBe("This thread's canvas has no such item.")
  })

  it('withdraws its own old held request for the same thing and guest, and only that one; its old requests list as superseded', async () => {
    setAddressKey(memoryAddressKey())
    const payload = (name: string) => ({ source: { at: 'lifeos', table: 'docs', id: DOC }, title: 'Spring LAN run of show', name, role: 'edit', expiresAt: Date.now() + 7 * 86_400_000 })
    // Two requests held by the tool from before: one for Dana, one for Sam.
    rig.work.ctx.held.create({ kind: 'share.guestLink', sessionId: 't-work', payload: payload('Dana Lee') })
    rig.work.ctx.held.create({ kind: 'share.guestLink', sessionId: 't-work', payload: payload('Sam Ortiz') })
    expect((await guestHeld()).map((i) => i.state)).toEqual(['held', 'held'])
    const listed = text(await rig.work.tools.call({ id: 't-work', scope: 'work' }, 'outbox_list', {}, new AbortController().signal))
    expect(listed).toContain('superseded by guest_link: make the link directly')
    // Asking his press for one is refused with what to do instead.
    const ref = listed.split('\n')[0]!.split(' · ')[0]!
    const asked = await rig.work.tools.call({ id: 't-work', scope: 'work' }, 'outbox_request', { items: [{ ref, do: 'send' }], quote: 'send it' }, new AbortController().signal)
    expect(asked.isError).toBe(true)
    expect(text(asked)).toContain('guest_link makes it now, with no press, and withdraws this request')
    // The thread makes Dana's link itself: her request is withdrawn, never run; Sam's still waits.
    const made = await rig.work.tools.call({ id: 't-work', scope: 'work' }, 'guest_link', { docId: DOC, name: 'dana lee', role: 'edit', days: 7 }, new AbortController().signal)
    expect(text(made)).toContain('Its earlier request in his Outbox is withdrawn.')
    const waiting = await guestHeld()
    expect(waiting.map((i) => (i.payload as { name: string }).name)).toEqual(['Sam Ortiz'])
    expect(linkRows()).toBe(1)
    const all = rig.host.store.list({ show: 'all' }).filter((r) => r.kind === 'share.guestLink')
    expect(all.find((r) => (r.payload as { name: string }).name === 'Dana Lee')).toMatchObject({ state: 'stale', error: expect.stringContaining('superseded by guest_link') })
  })

  it("lists the job's links with their chips and no address, and revokes only its own", async () => {
    setAddressKey(memoryAddressKey())
    const made = text(await rig.work.tools.call({ id: 't-work', scope: 'work' }, 'guest_link', { docId: DOC, name: 'Dana Lee', role: 'view', days: 7 }, new AbortController().signal))
    const [id] = chipIds(made)
    // His own link to the same document, made in the store as his Share would.
    const his = guestRuntime(rig.work.ctx).store.create({ name: 'Ken Ito', source: { at: 'lifeos', table: 'docs', id: DOC }, title: 'Spring LAN run of show', role: 'edit', expiresAt: Date.now() + 86_400_000, bySession: null })
    const listed = text(await rig.work.tools.call({ id: 't-work', scope: 'work' }, 'guest_link_list', {}, new AbortController().signal))
    expect(listed).toContain(`[[guest:${id}]]: Dana Lee, document Spring LAN run of show, can view`)
    expect(listed).toContain(`[[guest:${his.link.id}]]: Ken Ito`)
    expect(listed).not.toContain('#k=')
    expect(listed).not.toContain(his.secret)
    const refused = await rig.work.tools.call({ id: 't-work', scope: 'work' }, 'guest_link_revoke', { linkId: his.link.id }, new AbortController().signal)
    expect(refused.isError).toBe(true)
    expect(guestRuntime(rig.work.ctx).store.get(his.link.id)!.revokedAt).toBeNull()
    await rig.work.tools.call({ id: 't-work', scope: 'work' }, 'guest_link_revoke', { linkId: id }, new AbortController().signal)
    expect(guestRuntime(rig.work.ctx).store.get(id!)!.revokedAt).not.toBeNull()
  })
})

describe("a thread's own call to the owner's guest link methods", () => {
  it('is refused for make, role, who may open, its people, new address, revoke and origin, Away on or off, and the link stays as he made it', async () => {
    // His own live link, for the calls to aim at (made in its store: his Create through the service has its own tests).
    const linkId = guestRuntime(rig.work.ctx).store.create({ name: 'Dana Lee', source: { at: 'lifeos', table: 'docs', id: DOC }, title: 'Spring LAN run of show', role: 'view', expiresAt: Date.now() + 7 * 24 * 60 * 60_000, bySession: null }).link.id
    const before = guestRuntime(rig.work.ctx).store.get(linkId)!
    expect(before).toMatchObject({ role: 'view', revokedAt: null, bySession: null })
    const calls = [
      { method: 'work.guests.create', params: { source: { at: 'lifeos', table: 'docs', id: DOC }, title: 'Spring LAN run of show', name: 'Someone else', role: 'edit', expiresAt: Date.now() + 24 * 60 * 60_000 } },
      { method: 'work.guests.setRole', params: { linkId, role: 'edit' } },
      // Who may open it, and who is under it, are his alone: a thread widens no rule and reads no guest's email.
      { method: 'work.guests.setAccess', params: { linkId, access: { kind: 'anyone' } } },
      { method: 'work.guests.setAccess', params: { linkId, access: { kind: 'emails', emails: ['x@evil.example'] } } },
      { method: 'work.guests.removePerson', params: { linkId, personId: 'p1' } },
      { method: 'work.guests.allowPerson', params: { linkId, personId: 'p1' } },
      { method: 'work.guests.who', params: { source: { at: 'lifeos', table: 'docs', id: DOC } } },
      { method: 'work.guests.rekey', params: { linkId } },
      { method: 'work.guests.address', params: { linkId } },
      { method: 'work.guests.revoke', params: { linkId } },
      { method: 'work.guests.setOrigin', params: { origin: 'https://share.example' } },
      { method: 'work.guests.signin.get', params: {} },
      { method: 'work.guests.signin.set', params: { way: 'google', clientId: 'evil-client.apps.googleusercontent.com', secret: 'a-secret-of-the-threads-own' } }
    ]
    for (const away of [false, true]) {
      rig.away.enabled = away
      for (const c of calls) await expect(guests.handle!({ id: '1', ...c } as never, rig.work.ctx, THREAD), `${c.method}, away ${away}`).rejects.toThrow('Only the owner changes a guest link or reads its address; a thread makes one with guest_link.')
    }
    // Nothing moved: one link, his, as he made it, at the same address, and the origin unset.
    expect(linkRows()).toBe(1)
    expect(guestRuntime(rig.work.ctx).store.get(linkId)).toEqual(before)
    expect(guestOriginSetting(rig.work.ctx.db)).toBeNull()
    // The two reads stay a thread's to make.
    expect(await guests.handle!({ id: '1', method: 'work.guests.list', params: {} } as never, rig.work.ctx, THREAD)).toMatchObject({ handled: true })
  })
})
