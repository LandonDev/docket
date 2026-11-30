import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { browser } from './lib/browser'
import { openRow } from './lib/files'
import { evidence } from './lib/lifeosJourney'
import { journey, step, type Context } from './lib/record'
import { cellPoint, GRID_API, shownCell } from './lib/sheet'
import { createThread, workTool } from './lib/thread'
import { typedIn } from '../sheet-typing/typedIn'
import type { Window } from './lib/window'

/**
 * Typing in a sheet, in the window and on a guest's page (the fault of 1.0.402 to 1.0.420: typing and pasting put
 * nothing in any cell while Delete still worked; docs/agents/work-sheets.md "Typing is held in the gate"). The sheet is
 * shaped like his: hundreds of rows an agent wrote with `sheet_write`, a bold header, a note on A1. He types every way
 * a person does; each value is in the grid, on the host, and on the guest's page open beside it; the guest types "Y"
 * down a column and the window sees each one; both pages reloaded still show them all.
 */

const TITLE = 'Contractors to review'
const ROWS = 300
const GUEST = 'Sam Guest'
const state = new WeakMap<Context, { session: string; path: string; guest?: { page: Window; stop(): Promise<void> } }>()

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function click(page: Window, ref: string, count = 1): Promise<void> {
  const point = await cellPoint(page, ref)
  if (!point) throw new Error(`No point for ${ref}: the grid is not there`)
  await page.click(point, count)
  await sleep(250)
}

/** Each cell shows its value within the time, else the misses are named together. */
async function expectShown(page: Window, label: string, want: Record<string, string>, ms = 10_000): Promise<void> {
  let misses: string[] = []
  await page.until(label, ms, async () => {
    misses = []
    for (const [ref, value] of Object.entries(want)) {
      const got = await shownCell(page, ref)
      if (got !== value) misses.push(`${ref} shows ${JSON.stringify(got)}, not ${JSON.stringify(value)}`)
    }
    return !misses.length
  }).catch(() => {
    throw new Error(`${label}: ${misses.join('; ')}`)
  })
}

/** What the host holds, read as an agent reads it. */
async function held(context: Context, range: string): Promise<string> {
  const s = state.get(context)!
  const read = await workTool(context.pair, s.session, 'sheet_read', { file: s.path, range })
  if (read.error) throw new Error('sheet_read: ' + read.text)
  return read.text
}

/** The job's own folder in Files, then the sheet's row: shape S has no Teams library, as J20 opens its place. */
async function openSheet(context: Context): Promise<void> {
  const { pair, workspace } = context
  await pair.page.dismissPopups()
  await pair.showWork(workspace, 'Files')
  await pair.page.clickOn('[data-files-sidebar] button', workspace.name)
  await openRow(pair.page, `${TITLE}.tcsheet`)
}

const gridReady = (page: Window) => page.eval<boolean>(`!!${GRID_API}`)

// What he types in the window, and what each cell then shows.
// Columns A to F alone: the window shows no more beside Files' places.
// A7's Z goes where the double-click put the caret, which a platform's fonts decide: its value is read once typed.
const TYPED: Record<string, string> = { F2: 'Y', F3: 'Y', B3: 'Over', C4: '250', F4: String((2 * 13) % 97 * 2), A6: 'Person 5X', F8: 'away', F9: 'tab', F5: 'pasted' }
// The guest types Y down Reviewed below his rows.
const GUEST_YS = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`F${i + 12}`, 'Y']))

export default journey({
  id: 'J80',
  title: 'Type in a sheet an agent wrote, in the window and as a guest, and see every value everywhere',
  tier: 1,
  shapes: ['S'],
  steps: [
    step('A Work thread writes 300 rows to a .tcsheet, bolds the header and notes A1', async (context) => {
      const { pair, workspace } = context
      const session = await createThread(pair, workspace.id, 'Make the contractors sheet')
      const made = await workTool(pair, session.id, 'files_make', { place: 'folder', kind: 'sheet', name: TITLE })
      if (made.error) throw new Error('files_make: ' + made.text)
      const path = join(workspace.path, `${TITLE}.tcsheet`)
      await pair.page.until('the sheet file in the job’s folder', 15_000, () => existsSync(path))
      state.set(context, { session: session.id, path })
      const header = ['Name', 'Team', 'Miles', 'Paid', 'Phone', 'Reviewed'].map((v, c) => ({ at: `${'ABCDEF'[c]}1`, v }))
      const rows = Array.from({ length: ROWS }, (_, i) => i + 2).flatMap((r) => [
        { at: `A${r}`, v: `Person ${r - 1}` }, { at: `B${r}`, v: `Team ${r % 7}` }, { at: `C${r}`, v: (r * 13) % 97 }, { at: `D${r}`, v: r % 2 ? 'Yes' : 'No' }, { at: `E${r}`, v: `555-01${String(r % 100).padStart(2, '0')}` }
      ])
      const quote = 'make the contractors sheet for review'
      // Many calls, as an agent writes a big sheet.
      for (const cells of [header, ...Array.from({ length: Math.ceil(rows.length / 500) }, (_, i) => rows.slice(i * 500, i * 500 + 500))]) {
        const wrote = await workTool(pair, session.id, 'sheet_write', { file: path, because: 'asked', quote, cells })
        if (wrote.error) throw new Error('sheet_write: ' + wrote.text)
      }
      const bold = await workTool(pair, session.id, 'sheet_format', { file: path, range: 'A1:F1', format: { bold: true }, because: 'asked', quote })
      if (bold.error) throw new Error('sheet_format: ' + bold.text)
      const note = await workTool(pair, session.id, 'sheet_note', { file: path, note: { at: 'A1', text: 'Type Y in Reviewed for each one you checked.' }, because: 'asked', quote })
      if (note.error) throw new Error('sheet_note: ' + note.text)
      const read = await held(context, `A${ROWS}:F${ROWS + 1}`)
      if (!read.includes(`Person ${ROWS}`)) throw new Error('The host does not hold the last row: ' + read.slice(0, 300))
      evidence(context, 'made', { format: bold.text, note: note.text, last: read })
    }),
    step('He opens it and types every way a person does, and each value is in the grid and on the host', async (context) => {
      const { pair, folder } = context
      const { page } = pair
      await openSheet(context)
      await page.until('the grid of the sheet', 60_000, () => gridReady(page))
      await expectShown(page, 'the rows the thread wrote', { A1: 'Name', A301: `Person ${ROWS}` }, 20_000)
      await sleep(800)

      await click(page, 'F2')
      await page.typeKeys('Y')
      await page.key('Enter')
      await page.typeKeys('Y')
      await page.key('Enter')
      await click(page, 'B3')
      await page.typeKeys('Over')
      await page.key('Enter')
      await click(page, 'C4')
      await page.typeKeys('250')
      await page.key('Enter')
      await click(page, 'F4')
      await page.typeKeys('=C2*2')
      await page.key('Enter')
      await click(page, 'A6')
      await page.key('F2')
      await page.typeKeys('X')
      await page.key('Enter')
      await click(page, 'A7', 2)
      await page.typeKeys('Z')
      await page.key('Enter')
      await click(page, 'F8')
      await page.typeKeys('away')
      await click(page, 'B12')
      await click(page, 'F9')
      await page.typeKeys('tab')
      await page.key('Tab')
      await click(page, 'F5')
      await page.eval('navigator.clipboard.writeText("pasted")')
      const paste = { key: 'v', code: 'KeyV', modifiers: process.platform === 'darwin' ? 4 : 2, windowsVirtualKeyCode: 86, commands: ['paste'] }
      await page.send('Input.dispatchKeyEvent', { ...paste, type: 'keyDown' })
      await page.send('Input.dispatchKeyEvent', { ...paste, type: 'keyUp' })
      await page.shot(join(folder, 'typed.png'))
      await expectShown(page, 'every typed value in the window’s grid', TYPED)
      const a7 = await shownCell(page, 'A7')
      if (!typedIn(a7, 'Person 6', 'Z')) throw new Error(`A7 shows ${JSON.stringify(a7)}, not "Person 6" with "Z" typed in it`)
      TYPED.A7 = a7!

      let host = ''
      await page.until('every typed value on the host', 15_000, async () => {
        host = await held(context, 'A1:F9')
        return ['Over', '250', '52', 'Person 5X', TYPED.A7!, 'away', 'tab', 'pasted'].every((v) => host.includes(v))
      }).catch(() => {
        throw new Error('The host does not hold every typed value: ' + host.slice(0, 1200))
      })
      evidence(context, 'host after typing', host)
    }),
    step('A guest on an edit link sees his values, his next one lands live, and the guest’s Y down F reaches the window', async (context) => {
      const { pair, folder } = context
      const { page } = pair
      const s = state.get(context)!
      const shared = await workTool(pair, s.session, 'guest_link', { path: s.path, name: GUEST, role: 'edit', days: 30 })
      if (shared.error) throw new Error('guest_link: ' + shared.text)
      const link = /\[\[guest:([A-Za-z0-9_-]{8,40})\]\]/.exec(shared.text)?.[1]
      if (!link) throw new Error('guest_link answered no chip: ' + shared.text)
      const { url: address } = await pair.rpc<{ url: string | null }>(pair.box, 'work.guests.address', { linkId: link })
      if (!address) throw new Error('The live link has no address')
      const visit = s.guest = await browser(pair, join(folder, 'guest-profile'), new URL(address), 1280)
      const guest = context.evidencePage = visit.page
      await guest.until('the guest’s grid', 60_000, () => gridReady(guest))
      await expectShown(guest, 'his typed values on the guest’s page', TYPED, 20_000)

      // Live: his next value, typed while the guest's page is open, reaches it without a reload.
      await click(page, 'F10')
      await page.typeKeys('live')
      await page.key('Enter')
      await expectShown(guest, 'his value typed while the guest looks', { F10: 'live' }, 15_000)

      // The guest types Y down Reviewed (F), each with Return, as a reviewer does.
      await sleep(500)
      await click(guest, 'F12')
      for (let r = 12; r <= 21; r++) {
        await guest.typeKeys('Y')
        await guest.key('Enter')
        await sleep(150)
      }
      const ys = GUEST_YS
      await guest.shot(join(folder, 'guest-typed.png'))
      await expectShown(guest, 'the guest’s Y down F on the guest’s page', ys)
      await expectShown(page, 'the guest’s Y down F in his window', ys, 20_000)
      await page.shot(join(folder, 'window-sees-guest.png'))
      let host = ''
      await page.until('the guest’s Y on the host', 15_000, async () => {
        host = await held(context, 'F12:F21')
        return (host.match(/\bY\b/g) ?? []).length >= 10
      }).catch(() => {
        throw new Error('The host does not hold the guest’s ten Y: ' + host)
      })
      evidence(context, 'host after the guest', host)
      context.evidencePage = undefined
    }),
    step('end: both pages reloaded show every value', async (context) => {
      const { pair, folder } = context
      const { page } = pair
      const s = state.get(context)!
      const all = { ...TYPED, F10: 'live', ...GUEST_YS }
      const guest = s.guest!.page
      await guest.reload()
      await guest.until('the guest’s grid after a reload', 60_000, () => gridReady(guest))
      await expectShown(guest, 'every value on the reloaded guest page', all, 20_000)
      await page.reload()
      // The window comes back on the sheet's tab; it is left alone to draw, then opened again as he would.
      const drawn = await page.until('the grid after his window reloads', 45_000, () => gridReady(page)).then(() => true, () => false)
      if (!drawn) {
        await page.shot(join(folder, 'reloaded-blank.png'))
        evidence(context, 'reload', { drewOnItsOwn: false })
        await openSheet(context)
        await page.until('the grid opened again after the reload', 45_000, () => gridReady(page))
      }
      await expectShown(page, 'every value in the reloaded window', all, 20_000)
      await page.shot(join(folder, 'reloaded.png'))
      await s.guest!.stop()
    })
  ]
})
