import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { GuestLinkRow } from '../../src/shared/contract-work-guests'
import { browser } from './lib/browser'
import { addon, evidence, OUTBOX, see } from './lib/lifeosJourney'
import { COMPOSE, composeRow, type MailRow } from './lib/mailJourney'
import { journey, step, type Context } from './lib/record'
import { createThread, workTool } from './lib/thread'

/**
 * His Unify ask of 2026-11-30, in his shape (docs/agents/work-guests.md "A thread's link"): a Work thread asked to
 * "share this sheet with Ken with edit and put the link in a draft to him" makes the link at once and gets its chip,
 * never its address; it puts the chip in a LifeOS draft; its own reads of the draft show the chip; the held mail
 * names the link above its Send; his Send puts the real address in both parts of the outgoing mail; and the address
 * opens the guest's page, which downloads the sheet as Excel. Then, in a second draft to Ken (docs/agents/work-mail.md
 * "Links in a draft"), he links words with Ctrl+K, clicks the link and edits its address; clicks the chip, copies its
 * address, opens Manage…, turns its downloads off in the Share sheet, and removes the chip from the draft.
 */

const TITLE = 'Unify Q3 budget'
const GUEST = 'Ken Ito'
const SUBJECT = 'The Q3 budget'
const CHIP = /\[\[guest:([A-Za-z0-9_-]{8,40})\]\]/
const state = new WeakMap<Context, { session: string; link: string; draft: string; address?: string; account?: string }>()
const SECOND = 'Notes for the Q3 budget'
const EDITOR = `${COMPOSE} .tiptap[contenteditable="true"]`
const POPOVER = '[data-mail-link-popover][data-open]'
const links = ({ pair }: Context) => pair.rpc<GuestLinkRow[]>(pair.box, 'work.guests.list')
/** Chromium's own record of every layout shift on the page since its first paint (the browser keeps them: `buffered`), with what moved. */
const SHIFTS = `new Promise((done) => { const seen = []; const o = new PerformanceObserver((list) => { for (const e of list.getEntries()) seen.push({ value: e.value, moved: (e.sources || []).filter((s) => s.previousRect.width * s.previousRect.height > 1 && s.currentRect.width * s.currentRect.height > 1).map((s) => (s.node && s.node.nodeName) + ' ' + JSON.stringify(s.previousRect) + ' -> ' + JSON.stringify(s.currentRect)) }) }); o.observe({ type: 'layout-shift', buffered: true }); setTimeout(() => { o.disconnect(); done(seen) }, 300) })`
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
      s.account = account._id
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
    step('On a slowed network Ken’s page stands in its own bones, the sheet’s once the link says sheet, and nothing moves when the grid lands', async (context) => {
      const { pair, folder } = context
      const s = state.get(context)!
      // docs/agents/loading-bones.md "The guest's page": the HTML's own bones from the first paint, the sheet's grid in
      // bones once the link opens, and the grid over them with no layout shift (Chromium's own record of what moved).
      const visit = await browser(pair, join(folder, 'slow-profile'), new URL(s.address!), 1000, async (page) => {
        // A slow line: every request 300 ms late, 2 MB/s (the grid's code is about 20 MB).
        await page.send('Network.emulateNetworkConditions', { offline: false, latency: 300, downloadThroughput: 2 * 1024 * 1024, uploadThroughput: 512 * 1024 })
      })
      context.evidencePage = visit.page
      const bones = (within: string) => `[...document.querySelectorAll('${within} [skullet-layer]')].filter((l) => l.closest('[skullet-loading]')?.getClientRects().length).reduce((n, l) => n + (l.shadowRoot ? l.shadowRoot.children.length : 0), 0)`
      await visit.page.until('bones on Ken’s page before the link has opened', 20_000, async () => (await visit.page.eval<number>(bones('body'))) > 0)
      await visit.page.shot(join(folder, 'guest-bones-first.png'))
      await visit.page.until('the sheet’s grid in bones', 30_000, async () => (await visit.page.eval<number>(bones('[data-sheet-bones]'))) > 0)
      await visit.page.shot(join(folder, 'guest-bones-sheet.png'))
      await visit.page.until('the grid over its bones', 120_000, () => visit.page.eval<boolean>(`!!document.querySelector('main canvas') && !document.querySelector('main [data-sheet-bones]') && !document.querySelector('[data-guest-first]')`))
      await new Promise((done) => setTimeout(done, 800))
      await visit.page.shot(join(folder, 'guest-bones-landed.png'))
      const moved = await visit.page.eval<Array<{ value: number; moved: string[] }>>(SHIFTS)
      evidence(context, 'guest-bones-shifts', moved)
      // An element of no size (a focus sink taking its place) moves nothing anyone sees: only shifts of something drawn count.
      if (moved.some((m) => m.moved.length)) throw new Error(`Ken’s page moved as it loaded: ${moved.map((m) => m.moved.join('; ')).join(' | ')}`)
      context.evidencePage = undefined
      await visit.stop()
    }),
    step('the address opens Ken’s page on the sheet, and the thread still reads no address', async (context) => {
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
    }),
    step('end: in a second draft he links words and edits the address; copies the chip’s address, turns its downloads off, and removes it', async (context) => {
      const { pair, folder, workspace } = context
      const { page } = pair
      const s = state.get(context)!
      const { id } = await addon<{ id: string }>(context, s.session, 'draft_mail', {
        account_id: s.account, to: [{ name: GUEST, address: 'ken@example.com' }], subject: SECOND,
        body: `Ken, the notes are in the review. The sheet again: [[guest:${s.link}]]`, reason: 'Ken asked for the notes'
      })
      await pair.showWork(workspace, 'Mail')
      await page.clickOn('[data-mail-list] button[aria-label^="Drafts"]')
      await page.clickOn('[data-mail-list] ul[aria-label="Drafts"] button span', SECOND)
      await page.until('the draft in the composer with its chip', 15_000, () => page.eval(`!!document.querySelector(${JSON.stringify(`${EDITOR} [data-guest-chip]`)})`))
      // "the review" selected by the page's own selection, then Ctrl+K and an address typed as he would.
      await page.eval(`(() => {
        const editor = document.querySelector(${JSON.stringify(EDITOR)});
        editor.focus();
        const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
        let node; while ((node = walker.nextNode()) && !node.data.includes('the review')) {}
        const at = node.data.indexOf('the review');
        const range = document.createRange();
        range.setStart(node, at); range.setEnd(node, at + 'the review'.length);
        getSelection().removeAllRanges(); getSelection().addRange(range);
      })()`)
      await new Promise((r) => setTimeout(r, 150))
      const inAddress = () => page.eval<boolean>(`document.activeElement?.matches('${POPOVER} input[aria-label="Address"]') ?? false`)
      await page.key('Control+k')
      await page.until('the link’s address field', 5000, inAddress)
      await page.typeKeys('example.com/q3-notes')
      await page.key('Enter')
      // He clicks the link: its popover, not a selection that does nothing; then Edit, a new address, Enter.
      await page.clickOn(`${EDITOR} a`, 'the review')
      await see(page, POPOVER, 'example.com/q3-notes')
      await page.shot(join(folder, 'link-popover.png'))
      await page.clickOn(`${POPOVER} button[aria-label="Edit link"]`)
      await page.until('the address field', 5000, inAddress)
      await page.key('Control+a')
      await page.typeKeys('example.com/q3-review')
      await page.key('Enter')
      await page.until('LifeOS to keep the new address', 12_000, async () => {
        const row = (await composeRow(context, id)) as MailRow & { message: { html?: string } }
        return row.message.text.includes('the review <https://example.com/q3-review>') && !!row.message.html?.includes('href="https://example.com/q3-review"')
      })
      // The chip: its facts, Copy address (asked of the box each time), then Manage… on that link.
      await page.clickOn(`${EDITOR} [data-guest-chip]`)
      await see(page, POPOVER, `with ${GUEST}`)
      await page.shot(join(folder, 'chip-popover.png'))
      await page.clickOn(`${POPOVER} button`, 'Copy address')
      await see(page, '[data-sonner-toast]', 'Address copied')
      await page.clickOn(`${EDITOR} [data-guest-chip]`)
      await page.clickOn(`${POPOVER} button`, 'Manage…')
      await page.until('the Share sheet on that link, its menu open', 15_000, () => page.eval<boolean>(`!!document.querySelector('[role="menu"] [role="menuitemcheckbox"]')`))
      await page.shot(join(folder, 'manage.png'))
      for (const [format, kept] of [['Excel', 'xlsx'], ['CSV', 'csv']] as const) {
        // A checkbox row keeps its menu open; the second press finds it still there.
        if (!(await page.eval<boolean>(`!!document.querySelector('[role="menu"]')`))) await page.clickOn(`[data-share-link="${s.link}"] button`)
        await page.clickOn('[role="menu"] [role="menuitemcheckbox"]', format)
        await page.until(`${format} off on the box`, 10_000, async () => {
          const row = (await links(context)).find((l) => l.id === s.link)
          return !!row && !(row.downloads ?? []).includes(kept)
        })
      }
      await page.key('Escape')
      await page.key('Escape')
      // Remove from draft: the chip leaves the draft, the link stays live on the box.
      await page.clickOn(`${EDITOR} [data-guest-chip]`)
      await page.clickOn(`${POPOVER} button`, 'Remove from draft')
      await page.until('the draft saved without the chip', 12_000, async () => !(await composeRow(context, id)).message.text.includes('[[guest:'))
      const row = (await links(context)).find((l) => l.id === s.link)
      if (!row || row.revokedAt !== null) throw new Error('Remove from draft touched the link itself')
      evidence(context, 'second-draft', { text: (await composeRow(context, id)).message.text, downloads: row.downloads })
      await page.shot(join(folder, 'chip-removed.png'))
    })
  ]
})
