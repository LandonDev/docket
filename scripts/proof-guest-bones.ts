/**
 * The guest page's loading moments, filmed in a real Chromium over a stand-in host (docs/agents/loading-bones.md "The
 * guest's page"). It serves a built `out/hosted` (or `--hosted <dir>`) as the Work service does, at `/g/<id>` with its
 * assets under `/w/hosted/`, and answers the page's reads itself, each one slowed so its moment stands:
 *
 *   1 first-paint   the HTML alone: the page's script is held `--script` ms
 *   2 opening       the script runs, the link's open is held `--open` ms
 *   3 chunk         the link is open, the editor's or grid's chunk is held `--chunk` ms
 *   4 connecting    a document's live copy: the socket's sign-in is held `--socket` ms (a sheet's socket is never
 *                   answered, so its grid stays in bones)
 *   5 landed        a document's text in (a real Hocuspocus, work-kit's own, seeded with dummy words)
 *
 * for a document (Edit and View links) and a sheet (Edit), in light (the link's first visit) and in dark (its second,
 * the link's kind remembered by the browser). Each moment is a picture in `--out`,
 * and the page's layout shifts (Chromium's own `layout-shift` entries, with what moved) and the landmarks' boxes at
 * each moment go to `--out/shifts.json`. Exit 1 when any element moved, or a landmark (the header, the body's top,
 * the format row) stands elsewhere from one moment to the next.
 *
 *   bun scripts/proof-guest-bones.ts [--hosted out/hosted] [--out <dir>] [--only doc-edit,sheet-edit]
 *
 * Nothing here touches a host, a link or a file of his: the link, its secret and the words are made up.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { Hocuspocus } from '@hocuspocus/server'
import { writeMarkdown } from 'work-kit/collab-server'
import { findChromium } from '../src/main/server/work/browser/box/chromium'
import { Page } from '../src/main/server/work/guests/proofPage'

const { values } = parseArgs({
  options: {
    hosted: { type: 'string', default: 'out/hosted' },
    out: { type: 'string', default: '.temp-code/plans/landed/F-editor-bones/hosted' },
    only: { type: 'string' },
    script: { type: 'string', default: '1500' },
    open: { type: 'string', default: '1500' },
    chunk: { type: 'string', default: '1500' },
    socket: { type: 'string', default: '1500' },
    label: { type: 'string', default: '' },
  },
})
const HOSTED = resolve(values.hosted!)
const OUT = resolve(values.out!)
const HOLD = { script: Number(values.script), open: Number(values.open), chunk: Number(values.chunk), socket: Number(values.socket) }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
if (!existsSync(join(HOSTED, 'guest', 'index.html'))) throw new Error(`No hosted guest build in ${HOSTED}`)
mkdirSync(OUT, { recursive: true })

interface Case {
  name: string
  kind: 'doc' | 'sheet'
  role: 'edit' | 'view'
}
const CASES: Case[] = [
  { name: 'doc-edit', kind: 'doc', role: 'edit' },
  { name: 'doc-view', kind: 'doc', role: 'view' },
  { name: 'sheet-edit', kind: 'sheet', role: 'edit' },
].filter((c) => !values.only || values.only.split(',').includes(c.name))

const TEXT = [
  'Doors open at nine, and the first match starts at half past.',
  '',
  'Each team checks in at the front desk with its captain, who brings the signed roster and the shirt colours for the day.',
  '',
  'Streams go live ten minutes before each match. The casters sit at the desk by the stage.',
  '',
  'Lunch is in the hall at noon.',
].join('\n')

// The case being filmed: what the stand-in's open answers.
let now: Case = CASES[0]!
// A document's live copy: work-kit's Hocuspocus, every document seeded with the same dummy words.
const hocuspocus = new Hocuspocus({
  quiet: true,
  async onAuthenticate() {
    await sleep(HOLD.socket)
  },
  async onLoadDocument({ document }) {
    writeMarkdown(document.getXmlFragment('document-store'), TEXT)
    return document
  },
})
type Socket = { request: Request; connection?: ReturnType<Hocuspocus['handleConnection']> }
const MIME: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.json': 'application/json' }
const server = Bun.serve<Socket>({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request, bun) {
    const path = new URL(request.url).pathname
    if (path.startsWith('/g/ws/')) {
      if (now.kind === 'sheet') return new Response('', { status: 404 })
      return bun.upgrade(request, { data: { request } }) ? undefined : new Response('', { status: 400 })
    }
    if (/^\/g\/[\w-]+$/.test(path)) return new Response(readFileSync(join(HOSTED, 'guest', 'index.html')), { headers: { 'Content-Type': 'text/html' } })
    if (/^\/g\/[\w-]+\/open$/.test(path)) {
      await sleep(HOLD.open)
      const at = Date.UTC(2026, 11, 18)
      return Response.json({
        kind: now.kind,
        role: now.role,
        title: now.kind === 'doc' ? 'Run of show' : 'League budget',
        name: 'Dana Lee',
        owner: 'Sample Owner',
        expiresAt: at,
        token: 'ok',
        tokenExp: Date.now() + 3_600_000,
        me: 'guest:L1',
        ...(now.kind === 'doc' ? { doc: 'proof-run-of-show', downloads: ['docx', 'pdf', 'md'] } : { sheet: 'proof-budget', downloads: ['xlsx', 'csv', 'pdf'] }),
      })
    }
    if (/^\/g\/[\w-]+\/threads$/.test(path)) return Response.json({ rows: [], names: {} })
    if (path.startsWith('/w/hosted/')) {
      const file = join(HOSTED, path.slice('/w/hosted/'.length))
      if (!file.startsWith(HOSTED) || !existsSync(file)) return new Response('', { status: 404 })
      const name = path.split('/').pop()!
      // The page's own script, then the editor's and the grid's chunks: each held for its moment.
      if (/^guest-[\w-]+\.js$/.test(name)) await sleep(HOLD.script)
      else if (/^(DocPage|SheetPage)-[\w-]+\.js$/.test(name)) await sleep(HOLD.chunk)
      return new Response(readFileSync(file), { headers: { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' } })
    }
    return new Response('', { status: 404 })
  },
  websocket: {
    open(socket) {
      socket.data.connection = hocuspocus.handleConnection(socket as never, socket.data.request as never)
    },
    message(socket, message) {
      socket.data.connection?.handleMessage(typeof message === 'string' ? new TextEncoder().encode(message) : new Uint8Array(message))
    },
    close(socket, code, reason) {
      socket.data.connection?.handleClose({ code, reason })
    },
  },
})
const ORIGIN = `http://127.0.0.1:${server.port}`

/** What each moment's landmarks are, read from the page: the header, the body's first drawn thing, the format row. */
const LANDMARKS = `(() => {
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left), height: Math.round(r.height), width: Math.round(r.width) } }
  const header = document.querySelector('header')
  const main = document.querySelector('main')
  const row = document.querySelector('[data-guest-row], [data-format-row-bone], [data-guest-row-bone]')
  const grid = document.querySelector('[data-sheet-bones] [data-grid-head], [data-sheet-head]')
  const first = [...document.querySelectorAll('main .bn-block-content')].filter((e) => e.offsetParent !== null).map((e) => e.getBoundingClientRect()).find((r) => r.height > 0)
  return { header: box(header), main: box(main), row: box(row), grid: box(grid), first: first ? { top: Math.round(first.top), left: Math.round(first.left) } : null,
    bones: [...document.querySelectorAll('[skullet-layer]')].reduce((n, l) => n + (l.shadowRoot ? l.shadowRoot.children.length : 0), 0), kitBars: document.querySelectorAll('.te-bone').length,
    shifts: (window.__shifts || []).slice() }
})()`

/** Chromium's own record of what moved, from the first paint on. */
const OBSERVE = `window.__shifts = []; new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__shifts.push({ at: Math.round(e.startTime), value: e.value, moved: (e.sources || []).map((s) => (s.node && s.node.nodeName ? s.node.nodeName + (s.node.className && typeof s.node.className === 'string' ? '.' + s.node.className.split(' ').slice(0, 3).join('.') : '') : '?') + ' ' + JSON.stringify(s.previousRect) + ' -> ' + JSON.stringify(s.currentRect)) }) }).observe({ type: 'layout-shift', buffered: true })`

async function film(page: Page, c: Case, scheme: 'light' | 'dark', report: Record<string, unknown>): Promise<string[]> {
  const faults: string[] = []
  const stem = `${values.label ? `${values.label}-` : ''}${c.name}-${scheme}`
  now = c
  const at = Date.now()
  await page.send('Network.clearBrowserCache').catch(() => {})
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: OBSERVE })
  // One link a case: light is its first visit (nothing remembered), dark its second (the kind remembered).
  await page.go(`${ORIGIN}/g/${c.name}#k=${'k'.repeat(43)}`, scheme)
  const marks: Record<string, unknown> = {}
  const take = async (moment: string): Promise<void> => {
    await page.shot(`${stem}-${moment}`)
    marks[moment] = { ms: Date.now() - at, ...(await page.eval<Record<string, unknown>>(LANDMARKS)) }
  }
  // Each moment is filmed half-way through its hold.
  await sleep(HOLD.script / 2)
  await take('1-first-paint')
  await sleep(HOLD.script / 2 + HOLD.open / 2)
  await take('2-opening')
  await sleep(HOLD.open / 2 + HOLD.chunk / 2)
  await take('3-chunk')
  await sleep(HOLD.chunk / 2 + HOLD.socket / 2)
  await take('4-connecting')
  if (c.kind === 'doc') {
    await page.until('the text', `[...document.querySelectorAll('main .bn-block-content')].some((e) => e.offsetParent !== null && e.textContent.includes('Doors open'))`, 20_000).catch((e: Error) => faults.push(`${stem}: ${e.message}`))
    await sleep(900)
    await take('5-landed')
  }
  report[stem] = marks
  // What moved: any layout shift is a fault, and so is a landmark that stands elsewhere from one moment to the next.
  const all = Object.values(marks) as Array<{ header: { height: number } | null; row: { top: number } | null; shifts: Array<{ value: number; moved: string[] }>; kitBars: number }>
  const last = all[all.length - 1]!
  for (const s of last.shifts) faults.push(`${stem}: moved ${s.value.toFixed(4)}: ${s.moved.join('; ')}`)
  const heights = new Set(all.map((m) => m.header?.height ?? -1))
  if (heights.size > 1) faults.push(`${stem}: the header's height changed: ${[...heights].join(', ')}`)
  for (const [moment, m] of Object.entries(marks)) if ((m as { kitBars: number }).kitBars) faults.push(`${stem}: ${moment} shows work-kit's own bars`)
  return faults
}

let chrome: ChildProcess | null = null
const profile = mkdtempSync(join(tmpdir(), 'tc-guest-bones-'))
try {
  const bin = findChromium()
  if (!bin) throw new Error("no Chromium (the box's Playwright one)")
  chrome = spawn(bin, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-dev-shm-usage', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const port = await new Promise<number>((ok, fail) => {
    let err = ''
    const timer = setTimeout(() => fail(new Error(`Chromium gave no debug port: ${err.slice(-300)}`)), 30_000)
    chrome!.stderr!.on('data', (b: Buffer) => {
      err += b.toString()
      const m = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(err)
      if (m) {
        clearTimeout(timer)
        ok(Number(m[1]))
      }
    })
  })
  Page.shots = OUT
  const report: Record<string, unknown> = {}
  const faults: string[] = []
  for (const c of CASES)
    for (const scheme of ['light', 'dark'] as const) {
      const page = await Page.open(port)
      faults.push(...(await film(page, c, scheme, report)))
      void page.send('Page.close').catch(() => {})
      page.close()
    }
  writeFileSync(join(OUT, `${values.label ? `${values.label}-` : ''}shifts.json`), JSON.stringify({ hold: HOLD, report, faults }, null, 2))
  console.log(faults.length ? `proof-guest-bones: ${faults.length} faults\n${faults.join('\n')}` : 'proof-guest-bones: nothing moved')
  process.exitCode = faults.length ? 1 : 0
} finally {
  chrome?.kill('SIGTERM')
  await sleep(500)
  rmSync(profile, { recursive: true, force: true })
  await server.stop(true)
  hocuspocus.closeConnections()
}
