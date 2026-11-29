import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { addon, evidence, see } from './lib/lifeosJourney'
import { SECTOR } from './lib/lifeosSeed'
import { mailThread } from './lib/mailJourney'
import { journey, step, type Context } from './lib/record'
import { hostRows } from './lib/thread'

const SUBJECT = 'Spring LAN tables'
const REPLY = 'Two long tables by the stage will do.'
const PANE = '[data-canvas-pane][data-kind="mail"]'
const state = new WeakMap<Context, { master: string; draft: string }>()

/**
 * A child Work thread drafts a reply with LifeOS's own `draft_mail`; the host opens the draft beside the root thread,
 * a thread filed under one of the job's projects (its row names the project, not the workspace), and the window on
 * another computer shows it as the draft it is: To, Cc, subject and words, held for his press.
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
      state.set(context, { master: master.id, draft: id })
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
      await page.shot(join(folder, 'draft.png'))
    })
  ]
})
