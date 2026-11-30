/**
 * Freeze and filter on work-kit's grid in real Chromium (what jsdom cannot draw): the header row and first column stay
 * while 600 rows scroll, a press lands on the right cell under frozen panes, a filter made through its menu by value and
 * by condition hides rows that close up and counts them, typing in a filtered sheet lands in the row he sees, a copy
 * takes the rows that show, and Filter for me changes nothing the page would send. usage: bun scripts/sheet-view/proof.ts [out]
 */
import { join } from 'node:path'
import { cellPoint } from '../journeys/lib/sheet'
import type { Window } from '../journeys/lib/window'
import { withSheetPage } from './page-lib'

const out = process.argv[2] ?? '/tmp/sheet-view-proof'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const misses: string[] = []
const passed: string[] = []
const check = (name: string, ok: boolean, got?: unknown) => {
  console.log(`${ok ? 'ok  ' : 'MISS'} ${name}`)
  ;(ok ? passed : misses).push(`${name}${ok ? '' : `: ${JSON.stringify(got)}`}`)
}
const SHEET = 'window.__sheet.api.getActiveWorkbook().getActiveSheet()'

async function press(page: Window, ref: string, count = 1): Promise<void> {
  const point = await cellPoint(page, ref)
  if (!point) throw new Error(`${ref} is not in view`)
  await page.click(point, count)
  await sleep(250)
}
const clickOn = (page: Window, selector: string) => page.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); el.click(); return true })()`)
const clickText = (page: Window, selector: string, text: string) =>
  page.eval(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim() === ${JSON.stringify(text)}); if (!el) return false; el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); el.click(); return true })()`)

await withSheetPage(join(out, 'owner'), 'rows=1&columns=1', 1100, 700, async (page) => {
  // Freeze: scrolled to row 300, the header and the names still answer a press.
  await page.eval(`void ${SHEET}.scrollToCell(300, 2)`)
  await sleep(500)
  check('the frozen header cell A1 is in view after scrolling 300 rows', !!(await cellPoint(page, 'A1')))
  check('the frozen name A305 is in view beside the scrolled rows', !!(await cellPoint(page, 'A305')))
  await press(page, 'D305')
  check('a press under frozen panes lands on its cell', (await page.eval(`${SHEET}.getActiveRange().getA1Notation()`)) === 'D305')
  await page.shot(join(out, 'frozen-scrolled.png'))
  await page.eval(`void ${SHEET}.scrollToCell(0, 0)`)
  await sleep(300)

  // Data → Filter over the block, then D (Paid) by value: No unticked.
  await press(page, 'B3')
  await clickOn(page, '[data-format-item=data] button')
  await sleep(300)
  await clickText(page, '[role^=menuitem]', 'FilterCtrl+Shift+L')
  await sleep(500)
  const laid = await page.eval<{ startRow: number; endRow: number; startColumn: number; endColumn: number } | null>(`window.__sheet.rules.filter.get()?.ref ?? null`)
  check('Data → Filter lays the filter over the block', !!laid && laid.startRow === 0 && laid.endRow === 599 && laid.startColumn === 0 && laid.endColumn === 5, laid)
  await clickOn(page, '[data-filter-column="3"]')
  await sleep(400)
  await page.eval(`(() => { const row = document.querySelector('[data-filter-value="No"] button, [data-filter-value="No"] [role=checkbox]'); row.click(); })()`)
  await sleep(200)
  await clickText(page, '[data-slot=sheet-filter-menu] button', 'Apply')
  await sleep(600)
  const half = await page.eval<{ shown: number; total: number }>('window.__sheet.rules.filter.counts()')
  check('by value: the No rows are hidden, half of 599 show', half?.shown === 300 && half.total === 599, half)
  check('a hidden row is closed up', (await page.eval(`${SHEET}.getSheet().getRowHeight(2)`)) === 0, await page.eval(`${SHEET}.getSheet().getRowHeight(2)`))
  check('the tabs bar counts them', (await page.eval(`document.querySelector('[data-slot=sheet-rows-shown]')?.textContent`)) === '300 of 599 rows', await page.eval(`document.querySelector('[data-slot=sheet-rows-shown]')?.textContent`))

  // C (Miles) by condition: greater than 50.
  await clickOn(page, '[data-filter-column="2"]')
  await sleep(400)
  await clickText(page, '[data-slot=sheet-filter-menu] button', 'Filter by condition')
  await sleep(200)
  await clickOn(page, '[data-slot=sheet-filter-menu] [aria-label=Comparison]')
  await sleep(300)
  await clickText(page, '[role=option]', 'Greater than')
  await sleep(200)
  await page.eval(`(() => { const input = document.querySelector('[data-slot=sheet-filter-menu] input[aria-label=Value]'); input.focus(); })()`)
  await page.typeKeys('50')
  await sleep(150)
  await clickText(page, '[data-slot=sheet-filter-menu] button', 'Apply')
  await sleep(600)
  const both = await page.eval<{ shown: number; total: number }>('window.__sheet.rules.filter.counts()')
  const want = await page.eval<number>(`(() => { let n = 0; const ws = ${SHEET}.getSheet(); for (let r = 1; r < 600; r++) { const c = ws.getCellRaw(r, 2)?.v, d = ws.getCellRaw(r, 3)?.v; if (d === 'Yes' && Number(c) > 50) n++ } return n })()`)
  check(`by condition too: Yes and more than 50 miles, ${want} rows`, both?.shown === want, both)
  await page.shot(join(out, 'filtered.png'))

  // Typing in a filtered sheet: the third row he sees takes "ok" in F, and it is that row's.
  const seen = await page.eval<number[]>(`(() => { const ws = ${SHEET}.getSheet(); const rows = []; for (let r = 1; r < 600 && rows.length < 3; r++) if (!ws.getRowFiltered(r)) rows.push(r); return rows })()`)
  const row = seen[2]! + 1
  await press(page, `F${row}`)
  await page.typeKeys('ok')
  await page.key('Enter')
  await sleep(400)
  const name = await page.eval<string>(`${SHEET}.getRange('A${row}').getValue()`)
  const typed = await page.eval<string>(`${SHEET}.getRange('F${row}').getDisplayValue()`)
  check(`typed in the third row he sees (row ${row}, ${name}) lands there`, typed === 'ok', typed)
  const below = await page.eval<number>(`(() => { const ws = ${SHEET}.getSheet(); for (let r = ${row}; r < 600; r++) if (!ws.getRowFiltered(r)) return r + 1; return -1 })()`)
  check('Return moves to the next row he sees', (await page.eval(`${SHEET}.getActiveRange().getA1Notation()`)) === `F${below}`, await page.eval(`${SHEET}.getActiveRange().getA1Notation()`))

  // A copy takes the rows that show.
  await press(page, 'A1')
  await page.eval(`void ${SHEET}.getRange('A1:A${seen[2]! + 1}').activate()`)
  await sleep(200)
  await page.key(process.platform === 'darwin' ? 'Meta+c' : 'Control+c')
  await sleep(500)
  const copied = await page.eval<string>('navigator.clipboard.readText()').catch((err) => `unread: ${err}`)
  const lines = copied.trim().split(/\r?\n/)
  check('a copy of a filtered block takes the rows that show', lines.length === 4 && lines[0] === 'Name', copied)

  // Filter for me: his own on Team, nothing sent, the sheet's own put back.
  const sent: string[] = await page.eval(`(() => { window.__sent = []; window.__sheet.onMutation((m) => window.__sent.push(m.id)); return [] })()`)
  void sent
  await page.eval(`(() => { window.__sheet.rules.filter.mine.start(); window.__sheet.rules.filter.criteria(1, { colId: 1, filters: { filters: ['Team 2'] } }) })()`)
  await sleep(500)
  check('Filter for me draws its line', await page.eval<boolean>(`!!document.querySelector('[data-slot=sheet-filter-mine]')`))
  check('Filter for me sends nothing', (await page.eval<string[]>('window.__sent')).length === 0, await page.eval('window.__sent'))
  const stored = await page.eval<{ filterColumns?: { colId: number }[] }>('window.__sheet.rules.filter.stored()')
  check('the sheet\'s own filter is kept aside as it was', (stored?.filterColumns ?? []).map((c) => c.colId).sort().join() === '2,3', stored)
  await page.shot(join(out, 'filter-for-me.png'))
  await clickText(page, '[data-slot=sheet-filter-mine] button', 'Close')
  await sleep(500)
  check('closed, the sheet\'s filter shows again', (await page.eval<{ shown: number }>('window.__sheet.rules.filter.counts()'))?.shown === want)
})

await withSheetPage(join(out, 'phone'), 'rows=1&columns=3&guest', 390, 760, async (page) => {
  check('on a phone three frozen columns draw as one', (await page.eval<number>(`${SHEET}.getFreeze().xSplit`)) === 1, await page.eval(`${SHEET}.getFreeze()`))
  await page.eval(`(() => { const h = window.__sheet; h.apply([{ id: 'sheet.mutation.set-filter-range', params: { unitId: h.api.getActiveWorkbook().getId(), subUnitId: 's1', range: { startRow: 0, endRow: 599, startColumn: 0, endColumn: 5 } } }]) })()`)
  await sleep(500)
  await clickOn(page, '[data-filter-column="1"]')
  await sleep(600)
  check('a guest\'s press on a header starts Filter for me', await page.eval<boolean>('window.__sheet.rules.filter.mine.on()'))
  check('on a phone the filter menu is a sheet from the bottom', await page.eval<boolean>(`!!document.querySelector('[data-side=bottom] [data-slot=sheet-filter-menu]')`))
  check('a guest is offered no sort', !(await page.eval<boolean>(`[...document.querySelectorAll('[data-slot=sheet-filter-menu] button')].some((b) => /Sort/.test(b.textContent))`)))
  await page.shot(join(out, 'phone-filter.png'))
  await page.resize(1100, 760)
  await sleep(800)
  check('wide again, the three frozen columns come back', (await page.eval<number>(`${SHEET}.getFreeze().xSplit`)) === 3, await page.eval(`${SHEET}.getFreeze()`))
})

for (const line of misses) console.log(`MISS ${line}`)
console.log(`${passed.length} ok, ${misses.length} missed; shots in ${out}`)
process.exit(misses.length ? 1 : 0)
