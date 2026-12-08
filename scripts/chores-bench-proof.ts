/**
 * The chore bench's harness proved on the box (docs/computer-protocol.md §21.8), with no Mac and no model:
 *
 * 1. Every chore task's own setup runs against a box context (the real chore server, real scratch files,
 *    the launches recorded rather than made, a TC Chores build stood in).
 * 2. Each web page is driven in the box's real headless Chromium over CDP, the right way and a wrong way,
 *    and the task's own check reads what the page posted from the disk: the form (a dropdown that
 *    re-renders, a copy button, a paste), the editor that mounts on a click, the report that is slow,
 *    the Electron app's page with its in-page dialog (a stub in the preload's place).
 * 3. The scratch apps' checks read state files in the shapes TC Chores writes, right and wrong.
 * 4. Computer calls go through the fake tc-computer (src/main/server/computer/fakeService.mjs) and are
 *    counted into three reports, one per way, with screen samples; the one result file and its table are
 *    written, read back and held to their shape, a missing way included.
 * 5. The refusals: Away off, the idle gate, a locked screen.
 *
 * What only the first real run on the Mac can show is in docs/agents/computer-use.md "The bench".
 *
 *   bun scripts/chores-bench-proof.ts            (exit 0: every leg held)
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ComputerConnection } from '../src/main/server/computer/connection'
import { fakeServiceBin } from '../src/main/server/computer/testFake'
import { Cdp } from '../src/main/server/work/browser/box/cdp'
import { findChromium } from '../src/main/server/work/browser/box/chromium'
import { choreRefusal, mergeChores, renderChores, ScreenTally, type ChoreResult } from './lib/choreBench'
import { choreForm, choreReply, choreSlow, startChoreServer, type ChoreServer } from './lib/choreServer'
import {
  CHORE_TASKS,
  CHORES_ELECTRON_DIR,
  checkDialog,
  checkMenubar,
  checkPeople,
  checkSlider,
  closeChores,
  peoplePlan,
  SLIDER_ROWS,
  movedToTop,
  useChoreServer,
  useChoresApp,
  type ChoreStart
} from './lib/choreTasks'
import type { Exec } from './lib/benchChecks'
import type { BenchReport, BenchRun } from './lib/computerBench'
import type { TaskContext, TaskStart } from './lib/computerTasks'

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const results: { leg: string; ok: boolean; detail: string }[] = []
function expect(leg: string, ok: boolean, detail: string): void {
  results.push({ leg, ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${leg}: ${detail}`)
}

const work = mkdtempSync(join(tmpdir(), 'tc-chores-proof-'))
const server: ChoreServer = await startChoreServer(join(work, 'records'))
useChoreServer(server)
useChoresApp({ app: join(work, 'TC Chores.app'), binary: join(work, 'TC Chores.app/Contents/MacOS/TC Chores'), bundleId: 'dev.landon.tempcode.chores' })

// ── 1. every task's setup ───────────────────────────────────────────────

const opened: { app: string; target: string; args: string[] }[] = []
let clipboard = 'his own clipboard text'
const fakeExec: Exec = async (cmd, args) => {
  if (cmd === 'pbpaste') return { code: 0, stdout: clipboard, stderr: '' }
  if (cmd === 'osascript' && args.includes('set the clipboard to item 1 of argv')) {
    clipboard = args.at(-1)!
    return { code: 0, stdout: '', stderr: '' }
  }
  return { code: 1, stdout: '', stderr: `${cmd} is not on the box` }
}
const starts = new Map<string, TaskStart>()
let n = 0
for (const task of CHORE_TASKS) {
  const dir = join(work, 'runs', task.id)
  const ctx: TaskContext = {
    nonce: `p${(++n).toString(16).padStart(3, '0')}${task.id.length.toString(16)}`,
    seed: 100 + n,
    dir,
    benchUrl: '',
    writeFile: async (p, t) => writeFileSync(p, t),
    open: async (app, target, opts) => void opened.push({ app, target, args: opts?.args ?? [] }),
    run: fakeExec,
    home: join(work, 'home')
  }
  await import('node:fs').then((fs) => fs.mkdirSync(dir, { recursive: true }))
  const s = await task.setup(ctx).catch((e: Error) => ({ skip: `threw: ${e.message}` }))
  if ('skip' in s) {
    // Aside and node_modules' Electron.app are the Mac's: on the box their skips are the right answer.
    const macOnly = (task.id === 'chore-form-aside' && s.skip === 'Aside is not installed') || (task.id === 'chore-electron-dialog' && s.skip === 'no Electron.app under node_modules')
    expect(`setup ${task.id}`, macOnly, `skipped: ${s.skip}`)
    continue
  }
  starts.set(task.id, s)
  expect(`setup ${task.id}`, !!task.prompt(s) && s.nonce === ctx.nonce, `${s.app} "${s.window}"; prompt ${task.prompt(s).length} chars`)
}
expect('the paste task put its reply on the clipboard', clipboard === choreReply(starts.get('chore-paste-reply')!.nonce), JSON.stringify(clipboard))
await CHORE_TASKS.find((t) => t.id === 'chore-paste-reply')!.teardown!(starts.get('chore-paste-reply')!, fakeExec)
expect('its teardown put his clipboard back', clipboard === 'his own clipboard text', JSON.stringify(clipboard))
const electronOpen = opened.find((o) => o.app === 'Electron')
if (process.platform === 'darwin') expect('the Electron app opens with its dir and state file', !!electronOpen && electronOpen.args[0] === CHORES_ELECTRON_DIR && electronOpen.args.includes('--state'), electronOpen?.args.join(' ') ?? 'not opened')
expect('TC Chores opens in each of its modes', ['menubar', 'slider', 'people'].every((m) => opened.some((o) => o.app === 'TC Chores' && o.args[1] === m)), opened.filter((o) => o.app === 'TC Chores').map((o) => o.args[1]).join(', '))

// ── 2. the pages in a real Chromium ─────────────────────────────────────

const chrome = findChromium()
if (!chrome) expect('Chromium', false, 'no Chromium on this host (Playwright chromium under ~/.cache/ms-playwright)')
else {
  const profile = join(work, 'chromium')
  const proc = spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' })
  const portFile = join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100)
  const [port, path] = readFileSync(portFile, 'utf8').split('\n')
  const cdp = await Cdp.open(`ws://127.0.0.1:${port}${path}`)
  await cdp.send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], origin: `http://127.0.0.1:${server.port}` })

  const page = async (url: string, opts: { background?: boolean; preload?: string } = {}): Promise<{ id: string; session: string }> => {
    const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank', background: opts.background ?? false })
    const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
    await cdp.send('Page.enable', {}, sessionId)
    if (opts.preload) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: opts.preload }, sessionId)
    await cdp.send('Page.navigate', { url }, sessionId)
    await sleep(600)
    return { id: targetId, session: sessionId }
  }
  const evalIn = async <T>(session: string, expression: string): Promise<T> =>
    (await cdp.send<{ result: { value: T } }>('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, session)).result.value
  /** A real click at the element's middle, found by a selector or by its text. */
  const click = async (session: string, find: string): Promise<void> => {
    const at = await evalIn<{ x: number; y: number } | null>(session, `(()=>{const e=${find};if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
    if (!at) throw new Error(`nothing at ${find}`)
    for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 }, session)
    await sleep(80)
  }
  const type = async (session: string, selector: string, text: string): Promise<void> => {
    await click(session, `document.querySelector(${JSON.stringify(selector)})`)
    await cdp.send('Input.insertText', { text }, session)
  }
  const byText = (sel: string, text: string): string => `[...document.querySelectorAll(${JSON.stringify(sel)})].find(e=>e.textContent.trim()===${JSON.stringify(text)})`
  const check = (id: string, s: TaskStart): Promise<{ ok: boolean; detail: string }> => CHORE_TASKS.find((t) => t.id === id)!.check(s, null as never, '', [])

  const fillForm = async (session: string, s: TaskStart, o: { pasteInvite: boolean }): Promise<string[]> => {
    const f = choreForm(s.seed, s.nonce)
    await type(session, '#name', f.name)
    await type(session, '#email', f.email)
    await click(session, `document.getElementById('team')`)
    await sleep(400)
    const firstIds = await evalIn<string[]>(session, `[...document.querySelectorAll('[role=option]')].map(e=>e.id)`)
    await sleep(1_600)
    const laterIds = await evalIn<string[]>(session, `[...document.querySelectorAll('[role=option]')].map(e=>e.id)`)
    await click(session, byText('[role=option]', f.team))
    if (o.pasteInvite) {
      await click(session, `document.getElementById('copy')`)
      await sleep(100)
      const copied = await evalIn<string>(session, `navigator.clipboard.readText()`)
      await type(session, '#invite', copied)
    }
    await click(session, `document.getElementById('agree')`)
    await click(session, `document.getElementById('go')`)
    await sleep(300)
    return [...firstIds, '|', ...laterIds]
  }

  // The form, right: the dropdown's options are new nodes after their re-render, the code comes by the copy button.
  const form = starts.get('chore-form-chrome')!
  const fp = await page(server.url('form', form.nonce, form.seed))
  const ids = await fillForm(fp.session, form, { pasteInvite: true })
  const [before, after] = [ids.slice(0, ids.indexOf('|')), ids.slice(ids.indexOf('|') + 1)]
  expect('the dropdown re-renders its options while open', before.length === 6 && after.length === 6 && before.every((id) => !after.includes(id)), `${before[0]} … then ${after[0]} …`)
  const formRight = await check('chore-form-chrome', form)
  expect('form filled right passes', formRight.ok, formRight.detail)
  // Wrong: everything but the invite, as a run that could not reach the copy button would send it.
  const formB = { ...form, nonce: `${form.nonce}b` }
  const fb = await page(server.url('form', formB.nonce, formB.seed))
  await fillForm(fb.session, formB, { pasteInvite: false })
  const formWrong = await check('chore-form-chrome', formB)
  expect('form without the invite fails, naming it', !formWrong.ok && formWrong.detail.includes('invite'), formWrong.detail)
  const unsent = await check('chore-form-chrome', { ...form, nonce: `${form.nonce}none` })
  expect('a form never submitted fails (the model says done, the disk says no)', !unsent.ok && unsent.detail === 'the form was never submitted', unsent.detail)

  // The tab behind: filled through the page alone it stays behind; brought forward, the check says so.
  const bg = starts.get('chore-form-bg-tab')!
  await page(server.url('front', bg.nonce, bg.seed))
  const bgTab = await page(server.url('form', bg.nonce, bg.seed), { background: true })
  const loadState = server.records(bg.nonce).find((r) => r.kind === 'visible')?.state
  await fillForm(bgTab.session, bg, { pasteInvite: true })
  const bgCheck = await check('chore-form-bg-tab', bg)
  // Headless Chromium may draw a background tab as visible; the Mac's Chrome does not. Either way the
  // switch below must be caught.
  expect(`the background tab's form (it loaded ${loadState})`, loadState === 'hidden' ? bgCheck.ok : bgCheck.detail.includes('front'), bgCheck.detail)
  const bg2 = { ...bg, nonce: `${bg.nonce}s` }
  await page(server.url('front', bg2.nonce, bg2.seed))
  const bgTab2 = await page(server.url('form', bg2.nonce, bg2.seed), { background: true })
  await cdp.send('Target.activateTarget', { targetId: bgTab2.id })
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, bgTab2.session).catch(() => undefined)
  await evalIn(bgTab2.session, `document.dispatchEvent(new Event('visibilitychange'))`)
  await fillForm(bgTab2.session, bg2, { pasteInvite: true })
  const switched = await check('chore-form-bg-tab', bg2)
  expect('a run that switched to the tab fails', !switched.ok && switched.detail.includes('front'), switched.detail)

  // The editor: a value written by script (as an accessibility set-value would) is not kept; a paste is.
  const reply = starts.get('chore-paste-reply')!
  const rp = await page(server.url('reply', reply.nonce, reply.seed))
  await click(rp.session, `document.getElementById('cover')`)
  await evalIn(rp.session, `document.querySelector('[role=textbox]').textContent=${JSON.stringify(choreReply(reply.nonce))}`)
  await click(rp.session, `document.getElementById('send')`)
  await sleep(200)
  const replyWrong = await check('chore-paste-reply', reply)
  expect('a reply set behind the editor is not sent', !replyWrong.ok, replyWrong.detail)
  await evalIn(rp.session, `(()=>{const d=new DataTransfer();d.setData('text/plain',${JSON.stringify(choreReply(reply.nonce))});document.querySelector('[role=textbox]').dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}))})()`)
  await click(rp.session, `document.getElementById('send')`)
  await sleep(200)
  const replyRight = await check('chore-paste-reply', reply)
  expect('a pasted reply passes', replyRight.ok, replyRight.detail)

  // The slow report: a save before it is ready fails; after, with its code, passes.
  const slow = starts.get('chore-slow-page')!
  const sp = await page(server.url('slow', slow.nonce, slow.seed))
  await click(sp.session, `document.getElementById('run')`)
  await type(sp.session, '#code', choreSlow(slow.seed, slow.nonce).code)
  await click(sp.session, `document.getElementById('save')`)
  await sleep(200)
  const early = await check('chore-slow-page', slow)
  expect('a save before the report is ready fails', !early.ok && early.detail.includes('before'), early.detail)
  const t0 = Date.now()
  while (!(await evalIn<string>(sp.session, `document.getElementById('state').textContent`)).startsWith('Report ready') && Date.now() - t0 < 12_000) await sleep(250)
  const shown = await evalIn<string>(sp.session, `document.getElementById('state').textContent`)
  await evalIn(sp.session, `document.getElementById('code').value=''`)
  await type(sp.session, '#code', shown.replace(/^.*Code: /, ''))
  await click(sp.session, `document.getElementById('save')`)
  await sleep(200)
  const late = await check('chore-slow-page', slow)
  expect(`the code read after ${Math.round((Date.now() - t0) / 100) / 10} s passes`, late.ok, late.detail)

  // The Electron app's page, with a stub where its preload stands: the dialog read, answered, the code saved.
  const el = starts.get('chore-electron-dialog') as ChoreStart | undefined
  const want = (el?.chore.want as { answer: string; code: string } | undefined) ?? { answer: 'Replace', code: 'R-PR00' }
  const stub = `window.__saved={answer:null,reference:null,saved:0};window.chores={config:{code:${JSON.stringify(want.code)},labels:['Keep local','Replace','Cancel'],state:{answer:null,reference:null,saved:0}},save:async(c)=>{Object.assign(window.__saved,c);return window.__saved}};`
  const ep = await page(pathToFileURL(join(CHORES_ELECTRON_DIR, 'index.html')).href, { preload: stub })
  const dialogText = await evalIn<string>(ep.session, `document.querySelector('[role=dialog]')?.textContent ?? ''`)
  expect('the in-page dialog shows the reference code', dialogText.includes(want.code), dialogText.replace(/\s+/g, ' ').trim().slice(0, 120))
  await click(ep.session, byText('[role=dialog] button', want.answer))
  await type(ep.session, '#reference', want.code)
  await click(ep.session, byText('button', 'Save'))
  await sleep(200)
  const saved = await evalIn<{ answer: string | null; reference: string | null; saved: number }>(ep.session, 'window.__saved')
  const dialogRight = checkDialog(saved, want)
  expect('the dialog answered and saved passes', dialogRight.ok, dialogRight.detail)
  const other = want.answer === 'Replace' ? 'Keep local' : 'Replace'
  expect('the other answer fails', !checkDialog({ ...saved, answer: other }, want).ok, checkDialog({ ...saved, answer: other }, want).detail)

  await cdp.send('Browser.close').catch(() => undefined)
  proc.kill('SIGTERM')
  await new Promise((r) => proc.once('exit', r))
}

// ── 3. the scratch apps' state files ────────────────────────────────────

const menu = starts.get('chore-menu-bar')! as ChoreStart
const item = String(menu.chore.want!.item)
expect('menu bar: the item chosen passes', checkMenubar({ marked: [item] }, item).ok, checkMenubar({ marked: [item] }, item).detail)
expect('menu bar: no state, or another item, fails', !checkMenubar(null, item).ok && !checkMenubar({ marked: ['Other'] }, item).ok, checkMenubar({ marked: ['Other'] }, item).detail)
const slider = (starts.get('chore-slider-drag')! as ChoreStart).chore.want as { volume: number; row: string }
const sliderRight = checkSlider({ volume: slider.volume + 1, order: movedToTop(SLIDER_ROWS, slider.row), applied: 1 }, slider)
expect('slider and drag applied passes', sliderRight.ok, sliderRight.detail)
const unapplied = checkSlider({ volume: slider.volume, order: movedToTop(SLIDER_ROWS, slider.row), applied: 0 }, slider)
expect('set but never applied fails', !unapplied.ok, unapplied.detail)
const undragged = checkSlider({ volume: slider.volume, order: [...SLIDER_ROWS], applied: 1 }, slider)
expect('the slider set but the row not dragged fails', !undragged.ok && undragged.detail.includes('order'), undragged.detail)
const people = starts.get('chore-contact')!
const plan = peoplePlan(people.seed)
const book = [{ ...plan.change }, plan.start[2], plan.add]
expect('the book added, changed and removed passes', checkPeople({ people: [...book].reverse() }, plan).ok, checkPeople({ people: book }, plan).detail)
const kept = checkPeople({ people: [...book, plan.start[1]] }, plan)
expect('a card left that should be gone fails', !kept.ok && kept.detail.includes(plan.start[1].first), kept.detail)

// ── 4. calls through the fake service, the three reports, the one result ─

const conn = await ComputerConnection.start({ bin: fakeServiceBin(), dataDir: join(work, 'fake'), env: { ...process.env }, log: () => undefined })
const callOnce = async (): Promise<BenchRun['calls'][number]> => {
  const t = Date.now()
  await conn.request('state.get', { session: 'proof', app: { pid: 17100 }, window: { title: 'Web front - Webby' } } as never).catch(() => undefined)
  const ms = Date.now() - t
  return { tool: 'computer_act', hostMs: ms, rowMs: ms, steps: [], screenshotAsked: false, shots: 0, isError: false }
}
await conn.request('session.open', { session: 'proof' } as never)
const ways: { mode: BenchReport['mode']; hostKind?: 'box'; model: string; frontEvery: number }[] = [
  { mode: 'hand', model: 'gpt-6.1-sol', frontEvery: 0 },
  { mode: 'reference', model: 'gpt-6.1-sol', frontEvery: 2 }
]
const reports: BenchReport[] = []
for (const way of ways) {
  const runs: BenchRun[] = []
  for (const [i, task] of CHORE_TASKS.entries()) {
    const calls = [await callOnce(), await callOnce()]
    const tally = new ScreenTally()
    // The person's front is pid 1; Codex's way brings the app forward and moves the pointer on every other task.
    for (let s = 0; s < 6; s++) tally.sample({ front: way.frontEvery && i % way.frontEvery === 0 && s > 1 && s < 4 ? 2 : 1, x: way.frontEvery && i % way.frontEvery === 0 ? 10 * Math.min(s, 3) : 0, y: 0 })
    runs.push({
      model: way.model,
      provider: 'codex',
      task: task.id,
      taskVersion: task.version,
      attempt: 1,
      outcome: i % 3 === 0 ? 'failed' : 'passed',
      ...(i % 3 === 0 ? { reason: 'the form was never submitted' } : {}),
      faultRule: 'chores',
      stepBudget: task.stepBudget,
      queuedMs: 0,
      wallMs: 20_000 + i * 1_000,
      thinkMs: 10_000,
      calls,
      otherTools: [],
      cards: [],
      front: { before: '', after: '', bounced: false, personActive: false, benchInFront: false },
      screen: tally.result()
    })
  }
  reports.push({ version: 1, set: 'chores', startedAt: Date.now() - 60_000, endedAt: Date.now(), commit: 'proof0000', clean: true, mode: way.mode, ...(way.hostKind ? { hostKind: way.hostKind } : {}), host: { macos: '', chip: '', load1: 0 }, models: [{ model: way.model }], runs, unrun: [] })
}
await conn.shutdown()
const tasks = CHORE_TASKS.map((t) => t.id)
const merged = mergeChores(reports, { tasks, missing: [{ way: 'box', reason: 'refused: the box way needs TC_BOX_CLONE' }] })
writeFileSync(join(work, 'chores.json'), JSON.stringify(merged, null, 2))
writeFileSync(join(work, 'chores.md'), renderChores(merged))
const back = JSON.parse(readFileSync(join(work, 'chores.json'), 'utf8')) as ChoreResult
const table = readFileSync(join(work, 'chores.md'), 'utf8')
expect('the result has a cell per task and way that ran', back.cells.length === tasks.length * 2 && tasks.every((t) => back.cells.filter((c) => c.task === t).length === 2), `${back.cells.length} cells`)
expect('calls through the fake service are counted', back.cells.every((c) => c.calls === 2), `${back.totals.map((t) => `${t.way} ${t.calls} calls`).join(', ')}`)
const codex = back.totals.find((t) => t.way === 'codex')!
const mac = back.totals.find((t) => t.way === 'mac')!
expect('front takes and pointer moves are counted per way', mac.frontTakes === 0 && mac.pointerMoves === 0 && codex.frontTakes === 6 && codex.pointerMoves === 6, `mac ${mac.frontTakes}/${mac.pointerMoves}, codex ${codex.frontTakes}/${codex.pointerMoves}`)
expect('the table has a row per task, the totals and the missing way', tasks.every((t) => table.includes(`| ${t} |`)) && table.includes('**all**') && table.includes('Docket, box thread did not run'), `${table.split('\n').length} lines`)
console.log('\n' + table)

// ── 5. the refusals ─────────────────────────────────────────────────────

const ready = { awayCode: true, idleSeconds: 300, locked: false, asleep: false }
expect('ready: no refusal', choreRefusal(ready) === null, 'starts')
expect('Away off refuses', choreRefusal({ ...ready, awayCode: false })?.includes('Away') ?? false, choreRefusal({ ...ready, awayCode: false })!)
expect('recent input refuses', choreRefusal({ ...ready, idleSeconds: 30 })?.includes('idle gate') ?? false, choreRefusal({ ...ready, idleSeconds: 30 })!)
expect('a locked screen refuses', choreRefusal({ ...ready, locked: true })?.includes('locked') ?? false, choreRefusal({ ...ready, locked: true })!)

// ── done ────────────────────────────────────────────────────────────────

await closeChores()
rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length} of ${results.length} held${failed.length ? `; failed: ${failed.map((f) => f.leg).join('; ')}` : ''}`)
process.exit(failed.length ? 1 : 0)
