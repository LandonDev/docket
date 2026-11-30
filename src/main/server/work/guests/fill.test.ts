import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OutboxItem } from '@shared/contract-work-outbox'
import { looseChip, maskGuestAddresses } from '@shared/work/guestChip'
import { approveKey, cast, makeRig, readKey, type Rig } from '../outbox/rig'
import { memoryAddressKey, setAddressKey } from './addressKey'
import { fillGuestChips, holdsChip } from './fill'
import { ensureGuestTables, GuestStore } from './store'

/*
 * At a send each guest link chip becomes its address (docs/agents/work-guests.md "A thread's link"): in the text and the
 * html of the mail his press sends, at Send later's press, and in a chat reply; a chip whose link is gone, unknown or
 * broken stops the send in words; a mail that carries one fits no standing grant, so no address leaves without his press.
 */

let rig: Rig
let store: GuestStore
const settled = () => new Promise((r) => setTimeout(r, 15))
const sends = () => rig.lifeos.calls.filter((c) => c.fn === 'compose:send')
const list = async () => (await rig.rpc<{ items: OutboxItem[] }>('work.outbox.list')).items
const link = (name = 'Ken Ito') => store.create({ name, source: { at: 'lifeos', table: 'sheets', id: 'ksheet1' }, title: 'Budget', role: 'edit', expiresAt: Date.now() + 86_400_000, bySession: 't-work' })

beforeEach(async () => {
  vi.stubEnv('TEMP_CODE_WORK_PUBLIC_ORIGIN', 'https://share.example')
  setAddressKey(memoryAddressKey())
  rig = await makeRig()
  cast(rig)
  ensureGuestTables(rig.work.ctx.db)
  store = new GuestStore(rig.work.ctx.db)
  await settled()
})
afterEach(async () => {
  setAddressKey(null)
  vi.unstubAllEnvs()
  await rig.close()
})

describe('a chip at a send', () => {
  it('becomes the address in the text, in an html link, in an href and in the subject', () => {
    const { link: l, secret } = link()
    const url = `https://share.example/g/${l.id}#k=${secret}`
    const out = fillGuestChips(rig.work.ctx, { subject: `Budget [[guest:${l.id}]]`, text: `Here: [[guest:${l.id}]]`, html: `<p>Here: [[guest:${l.id}]] or <a href="[[guest:${l.id}]]">the sheet</a></p>` })
    expect(out.text).toBe(`Here: ${url}`)
    expect(out.subject).toBe(`Budget ${url}`)
    expect(out.html).toBe(`<p>Here: <a href="${url}">${url}</a> or <a href="${url}">the sheet</a></p>`)
    // A thread reading it back sees the chip again.
    expect(maskGuestAddresses(out.html!)).toBe(`<p>Here: <a href="[[guest:${l.id}]]">[[guest:${l.id}]]</a> or <a href="[[guest:${l.id}]]">the sheet</a></p>`)
  })

  it('stops the send in words for a revoked, ended, unknown or broken chip, and leaves a mail with none as it was', () => {
    const plain = { text: 'No links here.', html: '<p>No links here.</p>' }
    expect(fillGuestChips(rig.work.ctx, plain)).toBe(plain)
    const gone = link().link
    store.revoke(gone.id)
    expect(() => fillGuestChips(rig.work.ctx, { text: `[[guest:${gone.id}]]` })).toThrow('The guest link for Ken Ito to Budget was revoked, so this mail was not sent.')
    expect(() => fillGuestChips(rig.work.ctx, { text: '[[guest:nosuchlink00]]' })).toThrow('This mail holds a guest link this computer does not have')
    expect(() => fillGuestChips(rig.work.ctx, { text: 'see [[guest: abc' })).toThrow('not whole')
    expect(looseChip('[[guest:')).toBe(true)
    setAddressKey(memoryAddressKey(null))
    const unkept = link('Sam').link
    expect(() => fillGuestChips(rig.work.ctx, { text: `[[guest:${unkept.id}]]` }, 'reply')).toThrow('made before Docket kept addresses')
  })
})

describe("a thread's held mail that carries a chip", () => {
  it('goes on his press with the address in both parts, and LifeOS never sees the chip', async () => {
    const { link: l, secret } = link()
    rig.lifeos.draft({ to: ['ken@unify.example'], subject: 'Budget', text: `The sheet: [[guest:${l.id}]]` })
    rig.lifeos.fire()
    await settled()
    const [item] = await list()
    expect(holdsChip((item!.payload as { message: { text: string } }).message)).toBe(true)
    await rig.rpc('work.outbox.send', { ref: item!.ref, rev: item!.updatedAt })
    const message = sends()[0]!.args.message as { text: string; html: string }
    expect(message.text).toBe(`The sheet: https://share.example/g/${l.id}#k=${secret}`)
    expect(message.html).toContain(`<a href="https://share.example/g/${l.id}#k=${secret}">`)
    expect(JSON.stringify(sends())).not.toContain('[[guest:')
  })

  it('fits no standing grant: it waits for his press while a mail without one goes', async () => {
    const first = rig.lifeos.draft({ to: ['ken@unify.example'], subject: 'first' })
    rig.lifeos.fire()
    await settled()
    await rig.rpc('work.outbox.grant', { from: { at: 'lifeos', table: 'outbox', id: first }, matcher: { recipients: ['ken@unify.example'] } })
    await settled()
    const before = sends().length
    const { link: l } = link()
    const withChip = rig.lifeos.draft({ to: ['ken@unify.example'], subject: 'the sheet', text: `[[guest:${l.id}]]` })
    rig.lifeos.draft({ to: ['ken@unify.example'], subject: 'no sheet' })
    rig.lifeos.fire()
    await settled()
    await settled()
    const went = sends().slice(before).map((c) => c.args.id)
    expect(went).not.toContain(withChip)
    expect(went).toHaveLength(1)
    expect((await list()).map((i) => i.ref.id)).toContain(withChip)
  })

  it('fits no grant when the quote under a reply holds a guest address, though its own words hold none', async () => {
    const first = rig.lifeos.draft({ to: ['ken@unify.example'], subject: 'first' })
    rig.lifeos.fire()
    await settled()
    await rig.rpc('work.outbox.grant', { from: { at: 'lifeos', table: 'outbox', id: first }, matcher: { recipients: ['ken@unify.example'] } })
    await settled()
    const before = sends().length
    const reply = rig.lifeos.draft({ to: ['ken@unify.example'], subject: 'Re: sheet', text: 'See below.' })
    rig.lifeos.quotes.set(reply, '<blockquote>https://share.example/g/Ab3dEf9hIjKl#k=s3cret</blockquote>')
    rig.lifeos.fire()
    await settled()
    await settled()
    expect(sends().slice(before).map((c) => c.args.id)).not.toContain(reply)
  })

  it('reads a held mail\'s guest address as its chip for a key that may not press', async () => {
    const { link: l, secret } = link()
    const id = rig.lifeos.draft({ to: ['ken@unify.example'], subject: 'Budget', text: `https://share.example/g/${l.id}#k=${secret}` })
    rig.lifeos.fire()
    await settled()
    const ref = { at: 'lifeos', table: 'outbox', id }
    const read = await rig.rpc<OutboxItem>('work.outbox.get', { ref }, readKey)
    expect(JSON.stringify(read)).not.toContain(secret)
    expect(JSON.stringify(read)).toContain(`[[guest:${l.id}]]`)
    // His press's screens see the mail as it will go.
    expect(JSON.stringify(await rig.rpc<OutboxItem>('work.outbox.get', { ref }, approveKey))).toContain(secret)
  })

  it('stops at his press when its link was revoked, and nothing reaches LifeOS', async () => {
    const { link: l } = link()
    rig.lifeos.draft({ to: ['ken@unify.example'], subject: 'Budget', text: `[[guest:${l.id}]]` })
    rig.lifeos.fire()
    await settled()
    store.revoke(l.id)
    const [item] = await list()
    const answer = await rig.rpc<OutboxItem>('work.outbox.send', { ref: item!.ref, rev: item!.updatedAt }).catch((err: Error) => ({ error: err.message }) as OutboxItem)
    expect(JSON.stringify(answer)).toContain('was revoked')
    expect(sends()).toEqual([])
  })
})
