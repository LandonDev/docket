/**
 * Away by workspace, end to end on one isolated windowed instance (src/shared/awaySpaces.ts,
 * src/main/server/away.ts, sessions.ts `awayFor`/`requestApproval`/`interceptAway`,
 * src/renderer/src/chrome/AwayRow.tsx, lib/awayPlace.ts). A scripted fake Anthropic provider
 * behind the loopback gateway makes each thread's first turn call Bash (`touch …`) in a
 * `safe` thread, so the harness asks. Three workspaces: two repos and a job. Proves:
 *   A. Away for the repo in front alone, set from that workspace's own menu: its thread's
 *      ask is allowed with one quiet `allowed` notice, no card, never `waiting`, the file
 *      written; the other repo's thread and the job's thread, asked at the same time, each
 *      get a card (approval-request row, status `waiting`), no file. The foot reads
 *      "Some away" with its track off.
 *   B. Away for the job alone: set by its key, as another computer or its own menu would,
 *      and the repo turned off from the foot's list of workspaces away. The job's thread
 *      decides, both repos' threads ask.
 *   C. A key no workspace has, and a window's own name for this computer, set nothing.
 *   D. One press of the foot from "some": every workspace on; the next press: every one off.
 *   E. Pictures of the foot's row in each state, dark and light, taken from the real window
 *      over CDP (Page.captureScreenshot), and its list open.
 * Run: heavy bun scripts/e2e-away-by-workspace.ts   (needs a built out/)
 * Env: AWAY_SHOTS=<dir> where the PNGs go (default .temp-code/plans/landed/F-away-by-workspace).
 * Nothing touches the real data: its own userData, HOME, Aliax vault and WINVM_DIR
 * under /tmp, its own debug port, TEMP_CODE_REMOTE_PORT=0; it ends only its own pids.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Database } from 'bun:sqlite'
import { freePort, sleep } from './e2e-work-lib'
import { fakeMessage, seedFakeAccount } from './journeys/lib/fakeProvider'
import { schemeSource } from './lib/seedScheme'
import { Window, until } from './journeys/lib/window'
import { awayOnFor, type AwayState } from '../src/shared/away'
import type { AgentEvent } from '../src/shared/events'

const repo = resolve(import.meta.dirname, '..')
const shots = resolve(process.env.AWAY_SHOTS ?? join(repo, '..', '..', '..', '.temp-code/plans/landed/F-away-by-workspace'))
const started = Date.now()
let failures = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

// ── the isolated instance's folders ─────────────────────────────────────
const root = mkdtempSync('/tmp/tc-awk-')
const home = join(root, 'home')
const data = join(root, 'data')
const tmp = join(root, 'tmp')
const work = join(home, 'work')
const noVm = join(root, 'no-vm')
for (const dir of [home, data, tmp, work, noVm, join(home, '.claude'), join(home, '.codex')]) mkdirSync(dir, { recursive: true })
const log = join(root, 'instance.log')
const providerLog = join(root, 'provider.log')
seedFakeAccount(join(data, 'aliax'))

// ── the fake provider: a marked first turn calls Bash, everything else is text ──
type Block = { type: string; text?: string; tool_use_id?: string }
type FakeRequest = { model?: string; messages?: { role: string; content: string | Block[] }[]; tools?: { name: string }[] }
const MARK = /AWAY-PROOF:([a-z0-9-]+)/
let replies = 0
const provider = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname === '/api/oauth/profile') return Response.json({ account: { uuid: 'journey-practice', email: 'practice@example.test' }, organization: { uuid: 'journeys', name: 'Practice' } })
    if (pathname === '/api/oauth/usage') return Response.json({ limits: [] })
    if (pathname === '/v1/messages/count_tokens') return Response.json({ input_tokens: 10 })
    if (pathname !== '/v1/messages' || request.method !== 'POST') return Response.json({ error: 'No such dummy endpoint' }, { status: 404 })
    const body = (await request.json()) as FakeRequest
    const blocks = (body.messages ?? []).filter((m) => m.role === 'user').flatMap((m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content))
    const tag = blocks.map((b) => (b.type === 'text' ? MARK.exec(b.text ?? '')?.[1] : undefined)).find(Boolean)
    const id = tag ? `toolu_away_${tag.replaceAll('-', '_')}` : ''
    const answered = blocks.some((b) => b.tool_use_id === id)
    const tool = tag && !answered && body.tools?.some((t) => t.name === 'Bash') ? { id, name: 'Bash', input: { command: `touch away-${tag}.txt`, description: 'Write the proof file' } } : undefined
    appendFileSync(providerLog, `${new Date().toISOString()} model=${body.model} tag=${tag ?? '-'} answered=${answered} tool=${tool?.name ?? '-'} tools=${(body.tools ?? []).length}\n`)
    return new Response(fakeMessage(body.model ?? 'claude-haiku-5-5', tool, `msg_away_${++replies}`), { headers: { 'content-type': 'text/event-stream' } })
  }
})

// ── the instance: one window, its own host, as the journeys' `win` seat ──
const debug = await freePort()
const env: Record<string, string> = {
  PATH: ['/srv/agents/home/.local/bin', '/srv/agents/home/.bun/bin', process.env.PATH ?? '/usr/bin:/bin'].join(':'),
  LANG: process.env.LANG ?? 'C.UTF-8',
  HOME: home,
  TMPDIR: tmp,
  WINVM_DIR: noVm,
  CLAUDE_CONFIG_DIR: join(home, '.claude'),
  CODEX_HOME: join(home, '.codex'),
  TEMP_CODE_USER_DATA: data,
  TEMP_CODE_HEADLESS: '0',
  TEMP_CODE_REMOTE_PORT: '0',
  TEMP_CODE_DEBUG_PORT: String(debug),
  TEMP_CODE_ALIAX_DATA_DIR: join(data, 'aliax'),
  TEMP_CODE_CLAIM_SHIM: '0',
  TEMP_CODE_WARM_HARNESS: '0',
  TEMP_CODE_FAKE_PROVIDERS: provider.url.origin,
  TEMP_CODE_LIFEOS_URL: 'http://127.0.0.1:0',
  TEMP_CODE_LIFEOS_MCP_URL: 'http://127.0.0.1:0/mcp',
  TEMP_CODE_WORK_ROOT: work,
  TEMP_CODE_WORK_PORT: String(await freePort()),
  AGENT_CLI_CREDENTIAL_STORE: 'file',
  NODE_ENV: 'production',
  SHELL: '/bin/bash'
}
const argv = ['xvfb-run', '-a', '-s', '-screen 0 1440x900x24 -nolisten tcp', 'dbus-run-session', '--', join(repo, 'node_modules', '.bin', 'electron'), '.']
let proc: ChildProcess | null = null
const abort = new AbortController()

/** This run's own processes: every pid whose environment names this run's folder. */
function ownPids(): number[] {
  return readdirSync('/proc').filter((e) => /^\d+$/.test(e)).map(Number).filter((pid) => {
    if (pid === process.pid) return false
    try {
      return readFileSync(`/proc/${pid}/environ`, 'utf8').includes(root + '/')
    } catch {
      return false
    }
  })
}
async function stop(): Promise<void> {
  const group = proc?.pid
  if (group) try { process.kill(-group, 'SIGTERM') } catch { /* gone */ }
  for (let i = 0; i < 20 && ownPids().length; i++) await sleep(250)
  for (const pid of ownPids()) try { process.kill(pid, 'SIGKILL') } catch { /* gone */ }
  if (group) try { process.kill(-group, 'SIGKILL') } catch { /* gone */ }
  provider.stop(true)
}

// ── reading the host's rows ─────────────────────────────────────────────
function rows(sessionId: string): AgentEvent[] {
  const db = new Database(join(data, 'temp-code.db'), { readonly: true })
  try {
    return db.query<{ payload: string }, [string]>('SELECT payload FROM events WHERE session_id = ? ORDER BY seq').all(sessionId).map((r) => JSON.parse(r.payload) as AgentEvent)
  } finally {
    db.close()
  }
}
const awayNotices = (evs: AgentEvent[]) => evs.filter((e): e is Extract<AgentEvent, { type: 'notice' }> => e.type === 'notice' && e.kind === 'away')
const cards = (evs: AgentEvent[]) => evs.filter((e): e is Extract<AgentEvent, { type: 'approval-request' }> => e.type === 'approval-request')
const waited = (evs: AgentEvent[]) => evs.some((e) => e.type === 'status' && e.status === 'waiting')
const finished = (evs: AgentEvent[]) => evs.some((e) => e.type === 'turn-complete')

type Snapshot = { state: AwayState; decided: { threads: { sessionId: string; count: number }[] }; places?: { workspaceId: string; key: string; name: string }[] }

async function main(): Promise<void> {
  proc = spawn(argv[0]!, argv.slice(1), { cwd: repo, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  proc.stdout?.on('data', (b: Buffer) => appendFileSync(log, b))
  proc.stderr?.on('data', (b: Buffer) => appendFileSync(log, b))
  proc.once('exit', (code, signal) => abort.abort(new Error(`the instance exited early (${signal ?? code}); see ${log}`)))

  const page = await Window.attach(debug, abort.signal, undefined, 1280, 800, 180_000)
  const cdp = (page as unknown as { cdp: { send(method: string, params?: object): Promise<unknown> } }).cdp
  const wait = (label: string, ms: number, test: () => unknown | Promise<unknown>) => until(label, ms, test, abort.signal)
  const rpc = async <T>(method: string, params: object = {}): Promise<T> => {
    const r = await page.eval<{ ok: boolean; value?: T; error?: string }>(`(async () => {
      try { return { ok: true, value: await window.__docket.registry.primary().request(${JSON.stringify(method)}, ${JSON.stringify(params)}) } }
      catch (e) { return { ok: false, error: String(e?.message ?? e) } }
    })()`)
    if (!r.ok) throw new Error(`${method}: ${r.error}`)
    return r.value as T
  }
  const ready = async (): Promise<void> => {
    await wait('the window connected to its host', 120_000, () => page.eval<boolean>('!!window.__docket?.registry?.primary()?.connected').catch(() => false))
    await wait('onboarding passed or the rail', 60_000, async () => {
      const skip = await page.centre('[role="dialog"] button', 'Skip')
      if (skip) await page.click(skip)
      return !skip && (await page.centre('button', 'Settings'))
    })
  }
  await ready()
  check('the isolated instance started and its window connected', true, `debug ${debug}, userData ${data}`)

  await rpc('work.set', { enabled: true })
  type Place = { name: string; ws: { id: string; path: string }; scope?: 'work'; key: string }
  const repoAt = async (dir: string, name: string): Promise<{ id: string; path: string }> => {
    const path = join(home, dir)
    mkdirSync(path, { recursive: true })
    return rpc('workspace.create', { path, name })
  }
  const placeOf = async (id: string) => (await rpc<Snapshot>('away.get', { places: true })).places?.find((place) => place.workspaceId === id)
  const keyOf = async (ws: { id: string }): Promise<string> => (await placeOf(ws.id))?.key ?? ''
  const front = await repoAt('code-practice', 'Code practice')
  const other = await repoAt('code-other', 'Other code')
  // A job with no sector: one with a sector is made only once its LifeOS sector has been reviewed on its host.
  const job = await rpc<{ id: string; path: string }>('workspace.create', { kind: 'work', name: 'Away Work' })
  const places: Place[] = [
    { name: 'the repo in front', ws: front, key: await keyOf(front) },
    { name: 'the other repo', ws: other, key: await keyOf(other) },
    { name: 'the job', ws: job, scope: 'work', key: await keyOf(job) }
  ]
  check('the host names each workspace by its own key', /^code:[^:]+:.+$/.test(places[0]!.key) && /^code:[^:]+:.+$/.test(places[1]!.key) && places[0]!.key !== places[1]!.key && /^job:[^:]+:.+$/.test(places[2]!.key), places.map((p) => p.key).join(' | '))
  check('the host answers no key for a workspace it does not hold', (await placeOf('no-such-workspace')) === undefined)
  check('the host names each workspace as its key names it', (await placeOf(front.id))?.name === 'Code practice' && (await placeOf(job.id))?.name === 'Away Work')

  const ROW = '[data-menu-id="away"]'
  const SWITCH = `${ROW} [role="switch"]`
  await wait('the Away row', 30_000, () => page.eval<boolean>(`!!document.querySelector(${JSON.stringify(SWITCH)})`))
  const label = (): Promise<string> => page.eval<string>(`document.querySelector(${JSON.stringify(ROW)})?.textContent?.trim() ?? ''`)
  const checked = (): Promise<string> => page.eval<string>(`document.querySelector(${JSON.stringify(SWITCH)}).getAttribute('aria-checked')`)
  /** Which of the three workspaces the host holds away, in order, and Chats after them. */
  const held = async (): Promise<string> => {
    const { state } = await rpc<Snapshot>('away.get')
    return [...places.map((p) => p.key), 'chats', 'workChats'].map((key) => (awayOnFor(state, key) ? '1' : '0')).join('')
  }
  const off = (): Promise<void> => page.hover({ x: 900, y: 400 })
  const menuPick = async (text: string): Promise<void> => {
    const at = await page.steadyPoint('the Away row', () => page.centre(SWITCH))
    await page.click(at, 1, 'right')
    await page.clickOn('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]', text)
    await wait('the menu to close', 5_000, () => page.eval<boolean>(`![...document.querySelectorAll('[role="menu"]')].some((m) => m.getClientRects().length && !m.hasAttribute('data-ending-style'))`))
  }
  check('Away starts off for every workspace', (await held()) === '00000', await label())

  // The repo comes in front: its own Away is in its workspace menu, once its computer has said its key.
  await page.clickOn('[data-rail-row] button', 'Code practice')
  /** The Away row of the workspace in front, in its own menu: a pick flips that workspace alone. */
  const workspaceAway = async (): Promise<void> => {
    const menuOpen = () => page.eval<boolean>(`[...document.querySelectorAll('[role="menu"]')].some((m) => m.getClientRects().length && !m.hasAttribute('data-ending-style'))`)
    for (let attempt = 1; ; attempt++) {
      await page.clickOn('[aria-label="Workspace options"]')
      await wait('the workspace menu', 15_000, menuOpen)
      await sleep(300)
      // The row is there once this workspace's computer has said its key; until then the menu has none.
      if (await page.centre('[role="menuitemcheckbox"]', 'Away')) break
      await page.key('Escape')
      await wait('the menu to close', 5_000, async () => !(await menuOpen()))
      if (attempt === 20) throw new Error('the workspace menu never offered Away')
      await sleep(1_000)
    }
    await page.clickOn('[role="menuitemcheckbox"]', 'Away')
    await wait('the menu to close', 5_000, async () => !(await menuOpen()))
  }

  /** One round: a thread in each workspace, all sent their marked turn together; only `awayAt`'s may decide. */
  const round = async (tag: string, awayAt: number): Promise<void> => {
    const threads = [] as { place: Place; id: string; file: string }[]
    for (const [i, place] of places.entries()) {
      const { id } = await rpc<{ id: string }>('session.create', { workspaceId: place.ws.id, title: `${place.name} ${tag}`, provider: 'claude', model: 'claude-haiku-5-5', reasoning: 'low', permission: 'safe', threadType: 'chat', ...(place.scope ? { scope: place.scope } : {}) })
      threads.push({ place, id, file: join(place.ws.path, `away-${tag}-${i}.txt`) })
    }
    const scopes = new Database(join(data, 'temp-code.db'), { readonly: true })
    const scopeOf = (id: string) => scopes.query<{ scope: string | null }, [string]>('SELECT scope FROM sessions WHERE id = ?').get(id)?.scope ?? null
    check(`[${tag}] the threads' scopes: the repos' not 'work', the job's 'work'`, threads.every((t) => (scopeOf(t.id) === 'work') === (t.place.scope === 'work')), threads.map((t) => scopeOf(t.id)).join(' / '))
    scopes.close()
    const t0 = Date.now()
    await Promise.all(threads.map((t, i) => rpc('session.send', { sessionId: t.id, text: `This is a test of the app. AWAY-PROOF:${tag}-${i}` })))
    const away = threads[awayAt]!
    const asking = threads.filter((_, i) => i !== awayAt)
    try {
      await wait(`[${tag}] the away thread's turn and the other threads' cards`, 180_000, () => finished(rows(away.id)) && asking.every((t) => cards(rows(t.id)).length > 0 && waited(rows(t.id))))
    } catch (e) {
      check(`[${tag}] every thread settled`, false, String(e))
    }
    const a = rows(away.id)
    const allowed = awayNotices(a).filter((n) => n.away?.kind === 'allowed')
    check(`[${tag}] ${away.place.name}: its ask was allowed with one quiet 'allowed' notice`, allowed.length === 1, allowed.map((n) => n.message).join(' | ') || JSON.stringify(awayNotices(a)))
    check(`[${tag}] ${away.place.name}: no approval-request row`, cards(a).length === 0)
    check(`[${tag}] ${away.place.name}: never 'waiting'`, !waited(a), a.filter((e) => e.type === 'status').map((e) => (e as { status: string }).status).join(','))
    check(`[${tag}] ${away.place.name}: the turn finished and the Bash call ran (file written)`, finished(a) && existsSync(away.file), away.file)
    const tally = (await rpc<Snapshot>('away.get')).decided.threads
    check(`[${tag}] the tally counts ${away.place.name}'s thread alone`, tally.some((t) => t.sessionId === away.id && t.count >= 1) && !asking.some((t) => tally.some((row) => row.sessionId === t.id)), JSON.stringify(tally))
    for (const t of asking) {
      const b = rows(t.id)
      check(`[${tag}] ${t.place.name}: its ask is a card (approval-request row for Bash)`, cards(b).length === 1 && cards(b)[0]!.toolName === 'Bash', cards(b).map((c) => c.toolName).join(','))
      check(`[${tag}] ${t.place.name}: status 'waiting'`, waited(b))
      check(`[${tag}] ${t.place.name}: no away notice, no file while it waits`, awayNotices(b).length === 0 && !existsSync(t.file))
      // Settle the waiting thread so nothing is left hanging: deny its card.
      const card = cards(b)[0]
      if (card) {
        await rpc('session.approve', { sessionId: t.id, requestId: card.requestId, allow: false })
        await wait(`[${tag}] ${t.place.name}'s thread to finish after the deny`, 60_000, () => finished(rows(t.id))).catch(() => {})
      }
    }
    console.log(`      round ${tag} took ${((Date.now() - t0) / 1000).toFixed(1)} s`)
  }

  // ── A. the repo in front alone, from its own menu ──
  console.log('\n[A] Away for the repo in front alone, from its workspace menu')
  await workspaceAway()
  await wait('the host to hold the repo in front alone', 10_000, async () => (await held()) === '10000')
  check('the menu set Away for the repo in front alone on the host', (await held()) === '10000', await held())
  await wait('the foot to say some', 10_000, async () => (await label()) === 'Some away')
  check('the foot reads "Some away" and its switch is off', (await label()) === 'Some away' && (await checked()) === 'false', await label())
  await round('a', 0)

  // ── B. the job alone: on by its key, the repo off from the foot's list ──
  console.log('\n[B] Away for the job alone: set by its key; the repo turned off from the foot\'s list')
  await rpc('away.set', { space: { key: places[2]!.key, on: true } })
  await menuPick('Code practice')
  await wait('the host to hold the job alone', 10_000, async () => (await held()) === '00100')
  check('the job alone is away on the host', (await held()) === '00100', await held())
  check('the foot still reads "Some away"; its switch is off', (await label()) === 'Some away' && (await checked()) === 'false', await label())
  await round('b', 2)

  // ── C. keys that name no workspace set nothing ──
  console.log('\n[C] a key no workspace has, and a window\'s own name for this computer')
  const before = await held()
  await rpc('away.set', { space: { key: 'repo', on: true } }).catch(() => {})
  await rpc('away.set', { space: { key: 'code:local:w1', on: true } }).catch(() => {})
  check('neither changed any workspace', (await held()) === before, await held())

  // ── D. all workspaces, by one press of the foot ──
  console.log('\n[D] one press of the foot from "some": every workspace on; the next: every one off')
  await page.clickOn(SWITCH)
  await wait('the host to hold every workspace', 10_000, async () => (await held()) === '11111')
  check('one press set every workspace away', (await held()) === '11111', await held())
  check('the foot reads "Away" and its switch is on', (await label()) === 'Away' && (await checked()) === 'true', await label())
  const older = (await rpc<Snapshot>('away.get')).state
  check('a reader one release behind is told both kinds are on', older.enabled === true && older.code === true && older.work === true, JSON.stringify({ enabled: older.enabled, code: older.code, work: older.work }))
  await page.clickOn(SWITCH)
  await wait('the host to hold none', 10_000, async () => (await held()) === '00000')
  check('the next press turned every workspace off', (await held()) === '00000' && (await label()) === 'Away' && (await checked()) === 'false', await label())

  // ── E. pictures of the foot, in the real window ──
  console.log('\n[E] the foot in each state, dark and light')
  mkdirSync(shots, { recursive: true })
  const clip = () => page.eval<{ x: number; y: number; width: number; height: number }>(`(() => {
    const row = document.querySelector(${JSON.stringify(ROW)});
    const foot = row.parentElement;
    const r = foot.getBoundingClientRect();
    const pad = 8;
    return { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: r.width + pad * 2, height: r.height + pad * 2 };
  })()`)
  const shoot = async (name: string): Promise<void> => {
    const c = await clip()
    const { data: png } = (await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...c, scale: 2 } })) as { data: string }
    writeFileSync(join(shots, name), Buffer.from(png, 'base64'))
  }
  const some = places[2]!.key
  const STATES = [
    { name: 'off', set: [{ enabled: false }], text: 'Away', on: false },
    { name: 'some', set: [{ enabled: false }, { space: { key: some, on: true } }], text: 'Some away', on: false },
    { name: 'all', set: [{ enabled: true }], text: 'Away', on: true }
  ] as const
  for (const theme of ['dark', 'light'] as const) {
    // Light or dark is each workspace's own (scripts/lib/seedScheme.ts): the repo in front wears what it is given, with no reload.
    await page.eval(schemeSource({ code: theme, work: theme }))
    await wait(`the window to wear ${theme}`, 15_000, () => page.eval<boolean>(`document.documentElement.classList.contains('theme-light') === ${theme === 'light'}`)).catch(() => {})
    const isLight = await page.eval<boolean>(`document.documentElement.classList.contains('theme-light')`)
    check(`the window is in ${theme}`, isLight === (theme === 'light'))
    for (const s of STATES) {
      for (const params of s.set) await rpc('away.set', params)
      await wait(`the row to read "${s.text}"`, 10_000, async () => (await label()) === s.text && (await checked()) === String(s.on))
      await off()
      await sleep(400)
      await shoot(`away-${s.name}-${theme}.png`)
      check(`picture: ${s.name} ${theme}`, (await label()) === s.text, `away-${s.name}-${theme}.png`)
    }
    // The row's list open, every workspace away: each is listed, ticked.
    const at = await page.steadyPoint('the Away row', () => page.centre(SWITCH))
    await page.click(at, 1, 'right')
    await wait('the row\'s list', 5_000, () => page.centre('[role="menuitemcheckbox"], [role="menuitem"]', 'Away Work'))
    await sleep(400)
    const menu = await page.eval<{ x: number; y: number; width: number; height: number }>(`(() => {
      const m = [...document.querySelectorAll('[role="menu"]')].find((e) => e.getClientRects().length).getBoundingClientRect();
      const f = document.querySelector(${JSON.stringify(ROW)}).parentElement.getBoundingClientRect();
      const x = Math.min(m.x, f.x) - 8, y = Math.min(m.y, f.y) - 8;
      return { x: Math.max(0, x), y: Math.max(0, y), width: Math.max(m.right, f.right) - x + 8, height: Math.max(m.bottom, f.bottom) - y + 8 };
    })()`)
    const { data: png } = (await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...menu, scale: 2 } })) as { data: string }
    writeFileSync(join(shots, `away-menu-${theme}.png`), Buffer.from(png, 'base64'))
    await page.key('Escape')
  }
  await rpc('away.set', { enabled: false })
  page.close()
}

try {
  await main()
} catch (e) {
  check('the proof ran to its end', false, e instanceof Error ? (e.stack ?? e.message) : String(e))
} finally {
  await stop()
  const left = ownPids()
  check('no process of this run is left', left.length === 0, left.join(','))
  if (!failures && process.env.AWAY_KEEP !== '1') rmSync(root, { recursive: true, force: true })
  else console.log(`kept ${root} (instance.log, provider.log)`)
}
console.log(`\n${failures ? `${failures} FAILED` : 'all passed'} in ${((Date.now() - started) / 1000).toFixed(0)} s; pictures in ${shots}`)
process.exit(failures ? 1 : 0)
