/**
 * Reproducible desktop engine bench (Electron WebContentsView + lookLive fence + Electron debugger) for B7.
 * Measures real DesktopBrowser tool calls across five chores:
 * - chore1: preview shop checkout coupon (openTool + actTool, with per-leg timings)
 * - docs400: 400-section docs page (openTool + readTool({ full: true }))
 * - choreFetch: click triggering a 100 ms fetch (openTool + actTool, verifies reply is in the diff)
 * - choreTimer: click rendering after setTimeout(..., 80) with zero network (openTool + actTool)
 * - chore9: take over, refused read, hand back, fresh read
 *
 * Bundle and run isolated under xvfb on Linux (or directly with electron on macOS):
 *   bunx esbuild scripts/e2e-browser-desktop-bench.ts --bundle --platform=node --format=cjs --external:electron --outfile=/tmp/desktop-bench.cjs
 *   env -u TEMP_CODE_HUB_URL -u TEMP_CODE_HUB_TOKEN -u TEMP_CODE_HUB_SECRET -u TEMP_CODE_APNS_KEY -u TEMP_CODE_APNS_TOPIC \
 *     TEMP_CODE_USER_DATA=/tmp/d-bench/user TEMP_CODE_ALIAX_DATA_DIR=/tmp/d-bench/aliax \
 *     BENCH_RUNS=5 BENCH_OUT=/tmp/desktop-bench.json \
 *     xvfb-run -a ./node_modules/.bin/electron --no-sandbox --disable-gpu --disable-dev-shm-usage /tmp/desktop-bench.cjs
 */
import { app, BrowserWindow } from 'electron'
import { createServer } from 'node:http'
import { writeFileSync } from 'node:fs'
import { DesktopBrowser } from '../src/main/server/browser/desktop/engine'
import { setLookPorts } from '../src/main/server/lookPorts'
import { parseObservation } from '../src/shared/computer/observation'

const SHOP = `<!doctype html><title>Checkout</title><main><h1>Checkout</h1>
<p>Linen apron <span>$48.00</span></p><p>Oak spoon set <span>$32.00</span></p>
<label>Coupon <input aria-label="Coupon" id="c"></label><button onclick="apply()">Apply</button>
<p>Subtotal $80.00</p><p id="t">Total $80.00</p><button>Pay now</button>
${Array.from({ length: 40 }, (_, i) => `<p>Shipping note ${i}</p>`).join('')}</main>
<script>function apply(){ if (document.getElementById('c').value.trim()==='SPRING20') document.getElementById('t').textContent='Total $64.00' }</script>`

const DOCS = `<!doctype html><title>Docs</title><main><h1>Configuration</h1>${Array.from({ length: 400 }, (_, i) => (i === 317 ? '<h2>Timeouts</h2><p>The default request timeout is 42 seconds.</p>' : `<h2>Option ${i}</h2><p>Option ${i} controls part ${i} of the pipeline.</p>`)).join('')}</main>`

const SIGNIN = `<!doctype html><title>Sign in</title><main><h1>Sign in</h1><label>Email <input aria-label="Email"></label><label>Password <input type="password" aria-label="Password"></label><button>Continue</button></main>`

const FETCH_CLICK = `<!doctype html><title>Fetch click</title><main>
<button id="go" type="button" onclick="fetch('/slow-json?ms=100').then(r=>r.text()).then(t=>{document.getElementById('out').textContent=t})">Load data</button>
<p id="out">idle</p></main>`

const TIMER_CLICK = `<!doctype html><title>Timer click</title><main>
<button id="go" type="button" onclick="setTimeout(()=>{document.getElementById('out').textContent='Timer reply 80'},80)">Render later</button>
<p id="out">idle</p></main>`

const RUNS = Number(process.env['BENCH_RUNS'] ?? 5)
const OUT = process.env['BENCH_OUT'] ?? ''
const q = (xs: number[], at: number): number => Math.round([...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * at))]!)

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 800, show: true })
  await win.loadURL('data:text/html,<h1>Docket bench host</h1>')
  const srv = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (u.pathname === '/slow-json') {
      const ms = Number(u.searchParams.get('ms') ?? '100')
      setTimeout(() => res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end(`Fetched reply ${ms}`), ms)
      return
    }
    const body =
      u.pathname === '/docs'
        ? DOCS
        : u.pathname === '/signin'
          ? SIGNIN
          : u.pathname === '/fetch-click'
            ? FETCH_CLICK
            : u.pathname === '/timer-click'
              ? TIMER_CLICK
              : SHOP
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as { port: number }).port
  setLookPorts({
    read: () => [{ port, host: '127.0.0.1', key: `row-bench-${port}`, sessionId: 't1' }],
    refresh: async () => {}
  })
  const engine = new DesktopBrowser(() => null, null)
  // Seat every newly opened page in the window's browser pane, as BrowserSeat does in One Docket
  engine.on('opened', (_threadId: string, pageId: string) => {
    void engine.show(pageId, win, { x: 0, y: 0, width: 1280, height: 800 })
  })

  const chore1: number[] = []
  const docsChore: number[] = []
  const fetchChore: number[] = []
  const fetchAct: number[] = []
  const timerChore: number[] = []
  const timerAct: number[] = []
  const chore9: number[] = []
  const openLegs = { wall: [] as number[], engine: [] as number[], settle: [] as number[], read: [] as number[], bytes: [] as number[] }
  const actLegs = { wall: [] as number[], engine: [] as number[], settle: [] as number[], read: [] as number[], bytes: [] as number[] }
  const docsReadLegs = { openRead: [] as number[], fullRead: [] as number[] }

  const refOf = (text: string, name: string, role?: string): number => {
    const bodyText = text.split('\n').slice(1).join('\n')
    const lines = parseObservation(bodyText).lines
    return (lines.find((l) => l.type === 'element' && l.name === name && (!role || l.role === role)) as { index: number }).index
  }

  try {
    const warm = await engine.openTool('t1', { port })
    if (!warm.text.includes('Checkout')) throw new Error('warmup failed: ' + warm.text)
    engine.closeThread('t1')

    for (let i = 0; i < RUNS; i++) {
      // Chore 1: preview check (2 calls)
      const c1t0 = performance.now()
      const o0 = performance.now()
      const open = await engine.openTool('t1', { port })
      openLegs.wall.push(performance.now() - o0)
      openLegs.engine.push(open.timing.engineMs)
      openLegs.settle.push(open.timing.settleMs)
      openLegs.read.push(open.timing.readMs)
      openLegs.bytes.push(open.timing.bytes)
      const a0 = performance.now()
      const act = await engine.actTool('t1', { steps: [{ do: 'fill', ref: refOf(open.text, 'Coupon', 'input'), text: 'SPRING20' }, { do: 'click', ref: refOf(open.text, 'Apply', 'button') }] })
      actLegs.wall.push(performance.now() - a0)
      actLegs.engine.push(act.timing.engineMs)
      actLegs.settle.push(act.timing.settleMs)
      actLegs.read.push(act.timing.readMs)
      actLegs.bytes.push(act.timing.bytes)
      if (!act.text.includes('$64.00')) throw new Error('chore 1 failed: ' + act.text)
      chore1.push(performance.now() - c1t0)
      engine.closeThread('t1')

      // Docs (400 sections): open + full read (2 calls)
      const dt0 = performance.now()
      const dOpen = await engine.openTool('t1', { port, path: '/docs' })
      const dFull = await engine.readTool('t1', { full: true })
      if (!dOpen.text.includes('Option 0') || !dFull.text.includes('Option 150')) throw new Error('docs failed')
      docsChore.push(performance.now() - dt0)
      docsReadLegs.openRead.push(dOpen.timing.readMs)
      docsReadLegs.fullRead.push(dFull.timing.readMs)
      engine.closeThread('t1')

      // Chore Fetch: click running fetch('/slow-json?ms=100') (2 calls)
      const ft0 = performance.now()
      const fOpen = await engine.openTool('t1', { port, path: '/fetch-click' })
      const fa0 = performance.now()
      const fAct = await engine.actTool('t1', { steps: [{ do: 'click', ref: refOf(fOpen.text, 'Load data', 'button') }] })
      if (!fAct.text.includes('Fetched reply 100')) throw new Error('choreFetch failed: ' + fAct.text)
      fetchAct.push(performance.now() - fa0)
      fetchChore.push(performance.now() - ft0)
      engine.closeThread('t1')

      // Chore Timer: click rendering after setTimeout(..., 80) with zero network (2 calls)
      const tt0 = performance.now()
      const tOpen = await engine.openTool('t1', { port, path: '/timer-click' })
      const ta0 = performance.now()
      const tAct = await engine.actTool('t1', { steps: [{ do: 'click', ref: refOf(tOpen.text, 'Render later', 'button') }] })
      if (!tAct.text.includes('Timer reply 80')) throw new Error('choreTimer failed: ' + tAct.text)
      timerAct.push(performance.now() - ta0)
      timerChore.push(performance.now() - tt0)
      engine.closeThread('t1')

      // Chore 9: take over, refused read, hand back, fresh read (3 calls)
      const c9t0 = performance.now()
      const sOpen = await engine.openTool('t1', { port, path: '/signin' })
      const pid = engine.pagesOf('t1')[0]!.id
      await engine.take(pid, 'win-1')
      const held = await engine.readTool('t1', {})
      await engine.handBack(pid, 'win-1')
      const back = await engine.readTool('t1', {})
      if (!held.text.includes('He is driving') || !back.text.includes('He handed the page back') || !sOpen.text.includes('Password')) {
        throw new Error('chore 9 failed')
      }
      chore9.push(performance.now() - c9t0)
      engine.closeThread('t1')
    }

    const result = {
      runs: RUNS,
      chore1: { p50: q(chore1, 0.5), p95: q(chore1, 0.95) },
      docs400: { p50: q(docsChore, 0.5), p95: q(docsChore, 0.95), openReadP50: q(docsReadLegs.openRead, 0.5), fullReadP50: q(docsReadLegs.fullRead, 0.5) },
      choreFetch: { wallP50: q(fetchChore, 0.5), wallP95: q(fetchChore, 0.95), actP50: q(fetchAct, 0.5), actP95: q(fetchAct, 0.95) },
      choreTimer: { wallP50: q(timerChore, 0.5), wallP95: q(timerChore, 0.95), actP50: q(timerAct, 0.5), actP95: q(timerAct, 0.95) },
      chore9: { p50: q(chore9, 0.5), p95: q(chore9, 0.95) },
      open: { wallP50: q(openLegs.wall, 0.5), wallP95: q(openLegs.wall, 0.95), engineP50: q(openLegs.engine, 0.5), settleP50: q(openLegs.settle, 0.5), readP50: q(openLegs.read, 0.5), bytesP50: q(openLegs.bytes, 0.5) },
      act: { wallP50: q(actLegs.wall, 0.5), wallP95: q(actLegs.wall, 0.95), engineP50: q(actLegs.engine, 0.5), settleP50: q(actLegs.settle, 0.5), readP50: q(actLegs.read, 0.5), bytesP50: q(actLegs.bytes, 0.5) }
    }
    console.log(JSON.stringify(result))
    if (OUT) writeFileSync(OUT, `${JSON.stringify(result, null, 2)}\n`)
  } finally {
    engine.closeThread('t1')
    srv.close()
    process.exit(0)
  }
}).catch((err) => {
  console.error(err)
  process.exit(1)
})
