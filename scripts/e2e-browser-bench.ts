/**
 * The browser bench (plan r7-browser §9; docs/agents/browser.md "The bench"): the engine's own legs and the bytes a
 * thread is given, on a real Chromium, for:
 * - chore 1: shop checkout coupon (2 calls: open + act diff)
 * - chore 2: cross-site OOPIF frame form submit (2 calls)
 * - choreFetch: click triggering a 100 ms fetch that updates #out (ACT settle; catches premature quiet)
 * - choreTimer: click rendering after setTimeout(..., 80) with zero network (ACT settle; catches premature quiet)
 * - choreSlowPost: 600 ms form POST under COMPUTER_WAIT.action (catches dropped nav/network or shortened wait)
 * - choreDocs400: 400-section docs page (open + full read, measuring AX + snapshot + format legs)
 * - chore 9: take over, refused read, password masking, hand back, stale refs
 *
 *   bun --preload ./scripts/lib/electron-stub.ts scripts/e2e-browser-bench.ts [--runs 10] [--out bench.json]
 *
 * For the Electron desktop engine path (WebContentsView + debugger), see scripts/e2e-browser-desktop-bench.ts.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { diffObservation } from '../src/shared/computer/diff'
import { parseObservation } from '../src/shared/computer/observation'
import { COMPUTER_WAIT } from '../src/shared/computer/protocol'
import { SessionControl } from '../src/main/server/browser/control'
import { runStep, type ActPage } from '../src/main/server/browser/reader/act'
import type { CdpLink } from '../src/main/server/browser/reader/link'
import { readPage } from '../src/main/server/browser/reader/read'
import { settle } from '../src/main/server/browser/reader/settle'
import { IndexBook } from '../src/main/server/browser/box/ax'
import { Cdp } from '../src/main/server/browser/box/cdp'
import { findChromium } from '../src/main/server/browser/box/chromium'
import { SITE_PAGES, serveTestSite } from '../src/main/server/browser/box/testSite'
import { testBrowser } from '../src/main/server/browser/box/testTools'

const arg = (name: string, fallback: string): string => {
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`))
  if (eq) return eq.slice(name.length + 3)
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? (process.argv[i + 1] ?? fallback) : fallback
}
const RUNS = Number(arg('runs', '10'))
const OUT = arg('out', '')

/** The shop (look A's checkout, the plan's scripts/fixtures/browser-shop in small): a coupon that takes SPRING20. */
const SHOP = `<!doctype html><title>Checkout</title><main><h1>Checkout</h1>
<p>Linen apron <span>$48.00</span></p><p>Oak spoon set <span>$32.00</span></p>
<label>Coupon <input aria-label="Coupon" id="c"></label><button onclick="apply()">Apply</button>
<p>Subtotal $80.00</p><p id="t">Total $80.00</p><button>Pay now</button>
${Array.from({ length: 40 }, (_, i) => `<p>Shipping note ${i}</p>`).join('')}</main>
<script>function apply(){ if (document.getElementById('c').value.trim()==='SPRING20') document.getElementById('t').textContent='Total $64.00' }</script>`

const DOCS = `<!doctype html><title>Docs</title><main><h1>Configuration</h1>${Array.from({ length: 400 }, (_, i) => (i === 317 ? '<h2>Timeouts</h2><p>The default request timeout is 42 seconds.</p>' : `<h2>Option ${i}</h2><p>Option ${i} controls part ${i} of the pipeline.</p>`)).join('')}</main>`

const FETCH_CLICK = `<!doctype html><title>Fetch click</title><main>
<button id="go" type="button" onclick="fetch('/slow-json?ms=100').then(r=>r.text()).then(t=>{document.getElementById('out').textContent=t})">Load data</button>
<p id="out">idle</p></main>`

const TIMER_CLICK = `<!doctype html><title>Timer click</title><main>
<button id="go" type="button" onclick="setTimeout(()=>{document.getElementById('out').textContent='Timer reply 80'},80)">Render later</button>
<p id="out">idle</p></main>`

const POST_FORM = `<!doctype html><title>Post form</title><main>
<form method="POST" action="/slow-post"><input name="q" value="ok"><button type="submit">Submit form</button></form></main>`

const q = (xs: number[], at: number): number => Math.round([...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * at))]!)

async function main(): Promise<void> {
  const bin = findChromium()
  if (!bin) throw new Error('no Chromium here: run on the box, or install one')
  const root = mkdtempSync(join(tmpdir(), 'tc-browser-bench-'))
  const browser = testBrowser(root, bin, { pid: false, headed: false }).browser
  const site = await serveTestSite({ ...SITE_PAGES, '/': SHOP, '/paid': '<h1>Thanks for the payment</h1>' })
  const asyncSrv = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (u.pathname === '/fetch-click') return void res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }).end(FETCH_CLICK)
    if (u.pathname === '/timer-click') return void res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }).end(TIMER_CLICK)
    if (u.pathname === '/post-form') return void res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }).end(POST_FORM)
    if (u.pathname === '/docs') return void res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }).end(DOCS)
    if (u.pathname === '/slow-json') {
      const ms = Number(u.searchParams.get('ms') ?? '100')
      setTimeout(() => res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end(`Fetched reply ${ms}`), ms)
      return
    }
    if (u.pathname === '/slow-post') {
      setTimeout(() => res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }).end('<!doctype html><title>Posted</title><main><h1>Form posted ok</h1></main>'), 600)
      return
    }
    res.writeHead(404).end('not found')
  })
  await new Promise<void>((done) => asyncSrv.listen(0, '127.0.0.1', done))
  const asyncUrl = `http://127.0.0.1:${(asyncSrv.address() as { port: number }).port}`

  const cdp = await Cdp.open(await browser.endpoint())
  const legs = {
    frame: [] as number[],
    afterDom: [] as number[],
    open: [] as number[],
    read: [] as number[],
    dispatch: [] as number[],
    act: [] as number[],
    firstBytes: [] as number[],
    diffBytes: [] as number[],
    fetchAct: [] as number[],
    fetchWall: [] as number[],
    timerAct: [] as number[],
    timerWall: [] as number[],
    postAct: [] as number[],
    postWall: [] as number[],
    docsWall: [] as number[],
    docsOpenRead: [] as number[],
    docsFullRead: [] as number[]
  }
  let calls = 0
  let passed = 0
  try {
    const openTab = async () => {
      const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })
      const sid = (await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })).sessionId
      await Promise.all(['Page.enable', 'Network.enable', 'DOM.enable', 'Accessibility.enable', 'Runtime.enable'].map((m) => cdp.send(m, {}, sid)))
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, sid)
      return { targetId, sid }
    }

    for (let run = 0; run < RUNS; run++) {
      const { targetId, sid } = await openTab()
      const book = new IndexBook()
      const link = cdp as CdpLink
      const read = () => readPage(link, sid, new Map(), book, { page: 'p1', label: () => 'p1 · shop', others: [] })
      const page: ActPage = { link, sid, oopifs: new Map(), book, page: 'p1', history: { back: () => false, forward: () => false, reload: () => {} } }

      // call 1: browser_open, its first read in the answer
      let dom = 0
      const off = cdp.on('Page.domContentEventFired', (_, session) => { if (session === sid) dom = performance.now() })
      const t0 = performance.now()
      await cdp.send('Page.navigate', { url: site.url }, sid)
      await settle(link, sid, { minMs: 0, quietMs: 150, maxMs: 8_000 })
      const first = await read()
      off()
      if (!dom) throw Error('No DOMContentLoaded on the shop')
      legs.afterDom.push(performance.now() - dom)
      legs.open.push(performance.now() - t0)
      legs.read.push(first.ms)
      legs.firstBytes.push(Buffer.byteLength(first.text))
      const lines = parseObservation(first.text).lines
      const ref = (name: string, role: string): number => (lines.find((l) => l.type === 'element' && l.name === name && l.role === role) as { index: number }).index

      // call 2: browser_act, fill and click, then the diff
      const a0 = performance.now()
      await runStep(page, { do: 'fill', ref: ref('Coupon', 'input'), text: 'SPRING20' })
      await runStep(page, { do: 'click', ref: ref('Apply', 'button') })
      legs.dispatch.push(performance.now() - a0)
      await settle(link, sid, { minMs: 0, quietMs: 120, maxMs: 1_500 })
      const after = await read()
      const diff = diffObservation(first.text, after.text)
      legs.act.push(performance.now() - a0)
      legs.diffBytes.push(Buffer.byteLength(diff.text))
      calls += 2
      if (diff.text.includes('$64.00')) passed++

      // chore 9: he takes the page over; the thread is refused; he hands it back and its refs are renewed
      const control = new SessionControl('t1')
      await control.take('window-1')
      const refused = await control.agent('t1', async () => 'read').then(
        () => false,
        (e: { reason?: string }) => e.reason === 'ownerDrives'
      )
      // The fixture owner types into a password field. Its value also appears in a text node.
      await cdp.send('Runtime.evaluate', { expression: "document.body.innerHTML = '<input type=password oninput=out.textContent=this.value><p id=out></p>'; document.querySelector('input').focus()" }, sid)
      const password = 'bench-password-' + run
      await cdp.send('Input.insertText', { text: password }, sid)
      await control.release('window-1')
      book.forget('p1:')
      const stale = await runStep(page, { do: 'click', ref: ref('Apply', 'button') }).then(
        () => false,
        (e: Error) => /stale/.test(e.message)
      )
      if (!refused || !stale) throw new Error('chore 9 failed: the thread was not refused while he drove, or its refs outlived the hand back')
      const returned = await read()
      if (!returned.secrets.includes(password) || returned.text.includes(password)) throw Error('chore 9: password masking failed')
      await cdp.send('Target.closeTarget', { targetId })
    }

    // Chore 2: cross-site OOPIF frame form submit
    for (let run = 0; run < RUNS; run++) {
      const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })
      const { sessionId: sid } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
      const oopifs = new Map<string, string>()
      const off = cdp.on('Target.attachedToTarget', (p, parent) => {
        if (parent === sid) oopifs.set(String((p.targetInfo as { targetId: string }).targetId), String(p.sessionId))
      })
      await Promise.all([
        cdp.send('Page.enable', {}, sid),
        cdp.send('Network.enable', {}, sid),
        cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sid)
      ])
      const book = new IndexBook()
      const page: ActPage = { link: cdp, sid, oopifs, book, page: targetId, history: { back: () => false, forward: () => false, reload: () => {} } }
      const read = () => readPage(cdp, sid, oopifs, book, { page: targetId, label: () => 'p1 · frame', others: [] })
      const start = performance.now()
      await cdp.send('Page.navigate', { url: site.url + '/frames' }, sid)
      await settle(cdp, sid, { minMs: 0, quietMs: 150, maxMs: 8000 })
      const first = await read()
      const ref = (label: string) => Number(/\[(\d+)\]/.exec(first.text.split('\n').find((l) => l.includes(label)) ?? '')?.[1])
      await runStep(page, { do: 'fill', ref: ref('Card name'), text: 'Test' })
      await runStep(page, { do: 'click', ref: ref('Pay now') })
      await settle(cdp, sid, { minMs: 0, quietMs: 120, maxMs: 1500 })
      if (!(await read()).text.includes('Thanks for the payment') || site.posts.length !== run + 1) throw Error('chore 2 failed')
      legs.frame.push(performance.now() - start)
      off()
      await cdp.send('Target.closeTarget', { targetId })
    }

    // Chore Fetch: click running fetch('/slow-json?ms=100') under ACT settle
    for (let run = 0; run < RUNS; run++) {
      const { targetId, sid } = await openTab()
      const book = new IndexBook()
      const link = cdp as CdpLink
      const read = () => readPage(link, sid, new Map(), book, { page: 'pf', label: () => 'pf · fetch', others: [] })
      const page: ActPage = { link, sid, oopifs: new Map(), book, page: 'pf', history: { back: () => false, forward: () => false, reload: () => {} } }
      const w0 = performance.now()
      await cdp.send('Page.navigate', { url: `${asyncUrl}/fetch-click` }, sid)
      await settle(link, sid, { minMs: 0, quietMs: 150, maxMs: 8_000 })
      const first = await read()
      const btn = parseObservation(first.text).lines.find((l) => l.type === 'element' && l.name === 'Load data') as { index: number }
      const a0 = performance.now()
      await runStep(page, { do: 'click', ref: btn.index })
      await settle(link, sid, { minMs: 0, quietMs: 120, maxMs: 1_500 })
      const after = await read()
      if (!after.text.includes('Fetched reply 100')) throw Error('choreFetch failed: ' + after.text)
      legs.fetchAct.push(performance.now() - a0)
      legs.fetchWall.push(performance.now() - w0)
      await cdp.send('Target.closeTarget', { targetId })
    }

    // Chore Timer: click rendering after setTimeout(..., 80) with zero network under ACT settle
    for (let run = 0; run < RUNS; run++) {
      const { targetId, sid } = await openTab()
      const book = new IndexBook()
      const link = cdp as CdpLink
      const read = () => readPage(link, sid, new Map(), book, { page: 'pt', label: () => 'pt · timer', others: [] })
      const page: ActPage = { link, sid, oopifs: new Map(), book, page: 'pt', history: { back: () => false, forward: () => false, reload: () => {} } }
      const w0 = performance.now()
      await cdp.send('Page.navigate', { url: `${asyncUrl}/timer-click` }, sid)
      await settle(link, sid, { minMs: 0, quietMs: 150, maxMs: 8_000 })
      const first = await read()
      const btn = parseObservation(first.text).lines.find((l) => l.type === 'element' && l.name === 'Render later') as { index: number }
      const a0 = performance.now()
      await runStep(page, { do: 'click', ref: btn.index })
      await settle(link, sid, { minMs: 0, quietMs: 120, maxMs: 1_500 })
      const after = await read()
      if (!after.text.includes('Timer reply 80')) throw Error('choreTimer failed: ' + after.text)
      legs.timerAct.push(performance.now() - a0)
      legs.timerWall.push(performance.now() - w0)
      await cdp.send('Target.closeTarget', { targetId })
    }

    // Chore Slow POST: 600 ms form POST under COMPUTER_WAIT.action
    for (let run = 0; run < RUNS; run++) {
      const { targetId, sid } = await openTab()
      const book = new IndexBook()
      const link = cdp as CdpLink
      const read = () => readPage(link, sid, new Map(), book, { page: 'pp', label: () => 'pp · post', others: [] })
      const page: ActPage = { link, sid, oopifs: new Map(), book, page: 'pp', history: { back: () => false, forward: () => false, reload: () => {} } }
      const w0 = performance.now()
      await cdp.send('Page.navigate', { url: `${asyncUrl}/post-form` }, sid)
      await settle(link, sid, { minMs: 0, quietMs: 150, maxMs: 8_000 })
      const first = await read()
      const btn = parseObservation(first.text).lines.find((l) => l.type === 'element' && l.name === 'Submit form') as { index: number }
      const a0 = performance.now()
      await runStep(page, { do: 'click', ref: btn.index })
      await settle(link, sid, COMPUTER_WAIT.action)
      const after = await read()
      if (new URL(after.url).pathname !== '/slow-post' || !after.text.includes('Form posted ok')) throw Error('choreSlowPost failed: ' + after.url)
      legs.postAct.push(performance.now() - a0)
      legs.postWall.push(performance.now() - w0)
      await cdp.send('Target.closeTarget', { targetId })
    }

    // Chore Docs 400: 400-section docs page (open + full read)
    for (let run = 0; run < RUNS; run++) {
      const { targetId, sid } = await openTab()
      const book = new IndexBook()
      const link = cdp as CdpLink
      const read = (full = false) => readPage(link, sid, new Map(), book, { page: 'pd', label: () => 'pd · docs', others: [], full })
      const w0 = performance.now()
      await cdp.send('Page.navigate', { url: `${asyncUrl}/docs` }, sid)
      await settle(link, sid, { minMs: 0, quietMs: 150, maxMs: 8_000 })
      const first = await read(false)
      const full = await read(true)
      if (!first.text.includes('Option 0') || !full.text.includes('Option 150')) throw Error('choreDocs400 failed')
      legs.docsOpenRead.push(first.ms)
      legs.docsFullRead.push(full.ms)
      legs.docsWall.push(performance.now() - w0)
      await cdp.send('Target.closeTarget', { targetId })
    }
  } finally {
    cdp.close()
    await browser.stop()
    await site.close()
    await new Promise<void>((done) => asyncSrv.close(() => done()))
    rmSync(root, { recursive: true, force: true })
  }
  const result = {
    at: new Date().toISOString(),
    runs: RUNS,
    chore1: { passed, of: RUNS, callsPerCheck: calls / RUNS, budget: { calls: 2 } },
    chore2: { passed: legs.frame.length, callsPerCheck: 2, ms: { p50: q(legs.frame, 0.5), p95: q(legs.frame, 0.95) } },
    choreFetch: { passed: legs.fetchWall.length, actMs: { p50: q(legs.fetchAct, 0.5), p95: q(legs.fetchAct, 0.95) }, wallMs: { p50: q(legs.fetchWall, 0.5), p95: q(legs.fetchWall, 0.95) } },
    choreTimer: { passed: legs.timerWall.length, actMs: { p50: q(legs.timerAct, 0.5), p95: q(legs.timerAct, 0.95) }, wallMs: { p50: q(legs.timerWall, 0.5), p95: q(legs.timerWall, 0.95) } },
    choreSlowPost: { passed: legs.postWall.length, actMs: { p50: q(legs.postAct, 0.5), p95: q(legs.postAct, 0.95) }, wallMs: { p50: q(legs.postWall, 0.5), p95: q(legs.postWall, 0.95) } },
    choreDocs400: { passed: legs.docsWall.length, wallMs: { p50: q(legs.docsWall, 0.5), p95: q(legs.docsWall, 0.95) }, openReadP50: q(legs.docsOpenRead, 0.5), fullReadP50: q(legs.docsFullRead, 0.5) },
    chore9: { passed: RUNS },
    ms: {
      afterDom: { p50: q(legs.afterDom, 0.5), p95: q(legs.afterDom, 0.95) },
      openToFirstRead: { p50: q(legs.open, 0.5), p95: q(legs.open, 0.95), budget: 'first read ≤ 300 ms after DOMContentLoaded' },
      read: { p50: q(legs.read, 0.5), p95: q(legs.read, 0.95), budget: 'p50 ≤ 100' },
      actDispatch: { p50: q(legs.dispatch, 0.5), p95: q(legs.dispatch, 0.95), budget: 'p50 ≤ 50' },
      actWithSettleAndRead: { p50: q(legs.act, 0.5), p95: q(legs.act, 0.95), budget: 'p50 ≤ 300, p95 ≤ 1000' }
    },
    tokens: {
      firstRead: { p50: q(legs.firstBytes, 0.5) / 4, budget: 1_500 },
      afterAct: { p50: q(legs.diffBytes, 0.5) / 4, budget: 300 }
    }
  }
  console.log(JSON.stringify(result, null, 2))
  if (OUT) writeFileSync(OUT, `${JSON.stringify(result, null, 2)}\n`)
  if (passed !== RUNS) process.exitCode = 1
}

void main().catch((err) => {
  console.error(err)
  process.exit(1)
})
