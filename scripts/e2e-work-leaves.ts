import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { OutboxItem, WorkResult } from '../src/shared/contract-work-outbox'
import { PREFIX, REPO, Run, sleep, textOf, type Tool } from './e2e-work-lib'

/**
 * Only what leaves him is held, in a real instance (docs/agents/work-outbox.md "Only what leaves him"):
 *
 *   electron-vite build, then
 *   env -u ELECTRON_RUN_AS_NODE bun scripts/e2e-work-leaves.ts --out <dir>
 *
 * One isolated instance under xvfb, Work on, no LifeOS, no model. A dummy Teams library under the run's own HOME
 * holds 20 receipts and 4 old drafts; a fake add-on stands in for a mail session (its call is a send the host holds).
 *
 *  1. Before he writes in the thread, a rename in the library is held as it always was.
 *  2. He writes; the thread makes a folder and moves the 20 receipts into it, tool call by tool call: no card, nothing
 *     waits, and Results holds one row with one Undo.
 *  3. A delete of the four drafts raises one held act that names each file; nothing is deleted before his press. The
 *     Outbox shows its card: the count, each name, and the offer to approve everything automatically.
 *  4. The fake mail's send still waits for his press.
 *  5. His Undo puts the 20 receipts back and deletes nothing: the folder it made is left, and said.
 *
 * Dummy files only: nothing here reaches his mail, Teams or drives.
 */
const run = new Run('work-leaves')
const FAKE = join(REPO, 'scripts', 'lib', 'fakeMcpServer.ts')

const waiting = async (): Promise<OutboxItem[]> => (await run.call<{ items: OutboxItem[] }>('work.outbox.list', {})).items
const held = (text: string): boolean => /^Held as item \d+/.test(text)

try {
  await run.start()
  await sleep(3000)
  await run.until('the setup dialog is gone', 15_000, async () => {
    await run.page(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Skip')?.click()`)
    return !(await run.has('Use a setup link'))
  })

  // A library as OneDrive lays a team's channel out, under the instance's own HOME: dummy files only.
  const library = join(run.home, 'Library', 'CloudStorage', 'OneDrive-dummy.edu-Esports-Staff')
  const general = join(library, 'General')
  mkdirSync(general, { recursive: true })
  mkdirSync(join(run.home, 'Library', 'CloudStorage', 'OneDrive-dummy.edu'), { recursive: true })
  const receipts = Array.from({ length: 20 }, (_, i) => `Receipt ${String(i + 1).padStart(2, '0')}.txt`)
  const drafts = [1, 2, 3, 4].map((i) => `Old draft ${i}.txt`)
  for (const name of [...receipts, ...drafts, 'Plan.txt']) writeFileSync(join(general, name), `${name}, a dummy file of the proof.\n`)

  const ws = await run.call<{ id: string; path: string }>('workspace.create', { kind: 'work', name: `${PREFIX} leaves`, sector: 'dummy' })
  run.later('delete the workspace', () => run.call('workspace.delete', { workspaceId: ws.id }))
  const added = await run.call<{ addon: { id: string } }>('addons.set', { addon: { name: 'mail', workspaceId: ws.id, spec: { transport: 'stdio', command: process.execPath, args: [FAKE, '--stdio'], env: [], auth: 'none' } } })
  run.later('remove the add-on', () => run.call('addons.remove', { id: added.addon.id }))
  run.check('the fake mail add-on is ready', await run.until('the add-on is ready', 60_000, async () => (await run.call<{ status: Record<string, { state: string }> }>('addons.list', {})).status[added.addon.id]?.state === 'ready'))
  const thread = await run.thread(ws.id, `${PREFIX} tidy the receipts`)

  const places = await run.tool(thread, 'files_places', {})
  const team = ((places.structuredContent as { places?: { place: string; name: string }[] } | undefined)?.places ?? []).find((p) => /General/.test(p.name))
  if (!run.check('the thread sees the team library', !!team, textOf(places).slice(0, 300))) throw new Error('no library')
  const place = team!.place

  // 1. Nobody asked yet: the hold is what it was.
  const early = await run.tool(thread, 'files_move', { place, paths: ['Plan.txt'], name: 'Plan v2.txt' })
  run.check('before he writes in the thread, a rename in the library is held', held(textOf(early)) && existsSync(join(general, 'Plan.txt')), textOf(early).slice(0, 160))
  const first = (await waiting()).find((i) => i.kind === 'file.act')
  if (first) await run.call('work.outbox.discard', { ref: first.ref, rev: first.updatedAt })

  // 2. He asks for the job, in his own words.
  await run.call('session.send', { sessionId: thread, text: 'Tidy General for me: put the receipts in a Receipts folder and get rid of the old drafts.' }).catch(() => undefined)
  await sleep(1500)
  const made = await run.tool(thread, 'files_make', { place, kind: 'folder', name: 'Receipts' })
  run.check('a new folder is made with no card', !made.isError && !held(textOf(made)) && existsSync(join(general, 'Receipts')), textOf(made).slice(0, 200))
  let cards = 0
  for (const name of receipts) {
    const moved: Tool = await run.tool(thread, 'files_move', { place, paths: [name], to: { place, path: 'Receipts' } })
    if (moved.isError || held(textOf(moved))) {
      cards++
      run.note(`${name}: ${textOf(moved).slice(0, 160)}`)
    }
  }
  run.check('20 files move with no card', cards === 0, `${cards} were held or failed`)
  run.check('all 20 are in the new folder', readdirSync(join(general, 'Receipts')).length === 20 && receipts.every((n) => !existsSync(join(general, n))), readdirSync(join(general, 'Receipts')).length.toString())
  run.check('nothing waits on him for it', (await waiting()).every((i) => i.kind !== 'file.act'), (await waiting()).map((i) => i.summary).join(' | '))
  const journal = (await run.call<{ results: WorkResult[] }>('work.outbox.results', { sessionId: thread })).results.filter((r) => r.kind === 'file.act')
  run.check('Results holds the batch as one row with one Undo', journal.length === 1 && !!journal[0]?.undo, journal.map((r) => r.summary).join(' | '))
  run.note(`the batch reads: ${journal[0]?.summary} [${journal[0]?.undo?.label}]`)

  // 3. A delete keeps its card, and names each file.
  const trash = await run.tool(thread, 'files_trash', { place, paths: drafts })
  run.check('a delete of four files is held', held(textOf(trash)), textOf(trash).slice(0, 160))
  const deletion = (await waiting()).filter((i) => i.kind === 'file.act')
  const things = ((deletion[0]?.payload as { things?: { name: string }[] } | undefined)?.things ?? []).map((t) => t.name)
  run.check('as one item that names every file', deletion.length === 1 && drafts.every((d) => things.includes(d)), things.join(', '))
  run.check('nothing is deleted before his press', drafts.every((d) => existsSync(join(general, d))))

  // 4. A send still waits.
  const send = await run.call<Tool>('app.addonCall', { sessionId: thread, appToken: run.appToken(thread), tool: 'mail__echo', arguments: { text: 'Send to Dana Lee: the receipts are filed' } })
  run.check('the fake mail’s send is held', held(textOf(send)), textOf(send).slice(0, 120))
  const waits = await waiting()
  run.check('two items wait: the delete and the send', waits.length === 2 && waits.some((i) => i.kind === 'addon.call') && waits.some((i) => i.kind === 'file.act'), waits.map((i) => `${i.kind}:${i.state}`).join(', '))

  // The thread brings both to one card; the Outbox shows it.
  const asked = await run.tool(thread, 'outbox_request', { items: waits.map((i) => ({ ref: `#${i.n}`, do: 'send' })) })
  run.check('one card for both', !asked.isError && !!(asked.structuredContent as { outboxRequest?: unknown } | undefined)?.outboxRequest, textOf(asked).slice(0, 160))
  const openOutbox = (): Promise<boolean> =>
    run.page<boolean>(`(() => { const el = [...document.querySelectorAll('button, a, [role=button]')].find((e) => /^Outbox\\d*$/.test(e.textContent.trim())); el?.click(); return !!el })()`)
  if (await run.until('the Outbox opens', 20_000, openOutbox)) {
    await run.until('Asked in threads', 20_000, () => run.has('Asked in threads'))
    await run.page(`(() => { const row = [...document.querySelectorAll('[data-outbox-row], [role=option], li, button')].find((e) => /Delete 4 files|and send|Delete Old draft/.test(e.textContent) && e.getClientRects().length); (row?.querySelector?.('button') ?? row)?.click() })()`)
    const named = await run.until('the card names each file', 15_000, () => run.page<boolean>(`[...document.querySelectorAll('[data-summary-names] li')].length === 4`))
    run.check('the card names each file under the delete', named)
    run.check('and says what it deletes before the rows', await run.has('Deletes 4 files.'))
    run.check('and offers Approve everything automatically', await run.page<boolean>(`!!document.querySelector('[data-outbox-auto-offer]')`))
    await sleep(800)
    await run.shot('01-delete-card')
  } else run.note('the Outbox did not open in this window; the card is held by RequestCardLeaves.dom.test.tsx')

  // 5. His Undo of the batch.
  // His window says how many acts of the batch it drew: 21, the folder and the 20 moves.
  const undone = await run.call<{ result?: WorkResult } & Partial<WorkResult>>('work.outbox.undo', { id: journal[0]!.id, shown: (journal[0]!.ref as { batch: string[] }).batch.length })
  const after = undone.result ?? (undone as WorkResult)
  run.check('his Undo puts the 20 receipts back', receipts.every((n) => existsSync(join(general, n))), readdirSync(general).length.toString())
  run.check('and deletes nothing: the folder it made is left, and said on the row', existsSync(join(general, 'Receipts')) && /Receipts was left/.test(after.summary ?? ''), after.summary ?? '')
  run.note(`after the Undo the row reads: ${after.summary}`)
  run.check('and the delete and the send still wait, untouched', (await waiting()).length === 2 && drafts.every((d) => existsSync(join(general, d))))
} catch (err) {
  await run.finish(err)
}
await run.finish()
