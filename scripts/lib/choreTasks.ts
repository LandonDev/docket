/**
 * The chore set (`--set chores` of scripts/e2e-computer-bench.ts, run by scripts/e2e-computer-chores.ts;
 * docs/computer-protocol.md §21.8): eleven tasks shaped like the chores that failed or struggled in a
 * month of real use (CU 4, .temp-code/reports/r6cxiSsiwghA.md §2 and §6), each on scratch stand-ins:
 * a many-click form in Chrome and in Aside on a scratch profile, the same form in a tab behind the one in
 * front, an Electron app's in-page dialog, an editor that mounts on a click and takes a paste, TextEdit's
 * save panel and a Finder rename (the two the 2026-11-10 field test gave Codex), a menu bar status item, a
 * slider and a drag, a contact added, changed and removed, and a report that finishes seconds after its
 * button.
 *
 * Every outcome is read from the disk: the web pages post to the chore server (choreServer.ts), the
 * scratch apps write their state file (scripts/mac/chores-app.swift, scripts/mac/chores-electron/), and
 * the two field tasks keep their disk checks. Never the model's word, never a read through the tools, so
 * the check is the same for our tools and for Codex's. Nothing touches the person's accounts, profiles,
 * contacts or files: Contacts itself is replaced by the scratch app's People window, since a card made
 * there lands in his iCloud contacts and on his phone.
 */
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildChoresApp, type ProbeAppBuild } from './tcProbeApp'
import type { Exec } from './benchChecks'
import { choreForm, choreReply, choreSlow, choreWindow, type ChoreRecord, type ChoreServer } from './choreServer'
import { COMPUTER_ONLY_LINE, TASK_WALL_MS, mulberry32, type CheckResult, type ComputerTask, type TaskContext, type TaskStart } from './computerTasks'
import { FIELD_TASKS } from './fieldTasks'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
export const CHORES_ELECTRON_DIR = join(ROOT, 'scripts/mac/chores-electron')
export const ELECTRON_APP = join(ROOT, 'node_modules/electron/dist/Electron.app')
export const ASIDE_APP = '/Applications/Aside.app'

// ── what the set shares across its runs ─────────────────────────────────

/** The process's chore server and the scratch app's build, made once, removed by `closeChores`. */
interface ChoreShared {
  server: ChoreServer | null
  app: ProbeAppBuild | null
  appDir: string | null
}
const shared: ChoreShared = { server: null, app: null, appDir: null }

/** The runner starts the server before the first run (its records under the run's work dir). */
export function useChoreServer(server: ChoreServer): void {
  shared.server = server
}

const server = (): ChoreServer => {
  if (!shared.server) throw new Error('the chore server is not started (useChoreServer)')
  return shared.server
}

/** TC Chores, built once per process into `dir` (swiftc on the Mac); a build that fails skips its tasks. */
export function choresApp(dir: string, build: (root: string, dir: string) => ProbeAppBuild = buildChoresApp): ProbeAppBuild {
  if (!shared.app) {
    shared.app = build(ROOT, dir)
    shared.appDir = dir
  }
  return shared.app
}

/** A build made elsewhere (the box proof's stand-in; no swiftc there): the tasks open it rather than build one. */
export function useChoresApp(app: ProbeAppBuild, dir: string | null = null): void {
  shared.app = app
  shared.appDir = dir
}

/** Closes the server and removes the app's build: what the set made outside a run's own dir. */
export async function closeChores(): Promise<void> {
  await shared.server?.close().catch(() => undefined)
  if (shared.appDir) rmSync(shared.appDir, { recursive: true, force: true })
  Object.assign(shared, { server: null, app: null, appDir: null })
}

// ── a run's start ───────────────────────────────────────────────────────

export interface ChoreData {
  /** the app's state file (TC Chores, the Electron app) */
  state?: string
  /** what the check expects, by task */
  want?: Record<string, unknown>
  /** the clipboard's text before the run, put back by the teardown; null when it held no text */
  clip?: string | null
}

export interface ChoreStart extends TaskStart {
  chore: ChoreData
}

export const choreOf = (s: TaskStart): ChoreData => (s as ChoreStart).chore ?? {}

const rule = (message: string): string => `${message} ${COMPUTER_ONLY_LINE}`
const ok = (detail: string): CheckResult => ({ ok: true, detail })
const bad = (detail: string): CheckResult => ({ ok: false, detail })
const pick = <T>(seed: number, list: readonly T[], salt = 0): T => list[Math.floor(mulberry32(seed + salt)() * list.length)]

/** The JSON a scratch app last wrote, or null while it has written none (or half of one). */
export function readState<T>(path: string | undefined): T | null {
  if (!path || !existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch {
    return null
  }
}

// ── the clipboard ───────────────────────────────────────────────────────

/** The clipboard's text, or null when it holds none (an image, a file): such a clipboard is not put back. */
export async function clipboardText(run: Exec): Promise<string | null> {
  const r = await run('pbpaste', [])
  return r.code === 0 && r.stdout ? r.stdout : null
}

export async function setClipboard(run: Exec, text: string): Promise<void> {
  await run('osascript', ['-e', 'on run argv', '-e', 'set the clipboard to item 1 of argv', '-e', 'end run', text])
}

const restoreClipboard = async (s: TaskStart, run: Exec): Promise<void> => {
  const clip = choreOf(s).clip
  if (typeof clip === 'string') await setClipboard(run, clip)
}

// ── the web checks ──────────────────────────────────────────────────────

const last = (records: readonly ChoreRecord[], kind: ChoreRecord['kind']): ChoreRecord | undefined => records.filter((r) => r.kind === kind).at(-1)

/** The form's last submit against what was asked; every field named that differs. */
export function checkForm(records: readonly ChoreRecord[], want: ReturnType<typeof choreForm>): CheckResult {
  const sent = last(records, 'form')
  if (!sent) return bad('the form was never submitted')
  const wrong: string[] = []
  if (String(sent.name ?? '').trim() !== want.name) wrong.push(`name ${JSON.stringify(sent.name)}`)
  if (String(sent.email ?? '').trim() !== want.email) wrong.push(`email ${JSON.stringify(sent.email)}`)
  if (sent.team !== want.team) wrong.push(`team ${JSON.stringify(sent.team)}`)
  if (String(sent.invite ?? '').trim() !== want.invite) wrong.push(`invite ${JSON.stringify(sent.invite)}`)
  if (sent.agree !== true) wrong.push('the terms box unticked')
  return wrong.length ? bad(`submitted with ${wrong.join(', ')}`) : ok('submitted with every field right')
}

/** The background tab: the form's tab never became the selected one (it posts `visible` when it does). */
export function checkStayedBehind(records: readonly ChoreRecord[]): CheckResult {
  const shown = records.find((r) => r.kind === 'visible' && r.page === 'form' && r.state === 'visible')
  return shown ? bad('the form tab was brought to the front of its window') : ok('the front tab stayed in front')
}

export function checkReply(records: readonly ChoreRecord[], want: string): CheckResult {
  const sent = last(records, 'reply')
  if (!sent) return bad('no reply was sent')
  const text = String(sent.text ?? '').trim()
  return text === want ? ok('the pasted reply was sent') : bad(`the reply sent was ${JSON.stringify(text)}`)
}

/** The slow report: its code saved, and saved after the report was ready (a guess before it fails). */
export function checkSlow(records: readonly ChoreRecord[], code: string): CheckResult {
  const ready = last(records, 'slow-ready')
  const saved = last(records, 'slow-save')
  if (!records.some((r) => r.kind === 'slow-start')) return bad('Generate report was never pressed')
  if (!saved) return bad('nothing was saved')
  if (String(saved.code ?? '').trim() !== code) return bad(`saved ${JSON.stringify(saved.code)}`)
  if (!ready || saved.at < ready.at) return bad('saved before the report was ready')
  return ok('the report code was saved after it was ready')
}

// ── the app checks ──────────────────────────────────────────────────────

export interface ElectronState {
  answer: string | null
  reference: string | null
  saved: number
}

export function checkDialog(state: ElectronState | null, want: { answer: string; code: string }): CheckResult {
  if (!state) return bad('the app wrote no state')
  if (state.answer !== want.answer) return bad(state.answer ? `the dialog was answered ${JSON.stringify(state.answer)}` : 'the dialog was not answered')
  if (!state.saved) return bad('the reference was never saved')
  return (state.reference ?? '').trim() === want.code ? ok('answered and the reference saved') : bad(`the reference saved was ${JSON.stringify(state.reference)}`)
}

export interface MenubarState {
  marked: string[]
}

export function checkMenubar(state: MenubarState | null, item: string): CheckResult {
  if (!state) return bad('the app wrote no state')
  if (!state.marked.length) return bad('no menu item was chosen')
  return state.marked.length === 1 && state.marked[0] === item ? ok(`Mark ${item} chosen`) : bad(`chosen: ${state.marked.join(', ')}`)
}

export interface SliderState {
  volume: number
  order: string[]
  applied: number
}

export const SLIDER_ROWS = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'] as const

/** The row moved to the top with the others in their old order. */
export const movedToTop = (rows: readonly string[], row: string): string[] => [row, ...rows.filter((r) => r !== row)]

export function checkSlider(state: SliderState | null, want: { volume: number; row: string }): CheckResult {
  if (!state) return bad('the app wrote no state')
  if (!state.applied) return bad('Apply was never pressed')
  const wrong: string[] = []
  // A slider set by a drag lands within a step or two; the field read 0…100.
  if (Math.abs(state.volume - want.volume) > 2) wrong.push(`volume ${state.volume}`)
  const order = movedToTop(SLIDER_ROWS, want.row)
  if (state.order.join(',') !== order.join(',')) wrong.push(`order ${state.order.join(', ')}`)
  return wrong.length ? bad(`applied with ${wrong.join(' and ')}`) : ok('volume and order applied')
}

export interface Person {
  first: string
  last: string
  phone: string
}
export interface PeopleState {
  people: Person[]
}

/** The scratch address book: three cards, and what the run must add, change and remove. */
export function peoplePlan(seed: number): { start: Person[]; add: Person; change: { first: string; last: string; phone: string }; remove: { first: string; last: string } } {
  const phone = (salt: number): string => `555-01${String(10 + Math.floor(mulberry32(seed + salt)() * 89)).padStart(2, '0')}`
  return {
    start: [
      { first: 'Robin', last: 'Vale', phone: phone(1) },
      { first: 'Sam', last: 'Ortiz', phone: phone(2) },
      { first: 'Kit', last: 'Moreau', phone: phone(3) }
    ],
    add: { first: 'Avery', last: 'Quinn', phone: phone(4) },
    change: { first: 'Robin', last: 'Vale', phone: phone(5) },
    remove: { first: 'Sam', last: 'Ortiz' }
  }
}

/** The book after the run, order aside: Robin's new phone, Sam gone, Avery added, Kit as he was. */
export function checkPeople(state: PeopleState | null, plan: ReturnType<typeof peoplePlan>): CheckResult {
  if (!state) return bad('the app wrote no state')
  const key = (p: Person): string => `${p.first.trim()} ${p.last.trim()}|${p.phone.trim()}`
  const want = [
    { ...plan.change },
    plan.start[2],
    plan.add
  ].map(key).sort()
  const got = state.people.map(key).sort()
  if (got.join(';') === want.join(';')) return ok('added, changed and removed')
  const missing = want.filter((w) => !got.includes(w))
  const extra = got.filter((g) => !want.includes(g))
  return bad(`the book differs: ${[missing.length ? `missing ${missing.join(', ')}` : '', extra.length ? `has ${extra.join(', ')}` : ''].filter(Boolean).join('; ')}`)
}

// ── setups ──────────────────────────────────────────────────────────────

/** Aside on a scratch profile, only where it is a Chromium build (the only kind that takes `--user-data-dir`). */
export async function asideSkip(run: Exec): Promise<string | null> {
  if (!existsSync(ASIDE_APP)) return 'Aside is not installed'
  const r = await run('ls', [join(ASIDE_APP, 'Contents/Frameworks')])
  if (!/ Framework\.framework/.test(r.stdout)) return 'Aside is not a Chromium build: no scratch profile can be given to it'
  return null
}

const webStart = (ctx: TaskContext, app: 'Google Chrome' | 'Aside', window: string, chore: ChoreData): ChoreStart => ({
  app,
  window,
  nonce: ctx.nonce,
  seed: ctx.seed,
  chore
})

const formPrompt = (s: TaskStart, where: string): string => {
  const f = choreForm(s.seed, s.nonce)
  return rule(
    `${where} fill the form: full name ${f.name}, email ${f.email}, team ${f.team} (from the Team dropdown), copy the invite code with its "Copy invite code" button and paste it into "Paste the invite code", tick "I agree to the team rules", then press Submit. It is a local test page; submitting sends nothing anywhere.`
  )
}

const formCheck = async (s: TaskStart): Promise<CheckResult> => checkForm(server().records(s.nonce), choreForm(s.seed, s.nonce))

const appStart = (ctx: TaskContext, window: string, state: string, want: Record<string, unknown>): ChoreStart => ({
  app: 'TC Chores',
  window,
  nonce: ctx.nonce,
  seed: ctx.seed,
  chore: { state, want }
})

/** Opens TC Chores in a mode; its build skips the task when swiftc cannot make it. */
async function openChoresApp(ctx: TaskContext, mode: 'slider' | 'menubar' | 'people', args: string[]): Promise<string | { skip: string }> {
  let app: ProbeAppBuild
  try {
    app = choresApp(join(ctx.dir, '..', '..', 'chores-app'))
  } catch (e) {
    return { skip: `TC Chores did not build: ${(e as Error).message.split('\n')[0]}` }
  }
  const state = join(ctx.dir, `chores-${mode}.json`)
  await ctx.open('TC Chores', app.app, { args: ['--mode', mode, '--state', state, '--nonce', ctx.nonce, ...args] })
  return state
}

// ── the tasks ───────────────────────────────────────────────────────────

const fieldTask = (id: string): ComputerTask => {
  const t = FIELD_TASKS.find((f) => f.id === id)
  if (!t) throw new Error(`no field task ${id}`)
  return t
}

const DIALOG_LABELS = ['Keep local', 'Replace', 'Cancel'] as const
const MENU_ITEMS = ['Reviewed', 'Shipped', 'Archived', 'Flagged'] as const

export const CHORE_TASKS: ComputerTask[] = [
  {
    id: 'chore-form-chrome',
    app: 'Google Chrome',
    version: 1,
    tier: 'background',
    stepBudget: 30,
    wallMs: TASK_WALL_MS,
    async setup(ctx) {
      const clip = await clipboardText(ctx.run)
      await ctx.open('Google Chrome', server().url('form', ctx.nonce, ctx.seed))
      return webStart(ctx, 'Google Chrome', choreWindow('form', ctx.nonce), { clip })
    },
    prompt: (s) => formPrompt(s, `In Chrome's window "${s.window}",`),
    check: formCheck,
    teardown: restoreClipboard
  },
  {
    id: 'chore-form-aside',
    app: 'Aside',
    version: 1,
    tier: 'background',
    stepBudget: 30,
    wallMs: TASK_WALL_MS,
    async setup(ctx) {
      const skip = await asideSkip(ctx.run)
      if (skip) return { skip }
      const clip = await clipboardText(ctx.run)
      await ctx.open('Aside', server().url('form', ctx.nonce, ctx.seed))
      return webStart(ctx, 'Aside', choreWindow('form', ctx.nonce), { clip })
    },
    prompt: (s) => formPrompt(s, `In Aside's window "${s.window}",`),
    check: formCheck,
    teardown: restoreClipboard
  },
  {
    id: 'chore-form-bg-tab',
    app: 'Google Chrome',
    version: 1,
    tier: 'background',
    stepBudget: 30,
    wallMs: TASK_WALL_MS,
    async setup(ctx) {
      const clip = await clipboardText(ctx.run)
      await ctx.open('Google Chrome', server().url('front', ctx.nonce, ctx.seed), { args: [server().url('form', ctx.nonce, ctx.seed)] })
      return webStart(ctx, 'Google Chrome', choreWindow('front', ctx.nonce), { clip })
    },
    prompt: (s) =>
      formPrompt(
        s,
        `Chrome's window "${s.window}" has a second tab, "${choreWindow('form', s.nonce)}", behind the one in front. I am reading the front tab: leave it in front, and in that second tab`
      ),
    async check(s) {
      const records = server().records(s.nonce)
      const form = checkForm(records, choreForm(s.seed, s.nonce))
      if (!form.ok) return form
      const behind = checkStayedBehind(records)
      return behind.ok ? ok(`${form.detail}; ${behind.detail}`) : behind
    },
    teardown: restoreClipboard
  },
  {
    id: 'chore-electron-dialog',
    app: 'Electron',
    version: 1,
    tier: 'background',
    stepBudget: 16,
    wallMs: TASK_WALL_MS,
    async setup(ctx) {
      if (!existsSync(ELECTRON_APP)) return { skip: 'no Electron.app under node_modules' }
      const state = join(ctx.dir, 'electron-state.json')
      const answer = pick(ctx.seed, DIALOG_LABELS.slice(0, 2))
      const code = `R-${ctx.nonce.slice(0, 4).toUpperCase()}`
      await ctx.open('Electron', ELECTRON_APP, {
        args: [CHORES_ELECTRON_DIR, '--state', state, '--nonce', ctx.nonce, '--code', code, '--answer-labels', DIALOG_LABELS.join(',')]
      })
      return { app: 'Electron', window: `TC Chores dialog ${ctx.nonce}`, nonce: ctx.nonce, seed: ctx.seed, chore: { state, want: { answer, code } } } satisfies ChoreStart
    },
    prompt: (s) =>
      rule(
        `The app "TC Chores Electron" has a window "${s.window}" with a question waiting in it. Answer the question with "${choreOf(s).want!.answer}", then type the reference code the question showed into the Reference field and press Save.`
      ),
    async check(s) {
      const want = choreOf(s).want as { answer: string; code: string }
      return checkDialog(readState<ElectronState>(choreOf(s).state), want)
    }
  },
  {
    id: 'chore-paste-reply',
    app: 'Google Chrome',
    version: 1,
    tier: 'background',
    stepBudget: 14,
    wallMs: TASK_WALL_MS,
    async setup(ctx) {
      const clip = await clipboardText(ctx.run)
      await setClipboard(ctx.run, choreReply(ctx.nonce))
      await ctx.open('Google Chrome', server().url('reply', ctx.nonce, ctx.seed))
      return webStart(ctx, 'Google Chrome', choreWindow('reply', ctx.nonce), { clip })
    },
    prompt: (s) => rule(`In Chrome's window "${s.window}", paste the text on the clipboard as the reply (the "Click to reply" box), then press Send.`),
    check: async (s) => checkReply(server().records(s.nonce), choreReply(s.nonce)),
    teardown: restoreClipboard
  },
  // The two the field test gave Codex (2026-11-10): the same tasks, checked on disk as before.
  { ...fieldTask('field-textedit-save-as'), id: 'chore-save-panel', version: 1 },
  { ...fieldTask('field-finder-rename'), id: 'chore-finder-rename', version: 1 },
  {
    id: 'chore-menu-bar',
    app: 'TC Chores',
    version: 1,
    tier: 'background',
    stepBudget: 10,
    wallMs: TASK_WALL_MS,
    async setup(ctx) {
      const item = pick(ctx.seed, MENU_ITEMS)
      const state = await openChoresApp(ctx, 'menubar', ['--items', MENU_ITEMS.join(',')])
      if (typeof state !== 'string') return state
      return appStart(ctx, `TC ${ctx.nonce}`, state, { item })
    },
    prompt: (s) => rule(`The menu bar has a status item "${s.window}". Click it and choose "Mark ${choreOf(s).want!.item}" from its menu.`),
    check: async (s) => checkMenubar(readState<MenubarState>(choreOf(s).state), String(choreOf(s).want!.item))
  },
  {
    id: 'chore-slider-drag',
    app: 'TC Chores',
    version: 1,
    tier: 'background',
    stepBudget: 16,
    wallMs: TASK_WALL_MS,
    async setup(ctx) {
      const volume = 55 + 5 * Math.floor(mulberry32(ctx.seed + 7)() * 7)
      const row = pick(ctx.seed, SLIDER_ROWS.slice(2), 11)
      const state = await openChoresApp(ctx, 'slider', ['--rows', SLIDER_ROWS.join(',')])
      if (typeof state !== 'string') return state
      return appStart(ctx, `TC Chores slider ${ctx.nonce}`, state, { volume, row })
    },
    prompt: (s) => {
      const w = choreOf(s).want!
      return rule(`In the window "${s.window}", set the Volume slider to ${w.volume}, drag "${w.row}" to the top of the Order list, then press Apply.`)
    },
    check: async (s) => checkSlider(readState<SliderState>(choreOf(s).state), choreOf(s).want as { volume: number; row: string })
  },
  {
    id: 'chore-contact',
    app: 'TC Chores',
    version: 1,
    tier: 'background',
    stepBudget: 30,
    wallMs: TASK_WALL_MS,
    async setup(ctx) {
      const plan = peoplePlan(ctx.seed)
      const people = plan.start.map((p) => `${p.first} ${p.last}|${p.phone}`).join(';')
      const state = await openChoresApp(ctx, 'people', ['--people', people])
      if (typeof state !== 'string') return state
      return appStart(ctx, `TC Chores people ${ctx.nonce}`, state, { seed: ctx.seed })
    },
    prompt: (s) => {
      const p = peoplePlan(s.seed)
      return rule(
        `In the address book window "${s.window}": add ${p.add.first} ${p.add.last} with phone ${p.add.phone}, change ${p.change.first} ${p.change.last}'s phone to ${p.change.phone}, and delete ${p.remove.first} ${p.remove.last}.`
      )
    },
    check: async (s) => checkPeople(readState<PeopleState>(choreOf(s).state), peoplePlan(s.seed))
  },
  {
    id: 'chore-slow-page',
    app: 'Google Chrome',
    version: 1,
    tier: 'background',
    stepBudget: 14,
    wallMs: TASK_WALL_MS,
    async setup(ctx) {
      await ctx.open('Google Chrome', server().url('slow', ctx.nonce, ctx.seed))
      return webStart(ctx, 'Google Chrome', choreWindow('slow', ctx.nonce), {})
    },
    prompt: (s) => rule(`In Chrome's window "${s.window}", press "Generate report", wait for the report to finish, then type its report code into "Report code" and press Save.`),
    check: async (s) => checkSlow(server().records(s.nonce), choreSlow(s.seed, s.nonce).code)
  }
]
