/**
 * The public proof of the meeting pages (docs/agents/work-meet.md "Proofs"): the LIVE host on the box, its meeting
 * pages on their own origin, reached from a clean headless Chromium through Cloudflare, as a stranger reaches them.
 *
 * It reaches the live host only through `tc-local <method> '<json>'` (the host's local socket, the implicit admin) and
 * its public addresses; it never opens his database, his windows or his threads. What it makes in LifeOS is two
 * DRAFTS of fixed dummy words (`work.meet.proof`), never published; a visitor under a draft's Preview ticket makes
 * test rows alone: no calendar act, no contact, no mail, no tell. Both drafts are removed in a `finally`.
 *
 *   0  the root step is applied (.temp-code/plans/meet/root-change.md): https://meet.landonhale.com/w/healthz
 *      answers 200 from the Work service, and `work.meet.origin` names that origin. Else "the root step is not
 *      applied yet", exit 2, nothing made.
 *   1  the host is closed: on the meeting host `/ui`, `/g/x`, `/f/x`, `/w/open` and `/pair` answer 404 and
 *      `/w/healthz` 200; a meeting path on the share host and on the owner's host answers 404; an unknown poll's
 *      shell is served and its read is 404; a POST from another origin is 403.
 *   2  `work.meet.proof {op: 'make'}` in his Life Work workspace: a draft poll and a draft page with their Preview
 *      addresses. Without its ticket each draft answers 404.
 *   3  the poll, at 1280 and at 390 px: the gate, the Preview's code typed, a drag and a held finger painting, saved;
 *      then the same answer read back by its return link.
 *   4  the page at 390 px: the gate and code, an open time picked, held and booked; the booking's own page says it is
 *      a Preview; its .ics comes back as a calendar file.
 *   5  `work.meet.proof {op: 'remove'}`; both addresses answer 404 again. Also in the `finally`, whatever failed.
 *
 * Dummy people only ("TempCode proof …" at example.com). No ticket, key or address of a person is printed or written:
 * the report holds counts and states.
 *
 * Run on the box, after the master's root step and a deploy at or after the commit that added `work.meet.proof`:
 *   env -u ELECTRON_RUN_AS_NODE bun scripts/e2e-meet-public.ts
 *   --dry   only step 0, then what it would make; exit 2 when the root step is not applied
 *   TC_PROOF_OUT=<dir>  pictures and report.md (default the main checkout's .temp-code/plans/meet/proofs/public)
 *
 * What it proves: DNS, Cloudflare's edge, TLS, the tunnel, the ingress rule, the host rule's 404s, and the poll and
 * booking pages on the live host against the live LifeOS, in test mode. What it does not: a real calendar write, a
 * real mail, a real phone, another network.
 */
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { proof, sleep, startChromium, Tab } from './lib/meetProof'

const DRY = process.argv.includes('--dry')
const ORIGIN = 'https://meet.landonhale.com'
const SHARE = 'https://share.landonhale.com'
const OWNER = 'https://tempcode.landonhale.com'
const TC_LOCAL = '/usr/local/bin/tc-local'
const OUT = process.env.TC_PROOF_OUT ?? '/srv/agents/work/temp-code/.temp-code/plans/meet/proofs/public'
const NOBODY = 'AAAAAAAAAAAAAAAA'
const p = proof()

// ── the live host, through tc-local alone ────────────────────────────────
async function tc<T>(method: string, params: unknown = {}): Promise<T> {
  const env = { ...process.env } as Record<string, string>
  // tc-local reads the box's own host unless this names another: the agent shell may carry a proof's.
  delete env.TEMP_CODE_USER_DATA
  const child = spawn(TC_LOCAL, [method, JSON.stringify(params)], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  let err = ''
  child.stdout!.on('data', (c: Buffer) => (out += c.toString()))
  child.stderr!.on('data', (c: Buffer) => (err += c.toString()))
  const code = await new Promise<number | null>((done) => {
    child.once('error', (e) => ((err += e.message), done(1)))
    child.once('close', (c) => done(c))
  })
  if (code !== 0) throw new Error(`${method}: ${err.trim().replace(/^tc-local: /, '').slice(0, 200) || `exit ${code}`}`)
  return JSON.parse(out) as T
}

const status = async (url: string, init: RequestInit = {}): Promise<number> => {
  try {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000), ...init })
    void res.body?.cancel().catch(() => {})
    return res.status
  } catch {
    return 0
  }
}

/** Step 0: why the root step is not applied, or null when it is. */
async function rootStepMissing(): Promise<string | null> {
  try {
    const res = await fetch(`${ORIGIN}/w/healthz`, { redirect: 'manual', signal: AbortSignal.timeout(15_000) })
    void res.body?.cancel().catch(() => {})
    // Every answer of the Work service carries X-Frame-Options: DENY (service/routes/route.ts BASE_HEADERS).
    if (res.status !== 200 || res.headers.get('x-frame-options') !== 'DENY') return `${ORIGIN}/w/healthz answered ${res.status}, not the Work service's 200`
  } catch (err) {
    return `${ORIGIN}/w/healthz did not answer (${(err as Error).message.slice(0, 120)})`
  }
  try {
    const { origin } = await tc<{ origin: string | null }>('work.meet.origin', {})
    if (origin !== ORIGIN) return `the host's meeting origin is ${origin === null ? 'not set' : 'another one'} (work.meet.setOrigin)`
  } catch (err) {
    return `the live host does not answer work.meet.origin: it runs a build from before the meeting pages (${(err as Error).message.slice(0, 80)})`
  }
  return null
}

// ── a visitor's steps (the page's own hooks, as scripts/e2e-meet.ts uses them) ──
const fragmentless = (url: string): string => url.replace(/#.*$/, '')
const tile = (col: number, row: number): string => `[role="grid"] [data-pos="${col}:${row}"]`
const painted = (t: Tab): Promise<number> => t.eval(`document.querySelectorAll('[role="grid"] [aria-pressed="true"]').length`)
const toGrid = (t: Tab): Promise<void> => t.until('the grid', `!!document.querySelector('[role="grid"] [data-i]') && !document.querySelector('[aria-busy="true"]')`, 30_000)
const saved = (t: Tab): Promise<void> => t.until('saved', `/Saved/.test(document.querySelector('footer')?.textContent ?? '')`, 20_000)

/** The gate, then the Preview's own code: a test session's code is shown on the page and mailed to no one. */
async function enter(t: Tab, phone: boolean, n: number): Promise<void> {
  await t.until('the gate', `!!document.querySelector('form [data-key="name"]')`, 30_000)
  await t.type('[data-key="name"]', `TempCode proof Visitor ${n}`)
  await t.type('[data-key="email"]', `proof-public-${n}@example.com`)
  await sleep(1300)
  await t.press('form button[type="submit"]', phone)
  await t.until('the code step', `!!document.querySelector('input[autocomplete="one-time-code"]')`, 30_000)
  const code = await t.eval<string>(`(/preview code:?\\s*(\\d{6})/i.exec(document.body.innerText) ?? [])[1] ?? ''`)
  if (!code) throw new Error('the Preview showed no code')
  await t.type('input[autocomplete="one-time-code"]', code)
}

let made: { poll?: { id: string; url: string }; page?: { id: string; url: string } } = {}
let workspaceId = ''
let chrome: { debug: number; stop: () => Promise<void> } | null = null
const tabs: Tab[] = []
const open = async (width: number, scheme: 'light' | 'dark'): Promise<Tab> => {
  const t = await Tab.open(chrome!.debug)
  tabs.push(t)
  await t.size(width, scheme, { zone: 'America/Chicago' })
  return t
}

async function run(): Promise<void> {
  // ── 1: the host is closed ──
  const closed = await Promise.all(['/ui', '/g/x', '/f/x', '/w/open', '/pair'].map((path) => status(`${ORIGIN}${path}`)))
  p.step('the meeting host answers 404 to every path that is not its own', closed.every((s) => s === 404), closed.join(' '))
  p.step('a meeting path on the share host and on his own host answers 404', (await status(`${SHARE}/p/${NOBODY}`)) === 404 && (await status(`${OWNER}/p/${NOBODY}`)) === 404)
  p.step("an unknown poll's shell is served and its read is 404", (await status(`${ORIGIN}/p/${NOBODY}`)) === 200 && (await status(`${ORIGIN}/m/poll/${NOBODY}`)) === 404)
  p.step('a POST from another origin is refused', (await status(`${ORIGIN}/m/poll/${NOBODY}/enter`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{}' })) === 403)

  // ── 2: the proof's own drafts ──
  made = await tc<typeof made>('work.meet.proof', { workspaceId, op: 'make' })
  const pollPath = new URL(made.poll!.url).pathname
  const pagePath = new URL(made.page!.url).pathname
  p.step('two drafts are made, each with a Preview address on the meeting host', made.poll!.url.startsWith(`${ORIGIN}/p/`) && made.page!.url.startsWith(`${ORIGIN}/b/`) && /#t=[A-Za-z0-9_-]{43}$/.test(made.poll!.url))
  p.step('without its ticket a draft is not there', (await status(`${ORIGIN}/m/poll/${pollPath.slice(3)}`)) === 404 && (await status(`${ORIGIN}/m/page/${pagePath.slice(3)}`)) === 404)

  // ── 3: the poll ──
  const v1 = await open(1280, 'light')
  await v1.go(made.poll!.url)
  await v1.until('the preview line', `/Preview: nothing you do here is real/.test(document.body.innerText)`, 30_000)
  await v1.shot(join(OUT, '01-poll-gate-1280.png'))
  await enter(v1, false, 1)
  await toGrid(v1)
  await v1.sweep(tile(0, 0), tile(1, 2), false)
  const drag = await painted(v1)
  await saved(v1)
  await v1.shot(join(OUT, '02-poll-grid-1280.png'))
  p.step('through the real subdomain a visitor passes the gate and the code, paints by a drag and saves', drag >= 4, `${drag} cells`)
  const back = await v1.eval<string>(`location.href`)
  p.step('the first save puts the return key in the address', /#.*r=[A-Za-z0-9_-]{43}/.test(back))

  const v2 = await open(390, 'dark')
  await v2.go(made.poll!.url)
  await enter(v2, true, 2)
  await toGrid(v2)
  await v2.sweep(tile(0, 0), tile(1, 1), true)
  const held = await painted(v2)
  await saved(v2)
  await v2.shot(join(OUT, '03-poll-grid-390.png'))
  p.step('a held finger paints on a phone and saves', held >= 2, `${held} cells`)

  const again = await open(1280, 'dark')
  await again.go(back)
  await toGrid(again)
  p.step('the return link opens the same answer with no gate', (await painted(again)) === drag)

  // ── 4: the page ──
  const v3 = await open(390, 'light')
  await v3.go(made.page!.url)
  await enter(v3, true, 3)
  await v3.until('the open times', `!!document.querySelector('[data-start]')`, 30_000)
  const times = await v3.eval<number>(`document.querySelectorAll('[data-start]').length`)
  await v3.shot(join(OUT, '04-page-times-390.png'))
  p.step('the booking page lists open times', times > 0, `${times} times`)
  await v3.tap('[data-start]')
  await v3.until('the hold', `/Held for you until/.test(document.querySelector('[role="dialog"]')?.innerText ?? '')`, 20_000)
  await v3.eval(`[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.trim() === 'Book').setAttribute('data-proof', 'book')`)
  await v3.tap('[data-proof="book"]')
  await v3.until("the booking's own page", `/^\\/d\\/[A-Za-z0-9_-]{16}$/.test(location.pathname)`, 20_000)
  await v3.until('booked', `/You.re booked/.test(document.body.innerText)`, 30_000)
  await v3.shot(join(OUT, '05-booked-390.png'))
  p.step('a time is held and booked, and the page says it is a Preview: nothing was written to a calendar', /Preview: no calendar was written|This is a Preview/.test(await v3.eval<string>(`document.body.innerText`)))
  const ics = await v3.eval<{ status: number; type: string; event: boolean }>(`fetch(location.pathname.replace('/d/', '/m/booking/') + '/ics', { headers: { Authorization: 'Bearer k:' + location.hash.slice(3) } }).then(async (r) => ({ status: r.status, type: r.headers.get('content-type') ?? '', event: /BEGIN:VEVENT/.test(await r.text()) }))`)
  p.step('the .ics comes back as a calendar file', ics.status === 200 && /text\/calendar/.test(ics.type) && ics.event)

  const threw = tabs.flatMap((t) => t.errors)
  p.step('no page threw', threw.length === 0, threw.slice(0, 2).join(' | '))
}

let exit = 1
try {
  const missing = await rootStepMissing()
  if (missing) {
    console.log(`the root step is not applied yet: ${missing}`)
    process.exit(2)
  }
  const workspaces = await tc<{ id: string; name: string; kind?: string; sector?: string }[]>('workspace.list')
  const life = workspaces.find((w) => w.kind === 'work' && w.sector === 'life')
  if (!life) {
    console.log('no Life Work workspace on the box: nothing made')
    process.exit(2)
  }
  workspaceId = life.id
  if (DRY) {
    console.log(`the root step is applied. Would make, in ${life.name} (workspace ${life.id}): one draft poll and one draft page of dummy words, drive them at ${ORIGIN}, and remove them.`)
    process.exit(0)
  }
  mkdirSync(OUT, { recursive: true })
  chrome = await startChromium()
  await run()
  exit = p.failed() ? 1 : 0
} catch (err) {
  p.step('the proof ran to its end', false, (err as Error).message.replace(/#\S+/g, '#…').slice(0, 300))
  for (const [i, t] of tabs.entries()) await t.shot(join(OUT, `fail-${i + 1}.png`)).catch(() => {})
} finally {
  // ── 5: what it made, removed, whatever failed ──
  if (made.poll || made.page) {
    const removed = await tc('work.meet.proof', { workspaceId, op: 'remove', ...(made.poll ? { poll: made.poll.id } : {}), ...(made.page ? { page: made.page.id } : {}) }).then(
      () => true,
      () => false
    )
    const gone = removed && (!made.poll || (await status(`${ORIGIN}/m/poll/${new URL(made.poll.url).pathname.slice(3)}`)) === 404) && (!made.page || (await status(`${ORIGIN}/m/page/${new URL(made.page.url).pathname.slice(3)}`)) === 404)
    p.step('both drafts are removed, and their addresses answer 404 again', gone, removed ? '' : `REMOVE BY HAND: poll ${made.poll?.id ?? 'none'}, page ${made.page?.id ?? 'none'} (${fragmentless(made.poll?.url ?? '')})`)
    if (!gone) exit = 1
  }
  for (const t of tabs) t.close()
  await chrome?.stop().catch(() => {})
  if (!DRY) p.write(OUT, 'Meeting pickers through the real subdomain', ['Dummy people at example.com only, under Preview tickets: test rows, no calendar act, no mail. The two drafts were removed at the end.'])
}
console.log(exit ? `failed; see ${OUT}/report.md` : `all steps passed; pictures and report in ${OUT}`)
process.exit(exit)
