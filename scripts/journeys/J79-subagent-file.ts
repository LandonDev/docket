import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { journey, step, type Context } from './lib/record'
import { createThread, hostRows, workTool } from './lib/thread'

const ROOT = 'Season planner'
const SHEET_CHILD = 'Budget subagent'
const DOC_CHILD = 'Notes subagent'
const SHEET = 'Season budget'
const DOC = 'Season notes'
const FIRST = 'Practice moves to Tuesday.'
const SECOND = 'Practice moves to Tuesday.\n\nThe bus leaves at four.'
const PANEL = 'aside[aria-label="Thread panel"]'
const FOLLOW = '[data-slot="follow"]'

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

const runs = new WeakMap<Context, Run>()
const runOf = (context: Context): Run => runs.get(context)!

export default journey({
  id: 'J79',
  title: 'Open each of two Work subagents and see the file it works on beside its transcript, follow it and come back',
  tier: 1,
  shapes: ['A'],
  steps: [
    step('Two subagents of one Work thread each write their own file', async (context) => {
      const { pair, workspace, folder } = context
      const { id: root } = await createThread(pair, workspace.id, ROOT)
      const child = (title: string) => pair.rpc<{ id: string }>(pair.box, 'session.create', {
        workspaceId: workspace.id, parentId: root, title, provider: 'claude', permission: 'auto', threadType: 'chat', scope: 'work' })
      const sheetChild = (await child(SHEET_CHILD)).id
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
    step('He opens the root thread and the panel’s Agents section lists both subagents', async (context) => {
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
      await shots(context, 'agents')
    }),
    step('He opens the sheet’s subagent: its sheet beside its transcript, and looking makes no row', async (context) => {
      const run = runOf(context)
      run.counts = await counts(context)
      await openChild(context, SHEET_CHILD, run.sheetChild, run.sheet)
      // What the sheet's body says, kept: a made .tcsheet lies outside what a paired window may reach (M9-journey.md).
      writeFileSync(join(context.folder, 'sheet-body.txt'), await paneText(context, run.sheet))
      await shots(context, 'sheet-child')
      await unmoved(context, run.counts, 'Opening the sheet’s subagent')
    }),
    step('A second sheet write while he looks keeps its view, and the other subagent does not move', async (context) => {
      const { pair } = context
      const run = runOf(context)
      const sibling = await siblingState(context, DOC_CHILD, run.docChild)
      const result = await workTool(pair, run.sheetChild, 'sheet_write', { item: run.sheet, cells: [{ at: 'A2', v: 'Fields' }, { at: 'B2', v: 80 }], because: 'own' })
      if (result.error) throw new Error('The second sheet write failed: ' + result.text)
      run.sheetRevs.push(await sheetRev(context, run.sheet))
      await new Promise((resolve) => setTimeout(resolve, 1_000))
      await shown(context, SHEET_CHILD, run.sheetChild, run.sheet)
      const after = await siblingState(context, DOC_CHILD, run.docChild)
      if (JSON.stringify(after) !== JSON.stringify(sibling)) throw new Error('The other subagent changed: ' + JSON.stringify({ before: sibling, after }))
      await shots(context, 'sheet-second-write')
    }),
    step('He opens the document’s subagent from its row: its document takes the place, and its second write lands there', async (context) => {
      const { pair } = context
      const { page } = pair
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
      await page.until('the document to show the second write', 15_000, async () => (await paneText(context, run.doc)).includes('The bus leaves at four.'))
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

const agentRow = (title: string): string => `[data-agent-row] [data-row-open][aria-label^=${JSON.stringify(title)}]`

/** His press on a subagent's Agents row, and its view in the root's place. */
async function openChild(context: Context, title: string, child: string, item: string): Promise<void> {
  const { page } = context.pair
  await page.click(await page.steadyPoint(`the ${title} row`, () => page.centre(agentRow(title)), 10_000))
  await shown(context, title, child, item)
}

/** The child shows in the root's place: its head named, its file's tab selected and drawn beside its column, the root's own view hidden. */
async function shown(context: Context, title: string, child: string, item: string): Promise<void> {
  const { page } = context.pair
  const run = runOf(context)
  await page.until(`${title} beside its file`, 15_000, () => page.eval(`(() => {
    const column = document.querySelector('[data-watch-column=${JSON.stringify(child)}]')
    const head = column && [...column.querySelectorAll('[data-watch-title]')].some((t) => t.getClientRects().length && t.textContent.includes(${JSON.stringify(title)}))
    const tab = document.querySelector('[data-canvas-seat=${JSON.stringify(run.root)}] [data-canvas-tab=${JSON.stringify(item)}]')
    const split = document.querySelector('[data-watching=${JSON.stringify(run.root)}]')
    const pane = document.querySelector('[data-canvas-pane][data-canvas-item=${JSON.stringify(item)}]')?.getBoundingClientRect()
    const side = column?.getBoundingClientRect()
    const beside = !!pane && !!side && pane.width > 0 && side.width > 0 && pane.right <= side.left + 1
    return !!head && tab?.getAttribute('aria-selected') === 'true' && !!split && beside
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
