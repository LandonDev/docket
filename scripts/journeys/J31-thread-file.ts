import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FilesListing } from '../../src/shared/contract-work-files'
import { rowMenu } from './lib/actions'
import { rowAt } from './lib/files'
import { fileAt, showPlace } from './lib/place'
import { journey, step, type Context } from './lib/record'
import { createThread, hostRows, workTool } from './lib/thread'

const STEM = 'Practice list from a thread'
const NAME = STEM + '.md'
const THREAD = 'Practice file maker'
const CHIP = '[data-chip="file"] button'
/** A second file of the job, sent to the chat from Files. */
const ROSTER = 'Practice roster.txt'
/** Text opened beside a chat becomes a document of its own, named without the extension (the document kind's import). */
const named = (stem: string) => (item: { title: string }) => item.title.startsWith(stem)
const OPTION = '[data-open-beside] [role="option"], [data-open-beside-chat] [role="option"]'
const sessions = new WeakMap<Context, string>()

export default journey({
  id: 'J31',
  title: 'Find a file made by a thread, open its chip beside the chat, and put files beside it by hand',
  tier: 1,
  shapes: ['A'],
  steps: [
    step('Make a file through the Work tool and find it under Made by threads', async (context) => {
      const { pair, workspace, folder } = context
      await showPlace(context)
      const { id } = await createThread(pair, workspace.id, THREAD)
      sessions.set(context, id)
      const result = await workTool(pair, id, 'files_make', { place: 'folder', kind: 'text', name: STEM })
      writeFileSync(join(folder, 'tool.json'), JSON.stringify(result, null, 2))
      if (result.error || !existsSync(fileAt(context, NAME))) throw new Error('The thread did not make the file: ' + result.text)
      const listing = await pair.rpc<FilesListing>(pair.box, 'work.files.list', { workspaceId: workspace.id, at: { at: 'place', id: 'made' } })
      if (!listing.entries.some((entry) => entry.name === NAME && entry.fresh)) throw new Error('The host did not mark the new file')
      await pair.page.clickOn('[data-files-sidebar] button', 'Made by threads')
      await pair.page.until('the thread-made row', 15_000, () => rowAt(pair.page, NAME))
    }),
    step('Mention the file in its maker thread and open the sent chip', async (context) => {
      const { pair } = context
      await pair.page.eval(`window.__docket.open(${JSON.stringify(sessions.get(context))})`)
      await pair.page.until('the maker thread to take the window', 15_000, () =>
        pair.page.eval(`document.body.innerText.includes(${JSON.stringify(THREAD)})`))
      await pair.page.clickOn('[data-composer-input]')
      await pair.page.typeKeys('@Practice')
      await pair.page.until('the file highlighted in the Work mention list', 20_000, () => pair.page.eval(
        `document.querySelector('[data-command-popover] [role="option"][aria-selected="true"]')?.innerText.includes(${JSON.stringify(NAME)})`
      ))
      await pair.page.key('Enter')
      await pair.page.until('the picked file chip', 12_000, () => pair.page.centre('[data-composer] [data-chip="file"]'))
      await pair.page.clickOn('[data-composer-input]')
      await pair.page.typeKeys('Keep this practice file handy')
      await pair.page.clickOn('[data-composer] button', 'Send')
      await pair.page.clickOn('[data-sent-chips] ' + CHIP, NAME)
    }),
    step('The sent chip opens the file beside its chat, not in a Files tab', async (context) => {
      const { page } = context.pair
      // A press that is refused says so in a toast: keep its words for the record.
      const said = new Set<string>()
      await page.until('the chip’s file in the chat’s pane', 15_000, async () => {
        for (const toast of await page.toasts()) said.add(toast)
        return (await openItems(context)).some(named(STEM))
      }).catch(async (err: unknown) => {
        const items = await hostRows(context.pair, 'SELECT id, title, state, kind FROM work_canvas_items WHERE session_id = ?', sessions.get(context)!)
        writeFileSync(join(context.folder, 'chip-press.json'), JSON.stringify({ items }, null, 2))
        throw new Error((err instanceof Error ? err.message : String(err)) + (said.size ? ' Toasts while waiting: ' + [...said].join(' / ') : ' No toast while waiting.'))
      })
      if (!existsSync(fileAt(context, NAME))) throw new Error('The made file is gone from the workspace folder')
    }),
    step('Close it, and open it again with the composer’s Open beside chat…: the same item, no turn', async (context) => {
      const { pair } = context
      const { page } = pair
      const held = (await openItems(context)).find(named(STEM))
      await pair.rpc(pair.box, 'work.canvas.close', { itemId: held!.id })
      await page.until('the item to leave the pane', 10_000, async () => !(await openItems(context)).length)
      const before = await settledCount(context)
      await page.clickOn('[data-chat] button[aria-label="Add"]')
      await page.press('menuitem', 'Open beside chat…')
      await page.until('the picker', 10_000, () => page.centre('[data-open-beside]'))
      await page.typeKeys('Practice list')
      await page.until('the closed item among this chat’s rows', 20_000, () => page.eval(
        `[...document.querySelectorAll(${JSON.stringify(OPTION)})].some((o) => o.innerText.startsWith(${JSON.stringify(STEM)}))`))
      await page.key('Enter')
      await page.until('the same item open again', 15_000, async () => (await openItems(context)).some((item) => item.id === held!.id))
      await noTurn(context, before)
    }),
    step('end: a file sent from Files with Open beside a chat… lies beside the chat too, and no turn starts', async (context) => {
      const { page } = context.pair
      writeFileSync(fileAt(context, ROSTER), 'Dana, Sam, Priya')
      const before = await settledCount(context)
      await showPlace(context)
      await page.until('the roster row', 15_000, () => rowAt(page, ROSTER))
      await rowMenu(page, ROSTER)
      await page.press('menuitem', 'Open beside a chat…')
      await page.until('the job’s chats', 10_000, () => page.centre('[data-open-beside-chat]'))
      await page.typeKeys('maker')
      await page.until('the maker thread first among the chats', 10_000, () => page.eval(
        `document.querySelector(${JSON.stringify(OPTION)})?.innerText.startsWith(${JSON.stringify(THREAD)})`))
      await page.key('Enter')
      await page.until('both files beside the chat', 15_000, async () => {
        const items = await openItems(context)
        return items.some(named(STEM)) && items.some(named('Practice roster'))
      })
      await noTurn(context, before)
    })
  ]
})

/** The maker thread's open items, as its host holds them. */
function openItems(context: Context): Promise<{ id: string; title: string }[]> {
  return hostRows(context.pair, "SELECT id, title FROM work_canvas_items WHERE session_id = ? AND state = 'open' ORDER BY position", sessions.get(context)!)
}

async function eventCount(context: Context): Promise<number> {
  const [row] = await hostRows<{ n: number }>(context.pair, 'SELECT count(*) AS n FROM events WHERE session_id = ?', sessions.get(context)!)
  return row?.n ?? 0
}

/** The thread's event count once the turn his sent message started has gone quiet: no event for two seconds, thirty at most. */
async function settledCount(context: Context): Promise<number> {
  let last = await eventCount(context)
  for (const until = Date.now() + 30_000; Date.now() < until; ) {
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    const now = await eventCount(context)
    if (now === last) return now
    last = now
  }
  throw new Error('The thread did not go quiet')
}

/** An open by his hand tells the thread nothing: its transcript holds no event more, a moment after. */
async function noTurn(context: Context, before: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 2_000))
  const after = await eventCount(context)
  if (after !== before) throw new Error(`The open started a turn: ${after - before} new events in the thread`)
}
