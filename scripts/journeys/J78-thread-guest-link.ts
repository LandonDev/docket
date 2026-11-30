import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { GuestLinkRow } from '../../src/shared/contract-work-guests'
import { browser } from './lib/browser'
import { addon, evidence, OUTBOX, see } from './lib/lifeosJourney'
import { composeRow, type MailRow } from './lib/mailJourney'
import { journey, step, type Context } from './lib/record'
import { createThread, workTool } from './lib/thread'

/**
 * His Unify ask of 2026-11-30, in his shape (docs/agents/work-guests.md "A thread's link"): a Work thread asked to
 * "share this sheet with Ken with edit and put the link in a draft to him" makes the link at once and gets its chip,
 * never its address; it puts the chip in a LifeOS draft; its own reads of the draft show the chip; the held mail
 * names the link above its Send; his Send puts the real address in both parts of the outgoing mail; and the address
 * opens the guest's page, which downloads the sheet as Excel.
 */

const TITLE = 'Unify Q3 budget'
const GUEST = 'Ken Ito'
const SUBJECT = 'The Q3 budget'
const CHIP = /\[\[guest:([A-Za-z0-9_-]{8,40})\]\]/
const state = new WeakMap<Context, { session: string; link: string; draft: string; address?: string }>()
const links = ({ pair }: Context) => pair.rpc<GuestLinkRow[]>(pair.box, 'work.guests.list')
const noAddress = (where: string, text: string): void => {
  if (/\/g\/[A-Za-z0-9_-]{8,40}(#|%23)k(=|%3D)/i.test(text)) throw new Error(`${where} carries a guest address`)
}

export default journey({
  id: 'J78',
  title: 'A thread shares a sheet with Ken and drafts the mail; his Send carries the address, and Ken downloads it',
  tier: 2,
  shapes: ['S'],
  steps: [
    step('A Work thread makes the sheet and its edit link, and gets a chip, never an address', async (context) => {
      const { pair, workspace } = context
      const session = await createThread(pair, workspace.id, 'Share the budget with Ken')
      // A .tcsheet in the job's own folder: an isolated instance serves no LifeOS sheets, and a file's link is the same link.
      const made = await workTool(pair, session.id, 'files_make', { place: 'folder', kind: 'sheet', name: TITLE })
      if (made.error) throw new Error('files_make: ' + made.text)
      const path = join(workspace.path, `${TITLE}.tcsheet`)
      await pair.page.until('the sheet file in the job’s folder', 15_000, () => existsSync(path))
      const wrote = await workTool(pair, session.id, 'sheet_write', { file: path, because: 'own', cells: [{ at: 'A1', v: 'Line' }, { at: 'B1', v: 'Amount' }, { at: 'A2', v: 'Venue' }, { at: 'B2', v: 1200 }] })
      if (wrote.error) throw new Error('sheet_write: ' + wrote.text)
      // The sandbox job is Purdue's, whose links allow no download unless asked: the thread asks for Excel as he did.
      const shared = await workTool(pair, session.id, 'guest_link', { path, name: GUEST, role: 'edit', days: 30, downloads: ['xlsx', 'csv'] })
      if (shared.error) throw new Error(shared.text)
      noAddress('guest_link’s answer', shared.text)
      const link = CHIP.exec(shared.text)?.[1]
      if (!link) throw new Error('guest_link answered no chip: ' + shared.text)
      const row = (await links(context)).find((l) => l.id === link)
      if (!row || row.role !== 'edit' || row.revokedAt !== null || row.name !== GUEST) throw new Error('The host does not hold the live edit link')
      evidence(context, 'link', { answer: shared.text, row })
      state.set(context, { session: session.id, link, draft: '' })
    }),
    step('It drafts the mail to Ken with the chip, and its own reads show the chip alone', async (context) => {
      const { pair } = context
      const s = state.get(context)!
      const accounts = await pair.sandbox!.query<{ _id: string; address: string }[]>('mail:accounts')
      const account = accounts.find(({ address }) => address === 'spring-lan@example.org')
      if (!account) throw new Error('The sandbox has no mailbox to send from')
      const { id } = await addon<{ id: string }>(context, s.session, 'draft_mail', {
        account_id: account._id, to: [{ name: GUEST, address: 'ken@example.com' }], subject: SUBJECT,
        body: `Hi Ken, here is the budget: [[guest:${s.link}]]`, reason: 'Ken asked for the budget'
      })
      if (!id) throw new Error('draft_mail returned no draft id')
      s.draft = id
      const drafts = JSON.stringify(await addon<unknown>(context, s.session, 'list_mail_drafts', {}))
      noAddress('list_mail_drafts', drafts)
      if (!drafts.includes(`[[guest:${s.link}]]`)) throw new Error('The thread’s read of its draft lost the chip')
      const listed = await workTool(pair, s.session, 'guest_link_list', {})
      noAddress('guest_link_list', listed.text)
      evidence(context, 'reads', { drafts: drafts.slice(0, 2000), listed: listed.text })
    }),
    step('The held mail names the link above its Send, and his Send carries the address', async (context) => {
      const { pair, folder } = context
      const s = state.get(context)!
      await pair.page.clickOn(OUTBOX, 'Outbox')
      await pair.page.press('tab', 'Waiting')
      // The item sits under its thread's heading: pressed by its words, whatever the row's first span is.
      const held = `[...document.querySelectorAll('[data-outbox-waiting] [data-outbox-row]')].find((el) => el.textContent.includes(${JSON.stringify('Send to ' + GUEST)}))`
      await pair.page.until('the held mail’s row', 15_000, () => pair.page.eval<boolean>(`!!${held}`))
      await pair.page.click(await pair.page.eval<{ x: number; y: number }>(`(() => { const r = ${held}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`))
      // A file's link is named with its folder ("Unify Q3 budget in <job>"), as every list names it.
      await see(pair.page, '[data-outbox-detail]', `with ${GUEST}: Edit, ends`)
      await pair.page.shot(join(folder, 'held.png'))
      await pair.page.clickOn('[data-outbox-detail] button', 'Send')
      let row: MailRow | undefined
      await pair.page.until('LifeOS to hold the mail queued with the address', 12_000, async () => {
        row = await composeRow(context, s.draft)
        return row.status === 'queued'
      })
      const sent = row!.message as MailRow['message'] & { html?: string }
      const address = new RegExp(`https?://[^\\s"<>]+/g/${s.link}#k=[A-Za-z0-9_-]+`).exec(sent.text)?.[0]
      if (!address) throw new Error('The queued mail’s text has no guest address: ' + sent.text)
      if (!sent.html?.includes(address)) throw new Error('The queued mail’s html has no guest address')
      if (`${sent.text}${sent.html}`.includes('[[guest:')) throw new Error('A raw chip went out')
      s.address = address
      // The secret stays out of the evidence: the address is kept to its link.
      const kept = (v: string | undefined): string | undefined => v?.replaceAll(/#k=[A-Za-z0-9_-]+/g, '#k=…')
      evidence(context, 'sent', { text: kept(sent.text), html: kept(sent.html) })
    }),
    step('end: the address opens Ken’s page on the sheet, and the thread still reads no address', async (context) => {
      const { pair, folder } = context
      const s = state.get(context)!
      const visit = await browser(pair, join(folder, 'guest-profile'), new URL(s.address!), 1000)
      context.evidencePage = visit.page
      await see(visit.page, 'header', 'Can edit')
      await visit.page.until('the Download control on Ken’s page', 15_000, () => visit.page.eval<boolean>(`!!document.querySelector('[data-guest-download]')`))
      await visit.page.shot(join(folder, 'guest.png'))
      // The Excel file, asked as the page asks: the link's token from its address, then the download on that token.
      const url = new URL(s.address!)
      const opened = await fetch(`${url.origin}/g/${s.link}/open`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret: new URLSearchParams(url.hash.slice(1)).get('k') }) })
      const { token } = (await opened.json()) as { token?: string }
      const got = await fetch(`${url.origin}/g/${s.link}/download`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ format: 'xlsx' }) })
      const bytes = Buffer.from(await got.arrayBuffer())
      if (got.status !== 200 || bytes.subarray(0, 2).toString() !== 'PK' || !bytes.includes(Buffer.from('xl/workbook.xml'))) throw new Error(`The Excel download did not open as a workbook (${got.status})`)
      // The grid draws on a canvas: what the thread wrote is read from the CSV Ken may also take away.
      const csv = await fetch(`${url.origin}/g/${s.link}/download`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ format: 'csv' }) })
      const rows = await csv.text()
      if (csv.status !== 200 || !rows.includes('Venue') || !rows.includes('1200')) throw new Error(`The CSV download does not hold the sheet's rows (${csv.status})`)
      writeFileSync(join(folder, 'budget.xlsx'), bytes)
      context.evidencePage = undefined
      await visit.stop()
      // The sent mail, read back by the thread through LifeOS, masks the address to its chip.
      const read = JSON.stringify(await addon<unknown>(context, s.session, 'list_mail_drafts', {}))
      noAddress('a read after the send', read)
    })
  ]
})
