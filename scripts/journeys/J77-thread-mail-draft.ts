import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { addon, evidence, see } from './lib/lifeosJourney'
import { SECTOR } from './lib/lifeosSeed'
import { COMPOSE, composeRow, mailThread } from './lib/mailJourney'
import { journey, step, type Context } from './lib/record'
import { hostRows, workTool } from './lib/thread'

const SUBJECT = 'Spring LAN tables'
const REPLY = 'Two long tables by the stage will do.'
const PANE = '[data-canvas-pane][data-kind="mail"]'
const ROUND_TWO = 'Two long tables by the stage will do, and one more by the door.'
const ROUND_THREE = 'Three long tables by the stage will do.'
const MINE = ' Thanks, Sam.'
const EDIT_ONE = 'Four long tables'
const EDIT_TWO = 'Doors open at noon.'
const HIS = ' Bring tape.'
const EDITOR = `${PANE} ${COMPOSE} .tiptap[contenteditable="true"]`
const state = new WeakMap<Context, { master: string; child: string; draft: string }>()
/** A real click on the first element under `selector` whose words start with `text`. */
const pressText = async (page: Context['pair']['page'], selector: string, text: string) => {
  const find = `[...document.querySelectorAll(${JSON.stringify(selector)})].find((el) => el.textContent.trim().startsWith(${JSON.stringify(text)}))`
  await page.until(`${text} in ${selector}`, 10_000, () => page.eval(`!!${find}`))
  const at = await page.eval<{ x: number; y: number }>(`(() => { const r = ${find}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
  await page.click(at)
}

/**
 * A child Work thread drafts a reply with LifeOS's own `draft_mail`; the host opens the draft beside the root thread,
 * a thread filed under one of the job's projects (its row names the project, not the workspace), and the window on
 * another computer shows it as the draft it is: To, Cc, subject and words, held for his press. Then (1.0.412) it is
 * Mail's own composer, never the words alone: the agent revises it twice, the rounds menu shows each round's changes,
 * his edit in the item is the draft under Mail → Drafts, Show in Mail lands on it, and it is still held.
 */
export default journey({
  id: 'J77', title: 'See a draft a child thread wrote, beside its master', tier: 2, shapes: ['S'],
  steps: [
    step('A child thread of a master drafts a reply through LifeOS’s tool', async (context) => {
      const { pair, workspace } = context
      // The job's project, mirrored from LifeOS's seeded Spring LAN (lib/lifeosSeed.ts), as J63 opens it.
      const lan = (await pair.sandbox!.query<{ _id: string; name: string }[]>('projects:list', { sector: SECTOR })).find((p) => p.name === 'Spring LAN')
      if (!lan) throw new Error('The sandbox has no Spring LAN project')
      const project = await pair.rpc<{ id: string }>(pair.box, 'work.project.open', { workspaceId: workspace.id, lifeosProjectId: lan._id, name: lan.name })
      const create = (title: string, parentId: string | null) => pair.rpc<{ id: string }>(pair.box, 'session.create', {
        provider: 'claude', projectId: project.id, parentId, threadType: 'chat', permission: 'auto', title, scope: 'work'
      })
      const master = await create('Spring LAN master', null)
      const child = await create('Spring LAN tables reply', master.id)
      const thread = await mailThread(context, SUBJECT)
      const { id } = await addon<{ id: string }>(context, child.id, 'draft_mail', {
        thread_id: thread._id, cc: [{ name: 'Sam Ortiz', address: 'sam@example.org' }], body: REPLY, reason: 'Answer about the tables'
      })
      if (!id) throw new Error('The LifeOS tool returned no draft id')
      let items: { session_id: string; kind: string; source: string }[] = []
      await pair.page.until('the draft opened beside the master', 15_000, async () => {
        items = await hostRows(pair, 'SELECT session_id, kind, source FROM work_canvas_items WHERE kind = ?', 'mail')
        return items.some((item) => item.session_id === master.id && JSON.parse(item.source).id === id)
      })
      const rows = await hostRows(pair, 'SELECT id, workspace_id, project_id, parent_id FROM sessions WHERE id IN (?, ?)', master.id, child.id)
      evidence(context, 'items', { items, rows })
      state.set(context, { master: master.id, child: child.id, draft: id })
    }),
    step('end: the master’s pane shows the draft, never “Couldn’t open”', async (context) => {
      const { pair, folder } = context
      const { page } = pair
      const { master } = state.get(context)!
      // React says a body that threw on the console: keep it for the record.
      await page.eval(`(() => {
        window.__journeyErrors = [];
        const was = console.error;
        console.error = (...args) => { window.__journeyErrors.push(args.map((a) => a instanceof Error ? a.stack : String(a)).join(' ').slice(0, 2000)); was(...args); };
      })()`)
      await page.eval(`window.__docket.open(${JSON.stringify(master)})`)
      await page.until('the mail item in the master’s pane', 20_000, () => page.centre(PANE))
      try {
        await see(page, PANE, REPLY)
        await see(page, PANE, 'Sam Ortiz')
      } catch (error) {
        writeFileSync(join(folder, 'pane.json'), JSON.stringify({
          pane: await page.eval(`document.querySelector(${JSON.stringify(PANE)})?.innerText ?? null`),
          errors: await page.eval('window.__journeyErrors')
        }, null, 2))
        await page.shot(join(folder, 'pane.png'))
        throw error
      }
      if (await page.eval(`!!document.querySelector(${JSON.stringify(PANE + ' [data-canvas-failed]')})`)) throw new Error('The mail item says it could not open')
      // The full composer, editable: before 1.0.413 a stored draft's editor threw ("The editor view is not available").
      await page.until('the composer’s editor in the pane', 15_000, () => page.eval(`!!document.querySelector(${JSON.stringify(`${PANE} ${COMPOSE} .tiptap[contenteditable="true"]`)})`))
      await page.shot(join(folder, 'draft.png'))
    }),
    step('the agent revises it twice, each time in place: a rewrite, then an edit', async (context) => {
      const { child, draft } = state.get(context)!
      await addon(context, child, 'draft_mail', { draft_id: draft, body: ROUND_TWO, reason: 'One more table' })
      await addon(context, child, 'update_mail_draft', { id: draft, body: ROUND_THREE, reason: 'Fewer words' })
      const rounds = await context.pair.sandbox!.query<{ n: number; kind: string; text: string }[]>('compose:rounds', { id: draft })
      evidence(context, 'rounds', rounds.map(({ n, kind }) => ({ n, kind })))
      if (rounds.map((r) => r.kind).join() !== 'write,write,write') throw new Error('LifeOS kept the wrong rounds: ' + rounds.map((r) => r.kind).join())
    }),
    step('the rounds menu shows each round’s changes, and nothing is taken or left', async (context) => {
      const { pair, folder } = context
      const { page } = pair
      // The edit is in the draft: the composer shows it, editable.
      await see(page, PANE, ROUND_THREE)
      if (!(await page.eval(`!!document.querySelector(${JSON.stringify(`${PANE} ${COMPOSE} .tiptap[contenteditable="true"]`)})`))) throw new Error('The composer is not there')
      await pressText(page, `${PANE} ${COMPOSE} button`, 'Round 3')
      await page.until('the rounds menu', 5000, () => page.eval(`(() => { const rows = [...document.querySelectorAll('[role=menuitem]')].map((m) => m.textContent).join('|'); return rows.includes('Round 3') && !rows.includes('Waiting') })()`))
      await page.shot(join(folder, 'rounds.png'))
      await pressText(page, '[role=menuitem]', 'Round 2')
      await page.until('round 2’s changes', 5000, () => page.eval(`(() => { const d = document.querySelector('[role=dialog]'); return !!d && d.innerText.includes('Round 2') && !!d.querySelector('[class*="--add-bg"]') })()`))
      await page.shot(join(folder, 'round-2.png'))
      await page.key('Escape')
      await page.until('the dialog closed', 5000, () => page.eval(`!document.querySelector('[role=dialog]')`))
    }),
    step('end: his edit in the item is the draft in Mail → Drafts, Show in Mail lands on it, and it is still held', async (context) => {
      const { pair, folder, workspace } = context
      const { page } = pair
      const { draft } = state.get(context)!
      // His words at the end of the reply's own words, before his signature: the caret put there, then real keys.
      await page.clickOn(`${PANE} ${COMPOSE} .tiptap[contenteditable="true"]`)
      await page.eval(`(() => {
        const editor = document.querySelector(${JSON.stringify(`${PANE} ${COMPOSE} .tiptap[contenteditable="true"]`)});
        const words = [...editor.querySelectorAll('p')].find((p) => p.textContent.includes(${JSON.stringify(ROUND_THREE)}));
        const range = document.createRange();
        range.selectNodeContents(words);
        range.collapse(false);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      })()`)
      await page.typeKeys(MINE)
      await page.until('his edit saved in LifeOS', 10_000, async () => (await composeRow(context, draft)).message.text.includes(MINE.trim()))
      await pressText(page, `${PANE} ${COMPOSE} button`, 'Show in Mail')
      await page.until('Mail on Drafts with the draft open', 15_000, () => page.eval(`(() => {
        const drafts = document.querySelector('[data-mail-list] button[aria-label^="Drafts"]');
        const editor = document.querySelector('[data-mail-pane] ${COMPOSE} .tiptap, ${COMPOSE} .tiptap');
        return drafts?.getAttribute('aria-pressed') === 'true' && !!editor && editor.innerText.includes(${JSON.stringify(MINE.trim())});
      })()`))
      const row = await composeRow(context, draft)
      if (row.status !== 'draft') throw new Error('The draft left the hold: ' + row.status)
      const held = await pair.sandbox!.query<{ _id: string }[]>('outboxHeld:held', {})
      if (!held.some((h) => h._id === draft)) throw new Error('The draft no longer waits for his press')
      evidence(context, 'held', { status: row.status, workspace: workspace.id })
      await page.shot(join(folder, 'in-mail.png'))
    }),
    step('the thread edits its draft twice, and the open composer shows each edit as it lands, with no reload', async (context) => {
      const { pair, folder } = context
      const { page } = pair
      const { master, child, draft } = state.get(context)!
      await page.eval(`window.__docket.open(${JSON.stringify(master)})`)
      await page.until('the composer in the master’s pane', 20_000, () => page.eval(`!!document.querySelector(${JSON.stringify(EDITOR)})`))
      // A mark on the page: a reload would drop it.
      await page.eval('window.__j77Kept = true')
      const landed = async (words: string) => {
        await page.until(`“${words}” in the open composer, washed`, 5000, () =>
          page.eval(`(() => { const e = document.querySelector(${JSON.stringify(EDITOR)}); return !!e && e.innerText.includes(${JSON.stringify(words)}) && !!e.querySelector('.mail-landed') })()`))
      }
      await addon(context, child, 'update_mail_draft', { id: draft, edits: [{ replace: 'Three long tables', with: EDIT_ONE }], reason: 'Four tables' })
      await landed(EDIT_ONE)
      await page.shot(join(folder, 'edit-1.png'))
      await addon(context, child, 'update_mail_draft', { id: draft, edits: [{ after: 'Thanks, Sam.', insert: EDIT_TWO }], reason: 'When doors open' })
      await landed(EDIT_TWO)
      if (!(await page.eval('window.__j77Kept === true'))) throw new Error('The page reloaded')
      if (await page.eval(`!!document.querySelector(${JSON.stringify(PANE)})?.innerText.match(/Take rewrite|Leave it|Accept|Reject/)`)) throw new Error('The draft offers a take or leave')
      await page.shot(join(folder, 'edit-2.png'))
    }),
    step('he types while the agent edits: both stand, and his words are a round', async (context) => {
      const { pair } = context
      const { page } = pair
      const { child, draft } = state.get(context)!
      await page.clickOn(EDITOR)
      await page.eval(`(() => {
        const editor = document.querySelector(${JSON.stringify(EDITOR)});
        const words = [...editor.querySelectorAll('p')].find((p) => p.textContent.includes(${JSON.stringify(EDIT_TWO)}));
        const range = document.createRange();
        range.selectNodeContents(words);
        range.collapse(false);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      })()`)
      await page.typeKeys(HIS)
      // At once, before his save: an edit of another paragraph.
      await addon(context, child, 'update_mail_draft', { id: draft, edits: [{ replace: 'by the stage', with: 'by the main stage' }], reason: 'Which stage' })
      await page.until('his words and the agent’s both in the draft', 10_000, async () => {
        const text = (await composeRow(context, draft)).message.text
        return text.includes(HIS.trim()) && text.includes('by the main stage')
      })
      const rounds = await pair.sandbox!.query<{ kind: string; by: string; text: string }[]>('compose:rounds', { id: draft })
      evidence(context, 'rounds-after-typing', rounds.map(({ kind, by }) => ({ kind, by })))
      if (!rounds.some((r) => r.by === 'owner' && r.text.includes(HIS.trim()))) throw new Error('His words are not a round')
    }),
    step('end: the thread attaches a workspace file and a document, the draft and its round list both, the held send names them, one comes off', async (context) => {
      const { pair, folder } = context
      const { page } = pair
      const { child, draft } = state.get(context)!
      const made = await workTool(pair, child, 'files_make', { place: 'folder', kind: 'text', name: 'Seating plan' })
      if (made.error) throw new Error('files_make: ' + made.text)
      // A document of the job beside the thread (the isolated instance serves no LifeOS documents: a file one).
      const docMade = await workTool(pair, child, 'files_make', { place: 'folder', kind: 'document', name: 'Run of show' })
      if (docMade.error) throw new Error('files_make document: ' + docMade.text)
      const doc = await workTool<{ item: { id: string } }>(pair, child, 'files_open', { name: 'Run of show' })
      if (doc.error || !doc.value?.item?.id) throw new Error('files_open: ' + doc.text)
      for (const args of [{ draft, place: 'folder', path: 'Seating plan.md' }, { draft, item: doc.value.item.id, format: 'docx' }]) {
        const got = await workTool(pair, child, 'mail_attach', args)
        if (got.error) throw new Error('mail_attach: ' + got.text)
      }
      const names = async () => ((await composeRow(context, draft)).message as unknown as { attachments?: { name: string; size?: number }[] }).attachments ?? []
      const both = await names()
      if (both.map((f) => f.name).sort().join() !== 'Run of show.docx,Seating plan.md') throw new Error('The draft holds ' + JSON.stringify(both))
      // Opening the document put it in front in the master's pane: back to the mail's tab.
      await pressText(page, '[role="tab"]', 'Re: Spring LAN tables')
      await page.until('the mail item in front again', 10_000, () => page.centre(PANE))
      try {
        await see(page, PANE, 'Seating plan.md')
        await see(page, PANE, 'Run of show.docx')
      } catch (error) {
        writeFileSync(join(folder, 'attach-pane.json'), JSON.stringify({ pane: await page.eval(`document.querySelector(${JSON.stringify(PANE)})?.innerText ?? null`), row: await names() }, null, 2))
        await page.shot(join(folder, 'attach-pane.png'))
        throw error
      }
      const rounds = await pair.sandbox!.query<{ files?: { name: string }[] }[]>('compose:rounds', { id: draft })
      if (!rounds[0]?.files?.some((f) => f.name === 'Run of show.docx')) throw new Error('The newest round does not name the files')
      const { items } = await pair.rpc<{ items: { kind: string; payload?: { id?: string; message?: { attachments?: { name: string; size?: number }[] } } }[] }>(pair.box, 'work.outbox.list')
      const held = items.find((i) => i.kind === 'mail.send' && i.payload?.id === draft)
      const listed = held?.payload?.message?.attachments ?? []
      if (!listed.some((f) => f.name === 'Seating plan.md' && typeof f.size === 'number') || !listed.some((f) => f.name === 'Run of show.docx')) throw new Error('The held send does not name the files with their size')
      await page.shot(join(folder, 'attached.png'))
      const off = await workTool(pair, child, 'mail_detach', { draft, names: ['Seating plan.md'] })
      if (off.error) throw new Error('mail_detach: ' + off.text)
      await page.until('the file gone from the composer', 10_000, async () => !(await page.eval(`document.querySelector(${JSON.stringify(PANE)})?.innerText.includes('Seating plan.md')`)))
      const left = await names()
      if (left.map((f) => f.name).join() !== 'Run of show.docx') throw new Error('The draft holds ' + JSON.stringify(left))
      if ((await composeRow(context, draft)).status !== 'draft') throw new Error('Attaching sent the mail')
      evidence(context, 'attachments', { held: listed.map((f) => ({ name: f.name, size: f.size })), left: left.map((f) => f.name) })
    }),
    step('end: the thread attaches a sheet of the job as Excel, named from its title', async (context) => {
      const { pair } = context
      const { child, draft } = state.get(context)!
      // A dummy sheet of the job beside the thread (the isolated instance serves no LifeOS sheets: a file one).
      const made = await workTool(pair, child, 'files_make', { place: 'folder', kind: 'sheet', name: 'Table budget' })
      if (made.error) throw new Error('files_make sheet: ' + made.text)
      const opened = await workTool<{ item: { id: string } }>(pair, child, 'files_open', { name: 'Table budget' })
      if (opened.error || !opened.value?.item?.id) throw new Error('files_open: ' + opened.text)
      const refused = await workTool(pair, child, 'mail_attach', { draft, item: opened.value.item.id, format: 'pptx' })
      if (!refused.error || !refused.text.includes('A sheet attaches as xlsx, csv or pdf.')) throw new Error('A sheet as pptx was not refused with its formats: ' + refused.text)
      const got = await workTool(pair, child, 'mail_attach', { draft, item: opened.value.item.id, format: 'xlsx' })
      if (got.error) throw new Error('mail_attach sheet: ' + got.text)
      const files = ((await composeRow(context, draft)).message as unknown as { attachments?: { name: string; size?: number }[] }).attachments ?? []
      const sheet = files.find((f) => f.name === 'Table budget.xlsx')
      if (!sheet || !sheet.size) throw new Error('The draft holds ' + JSON.stringify(files))
      evidence(context, 'sheet-attached', { name: sheet.name, size: sheet.size })
    }),
  ]
})
