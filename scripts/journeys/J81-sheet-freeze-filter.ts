import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { importXlsx } from 'work-kit/sheet/xlsx'
import { browser } from './lib/browser'
import { openRow } from './lib/files'
import { evidence } from './lib/lifeosJourney'
import { journey, step, type Context } from './lib/record'
import { cellPoint, GRID_API, shownCell } from './lib/sheet'
import { createThread, workTool } from './lib/thread'
import type { Window } from './lib/window'

/**
 * Freeze and filter in his shape (docs/agents/work-sheets.md "Filter: the sheet's, and Filter for me"): a thread writes
 * hundreds of rows and freezes the header row and first column; he scrolls with the header in place, lays the sheet's
 * filter, filters one column by value and one by condition, and types into a row he sees; a guest on an edit link sees
 * the frozen header and his filter, filters for themself without changing his, and types Y in a row of their view that
 * he sees in the right row; the guest's downloads hold every row with the stored freeze.
 */

const TITLE = 'Freeze and filter review'
const ROWS = 400
const GUEST = 'Ken Guest'
const state = new WeakMap<Context, { session: string; path: string; typedRow?: number; guest?: { page: Window; stop(): Promise<void> }; address?: string; link?: string }>()
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const sheetOf = `${GRID_API}.getActiveWorkbook().getActiveSheet()`
const gridReady = (page: Window) => page.eval<boolean>(`!!${GRID_API}`)
/** The grid's handle, read where the format row or the canvas hands it on. */
const HANDLE = `(() => {
  for (const el of document.querySelectorAll('body *')) {
    const key = Object.keys(el).find((name) => name.startsWith('__reactFiber$'));
    let depth = 0;
    for (let fiber = el[key]; fiber && depth < 30; fiber = fiber.return, depth++) {
      const sheet = fiber.memoizedProps?.sheet;
      if (sheet?.rules?.filter && sheet?.api?.getActiveWorkbook?.()) return sheet;
    }
  }
  return null;
})()`

async function press(page: Window, ref: string): Promise<void> {
  const point = await cellPoint(page, ref)
  if (!point) throw new Error(`${ref} is not in view`)
  await page.click(point)
  await sleep(250)
}
const clickOn = (page: Window, selector: string) =>
  page.eval<boolean>(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); el.click(); return true })()`)
const clickText = (page: Window, selector: string, text: string | RegExp) =>
  page.eval<boolean>(`(() => { const want = ${text instanceof RegExp ? text.toString() : JSON.stringify(text)}; const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => typeof want === 'string' ? e.textContent.trim() === want : want.test(e.textContent.trim())); if (!el) return false; el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); el.click(); return true })()`)
const counts = (page: Window) => page.eval<{ shown: number; total: number } | null>(`${HANDLE}?.rules.filter.counts() ?? null`)
/** The rows a window shows, below the header, as sheet rows (1-based). */
const shownRows = (page: Window, take: number) =>
  page.eval<number[]>(`(() => { const ws = ${sheetOf}.getSheet(); const out = []; for (let r = 1; r < ${ROWS + 1} && out.length < ${take}; r++) if (!ws.getRowFiltered(r) && ws.getRowVisible(r)) out.push(r + 1); return out })()`)

async function held(context: Context, range: string): Promise<string> {
  const s = state.get(context)!
  const read = await workTool(context.pair, s.session, 'sheet_read', { file: s.path, range })
  if (read.error) throw new Error('sheet_read: ' + read.text)
  return read.text
}

async function openSheet(context: Context): Promise<void> {
  const { pair, workspace } = context
  await pair.page.dismissPopups()
  await pair.showWork(workspace, 'Files')
  await pair.page.clickOn('[data-files-sidebar] button', workspace.name)
  await openRow(pair.page, `${TITLE}.tcsheet`)
}

export default journey({
  id: 'J81',
  title: 'Freeze the header of an agent’s sheet, filter it, type in it, and share it with a guest who filters for themself',
  tier: 1,
  shapes: ['S'],
  steps: [
    step('A Work thread writes 400 rows and freezes the header row and first column', async (context) => {
      const { pair, workspace } = context
      const session = await createThread(pair, workspace.id, 'Make the review sheet')
      const made = await workTool(pair, session.id, 'files_make', { place: 'folder', kind: 'sheet', name: TITLE })
      if (made.error) throw new Error('files_make: ' + made.text)
      const path = join(workspace.path, `${TITLE}.tcsheet`)
      await pair.page.until('the sheet file in the job’s folder', 15_000, () => existsSync(path))
      state.set(context, { session: session.id, path })
      const quote = 'make the review sheet and freeze its header row'
      const header = ['Name', 'Team', 'Miles', 'Paid', 'Phone', 'Reviewed'].map((v, c) => ({ at: `${'ABCDEF'[c]}1`, v }))
      const rows = Array.from({ length: ROWS }, (_, i) => i + 2).flatMap((r) => [
        { at: `A${r}`, v: `Person ${r - 1}` }, { at: `B${r}`, v: `Team ${r % 7}` }, { at: `C${r}`, v: (r * 13) % 97 }, { at: `D${r}`, v: r % 2 ? 'Yes' : 'No' }, { at: `E${r}`, v: `555-01${String(r % 100).padStart(2, '0')}` }
      ])
      for (const cells of [header, ...Array.from({ length: Math.ceil(rows.length / 500) }, (_, i) => rows.slice(i * 500, i * 500 + 500))]) {
        const wrote = await workTool(pair, session.id, 'sheet_write', { file: path, because: 'asked', quote, cells })
        if (wrote.error) throw new Error('sheet_write: ' + wrote.text)
      }
      const bold = await workTool(pair, session.id, 'sheet_format', { file: path, range: 'A1:F1', format: { bold: true }, because: 'asked', quote })
      if (bold.error) throw new Error('sheet_format: ' + bold.text)
      const froze = await workTool(pair, session.id, 'sheet_view', { file: path, view: { freeze: { rows: 1, columns: 1 } }, because: 'asked', quote })
      if (froze.error) throw new Error('sheet_view: ' + froze.text)
      evidence(context, 'made', { format: bold.text, freeze: froze.text })
    }),
    step('He opens it, scrolls with the header in place, filters by value and by condition, and types in a row he sees', async (context) => {
      const { pair, folder } = context
      const { page } = pair
      await openSheet(context)
      await page.until('the grid of the sheet', 60_000, () => gridReady(page))
      await page.until('the frozen header row and first column', 20_000, async () => {
        const f = await page.eval<{ xSplit: number; ySplit: number } | null>(`${sheetOf}.getFreeze()`)
        return f?.ySplit === 1 && f.xSplit === 1
      })
      await page.eval(`void ${sheetOf}.scrollToCell(300, 2)`)
      await sleep(600)
      if (!(await cellPoint(page, 'A1'))) throw new Error('The header row scrolled away')
      await page.shot(join(folder, 'frozen.png'))
      await page.eval(`void ${sheetOf}.scrollToCell(0, 0)`)
      await sleep(400)

      // The sheet's filter over the block, from the row's Data menu (folded into More formatting on a narrow row).
      await press(page, 'B3')
      if (!(await clickOn(page, '[data-format-item=data] button'))) {
        await clickText(page, 'button', 'More formatting')
        await sleep(300)
        await clickText(page, '[role=menuitem]', /^Data/)
      }
      await sleep(400)
      if (!(await clickText(page, '[role^=menuitem]', /^Filter(Ctrl|⇧)/))) throw new Error('No Filter in Data')
      await page.until('the sheet’s filter', 10_000, async () => !!(await counts(page)))
      // Paid (D) by value: No unticked.
      await clickOn(page, '[data-filter-column="3"]')
      await sleep(500)
      await page.eval(`void document.querySelector('[data-filter-value="No"] [role=checkbox], [data-filter-value="No"] button')?.click()`)
      await sleep(200)
      await clickText(page, '[data-slot=sheet-filter-menu] button', 'Apply')
      await page.until('half the rows shown', 10_000, async () => (await counts(page))?.shown === ROWS / 2)
      // Miles (C) by condition: greater than 50.
      await clickOn(page, '[data-filter-column="2"]')
      await sleep(500)
      await clickText(page, '[data-slot=sheet-filter-menu] button', 'Filter by condition')
      await sleep(200)
      await clickOn(page, '[data-slot=sheet-filter-menu] [aria-label=Comparison]')
      await sleep(300)
      await clickText(page, '[role=option]', 'Greater than')
      await sleep(200)
      await page.eval(`void document.querySelector('[data-slot=sheet-filter-menu] input[aria-label=Value]')?.focus()`)
      await page.typeKeys('50')
      await clickText(page, '[data-slot=sheet-filter-menu] button', 'Apply')
      const want = Array.from({ length: ROWS }, (_, i) => i + 2).filter((r) => r % 2 && (r * 13) % 97 > 50).length
      await page.until(`${want} rows shown`, 10_000, async () => (await counts(page))?.shown === want)
      const line = await page.eval<string>(`document.querySelector('[data-slot=sheet-rows-shown]')?.textContent ?? ''`)
      if (line !== `${want} of ${ROWS} rows`) throw new Error(`The tabs bar says ${JSON.stringify(line)}`)
      await page.shot(join(folder, 'filtered.png'))

      const [, , row] = await shownRows(page, 3)
      await press(page, `F${row}`)
      await page.typeKeys('ok')
      await page.key('Enter')
      await page.until('the typed value in its row on the host', 15_000, async () => (await held(context, `A${row}:F${row}`)).includes('ok'))
      const host = await held(context, `A${row}:F${row}`)
      if (!host.includes(`Person ${row! - 1}`)) throw new Error(`ok landed with the wrong row: ${host}`)
      state.get(context)!.typedRow = row
      evidence(context, 'typed', { row, host, shown: line })
    }),
    step('A guest on an edit link sees the frozen header and his filter, filters for themself, and types Y he sees in the right row', async (context) => {
      const { pair, folder } = context
      const { page } = pair
      const s = state.get(context)!
      const shared = await workTool(pair, s.session, 'guest_link', { path: s.path, name: GUEST, role: 'edit', days: 30, downloads: ['xlsx', 'csv'] })
      if (shared.error) throw new Error('guest_link: ' + shared.text)
      const link = /\[\[guest:([A-Za-z0-9_-]{8,40})\]\]/.exec(shared.text)?.[1]
      if (!link) throw new Error('guest_link answered no chip: ' + shared.text)
      const { url: address } = await pair.rpc<{ url: string | null }>(pair.box, 'work.guests.address', { linkId: link })
      if (!address) throw new Error('The live link has no address')
      s.link = link
      s.address = address
      const visit = (s.guest = await browser(pair, join(folder, 'guest-profile'), new URL(address), 1280))
      const guest = (context.evidencePage = visit.page)
      await guest.until('the guest’s grid', 60_000, () => gridReady(guest))
      const theirs = await guest.eval<{ xSplit: number; ySplit: number } | null>(`${sheetOf}.getFreeze()`)
      if (theirs?.ySplit !== 1 || theirs.xSplit !== 1) throw new Error(`The guest’s grid is not frozen as stored: ${JSON.stringify(theirs)}`)
      const his = await counts(page)
      await guest.until('his filter on the guest’s page', 15_000, async () => (await counts(guest))?.shown === his?.shown)

      // Team (B): the guest keeps Team 3 alone, for themself.
      await clickOn(guest, '[data-filter-column="1"]')
      await sleep(600)
      if (!(await guest.eval<boolean>(`${HANDLE}.rules.filter.mine.on()`))) throw new Error('The guest’s press did not start Filter for me')
      await guest.eval(`(() => { const all = [...document.querySelectorAll('[data-slot=sheet-filter-menu] label')].find((l) => l.textContent.trim() === 'Select all'); all?.querySelector('[role=checkbox], button')?.click(); })()`)
      await sleep(150)
      await guest.eval(`void document.querySelector('[data-filter-value="Team 3"] [role=checkbox], [data-filter-value="Team 3"] button')?.click()`)
      await sleep(150)
      await clickText(guest, '[data-slot=sheet-filter-menu] button', 'Apply')
      await guest.until('the guest’s own filter', 10_000, async () => ((await counts(guest))?.shown ?? 0) < (his?.shown ?? 0))
      if (!(await guest.eval<boolean>(`!!document.querySelector('[data-slot=sheet-filter-mine]')`))) throw new Error('No "Only you see this filter" line')
      await sleep(1500)
      const hisAfter = await counts(page)
      if (hisAfter?.shown !== his?.shown) throw new Error(`The guest’s filter changed his: ${JSON.stringify(his)} to ${JSON.stringify(hisAfter)}`)
      await guest.shot(join(folder, 'guest-filter.png'))

      const [row] = await shownRows(guest, 1)
      await press(guest, `F${row}`)
      await guest.typeKeys('Y')
      await guest.key('Enter')
      await page.until('the guest’s Y in his window, in its row', 20_000, async () => (await shownCell(page, `F${row}`)) === 'Y')
      const host = await held(context, `A${row}:F${row}`)
      if (!host.includes(`Person ${row! - 1}`) || !/\bY\b/.test(host)) throw new Error(`The guest’s Y landed wrong: ${host}`)
      await page.shot(join(folder, 'window-sees-guest.png'))
      evidence(context, 'guest', { row, host, his: hisAfter })
      context.evidencePage = undefined
    }),
    step('end: the guest’s downloads hold every row and the stored freeze, never the guest’s own filter', async (context) => {
      const { folder } = context
      const s = state.get(context)!
      const url = new URL(s.address!)
      const opened = await fetch(`${url.origin}/g/${s.link}/open`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret: new URLSearchParams(url.hash.slice(1)).get('k') }) })
      const { token } = (await opened.json()) as { token?: string }
      const take = (format: string) => fetch(`${url.origin}/g/${s.link}/download`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ format }) })
      const xlsx = new Uint8Array(await (await take('xlsx')).arrayBuffer())
      const book = importXlsx(xlsx).workbook as { sheets: Record<string, { freeze?: { xSplit: number; ySplit: number }; cellData?: Record<number, Record<number, { v?: unknown }>> }> }
      const sheet = Object.values(book.sheets)[0]!
      if (sheet.freeze?.ySplit !== 1 || sheet.freeze.xSplit !== 1) throw new Error(`The Excel download is not frozen as stored: ${JSON.stringify(sheet.freeze)}`)
      if (sheet.cellData?.[ROWS]?.[0]?.v !== `Person ${ROWS}`) throw new Error('The Excel download lacks the last row')
      const csv = await (await take('csv')).text()
      const lines = csv.trim().split(/\r?\n/)
      if (lines.length !== ROWS + 1 || !lines.some((l) => l.startsWith(`Person ${ROWS},`))) throw new Error(`The CSV download holds ${lines.length} lines, not every row`)
      evidence(context, 'downloads', { xlsxBytes: xlsx.length, csvLines: lines.length, freeze: sheet.freeze })
      await s.guest?.stop()
      void folder
    })
  ]
})
