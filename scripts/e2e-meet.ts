/**
 * Meeting pickers, end to end (docs/agents/work-meet.md "Proofs"): dummy visitors on the real public page, through
 * the real Work service listener and its `/m/*` routes, against LifeOS's REAL meet functions running on a scratch
 * in-memory database (LifeOS's stand-in: convex-test behind Convex's HTTP API). His own side (make, publish, report,
 * pick) calls the same functions on a session fenced to the job, as Docket's window does.
 *
 *   --poll   three visitors answer a poll at 1280 and 390 px: the gate with a domain rule and a question, the confirm
 *            code (read from the scratch outbox, never mailed), painting by a mouse drag, by a held finger and by keys,
 *            "if needed", the return link, the names rule; then his report's counts, the pick's queued calendar act
 *            read back, close and reopen; a days-only and a weekly poll on a phone
 *
 * Nothing real is touched: no LifeOS deployment, no calendar, no mail, no installed app. Every person is "TempCode
 * proof …" at example.com. The Work service runs in this process on a loopback port of its own (an isolated
 * instance serves the meeting routes on loopback), never 7695.
 *
 * Run on the box (after building the hosted pages into a scratch folder, which the script does unless TC_HOSTED
 * names one):
 *   env -u ELECTRON_RUN_AS_NODE bun --preload scripts/lib/electron-stub.ts scripts/e2e-meet.ts --poll
 *
 *   TC_LIFEOS=<dir>     a LifeOS checkout with `bun run standin` (default /srv/agents/work/lifeos-worktrees/meet-proof)
 *   TC_HOSTED=<dir>     a hosted build (out/hosted's shape); left out, built into the scratch folder
 *   TC_PROOF_OUT=<dir>  pictures and report.md (default: the main checkout's .temp-code/plans/meet/proofs/<leg>)
 *   TC_PROOF_KEEP=1     keep the scratch folder
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { servicePaths } from '../src/main/server/work/service/config'
import { MEET_LIMITS } from '../src/main/server/work/service/routes/meet'
import { startWorkService, type RunningService } from '../src/main/server/work/service/serve'
import { proof, sleep, startChromium, startStandin, Tab, type Standin } from './lib/meetProof'

const FLAGS = process.argv.slice(2)
const LEG = FLAGS.includes('--poll') ? 'poll' : null
if (!LEG) {
  console.error('Which leg? --poll')
  process.exit(2)
}
const ROOT = resolve(import.meta.dirname, '..')
const LIFEOS = process.env.TC_LIFEOS ?? '/srv/agents/work/lifeos-worktrees/meet-proof'
const OUT = process.env.TC_PROOF_OUT ?? join('/srv/agents/work/temp-code/.temp-code/plans/meet/proofs', LEG)
const scratch = mkdtempSync(join(tmpdir(), 'tc-meet-e2e-'))
const p = proof()
/** Every tab the proof opened: on a failure each is pictured and its words printed (dummy people only). */
const tabs: Tab[] = []
const openTab = async (debug: number): Promise<Tab> => {
  const t = await Tab.open(debug)
  tabs.push(t)
  return t
}
const DAY = 86_400_000

interface Seed {
  sector: string
  otherSector: string
  zone: string
  calendar: { account: string; calendarId: string; route: 'google' }
  people: { name: string; email: string }[] | unknown
}

function hostedDir(): string {
  if (process.env.TC_HOSTED) return process.env.TC_HOSTED
  const out = join(scratch, 'hosted')
  const built = spawnSync(process.execPath.includes('bun') ? 'node' : process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--config', join(ROOT, 'scripts/hosted.vite.config.ts')], { cwd: ROOT, env: { ...process.env, TEMP_CODE_HOSTED_OUT: out }, encoding: 'utf8' })
  if (built.status !== 0 || !existsSync(join(out, 'meet', 'index.html'))) throw new Error(`the hosted pages did not build: ${(built.stderr || built.stdout || '').slice(-600)}`)
  return out
}

/** `YYYY-MM-DD` of the next Monday after today, in UTC terms (the seed's events sit on next week's Monday and Tuesday). */
function nextMonday(now: number): string {
  const d = new Date(now)
  const add = ((8 - d.getUTCDay()) % 7) || 7
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + add)).toISOString().slice(0, 10)
}
const addDays = (date: string, n: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
const publicId = (n: number): string => `TcProofPoll${String(n).padStart(5, '0')}`

// ── a visitor's steps on the page ────────────────────────────────────────
const painted = (t: Tab): Promise<number[]> => t.eval(`[...document.querySelectorAll('[role="grid"] [aria-pressed="true"]')].map((b) => Number(b.dataset.i)).sort((a, b) => a - b)`)
const tile = (col: number, row: number): string => `[role="grid"] [data-pos="${col}:${row}"]`
const toGrid = (t: Tab): Promise<void> => t.until('the grid', `!!document.querySelector('[role="grid"] [data-i]') && !document.querySelector('[aria-busy="true"]')`)
const saved = (t: Tab): Promise<void> => t.until('saved', `/Saved/.test(document.querySelector('footer')?.textContent ?? '')`, 12_000)
const text = (t: Tab): Promise<string> => t.eval(`document.body.innerText`)

async function gate(t: Tab, phone: boolean, o: { name: string; email?: string; choice?: boolean }): Promise<void> {
  await t.until('the gate', `!!document.querySelector('form [data-key="name"]')`)
  await t.type('[data-key="name"]', o.name)
  if (o.email !== undefined) await t.type('[data-key="email"]', o.email)
  if (o.choice) await t.press('form [role="radio"]', phone)
  // The gate's nonce must be 1.2 s old: a person takes longer than that; the page waits it out too.
  await sleep(1300)
  await t.press('form button[type="submit"]', phone)
}

/** The six digits of the newest code mail, read from the scratch outbox: nothing was mailed. */
async function codeFor(lifeos: Standin, after: number): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const got = await lifeos.own<{ count: number; rows: { message?: { text?: string } }[] }>('table', { table: 'outbox', order: 'desc', limit: 1 })
    const code = got.count > after ? /\b(\d{6})\b/.exec(got.rows[0]?.message?.text ?? '')?.[1] : undefined
    if (code) return code
    await sleep(150)
  }
  throw new Error('no code mail was queued')
}
const outboxCount = async (lifeos: Standin): Promise<number> => (await lifeos.own<{ count: number }>('table', { table: 'outbox', limit: 1 })).count

async function confirm(t: Tab, lifeos: Standin, before: number): Promise<void> {
  await t.until('the code step', `!!document.querySelector('input[autocomplete="one-time-code"]')`)
  const code = await codeFor(lifeos, before)
  await t.type('input[autocomplete="one-time-code"]', code)
}

async function pollLeg(lifeos: Standin, service: RunningService, debug: number): Promise<void> {
  const base = `http://127.0.0.1:${service.port}`
  const seed = await lifeos.own<Seed>('seed')
  const S = seed.sector
  // The seed's events sit on a Monday and a Tuesday: the poll's days start on that Monday.
  const seeded = (await lifeos.own<{ rows: { startsAt: number; sector: string }[] }>('table', { table: 'events', limit: 50 })).rows
  const first = Math.min(...seeded.map((e) => e.startsAt))
  const monday = Number.isFinite(first) ? new Intl.DateTimeFormat('en-CA', { timeZone: seed.zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(first) : nextMonday(Date.now())
  const dates = [monday, addDays(monday, 1), addDays(monday, 2)]
  const target = { account: seed.calendar.account, calendarId: seed.calendar.calendarId, route: 'google' as const }
  const asked = [1, 2, 3].map((n) => ({ name: `TempCode proof ${['One', 'Two', 'Three'][n - 1]}`, email: `proof-${n}@example.com`, must: n === 1 }))

  // ── he makes and publishes a poll, as his window does (a session fenced to the job) ──
  const poll = {
    title: 'TempCode proof kickoff',
    note: 'A proof poll. Nothing here is real.',
    mode: 'times',
    dates,
    window: { from: 9 * 60, to: 12 * 60 },
    slot: 30,
    length: 60,
    zone: seed.zone,
    place: { kind: 'video', video: 'meet' },
    gate: { email: 'required', domains: ['example.com'], questions: [{ id: 'side', label: 'Which side are you on?', type: 'choice', required: true, options: ['Staff', 'Captain'] }] },
    confirmEmail: true,
    onlyFree: true,
    showNames: true,
    anyone: true,
    invitees: asked,
    target,
    closesAt: Date.now() + 6 * DAY,
    keepDays: 30
  }
  const made = await lifeos.call<{ id: string; rev: number }>('mutation', 'meet:savePoll', { sector: S, poll }, S)
  const id = publicId(1)
  // A draft is not there for a stranger.
  p.step('a draft poll answers 404 to a stranger', (await fetch(`${base}/m/poll/${id}`)).status === 404)
  const pub = await lifeos.call<{ path: string }>('mutation', 'meet:publish', { kind: 'poll', id: made.id, rev: made.rev, publicId: id }, S)
  p.step('his Publish gives the poll its address', pub.path === `/p/${id}`)
  const front = (await (await fetch(`${base}/m/poll/${id}`)).json()) as Record<string, unknown>
  p.step('a stranger with the address reads the title, the gate and no answers', front.title === poll.title && front.state === 'open' && !('cells' in front) && !('people' in front) && !JSON.stringify(front).includes('proof-1@example.com'))
  const shell = await (await fetch(`${base}/p/${id}`)).text()
  p.step("the page's title tags carry his title and name, and nothing of the poll's answers", shell.includes('<title>TempCode proof kickoff') && !shell.includes('example.com'))
  p.step('a POST from another origin is refused', (await fetch(`${base}/m/poll/${id}/enter`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{}' })).status === 403)

  // ── visitor 1: a desktop, a mouse; a person he asked, and must attend ──
  const v1 = await openTab(debug)
  await v1.size(1280, 'light', { zone: seed.zone, caller: '203.0.113.11' })
  await v1.go(`${base}/p/${id}`)
  await v1.shot(join(OUT, '01-gate-1280.png'))
  // The domain rule lands on the email field, in its words.
  let mails = await outboxCount(lifeos)
  await gate(v1, false, { name: 'TempCode proof One', email: 'proof-1@elsewhere.test', choice: true })
  await v1.until('the domain refusal on the field', `!!document.querySelector('[data-key="email"][aria-invalid="true"]')`)
  p.step('an address outside his domain is refused on the email field', /example\.com/.test(await text(v1)) && (await outboxCount(lifeos)) === mails)
  await v1.eval(`(() => { const el = document.querySelector('[data-key="email"]'); el.focus(); el.select() })()`)
  await v1.type('[data-key="email"]', 'proof-1@example.com')
  await sleep(1300)
  await v1.press('form button[type="submit"]', false)
  await confirm(v1, lifeos, mails)
  await toGrid(v1)
  p.step('visitor 1 passes the gate and the code and reaches the grid', true)
  const off = await v1.eval<number>(`document.querySelectorAll('[role="grid"] [data-i][data-off]').length`)
  // His busy time in ANY job is simply not offered: Monday 10:00 and 10:30 (this job) and Tuesday 9:00 (another job).
  p.step('his busy time across jobs shows as not offered, and nothing more', off === 3, `${off} cells not offered`)
  // Tuesday 9:30 to Wednesday 11:00: eight offered cells.
  await v1.sweep(tile(1, 1), tile(2, 4), false)
  const drag = await painted(v1)
  await saved(v1)
  p.step('a mouse drag paints a rectangle across days and saves', drag.length >= 6, `${drag.length} cells`)
  p.step('the first save puts the return key in the address', await v1.eval<boolean>(`/#r=[A-Za-z0-9_-]{43}$/.test(location.hash)`))
  await v1.shot(join(OUT, '02-grid-mine-1280.png'))
  const back = await v1.eval<string>(`location.href`)

  // ── visitor 2: a phone, a held finger; "if needed" ──
  const v2 = await openTab(debug)
  await v2.size(390, 'dark', { zone: 'America/Los_Angeles', caller: '203.0.113.12' })
  await v2.go(`${base}/p/${id}`)
  await v2.shot(join(OUT, '03-gate-390.png'))
  mails = await outboxCount(lifeos)
  await gate(v2, true, { name: 'TempCode proof Two', email: 'proof-2@example.com', choice: true })
  await confirm(v2, lifeos, mails)
  await toGrid(v2)
  await v2.sweep(tile(0, 0), tile(1, 1), true)
  const held = await painted(v2)
  await saved(v2)
  // Monday and Tuesday, 9:00 and 9:30: four cells swept, of which Tuesday 9:00 is not offered and stays unpainted.
  p.step('a held finger sweeps a rectangle on a phone, a time not offered stays out, and it saves', held.length === 3, `${held.length} cells`)
  await v2.eval(`[...document.querySelectorAll('[role="radio"]')].find((r) => /if needed/i.test(r.closest('label')?.textContent ?? r.parentElement?.textContent ?? ''))?.click()`)
  await v2.tap(tile(2, 4))
  await saved(v2)
  await v2.shot(join(OUT, '04-grid-mine-390.png'))

  // ── visitor 3: keys alone; not asked, anyone with the link may answer ──
  const v3 = await openTab(debug)
  await v3.size(1280, 'dark', { zone: 'Europe/London', caller: '203.0.113.13' })
  await v3.go(`${base}/p/${id}`)
  mails = await outboxCount(lifeos)
  await gate(v3, false, { name: 'TempCode proof Visitor', email: 'visitor-3@example.com', choice: true })
  await confirm(v3, lifeos, mails)
  await toGrid(v3)
  await v3.eval(`document.querySelector('[role="grid"] [tabindex="0"]').focus()`)
  await v3.key('ArrowRight')
  await v3.key('ArrowRight')
  await v3.key(' ')
  await v3.key('ArrowDown', { shift: true })
  await v3.key('ArrowDown', { shift: true })
  const keyed = await painted(v3)
  await saved(v3)
  p.step('the grid is painted by keys alone: arrows, Space, Shift to stretch', keyed.length === 3, `${keyed.length} cells`)
  p.step('the grid is one tab stop with cells named in full', (await v3.eval<number>(`document.querySelectorAll('[role="grid"] [tabindex="0"]').length`)) === 1 && /free|not free|if needed/i.test(await v3.eval<string>(`document.querySelector('[role="grid"] [data-i]').getAttribute('aria-label') ?? ''`)))
  // Everyone's answers: names (he left them on), never an address.
  await v3.eval(`[...document.querySelectorAll('[role="tab"], button')].find((b) => b.textContent.trim() === 'Everyone')?.click()`)
  await v3.until('everyone', `/free/i.test(document.body.innerText)`)
  await v3.shot(join(OUT, '05-grid-everyone-1280.png'))
  const everyone = await v3.eval<string>(`document.documentElement.outerHTML`)
  p.step("everyone's answers show names and no address of anyone else", !everyone.includes('proof-1@example.com') && !everyone.includes('proof-2@example.com'))

  // ── LifeOS holds exactly what each painted ──
  const rows = (await lifeos.own<{ rows: { who: { email?: string; confirmedAt?: number }; cells: string }[] }>('table', { table: 'meetAnswers', limit: 50 })).rows
  const cellsOf = (email: string): string => rows.find((r) => r.who.email === email)?.cells ?? ''
  const ones = (s: string, c = '1'): number => [...s].filter((x) => x === c).length
  p.step('LifeOS holds three answers, each confirmed by its code', rows.length === 3 && rows.every((r) => typeof r.who.confirmedAt === 'number'))
  p.step("each answer's cells are what its visitor painted", ones(cellsOf('proof-1@example.com')) === drag.length && ones(cellsOf('proof-2@example.com')) === held.length && ones(cellsOf('proof-2@example.com'), '2') === 1 && ones(cellsOf('visitor-3@example.com')) === keyed.length, `${drag.length}, ${held.length} + 1 if needed, ${keyed.length}`)

  // ── the return link: back with no gate, the same cells ──
  const again = await openTab(debug)
  await again.size(1280, 'light', { zone: seed.zone, caller: '203.0.113.11' })
  await again.go(back)
  await toGrid(again)
  p.step('the return link opens their own answer with no gate', (await painted(again)).length === drag.length)

  // ── his report, on the job's session ──
  type Report = { answers: { _id: string; confirmed: boolean; invitee?: number; cells: string }[]; invitees: { email: string; state: string }[]; ranked: { free: string[]; ifNeeded: string[]; lostMust: string[]; mine: boolean }[]; busy: string; cells: unknown[] }
  const report = await lifeos.call<Report>('query', 'meet:report', { id: made.id }, S)
  const state = (email: string): string => report.invitees.find((i) => i.email === email)?.state ?? ''
  p.step('his report counts three answers; two of the three he asked have answered', report.answers.length === 3 && state('proof-1@example.com') !== 'no-answer' && state('proof-2@example.com') !== 'no-answer' && state('proof-3@example.com') === 'no-answer')
  p.step('the report ranks times, best first, and marks his own busy cells', report.ranked.length > 0 && report.ranked[0]!.lostMust.length === 0 && ones(report.busy) === 3 && report.busy.length === report.cells.length, `${report.ranked.length} ranked`)
  let refused = false
  try {
    await lifeos.call('query', 'meet:report', { id: made.id }, seed.otherSector)
  } catch {
    refused = true
  }
  p.step("another job's session cannot read the report", refused)
  let botRefused = false
  try {
    await lifeos.call('mutation', 'meet:closePoll', { id: made.id }, `bot:${S}`)
  } catch {
    botRefused = true
  }
  p.step('a bot key cannot close the poll', botRefused)

  // ── his pick: the calendar act is queued, read back ──
  const start = Date.parse(`${dates[2]}T15:00:00Z`)
  const picked = await lifeos.call<{ opId?: string; eventId?: string }>('mutation', 'meet:pick', { id: made.id, start, end: start + 3_600_000, attendees: ['proof-1@example.com', 'proof-2@example.com'], video: 'meet' }, S)
  const op = (await lifeos.own<{ rows: { _id: string; kind: string; status: string; route: string; payload: { title?: string; attendees?: string[]; invite?: string[]; meet?: { kind: string; check: boolean; video?: string } } }[] }>('table', { table: 'calendarOps', order: 'desc', limit: 1 })).rows[0]
  const invited = JSON.stringify(op?.payload ?? {})
  p.step("the pick queues one calendar create on the job's calendar", !!picked.opId && op?._id === picked.opId && op.kind === 'create' && op.status === 'queued' && op.route === 'google')
  p.step("the act carries the poll's title, the two people he ticked, a Meet link and no live check", op?.payload.title === poll.title && invited.includes('proof-1@example.com') && invited.includes('proof-2@example.com') && !invited.includes('visitor-3@example.com') && op?.payload.meet?.kind === 'poll' && op.payload.meet.check === false && op.payload.meet.video === 'meet')
  const events = (await lifeos.own<{ rows: { _id: string; meet?: { kind: string }; startsAt: number }[] }>('table', { table: 'events', limit: 200 })).rows
  p.step('the meeting stands on his agenda at once, marked as the poll\'s', events.filter((e) => e.meet?.kind === 'poll' && e.startsAt === start).length === 1)
  // The same address again is no new load to a browser: reload it, as a person coming back does.
  await again.send('Page.reload', { ignoreCache: true })
  await again.until('picked', `/picked/i.test(document.body.innerText)`)
  await again.shot(join(OUT, '06-picked-1280.png'))
  p.step('the respondent\'s own link shows the picked time', true)

  // ── reopen, then close: the page follows ──
  await lifeos.call('mutation', 'meet:reopenPoll', { id: made.id, closesAt: Date.now() + 3 * DAY }, S)
  p.step('a reopened poll takes answers again', ((await (await fetch(`${base}/m/poll/${id}`)).json()) as { state: string }).state === 'open')
  await lifeos.call('mutation', 'meet:closePoll', { id: made.id }, S)
  await again.send('Page.reload', { ignoreCache: true })
  await again.until('closed', `/closed/i.test(document.body.innerText)`)
  await again.shot(join(OUT, '07-closed-1280.png'))
  p.step('a closed poll says so and paints nothing', ((await (await fetch(`${base}/m/poll/${id}`)).json()) as { state: string }).state === 'closed')

  // ── a days-only and a weekly poll, on a phone, with no confirmation ──
  for (const [n, kind, shape] of [
    [2, 'days', { mode: 'days', dates: [0, 1, 2, 3, 4].map((d) => addDays(monday, d)) }],
    [3, 'weekly', { mode: 'weekly', weekdays: [1, 3, 5], window: { from: 9 * 60, to: 11 * 60 } }]
  ] as const) {
    const other = { ...poll, title: `TempCode proof ${kind}`, ...shape, invitees: [], confirmEmail: false, gate: { email: 'optional', domains: [], questions: [] }, onlyFree: false, place: { kind: 'later' } } as Record<string, unknown>
    if (kind === 'days') delete other.window
    else delete other.dates
    const m = await lifeos.call<{ id: string; rev: number }>('mutation', 'meet:savePoll', { sector: S, poll: other }, S)
    await lifeos.call('mutation', 'meet:publish', { kind: 'poll', id: m.id, rev: m.rev, publicId: publicId(n) }, S)
    const t = await openTab(debug)
    await t.size(390, 'light', { zone: 'America/Denver', caller: `203.0.113.${20 + n}` })
    await t.go(`${base}/p/${publicId(n)}`)
    await gate(t, true, { name: `TempCode proof ${kind} visitor` })
    let reached = true
    await toGrid(t).catch(() => (reached = false))
    const cells = reached ? await t.eval<number>(`document.querySelectorAll('[role="grid"] [data-i]').length`) : 0
    if (reached && cells > 1) {
      await t.tap(`[role="grid"] [data-i="0"]`)
      await t.tap(`[role="grid"] [data-i="1"]`)
      await saved(t).catch(() => {})
    }
    await t.shot(join(OUT, `${n === 2 ? '08' : '09'}-${kind}-390.png`))
    const answers = (await lifeos.own<{ rows: { pollId: string; cells: string }[] }>('table', { table: 'meetAnswers', limit: 50 })).rows.filter((r) => r.pollId === m.id)
    p.step(`a ${kind} poll draws its cells from LifeOS's own shape and saves a phone's taps`, reached && cells > 1 && answers.length === 1 && ones(answers[0]!.cells) === 2, `${cells} cells on the page`)
    t.close()
  }

  const threw = [v1, v2, v3, again].flatMap((t) => t.errors)
  p.step('no page threw', threw.length === 0, threw.slice(0, 2).join(' | '))
  for (const t of [v1, v2, v3, again]) t.close()
}

// ── run ──────────────────────────────────────────────────────────────────
let lifeos: Standin | null = null
let service: RunningService | null = null
let chrome: { debug: number; stop: () => Promise<void> } | null = null
let failed = 1
try {
  mkdirSync(OUT, { recursive: true })
  const hosted = hostedDir()
  lifeos = await startStandin(LIFEOS, scratch)
  mkdirSync(join(scratch, 'data'), { recursive: true })
  service = await startWorkService(
    { port: 0, socketPath: servicePaths(join(scratch, 'data')).socketPath, secret: 's'.repeat(43), dataDir: join(scratch, 'data', 'work-service'), hostedDir: hosted, host: 'env_proof', lifeos: { here: true, url: lifeos.url }, trusted: [], links: [] },
    { jwt: async () => 'proof-jwt', log: () => {} }
  )
  chrome = await startChromium()
  for (const w of Object.values(MEET_LIMITS)) w.clear()
  if (LEG === 'poll') await pollLeg(lifeos, service, chrome.debug)
  failed = p.failed()
} catch (err) {
  p.step('the proof ran to its end', false, (err as Error).message.slice(0, 400))
  failed = Math.max(1, p.failed())
  for (const [i, t] of tabs.entries()) {
    await t.shot(join(OUT, `fail-${i + 1}.png`)).catch(() => {})
    console.log(`tab ${i + 1}: ${(await t.eval<string>('location.pathname + " | " + document.body.innerText.slice(0, 300).replace(/\\s+/g, " ")').catch(() => 'closed'))}`)
  }
} finally {
  p.write(OUT, `Meeting pickers, end to end: --${LEG}`, ['Dummy people at example.com only. LifeOS was its stand-in on a scratch database; nothing was mailed and no calendar was called.'])
  await chrome?.stop().catch(() => {})
  await service?.stop().catch(() => {})
  await lifeos?.stop().catch(() => {})
  if (!process.env.TC_PROOF_KEEP) rmSync(scratch, { recursive: true, force: true })
}
console.log(failed ? `${failed} step(s) failed; see ${OUT}/report.md` : `all steps passed; pictures and report in ${OUT}`)
process.exit(failed ? 1 : 0)
