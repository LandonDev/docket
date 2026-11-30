import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { REPLY } from './lib/fakeProvider'
import { journey, step, type Context } from './lib/record'
import { gridMarks, shownCell, type GridMark } from './lib/sheet'
import { CHILD_ASK, ROOT_ASK, ROOT_ASK_LABEL, SPAWN, SPAWNED_TASK, SPAWNED_TITLE } from './lib/subagentProvider'
import { hostRows, workTool } from './lib/thread'
import type { Window } from './lib/window'

const ROOT = 'Season planner'
const SHEET_CHILD = SPAWNED_TITLE
const DOC_CHILD = 'Notes subagent'
const SHEET = 'Season budget'
const DOC = 'Season notes'
const FIRST = 'Practice moves to Tuesday.'
const SECOND = 'Practice moves to Tuesday.\n\nThe bus leaves at four.'
const PANEL = 'aside[aria-label="Thread panel"]'
const FOLLOW = '[data-slot="follow"]'
const SPAWNED_ROW = `[data-thread-own] button[aria-label=${JSON.stringify('Spawned ' + SHEET_CHILD)}]`

interface Run {
  root: string
  sheetChild: string
  docChild: string
  sheet: string
  doc: string
  /** the sheet's revision after create, then after each write */
  sheetRevs: number[]
  /** the document's revision after create, then after each write */
  docRevs: string[]
  /** what needs him and what was done, before a look */
  counts?: Counts
}
interface Counts { held: number; needsHim: number; results: number }
interface Thing { ref: string; kind: string; item?: string; effect: string }
interface EventRow { seq: number; event: { type: string } }

const runs = new WeakMap<Context, Run>()
const runOf = (context: Context): Run => runs.get(context)!

export default journey({
  id: 'J79',
  title: 'Open each of two Work subagents and see the file it works on beside its transcript, follow it and come back',
  tier: 1,
  shapes: ['A'],
  steps: [
    step('The root spawns the sheet’s subagent, which answers in a turn of its own; it and a second subagent each write their own file', async (context) => {
      const { pair, workspace, folder } = context
      // Not full access, so Bash asks his approval (step 5); the orchestrator's tools never ask (drivers/claude.ts).
      const { id: root } = await pair.rpc<{ id: string }>(pair.box, 'session.create', {
        workspaceId: workspace.id, title: ROOT, provider: 'claude', permission: 'safe', threadType: 'chat', scope: 'work' })
      await pair.rpc(pair.box, 'session.send', { sessionId: root, text: SPAWN })
      let sheetChild = ''
      try {
        await pair.page.until('the spawned subagent, and its turn and the root’s to end', 90_000, async () => {
          const [row] = await hostRows<{ id: string }>(pair, 'SELECT id FROM sessions WHERE parent_id = ? AND title = ?', root, SHEET_CHILD)
          if (!row) return false
          sheetChild = row.id
          return (await ended(context, root)) && (await ended(context, sheetChild))
        })
      } finally {
        writeFileSync(join(folder, 'turns.json'), JSON.stringify({ root: await events(context, root), child: sheetChild ? await events(context, sheetChild) : null }, null, 2))
      }
      if (!JSON.stringify(await events(context, sheetChild)).includes(REPLY)) throw new Error('The spawned subagent’s turn gave no answer')
      const child = (title: string) => pair.rpc<{ id: string }>(pair.box, 'session.create', {
        workspaceId: workspace.id, parentId: root, title, provider: 'claude', permission: 'auto', threadType: 'chat', scope: 'work' })
      const docChild = (await child(DOC_CHILD)).id
      const calls: Record<string, unknown> = {}
      const call = async (session: string, tool: string, args: object) => {
        const result = await workTool<{ item?: string }>(pair, session, tool, args)
        calls[`${Object.keys(calls).length + 1} ${tool}`] = result
        writeFileSync(join(folder, 'tools.json'), JSON.stringify(calls, null, 2))
        if (result.error) throw new Error(`${tool} failed: ${result.text}`)
        return result
      }
      const made = await call(sheetChild, 'sheet_create', { title: SHEET })
      const sheet = /as item ([\w-]+)/.exec(made.text)?.[1]
      if (!sheet) throw new Error('sheet_create named no item: ' + made.text)
      const sheetRevs = [await sheetRev(context, sheet)]
      await call(sheetChild, 'sheet_write', { item: sheet, cells: [{ at: 'A1', v: 'Bus' }, { at: 'B1', v: 120 }], because: 'own' })
      sheetRevs.push(await sheetRev(context, sheet))

      const doc = (await call(docChild, 'doc_create', { title: DOC })).value?.item
      if (!doc) throw new Error('doc_create named no item')
      const docRevs = [(await docRead(context, docChild, doc)).revision]
      await call(docChild, 'doc_write', { item: doc, markdown: FIRST, because: 'own', revision: docRevs[0] })
      const read = await docRead(context, docChild, doc)
      if (!read.text.includes(FIRST)) throw new Error('The document does not hold the first write: ' + read.text)
      docRevs.push(read.revision)
      runs.set(context, { root, sheetChild, docChild, sheet, doc, sheetRevs, docRevs })

      await ownsOnly(context, sheetChild, sheet, doc)
      await ownsOnly(context, docChild, doc, sheet)
      const panes = await hostRows<{ id: string; session_id: string }>(pair, 'SELECT id, session_id FROM work_canvas_items WHERE id IN (?, ?)', sheet, doc)
      if (panes.length !== 2 || panes.some((row) => row.session_id !== root)) throw new Error('Both files should lie in the root thread’s pane: ' + JSON.stringify(panes))
    }),
    step('He opens the root thread: its transcript shows the Spawned row, and the panel’s Agents section lists both subagents', async (context) => {
      const { pair } = context
      const { page } = pair
      const run = runOf(context)
      // Wide enough that a subagent's view opens unfolded, its file beside its transcript (NARROW_FOLD, CanvasSeat.tsx).
      await page.resize(1680)
      pair.later(() => page.resize(1280))
      await page.eval(`window.__docket.open(${JSON.stringify(run.root)})`)
      await page.until('the root’s seat with both files', 20_000, () => page.eval(
        `!!document.querySelector('[data-canvas-seat=${JSON.stringify(run.root)}] [data-canvas-tab=${JSON.stringify(run.sheet)}]')`))
      const pressed = `[...document.querySelectorAll('button[aria-label="Panel"]')].some(b => b.getClientRects().length && b.getAttribute('aria-pressed') === 'true')`
      if (!(await page.eval(pressed))) await page.clickOn('button[aria-label="Panel"]')
      await page.until('the thread panel', 10_000, () => page.centre(PANEL))
      const tab = await page.steadyPoint('the Agents tab', () => page.centre(`${PANEL} [role="tab"]`, 'Agents'), 10_000)
      const on = await page.eval(`document.elementFromPoint(${tab.x},${tab.y})?.closest('[role="tab"]')?.getAttribute('aria-selected') === 'true'`)
      if (!on) await page.click(tab)
      for (const title of [SHEET_CHILD, DOC_CHILD]) await page.until(`the ${title} row`, 10_000, () => page.centre(agentRow(title)))
      await page.until('the Spawned row in the root’s transcript', 10_000, () => spawnedName(page))
      await shots(context, 'agents')
    }),
    step('He opens the sheet’s subagent from its Spawned row: its turn fills its column, its sheet’s grid beside it, and looking makes no row', async (context) => {
      const { page } = context.pair
      const run = runOf(context)
      run.counts = await counts(context)
      await page.click(await page.steadyPoint('the subagent’s name on its Spawned row', () => spawnedName(page), 10_000))
      await shown(context, SHEET_CHILD, run.sheetChild, run.sheet)
      await page.until('the subagent’s task and answer in its column', 10_000, () => page.eval(`(() => {
        const words = document.querySelector('[data-watch-column=${JSON.stringify(run.sheetChild)}]')?.innerText ?? ''
        return words.includes(${JSON.stringify(SPAWNED_TASK)}) && words.includes(${JSON.stringify(REPLY)})
      })()`))
      await drawn(context, run.sheet, 'the sheet’s grid with the first write', cells(page, { A1: 'Bus', B1: '120' }))
      writeFileSync(join(context.folder, 'sheet-body.txt'), await paneText(context, run.sheet))
      await shots(context, 'sheet-child')
      await unmoved(context, run.counts, 'Opening the sheet’s subagent')
    }),
    step('A second sheet write while he looks keeps its view, and the other subagent does not move', async (context) => {
      const { pair } = context
      const { page } = pair
      const run = runOf(context)
      const sibling = await siblingState(context, DOC_CHILD, run.docChild)
      // The tint lasts WRITTEN's hold and fade (2.2 s from the op's landing): watched from before the write.
      const marked = markOn(page, { startRow: 1, endRow: 1, startColumn: 0, endColumn: 1 })
      const result = await workTool(pair, run.sheetChild, 'sheet_write', { item: run.sheet, cells: [{ at: 'A2', v: 'Fields' }, { at: 'B2', v: 80 }], because: 'own' })
      if (result.error) throw new Error('The second sheet write failed: ' + result.text)
      const seen = await marked
      writeFileSync(join(context.folder, 'grid-marks.json'), JSON.stringify(seen, null, 2))
      await shots(context, 'sheet-second-write')
      run.sheetRevs.push(await sheetRev(context, run.sheet))
      await drawn(context, run.sheet, 'the grid with the second write', cells(page, { A1: 'Bus', B1: '120', A2: 'Fields', B2: '80' }))
      await shown(context, SHEET_CHILD, run.sheetChild, run.sheet)
      const after = await siblingState(context, DOC_CHILD, run.docChild)
      if (JSON.stringify(after) !== JSON.stringify(sibling)) throw new Error('The other subagent changed: ' + JSON.stringify({ before: sibling, after }))
    }),
    step('While the subagent shows, the root asks: its toast comes and is its one notice; the shown subagent’s own ask stays in its column with no toast', async (context) => {
      const { pair } = context
      const { page } = pair
      const run = runOf(context)
      const before = await counts(context)
      await pair.rpc(pair.box, 'session.send', { sessionId: run.root, text: ROOT_ASK })
      await page.until('the root’s ask on the host', 45_000, async () => asked(await events(context, run.root)) > 0)
      await page.until('the root’s toast', 10_000, async () => !!(await toastOf(page, ROOT)))
      await shown(context, SHEET_CHILD, run.sheetChild, run.sheet)
      // One ask, one notice: every other way it could show has had the same push and a second and a half past it.
      await new Promise((resolve) => setTimeout(resolve, 1_500))
      const notices = await noticesOf(page, ROOT_ASK_LABEL)
      writeFileSync(join(context.folder, 'root-ask-notices.json'), JSON.stringify(notices, null, 2))
      await shots(context, 'root-ask-toast')
      if (notices.length !== 1 || !notices[0].toast) throw new Error(`The root’s one ask shows ${notices.length} notices, not one toast: ${JSON.stringify(notices)}`)
      await page.click(await page.steadyPoint('Deny on the root’s toast', () => toastOf(page, ROOT, 'Deny'), 10_000))
      await page.until('the root’s toast to go', 10_000, async () => !(await toastOf(page, ROOT)))
      await page.until('the root’s ask answered on the host', 10_000, async () => answered(await events(context, run.root)) > 0)

      await pair.rpc(pair.box, 'session.send', { sessionId: run.sheetChild, text: CHILD_ASK })
      await page.until('the subagent’s ask on the host', 45_000, async () => asked(await events(context, run.sheetChild)) > 0)
      const card = `[data-watch-column=${JSON.stringify(run.sheetChild)}] [data-slot="approval"]`
      await page.until('the subagent’s ask in its column', 10_000, () => page.centre(card))
      // A toast comes in the same push as the card: a second and a half is long past it.
      await new Promise((resolve) => setTimeout(resolve, 1_500))
      if (await toastOf(page, SHEET_CHILD)) throw new Error('The shown subagent’s ask raised a toast')
      await shots(context, 'child-ask-card')
      await page.clickOn(`${card} button`, 'Deny')
      await page.until('the subagent’s ask answered on the host', 10_000, async () => answered(await events(context, run.sheetChild)) > 0)
      await shown(context, SHEET_CHILD, run.sheetChild, run.sheet)
      await drawn(context, run.sheet, 'the grid after the asks', cells(page, { A2: 'Fields', B2: '80' }))
      await unmoved(context, before, 'The two asks')
    }),
    step('He opens the document’s subagent from its row: its document takes the place, and its second write lands there', async (context) => {
      const { pair } = context
      const run = runOf(context)
      const before = await counts(context)
      await openChild(context, DOC_CHILD, run.docChild, run.doc)
      await unmoved(context, before, 'Opening the document’s subagent')
      const sibling = await siblingState(context, SHEET_CHILD, run.sheetChild)
      const write = await workTool(pair, run.docChild, 'doc_write', { item: run.doc, markdown: SECOND, because: 'own', revision: run.docRevs[1] })
      if (write.error) throw new Error('The second document write failed: ' + write.text)
      const read = await docRead(context, run.docChild, run.doc)
      run.docRevs.push(read.revision)
      if (!read.text.includes('The bus leaves at four.')) throw new Error('The document does not hold the second write: ' + read.text)
      await drawn(context, run.doc, 'the document with the second write', async () => (await paneText(context, run.doc)).includes('The bus leaves at four.'))
      await shown(context, DOC_CHILD, run.docChild, run.doc)
      const after = await siblingState(context, SHEET_CHILD, run.sheetChild)
      if (JSON.stringify(after) !== JSON.stringify(sibling)) throw new Error('The sheet’s subagent changed on the document’s write: ' + JSON.stringify({ before: sibling, after }))
      await shots(context, 'doc-child')
    }),
    step('He scrolls the document: Follow shows; he presses it and it goes', async (context) => {
      const { page } = context.pair
      const run = runOf(context)
      run.counts = await counts(context)
      const body = `[data-canvas-pane][data-canvas-item=${JSON.stringify(run.doc)}] [data-canvas-body]`
      const point = await page.steadyPoint('the document’s body', () => page.centre(body), 10_000)
      await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: point.x, y: point.y, deltaX: 0, deltaY: 240 })
      await page.until('Follow', 10_000, () => page.centre(FOLLOW))
      await shots(context, 'follow')
      await page.clickOn(FOLLOW)
      await page.until('Follow to go', 10_000, async () => !(await page.centre(FOLLOW)))
      await shown(context, DOC_CHILD, run.docChild, run.doc)
      await drawn(context, run.doc, 'the document after Follow', async () => (await paneText(context, run.doc)).includes('The bus leaves at four.'))
      await shots(context, 'followed')
    }),
    step('end: Back returns the thread’s own view; looking added nothing for him, and each file stands at its two writes', async (context) => {
      const { pair, folder } = context
      const { page } = pair
      const run = runOf(context)
      await page.clickOn('[data-watch-back]')
      await page.until('the thread’s own view', 10_000, () => page.eval(
        `!document.querySelector('[data-watching]') && !!document.querySelector('[data-thread-own]') && !document.querySelector('[data-thread-own]').closest('[inert]')`))
      await shots(context, 'back')
      await unmoved(context, run.counts!, 'Scrolling, Follow and Back')

      // The sheet: two writes, two revisions past the empty sheet, both made by its own subagent.
      if (!(run.sheetRevs[0] < run.sheetRevs[1] && run.sheetRevs[1] < run.sheetRevs[2])) throw new Error('The sheet’s revisions did not rise with each write: ' + run.sheetRevs.join(', '))
      const since = await pair.rpc<{ rev: number; ops?: { rev: number; by: string }[]; reload?: boolean }>(pair.box, 'work.sheets.since', { itemId: run.sheet, rev: run.sheetRevs[0] })
      writeFileSync(join(folder, 'revisions.json'), JSON.stringify({ sheet: run.sheetRevs, since, doc: run.docRevs }, null, 2))
      if (since.rev !== run.sheetRevs[2]) throw new Error(`The sheet stands at ${since.rev}, not ${run.sheetRevs[2]}`)
      if (since.ops && (since.ops.length !== 2 || since.ops.some((op) => !op.by.startsWith('agent:') || !op.by.endsWith(':' + run.sheetChild))))
        throw new Error('The sheet’s changes since it was made are not the two writes of its subagent: ' + JSON.stringify(since.ops))
      // The document: three revisions, each new, and its text the second write's.
      if (new Set(run.docRevs).size !== 3) throw new Error('The document’s revisions did not change with each write: ' + run.docRevs.join(', '))
      const read = await docRead(context, run.docChild, run.doc)
      if (read.revision !== run.docRevs[2]) throw new Error(`The document stands at ${read.revision}, not ${run.docRevs[2]}`)
      await ownsOnly(context, run.sheetChild, run.sheet, run.doc)
      await ownsOnly(context, run.docChild, run.doc, run.sheet)
    })
  ]
})

/** A thread's events on the host. */
async function events(context: Context, session: string): Promise<EventRow[]> {
  const answer = await context.pair.rpc<EventRow[] | { events: EventRow[] }>(context.pair.box, 'session.events', { sessionId: session })
  return Array.isArray(answer) ? answer : answer.events
}
const count = (rows: EventRow[], type: string): number => rows.filter(({ event }) => event.type === type).length
const ended = async (context: Context, session: string): Promise<boolean> => count(await events(context, session), 'turn-complete') > 0
const asked = (rows: EventRow[]): number => count(rows, 'approval-request')
const answered = (rows: EventRow[]): number => count(rows, 'approval-resolved')

/** A shown approval toast whose title link names the thread; with a button's words, that button's centre. */
function toastOf(page: Window, title: string, button?: string): Promise<{ x: number; y: number } | null> {
  return page.eval(`(() => {
    const toast = [...document.querySelectorAll('[data-sonner-toast]')].find((t) =>
      t.getClientRects().length && t.querySelector('[data-approval-title]')?.textContent?.includes(${JSON.stringify(title)}))
    if (!toast) return null
    const target = ${button ? `[...toast.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(button)})` : 'toast'}
    const r = target?.getBoundingClientRect()
    return r && r.width ? { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } : null
  })()`)
}

type Notice = { toast: boolean; text: string; marks: string[]; rect: { x: number; y: number; width: number; height: number } }

/** Every visible notice of an approval whose words are given: the smallest element around a shown Deny that also holds those words. */
function noticesOf(page: Window, label: string): Promise<Notice[]> {
  return page.eval(`(() => {
    const seen = new Set()
    for (const deny of document.querySelectorAll('button')) {
      if (deny.textContent.trim() !== 'Deny' || !deny.getClientRects().length || deny.closest('[inert]')) continue
      let box = deny.parentElement
      while (box && !box.textContent.includes(${JSON.stringify(label)})) box = box.parentElement
      if (box) seen.add(box)
    }
    return [...seen].map((box) => {
      const r = box.getBoundingClientRect()
      const marks = []
      for (let el = box; el && el !== document.body; el = el.parentElement)
        for (const a of el.attributes) if (a.name.startsWith('data-')) marks.push(a.name + (a.value && a.value.length < 40 ? '=' + a.value : ''))
      return { toast: !!box.closest('[data-sonner-toast]'), text: box.textContent.trim().slice(0, 200), marks: marks.slice(0, 24),
        rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } }
    })
  })()`)
}

/** The pane's body: failed (the step fails at once), still loading, or drawn. */
function bodyState(context: Context, item: string): Promise<string> {
  return context.pair.page.eval<string>(`(() => {
    const pane = document.querySelector('[data-canvas-pane][data-canvas-item=${JSON.stringify(item)}]')
    if (!pane) return 'absent'
    const failed = pane.querySelector('[data-canvas-failed], [data-canvas-state="failed"]')
    if (failed) return 'failed: ' + failed.textContent.trim().slice(0, 300)
    if (pane.querySelector('[aria-busy="true"], [data-canvas-again], [data-bones="held"]')) return 'loading'
    return 'drawn'
  })()`)
}

/** The pane's body drawn and showing what the step wants; a failed body fails at once, one still loading at the timeout fails too. */
async function drawn(context: Context, item: string, what: string, ready: () => Promise<boolean>, ms = 20_000): Promise<void> {
  let state = 'absent'
  try {
    await context.pair.page.until(what, ms, async () => {
      state = await bodyState(context, item)
      if (state.startsWith('failed')) throw new Error(`${what}: the body ${state}`)
      return state === 'drawn' && (await ready())
    })
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Timed out')) throw new Error(`${error.message} (its body was ${state})`)
    throw error
  }
}

/** Each cell shows its value in the grid (Univer's display value: the grid paints on a canvas). */
const cells = (page: Window, want: Record<string, string>) => async (): Promise<boolean> => {
  for (const [ref, value] of Object.entries(want)) if ((await shownCell(page, ref)) !== value) return false
  return true
}

/** Waits for the agent's written tint on the range, as the sheet body hands it to the grid, and returns what the grid held then. */
async function markOn(page: Window, range: Omit<GridMark['range'], 'sheet'>): Promise<Awaited<ReturnType<typeof gridMarks>>> {
  let seen: Awaited<ReturnType<typeof gridMarks>> = null
  await page.until('the agent’s mark on the written cells', 15_000, async () => {
    seen = await gridMarks(page)
    return !!seen?.marks.some((mark) => mark.kind === 'recent' && mark.range.startRow === range.startRow && mark.range.endRow === range.endRow
      && mark.range.startColumn === range.startColumn && mark.range.endColumn === range.endColumn)
  })
  return seen
}

/** The subagent's name on its Spawned row, where he clicks it: the row's button lies under the whole line, and its
 *  centre may fall on the name or the marks, which take the click themselves (ActionLine.tsx ObjectText). */
function spawnedName(page: Window): Promise<{ x: number; y: number } | null> {
  return page.eval(`(() => {
    const line = document.querySelector(${JSON.stringify(SPAWNED_ROW)})?.parentElement
    if (!line || line.closest('[inert]')) return null
    const name = [...line.querySelectorAll('span')].reverse().find((s) => s.textContent.trim() === ${JSON.stringify(SHEET_CHILD)} && s.getClientRects().length)
    const r = name?.getBoundingClientRect()
    if (!r?.width) return null
    const x = Math.round(r.x + Math.min(r.width / 2, 20)), y = Math.round(r.y + r.height / 2)
    return line.contains(document.elementFromPoint(x, y)) ? { x, y } : null
  })()`)
}

const agentRow = (title: string): string => `[data-agent-row] [data-row-open][aria-label^=${JSON.stringify(title)}]`

/** His press on a subagent's Agents row, and its view in the root's place. */
async function openChild(context: Context, title: string, child: string, item: string): Promise<void> {
  const { page } = context.pair
  await page.click(await page.steadyPoint(`the ${title} row`, () => page.centre(agentRow(title)), 10_000))
  await shown(context, title, child, item)
}

/** The child shows in the root's place: its head named, its file drawn left of its column (only the shown item's pane is drawn; one thing has a title, not tabs), the root's own view hidden. */
async function shown(context: Context, title: string, child: string, item: string): Promise<void> {
  const { page } = context.pair
  const run = runOf(context)
  await page.until(`${title} beside its file`, 15_000, () => page.eval(`(() => {
    const column = document.querySelector('[data-watch-column=${JSON.stringify(child)}]')
    const head = column && [...column.querySelectorAll('[data-watch-title]')].some((t) => t.getClientRects().length && t.textContent.includes(${JSON.stringify(title)}))
    const split = document.querySelector('[data-watching=${JSON.stringify(run.root)}]')
    const pane = document.querySelector('[data-canvas-pane][data-canvas-item=${JSON.stringify(item)}]')?.getBoundingClientRect()
    const side = column?.getBoundingClientRect()
    const beside = !!pane && !!side && pane.width > 0 && side.width > 0 && pane.right <= side.left + 1
    return !!head && !!split && beside
  })()`))
}

/** The sibling of the shown child: its row's words and its host record. */
async function siblingState(context: Context, title: string, session: string): Promise<{ row: string | null; working: Thing[] }> {
  const row = await context.pair.page.eval<string | null>(`document.querySelector(${JSON.stringify(agentRow(title))})?.closest('[data-agent-row]')?.innerText ?? null`)
  return { row, working: await workingOf(context, session) }
}

const paneText = (context: Context, item: string): Promise<string> =>
  context.pair.page.eval<string>(`document.querySelector('[data-canvas-pane][data-canvas-item=${JSON.stringify(item)}]')?.innerText ?? ''`)

async function workingOf(context: Context, session: string): Promise<Thing[]> {
  const [row] = await hostRows<{ working_json: string | null }>(context.pair, 'SELECT working_json FROM sessions WHERE id = ?', session)
  const parsed = row?.working_json ? (JSON.parse(row.working_json) as { things?: Thing[] } | Thing[]) : []
  return Array.isArray(parsed) ? parsed : (parsed.things ?? [])
}

type Row = { id: string; working?: { things?: Thing[] } | null }

/** The child's row as the host projects it: the record's things, each with its item in the root's pane (working.ts). */
async function projectedOf(context: Context, session: string): Promise<Thing[]> {
  const answer = await context.pair.rpc<Row[] | { sessions: Row[] }>(context.pair.box, 'session.list', { scope: 'work' })
  const meta = (Array.isArray(answer) ? answer : answer.sessions).find((row) => row.id === session)
  return meta?.working?.things ?? []
}

/** A child's row names its own item and nothing of the other's. */
async function ownsOnly(context: Context, session: string, own: string, other: string): Promise<void> {
  const things = await projectedOf(context, session)
  writeFileSync(join(context.folder, `working-${session}.json`), JSON.stringify({ projected: things, record: await workingOf(context, session) }, null, 2))
  if (!things.some((thing) => thing.item === own)) throw new Error(`${session}’s row does not name its item ${own}: ${JSON.stringify(things)}`)
  if (things.some((thing) => thing.item === other)) throw new Error(`${session}’s row names the other subagent’s item: ${JSON.stringify(things)}`)
}

async function sheetRev(context: Context, itemId: string): Promise<number> {
  return (await context.pair.rpc<{ rev: number }>(context.pair.box, 'work.sheets.open', { itemId })).rev
}

async function docRead(context: Context, session: string, item: string): Promise<{ text: string; revision: string }> {
  const read = await workTool(context.pair, session, 'doc_read', { item })
  const revision = /Revision (\S+): pass it to doc_write/.exec(read.text)?.[1]
  if (read.error || !revision) throw new Error('doc_read gave no revision: ' + read.text)
  return { text: read.text, revision }
}

/** The Outbox's rows, the count that needs him (the store's COUNTED_SQL), and Results. */
async function counts(context: Context): Promise<Counts> {
  const one = async (sql: string) => (await hostRows<{ n: number }>(context.pair, sql))[0]?.n ?? 0
  return {
    held: await one('SELECT count(*) AS n FROM work_held_acts'),
    needsHim: await one(`SELECT count(*) AS n FROM work_held_acts WHERE state IN ('held', 'live', 'failed') OR (state = 'stale' AND dismissed_at IS NULL)`),
    results: await one('SELECT count(*) AS n FROM work_results')
  }
}

async function unmoved(context: Context, before: Counts, what: string): Promise<void> {
  const after = await counts(context)
  if (JSON.stringify(after) !== JSON.stringify(before)) throw new Error(`${what} moved the Outbox, Results or needsHim: ${JSON.stringify({ before, after })}`)
}

/** The step in both themes: the window's own first, then the other, laid by class with no reload (the shown child is held in memory). */
async function shots(context: Context, name: string): Promise<void> {
  const { page } = context.pair
  const flip = (light: boolean) => page.eval(`(() => {
    document.documentElement.classList.toggle('theme-light', ${light})
    window.dispatchEvent(new CustomEvent('docket:schemechange', { detail: ${JSON.stringify(light ? 'light' : 'dark')} }))
  })()`)
  const light = await page.eval<boolean>(`document.documentElement.classList.contains('theme-light')`)
  const settle = () => new Promise((resolve) => setTimeout(resolve, 400))
  await settle()
  await page.shot(join(context.folder, `${name}-${light ? 'light' : 'dark'}.png`))
  await flip(!light)
  await settle()
  await page.shot(join(context.folder, `${name}-${light ? 'dark' : 'light'}.png`))
  await flip(light)
}
