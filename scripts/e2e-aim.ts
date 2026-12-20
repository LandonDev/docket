/**
 * Capture's sheet, end to end on the box (docs/agents/capture.md "Proving it"):
 *
 *   bun scripts/e2e-aim.ts [--out <dir>] [--keep]
 *
 * Two isolated instances of this tree's build (scripts/journeys/lib/shape.ts
 * `Pair`: a window, "win", and a second paired host, "box"; each its own
 * data, vault and home, no hub or push keys, a dummy model). The window's
 * instance runs the stand-in engine (scripts/aim-standin.ts), which plays a
 * recorded aim. The script starts the aim through the instance's own door
 * over CDP, writes a note in the sheet, sends to a thread on the second
 * host, and reads the message, its files and the draft back from the two
 * computers' own folders. Then it sends once more with the second host
 * stopped, to see the failure come back. Pictures of the sheet go to --out.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { CAPTURE_FACTS_MARKER, SECURE_WHAT } from '../src/shared/aim'
import { Pair } from './journeys/lib/shape'
import { rowsAt } from './journeys/lib/thread'
import { Window } from './journeys/lib/window'

const { values } = parseArgs({ options: { out: { type: 'string' }, keep: { type: 'boolean' } } })
const repo = resolve(import.meta.dirname, '..')
const root = mkdtempSync(join(tmpdir(), 'aim-proof-'))
const out = resolve(values.out ?? join(root, 'evidence'))
mkdirSync(out, { recursive: true })

const checks: { name: string; ok: boolean; detail?: string }[] = []
const check = (name: string, ok: boolean, detail?: string): void => {
  checks.push({ name, ok, ...(detail ? { detail } : {}) })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`)
}

const NOTE_ONE = 'Make this the one filled button.'
const NOTE_TWO = 'The dots clip at the right edge.'
const TITLE = 'Harbor timetable'

type Row = { seq: number; payload: string }
type UserText = { type: string; text?: string; attachments?: { kind: string; path: string; name: string; textPath?: string }[]; by?: { kind: string } }

const pair = new Pair(repo, root)
let failed: unknown = null
try {
  const log = join(root, 'engine-heard.log')
  const workspace = await pair.open(false, 'Harbor', { fake: true, work: false, aim: { engine: join(repo, 'scripts/aim-standin.ts'), log } })
  const { win, box, page } = pair

  // A scratch thread on the second host, in the scratch project the pair made there.
  const projects = await pair.rpc<{ id: string; workspaceId: string }[]>(box, 'project.list')
  const project = projects.find((p) => p.workspaceId === workspace.id) ?? projects[0]
  const thread = await pair.rpc<{ id: string }>(box, 'session.create', { threadType: 'chat', agentType: 'implementer', title: TITLE, ...(project ? { projectId: project.id } : { workspaceId: workspace.id }) })
  check('a scratch thread exists on the second host', !!thread.id)

  // The window puts it in front, so Capture proposes it; the launch mirror holds it once the window has listed it.
  await page.until('the window to know the thread', 30_000, () => page.eval(`!!window.__docket.sessionStore.metaOf(${JSON.stringify(thread.id)})`))
  await page.eval(`window.__docket.open(${JSON.stringify(thread.id)})`)

  // The engine came up with the arguments Docket gives it, and was told Docket's own pids.
  await page.until('the engine to hear its pids', 30_000, () => existsSync(log) && readFileSync(log, 'utf8').includes('"type":"pids"'))
  const args = readFileSync(log, 'utf8').split('\n')[0] ?? ''
  check('the engine is started deaf to the double ⌘ in a copy that is not the installed app', args.includes('--no-watch'), args)
  check('the engine writes its pictures under the draft store', args.includes(join(win.data, 'captures', 'incoming')))

  // The aim, through the instance's own door.
  check('the door answers that an aim began', (await page.eval<boolean>('window.api.appshots.aim()')) === true)
  const sheet = await Window.attach(win.debug!, pair.abort.signal, (url) => /\/aim\.html\?scheme=/.test(url), 344, 400, 30_000)
  pair.later(async () => sheet.close())
  const rows = (): Promise<string[]> => sheet.eval(`[...document.querySelectorAll('[data-mark]')].map((li) => li.querySelector('p')?.textContent ?? '')`)
  await sheet.until('the recorded marks, after one was removed', 20_000, async () => (await rows()).length === 2 && (await rows())[1] === 'A password field')
  check('the sheet lists what was under each mark', JSON.stringify(await rows()) === JSON.stringify(['Button "Book a mooring"', 'A password field']), JSON.stringify(await rows()))
  await sheet.until('the destination Docket proposes', 20_000, () => sheet.eval(`document.querySelector('[aria-label="Send to"]')?.textContent?.includes(${JSON.stringify(TITLE)})`))
  check('it proposes the thread the window has in front', true)
  check('nothing was sent before his Send', (await rowsAt<Row>(box.data, 'SELECT seq, payload FROM events WHERE session_id = ?', thread.id)).every((r) => !r.payload.includes('user-text')))
  check('the engine was told where the sheet is', /"type":"panel","frame":\{/.test(readFileSync(log, 'utf8')))

  // His words: the newest mark's note has the caret; the first is a click away.
  await sheet.typeKeys(NOTE_TWO)
  await sheet.clickOn('textarea[aria-label="Note for mark 1"]')
  await sheet.typeKeys(NOTE_ONE)
  await sheet.shot(join(out, 'sheet-dark.png'))
  await sheet.eval(`document.documentElement.classList.add('theme-light')`)
  await sheet.shot(join(out, 'sheet-light.png'))
  await sheet.eval(`document.documentElement.classList.remove('theme-light')`)
  await sheet.clickOn('[aria-label="Send to"]')
  await sheet.until('the destination list', 10_000, () => sheet.eval(`!!document.querySelector('[role="listbox"]')`))
  await new Promise((done) => setTimeout(done, 300))
  await sheet.shot(join(out, 'sheet-list-dark.png'))
  await sheet.key('Escape')
  await sheet.clickOn('textarea[aria-label="Note for mark 1"]')

  // Return sends.
  await sheet.key('Enter')
  let sent: UserText | undefined
  await page.until('his message in the thread on the second host', 45_000, async () => {
    const events = await rowsAt<Row>(box.data, 'SELECT seq, payload FROM events WHERE session_id = ? ORDER BY seq', thread.id)
    sent = events.map((r) => JSON.parse(r.payload) as UserText).find((e) => e.type === 'user-text')
    return !!sent
  })
  check('his message is one line per mark, numbered', sent!.text === `1. ${NOTE_ONE}\n2. ${NOTE_TWO}`, JSON.stringify(sent!.text))
  check('the host stamped it as the owner’s', sent!.by?.kind === 'key' || sent!.by?.kind === 'owner', JSON.stringify(sent!.by))
  const shot = sent!.attachments?.find((a) => a.kind === 'appshot')
  check('it carries one appshot: the marked picture and the facts', !!shot && !!shot.textPath && existsSync(shot.path) && existsSync(shot.textPath))
  check('the files landed in the thread’s folder on the second host', !!shot && shot.path.startsWith(box.work) && shot.path.includes(`/.temp-code/attachments/${thread.id}/`), shot?.path.replace(root, '<root>'))
  const facts = shot?.textPath ? readFileSync(shot.textPath, 'utf8') : ''
  check('the facts file starts with the marker and lists both marks', facts.startsWith(CAPTURE_FACTS_MARKER) && facts.includes('| 1 | button "Book a mooring" |') && facts.includes(`| 2 | ${SECURE_WHAT} |`))
  check('the facts hold nothing of the password field but that it is one', !/AXSecureTextField|hunter|"name": "[^B]/.test(facts.split('"n": 2')[1] ?? ''))
  check('a crop of each small mark rode as a plain image', (sent!.attachments ?? []).filter((a) => a.kind === 'image').length === 2)

  // This computer's pictures are gone; the record stays with where it went.
  const captures = join(win.data, 'captures')
  let draft = ''
  await page.until('the draft’s pictures to be deleted', 20_000, () => {
    draft = readdirSync(captures).find((n) => n !== 'incoming') ?? ''
    return !!draft && readdirSync(join(captures, draft)).join(',') === 'draft.json'
  })
  const record = JSON.parse(readFileSync(join(captures, draft, 'draft.json'), 'utf8')) as { sent?: { environmentId: string; sessionId: string }; picture?: unknown }
  check('the draft keeps where it went and no picture', record.sent?.sessionId === thread.id && record.sent.environmentId === box.host && record.picture === undefined)
  check('the draft folder is private', (statSync(join(captures, draft)).mode & 0o777) === 0o700 && (statSync(join(captures, draft, 'draft.json')).mode & 0o777) === 0o600)
  check('nothing is left in incoming', readdirSync(join(captures, 'incoming')).length === 0)

  // The dummy model was handed the facts in the prompt, under his words.
  await page.until('the thread’s turn to reach the dummy model', 45_000, () => pair.fakeMessages > 0)
  check('the thread’s turn ran', pair.fakeMessages > 0)

  // Nothing of the capture is in this computer's log beyond an id and a count.
  const winLog = readFileSync(win.log, 'utf8')
  const aimLines = winLog.split('\n').filter((l) => l.includes('[aim]'))
  check('the log says an id and a count', aimLines.some((l) => /\[aim\] sent \S+ marks=2$/.test(l)), aimLines.join(' | '))
  check('the log holds no note, name or path of the capture', ![NOTE_ONE, NOTE_TWO, 'Book a mooring', join(captures, draft)].some((word) => winLog.includes(word)))

  // Once more with the second host stopped: the send fails, the sheet comes back with the reason and his words.
  await pair.halt(box)
  await page.eval('window.api.appshots.aim()')
  await sheet.until('the marks of a second aim', 20_000, async () => (await rows()).length === 2)
  await sheet.typeKeys('This one cannot go.')
  await sheet.key('Enter')
  await sheet.until('the reason on the sheet', 60_000, () => sheet.eval(`document.querySelector('[role="alert"]')?.textContent?.startsWith('Not sent.')`))
  const why = await sheet.eval<string>(`document.querySelector('[role="alert"]').textContent`)
  check('a failed send says why, the computer named', /^Not sent\. .+\.$/.test(why), why)
  check('his words are back in their row', (await sheet.eval<string>(`document.querySelector('textarea[aria-label="Note for mark 2"]').value`)) === 'This one cannot go.')
  await sheet.shot(join(out, 'sheet-failed-dark.png'))
  const kept = readdirSync(captures).filter((n) => n !== 'incoming' && n !== draft)
  check('the unsent draft keeps its picture on this computer', kept.length === 1 && readdirSync(join(captures, kept[0]!)).includes('picture.jpg'))
  await sheet.key('Escape')
} catch (error) {
  failed = error
  console.error(error)
} finally {
  const cleanup = await pair.stop()
  if (cleanup.remainingPids.length || cleanup.errors.length) console.error('cleanup:', JSON.stringify(cleanup))
  if (!values.keep) rmSync(root, { recursive: true, force: true })
}
const bad = checks.filter((c) => !c.ok)
console.log(`\n${checks.length - bad.length}/${checks.length} checks passed${failed ? ', and the run stopped early' : ''}. Pictures: ${out}`)
process.exit(bad.length || failed ? 1 : 0)
